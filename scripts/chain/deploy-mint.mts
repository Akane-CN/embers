// Redeploys only the mint lock (contracts/embers-mint) and keeps everything else. The run type's
// args name the mint lock's code hash, and each token's type names its mint lock, so this changes:
// run.args, every token's mint lock hash and type hash (a new set of cards and shards: tokens of the
// old types are no longer this game's), and the duel's type args (run code hash ‖ run args). The
// run binary is unchanged and keeps its code cell. Old mint cells stay under the old mint code.
//
//   (cd contracts/embers-mint && cargo build --release)
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-mint.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { MINT_BIN, RUN_BIN, loadDeployment, mintLockArgs, saveDeployment, send, setup } from "./common.mts";

const { client, signer } = setup();
const d = loadDeployment() as ReturnType<typeof loadDeployment> & { previous?: unknown[]; duel?: { typeArgs: string } };
const mintBin = readFileSync(MINT_BIN);
const mintCodeHash = ccc.hashCkb(mintBin);
if (ccc.hashCkb(readFileSync(RUN_BIN)) !== d.run.codeHash) throw new Error("the built embers-run is not the deployed one: this script redeploys only the mint lock");
if (mintCodeHash === d.mint.codeHash) throw new Error("this mint binary is already deployed");
const { script: owner } = await signer.getRecommendedAddressObj();
const TYPE = 1; // xUDT on testnet is referenced by type id
console.log(`embers-mint ${mintBin.length} bytes ${mintCodeHash}; balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);

// 1. The mint lock's code cell.
const codeTx = ccc.Transaction.from({ outputs: [{ lock: owner }], outputsData: [ccc.hexFrom(mintBin)] });
await codeTx.completeInputsByCapacity(signer);
const code = await send(signer, codeTx, "deploy mint lock");

// 2. One mint cell per token, under the new mint lock.
const tokens = d.tokens.map((t) => {
  const args = mintLockArgs(d.run.codeHash, d.xudt.codeHash, TYPE, t.token);
  const lock = ccc.Script.from({ codeHash: mintCodeHash, hashType: "data2", args });
  const type = ccc.Script.from({ codeHash: d.xudt.codeHash, hashType: d.xudt.hashType, args: lock.hash() });
  return { ...t, mintLockArgs: args, mintLockHash: lock.hash(), typeHash: type.hash(), lock };
});
const mintTx = ccc.Transaction.from({ outputs: tokens.map((t) => ({ lock: t.lock })), outputsData: tokens.map(() => "0x") });
await mintTx.completeInputsByCapacity(signer);
await send(signer, mintTx, "mint cells");

// 3. The deployment: what changed, with the old values kept under `previous`.
const old = { mint: d.mint, runArgs: d.run.args, tokens: d.tokens, duelTypeArgs: d.duel?.typeArgs, supersededAt: new Date().toISOString() };
d.previous = [...(d.previous ?? []), old];
d.mint = { codeHash: mintCodeHash, hashType: "data2", cellDep: { txHash: code.hash, index: 0, depType: "code" }, size: mintBin.length };
d.run.args = ccc.hexFrom(ccc.bytesConcat(mintCodeHash, d.xudt.codeHash, [TYPE]));
d.tokens = tokens.map(({ lock: _, ...t }) => t);
if (d.duel) d.duel.typeArgs = ccc.hexFrom(ccc.bytesConcat(d.run.codeHash, d.run.args));
saveDeployment(d as never);
console.log(`saved contracts/deployments/testnet.json: run.args ${d.run.args.slice(0, 20)}…, ${tokens.length} new token types`);
process.exit(0);
