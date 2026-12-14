// End-to-end duel on the CKB testnet, with the game's own transaction builders
// (game/src/chain/duelTx.ts) and two wallets:
//
//   A offers (stakes a Ledger card, brings another) → B accepts (stakes Ash shards)
//   → both play the same seed (the block of the match) → both commit → both reveal
//   (the script replays each tape) → the winner resolves and takes both stakes.
//
// Along the way the node must refuse (dry run): B committing for A (63), B
// revealing A's tape as its own (71), and a resolution that pays the loser (73).
//
//   TESTNET_KEY_FILE=<A> DUEL_B_KEY_FILE=<B> NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/duel-e2e.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as D from "../../game/src/chain/duelCodec.ts";
import { DuelChain, type DuelCell } from "../../game/src/chain/duelTx.ts";
import { Engine } from "../../game/src/engine.ts";
import { playBot } from "./bot.mts";
import { EXPLORER, TOKEN_NAMES, loadDeployment, root, setup } from "./common.mts";

const CONFIRMATIONS = 3n;
const d = loadDeployment();
const { client, signer: a } = setup();
const b = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.DUEL_B_KEY_FILE!, "utf8").trim());
const chain = new DuelChain(client, d as never);
const engine = Engine.fromBytes(readFileSync(join(root, "game/public/embers.wasm")));
const lockA = (await a.getRecommendedAddressObj()).script;
const lockB = (await b.getRecommendedAddressObj()).script;
const report: Record<string, unknown> & { steps: unknown[]; refused: unknown[] } = { steps: [], refused: [] };
const log = (...m: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...m);

async function balances(label: string) {
  const row: Record<string, unknown> = {};
  for (const [name, s, lock] of [["A", a, lockA], ["B", b, lockB]] as const) {
    const tokens: string[] = [];
    for (let t = 0; t < 7; t++) {
      let n = 0n;
      for await (const c of client.findCellsByLock(lock, chain.tokenType(t), true)) n += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
      tokens.push(n.toString());
    }
    row[name] = { ckb: ccc.fixedPointToString(await s.getBalance()), tokens };
  }
  log(label, JSON.stringify(row));
  report[`balances ${label}`] = row;
}

async function send(s: ccc.Signer, tx: ccc.Transaction, label: string) {
  await tx.completeInputsByCapacity(s);
  await tx.completeFeeBy(s, 1000);
  const hash = await s.sendTransaction(tx);
  log(`${label}: ${EXPLORER}/transaction/${hash}`);
  await client.waitTransaction(hash, 0, 900_000, 3000);
  const res = await client.getTransaction(hash);
  report.steps.push({ step: label, tx: hash, block: res?.blockNumber?.toString() });
  return hash;
}

/** A resolve: no signature, its fee is out of A's deposit. */
async function sendRaw(tx: ccc.Transaction, label: string) {
  const hash = await client.sendTransaction(tx);
  log(`${label}: ${EXPLORER}/transaction/${hash}`);
  await client.waitTransaction(hash, 0, 900_000, 3000);
  const res = await client.getTransaction(hash);
  report.steps.push({ step: label, tx: hash, block: res?.blockNumber?.toString() });
  return hash;
}

async function mustRefuseRaw(tx: ccc.Transaction, label: string, code: number) {
  try {
    await client.sendTransactionDry(tx);
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    if (!msg.includes(`error code ${code}`)) throw new Error(`${label}: refused, but not with ${code}: ${msg}`);
    log(`refused as expected: ${label} (error code ${code})`);
    report.refused.push({ attempt: label, code });
    return;
  }
  throw new Error(`${label}: accepted`);
}

async function mustRefuse(s: ccc.Signer, tx: ccc.Transaction, label: string, code: number) {
  await tx.completeInputsByCapacity(s);
  await tx.completeFeeBy(s, 1000);
  try {
    await client.sendTransactionDry(await s.signTransaction(tx));
  } catch (e) {
    const got = Number(String((e as Error).message ?? e).match(/error code (-?\d+)/)?.[1]);
    log(`refused as expected: ${label} → ${got}`);
    if (got !== code) throw new Error(`${label}: wanted ${code}, got ${String(e).slice(0, 300)}`);
    report.refused.push({ label, code: got });
    return;
  }
  throw new Error(`the node accepted: ${label}`);
}

const at = async (txHash: string) => (await chain.get({ txHash, index: 0 }))!;

async function settled(txHash: string) {
  for (;;) {
    const res = await client.getTransaction(txHash);
    const tip = await client.getTipHeader();
    if (res?.blockNumber !== undefined && tip.number >= res.blockNumber + CONFIRMATIONS) return;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// B needs the tokens the offer asks for: A gives B a few Ash shards if B has too few.
// What A stakes and brings (defaults: an L2 staked, an L1 brought). DUEL_STAKE_TOKEN=3 DUEL_LOADOUT= for a wallet with one L4.
const STAKE_TOKEN = Number(process.env.DUEL_STAKE_TOKEN ?? 1);
const LOADOUT = (process.env.DUEL_LOADOUT ?? "0").split(",").filter((x) => x !== "").map(Number);

async function fundB(token: number, amount: bigint) {
  let have = 0n;
  for await (const c of client.findCellsByLock(lockB, chain.tokenType(token), true)) have += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
  if (have >= amount) return;
  const tx = ccc.Transaction.from({ cellDeps: chain.deps });
  let sum = 0n;
  for await (const c of client.findCellsByLock(lockA, chain.tokenType(token), true)) {
    tx.inputs.push(ccc.CellInput.from({ previousOutput: c.outPoint }));
    sum += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
    if (sum >= amount) break;
  }
  tx.addOutput({ lock: lockB, type: chain.tokenType(token) }, ccc.numLeToBytes(amount, 16));
  if (sum > amount) tx.addOutput({ lock: lockA, type: chain.tokenType(token) }, ccc.numLeToBytes(sum - amount, 16));
  await send(a, tx, `give B ${amount} × ${TOKEN_NAMES[token]} (setup)`);
}
await fundB(6, 4n);
await balances("before");

// 1. A offers: stakes one L2, brings L1; asks for two Ash shards from B.
const offerSpec = {
  stake: { token: STAKE_TOKEN, amount: 1n },
  loadout: LOADOUT,
  ask: { token: 6, amount: 2n },
  opponent: lockB.hash(),
  commitWindow: 900,
  revealWindow: 900,
};
log(`A stakes 1 × ${TOKEN_NAMES[STAKE_TOKEN]}, brings ${LOADOUT.map((t) => TOKEN_NAMES[t]).join(", ") || "no Ledger card"}; B must stake 2 × ${TOKEN_NAMES[6]}`);
let dc: DuelCell = await at(await send(a, await chain.offer(lockA, offerSpec), "offer (A)"));

// 2. B accepts, bringing no cards.
const acceptTx = await send(b, await chain.accept(lockB, dc, []), "accept (B)");
dc = await at(acceptTx);
await settled(acceptTx);

// 3. Both play the match's seed.
const seed = await chain.seedOf(dc);
log("seed source", seed.blockHash, ccc.hexFrom(seed.outPoint));
const played = [[lockA, LOADOUT], [lockB, []]].map(([lock, loadout]) => {
  const h = playBot(engine, seed.blockHash, seed.outPoint, loadout as number[]);
  return { lock: lock as ccc.Script, tape: engine.tape(h), result: engine.result(h)!, salt: crypto.getRandomValues(new Uint8Array(32)) };
});
played.forEach((p, i) => log(`${"AB"[i]} played: ${p.result.status}, ${p.result.fights_passed} fights, settlement ${p.result.total_settlement}, Embers ${p.result.embers}`));
report.played = played.map((p) => ({ ...p.result, tapeBytes: p.tape.length }));

// 4. Commits. First a forgery: B cannot commit for A.
const hashes = played.map((p) => D.commitment(p.lock.hash(), p.salt, p.tape));
await mustRefuse(b, await chain.commit(dc, 0, hashes[1]), "B commits in A's place", 63);
dc = await at(await send(a, await chain.commit(dc, 0, hashes[0]), "commit (A)"));
dc = await at(await send(b, await chain.commit(dc, 1, hashes[1]), "commit (B)"));
if (dc.duel.phase !== 1) throw new Error("both committed but still in the commit phase");

// 5. Reveals. A first; then B tries to pass A's tape off as its own.
dc = await at(await send(a, chain.reveal(dc, 0, played[0].salt, played[0].tape, played[0].result), "reveal (A)"));
// Only meaningful when the two tapes differ: with the same loadout the bot plays the same tape on the same seed.
if (ccc.hexFrom(played[0].tape) !== ccc.hexFrom(played[1].tape)) await mustRefuse(b, chain.reveal(dc, 1, played[1].salt, played[0].tape, played[0].result), "B reveals A's tape", 71);
else log("both sides played the same tape (same loadout, same seed): the 'B reveals A's tape' check does not apply");
dc = await at(await send(b, chain.reveal(dc, 1, played[1].salt, played[1].tape, played[1].result), "reveal (B)"));
log("recorded on chain", JSON.stringify(dc.duel.entries, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

// 6. Resolve. A resolution paying the loser is refused; the winner resolves.
const w = D.winner(dc.duel);
log(w === null ? "a tie: each stake goes back" : `winner: ${"AB"[w]}`);
report.winner = w === null ? "tie" : "AB"[w];
const winnerSigner = w === 1 ? b : a;
if (w !== null) {
  const bad = await chain.resolve(dc);
  const loser = w === 0 ? lockB : lockA;
  bad.outputs[0].lock = loser;
  bad.outputs[1].lock = loser;
  await mustRefuseRaw(bad, "resolve paying the loser", 73);
}
await sendRaw(await chain.resolve(dc), `resolve (${w === null ? "tie" : "AB"[w]})`);

await balances("after");
writeFileSync(join(root, "reports/chain-duel-e2e.json"), JSON.stringify({ date: new Date().toISOString(), duel: d.duel, ...report }, null, 1));
log("report: reports/chain-duel-e2e.json");
process.exit(0);
