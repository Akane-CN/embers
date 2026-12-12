// A simulated chain for working on the UI without a network or a wallet:
// `npm run dev:mock`, or add `?mockchain` (or `?mockchain=rich`) to a dev-server URL.
// The game logic is unchanged (the real WebAssembly engine plays the runs);
// only the wallet, the transactions and the blocks are pretend, with short delays
// so the progress panels can be seen. State lives in localStorage.

import { ccc } from "@ckb-ccc/connector-react";
import type { Account, CellRef, Progress } from "./chain";

const KEY = "embers:mockchain";
const CKB = 100_000_000n;
const LOCK_HASH = "0x" + "4d".repeat(32);
const ADDRESS = "ckt1qmock0000000000000000000000000000000000000000000000000embers";

type MockState = { connected: boolean; ckb: string; tokens: string[]; openRuns: CellRef[]; results: CellRef[]; blocks: Record<string, string> };

const rich = typeof location !== "undefined" && new URLSearchParams(location.search).get("mockchain") === "rich";
const fresh = (): MockState => ({
  connected: false,
  ckb: String(rich ? 5000n * CKB : 0n),
  tokens: rich ? ["1", "1", "1", "1", "1", "1", "5"] : ["0", "0", "0", "0", "0", "0", "0"],
  openRuns: [],
  results: [],
  blocks: {},
});

function load(): MockState {
  try {
    return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return fresh();
  }
}
function save(s: MockState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* memory only */
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hash = () => ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));

/** Walks the four progress steps with short pauses, as a real transaction would. */
async function fakeTx(progress: Progress) {
  const h = hash();
  progress("build");
  await delay(300);
  progress("sign");
  await delay(500);
  progress("send");
  await delay(300);
  progress("commit", { hash: h });
  await delay(1200);
  return h;
}

export const mock = {
  connect() {
    const s = load();
    s.connected = true;
    save(s);
  },
  disconnect() {
    const s = load();
    s.connected = false;
    save(s);
  },
  reset() {
    save(fresh());
  },
  isConnected: () => load().connected,

  async readAccount(): Promise<Account | null> {
    const s = load();
    if (!s.connected) return null;
    await delay(150);
    return { address: ADDRESS, lockHash: LOCK_HASH, ckb: BigInt(s.ckb), tokens: s.tokens.map(BigInt), openRuns: s.openRuns, results: s.results };
  },

  async openRun(runData: Uint8Array, progress: Progress) {
    const s = load();
    if (BigInt(s.ckb) < 200n * CKB) throw new Error("not enough CKB (mock): take the starter grant");
    const openTx = await fakeTx(progress);
    const blockHash = hash();
    const t = load();
    t.ckb = String(BigInt(t.ckb) - 200n * CKB);
    t.openRuns.push({ txHash: openTx, index: 0, data: ccc.hexFrom(runData) });
    t.blocks[openTx] = blockHash;
    save(t);
    return { openTx, blockHash, runData: ccc.hexFrom(runData) };
  },

  async closeRun(openTx: string, resultData: string, progress: Progress) {
    const closeTx = await fakeTx(progress);
    const t = load();
    t.openRuns = t.openRuns.filter((r) => r.txHash !== openTx);
    t.ckb = String(BigInt(t.ckb) - 115n * CKB);
    const result = { txHash: closeTx, index: 0, data: resultData };
    t.results.push(result);
    save(t);
    return { closeTx, result };
  },

  async claim(result: CellRef, token: number, amount: bigint, progress: Progress) {
    const claimTx = await fakeTx(progress);
    const t = load();
    t.results = t.results.filter((r) => r.txHash !== result.txHash);
    t.ckb = String(BigInt(t.ckb) + 315n * CKB - 142n * CKB);
    t.tokens[token] = String(BigInt(t.tokens[token]) + amount);
    save(t);
    return { claimTx };
  },

  async requestGrant(onStep: (i: number, state: "active" | "done", hash?: string) => void) {
    onStep(0, "active");
    await delay(600);
    const h = hash();
    onStep(0, "active", h);
    await delay(1200);
    onStep(0, "done", h);
    const t = load();
    t.ckb = String(BigInt(t.ckb) + 1000n * CKB);
    save(t);
  },

  blockOf: (txHash: string) => load().blocks[txHash] ?? hash(),

  // Used by the simulated duels (duel.ts).
  lockHash: LOCK_HASH,
  fakeTx,
  /** Moves tokens and CKB in or out of the mock wallet. */
  adjust(token: number | null, amount: bigint, ckb = 0n) {
    const t = load();
    if (token !== null) {
      const next = BigInt(t.tokens[token]) + amount;
      if (next < 0n) throw new Error("not enough tokens (mock)");
      t.tokens[token] = String(next);
    }
    t.ckb = String(BigInt(t.ckb) + ckb * CKB);
    save(t);
  },
};
