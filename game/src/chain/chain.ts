// The game on the CKB testnet: reads the player's tokens and runs, and builds the
// open / close / claim transactions for the scripts in contracts/ (see its README).
// The wallet signs; nothing here holds a key.

import { ccc } from "@ckb-ccc/connector-react";
import deployment from "../../../contracts/deployments/testnet.json";
import { mock } from "./mock";
import * as G from "./grant";
import type { SponsorPool } from "./grant";
import { anyoneCanUnlock } from "./locks";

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

export { argsTooLong, MAX_LOCK_ARGS } from "./locks";

let signer: ccc.Signer | null = null;
/** The signer last offered: it becomes the signer once its lock is checked. */
let offered: ccc.Signer | null = null;
let refusal: "anyone-can-pay" | "unreadable" | null = null;
/** The lock hash the offered signer was judged by: the same signer object may switch accounts. */
let judged: string | null = null;
/** Bumped by every check: only the latest one decides. */
let checks = 0;
let unhookReplaced: (() => void) | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
export function setSigner(s: ccc.Signer | null) {
  // The same object again (the connector keeps it across an account switch): judge its lock again.
  if (s === offered) {
    if (s) void checkSigner(s);
    return;
  }
  unhookReplaced?.();
  unhookReplaced = undefined;
  offered = s;
  signer = null;
  refusal = null;
  judged = null;
  notify();
  if (!s) return;
  // A wallet that reports a switch of account: judge the new lock.
  if (typeof s.onReplaced === "function") {
    try {
      const off = s.onReplaced(() => void checkSigner(s));
      unhookReplaced = () => void off();
    } catch {
      // A signer without the hook: readAccount and setSigner still check.
    }
  }
  void checkSigner(s);
}

/**
 * Judges the offered signer by its current lock: a lock anyone can unlock is refused. Checked again
 * whenever the signer is offered again, the wallet reports a switch, or readAccount sees another lock.
 */
async function checkSigner(s: ccc.Signer) {
  const n = ++checks;
  if (MOCK) {
    // The simulated chain has no locks to judge.
    if (offered === s && signer !== s) {
      signer = s;
      notify();
    }
    return;
  }
  let lockHash: string;
  let bad: boolean;
  try {
    const { script } = await s.getRecommendedAddressObj();
    lockHash = script.hash();
    if (offered !== s || n !== checks) return;
    // Already judged by this lock: nothing changed.
    if (lockHash === judged && (signer === s || refusal === "anyone-can-pay")) return;
    if (judged !== null && lockHash !== judged) {
      // Another account in the same object: not usable until it is judged.
      signer = null;
      refusal = null;
      judged = null;
      notify();
    }
    bad = await anyoneCanUnlock(client, script);
  } catch {
    if (offered !== s || n !== checks) return;
    signer = null;
    refusal = "unreadable";
    judged = null;
    notify();
    return;
  }
  if (offered !== s || n !== checks) return;
  judged = lockHash;
  signer = bad ? null : s;
  refusal = bad ? "anyone-can-pay" : null;
  notify();
}
export const getSigner = () => signer;
/** Why the wallet last offered was refused, if it was. */
export const signerRefusal = () => refusal;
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
  const s = signer;
  const { script: lock } = await s.getRecommendedAddressObj();
  // The wallet switched accounts inside the same signer object: judge the new lock before using it.
  if (lock.hash() !== judged) {
    void checkSigner(s);
    return null;
  }
  const address = await s.getRecommendedAddress();
  const [ckb, tokenCells, runCells] = await Promise.all([
    s.getBalance(),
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

/**
 * Like submitTx, with two choices. `changeTo` an output index: the change goes into that output
 * instead of a new cell, so a wallet with no spare CKB can still pay the fee out of the cells it
 * spends; "new": a change cell of its own. `ownInput`: one more input of the wallet's own, so its
 * lock (its signature) is part of the transaction; its CKB then comes back as change in a plain
 * cell, never inside a token cell.
 */
export async function submitTxChangeTo(tx: ccc.Transaction, progress: Progress, changeTo: number | "new", ownInput = false) {
  if (!signer) throw new Error("no wallet");
  progress("build");
  if (ownInput) await tx.completeInputsAddOne(signer);
  await tx.completeInputsByCapacity(signer);
  if (changeTo === "new") await tx.completeFeeBy(signer, 1000);
  else await tx.completeFeeChangeToOutput(signer, changeTo, 1000);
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
    // Anyone can send a 0-amount token cell: bring one that holds the card.
    const cell = (await collect(lock, tokenType(card))).find((c) => amountOf(c.outputData) >= 1n);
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
/** Tag of the bounty commitment in a close transaction (operator/verify.ts reads it). */
export const BOUNTY_TAG = ccc.bytesFrom("embers-bounty/v1", "utf8");

/**
 * Closes a run. With `bountyHash`, the witness of the wallet's own first input carries the bounty
 * commitment (the signature covers it), so only this player can ask the operator for the bounty.
 */
export async function closeRun(openTx: string, blockHash: string, tape: Uint8Array, resultData: string, progress: Progress, bountyHash?: string) {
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
  // Input 0 is the wallet's own plain cell: its witness is the one its signature covers whole.
  if (bountyHash) tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: ccc.hexFrom(ccc.bytesConcat(BOUNTY_TAG, bountyHash)) }));
  tx.setWitnessArgsAt(1, ccc.WitnessArgs.from({ inputType: ccc.hexFrom(tape) }));
  await tx.completeInputsByCapacity(signer);
  const { hash } = await submit(tx, progress);
  return { closeTx: hash, result: { txHash: hash, index: 0, data: resultData } as CellRef };
}

/** What a keyless claim may keep as fee (the result lock allows at most 0.01 CKB). */
const KEYLESS_FEE = 100_000n;

/**
 * Mint cells are shared, and anyone can spend one and give it back (the mint lock allows it): a claim
 * built on a mint cell that moved meanwhile is refused as dead or unknown. Such a claim is built again on
 * the mint cell as it is now, a few times, a little apart (as duel steps are, see game.ts duelOp).
 */
export const MINT_RETRIES = 5;
export const MINT_RETRY_MS = 4000;
const inputGone = (e: unknown) => /Dead|Unknown|Resolve|conflict|Duplicated|rejected/i.test(String((e as Error)?.message ?? e));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A live plain mint cell of `token`'s, preferring one not seen fail since (the indexer may lag behind a spend). */
async function liveMint(token: number, failed: Set<string>) {
  const mints = (await collect(mintLock(token), undefined)).filter(isPlain);
  const fresh = mints.filter((m) => !failed.has(`${m.outPoint.txHash}:${Number(m.outPoint.index)}`));
  const pool = fresh.length ? fresh : mints;
  const mint = pool[Math.floor(Math.random() * pool.length)];
  if (!mint) throw new Error("mint cell not found");
  return mint;
}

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
  const failed = new Set<string>();
  for (let attempt = 0; ; attempt++) {
    const tx = ccc.Transaction.from({ cellDeps: [...deps, resultDep()] });
    let mintKey = "";
    if (payout) {
      const mint = await liveMint(payout.token, failed);
      mintKey = `${mint.outPoint.txHash}:${Number(mint.outPoint.index)}`;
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
      if (!payout || attempt + 1 >= MINT_RETRIES || !inputGone(e)) throw e;
      // Only while the result cell is still there to claim (a claim that went through needs no other).
      if (!(await client.getCellLive({ txHash: result.txHash, index: result.index }, false))) throw e;
      failed.add(mintKey);
      await pause(MINT_RETRY_MS);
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
  const failed = new Set<string>();
  for (let attempt = 0; ; attempt++) {
    // Mint cells are shared: if another claim (or anyone) moved this one, read it again.
    const mint = await liveMint(token, failed);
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
      if (attempt + 1 >= MINT_RETRIES || !inputGone(e)) throw e;
      if (!(await client.getCellLive({ txHash: result.txHash, index: result.index }, false))) throw e;
      failed.add(`${mint.outPoint.txHash}:${Number(mint.outPoint.index)}`);
      await pause(MINT_RETRY_MS);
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

/** The sponsor pool, if deployed: one grant of testnet CKB per address, for players who have none. */
export const sponsor = (deployment as { sponsor?: SponsorPool }).sponsor ?? null;

/** The grant in shannons. */
export const grantAmount = () => (sponsor ? BigInt(sponsor.grant) : 0n);

/** Thrown when this address has had its grant. */
export class AlreadyGranted extends Error {}

/**
 * Gets the sponsor's grant to the connected wallet, with no CKB and no signature: any
 * page may spend the pool cell that serves this address, paying the grant straight to
 * it and adding the address to the pool's list. The lock refuses a listed address, so
 * each address gets one grant.
 */
export async function requestGrant(onStep: (i: number, state: "active" | "done", hash?: string) => void) {
  if (MOCK) return mock.requestGrant(onStep);
  if (!signer || !sponsor) throw new Error("no wallet or no sponsor");
  const { script: lock } = await signer.getRecommendedAddressObj();
  const partition = G.partitionOf(lock, sponsor.partitions ?? 1);
  onStep(0, "active");
  // The pool cell moves with every grant: read it again on a conflict.
  for (let attempt = 0; attempt < 5; attempt++) {
    // Anyone can put cells under the pool lock (with pool-like data). Candidates are tried largest first;
    // one whose re-created pool cell could not hold its list, this address and the grant is skipped (no
    // valid grant can come from it), and "already granted" is said only if every other one lists it.
    const candidates = (await collect(G.poolLockOf(sponsor), undefined)).filter((c) => {
      const d = ccc.bytesFrom(c.outputData);
      return !c.cellOutput.type && d.length >= 2 && (d.length - 2) % 20 === 0 && d[0] === partition && d[1] === (sponsor.partitions ?? 1);
    });
    if (!candidates.length) throw new Error("the sponsor pool has no cell for this address");
    const pools = candidates
      .filter((c) => G.canGrant(sponsor, c))
      .sort((a, b) => (b.cellOutput.capacity > a.cellOutput.capacity ? 1 : b.cellOutput.capacity < a.cellOutput.capacity ? -1 : 0));
    if (!pools.length) throw new Error("the sponsor pool is empty");
    const pool = pools.find((c) => !G.alreadyGranted(c.outputData, lock));
    if (!pool) throw new AlreadyGranted("this address has already had its starter grant");
    try {
      const hash = await client.sendTransaction(G.grantTx(sponsor, pool, lock));
      onStep(0, "active", hash);
      await client.waitTransaction(hash, 0, 900_000, 3000);
      onStep(0, "done", hash);
      return { grantTx: hash };
    } catch (e) {
      if (!/Dead|Resolve|Unknown|conflict|Duplicated/i.test(String((e as Error).message ?? e))) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error("the sponsor pool is busy; try again");
}

export const shortAddress = (a: string) => `${a.slice(0, 10)}…${a.slice(-6)}`;
export const ckbText = (shannons: bigint) => ccc.fixedPointToString(shannons, 8).replace(/\.\d+$/, "");
export const outPointBytes = (txHash: string, index: number) => ccc.bytesConcat(txHash, ccc.numLeToBytes(index, 4));
export { ccc };
