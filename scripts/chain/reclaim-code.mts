// Takes back the CKB of a superseded code cell (a script's binary, deployed by this wallet) once
// nothing on chain uses that code any more: no live cell has it as its lock or as its type, under
// any hash type (data, data1, data2). A cell under a lock whose code is gone could never be spent
// again, so that check comes first; a code cell still in use is left alone.
//
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/reclaim-code.mts <txHash:index> […]
import { ccc } from "@ckb-ccc/core";
import { send, setup } from "./common.mts";

const outPoints = process.argv.slice(2).map((s) => {
  const [txHash, index] = s.split(":");
  if (!/^0x[0-9a-f]{64}$/.test(txHash) || !/^\d+$/.test(index ?? "")) throw new Error(`not an out point: ${s}`);
  return { txHash, index: Number(index) };
});
if (outPoints.length === 0) throw new Error("name the code cells to reclaim, as txHash:index");

const { client, signer } = setup();
const me = (await signer.getRecommendedAddressObj()).script;

async function inUse(codeHash: string) {
  for (const hashType of ["data", "data1", "data2"] as const) {
    for (const scriptType of ["lock", "type"] as const) {
      for await (const c of client.findCellsOnChain({ script: { codeHash, hashType, args: "0x" }, scriptType, scriptSearchMode: "prefix", withData: false })) {
        return `the ${scriptType} (${hashType}) of ${c.outPoint.txHash}:${c.outPoint.index}`;
      }
    }
  }
  return null;
}

let reclaimed = 0;
for (const op of outPoints) {
  const label = `${op.txHash.slice(0, 14)}…:${op.index}`;
  const cell = await client.getCellLive(op, true);
  if (!cell) {
    console.log(`${label}: already spent`);
    continue;
  }
  if (!cell.cellOutput.lock.eq(me)) {
    console.log(`${label}: not this wallet's cell, left alone`);
    continue;
  }
  const codeHash = ccc.hashCkb(cell.outputData);
  const used = await inUse(codeHash);
  if (used) {
    console.log(`${label}: code ${codeHash.slice(0, 14)}… is still in use (${used}), left alone`);
    continue;
  }
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: op }], outputs: [{ lock: me }], outputsData: ["0x"] });
  await tx.completeFeeChangeToOutput(signer, 0, 1000);
  await send(signer, tx, `reclaim ${ccc.fixedPointToString(cell.cellOutput.capacity)} CKB from code ${codeHash.slice(0, 14)}… (${label})`);
  reclaimed++;
}
console.log(`${reclaimed} code cell(s) reclaimed; balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);
process.exit(0);
