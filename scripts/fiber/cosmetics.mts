/**
 * Issues the cosmetics (game/src/cosmetics.ts) on testnet: one xUDT per item, so that each item is
 * a token of its own type. Item i's owner key is derived from the coin issuer's key, so only the
 * operator can mint it. Mints `PER_ITEM` of each to the shop's wallet, which sells them for EMB
 * through offers on L1 (contracts/embers-offer); a player who buys one can equip it.
 *
 * Cosmetics are the operator's own goods, so minting them is fine. Ledger cards are never minted
 * this way: only the keyless mint lock makes them, for results recorded on chain.
 *
 *   TESTNET_PRIVATE_KEY=0x… NODE_USE_ENV_PROXY=1 npx tsx scripts/fiber/cosmetics.mts
 *
 * Reads FIBER_E2E_DIR/coin-issuer.key, embers-coin.json and shop.key; writes embers-cosmetics.json.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ccc } from "@ckb-ccc/core";
import { COSMETICS } from "../../game/src/cosmetics.ts";

const WORK_DIR = process.env.FIBER_E2E_DIR ?? "/home/user/.fiber-e2e";
const PER_ITEM = BigInt(process.env.PER_ITEM ?? 10);
const OUT = join(WORK_DIR, "embers-cosmetics.json");
const CKB = 100_000_000n;

const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
const funder = new ccc.SignerCkbPrivateKey(client, process.env.TESTNET_PRIVATE_KEY!);
const master = readFileSync(join(WORK_DIR, "coin-issuer.key"), "utf8").trim();
const coin = JSON.parse(readFileSync(join(WORK_DIR, "embers-coin.json"), "utf8"));
const shop = new ccc.SignerCkbPrivateKey(client, readFileSync(join(WORK_DIR, "shop.key"), "utf8").trim());
const to = (await shop.getRecommendedAddressObj()).script;
const xudt = ccc.Script.from(coin.script);

/** Item i's owner: a key derived from the issuer's, never written down. */
const owner = (id: number) => new ccc.SignerCkbPrivateKey(client, ccc.hashCkb(ccc.bytesConcat(ccc.bytesFrom("embers-cosmetic", "utf8"), master, [id])));
const items = await Promise.all(
  COSMETICS.map(async (c) => {
    const signer = owner(c.id);
    const lock = (await signer.getRecommendedAddressObj()).script;
    return { id: c.id, signer, lock, script: ccc.Script.from({ codeHash: xudt.codeHash, hashType: xudt.hashType, args: lock.hash() }) };
  }),
);
if (existsSync(OUT)) {
  console.log(`${OUT} exists; nothing to do`);
  process.exit(0);
}

// 1. One plain cell per owner: xUDT mints only in a transaction with an input of the owner's lock.
const fund = ccc.Transaction.from({ outputs: items.map((i) => ({ lock: i.lock, capacity: 100n * CKB })), outputsData: items.map(() => "0x") });
await fund.completeInputsByCapacity(funder);
await fund.completeFeeBy(funder, 1000);
const fundHash = await funder.sendTransaction(fund);
console.log(`owner cells: ${fundHash}`);
await client.waitTransaction(fundHash, 0, 600_000, 3000);

// 2. Mint: each owner's cell in and back out, PER_ITEM of each item to the shop.
const mint = ccc.Transaction.from({
  inputs: items.map((_, k) => ({ previousOutput: { txHash: fundHash, index: k } })),
  outputs: [...items.map((i) => ({ lock: i.lock, capacity: 100n * CKB })), ...items.map((i) => ({ lock: to, type: i.script }))],
  outputsData: [...items.map(() => "0x"), ...items.map(() => ccc.hexFrom(ccc.numLeToBytes(PER_ITEM, 16)))],
  cellDeps: coin.cellDeps,
});
await mint.completeInputsByCapacity(funder);
await mint.completeFeeBy(funder, 3000);
let signed = await funder.signTransaction(mint);
for (const i of items) signed = await i.signer.signTransaction(signed);
const mintHash = await client.sendTransaction(signed);
console.log(`minted ${PER_ITEM} of each of ${items.length} cosmetics to the shop: ${mintHash}`);
await client.waitTransaction(mintHash, 0, 600_000, 3000);

writeFileSync(OUT, JSON.stringify({ mintTx: mintHash, items: items.map((i) => ({ id: i.id, script: { codeHash: i.script.codeHash, hashType: i.script.hashType, args: i.script.args } })), cellDeps: coin.cellDeps }, null, 2));
console.log(`wrote ${OUT}`);
process.exit(0);
