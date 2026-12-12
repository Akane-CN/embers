/**
 * Issues the operator's game coin, EMB (余烬币), as an xUDT on CKB testnet, and gives
 * some to the parts of the Fiber side that pay it out:
 *   - the operator's Fiber node wallet (funds the operator → LSP EMB channel),
 *   - the LSP's Fiber node wallet (funds the LSP → player-node EMB channel),
 *   - the LSP module's L1 wallet (puts EMB into claim cells on path B).
 *
 * The coin's owner is a separate issuer key, so only the operator can mint EMB. It has no
 * CKB value: bounties paid in it cannot drain the operator's CKB.
 *
 *   TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/coin.mts
 *
 * Writes FIBER_E2E_DIR/embers-coin.json, which scripts/fiber/env.mts reads.
 */
import { ccc } from "@ckb-ccc/core";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WORK_DIR = process.env.FIBER_E2E_DIR ?? "/home/user/.fiber-e2e";
const CKB = 100_000_000n;
/** 8 decimal places, like CKB: 1 EMB = 10^8 units. */
export const EMB = 100_000_000n;
const deployment = JSON.parse(readFileSync(new URL("../../contracts/deployments/testnet.json", import.meta.url), "utf8"));

const client = new ccc.ClientPublicTestnet();
const funderKey = process.env.TESTNET_PRIVATE_KEY;
if (!funderKey) throw new Error("set TESTNET_PRIVATE_KEY");
const funder = new ccc.SignerCkbPrivateKey(client, funderKey);
const keys = JSON.parse(readFileSync(join(WORK_DIR, "keys.json"), "utf8")) as Record<string, ccc.Hex>;

const issuerPath = join(WORK_DIR, "coin-issuer.key");
if (!existsSync(issuerPath)) writeFileSync(issuerPath, ccc.hexFrom(randomBytes(32)), { mode: 0o600 });
const issuer = new ccc.SignerCkbPrivateKey(client, readFileSync(issuerPath, "utf8").trim());
const issuerLock = (await issuer.getRecommendedAddressObj()).script;
const coin = ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: issuerLock.hash() });
const xudtDep = ccc.CellDep.from({ outPoint: { txHash: deployment.xudt.cellDep.txHash, index: deployment.xudt.cellDep.index }, depType: "code" });
const lockOf = async (key: ccc.Hex) => (await new ccc.SignerCkbPrivateKey(client, key).getRecommendedAddressObj()).script;

const recipients = [
  { name: "operator node", lock: await lockOf(keys.payer), amount: 1_000_000n * EMB },
  { name: "LSP node", lock: await lockOf(keys.lsp), amount: 1_000_000n * EMB },
  { name: "LSP module (claim cells)", lock: (await funder.getRecommendedAddressObj()).script, amount: 1_000_000n * EMB },
];

const out = join(WORK_DIR, "embers-coin.json");
if (existsSync(out)) {
  console.log("already issued:", readFileSync(out, "utf8"));
  process.exit(0);
}

// The issuer pays for the coin cells: give it enough CKB first.
const need = BigInt(recipients.length) * 200n * CKB + 300n * CKB;
if ((await issuer.getBalance()) < need) {
  const tx = ccc.Transaction.from({ outputs: [{ lock: issuerLock, capacity: need }] });
  await tx.completeInputsByCapacity(funder);
  await tx.completeFeeBy(funder, 1000n);
  const h = await funder.sendTransaction(tx);
  console.log("funding the issuer:", h);
  await client.waitTransaction(h, 1, 600_000, 3000);
}

// A channel funded in the coin also needs CKB for its cells: top up the node wallets.
const topUps = [
  { lock: await lockOf(keys.payer), capacity: 700n * CKB },
  { lock: await lockOf(keys.lsp), capacity: 700n * CKB },
  { lock: await lockOf(keys.receiver), capacity: 300n * CKB },
];
{
  const tx = ccc.Transaction.from({ outputs: topUps });
  await tx.completeInputsByCapacity(funder);
  await tx.completeFeeBy(funder, 1000n);
  const h = await funder.sendTransaction(tx);
  console.log("topping up node wallets:", h);
  await client.waitTransaction(h, 1, 600_000, 3000);
}

// Owner mode: an input under the issuer's lock lets this transaction mint.
const tx = ccc.Transaction.from({
  outputs: recipients.map((r) => ({ lock: r.lock, type: coin })),
  outputsData: recipients.map((r) => ccc.numLeToBytes(r.amount, 16)),
  cellDeps: [xudtDep],
});
await tx.completeInputsByCapacity(issuer);
await tx.completeFeeBy(issuer, 1000n);
const hash = await issuer.sendTransaction(tx);
console.log("minting EMB:", hash);
await client.waitTransaction(hash, 1, 600_000, 3000);

const record = {
  name: "EMB",
  decimals: 8,
  script: { codeHash: coin.codeHash, hashType: coin.hashType, args: coin.args },
  cellDeps: [{ outPoint: { txHash: deployment.xudt.cellDep.txHash, index: deployment.xudt.cellDep.index }, depType: "code" }],
  issuerLock: { codeHash: issuerLock.codeHash, hashType: issuerLock.hashType, args: issuerLock.args },
  mintTx: hash,
  minted: recipients.map((r) => ({ to: r.name, amount: (r.amount / EMB).toString() })),
};
writeFileSync(out, JSON.stringify(record, null, 2));
console.log(JSON.stringify(record, null, 2));
process.exit(0);
