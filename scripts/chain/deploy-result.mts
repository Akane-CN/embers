// Deploys the keyless result lock. Result cells under it can be claimed by anyone,
// with no signature, but their CKB only goes back to the player and their reward
// only with the right mint: recording a run then takes one signature.
//
//   (cd contracts/embers-result && cargo build --release)
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-result.mts
//
// A player's result lock args: player lock hash ‖ xUDT code hash ‖ xUDT hash type ‖ mint code hash
// (the run type args reordered; see contracts/embers-result).
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { loadDeployment, RESULT_BIN, saveDeployment, send, setup } from "./common.mts";

const d = loadDeployment();
const { signer } = setup();
const bin = readFileSync(RESULT_BIN);
const codeHash = ccc.hashCkb(bin);
const { script: owner } = await signer.getRecommendedAddressObj();
console.log(`embers-result ${bin.length} bytes ${codeHash}; balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);

const codeTx = ccc.Transaction.from({ outputs: [{ lock: owner }], outputsData: [ccc.hexFrom(bin)] });
await codeTx.completeInputsByCapacity(signer);
const code = await send(signer, codeTx, "deploy result lock");

if (d.result) d.previous = [...(d.previous ?? []), { ...d.result, supersededAt: new Date().toISOString() }];
d.result = { codeHash, hashType: "data2", cellDep: { txHash: code.hash, index: 0, depType: "code" }, size: bin.length, deployedAt: new Date().toISOString() };
saveDeployment(d);
console.log("saved contracts/deployments/testnet.json", JSON.stringify(d.result));
process.exit(0);
