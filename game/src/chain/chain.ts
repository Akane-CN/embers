// The game on the CKB testnet: reads the player's tokens and runs, and builds the
// open / close / claim transactions for the scripts in contracts/ (see its README).
// The wallet signs; nothing here holds a key.

import { ccc } from "@ckb-ccc/connector-react";
import deployment from "../../../contracts/deployments/testnet.json";
import { mock } from "./mock";

/** Simulated chain for UI work: `npm run dev:mock`, or `?mockchain` / `?mockchain=rich` on the dev server. */
export const MOCK =
  import.meta.env.VITE_MOCK_CHAIN === "1" ||
  // The URL switch works on the dev server only, so a link to the live site cannot show a fake wallet.
  (import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("mockchain"));
export { mock };

export const EXPLORER = "https://testnet.explorer.nervos.org";
export const FAUCET = "https://faucet.nervos.org";
export const RULES_VERSION = deployment.rulesVersion;
/** About what a player needs: run cell, result cell, a token cell, fees. */
export const MIN_CKB = 700n * 100_000_000n;

export const client = new ccc.ClientPublicTestnet();

const dep = (d: { txHash: string; index: number }) => ccc.CellDep.from({ outPoint: { txHash: d.txHash, index: d.index }, depType: "code" });
const deps = [dep(deployment.run.cellDep), dep(deployment.mint.cellDep), dep(deployment.xudt.cellDep)];
export const runType = ccc.Script.from({ codeHash: deployment.run.codeHash, hashType: "data2", args: deployment.run.args });
const mintLock = (t: number) => ccc.Script.from({ codeHash: deployment.mint.codeHash, hashType: "data2", args: deployment.tokens[t].mintLockArgs });
/**
 * The keyless result lock (contracts/embers-result), when deployed: anyone may claim a result
 * cell under it with no signature, but its CKB only goes back to the player, and its reward
 * only with the right mint. Args: player lock hash ‖ xUDT code hash ‖ xUDT hash type ‖ mint code hash.
 */
const resultInfo = (deployment as { result?: { codeHash: string; cellDep: { txHash: string; index: number } } }).result ?? null;
export const KEYLESS_CLAIM = !!resultInfo;
export const resultLock = (playerLockHash: string) => {
  const runArgs = ccc.bytesFrom(deployment.run.args);
  return ccc.Script.from({ codeHash: resultInfo!.codeHash, hashType: "data2", args: ccc.hexFrom(ccc.bytesConcat(playerLockHash, runArgs.slice(32, 65), runArgs.slice(0, 32))) });
};
const resultDep = () => dep(resultInfo!.cellDep);
export const tokenType = (t: number) => ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: deployment.tokens[t].mintLockHash });
export const txLink = (hash: string) => (MOCK ? "#mock-transaction" : `${EXPLORER}/transaction/${hash}`);

let signer: ccc.Signer | null = null;
const listeners = new Set<() => void>();
export function setSigner(s: ccc.Signer | null) {
  if (s === signer) return;
  signer = s;
  listeners.forEach((f) => f());
}
export const getSigner = () => signer;
export const onSignerChange = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

/** Whether the network is reachable from this page (it is not inside sandboxed hosts). */
export async function reachable(): Promise<boolean> {
  if (MOCK) return true;
  try {
    await Promise.race([client.getTip(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))]);
    return true;
  } catch {
    return false;
  }
}

export type CellRef = { txHash: string; index: number; data: string };
export type Account = {
  address: string;
  lockHash: string;
  ckb: bigint;
  tokens: bigint[];
  /** Run cells still open (kind 0) and result cells not yet claimed (kind 1). */
  openRuns: CellRef[];
  results: CellRef[];
};

const amountOf = (data: string) => ccc.numLeFromBytes(ccc.bytesFrom(data).slice(0, 16));
/** Plain cells only: anyone can put a cell under a shared lock, with a type or data that would break our transaction. */
const isPlain = (c: ccc.Cell) => !c.cellOutput.type && c.outputData === "0x";
/** A run or result cell that names `lockHash` as its player (kind ‖ version ‖ player lock hash ‖ …). */
const namesPlayer = (c: ccc.Cell, lockHash: string) => c.outputData.slice(6, 70) === lockHash.slice(2);
const refOf = (c: ccc.Cell): CellRef => ({ txHash: c.outPoint.txHash, index: Number(c.outPoint.index), data: c.outputData });

async function collect(lock: ccc.Script, type: ccc.Script | undefined) {
  const out: ccc.Cell[] = [];
  for await (const c of client.findCellsByLock(lock, type ?? null, true)) out.push(c);
  return out;
}

export async function readAccount(): Promise<Account | null> {
  if (MOCK) return mock.readAccount();
  if (!signer) return null;
  const { script: lock } = await signer.getRecommendedAddressObj();
  const address = await signer.getRecommendedAddress();
  const [ckb, tokenCells, runCells] = await Promise.all([
    signer.getBalance(),
    Promise.all(deployment.tokens.map((_, t) => collect(lock, tokenType(t)))),
    collect(lock, runType),
  ]);
  // Results recorded under the keyless result lock (where recording now puts them).
  if (resultInfo) runCells.push(...(await collect(resultLock(lock.hash()), runType)));
  return {
    address,
    lockHash: lock.hash(),
    ckb,
    tokens: tokenCells.map((cells) => cells.reduce((s, c) => s + amountOf(c.outputData), 0n)),
    // Anyone can lock a run cell to this wallet that names another player (whose
    // reward it would earn): list only the ones that pay this wallet.
    openRuns: runCells.filter((c) => c.outputData.startsWith("0x00") && namesPlayer(c, lock.hash())).map(refOf),
    results: runCells.filter((c) => c.outputData.startsWith("0x01") && namesPlayer(c, lock.hash())).map(refOf),
  };
}

// ------------------------------------------------------------------ progress

export type Step = "build" | "sign" | "send" | "commit";
export type Progress = (step: Step, info?: { hash?: string }) => void;

/** Signs, sends and waits for the commit, reporting each step. */
async function submit(tx: ccc.Transaction, progress: Progress) {
  if (!signer) throw new Error("no wallet");
  await tx.completeFeeBy(signer, 1000);
  progress("sign");
  const signed = await signer.signTransaction(tx);
  progress("send");
  const hash = await client.sendTransaction(signed);
  progress("commit", { hash });
  await client.waitTransaction(hash, 0, 900_000, 3000);
  const res = await client.getTransaction(hash);
  if (!res?.blockHash) throw new Error("transaction not committed");
  return { hash, blockHash: res.blockHash };
}

/** Adds the wallet's CKB for capacity, then signs, sends and waits (for transactions built elsewhere). */
export async function submitTx(tx: ccc.Transaction, progress: Progress) {
  if (!signer) throw new Error("no wallet");
  progress("build");
  await tx.completeInputsByCapacity(signer);
  return submit(tx, progress);
}

/** Blocks on top of a run's block before its hash is used as a seed: testnet reorganises shallow blocks. */
export const SEED_CONFIRMATIONS = 3n;

/**
 * The block that committed a transaction, once it is `SEED_CONFIRMATIONS` deep.
 * A shallow block can be replaced by a reorganisation, and the transaction then
 * lands in another block: a run played on the old block's hash cannot be closed.
 */
export async function settledBlockOf(txHash: string) {
  for (;;) {
    const res = await client.getTransaction(txHash);
    if (!res?.blockHash || res.blockNumber === undefined) throw new Error("transaction not committed");
    const tip = await client.getTipHeader();
    if (tip.number >= res.blockNumber + SEED_CONFIRMATIONS) {
      const again = await client.getTransaction(txHash);
      if (again?.blockHash === res.blockHash) return res.blockHash;
      continue;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** Thrown when a run's block was replaced after the run started: its seed changed. */
export class BlockChanged extends Error {
  constructor(public blockHash: string) {
    super("block changed");
  }
}

/**
 * Puts one plain cell of the player first, so the wallet writes its signature in
 * witness 0 and the run or result cell's own witness (the tape) is left alone.
 */
async function leadWithPlainCell(tx: ccc.Transaction, lock: ccc.Script) {
  for await (const c of client.findCellsByLock(lock, null, true)) {
    if (c.outputData === "0x" && !c.cellOutput.type) {
      tx.inputs.unshift(ccc.CellInput.from({ previousOutput: c.outPoint }));
      return;
    }
  }
  throw new Error("no spendable CKB in this wallet");
}

export function runCellData(lockHash: string, loadout: number[]) {
  return ccc.bytesConcat([0, RULES_VERSION], lockHash, [loadout.length, ...loadout]);
}

/** Opens a run on chain; the Ledger cards it brings pass through from the player's token cells. */
export async function openRun(loadout: number[], progress: Progress) {
  if (MOCK) return mock.openRun(runCellData((await mock.readAccount())!.lockHash, loadout), progress);
  if (!signer) throw new Error("no wallet");
  progress("build");
  const { script: lock } = await signer.getRecommendedAddressObj();
  const data = runCellData(lock.hash(), loadout);
  const tx = ccc.Transaction.from({ outputs: [{ lock, type: runType }], outputsData: [ccc.hexFrom(data)], cellDeps: deps });
  for (const card of loadout) {
    const [cell] = await collect(lock, tokenType(card));
    if (!cell) throw new Error(`no ${deployment.tokens[card].name} in this wallet`);
    tx.inputs.push(ccc.CellInput.from({ previousOutput: cell.outPoint }));
    tx.addOutput({ lock, type: tokenType(card) }, cell.outputData);
  }
  await tx.completeInputsByCapacity(signer);
  const { hash } = await submit(tx, progress);
  const blockHash = await settledBlockOf(hash);
  return { openTx: hash, blockHash, runData: ccc.hexFrom(data) };
}

/** Closes a run: run cell in, result cell out, the tape in the run cell's witness. */
export async function closeRun(openTx: string, blockHash: string, tape: Uint8Array, resultData: string, progress: Progress) {
  if (MOCK) return mock.closeRun(openTx, resultData, progress);
  if (!signer) throw new Error("no wallet");
  progress("build");
  const now = (await client.getTransaction(openTx))?.blockHash;
  if (now && now !== blockHash) throw new BlockChanged(now);
  const { script: lock } = await signer.getRecommendedAddressObj();
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: openTx, index: 0 } }],
    // Under the keyless result lock the claim that follows needs no signature.
    outputs: [{ lock: resultInfo ? resultLock(lock.hash()) : lock, type: runType }],
    outputsData: [resultData],
    cellDeps: deps,
    headerDeps: [blockHash],
  });
  await leadWithPlainCell(tx, lock);
  tx.setWitnessArgsAt(1, ccc.WitnessArgs.from({ inputType: ccc.hexFrom(tape) }));
  await tx.completeInputsByCapacity(signer);
  const { hash } = await submit(tx, progress);
  return { closeTx: hash, result: { txHash: hash, index: 0, data: resultData } as CellRef };
}

/** What a keyless claim may keep as fee (the result lock allows at most 0.01 CKB). */
const KEYLESS_FEE = 100_000n;

/**
 * Claims a result under the keyless result lock: burns it, spends the token's mint cell (given
 * back) and mints the payout, with the result cell's own CKB paying for the token cell and the
 * change. No signature: the page sends it right after the run is recorded. With `token` null
 * (a result that pays nothing) the CKB simply goes back to the player.
 */
export async function claimKeyless(result: CellRef, payout: { token: number; amount: bigint } | null, progress: Progress) {
  if (MOCK) return payout ? mock.claim(result, payout.token, payout.amount, progress) : { claimTx: "" };
  progress("build");
  const got = await client.getTransaction(result.txHash);
  const cell = got?.transaction?.outputs[result.index];
  if (!cell) throw new Error("result cell not found");
  const playerHash = ccc.hexFrom(ccc.bytesFrom(cell.lock.args).slice(0, 32));
  const owner = signer ? (await signer.getRecommendedAddressObj()).script : null;
  if (!owner || owner.hash() !== playerHash) throw new Error("this result belongs to another wallet");
  for (let attempt = 0; ; attempt++) {
    const tx = ccc.Transaction.from({ cellDeps: [...deps, resultDep()] });
    if (payout) {
      const mints = (await collect(mintLock(payout.token), undefined)).filter(isPlain);
      const mint = mints[Math.floor(Math.random() * mints.length)];
      if (!mint) throw new Error("mint cell not found");
      tx.inputs.push(ccc.CellInput.from({ previousOutput: mint.outPoint }));
      tx.addOutput({ lock: mintLock(payout.token), capacity: mint.cellOutput.capacity }, "0x");
    }
    tx.inputs.push(ccc.CellInput.from({ previousOutput: { txHash: result.txHash, index: result.index } }));
    let left = cell.capacity - KEYLESS_FEE;
    if (payout) {
      tx.addOutput({ lock: owner, type: tokenType(payout.token) }, ccc.numLeToBytes(payout.amount, 16));
      left -= tx.outputs[tx.outputs.length - 1].capacity;
    }
    tx.addOutput({ lock: owner, capacity: left }, "0x");
    progress("send");
    try {
      const hash = await client.sendTransaction(tx);
      progress("commit", { hash });
      await client.waitTransaction(hash, 0, 900_000, 3000);
      return { claimTx: hash };
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (payout && attempt < 2 && /Dead|Unknown|Resolve|conflict/i.test(msg)) continue;
      throw e;
    }
  }
}

/** Whether a result cell is under the keyless result lock. */
export const isKeyless = async (result: CellRef) => {
  if (!resultInfo) return false;
  const got = await client.getTransaction(result.txHash);
  return got?.transaction?.outputs[result.index]?.lock.codeHash === resultInfo.codeHash;
};

/** Claims a result: burns it, spends the token's mint cell (given back) and mints the payout. */
export async function claim(result: CellRef, token: number, amount: bigint, progress: Progress) {
  if (MOCK) return mock.claim(result, token, amount, progress);
  if (!signer) throw new Error("no wallet");
  progress("build");
  const { script: lock } = await signer.getRecommendedAddressObj();
  for (let attempt = 0; ; attempt++) {
    // Mint cells are shared: if another claim took this one, read it again.
    const mints = (await collect(mintLock(token), undefined)).filter(isPlain);
    const mint = mints[Math.floor(Math.random() * mints.length)];
    if (!mint) throw new Error("mint cell not found");
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: { txHash: result.txHash, index: result.index } }, { previousOutput: mint.outPoint }],
      outputs: [{ lock: mintLock(token), capacity: mint.cellOutput.capacity }, { lock, type: tokenType(token) }],
      outputsData: ["0x", ccc.hexFrom(ccc.numLeToBytes(amount, 16))],
      cellDeps: deps,
    });
    await leadWithPlainCell(tx, lock);
    await tx.completeInputsByCapacity(signer);
    try {
      const { hash } = await submit(tx, progress);
      return { claimTx: hash };
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (attempt < 2 && /Dead|Unknown|Resolve|conflict/i.test(msg)) continue;
      throw e;
    }
  }
}

/** The block that committed a transaction (the seed source of a run opened by it). */
export async function blockOf(txHash: string) {
  if (MOCK) return mock.blockOf(txHash);
  return settledBlockOf(txHash);
}

/** The Ledger cards a run cell names. */
export const loadoutOf = (runData: string) => {
  const b = ccc.bytesFrom(runData);
  return Array.from(b.slice(35, 35 + b[34]));
};

// ------------------------------------------------------------------ sponsor

/** The sponsor pool, if deployed: a grant of testnet CKB for players who have none. */
export const sponsor = (deployment as { sponsor?: SponsorInfo }).sponsor ?? null;
type SponsorInfo = {
  codeHash: string;
  args: string;
  grant: string;
  cellDep: { txHash: string; index: number };
  claimLock: { codeHash: string; cellDep: { txHash: string; index: number } };
};
const CLAIM_FEE_CAP = 1_000_000n;
const POOL_FEE = 100_000n;
const GRANT_WINDOW_SECS = 7n * 24n * 3600n;

/** The grant in shannons. */
export const grantAmount = () => (sponsor ? BigInt(sponsor.grant) : 0n);

/**
 * Gets the sponsor's grant to the connected wallet, with no CKB and no signature:
 * 1. any page may turn a pool cell into a claim cell (fiber-claim-cell's
 *    async-claim-lock) that pays the grant to this wallet, refundable to the
 *    sponsor after 7 days;
 * 2. the claim cell is claimed at once with a preimage only this page knows;
 *    the claim lock takes the fee out of the cell itself.
 */
export async function requestGrant(onStep: (i: number, state: "active" | "done", hash?: string) => void) {
  if (MOCK) return mock.requestGrant(onStep);
  if (!signer || !sponsor) throw new Error("no wallet or no sponsor");
  const { script: lock } = await signer.getRecommendedAddressObj();
  const grant = BigInt(sponsor.grant);
  const poolLock = ccc.Script.from({ codeHash: sponsor.codeHash, hashType: "data2", args: sponsor.args });
  const pools = (await collect(poolLock, undefined)).filter((c) => isPlain(c) && c.cellOutput.capacity >= grant * 2n);
  if (!pools.length) throw new Error("the sponsor pool is empty");

  // A preimage only this page knows; its hash goes into the claim cell.
  const preimage = crypto.getRandomValues(new Uint8Array(32));
  const tip = await client.getTipHeader();
  const expiry = (1n << 62n) | (tip.timestamp / 1000n + GRANT_WINDOW_SECS);
  const claimArgs = ccc.bytesConcat(
    [0],
    ccc.hashCkb(preimage),
    ccc.bytesFrom(lock.hash()).slice(0, 20),
    ccc.bytesFrom(sponsor.args).slice(32, 52),
    ccc.numLeToBytes(expiry, 8),
    ccc.numLeToBytes(grant, 8),
  );
  const claimLock = ccc.Script.from({ codeHash: sponsor.claimLock.codeHash, hashType: "data2", args: ccc.hexFrom(claimArgs) });

  // 1. Grant: pool cell in, pool back and a claim cell out. Contended pools: try another.
  onStep(0, "active");
  let grantTx = "";
  for (const pool of pools.sort(() => Math.random() - 0.5).slice(0, 3)) {
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: pool.outPoint }],
      outputs: [
        { lock: poolLock, capacity: pool.cellOutput.capacity - grant - CLAIM_FEE_CAP - POOL_FEE },
        { lock: claimLock, capacity: grant + CLAIM_FEE_CAP },
      ],
      outputsData: ["0x", "0x"],
      cellDeps: [dep(sponsor.cellDep)],
      headerDeps: [tip.hash],
    });
    try {
      grantTx = await client.sendTransaction(tx);
      break;
    } catch (e) {
      if (!/Dead|Resolve|Unknown|conflict|Duplicated/i.test(String((e as Error).message ?? e))) throw e;
    }
  }
  if (!grantTx) throw new Error("the sponsor pool is busy; try again");
  onStep(0, "active", grantTx);
  await client.waitTransaction(grantTx, 0, 900_000, 3000);
  onStep(0, "done", grantTx);

  // 2. Claim: the claim cell is the only input; the witness lock is the preimage.
  onStep(1, "active");
  const claimTx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: grantTx, index: 1 } }],
    outputs: [{ lock, capacity: grant }],
    outputsData: ["0x"],
    cellDeps: [dep(sponsor.claimLock.cellDep)],
  });
  claimTx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ lock: ccc.hexFrom(preimage) }));
  const claimHash = await client.sendTransaction(claimTx);
  onStep(1, "active", claimHash);
  await client.waitTransaction(claimHash, 0, 900_000, 3000);
  onStep(1, "done", claimHash);
  return { grantTx, claimTx: claimHash };
}

export const shortAddress = (a: string) => `${a.slice(0, 10)}…${a.slice(-6)}`;
export const ckbText = (shannons: bigint) => ccc.fixedPointToString(shannons, 8).replace(/\.\d+$/, "");
export const outPointBytes = (txHash: string, index: number) => ccc.bytesConcat(txHash, ccc.numLeToBytes(index, 4));
export { ccc };
