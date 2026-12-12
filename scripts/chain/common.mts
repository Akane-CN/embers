// Shared setup for the on-chain scripts: testnet client, signer, deployment record.
import { ccc } from "@ckb-ccc/core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const SPONSOR_BIN = join(dirname(fileURLToPath(import.meta.url)), "../../contracts/embers-sponsor/target/riscv64imac-unknown-none-elf/release/embers-sponsor");
export const DUEL_BIN = join(root, "contracts/embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel");
export const RUN_BIN = join(root, "contracts/embers-run/target/riscv64imac-unknown-none-elf/release/embers-run");
export const MINT_BIN = join(root, "contracts/embers-mint/target/riscv64imac-unknown-none-elf/release/embers-mint");
export const RESULT_BIN = join(root, "contracts/embers-result/target/riscv64imac-unknown-none-elf/release/embers-result");
export const OFFER_BIN = join(root, "contracts/embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer");
export const DEPLOYMENT = join(root, "contracts/deployments/testnet.json");
export const EXPLORER = "https://testnet.explorer.nervos.org";
export const TOKEN_NAMES = ["L1 Star Chart Fragment", "L2 Brass Gear", "L3 Vigil Candle", "L4 Ledger of the Dead", "L5 Mirrored Contract", "L6 The Nameless Leaf", "Ash shard"];

type Dep = { txHash: string; index: number; depType: "code" };
export type Deployment = {
  network: "testnet";
  rulesVersion: number;
  run: { codeHash: string; hashType: "data2"; args: string; cellDep: Dep; size: number };
  mint: { codeHash: string; hashType: "data2"; cellDep: Dep; size: number };
  xudt: { codeHash: string; hashType: "type"; cellDep: Dep };
  tokens: { token: number; name: string; mintLockArgs: string; mintLockHash: string; typeHash: string }[];
  deployedAt: string;
  previous?: unknown[];
  sponsor?: {
    codeHash: string;
    hashType: "data2";
    cellDep: Dep;
    size: number;
    args: string;
    grant: string;
    /** Pool cells, one per share of addresses (lock hash first byte modulo this). */
    partitions: number;
    fundedIn: string;
    sponsorLockHash: string;
    deployedAt: string;
  };
  duel?: { codeHash: string; hashType: "data2"; cellDep: Dep; size: number; typeArgs: string; deployedAt: string };
  result?: { codeHash: string; hashType: "data2"; cellDep: Dep; size: number; deployedAt: string };
  offer?: { codeHash: string; hashType: "data2"; cellDep: Dep; size: number; deployedAt: string };
};

export function setup() {
  const keyFile = process.env.TESTNET_KEY_FILE;
  if (!keyFile) throw new Error("set TESTNET_KEY_FILE to a file holding a testnet private key (0x…)");
  const client = new ccc.ClientPublicTestnet();
  const signer = new ccc.SignerCkbPrivateKey(client, readFileSync(keyFile, "utf8").trim());
  return { client, signer };
}

export function loadDeployment(): Deployment {
  if (!existsSync(DEPLOYMENT)) throw new Error("not deployed yet: run scripts/chain/deploy.mts");
  return JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
}

export function saveDeployment(d: Deployment) {
  writeFileSync(DEPLOYMENT, JSON.stringify(d, null, 2) + "\n");
}

export const dep = (d: Dep) => ccc.CellDep.from({ outPoint: { txHash: d.txHash, index: d.index }, depType: d.depType });
export const runType = (d: Deployment) => ccc.Script.from({ codeHash: d.run.codeHash, hashType: d.run.hashType, args: d.run.args });
export const mintLock = (d: Deployment, token: number) =>
  ccc.Script.from({ codeHash: d.mint.codeHash, hashType: d.mint.hashType, args: d.tokens[token].mintLockArgs });
export const tokenType = (d: Deployment, token: number) =>
  ccc.Script.from({ codeHash: d.xudt.codeHash, hashType: d.xudt.hashType, args: d.tokens[token].mintLockHash });
export const allDeps = (d: Deployment) => [dep(d.run.cellDep), dep(d.mint.cellDep), dep(d.xudt.cellDep)];

/** Mint lock args: run code hash ‖ xUDT code hash ‖ xUDT hash type ‖ token (embers_core::cells::mint_lock_args). */
export function mintLockArgs(runCodeHash: string, xudtCodeHash: string, xudtHashType: number, token: number) {
  return ccc.hexFrom(ccc.bytesConcat(runCodeHash, xudtCodeHash, [xudtHashType, token]));
}

export const u128le = (n: bigint) => ccc.numLeToBytes(n, 16);

export async function send(signer: ccc.Signer, tx: ccc.Transaction, label: string) {
  await tx.completeFeeBy(signer, 1000);
  const hash = await signer.sendTransaction(tx);
  console.log(`${label}: ${hash}`);
  console.log(`  ${EXPLORER}/transaction/${hash}`);
  await signer.client.waitTransaction(hash, 0, 600_000);
  const res = await signer.client.getTransaction(hash);
  console.log(`  committed in block ${res?.blockNumber} ${res?.blockHash}`);
  return { hash, blockHash: res!.blockHash! };
}
