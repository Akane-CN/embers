// Live-fire attacks on the deployed scripts on CKB testnet: each malicious transaction is sent to a
// real node, which must refuse it (a refused transaction costs nothing). The seller lists real offers
// first and withdraws them at the end. Writes reports/attacks-testnet.json.
//
//   SELLER_KEY_FILE=… ATTACKER_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/attack-testnet.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grantTx, poolLockOf } from "../../game/src/chain/grant.ts";
import { amountOf, listingTx, PURCHASE_CARD_OUTPUT, purchaseTx, tokenCellCapacity, uniqueDeps, withdrawalTx } from "../../game/src/chain/offerTx.ts";
import { loadDeployment, root } from "./common.mts";

const d = loadDeployment();
const EMB = 100_000_000n;
const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
const seller = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.SELLER_KEY_FILE!, "utf8").trim());
const attacker = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.ATTACKER_KEY_FILE!, "utf8").trim());
const coin = JSON.parse(readFileSync("/home/user/.fiber-e2e/embers-coin.json", "utf8"));
const coinType = ccc.Script.from(coin.script);
const sellerLock = (await seller.getRecommendedAddressObj()).script;
const attackerLock = (await attacker.getRecommendedAddressObj()).script;
const tokenType = (t: number) => ccc.Script.from({ codeHash: d.xudt.codeHash, hashType: d.xudt.hashType, args: d.tokens[t].mintLockHash });
const dep = (x: { txHash: string; index: number }) => ({ outPoint: x, depType: "code" as const });
const offerDeps = uniqueDeps([dep(d.offer!.cellDep), dep(d.xudt.cellDep), ...coin.cellDeps]);
const results: { flow: string; attack: string; expected: string; outcome: string; ok: boolean; tx?: string }[] = [];

async function cells(lock: ccc.Script, type?: ccc.Script) {
  const out: ccc.Cell[] = [];
  for await (const c of client.findCellsOnChain({ script: lock, scriptType: "lock", scriptSearchMode: "exact", ...(type ? { filter: { script: type } } : {}) }, "asc", 50)) out.push(c);
  return out;
}

/** Sends a transaction the chain must refuse with `code` from the named script. */
async function mustRefuse(flow: string, attack: string, tx: ccc.Transaction, code: number, sign?: ccc.Signer) {
  let outcome: string;
  let ok = false;
  try {
    const signed = sign ? await sign.signTransaction(tx) : tx;
    const hash = await client.sendTransaction(signed);
    outcome = `ACCEPTED ${hash}`;
  } catch (e) {
    const m = String((e as Error).message);
    const got = m.match(/error code (-?\d+)/)?.[1];
    outcome = got ? `refused, error code ${got}` : `refused: ${m.slice(0, 160)}`;
    ok = got === String(code);
  }
  results.push({ flow, attack, expected: `refused with ${code}`, outcome, ok });
  console.log(ok ? "ok  " : "FAIL", flow, "—", attack, "→", outcome);
}

async function send(signer: ccc.Signer, tx: ccc.Transaction, label: string) {
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 1000);
  const hash = await signer.sendTransaction(tx);
  await client.waitTransaction(hash, 0, 600_000, 3000);
  console.log(label, hash);
  return hash;
}

// ---------------------------------------------------------------- offers
// The attacker gets 600 EMB to pay with.
{
  const have = await cells(attackerLock, coinType);
  if (have.reduce((n, c) => n + amountOf(c.outputData), 0n) < 600n * EMB) {
    const mine = await cells(sellerLock, coinType);
    const tx = ccc.Transaction.from({
      inputs: mine.slice(0, 3).map((c) => ({ previousOutput: c.outPoint })),
      outputs: [{ lock: attackerLock, type: coinType }, { lock: sellerLock, type: coinType }],
      outputsData: [ccc.hexFrom(ccc.numLeToBytes(600n * EMB, 16)), ccc.hexFrom(ccc.numLeToBytes(mine.slice(0, 3).reduce((n, c) => n + amountOf(c.outputData), 0n) - 600n * EMB, 16))],
      cellDeps: coin.cellDeps,
    });
    await send(seller, tx, "gave the attacker 600 EMB:");
  }
}
// The seller lists two cards at 250 EMB each.
const listed: ccc.Cell[] = [];
for (const token of [0, 1]) {
  const cards = (await cells(sellerLock, tokenType(token))).filter((c) => amountOf(c.outputData) > 0n);
  if (!cards.length) throw new Error(`the seller holds no L${token + 1}`);
  const tx = listingTx({ offerCodeHash: d.offer!.codeHash, seller: sellerLock, cards: [cards[0]], amount: 1n, price: 250n * EMB, coin: coinType, cellDeps: [dep(d.xudt.cellDep)] });
  const hash = await send(seller, tx, `listed L${token + 1}:`);
  listed.push((await client.getCellLive({ txHash: hash, index: 0 }, true))!);
}
const [offerA, offerB] = listed;
const coins = await cells(attackerLock, coinType);

// 1. Take the card and pay nothing.
await mustRefuse("offer", "take the card and pay the seller nothing", ccc.Transaction.from({
  inputs: [{ previousOutput: offerA.outPoint }],
  outputs: [{ lock: attackerLock, type: offerA.cellOutput.type, capacity: offerA.cellOutput.capacity - 100_000n }],
  outputsData: [offerA.outputData],
  cellDeps: offerDeps,
}), 92);
// 2. Pay one unit less than the price.
{
  const tx = purchaseTx({ offer: offerA, buyer: attackerLock, sellerLock, coin: coinType, coins, cellDeps: offerDeps });
  tx.outputsData[0] = ccc.hexFrom(ccc.numLeToBytes(250n * EMB - 1n, 16));
  tx.outputsData[2] = ccc.hexFrom(ccc.numLeToBytes(coins.reduce((n, c) => n + amountOf(c.outputData), 0n) - 250n * EMB + 1n, 16));
  await tx.completeFeeChangeToOutput(attacker, PURCHASE_CARD_OUTPUT, 1000);
  await mustRefuse("offer", "pay one unit less than the price", tx, 92, attacker);
}
// 3. Pay with the seller's own other card instead of the coin (a token that is not the coin).
{
  const tx = purchaseTx({ offer: offerA, buyer: attackerLock, sellerLock, coin: coinType, coins, cellDeps: offerDeps });
  tx.outputs[0] = ccc.CellOutput.from({ lock: sellerLock, type: tokenType(1), capacity: tx.outputs[0].capacity });
  await tx.completeFeeChangeToOutput(attacker, PURCHASE_CARD_OUTPUT, 1000);
  await mustRefuse("offer", "pay in another token than the coin", tx, 92, attacker);
}
// 3b. Pay in full, but not at the offer's own index (output 0): the payment does not count.
{
  const tx = purchaseTx({ offer: offerA, buyer: attackerLock, sellerLock, coin: coinType, coins, cellDeps: offerDeps });
  [tx.outputs[0], tx.outputs[1]] = [tx.outputs[1], tx.outputs[0]];
  [tx.outputsData[0], tx.outputsData[1]] = [tx.outputsData[1], tx.outputsData[0]];
  await tx.completeFeeChangeToOutput(attacker, 0, 1000);
  await mustRefuse("offer", "pay in full, but at another output than the offer's own index", tx, 92, attacker);
}
// 4. One payment for two offers.
{
  const tx = purchaseTx({ offer: offerA, buyer: attackerLock, sellerLock, coin: coinType, coins, cellDeps: offerDeps });
  tx.inputs.push(ccc.CellInput.from({ previousOutput: offerB.outPoint }));
  tx.outputs.push(ccc.CellOutput.from({ lock: attackerLock, type: offerB.cellOutput.type, capacity: tokenCellCapacity(attackerLock) }));
  tx.outputsData.push(offerB.outputData);
  await tx.completeFeeChangeToOutput(attacker, PURCHASE_CARD_OUTPUT, 1000);
  await mustRefuse("offer", "one payment for two offers of the same seller", tx, 91, attacker);
}
// 5. Keep the seller's CKB: pay the price, return less CKB than the offer asks.
{
  const tx = purchaseTx({ offer: offerA, buyer: attackerLock, sellerLock, coin: coinType, coins, cellDeps: offerDeps });
  // The seller's coin cell at its bare minimum, the rest of the offer cell's CKB kept by the attacker.
  const bare = ccc.CellOutput.from({ lock: sellerLock, type: coinType }, tx.outputsData[0]).capacity;
  const allowance = 150n * EMB;
  if (offerA.cellOutput.capacity - allowance > bare) {
    tx.outputs[0] = ccc.CellOutput.from({ lock: sellerLock, type: coinType, capacity: bare });
    await tx.completeFeeChangeToOutput(attacker, PURCHASE_CARD_OUTPUT, 1000);
    await mustRefuse("offer", "keep more of the offer cell's CKB than the allowance", tx, 93, attacker);
  } else {
    results.push({ flow: "offer", attack: "keep more of the offer cell's CKB than the allowance", expected: "refused with 93", outcome: "not reachable: the seller's bare coin cell already needs what the lock asks back", ok: true });
  }
}

// ---------------------------------------------------------------- sponsor
const sponsor = d.sponsor!;
const pool = (await cells(poolLockOf(sponsor))).find((c) => ccc.bytesFrom(c.outputData).length >= 2);
if (pool) {
  const granted = ccc.bytesFrom(pool.outputData).length > 2 ? ccc.hexFrom(ccc.bytesFrom(pool.outputData).slice(2, 22)) : undefined;
  // 6. A grant bigger than the pool allows.
  {
    const tx = grantTx(sponsor, pool, attackerLock);
    tx.outputs[1] = ccc.CellOutput.from({ lock: attackerLock, capacity: BigInt(sponsor.grant) * 5n });
    tx.outputs[0] = ccc.CellOutput.from({ lock: pool.cellOutput.lock, capacity: pool.cellOutput.capacity - BigInt(sponsor.grant) * 5n - 100_000n });
    await mustRefuse("sponsor", "take five grants at once", tx, 46);
  }
  // 7. A grant that drops the list (to be granted again later).
  if (granted) {
    const tx = grantTx(sponsor, pool, attackerLock);
    tx.outputsData[0] = ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(pool.outputData).slice(0, 2), ccc.bytesFrom(attackerLock.hash()).slice(0, 20)));
    await mustRefuse("sponsor", "rewrite the list of granted addresses", tx, 43);
  }
  // 8. A grant to the pool's own lock.
  {
    const tx = grantTx(sponsor, pool, pool.cellOutput.lock);
    await mustRefuse("sponsor", "pay the grant into a new pool cell", tx, 42);
  }
  // 9. The pool to someone else than the sponsor.
  await mustRefuse("sponsor", "send the whole pool to the attacker", ccc.Transaction.from({
    inputs: [{ previousOutput: pool.outPoint }],
    outputs: [{ lock: attackerLock, capacity: pool.cellOutput.capacity - 100_000n }],
    outputsData: ["0x"],
    cellDeps: [dep(sponsor.cellDep)],
  }), 50);
}

// ---------------------------------------------------------------- mint
// 11. Mint a card with no result burned: spend a mint cell and keep a card.
{
  const mintLock = ccc.Script.from({ codeHash: d.mint.codeHash, hashType: "data2", args: d.tokens[0].mintLockArgs });
  const mints = await cells(mintLock);
  if (mints.length) {
    const m = mints[0];
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: m.outPoint }],
      outputs: [{ lock: mintLock, capacity: m.cellOutput.capacity }, { lock: attackerLock, type: tokenType(0) }],
      outputsData: ["0x", ccc.hexFrom(ccc.numLeToBytes(1n, 16))],
      cellDeps: [dep(d.run.cellDep), dep(d.mint.cellDep), dep(d.xudt.cellDep)],
    });
    await tx.completeInputsByCapacity(attacker);
    await tx.completeFeeBy(attacker, 1000);
    // xUDT checks mint permission through the mint lock: no result in the transaction, nothing to mint.
    let outcome: string;
    try {
      outcome = `ACCEPTED ${await client.sendTransaction(await attacker.signTransaction(tx))}`;
    } catch (e) {
      const msg = String((e as Error).message);
      outcome = `refused, error code ${msg.match(/error code (-?\d+)/)?.[1] ?? "?"} (${msg.match(/source: (\w+\[\d+\]\.\w+)/)?.[1] ?? ""})`;
    }
    const ok = outcome.startsWith("refused");
    results.push({ flow: "mint", attack: "mint a card without burning a result", expected: "refused", outcome, ok });
    console.log(ok ? "ok  " : "FAIL", "mint — mint a card without burning a result →", outcome);
  }
}

// ---------------------------------------------------------------- clean up: the seller takes both cards back
for (const offer of listed) {
  const tx = withdrawalTx({ offer, seller: sellerLock, cellDeps: offerDeps });
  await tx.completeInputsAddOne(seller);
  await tx.completeFeeBy(seller, 1000);
  const hash = await seller.sendTransaction(tx);
  await client.waitTransaction(hash, 0, 600_000, 3000);
  console.log("withdrew", hash);
}

writeFileSync(join(root, "reports/attacks-testnet.json"), JSON.stringify({ network: "ckb-testnet", at: new Date().toISOString(), offers: listed.map((c) => c.outPoint.txHash), results, passed: results.filter((r) => r.ok).length, of: results.length }, null, 2) + "\n");
console.log(`${results.filter((r) => r.ok).length}/${results.length} attacks refused as expected`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
