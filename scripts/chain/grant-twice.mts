// Tries a second sponsor grant to an address that already had one, bypassing the page's own
// check: the pool lock must refuse it on chain (error 52). Adds the result to the report.
//
//   NEWCOMER_KEY_FILE=… REPORT=reports/newcomer-grant.json NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/grant-twice.mts
import { ccc } from "@ckb-ccc/core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { grantTx, partitionOf, poolLockOf } from "../../game/src/chain/grant.ts";
import { loadDeployment } from "./common.mts";

const d = loadDeployment();
const sponsor = d.sponsor!;
const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
const key = readFileSync(process.env.NEWCOMER_KEY_FILE!, "utf8").trim();
const lock = (await new ccc.SignerCkbPrivateKey(client, key).getRecommendedAddressObj()).script;
let pool: ccc.Cell | undefined;
for await (const c of client.findCellsByLock(poolLockOf(sponsor), null, true)) {
  const data = ccc.bytesFrom(c.outputData);
  if (data[0] === partitionOf(lock, sponsor.partitions) && data[1] === sponsor.partitions) pool = c;
}
if (!pool) throw new Error("no pool cell");
let refused = "";
try {
  const hash = await client.sendTransaction(grantTx(sponsor, pool, lock));
  console.log("ACCEPTED (wrong):", hash);
} catch (e) {
  refused = String((e as Error).message);
}
const code52 = /error code 52\b|code 52 /.test(refused) || /ValidationFailure.*52/.test(refused);
console.log(code52 ? "refused on chain with error 52 (already granted)" : `unexpected: ${refused.slice(0, 300)}`);
const path = process.env.REPORT;
if (path && existsSync(path)) {
  const r = JSON.parse(readFileSync(path, "utf8"));
  r.secondGrantOnChain = { refused: !!refused, errorCode52: code52, poolCell: `${pool.outPoint.txHash}:${pool.outPoint.index}`, message: refused.slice(0, 400) };
  writeFileSync(path, JSON.stringify(r, null, 2));
}
process.exit(code52 ? 0 : 1);
