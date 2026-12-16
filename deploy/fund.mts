/**
 * Sends CKB and EMB from one testnet key to an address: to fund the LSP module's or the shop's
 * wallet, or to top one up. Run it where the funding key is (not on the server).
 *
 *   FUNDER_KEY_FILE=~/.embers/testnet.key npx tsx deploy/fund.mts <address> --ckb 3000 --emb 20000 [--coin embers-coin.json]
 *   npx tsx deploy/fund.mts --address-of /srv/embers/lsp/lsp.key     prints a key file's address
 *
 * --emb needs the coin file (default ./embers-coin.json). Prints the transaction hash and waits
 * for it to be committed.
 */
import { readFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/core";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/", fallbacks: [] });
const keyOf = (file: string) => readFileSync(file, "utf8").trim();

if (flag("--address-of")) {
  const signer = new ccc.SignerCkbPrivateKey(client, keyOf(flag("--address-of")!));
  console.log(await signer.getRecommendedAddress());
  process.exit(0);
}

const to = args[0];
if (!to || to.startsWith("--")) throw new Error("usage: fund.mts <address> --ckb N --emb N [--coin file]");
if (!process.env.FUNDER_KEY_FILE) throw new Error("set FUNDER_KEY_FILE");
const funder = new ccc.SignerCkbPrivateKey(client, keyOf(process.env.FUNDER_KEY_FILE));
const ckb = BigInt(flag("--ckb") ?? "0") * 100_000_000n;
const lock = (await ccc.Address.fromString(to, client)).script;
const from = (await funder.getRecommendedAddressObj()).script;

const tx = ccc.Transaction.from({ outputs: [], outputsData: [] });
const emb = flag("--emb");
if (emb) {
  const coin = JSON.parse(readFileSync(flag("--coin") ?? "embers-coin.json", "utf8"));
  const unit = 10n ** BigInt(coin.decimals ?? 8);
  const want = BigInt(emb) * unit;
  let have = 0n;
  for await (const c of client.findCellsOnChain({ script: from, scriptType: "lock", scriptSearchMode: "exact", filter: { script: coin.script } }, "asc", 50)) {
    tx.inputs.push(ccc.CellInput.from({ previousOutput: c.outPoint }));
    have += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
    if (have >= want) break;
  }
  if (have < want) throw new Error(`the funder holds ${have / unit} ${coin.name}, less than ${emb}`);
  tx.addOutput({ lock, type: coin.script }, ccc.numLeToBytes(want, 16));
  if (have > want) tx.addOutput({ lock: from, type: coin.script }, ccc.numLeToBytes(have - want, 16));
  tx.addCellDeps(...coin.cellDeps.map((d: ccc.CellDepLike) => ccc.CellDep.from(d)));
}
if (ckb > 0n) tx.addOutput({ lock, capacity: ckb }, "0x");
if (tx.outputs.length === 0) throw new Error("nothing to send: give --ckb and/or --emb");
await tx.completeInputsByCapacity(funder);
await tx.completeFeeBy(funder, 1000);
const hash = await funder.sendTransaction(tx);
console.log(hash);
await client.waitTransaction(hash, 0, 600_000, 3000);
console.log("committed");
