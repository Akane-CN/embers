// Takes back every card a wallet has listed on L1 (contracts/embers-offer): each offer cell is
// spent with an input of the wallet's own lock, which releases it, and the card comes back.
//
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/withdraw-offers.mts
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { uniqueDeps, withdrawalTx } from "../../game/src/chain/offerTx.ts";
import { loadDeployment } from "./common.mts";

const d = loadDeployment();
if (!d.offer) throw new Error("offers are not deployed");
const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
const signer = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.TESTNET_KEY_FILE!, "utf8").trim());
const me = (await signer.getRecommendedAddressObj()).script;
// Offer lock args start with the seller's lock hash.
const search = { script: { codeHash: d.offer.codeHash, hashType: "data2" as const, args: me.hash() }, scriptType: "lock" as const, scriptSearchMode: "prefix" as const };
const cells: ccc.Cell[] = [];
for await (const c of client.findCellsOnChain(search, "asc", 50)) cells.push(c);
console.log(`${cells.length} offer cell(s) of this wallet`);
for (const offer of cells) {
  const tx = withdrawalTx({ offer, seller: me, cellDeps: uniqueDeps([{ outPoint: d.offer.cellDep, depType: "code" }, { outPoint: d.xudt.cellDep, depType: "code" }]) });
  await tx.completeInputsAddOne(signer);
  // The wallet's own input comes back as plain change, not inside the card's cell.
  await tx.completeFeeBy(signer, 1000);
  const hash = await signer.sendTransaction(tx);
  console.log(`withdrew ${offer.outPoint.txHash}:${offer.outPoint.index} → ${hash}`);
  await client.waitTransaction(hash, 0, 600_000, 3000);
}
process.exit(0);
