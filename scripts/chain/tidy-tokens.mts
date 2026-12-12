// Moves CKB that sits inside a wallet's token cells beyond what they need back into a plain cell:
// each oversized token cell is spent and recreated with the same tokens at its minimum capacity.
//
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/tidy-tokens.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { loadDeployment } from "./common.mts";

const d = loadDeployment();
const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
const signer = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.TESTNET_KEY_FILE!, "utf8").trim());
const me = (await signer.getRecommendedAddressObj()).script;
const big: ccc.Cell[] = [];
for await (const c of client.findCellsOnChain({ script: me, scriptType: "lock", scriptSearchMode: "exact" }, "asc", 100)) {
  if (!c.cellOutput.type || c.cellOutput.type.codeHash !== d.xudt.codeHash) continue;
  const min = ccc.CellOutput.from({ lock: me, type: c.cellOutput.type }, c.outputData).capacity;
  if (c.cellOutput.capacity > min + 100n * 100_000_000n) big.push(c);
}
console.log(`${big.length} oversized token cell(s)`);
if (big.length) {
  const tx = ccc.Transaction.from({
    inputs: big.map((c) => ({ previousOutput: c.outPoint })),
    outputs: big.map((c) => ccc.CellOutput.from({ lock: me, type: c.cellOutput.type }, c.outputData)),
    outputsData: big.map((c) => c.outputData),
    cellDeps: [{ outPoint: d.xudt.cellDep, depType: "code" }],
  });
  await tx.completeFeeBy(signer, 1000);
  const hash = await signer.sendTransaction(tx);
  console.log(`tidied: ${hash}`);
  await client.waitTransaction(hash, 0, 600_000, 3000);
}
console.log(`plain balance now ${ccc.fixedPointToString(await signer.getBalance())} CKB`);
process.exit(0);
