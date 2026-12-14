// Redeploys the three scripts that carry the rules engine (embers-run, embers-mint, embers-duel) after the engine was
// rebuilt (for instance a smaller build of the same rules), and keeps everything else: the keyless result lock, the
// offer lock and the sponsor pool name no engine code hash of their own (they read the run's and the mint's from the
// cells they check), so they stay as they are.
//
// What changes: the run type (code hash and args), the mint lock and its cells, every token type (a new set of cards
// and shards: tokens of the old types are no longer this game's), and the duel script and its type args. The old
// values are kept under `previous`. Old code cells stay until reclaim-code.mts finds nothing uses them.
//
//   (cd contracts/embers-run && cargo build --release) && (cd contracts/embers-mint && cargo build --release) && (cd contracts/embers-duel && cargo build --release)
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-engine.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { DUEL_BIN, MINT_BIN, RUN_BIN, loadDeployment, mintLockArgs, saveDeployment, send, setup } from "./common.mts";

const { signer } = setup();
const d = loadDeployment();
const TYPE = 1; // xUDT on testnet is referenced by type id
const bins = { run: readFileSync(RUN_BIN), mint: readFileSync(MINT_BIN), duel: readFileSync(DUEL_BIN) };
const hash = { run: ccc.hashCkb(bins.run), mint: ccc.hashCkb(bins.mint), duel: ccc.hashCkb(bins.duel) };
if (hash.run === d.run.codeHash && hash.mint === d.mint.codeHash && hash.duel === d.duel?.codeHash) throw new Error("these binaries are already deployed");
const { script: owner } = await signer.getRecommendedAddressObj();
for (const k of ["run", "mint", "duel"] as const) console.log(`embers-${k} ${bins[k].length} bytes ${hash[k]}`);
console.log(`balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);

// 1. The three code cells in one transaction.
const codeTx = ccc.Transaction.from({
  outputs: [{ lock: owner }, { lock: owner }, { lock: owner }],
  outputsData: [ccc.hexFrom(bins.run), ccc.hexFrom(bins.mint), ccc.hexFrom(bins.duel)],
});
await codeTx.completeInputsByCapacity(signer);
const code = await send(signer, codeTx, "deploy run, mint and duel");

// 2. One mint cell per token, under the new mint lock (whose args name the new run code hash).
const tokens = d.tokens.map((t) => {
  const args = mintLockArgs(hash.run, d.xudt.codeHash, TYPE, t.token);
  const lock = ccc.Script.from({ codeHash: hash.mint, hashType: "data2", args });
  const type = ccc.Script.from({ codeHash: d.xudt.codeHash, hashType: d.xudt.hashType, args: lock.hash() });
  return { ...t, mintLockArgs: args, mintLockHash: lock.hash(), typeHash: type.hash(), lock };
});
const mintTx = ccc.Transaction.from({ outputs: tokens.map((t) => ({ lock: t.lock })), outputsData: tokens.map(() => "0x") });
await mintTx.completeInputsByCapacity(signer);
await send(signer, mintTx, "mint cells");

// 3. The deployment: what changed, with the old values kept under `previous`.
const now = new Date().toISOString();
d.previous = [...(d.previous ?? []), { run: d.run, mint: d.mint, tokens: d.tokens, duel: d.duel, supersededAt: now }];
d.run = { codeHash: hash.run, hashType: "data2", args: ccc.hexFrom(ccc.bytesConcat(hash.mint, d.xudt.codeHash, [TYPE])), cellDep: { txHash: code.hash, index: 0, depType: "code" }, size: bins.run.length };
d.mint = { codeHash: hash.mint, hashType: "data2", cellDep: { txHash: code.hash, index: 1, depType: "code" }, size: bins.mint.length };
d.tokens = tokens.map(({ lock: _, ...t }) => t);
d.duel = { codeHash: hash.duel, hashType: "data2", cellDep: { txHash: code.hash, index: 2, depType: "code" }, size: bins.duel.length, typeArgs: ccc.hexFrom(ccc.bytesConcat(hash.run, d.run.args)), deployedAt: now };
d.deployedAt = now;
saveDeployment(d);
console.log(`saved contracts/deployments/testnet.json: run ${hash.run.slice(0, 10)}…, mint ${hash.mint.slice(0, 10)}…, duel ${hash.duel.slice(0, 10)}…`);
process.exit(0);
