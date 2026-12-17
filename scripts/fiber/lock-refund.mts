// The refund of a card's claim lock, on CKB testnet: the path the shop and every Fiber seller rely on when a
// buyer never pays. A card is locked for a buyer nobody controls, on a payment hash whose preimage nobody knows,
// expiring in EXPIRY_SECONDS (default 120). A refund sent before expiry must be refused by the node; once the
// chain's median time is past the expiry, the refund built by refundLockTx (the shop's own builder) sends the
// card back to the seller with no signature.
//   KEY_FILE=<secp256k1 test key holding the card> TOKEN=3 npx tsx scripts/fiber/lock-refund.mts
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/core";
import { claimLock, KNOWN_DEPLOYMENTS, lockHash20 } from "fiber-claim-cell/receiver";
import deployment from "../../contracts/deployments/testnet.json" with { type: "json" };
import { amountOf, lockedCellSizes, refundLockTx } from "../../game/src/chain/offerTx.js";

const EXPLORER = "https://testnet.explorer.nervos.org/transaction/";
const client = new ccc.ClientPublicTestnet({ fallbacks: [] });
const signer = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.KEY_FILE!, "utf8").trim());
const me = (await signer.getRecommendedAddressObj()).script;
const token = Number(process.env.TOKEN ?? 3);
const expiryIn = BigInt(process.env.EXPIRY_SECONDS ?? 120);
const claim = KNOWN_DEPLOYMENTS.testnet!;
const xudtDep = ccc.CellDep.from({ outPoint: deployment.xudt.cellDep, depType: "code" });
const type = ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: deployment.tokens[token].mintLockHash });
const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); console.log(ok ? "ok  " : "FAIL", name, "—", detail); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function committed(hash: string) {
  for (let i = 0; i < 120; i++) { const t = await client.getTransaction(hash); if (t?.status === "committed") return; await sleep(5000); }
  throw new Error("not committed: " + hash);
}

let card: ccc.Cell | undefined;
for await (const c of client.findCellsByLock(me, type, true)) if (amountOf(c.outputData) >= 1n) { card = c; break; }
if (!card) throw new Error("this key holds no card " + token);
const have = amountOf(card.outputData);

// A buyer nobody controls, a hash whose preimage nobody knows: only the refund can ever spend this lock.
const buyer = ccc.Script.from({ codeHash: me.codeHash, hashType: me.hashType, args: ccc.hexFrom(randomBytes(20)) });
const paymentHash = ccc.hexFrom(randomBytes(32));
const expirySeconds = BigInt(Math.floor(Date.now() / 1000)) + expiryIn;
const { receiverCapacity, total } = lockedCellSizes(buyer, me);
const lock = claimLock(claim, { hashAlgorithm: "ckb_hash", paymentHash, receiverLockHash: lockHash20(buyer), refundLockHash: lockHash20(me), expirySeconds, receiverCapacity });
const tx = ccc.Transaction.from({ inputs: [{ previousOutput: card.outPoint }], outputs: [{ lock, type, capacity: total }], outputsData: [ccc.hexFrom(ccc.numLeToBytes(1n, 16))], cellDeps: [xudtDep] });
if (have > 1n) { tx.addOutput({ lock: me, type }, ccc.numLeToBytes(have - 1n, 16)); }
await tx.completeInputsByCapacity(signer);
await tx.completeFeeBy(signer, 1000);
const lockHash = await signer.sendTransaction(tx);
console.log("lock", lockHash);
await committed(lockHash);
check("the card is locked for a buyer nobody controls, expiring in " + expiryIn + " s", true, EXPLORER + lockHash);
const cell = (await client.getCellLive({ txHash: lockHash, index: 0 }, true))!;

// Before expiry: the node refuses the refund (the input's since is not yet met).
const early = refundLockTx({ cell, sellerLock: me, claim, cellDeps: [xudtDep] });
const refused = await client.sendTransaction(early).then(() => null, (e: Error) => e.message);
check("a refund before expiry is refused by the node", refused !== null, (refused ?? "accepted").slice(0, 160));

// After expiry: wait for the chain's median time (what the since checks) to pass it.
for (let i = 0; i < 120; i++) {
  const tip = await client.getTipHeader();
  const median = BigInt((await client.requestor.request("get_block_median_time", [tip.hash])) as string);
  if (median / 1000n > expirySeconds) break;
  await sleep(10_000);
}
const refund = refundLockTx({ cell, sellerLock: me, claim, cellDeps: [xudtDep] });
const refundHash = await client.sendTransaction(refund);
console.log("refund", refundHash);
await committed(refundHash);
const back = await client.getTransaction(refundHash);
const out = back!.transaction.outputs[0];
check("after expiry the card goes back to the seller, with no signature", out.lock.eq(me) && !!out.type?.eq(type) && amountOf(back!.transaction.outputsData[0]) === 1n && back!.transaction.witnesses.every((w) => w === "0x"), EXPLORER + refundHash);
writeFileSync(new URL("../../reports/lock-refund.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), token, expirySeconds: String(expirySeconds), lock: EXPLORER + lockHash, refund: EXPLORER + refundHash, checks, passed: `${checks.filter((c) => c.ok).length}/${checks.length}` }, null, 2));
process.exit(checks.every((c) => c.ok) ? 0 : 1);
