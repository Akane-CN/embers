// Run controller: owns the engine handle, applies actions, hands events to the
// board for animation, and keeps the local save (collection, tapes, run in progress).

import { sfx, setVolume } from "./audio";
import { loop, pace } from "./pace";
import { PAGES, type Lang } from "./content";
import { A, Engine, ERRORS, fromHex, toHex, type GameEvent, type State } from "./engine";
import { ERROR_TEXT } from "./i18n";
import * as db from "./persist";
import * as chain from "./chain/chain";
import * as duel from "./chain/duel";
import * as fiber from "./chain/fiber";
import * as swap from "./chain/swap";
import { argsTooLong, MAX_LOCK_ARGS } from "./chain/locks";
import type { CosmeticKind } from "./cosmetics";
import { DEFAULT_PROFILE, useStore, type MarketOffer, type ChainOp, type ChainRecord, type ChainRun, type Commission, type DuelRun, type Payout, type Profile, type TapeRecord } from "./store";

export interface Board {
  /** Plays the events of one action; resolves when the animation is done. */
  animate(events: GameEvent[], before: State, after: State, action: number[]): Promise<void>;
  /** Snaps everything to the state without animation. */
  sync(state: State): void;
}

let engine: Engine;
let handle = -1;
let board: Board | null = null;
let replayQueue: number[][] = [];
let replayTimer: number | undefined;

export const getEngine = () => engine;
export const setBoard = (b: Board | null) => (board = b);

const st = () => useStore.getState();

export async function boot() {
  engine = await Engine.load("embers.wasm");
  const profile = { ...DEFAULT_PROFILE, ...((await db.get<Profile>("profile")) ?? {}) };
  const history = mergeLists((await db.get<TapeRecord[]>("history")) ?? [], []);
  const saved = await db.get<SavedRun>("current");
  setVolume(profile.volume);
  st().set({ profile, history, hasSaved: !!saved, screen: "title" });
  listenHistory();
  chain.onSignerChange(() => void refreshWallet());
  if (chain.MOCK) void refreshWallet();
  void chain.reachable().then((ok) => st().set({ chainStatus: ok ? "ready" : "unavailable", chainMode: ok }));
  // The market moves on whatever screen is shown: a paid card is claimed, an expired lock refunded. Fast while a
  // trade of this wallet's is under way or the market is open, slowly otherwise (pace.ts).
  if (fiber.enabled()) {
    marketLoop = loop(() => marketTick().catch((e) => console.warn("market:", (e as Error).message)), () => pace(marketBusy()));
    useStore.subscribe((s, prev) => {
      if (s.screen !== prev.screen && s.screen === "market") marketLoop?.wake();
      if (s.screen !== prev.screen && (s.screen === "fiber" || s.screen === "result")) fiberTimer?.wake();
    });
  }
}

export async function saveProfile(p: Partial<Profile>) {
  st().setProfile(p);
  if (p.volume !== undefined) setVolume(p.volume);
  await db.set("profile", st().profile);
}

type SavedRun = { hex: string; loadout: number[]; commission: Commission | null; chain?: ChainRun; duel?: DuelRun };

function random(n: number) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

function begin(blockHash: Uint8Array, outPoint: Uint8Array, loadout: number[]) {
  if (handle >= 0) engine.drop(handle);
  handle = engine.newRun(blockHash, outPoint, loadout);
  if (handle < 0) throw new Error("bad loadout");
  engine.events(handle);
}

export function newRun(loadout: number[], seedSource?: { blockHash: Uint8Array; outPoint: Uint8Array; chain?: ChainRun; duel?: DuelRun }) {
  stopReplay();
  // Practice: the seed source is random. On chain: the run-opening block hash and the run cell's out point.
  // A duel: the block that committed the match and the match's out point, the same for both players.
  begin(seedSource?.blockHash ?? random(32), seedSource?.outPoint ?? random(36), loadout);
  const state = engine.state(handle);
  // The commission is drawn from the seed, as on chain: nobody can choose it. A duel has none: the stakes are the prize.
  const commission: Commission | null = seedSource?.duel ? null : { card: engine.commission(handle) };
  st().set({ run: { mode: "play", loadout, commission, chain: seedSource?.chain, duel: seedSource?.duel }, state, selected: [], preview: null, busy: false, result: null, modal: null });
  persistCurrent();
  st().go("game");
  const l = st().profile.lang;
  if (commission) st().notify(`${l === "zh" ? "本局委托" : "Commission"}: ${PAGES[commission.card].name[l]}`, "good");
  else st().notify(l === "zh" ? "对决：对手打的是同一个种子" : "Duel: your rival plays the same seed", "good");
}

function rebuild(hex: string): { actions: number[][]; loadout: number[] } | null {
  const tape = engine.decodeTape(fromHex(hex));
  if ("error" in tape) return null;
  begin(fromHex(tape.block_hash), fromHex(tape.out_point), tape.loadout);
  return { actions: tape.actions, loadout: tape.loadout };
}

export async function continueRun() {
  const saved = await db.get<SavedRun>("current");
  if (!saved) return;
  const t = rebuild(saved.hex);
  if (!t) return;
  for (const a of t.actions) engine.apply(handle, a);
  engine.events(handle);
  st().set({ run: { mode: "play", loadout: saved.loadout, commission: saved.commission, chain: saved.chain, duel: saved.duel }, state: engine.state(handle), selected: [], preview: null, busy: false, modal: null });
  st().go("game");
}

function persistCurrent() {
  const run = st().run;
  if (!run || run.mode !== "play") return;
  const saved: SavedRun = { hex: toHex(engine.tape(handle)), loadout: run.loadout, commission: run.commission, chain: run.chain, duel: run.duel };
  void db.set("current", saved);
  st().set({ hasSaved: true });
}

export function errorText(code: number, l: Lang) {
  return ERROR_TEXT[ERRORS[code] ?? "undecodable"][l];
}

/** Applies one action with animation. Returns the engine code (0 = ok). */
export async function act(action: number[]): Promise<number> {
  const s = st();
  if (s.busy || !s.state || handle < 0) return -1;
  const before = s.state;
  const code = engine.apply(handle, action);
  if (code !== 0) {
    sfx("error");
    s.notify(errorText(code, s.profile.lang), "error");
    return code;
  }
  const events = engine.events(handle);
  const after = engine.state(handle);
  s.set({ busy: true, selected: [], preview: null, tooltip: null });
  persistCurrent();
  try {
    if (board) await board.animate(events, before, after, action);
  } finally {
    st().set({ state: after, busy: false });
    board?.sync(after);
  }
  if (after.phase === "ended") await finish();
  return 0;
}

/** Checks a selection without playing it. */
export function updatePreview(selected: number[]) {
  if (handle < 0 || !selected.length) return st().set({ preview: null });
  st().set({ preview: engine.preview(handle, mask(selected)) });
}

export const mask = (positions: number[]) => positions.reduce((m, p) => m | (1 << p), 0);

export function toggleSelect(pos: number) {
  const s = st();
  if (s.busy || s.run?.mode !== "play" || s.state?.phase !== "fight") return;
  let selected = s.selected.includes(pos) ? s.selected.filter((p) => p !== pos) : [...s.selected, pos].sort((a, b) => a - b);
  if (selected.length > 5) {
    sfx("error");
    return;
  }
  sfx(selected.length > s.selected.length ? "select" : "deselect");
  s.set({ selected });
  updatePreview(selected);
}

export const clearSelection = () => {
  st().set({ selected: [], preview: null });
};

export const play = () => act(A.play(mask(st().selected)));
export const discard = () => act(A.discard(mask(st().selected)));

export async function concede() {
  st().set({ modal: null });
  await act(A.concede());
}

// ------------------------------------------------------------------ end of run

function payoutFor(r: { status: string; debt: number; fights_passed: number }, commission: Commission | null, hashHex: string): Payout {
  if (!commission) return { kind: "none" };
  if (r.status === "cleared") {
    if (r.debt === 0) return { kind: "card", card: commission.card, tier: "full" };
    const pick = parseInt(hashHex.slice(0, 2), 16);
    const rarity = PAGES[commission.card].rarity;
    if (rarity === "legendary") return { kind: "card", card: 3 + (pick % 2), tier: "lower" };
    if (rarity === "rare") return { kind: "card", card: pick % 3, tier: "lower" };
    return { kind: "shards", n: 3 };
  }
  const nights = Math.floor(r.fights_passed / 3);
  return nights > 0 ? { kind: "shards", n: nights } : { kind: "none" };
}

async function finish() {
  const s = st();
  const run = s.run;
  const result = engine.result(handle);
  if (!run || !result) return;
  if (run.mode === "replay") {
    stopReplay();
    return;
  }
  const hex = toHex(engine.tape(handle));
  let payout = run.commission ? payoutFor(result, run.commission, result.state_hash) : ({ kind: "none" } as Payout);
  if (run.duel) {
    // Kept on this device until revealed: the salt hides the tape inside the commitment.
    const secret: DuelSecret = { salt: toHex(random(32)), tape: hex, side: run.duel.side, result };
    await db.set(`duel:${run.duel.id}`, secret);
  }
  let chainRecord: TapeRecord["chain"];
  if (run.chain) {
    // On chain the mint lock pays exactly what the Rust payout says; show that.
    const op = chain.outPointBytes(run.chain.openTx, 0);
    const rc = engine.resultCell(fromHex(run.chain.runData), op, engine.tape(handle));
    if ("error" in rc) throw new Error(rc.error);
    const p = engine.payout(fromHex(rc.data));
    const pay = p && !("error" in p) ? { token: p.token, amount: String(p.amount) } : null;
    payout = toPayout(pay, result.status === "cleared" && result.debt === 0);
    chainRecord = { ...run.chain, result: { txHash: "", index: 0, data: "0x" + rc.data }, payout: pay };
  }
  const record: TapeRecord = {
    id: result.state_hash.slice(0, 16),
    date: Date.now(),
    hex,
    status: result.status,
    fights_passed: result.fights_passed,
    total_settlement: result.total_settlement,
    embers: result.embers,
    debt: result.debt,
    state_hash: result.state_hash,
    loadout: run.loadout,
    commission: run.commission,
    payout,
    chain: chainRecord,
    duel: run.duel,
  };
  // Practice runs: the payout is granted locally once the tape verifies, as the chain would require.
  // Runs on chain are paid by the mint lock when the result is recorded and claimed.
  const check = engine.verifyTape(engine.tape(handle));
  if (!run.chain && !run.duel && check.ok && check.state_hash === result.state_hash) {
    const p = st().profile;
    if (payout.kind === "card") {
      const collection = [...p.collection];
      collection[payout.card] += 1;
      await saveProfile({ collection });
    } else if (payout.kind === "shards") {
      await saveProfile({ shards: p.shards + payout.n });
    }
  }
  // Added to the stored history (read again, never written over from memory); old records beyond the cap
  // go, but never one that still has something to collect.
  await editHistory((list) => [record, ...list]);
  await db.del("current");
  sfx(result.status === "cleared" ? "clear" : "extinguish");
  st().set({ hasSaved: false, result: latestOf(record) });
  setTimeout(() => st().go("result"), 900);
}

function toPayout(p: { token: number; amount: string } | null, full: boolean): Payout {
  if (!p) return { kind: "none" };
  if (p.token === 6) return { kind: "shards", n: Number(p.amount) };
  return { kind: "card", card: p.token, tier: full ? "full" : "lower" };
}

// ------------------------------------------------------------------ chain

export async function refreshWallet() {
  if (!chain.MOCK && !chain.getSigner()) return st().set({ wallet: null });
  st().set({ walletLoading: true });
  try {
    st().set({ wallet: await chain.readAccount() });
  } catch (e) {
    console.error(e);
  } finally {
    st().set({ walletLoading: false });
  }
  void refreshCosmetics();
}

// ---------------------------------------------------------------- cosmetics

/** Reads which cosmetics the wallet holds, and takes off any it no longer holds. */
export async function refreshCosmetics() {
  const signer = chain.getSigner();
  if (!fiber.enabled() || !signer) return;
  try {
    const info = await fiber.operatorInfo();
    if (!info.cosmetics) return;
    const lock = (await signer.getRecommendedAddressObj()).script;
    const owned = await fiber.ownedCosmetics(chain.client, lock, info.cosmetics);
    st().set({ ownedCosmetics: owned });
    const eq = { ...(st().profile.cosmetics ?? {}) };
    let changed = false;
    for (const k of Object.keys(eq) as (keyof typeof eq)[]) {
      if (eq[k] !== undefined && !owned.includes(eq[k]!)) {
        delete eq[k];
        changed = true;
      }
    }
    if (changed) await saveProfile({ cosmetics: eq });
  } catch (e) {
    console.warn("cosmetics:", (e as Error).message);
  }
}

/** Equips a cosmetic the wallet holds, or takes one kind off. Only how the table looks changes. */
export async function equipCosmetic(kind: CosmeticKind, id: number | undefined) {
  if (id !== undefined && !st().ownedCosmetics.includes(id)) return;
  const eq = { ...(st().profile.cosmetics ?? {}) };
  if (id === undefined) delete eq[kind];
  else eq[kind] = id;
  await saveProfile({ cosmetics: eq });
}

/** The token type an offer holds: a card's, or a cosmetic's. */
async function offerType(o: { item?: number }) {
  if (o.item === undefined) return undefined;
  const item = (await fiber.operatorInfo()).cosmetics?.items.find((x) => x.id === o.item);
  if (!item) throw new Error("unknown cosmetic");
  return item.script;
}

const L = () => st().profile.lang;
const STEP_TEXT = {
  build: { en: "Build the transaction", zh: "构建交易" },
  sign: { en: "Sign in your wallet", zh: "在钱包中签名" },
  send: { en: "Send to the network", zh: "发送到网络" },
  commit: { en: "Wait for a block", zh: "等待出块" },
};

/** Runs one chain transaction with a progress panel; returns null if it failed. */
async function withOp<T>(title: string, run: (progress: chain.Progress) => Promise<T>, prefix: ChainOp["steps"] = [], keyless = false): Promise<T | null> {
  // A keyless transaction (the claim under the result lock) has no signing step.
  const kinds = keyless ? (["build", "send", "commit"] as const) : (["build", "sign", "send", "commit"] as const);
  const steps = [...prefix, ...kinds.map((k) => ({ label: STEP_TEXT[k][L()], state: "todo" as const }))];
  const at = prefix.length;
  const op: ChainOp = { title, steps, keyless };
  st().set({ op });
  const update = (i: number, state: ChainOp["steps"][number]["state"], hash?: string) => {
    const cur = st().op;
    if (!cur) return;
    const steps = cur.steps.map((s, j) => (j < i && s.state === "active" ? { ...s, state: "done" as const } : j === i ? { ...s, state, hash: hash ?? s.hash } : s));
    st().set({ op: { ...cur, steps } });
  };
  try {
    const out = await run((step, info) => {
      const i = (kinds as readonly string[]).indexOf(step);
      if (i >= 0) update(at + i, "active", info?.hash);
    });
    const cur = st().op!;
    st().set({ op: { ...cur, steps: cur.steps.map((s) => (s.state === "active" ? { ...s, state: "done" } : s)), done: true } });
    return out;
  } catch (e) {
    const cur = st().op!;
    const msg =
      e instanceof chain.BlockChanged
        ? L() === "zh"
          ? "开局所在的区块被测试网重组替换了，这一局的种子随之改变，旧的磁带无法验证。run cell 还在你的钱包里：在账本里点「继续」，会用新的种子重新开始这一局。"
          : "The testnet replaced the block that opened this run, so its seed changed and this tape cannot be verified. The run cell is still in your wallet: press Play in the Ledger to start it again on the new seed."
        : String((e as Error)?.message ?? e).slice(0, 400);
    st().set({ op: { ...cur, steps: cur.steps.map((s) => (s.state === "active" ? { ...s, state: "error" } : s)), error: msg } });
    console.error(e);
    return null;
  }
}

/** Opens a run on chain, then starts it on the seed the block gives. */
export async function newChainRun(loadout: number[]) {
  const opened = await withOp(L() === "zh" ? "链上开局" : "Open a run on chain", (p) => chain.openRun(loadout, p));
  if (!opened) return;
  const chainRun: ChainRun = { openTx: opened.openTx, blockHash: opened.blockHash, runData: opened.runData };
  st().set({ op: null });
  newRun(loadout, { blockHash: fromHex(opened.blockHash), outPoint: chain.outPointBytes(opened.openTx, 0), chain: chainRun });
  void refreshWallet();
}

/**
 * Plays a run that is open on chain: continues the saved tape if this device has
 * it, or starts it from its seed (run opened elsewhere, or the save was lost).
 */
export async function playOpenRun(cell: chain.CellRef) {
  const saved = await db.get<SavedRun>("current");
  try {
    const blockHash = await chain.blockOf(cell.txHash);
    // The saved run is only good if its block is still the one that holds the run cell.
    if (saved?.chain?.openTx === cell.txHash && saved.chain.blockHash === blockHash) return continueRun();
    const chainRun: ChainRun = { openTx: cell.txHash, blockHash, runData: cell.data };
    newRun(chain.loadoutOf(cell.data), { blockHash: fromHex(blockHash), outPoint: chain.outPointBytes(cell.txHash, cell.index), chain: chainRun });
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
}

// ------------------------------------------------------------------ run history

/**
 * The run history is changed one record at a time, by key, on what is stored (another tab, or this one
 * earlier, may have written since this tab read it): read, merged with this tab's copy, changed, written
 * back. A field once set on a run (its close, its claim, its result cell, its bounty token and bounty) is
 * never taken off by a merge, whichever copy is older.
 */
export const recKey = (r: TapeRecord) => (r.chain ? `run:${String(r.chain.openTx).toLowerCase()}:${String(r.chain.blockHash).toLowerCase()}` : `tape:${r.id}:${r.date}`);

/** Where a run's bounty token is also kept, on its own, until its bounty is collected. */
const tokenKey = (openTx: string) => `embers.bountyToken.${openTx.toLowerCase()}`;

type Bounty = NonNullable<ChainRecord["bounty"]>;
const isBounty = (b: unknown): b is Bounty => !!b && typeof b === "object" && typeof (b as Bounty).paymentHash === "string" && typeof (b as Bounty).amount === "string";
/** The bounty payments of the lists, each once, in order. */
const unionBounties = (...lists: unknown[][]) => {
  const out: Bounty[] = [];
  for (const list of lists) for (const b of list) if (isBounty(b) && !out.some((x) => x.paymentHash === b.paymentHash)) out.push({ paymentHash: b.paymentHash, amount: b.amount });
  return out;
};
/** Every bounty payment the operator sent for a run, in the order asked; the last is the current one. */
export const bountiesOf = (c: ChainRecord | undefined): Bounty[] => (c ? unionBounties(Array.isArray(c.bounties) ? c.bounties : [], c.bounty ? [c.bounty] : []) : []);

/**
 * Two copies of one record: `b`'s fields, except that nothing set in `a` is unset (the first token is kept). The
 * bounty payments of both are kept (a union, in order); the current one is the last.
 */
function mergeRecord(a: TapeRecord, b: TapeRecord): TapeRecord {
  if (!a.chain || !b.chain) return { ...a, ...b, chain: b.chain ?? a.chain };
  const ca = a.chain;
  const cb = b.chain;
  const chain: ChainRecord = {
    ...ca,
    ...cb,
    closeTx: cb.closeTx ?? ca.closeTx,
    claimTx: cb.claimTx ?? ca.claimTx,
    bountyDone: cb.bountyDone ?? ca.bountyDone,
    // The token the close may already commit to is the first one.
    bountyToken: ca.bountyToken ?? cb.bountyToken,
    // A recorded result cell (with its transaction) over the one computed before recording.
    result: cb.result?.txHash ? cb.result : ca.result?.txHash ? ca.result : (cb.result ?? ca.result),
  };
  const bounties = unionBounties(bountiesOf(ca), bountiesOf(cb));
  chain.bounties = bounties.length ? bounties : undefined;
  chain.bounty = bounties.length ? bounties[bounties.length - 1] : undefined;
  return { ...a, ...b, chain };
}

/** The lists' records, one per key (merged), newest first. */
function mergeLists(...lists: TapeRecord[][]): TapeRecord[] {
  const by = new Map<string, TapeRecord>();
  for (const list of lists) {
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || typeof r !== "object" || (r.chain && typeof r.chain.openTx !== "string")) continue;
      const k = recKey(r);
      const had = by.get(k);
      by.set(k, had ? mergeRecord(had, r) : r);
    }
  }
  return [...by.values()].sort((x, y) => (y.date ?? 0) - (x.date ?? 0));
}

const earnsBounty = (r: TapeRecord) => r.status !== "conceded" && r.status !== "abandoned" && r.fights_passed > 0;

/**
 * Whether a run still has something to collect: a result to record or claim, or a bounty token whose bounty
 * was not collected. Such a record is never dropped (by the cap, or a delete).
 */
export function pendingRecord(r: TapeRecord) {
  const c = r.chain;
  if (!c) return false;
  if (!c.closeTx || (c.payout && !c.claimTx)) return true;
  if (bountiesOf(c).length) return !c.bountyDone;
  return !!c.bountyToken && earnsBounty(r);
}

/** How many records the history keeps, besides those with something still to collect. */
export const HISTORY_CAP = 40;
const capped = (list: TapeRecord[]) => list.filter((r, i) => i < HISTORY_CAP || pendingRecord(r));

/** Set when the browser keeps nothing (persist.ts fell back to memory: a private window, say). */
let memoryOnly = false;
let channel: BroadcastChannel | null = null;
let historyQueue: Promise<unknown> = Promise.resolve();

/** One history change at a time: in this tab (a queue) and across tabs (a Web Lock, where the browser has them). */
function exclusive<T>(f: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: { request?: (name: string, cb: () => Promise<T>) => Promise<T> } } }).navigator?.locks;
  const run = () => (typeof locks?.request === "function" ? locks.request("embers.history", f) : f());
  const p = historyQueue.then(run, run);
  historyQueue = p.catch(() => undefined);
  return p;
}

function showHistory(list: TapeRecord[]) {
  const r = st().result;
  st().set({ history: list, result: r ? (list.find((h) => recKey(h) === recKey(r)) ?? r) : r });
}

/** Changes the stored history: read again, merged with this tab's copy, edited, capped, written, shown. */
async function editHistory(edit: (list: TapeRecord[]) => TapeRecord[]): Promise<TapeRecord[]> {
  return exclusive(async () => {
    const stored = await db.get<TapeRecord[]>("history").catch(() => undefined);
    const next = capped(mergeLists(edit(mergeLists(Array.isArray(stored) ? stored : [], st().history))));
    memoryOnly = (await db.set("history", next)) === "memory";
    showHistory(next);
    try {
      channel?.postMessage("history");
    } catch {
      // closed: other tabs read it on their next change
    }
    return next;
  });
}

/** Reads the stored history again (another tab changed it): the stored records, with what this tab knows of each. */
async function reloadHistory() {
  const stored = await db.get<TapeRecord[]>("history").catch(() => undefined);
  if (!Array.isArray(stored)) return;
  const mine = new Map(st().history.map((h) => [recKey(h), h]));
  showHistory(mergeLists(stored).map((h) => (mine.has(recKey(h)) ? mergeRecord(mine.get(recKey(h))!, h) : h)));
}

/** Follows history changes made in other tabs (IndexedDB has no change event: they say so on a channel). */
function listenHistory() {
  const reload = () => void reloadHistory().catch((e) => console.warn("history:", (e as Error).message));
  try {
    channel = new BroadcastChannel("embers.history");
    channel.onmessage = reload;
  } catch {
    // no BroadcastChannel: the storage event below still covers the localStorage fallback
  }
  try {
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === "embers:history") reload();
    });
  } catch {
    // not in a window
  }
}

/** This tab's copy of a record (merged with `rec`). */
const latestOf = (rec: TapeRecord) => mergeLists(st().history, [rec]).find((h) => recKey(h) === recKey(rec)) ?? rec;

/** A record as stored now (merged with this tab's copy and `rec`), its bounty token filled in from its own key. */
async function latest(rec: TapeRecord): Promise<TapeRecord> {
  const stored = await db.get<TapeRecord[]>("history").catch(() => undefined);
  let r = mergeLists(Array.isArray(stored) ? stored : [], st().history, [rec]).find((h) => recKey(h) === recKey(rec)) ?? rec;
  if (r.chain && !r.chain.bountyToken) {
    const kept = await db.get<string>(tokenKey(r.chain.openTx)).catch(() => undefined);
    if (typeof kept === "string" && /^[0-9a-f]{64}$/.test(kept)) r = { ...r, chain: { ...r.chain, bountyToken: kept } };
  }
  return r;
}

/** Adds `patch` to a run's record (by key, on the stored history); returns the record as saved. */
async function patchRecord(rec: TapeRecord, patch: Partial<ChainRecord>): Promise<TapeRecord> {
  const k = recKey(rec);
  const list = await editHistory((list) => {
    const base = list.some((h) => recKey(h) === k) ? list : [rec, ...list];
    return base.map((h) => {
      if (recKey(h) !== k) return h;
      const m = mergeRecord(h, rec);
      return mergeRecord(m, { ...m, chain: { ...m.chain!, ...patch } });
    });
  });
  return list.find((h) => recKey(h) === k) ?? { ...rec, chain: { ...rec.chain!, ...patch } };
}

/** Runs whose Record is under way, by key: one at a time each (a second click does nothing). */
const recording = new Set<string>();
/** Runs whose "nothing is kept" warning the player has seen (memory-only storage). */
const warnedMemory = new Set<string>();

/** Records a finished run on chain (close), then claims its payout. One at a time per run. */
export async function submitRecord(record: TapeRecord) {
  if (!record.chain) return;
  const key = recKey(record);
  if (recording.has(key)) return;
  recording.add(key);
  st().set({ recording: [...st().recording, key] });
  try {
    await recordRun(record);
  } finally {
    recording.delete(key);
    st().set({ recording: st().recording.filter((k) => k !== key) });
  }
}

async function recordRun(record: TapeRecord) {
  // What is stored now, not the copy the button was drawn with: another tab may have recorded it meanwhile.
  let rec = await latest(record);
  const c = rec.chain!;
  const zh = L() === "zh";
  if (!c.closeTx) {
    // With the operator's rewards on, the close commits to this run's bounty secret (fiber.ts bountyKeys): to
    // the token that only this player can show to ask for its bounty, and to the payment hashes it is paid on,
    // whose preimages only this device knows. The secret is random, made once per run and saved (under its own
    // key and in the record) before the close is signed; every later try uses it again.
    let token = c.bountyToken;
    if (!token && fiber.enabled() && !chain.MOCK && chain.getSigner()) {
      token = fiber.newBountySecret();
      memoryOnly = (await db.set(tokenKey(c.openTx), token)) === "memory";
    }
    if (memoryOnly && (token || c.payout) && !warnedMemory.has(recKey(rec))) {
      warnedMemory.add(recKey(rec));
      st().set({
        op: {
          title: zh ? "这个浏览器不保存数据" : "This browser keeps nothing",
          steps: [],
          error: zh
            ? "这个窗口（隐私模式？）不让页面存任何东西：关掉标签页，这一局的赏金凭证和记录就没了，奖励可能领不到。换个普通窗口再记上链；一定要在这里记，就再点一次。"
            : "This window (private mode?) lets the page store nothing: once the tab closes, this run's bounty token and record are gone, and its rewards may not be collected. Record it from a normal window; to record it here anyway, press Record again.",
        },
      });
      if (token && !c.bountyToken) await patchRecord(rec, { bountyToken: token });
      return;
    }
    if (token && !c.bountyToken) rec = await patchRecord(rec, { bountyToken: token });
    // Another tab made one first: the record keeps the first (see mergeRecord), and so does its own key.
    if (rec.chain!.bountyToken && rec.chain!.bountyToken !== token) {
      token = rec.chain!.bountyToken;
      await db.set(tokenKey(c.openTx), token);
    }
    const bountyHash = token ? fiber.bountyCommitment(token) : undefined;
    // The bounty's hashes are taken at the LSP for this wallet before the close makes them public (a stranger
    // who took them first could keep the bounty from being paid). The receiver needs the wallet's seed (a
    // signature, once per device): if it cannot be had now, the close still commits to them and they are
    // registered when the bounty is asked for.
    if (token && earnsBounty(rec)) {
      const r = await connectFiber("user").catch(() => null);
      await r?.holdBounty(token, c.openTx).catch((e) => console.warn("bounty hashes:", (e as Error).message));
    }
    const closed = await withOp(zh ? "把结果记上链" : "Record the result on chain", async (p) => {
      p("build");
      // A close sent before (from a tab that was closed, or whose wait timed out) may have committed: the run
      // cell is then spent. Found on chain, it is taken as this run's close and nothing is signed again.
      const seen = await chain.closeOf(c.openTx, c.result!.data, bountyHash);
      if (seen === "live") return chain.closeRun(c.openTx, c.blockHash, fromHex(rec.hex), c.result!.data, p, bountyHash);
      if (seen) {
        if (bountyHash && !seen.matches) console.warn("the close found on chain does not commit to this run's bounty secret");
        return seen;
      }
      throw new Error(
        zh
          ? "这一局的 run cell 已经被花掉，但链上还找不到记录它的交易（可能还在等出块）。没有签名任何东西：过一分钟再试。"
          : "This run's cell is already spent, but no close of it is found on chain yet (it may still be waiting for a block). Nothing was signed: try again in a minute.",
      );
    });
    if (!closed) return;
    rec = await patchRecord(rec, { closeTx: closed.closeTx, result: closed.result });
  }
  const pay = rec.chain!.payout;
  // Under the keyless result lock, the claim needs no signature: the page sends it at once,
  // and a result that pays nothing simply gives the player's CKB back.
  if (!rec.chain!.claimTx && rec.chain!.result && (await chain.isKeyless(rec.chain!.result))) {
    const p = pay ? { token: pay.token, amount: BigInt(pay.amount) } : null;
    const claimed = await withOp(zh ? (pay ? "领取委托奖励（无需签名）" : "取回结果 Cell 的 CKB（无需签名）") : pay ? "Claim the commission (no signature)" : "Get the result cell's CKB back (no signature)", (pr) => chain.claimKeyless(rec.chain!.result!, p, pr), [], true);
    if (!claimed) return;
    rec = await patchRecord(rec, { claimTx: claimed.claimTx });
    if (pay) sfx("coin");
  } else if (pay && !rec.chain!.claimTx) {
    const claimed = await withOp(zh ? "领取委托奖励" : "Claim the commission", (p) => chain.claim(rec.chain!.result!, pay.token, BigInt(pay.amount), p));
    if (!claimed) return;
    rec = await patchRecord(rec, { claimTx: claimed.claimTx });
    sfx("coin");
  }
  void refreshWallet();
}

/** Claims any unclaimed result cell found in the wallet. */
export async function claimResultCell(cell: chain.CellRef) {
  const p = engine.payout(fromHex(cell.data));
  if (await chain.isKeyless(cell)) {
    const pay = p && !("error" in p) ? { token: p.token, amount: BigInt(p.amount) } : null;
    const done = await withOp(L() === "zh" ? "领取（无需签名）" : "Claim (no signature)", (pr) => chain.claimKeyless(cell, pay, pr), [], true);
    if (done && pay) sfx("coin");
    void refreshWallet();
    return;
  }
  if (!p || "error" in p) return;
  const done = await withOp(L() === "zh" ? "领取委托奖励" : "Claim the commission", (pr) => chain.claim(cell, p.token, BigInt(p.amount), pr));
  if (done) sfx("coin");
  void refreshWallet();
}

/** Gets the sponsor's starter grant into the connected wallet (no CKB, no signature). */
export async function getGrant() {
  const zh = L() === "zh";
  const op: ChainOp = {
    title: zh ? "新手赞助" : "Starter grant",
    steps: [{ label: zh ? "赞助池直接付到你的地址" : "The pool pays your address", state: "todo" }],
    note: zh ? "不需要你签名，也不需要你有 CKB。每个地址只能领一次。" : "No signature and no CKB needed. Each address gets one grant.",
  };
  st().set({ op });
  try {
    await chain.requestGrant((i, state, hash) => {
      const cur = st().op;
      if (!cur) return;
      st().set({ op: { ...cur, steps: cur.steps.map((s, j) => (j === i ? { ...s, state, hash: hash ?? s.hash } : s)) } });
    });
    st().set({ op: { ...st().op!, done: true } });
    sfx("coin");
  } catch (e) {
    const cur = st().op!;
    const text = e instanceof chain.AlreadyGranted ? (zh ? "这个地址已经领过新手赞助了（每个地址只能领一次）。" : "This address has already had its starter grant (one per address).") : String((e as Error).message ?? e).slice(0, 400);
    st().set({ op: { ...cur, steps: cur.steps.map((s) => (s.state === "active" || s.state === "todo" ? { ...s, state: "error" } : s)), error: text } });
  }
  void refreshWallet();
}

/** What a result cell pays, for display. */
export const payoutOf = (data: string) => {
  const p = engine.payout(fromHex(data));
  return p && !("error" in p) ? p : null;
};

export async function craft() {
  const p = st().profile;
  if (p.shards < 5) return;
  const card = random(1)[0] % 3;
  const collection = [...p.collection];
  collection[card] += 1;
  await saveProfile({ shards: p.shards - 5, collection });
  sfx("coin");
  return card;
}

/** Whether a run still has something to collect, counting a bounty token kept only under its own key. */
async function pendingWithToken(r: TapeRecord) {
  if (pendingRecord(r)) return true;
  const c = r.chain;
  if (!c || c.bountyToken || bountiesOf(c).length || !earnsBounty(r)) return false;
  const kept = await db.get<string>(tokenKey(c.openTx)).catch(() => undefined);
  return typeof kept === "string" && /^[0-9a-f]{64}$/.test(kept);
}

/** The runs "Erase local save" keeps: those with something still to collect (a reward, a bounty). */
export const keptOnErase = () => mergeLists(st().history).filter(pendingRecord).length;

/**
 * Erases the collection, the settings, the run in progress and the history, except the runs that still have
 * something to collect (a result to record or claim, a bounty token or bounty): those are kept, as a delete keeps
 * them. The history is changed as every change is (under the history lock, then told to other tabs).
 */
export async function eraseSave() {
  await db.del("profile");
  await db.del("current");
  const stored = await db.get<TapeRecord[]>("history").catch(() => undefined);
  const keep = new Set<string>();
  for (const r of mergeLists(Array.isArray(stored) ? stored : [], st().history)) if (await pendingWithToken(r)) keep.add(recKey(r));
  await editHistory((list) => list.filter((r) => pendingRecord(r) || keep.has(recKey(r))));
  st().set({ profile: { ...DEFAULT_PROFILE }, hasSaved: false });
}

export async function deleteTape(id: string) {
  const zh = L() === "zh";
  // A run that still has something to collect (a close to record, a reward to claim, a bounty) is kept.
  if (mergeLists(st().history, []).some((h) => h.id === id && pendingRecord(h))) {
    return st().notify(zh ? "这一局还有没领完的奖励，不能删除" : "This run still has a reward to collect: it is kept", "error");
  }
  await editHistory((list) => list.filter((h) => h.id !== id || pendingRecord(h)));
}

// ---------------------------------------------------------------------- replay

export function startReplay(hex: string) {
  stopReplay();
  const t = rebuild(hex);
  if (!t) return false;
  replayQueue = t.actions;
  st().set({
    run: { mode: "replay", loadout: t.loadout, commission: null, actionsTotal: t.actions.length, actionIndex: 0 },
    state: engine.state(handle),
    selected: [],
    preview: null,
    busy: false,
    replayPaused: false,
    modal: null,
  });
  st().go("game");
  scheduleReplay(900);
  return true;
}

function scheduleReplay(ms: number) {
  clearTimeout(replayTimer);
  replayTimer = window.setTimeout(replayStep, ms / st().profile.speed);
}

export async function replayStep(manual = false) {
  const s = st();
  if (!s.run || s.run.mode !== "replay") return;
  if (s.busy) return;
  if (s.replayPaused && !manual) return;
  const action = replayQueue.shift();
  if (!action) return;
  // Show what the player selected before the cards move.
  if (action[0] === 0x01 || action[0] === 0x02) {
    const selected = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => action[1] & (1 << i));
    s.set({ selected });
    updatePreview(action[0] === 0x01 ? selected : []);
    await new Promise((r) => setTimeout(r, 650 / s.profile.speed));
    st().set({ selected: [] });
  }
  const run = st().run!;
  st().set({ run: { ...run, actionIndex: (run.actionIndex ?? 0) + 1 } });
  await act(action);
  if (replayQueue.length && !st().replayPaused) scheduleReplay(action[0] >= 0x10 && action[0] < 0x20 ? 700 : 450);
}

export function setReplayPaused(paused: boolean) {
  st().set({ replayPaused: paused });
  if (!paused) scheduleReplay(100);
}

export function stopReplay() {
  clearTimeout(replayTimer);
  replayQueue = [];
}

export function exitRun() {
  stopReplay();
  st().set({ modal: null, selected: [], preview: null });
  st().go("title");
}

export function verifyHex(hex: string) {
  const bytes = fromHex(hex);
  return { decoded: engine.decodeTape(bytes), verdict: engine.verifyTape(bytes), size: bytes.length };
}

export function currentTape(): Uint8Array | null {
  return handle >= 0 ? engine.tape(handle) : null;
}

/** Preview of any mask (used by the play-testing bot). */
export const previewMask = (m: number) => (handle >= 0 ? engine.preview(handle, m) : null);

// ------------------------------------------------------------------ duels

/** What a duel player keeps on this device until the reveal. */
type DuelSecret = { salt: string; tape: string; side: 0 | 1; result: { status: string; fights_passed: number; embers: number; total_settlement: number } };

export const duelSecret = (id: string) => db.get<DuelSecret>(`duel:${id}`);

export async function refreshDuels() {
  if (!duel.DUELS) return;
  st().set({ duelsLoading: true });
  try {
    st().set({ duels: await duel.list() });
  } catch (e) {
    console.error(e);
    st().notify(String((e as Error).message ?? e).slice(0, 200), "error");
  } finally {
    st().set({ duelsLoading: false });
  }
}

/** The live duel cell of a match, read again (it moves with every commit and reveal). */
async function current(id: string) {
  await refreshDuels();
  const dc = st().duels?.find((x) => duel.duelId(x) === id);
  if (!dc) throw new Error(L() === "zh" ? "找不到这场对决（可能已结算）" : "Duel not found (it may be settled)");
  return dc;
}

async function duelOp(title: string, f: (p: chain.Progress) => Promise<unknown>, keyless = false) {
  // The duel cell moves with every step. If the indexer still showed a cell the
  // rival had just spent, read it again and rebuild.
  const retrying = async (p: chain.Progress) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await f(p);
      } catch (e) {
        // Only the node's refusal after sending, naming a gone input: never a signing error (a declined prompt).
        if (attempt >= 4 || !chain.inputGone(e)) throw e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  const done = await withOp(title, retrying, [], keyless);
  void refreshDuels();
  void refreshWallet();
  return done;
}

/** The shortest commit and reveal windows a duel is accepted with: a rival's bot needs only minutes. */
export const MIN_ACCEPT_WINDOW = 15 * 60;

export async function offerDuel(o: duel.Offer) {
  const zh = L() === "zh";
  return duelOp(zh ? "发起对决" : "Offer a duel", (p) => duel.offer(o, p));
}

export async function cancelDuel(dc: duel.DuelCell) {
  return duelOp(L() === "zh" ? "撤回对决" : "Withdraw the offer", (p) => duel.cancel(dc, p));
}

/** Accepts an offer, then starts the run on the match's seed. */
export async function acceptDuel(dc: duel.DuelCell, loadout: number[]) {
  const zh = L() === "zh";
  // A window of minutes lets the offerer commit, close and reveal before this player has played.
  if (dc.duel.commitWindow < MIN_ACCEPT_WINDOW || dc.duel.revealWindow < MIN_ACCEPT_WINDOW) {
    return st().notify(zh ? "这场对决的承诺或揭示时限不到 15 分钟，不能接受" : "This duel's commit or reveal window is under 15 minutes: it cannot be accepted", "error");
  }
  const hash = await duelOp(zh ? "接受对决" : "Accept the duel", (p) => duel.accept(dc, loadout, p));
  if (!hash) return;
  st().set({ op: null });
  await playDuel(String(hash));
}

/** Plays a match: on its seed, with the cards this side brings. */
export async function playDuel(id: string) {
  const zh = L() === "zh";
  if (await duelSecret(id)) return st().notify(zh ? "这场对决你已经打完了" : "You have already played this duel", "info");
  const saved = await db.get<SavedRun>("current");
  if (saved?.duel?.id === id) return continueRun();
  const op: ChainOp = {
    title: zh ? "准备对决" : "Getting the duel ready",
    steps: [{ label: zh ? "等待对决所在区块确认（约 30 秒）" : "Waiting for the match's block to settle (about 30 s)", state: "active" }],
  };
  st().set({ op });
  try {
    const dc = await current(id);
    const side = duel.sideOf(dc.duel, st().wallet?.lockHash ?? "");
    if (side === null) throw new Error(zh ? "你不在这场对决里" : "You are not in this duel");
    const seed = await duel.seedOf(dc);
    st().set({ op: null });
    newRun(dc.duel.sides[side].loadout, { blockHash: fromHex(seed.blockHash), outPoint: seed.outPoint, duel: { id, side } });
  } catch (e) {
    st().set({ op: { ...op, steps: [{ ...op.steps[0], state: "error" }], error: String((e as Error).message ?? e) } });
  }
}

/** Posts the commitment to this device's tape. */
export async function commitDuel(id: string) {
  const zh = L() === "zh";
  const secret = await duelSecret(id);
  if (!secret) return st().notify(zh ? "这台设备上没有这场对决的磁带" : "This device has no tape for this duel", "error");
  return duelOp(zh ? "提交承诺" : "Commit your result", async (p) => {
    const dc = await current(id);
    const lockHash = dc.duel.sides[secret.side].lockHash;
    const hash = duel.D.commitment(lockHash, fromHex(secret.salt), fromHex(secret.tape));
    return duel.commit(dc, secret.side, hash, p);
  });
}

export async function closeDuel(id: string) {
  return duelOp(L() === "zh" ? "结束承诺期" : "Close the commit window", async (p) => duel.close(await current(id), p));
}

/** Reveals this device's salt and tape; the script replays it. */
export async function revealDuel(id: string) {
  const zh = L() === "zh";
  const secret = await duelSecret(id);
  if (!secret) return st().notify(zh ? "这台设备上没有这场对决的磁带" : "This device has no tape for this duel", "error");
  return duelOp(zh ? "揭示磁带（脚本重放）" : "Reveal your tape (the script replays it)", async (p) =>
    duel.reveal(await current(id), secret.side, fromHex(secret.salt), fromHex(secret.tape), secret.result, p),
  );
}

export async function resolveDuel(id: string) {
  const zh = L() === "zh";
  // A resolve spends only the duel cell and its stakes, and pays its fee out of A's deposit: nobody signs it.
  const done = await duelOp(zh ? "结算对决" : "Settle the duel", async (p) => duel.resolve(await current(id), p), true);
  if (done) {
    await db.del(`duel:${id}`);
    sfx("coin");
  }
  return done;
}

// ---------------------------------------------------------------- Fiber bounties

let receiver: fiber.Receiver | null = null;
let receiverFor = "";
let fiberTimer: ReturnType<typeof loop> | undefined;
let marketLoop: ReturnType<typeof loop> | undefined;

/** Bounty states with something still moving (a payment held, a claim cell confirming, a claim landing, a refund). */
const MOVING = new Set(["sending", "forwarding", "confirming", "claiming", "returning"]);

/**
 * Whether the receiver must be polled fast: a payment to this wallet is moving, a run's bounty was asked for and has
 * not arrived, a card of this wallet's is locked for a buyer (its proceeds are collected at once), or the screen
 * that shows bounties is open.
 */
function fiberBusy() {
  const s = st();
  if (s.screen === "fiber" || s.screen === "result") return true;
  if (s.fiber.bounties.some((b) => MOVING.has(b.status))) return true;
  if (s.history.some((h) => !h.chain?.bountyDone && bountiesOf(h.chain).length > 0 && !s.fiber.bounties.some((b) => b.paymentHash === bountiesOf(h.chain).at(-1)!.paymentHash && (b.status === "arrived" || b.status === "returned")))) return true;
  const me = s.wallet?.lockHash;
  return !!me && s.market.offers.some((o) => o.seller.lockHash === me && o.state === "locked");
}

/** Whether the market tick must run fast: the market is open, or a trade of this wallet's is under way. */
function marketBusy() {
  const s = st();
  if (s.screen === "market") return true;
  const me = s.wallet?.lockHash;
  if (!me) return false;
  if (s.market.offers.some((o) => (o.seller.lockHash === me || o.buyer?.lockHash === me) && o.state === "locked")) return true;
  return Object.values(buyBook(me).all()).some((r) => !r.done);
}
/** The registration under way, if any: every call meanwhile gets the same one (one wallet prompt at a time). */
let connecting: { key: string; prompt: fiber.SeedPrompt; done: Promise<fiber.Receiver | null> } | null = null;
const PROMPT_LEVEL: Record<fiber.SeedPrompt, number> = { never: 0, auto: 1, user: 2 };
/** Bumped by resetFiber: a registration started before it is not kept. */
let fiberEpoch = 0;
/** While the saved node does not answer (the L1-only receiver is open), it is asked again this often. */
export const NODE_RECHECK_MS = 60_000;
let nodeCheckedAt = 0;

/** Makes `r` this page's receiver: the runs' bounties are expected on it, and it is polled. */
function adoptReceiver(r: fiber.Receiver, key: string) {
  receiver = r;
  receiverFor = key;
  nodeCheckedAt = Date.now();
  // What the operator said it sent for each run: a bounty is collected only if it is that, in the coin.
  // One that names a hash in use for something else is refused (and the rest still recorded).
  for (const h of st().history) {
    for (const b of bountiesOf(h.chain)) {
      try {
        r.expect(b.paymentHash, BigInt(b.amount));
      } catch (e) {
        console.warn("bounty:", (e as Error).message);
      }
    }
  }
  // A saved node that did not answer: the L1-only receiver (path B) is used meanwhile, and the player told.
  st().set({ fiber: { state: "ready", receiverId: r.receiverId, node: r.node?.pubkey, bounties: [], warning: r.nodeDown } });
}

/**
 * The saved node did not answer when the receiver opened (the L1-only one is in use): asked again at most every
 * NODE_RECHECK_MS (or at once, `now`). Once it answers, the receiver is opened again with it (no wallet prompt:
 * the seed is on this device); the L1-only one is then followed as an earlier receiver.
 */
async function reopenIfNodeBack(now = false) {
  const r = receiver;
  const node = st().profile.fiberNode || undefined;
  const signer = chain.getSigner();
  if (!r?.nodeDown || !node || !signer || (!now && Date.now() - nodeCheckedAt < NODE_RECHECK_MS)) return;
  nodeCheckedAt = Date.now();
  if (!(await fiber.nodePubkey(node).then(() => true, () => false))) return;
  const epoch = fiberEpoch;
  const key = receiverFor;
  const next = await fiber.Receiver.open(signer, node, "never").catch((e) => {
    console.warn("fiber node:", (e as Error).message);
    return null;
  });
  if (!next || next.nodeDown || epoch !== fiberEpoch || receiver !== r) return;
  adoptReceiver(next, key);
}

/**
 * Registers this wallet with the operator's LSP (one signature, once per wallet) and starts watching bounties.
 * `prompt` (see fiber.SeedPrompt): "user" for the player's own clicks; "auto" when a screen opens; "never"
 * from timers and renders, which connect only with a seed already on this device and never open a prompt.
 */
export async function connectFiber(prompt: fiber.SeedPrompt = "user"): Promise<fiber.Receiver | null> {
  const signer = chain.getSigner();
  if (!fiber.enabled() || !signer) return null;
  const node = st().profile.fiberNode || undefined;
  const key = `${(await signer.getRecommendedAddressObj()).script.hash()}|${node ?? ""}`;
  if (receiver && receiverFor === key) {
    // The player's own click: a node that did not answer is asked again at once.
    if (prompt === "user" && receiver.nodeDown) await reopenIfNodeBack(true);
    return receiver;
  }
  if (connecting?.key === key) {
    if (PROMPT_LEVEL[connecting.prompt] >= PROMPT_LEVEL[prompt]) return connecting.done;
    // A quieter registration is under way (it may stop for want of a seed): this call may ask, after it.
    const got = await connecting.done;
    return got ?? connectFiber(prompt);
  }
  const epoch = fiberEpoch;
  // Quiet: no "connecting" shown for a call that may only find there is no seed yet.
  if (prompt !== "never") st().set({ fiber: { ...st().fiber, state: "connecting", error: undefined } });
  const done = (async () => {
    try {
      const r = await fiber.Receiver.open(signer, node, prompt);
      if (epoch !== fiberEpoch) return null;
      adoptReceiver(r, key);
      void pollFiber();
      fiberTimer ??= loop(pollFiber, () => pace(fiberBusy()));
      return r;
    } catch (e) {
      if (epoch !== fiberEpoch) return null;
      // No seed, and this call was not to ask for one: nothing changes.
      if (prompt === "never" && (e as Error)?.name === "NoSeed") return null;
      receiver = null;
      st().set({ fiber: { ...st().fiber, state: "error", error: String((e as Error)?.message ?? e) } });
      return null;
    }
  })();
  connecting = { key, prompt, done };
  void done.finally(() => {
    if (connecting?.done === done) connecting = null;
  });
  return done;
}

/**
 * The receiver whose poll is under way, if any. Polls of one receiver never overlap; a new receiver (another node,
 * a reset) polls at once, even while a poll of the one before it is still waiting on the network, and what that
 * late poll finds is not shown.
 */
let polling: fiber.Receiver | null = null;
export async function pollFiber() {
  await reopenIfNodeBack();
  const r = receiver;
  if (!r || polling === r) return;
  polling = r;
  try {
    const bounties = await r.poll();
    // Proceeds of a card sale are claimed at once: the buyer gets the card only when the seller is paid.
    for (const b of bounties) if (b.status === "ready" && r.isSale(b.paymentHash)) await r.claim(b.paymentHash).catch(() => undefined);
    if (receiver !== r) return;
    const before = new Map(st().fiber.bounties.map((b) => [b.paymentHash, b.status]));
    st().set({ fiber: { ...st().fiber, bounties, error: undefined } });
    for (const b of bounties) if (b.status === "arrived" && before.get(b.paymentHash) && before.get(b.paymentHash) !== "arrived") sfx("coin");
    // A run's bounty that arrived (any of its payments, on this device's own evidence: see fiber.ts describe): its
    // record says so, and its token (kept on its own until now) is let go.
    const arrived = new Set(bounties.filter((b) => b.status === "arrived").map((b) => b.paymentHash));
    for (const h of st().history) {
      const c = h.chain;
      if (!c || c.bountyDone || !bountiesOf(c).some((b) => arrived.has(b.paymentHash))) continue;
      await patchRecord(h, { bountyDone: true });
      await db.del(tokenKey(c.openTx));
    }
  } catch (e) {
    if (receiver === r) st().set({ fiber: { ...st().fiber, error: String((e as Error).message ?? e) } });
  } finally {
    if (polling === r) polling = null;
  }
}

/** Whether the receiver reports this payment returned to the operator (unclaimed in time, or no route). */
const bountyReturned = (paymentHash: string) => st().fiber.bounties.some((b) => b.paymentHash === paymentHash && b.status === "returned");

/**
 * Asks the operator for a recorded run's Fiber bounty. Waits for the confirmations the operator needs. Asked
 * again once the receiver reports the run's current payment returned: the operator pays a failed bounty again,
 * on a new payment, which is added to the run's list (the bounty is collected once any of them arrived).
 */
export async function requestBounty(clicked: TapeRecord) {
  const zh = L() === "zh";
  if (!clicked.chain) return;
  // The record as stored now: another tab may have asked already, and the token may be only under its own key.
  const record = await latest(clicked);
  const result = record.chain?.result;
  if (!result?.txHash) return;
  if (record.chain?.bountyDone) return st().notify(zh ? "这一局的赏金已经到账" : "This run's bounty has arrived", "good");
  const asked = bountiesOf(record.chain);
  const current = asked[asked.length - 1];
  if (current && !bountyReturned(current.paymentHash)) {
    // Already on its way: say so, and follow it (quietly: a seed already on this device) so its state shows.
    st().notify(zh ? "赏金已经发出，正在送达。没有 Fiber 节点时，到了之后在链上领取。" : "The bounty is on its way. Without a Fiber node, claim it on chain once it is ready.", "info");
    void connectFiber("never").then((r) => (r ? pollFiber() : undefined));
    return;
  }
  const r = await connectFiber("user");
  if (!r) return st().notify(st().fiber.error ?? (zh ? "连不上 Fiber 奖励服务" : "Fiber rewards are unavailable"), "error");
  for (let i = 0; ; i++) {
    try {
      // The run's own secret: its close committed to the token and hashes that follow from it.
      const secret = record.chain!.bountyToken;
      if (!secret) return st().notify(zh ? "这一局没有赏金凭证（在这台设备上记录的才有）" : "This run has no bounty secret on this device", "error");
      const sent = await r.requestBounty(result, record.chain!.openTx, secret);
      if (asked.some((b) => b.paymentHash === sent.paymentHash)) {
        // The same payment again: the operator found the earlier one went out after all.
        st().notify(zh ? "运营方说之前那笔已经付出" : "The operator says the earlier payment went out after all", "info");
        void pollFiber();
        return;
      }
      r.expect(sent.paymentHash, BigInt(sent.amount));
      // Only the bounty is added, to the record as stored by then (a claim that completed meanwhile stays); the
      // earlier payments stay in its list.
      const bounty = { paymentHash: sent.paymentHash, amount: sent.amount };
      await patchRecord(record, { bounty, bounties: [...asked, bounty] });
      st().notify(zh ? "赏金已经通过 Fiber 发出" : "Bounty sent over Fiber", "good");
      void pollFiber();
      return;
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (/confirmations/.test(msg) && i < 40) {
        st().notify(zh ? "等结果再确认几个区块…" : "Waiting for a few more blocks…");
        await new Promise((res) => setTimeout(res, 6000));
        continue;
      }
      return st().notify(msg, "error");
    }
  }
}

/** Path B: claims a bounty's claim cell on L1 (no signature). */
export async function claimBounty(paymentHash: string) {
  if (!receiver) return;
  try {
    await receiver.claim(paymentHash);
    void pollFiber();
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
}

/**
 * What is still on its way to this wallet: bounties and sales not yet arrived (or returned), and runs whose
 * bounty was sent and not collected. Changing the Fiber node registers another receiver; these are still
 * followed on the old one, but the player is told first.
 */
export function pendingReceipts() {
  const open = st().fiber.bounties.filter((b) => b.status !== "arrived" && b.status !== "returned").length;
  const runs = st().history.filter((h) => {
    const all = bountiesOf(h.chain);
    return all.length && !h.chain!.bountyDone && !st().fiber.bounties.some((b) => b.paymentHash === all[all.length - 1].paymentHash);
  }).length;
  const me = st().wallet?.lockHash;
  const sales = me ? st().market.offers.filter((o) => o.seller.lockHash === me && o.state === "locked").length : 0;
  return open + runs + sales;
}

export function resetFiber() {
  receiver = null;
  receiverFor = "";
  connecting = null;
  fiberEpoch++;
  st().set({ fiber: { state: "off", bounties: [] } });
}
chain.onSignerChange(() => {
  resetFiber();
  // A wallet whose lock anyone can unlock is refused at connect: each flow takes its input as its owner's word.
  const why = chain.signerRefusal();
  if (!why) return;
  const zh = L() === "zh";
  const error =
    why === "anyone-can-pay"
      ? zh
        ? "这个钱包的锁谁都能解（anyone-can-pay，或 ACP 模式的 omnilock）：别人能冒充你撤回对决、提交承诺、处置挂单。请换一个普通地址的钱包。"
        : "This wallet's lock lets anyone spend its cells (anyone-can-pay, or omnilock in ACP mode): anyone could withdraw your duels, commit for you or move your offers. Connect a wallet with a plain address."
      : zh
        ? "读不到这个钱包的锁，没有连接。"
        : "Could not read this wallet's lock: it was not connected.";
  st().set({ op: { title: zh ? "钱包未连接" : "Wallet not connected", steps: [], error } });
});

// ---------------------------------------------------------------- card market

/**
 * What this device listed (as a seller) or took (as a buyer), kept in localStorage per wallet. The page
 * acts only on these and checks the board against them: the board alone never moves a card or money.
 * A sell record also keeps the lock it made for a Fiber buyer, so the card is refunded after expiry.
 */
export type SellRecord = {
  id: string;
  l1: { txHash: string; index: number };
  token: number;
  amount: string;
  price: string;
  lock?: { txHash: string; index: number };
  /** When the lock was first read as not live: the record goes only once it is known spent (see lockLooked). */
  lockMissingSinceMs?: number;
  /** The refund this page sent for the lock: once it is committed, the lock is known spent. */
  refundTx?: string;
};
type BuyRecord = {
  id: string;
  l1: { txHash: string; index: number };
  token: number;
  item?: number;
  amount: string;
  price: string;
  seller: MarketOffer["seller"];
  /** When this page took it: a board that does not list it yet is given a minute. */
  takenAtMs?: number;
  /** From the board once the seller locked the card; kept before paying, so the card is claimed even if the board drops the offer. */
  lock?: { txHash: string; index: number };
  invoice?: string;
  paymentHash?: string;
  paid?: boolean;
  /** Set (and saved) right before the node is asked to pay: from then on it is never asked again unless it reports the payment Failed. */
  sending?: boolean;
  claimTx?: string;
  done?: boolean;
};
/**
 * A book of records, keyed by `keyOf`. Records an older page saved under another key move to their own;
 * when two land on one key, `prefer` picks the one kept. `keep` names records `drop` never deletes.
 */
function records<T extends { id: string }>(kind: "sell" | "buy", me: string, keyOf: (r: T) => string, prefer: (a: T, b: T) => T = (_, b) => b, keep: (r: T) => boolean = () => false) {
  const key = `embers.market.${kind}.${me}`;
  const all = (): Record<string, T> => {
    let a: Record<string, T>;
    try {
      a = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, T>;
    } catch {
      return {};
    }
    const out: Record<string, T> = {};
    for (const r of Object.values(a ?? {})) {
      let k: string;
      try {
        k = keyOf(r);
      } catch {
        continue; // malformed: not this page's
      }
      out[k] = out[k] ? prefer(out[k], r) : r;
    }
    // Saved as moved, so that what is kept is decided once.
    const was = Object.keys(a ?? {});
    if (was.length !== Object.keys(out).length || was.some((k) => !(k in out))) save(out);
    return out;
  };
  function save(a: Record<string, T>) {
    localStorage.setItem(key, JSON.stringify(a));
  }
  return {
    all,
    get: (k: string) => all()[k] as T | undefined,
    put: (r: T) => save({ ...all(), [keyOf(r)]: r }),
    drop: (k: string) => {
      const a = all();
      if (!a[k] || keep(a[k])) return;
      delete a[k];
      save(a);
    },
  };
}
/** An out point as a record key. */
const cellKey = (c: { txHash: string; index: number }) => `${c.txHash.toLowerCase()}:${Number(c.index)}`;
/** How far a trade got: paid, then locked for this page, then only taken. */
const progress = (r: BuyRecord) => (r.paid ? 2 : r.lock ? 1 : 0);
/**
 * What this page bought, keyed by the offer cell (the board's id is only a label the board may reuse). Of two
 * older records for one offer cell the paid one is kept, then the locked one, then the newer; a paid or
 * locked record is never dropped (its card is still to be claimed from it).
 */
const buyBook = (me: string) =>
  records<BuyRecord>(
    "buy",
    me,
    (r) => cellKey(r.l1),
    (a, b) => (progress(a) !== progress(b) ? (progress(a) > progress(b) ? a : b) : (b.takenAtMs ?? 0) >= (a.takenAtMs ?? 0) ? b : a),
    (r) => !!r.paid || !!r.lock,
  );
/**
 * Writes a trade's record merged with the one stored under its key now (another tab, or a tick that began on an
 * older copy, may have written since): the lock, invoice and hash once set are kept, `sending`, `paid` and `done`
 * once set are never unset, nor is `claimTx`. The one exception is `failed`: the node reported the payment Failed,
 * and only then is `paid` taken off (so that it is paid again).
 */
function mergeBuy(now: BuyRecord | undefined, rec: BuyRecord, failed = false): BuyRecord {
  if (!now) return rec;
  return {
    ...now,
    ...rec,
    lock: now.lock ?? rec.lock,
    invoice: now.invoice ?? rec.invoice,
    paymentHash: now.paymentHash ?? rec.paymentHash,
    sending: rec.sending || now.sending || undefined,
    paid: failed ? false : rec.paid || now.paid || undefined,
    claimTx: rec.claimTx ?? now.claimTx,
    done: rec.done || now.done || undefined,
  };
}
function putBuy(book: ReturnType<typeof buyBook>, rec: BuyRecord, failed = false) {
  const merged = mergeBuy(book.get(cellKey(rec.l1)), rec, failed);
  book.put(merged);
  return merged;
}
/** What this device listed, keyed by the offer cell; of two older records for one cell, the one with a lock to refund. */
const sellBook = (me: string) => records<SellRecord>("sell", me, (r) => cellKey(r.l1), (a, b) => (a.lock && !b.lock ? a : b));
/**
 * This device's own listing of the offer a board row shows: the record of the row's offer cell, and only if
 * the board's id for it is the one this device was given. Every action on a row goes through this.
 */
export function listingOf(me: string, o: { id: string; l1?: { txHash: string; index: number } }) {
  if (!o.l1) return undefined;
  const rec = sellBook(me).get(cellKey(o.l1));
  return rec && rec.id === o.id && sameCell(rec.l1, o.l1) ? rec : undefined;
}
/** A listing of this device's under a board id (for display and tests; actions use listingOf). */
export const listing = (me: string, id: string) => Object.values(sellBook(me).all()).find((r) => r.id === id);

// What the page takes from the board: anything else is dropped before it is shown or used.
const HEX32 = /^0x[0-9a-f]{64}$/;
const DECIMAL = /^\d{1,39}$/;
const OFFER_STATES = ["open", "taken", "locked", "done", "cancelled", "closed"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";
const isCell = (c: unknown) => isObj(c) && typeof c.txHash === "string" && HEX32.test(c.txHash) && Number.isInteger(c.index) && (c.index as number) >= 0 && (c.index as number) < 2 ** 32;
const isLock = (l: unknown) =>
  isObj(l) &&
  typeof l.codeHash === "string" &&
  HEX32.test(l.codeHash) &&
  ["type", "data", "data1", "data2"].includes(l.hashType as string) &&
  typeof l.args === "string" &&
  /^0x([0-9a-f]{2})*$/.test(l.args) &&
  (l.args.length - 2) / 2 <= MAX_LOCK_ARGS;
const isParty = (p: unknown) => isObj(p) && isLock(p.lock) && typeof p.lockHash === "string" && HEX32.test(p.lockHash);
const optional = (x: unknown, ok: (x: unknown) => boolean) => x === undefined || x === null || ok(x);
const isText = (max: number) => (x: unknown) => typeof x === "string" && x.length <= max;

/** Whether a board offer is well formed: decimal amounts, a known state, locks of at most 64 bytes of args. */
export function validOffer(o: unknown): o is MarketOffer {
  if (!isObj(o)) return false;
  const card = Number.isInteger(o.token) && (o.token as number) >= 0 && (o.token as number) <= 6 && o.item === undefined;
  const cosmetic = o.token === -1 && Number.isInteger(o.item) && (o.item as number) >= 0;
  return (
    typeof o.id === "string" &&
    /^[\w.-]{1,80}$/.test(o.id) &&
    (card || cosmetic) &&
    typeof o.amount === "string" &&
    DECIMAL.test(o.amount) &&
    typeof o.price === "string" &&
    DECIMAL.test(o.price) &&
    OFFER_STATES.includes(o.state as string) &&
    isParty(o.seller) &&
    typeof o.createdAtMs === "number" &&
    optional(o.l1, isCell) &&
    optional(o.buyer, isParty) &&
    optional(o.lock, isCell) &&
    optional(o.invoice, isText(4096)) &&
    optional(o.paymentHash, (x) => typeof x === "string" && HEX32.test(x)) &&
    optional(o.expiry, (x) => typeof x === "string" && DECIMAL.test(x)) &&
    optional(o.claimTx, (x) => typeof x === "string" && HEX32.test(x))
  );
}
/** The operator's shop, if the board names it well formed. */
const validShop = (x: unknown): x is NonNullable<ReturnType<typeof useStore.getState>["market"]["shop"]> =>
  isObj(x) &&
  typeof x.lockHash === "string" &&
  HEX32.test(x.lockHash) &&
  [x.buyBack, x.sell].every((a) => Array.isArray(a) && a.length >= 6 && a.every((v) => typeof v === "string" && DECIMAL.test(v)));
function sameCell(a?: { txHash: string; index: number }, b?: { txHash: string; index: number }) {
  return !!a && !!b && a.txHash.toLowerCase() === b.txHash.toLowerCase() && Number(a.index) === Number(b.index);
}

const busyOffers = new Set<string>();
/** Offers whose last step failed. A seller's (which needs the wallet) is retried only when the player asks, so a failure never loops wallet prompts; a buyer's trade (node payment and keyless claim, no wallet) is retried after STALL_RETRY_MS. */
const stalled = new Map<string, string>(); // a seller's offer id, or a trade's offer cell → its board id
/** When a trade stalled; it is tried again after STALL_RETRY_MS. */
const stalledAt = new Map<string, number>();
const STALL_RETRY_MS = 60_000;
export const retryOffer = (id: string) => {
  for (const [k, v] of stalled) if (k === id || v === id) stalled.delete(k);
  void marketTick();
};
const marketStatus = (id: string, text: string) => st().set({ market: { ...st().market, status: { ...st().market.status, [id]: text } } });
async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${fiber.OPERATOR_URL}${path}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
const myLock = async () => {
  const s = chain.getSigner();
  if (!s) throw new Error(L() === "zh" ? "先连接钱包" : "Connect a wallet first");
  const lock = (await s.getRecommendedAddressObj()).script;
  return { lock: { codeHash: lock.codeHash, hashType: lock.hashType, args: lock.args }, lockHash: lock.hash() };
};

export async function refreshMarket() {
  if (!fiber.enabled()) return;
  try {
    const got = await api<{ offers?: unknown; shop?: unknown }>("/api/market");
    const offers = (Array.isArray(got.offers) ? got.offers : []).filter(validOffer);
    st().set({ market: { ...st().market, offers, shop: validShop(got.shop) ? got.shop : undefined, error: undefined } });
  } catch (e) {
    st().set({ market: { ...st().market, error: String((e as Error).message ?? e) } });
  }
}

/** The lowest price the operator's board takes: 200 of the coin (8 decimals). */
export const MIN_PRICE = 200n * 100_000_000n;

/**
 * Lists a card for sale at `price` (in the coin's smallest unit): the card goes into an offer cell on L1
 * (one signature), so it can be bought with coin on L1 or over Fiber. Registers with the LSP first, so the
 * seller can be paid over Fiber too.
 */
export async function sellCard(token: number, price: bigint) {
  const zh = L() === "zh";
  // The board refuses less, but only after the card is in an offer cell anyone could buy at that price.
  if (price < MIN_PRICE) return st().notify(zh ? "价格至少 200 EMB" : "The price must be at least 200 EMB", "error");
  const r = await connectFiber("user");
  if (!r) return st().notify(st().fiber.error ?? "Fiber unavailable", "error");
  try {
    const me = await myLock();
    const coin = (await fiber.operatorInfo()).coin;
    const listed = await withOp(zh ? "挂单：把卡锁进 L1 上的挂单 Cell" : "List: lock the card in an offer cell on L1", (p) => swap.listCard({ token, amount: 1n, price, coin: coin.script, progress: p }));
    if (!listed) return;
    st().set({ op: null });
    // The board follows the chain and would find the offer cell anyway; this only saves the wait.
    const { id } = await api<{ id: string }>("/api/market/offers", { offer: { tx_hash: listed.txHash, index: listed.index } });
    // Kept by its offer cell: a board that answers with an id it gave another listing overwrites nothing.
    sellBook(me.lockHash).put({ id: String(id), l1: { txHash: listed.txHash, index: listed.index }, token, amount: "1", price: price.toString() });
    await refreshMarket();
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
}

/** Seller: takes the card back out of its offer cell (one signature). The board follows the chain. */
export async function cancelOffer(o: MarketOffer) {
  const zh = L() === "zh";
  try {
    const me = await myLock();
    // Only the offer cell the row shows (what the player sees is what is withdrawn); if this device
    // listed that cell under another board id, the board and this device disagree: nothing is signed.
    const l1 = o.l1;
    if (l1) {
      const rec = sellBook(me.lockHash).get(cellKey(l1));
      if (rec && rec.id !== o.id) throw new Error(zh ? "公告板上的挂单和这里挂的不一样" : "the board's offer is not the one listed here");
      // withdrawOffer signs only for an offer cell that names this wallet as seller.
      const back = await withOp(zh ? "撤下：把卡从挂单 Cell 取回" : "Withdraw: take the card back from the offer cell", (p) => swap.withdrawOffer({ offer: l1, progress: p }));
      if (back) {
        st().set({ op: null });
        sellBook(me.lockHash).drop(cellKey(l1));
      }
    }
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
  await refreshMarket();
  void refreshWallet();
}

/** Buys an offer with the coin this wallet holds on L1: one transaction, one signature, the seller need not be online. */
export async function buyOfferOnL1(o: MarketOffer) {
  const zh = L() === "zh";
  try {
    const coin = (await fiber.operatorInfo()).coin;
    const type = await offerType(o);
    // readOffer checks the offer cell itself: seller, coin, price and card are its terms, not the board's.
    const bought = await withOp(zh ? "用 L1 上的 EMB 买卡" : "Buy with EMB on L1", (p) =>
      swap.buyOnL1({ offer: o.l1!, sellerLock: o.seller.lock as chain.ccc.ScriptLike, coin, price: BigInt(o.price), token: o.token, amount: BigInt(o.amount), type, progress: p }),
    );
    if (!bought) return;
    await api(`/api/market/offers/${o.id}/done`, { claim_tx: bought.hash }).catch(() => undefined);
    marketStatus(o.id, zh ? "卡已到手（L1 一笔交易成交）" : "The card is yours (one L1 transaction)");
    sfx("coin");
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
  await refreshMarket();
  void refreshWallet();
}

/**
 * Takes an offer to pay over Fiber. Paying needs the player's own Fiber node (set on the Fiber screen).
 * The offer cell is read from the chain first and the terms are recorded here: only this record is paid.
 */
export async function buyOffer(o: MarketOffer) {
  const zh = L() === "zh";
  if (!st().profile.fiberNode) return st().notify(zh ? "先在「Fiber 赏金」页填好你的 Fiber 节点，用它付款" : "Set your Fiber node on the Fiber screen first: it pays", "error");
  let fresh: { book: ReturnType<typeof buyBook>; key: string } | undefined;
  try {
    const me = await myLock();
    if (!validOffer(o) || !o.l1) throw new Error(zh ? "这个挂单不在 L1 的挂单 Cell 里" : "this offer is not in an offer cell on L1");
    const seller = chain.ccc.Script.from(o.seller.lock as chain.ccc.ScriptLike);
    if (seller.hash() !== o.seller.lockHash || o.seller.lockHash === me.lockHash) throw new Error(zh ? "挂单的卖家对不上" : "the offer's seller does not match");
    // One record per offer cell: a trade already under way for it is never replaced (nor dropped below).
    const book = buyBook(me.lockHash);
    const key = cellKey(o.l1);
    if (book.get(key)) throw new Error(zh ? "这个挂单你已经在买了" : "this page is already buying this offer");
    const coin = (await fiber.operatorInfo()).coin;
    await swap.readOffer({ offer: o.l1, sellerLock: seller, coin: coin.script, price: BigInt(o.price), token: o.token, amount: BigInt(o.amount), type: await offerType(o) });
    if (book.get(key)) throw new Error(zh ? "这个挂单你已经在买了" : "this page is already buying this offer");
    book.put({ id: o.id, l1: { txHash: o.l1.txHash, index: o.l1.index }, token: o.token, item: o.item, amount: o.amount, price: o.price, seller: { lock: o.seller.lock, lockHash: o.seller.lockHash }, takenAtMs: Date.now() });
    fresh = { book, key };
    stalled.delete(key);
    await api(`/api/market/offers/${o.id}/take`, { buyer_lock: me.lock });
    await refreshMarket();
    void marketTick();
  } catch (e) {
    // Only the record this call made, and only while nothing was locked or paid for it.
    const r = fresh?.book.get(fresh.key);
    if (fresh && r && !r.lock && !r.paid) fresh.book.drop(fresh.key);
    st().notify(String((e as Error).message ?? e), "error");
  }
}

/**
 * Seller, on the player's click: a buyer took this device's offer, so ask the LSP for an invoice (on one of
 * this wallet's own hashes) and move the card from the offer cell into a lock for that buyer (one signature).
 */
export async function lockOfferForBuyer(o: MarketOffer) {
  if (busyOffers.has(o.id)) return;
  busyOffers.add(o.id);
  stalled.delete(o.id);
  try {
    await lockForBuyer(o);
  } catch (e) {
    marketStatus(o.id, "! " + String((e as Error).message ?? e));
  } finally {
    busyOffers.delete(o.id);
  }
}

export async function lockForBuyer(o: MarketOffer) {
  const zh = L() === "zh";
  const me = await myLock();
  const rec = listingOf(me.lockHash, o);
  if (!rec) {
    // This device listed that id, or that offer cell, but not the two together: the board and this device disagree.
    const known = !!listing(me.lockHash, o.id) || (!!o.l1 && !!sellBook(me.lockHash).get(cellKey(o.l1)));
    if (known) throw new Error(zh ? "公告板上的挂单和这里挂的不一样" : "the board's offer is not the one listed here");
    throw new Error(zh ? "这个挂单不是这台设备挂的" : "this offer was not listed from this device");
  }
  if (o.state !== "taken" || !o.buyer) throw new Error(zh ? "还没有人要买" : "no buyer has taken this offer");
  if (o.seller.lockHash !== me.lockHash || o.item !== undefined || o.token !== rec.token || o.amount !== rec.amount || o.price !== rec.price || !sameCell(o.l1, rec.l1)) {
    throw new Error(zh ? "公告板上的挂单和这里挂的不一样" : "the board's offer is not the one listed here");
  }
  const buyer = chain.ccc.Script.from(o.buyer.lock as chain.ccc.ScriptLike);
  if (buyer.hash() !== o.buyer.lockHash || buyer.hash() === me.lockHash || argsTooLong(buyer)) throw new Error(zh ? "买家的锁对不上" : "the buyer's lock does not match");
  const r = await connectFiber("user");
  if (!r) throw new Error(st().fiber.error ?? "Fiber unavailable");
  const price = BigInt(rec.price);
  marketStatus(o.id, zh ? "有人要买：向 LSP 要一张收款发票，再把卡锁给买家" : "A buyer: asking the LSP for an invoice, then locking the card for them");
  const coin = (await fiber.operatorInfo()).coin;
  // The sale's payment hash is its own: a random preimage kept in this device's sale record.
  const { invoice, paymentHash } = await r.requestOwnInvoice(price, `Embers card L${rec.token + 1} ${o.id}`, coin.script, rec.l1);
  const locked = await withOp(zh ? "把卡锁给买家" : "Lock the card for the buyer", (p) =>
    swap.lockCard({ token: rec.token, amount: BigInt(rec.amount), price, coin: coin.script, buyerLock: buyer, paymentHash, progress: p, from: rec.l1 }),
  );
  if (!locked) throw new Error(st().op?.error ?? (zh ? "没有锁卡" : "the card was not locked"));
  st().set({ op: null });
  // Kept so that the market loop refunds the card if the buyer never pays.
  sellBook(me.lockHash).put({ ...rec, lock: { txHash: locked.txHash, index: locked.index } });
  // The board checks the lock on chain and the invoice against it, so this needs no secret. Its
  // node may lag a few seconds behind the one that saw the lock committed: try again on a 409.
  for (let attempt = 0; ; attempt++) {
    try {
      await api(`/api/market/offers/${o.id}/locked`, { lock: { tx_hash: locked.txHash, index: locked.index }, invoice });
      break;
    } catch (e) {
      if (attempt >= 5 || !/not committed/.test(String((e as Error).message ?? e))) throw e;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  marketStatus(o.id, zh ? "卡已锁给买家，等买家经 Fiber 付款" : "Card locked for the buyer; waiting for their Fiber payment");
}

/**
 * Buyer: checks the locked card on chain against this device's record, pays over Fiber, and claims the
 * card with the preimage. `o` is the board's offer, needed only until the lock is recorded.
 */
async function payAndClaim(start: BuyRecord, o?: MarketOffer) {
  const zh = L() === "zh";
  const node = st().profile.fiberNode;
  if (!node) throw new Error(zh ? "先在「Fiber 赏金」页填好你的 Fiber 节点" : "Set your Fiber node on the Fiber screen first");
  const me = await myLock();
  const book = buyBook(me.lockHash);
  // The record as stored now (the tick's copy may be older: another tab may have paid or claimed meanwhile).
  let rec = mergeBuy(book.get(cellKey(start.l1)), start);
  if (rec.done) return;
  if (!rec.lock || !rec.invoice || !rec.paymentHash) {
    if (!o || o.state !== "locked" || !o.lock || !o.invoice || !o.paymentHash) return;
    // The board's offer must still be the one this page took, at the price it took it at.
    if (o.buyer?.lockHash !== me.lockHash || o.price !== rec.price || o.amount !== rec.amount || o.token !== rec.token || o.item !== rec.item || o.seller.lockHash !== rec.seller.lockHash || !sameCell(o.l1, rec.l1)) {
      throw new Error(zh ? "公告板上的挂单和你买的时候不一样" : "the board's offer is not the one this page took");
    }
    rec = { ...rec, lock: o.lock, invoice: o.invoice, paymentHash: o.paymentHash };
  }
  const lock = rec.lock!;
  const paymentHash = rec.paymentHash!;
  const seller = chain.ccc.Script.from(rec.seller.lock as chain.ccc.ScriptLike);
  if (seller.hash() !== rec.seller.lockHash) throw new Error(zh ? "卖家的锁对不上" : "the seller's lock does not match");
  // Another tab or device may already have paid from this node: never pay the same hash twice. Only the
  // node's own "not found" means unpaid; any other error (the node restarting, a dropped connection) stalls
  // the trade until the node answers.
  let known: Awaited<ReturnType<typeof fiber.nodePayment>> | null = null;
  if (!rec.paid) {
    known = await fiber.nodePayment(node, paymentHash).catch((e) => {
      if (paymentUnknown(e)) return null;
      throw e;
    });
  }
  let paid = !!rec.paid || (!!known && known.status !== "Failed");
  if (!paid && rec.sending && !known) {
    // Handed to the node before, and the node does not know it: it is not paid again (only a Failed one is).
    throw new Error(
      zh
        ? "这笔付款已经交给你的 Fiber 节点，但节点查不到它。页面不会再付一次（除非节点报告付款失败）：请检查你的节点。"
        : "This payment was handed to your Fiber node, which does not report it. The page does not pay again unless your node reports it Failed: check your node.",
    );
  }
  if (!paid) {
    marketStatus(rec.id, zh ? "在链上核对锁住的卡" : "Checking the locked card on chain");
    const v = await swap.verifyLockedCard({ lock, token: rec.token, amount: BigInt(rec.amount), buyerLock: me.lock as chain.ccc.ScriptLike, sellerLock: seller, paymentHash, from: rec.l1, type: await offerType(rec) });
    const inv = await fiber.parseInvoiceAt(node, rec.invoice!);
    const coin = (await fiber.operatorInfo()).coin;
    const unit = chain.ccc.hexFrom(chain.ccc.Script.from(coin.script).toBytes());
    // The invoice must also be the LSP's: there the payment is held for the receiver that owns the
    // lock's hash (the seller). One routed to any other node could not pay the seller. And its preimage
    // must open the lock: the invoice hashes it as the lock does (ckb_hash), or the buyer pays for a
    // preimage that cannot claim the card.
    if (inv.hashAlgorithm !== "ckb_hash" || v.args.hashAlgorithm !== inv.hashAlgorithm) throw new Error(zh ? "发票的哈希算法和锁卡的不一样" : "the invoice's hash algorithm is not the lock's");
    if (inv.paymentHash !== paymentHash || inv.amount !== BigInt(rec.price) || inv.udt !== unit || inv.payee !== (await fiber.lspNodePubkey())) {
      throw new Error(zh ? "发票和挂单对不上" : "the invoice does not match the offer");
    }
    const limitMs = (v.expirySeconds - swap.CLAIM_MARGIN_SECONDS) * 1000n - BigInt(Date.now());
    // Recorded before paying, with `sending`: from here on the card is claimed from this record, whatever the
    // board says, and the node is never asked to pay it again unless it reports this payment Failed.
    rec = putBuy(book, { ...rec, sending: true });
    marketStatus(rec.id, zh ? "卡已在链上锁给你。正在用你的 Fiber 节点付款" : "The card is locked for you on chain. Paying from your Fiber node");
    await fiber.payFromNode(node, rec.invoice!, limitMs);
    paid = true;
  }
  rec = putBuy(book, { ...rec, paid });
  const pay = await fiber.nodePayment(node, paymentHash);
  if (pay.status === "Failed") {
    putBuy(book, { ...rec, paid: false }, true);
    throw new Error((zh ? "付款失败：" : "Payment failed: ") + (pay.failed_error ?? ""));
  }
  if (pay.status !== "Success" || !pay.payment_preimage) {
    return marketStatus(rec.id, zh ? "已付款，等卖家收款（收款会公开原像）" : "Paid; waiting for the seller to collect (that reveals the preimage)");
  }
  marketStatus(rec.id, zh ? "拿到原像：领取卡（无需签名）" : "Got the preimage: claiming the card (no signature)");
  let claimTx = rec.claimTx;
  const sent = claimTx ? await chain.client.getTransaction(claimTx).catch(() => undefined) : undefined;
  if (!claimTx || !sent || sent.status === "unknown" || sent.status === "rejected") {
    claimTx = await swap.claimCard({ lock, preimage: pay.payment_preimage, buyerLock: me.lock as chain.ccc.ScriptLike, sellerLock: seller });
    rec = putBuy(book, { ...rec, claimTx });
  }
  for (let i = 0; i < 60; i++) {
    const t = await chain.client.getTransaction(claimTx);
    if (t?.status === "committed") break;
    await new Promise((res) => setTimeout(res, 3000));
  }
  await api(`/api/market/offers/${rec.id}/done`, { claim_tx: claimTx }).catch(() => undefined);
  putBuy(book, { ...rec, done: true });
  marketStatus(rec.id, zh ? "卡已到手" : "The card is yours");
  sfx("coin");
  void refreshWallet();
}

/**
 * Whether a get_payment error is the node saying it knows no payment for the hash (fiber.ts puts the node's
 * own JSON-RPC errors as "get_payment: …", and an HTTP error only as its status): only that means unpaid.
 * Anything else (the node unreachable, restarting, a proxy's error on the way) says nothing about it.
 */
const paymentUnknown = (e: unknown) => e instanceof Error && !(e instanceof TypeError) && /not found/i.test(e.message) && !/HTTP \d/.test(e.message);

/** Refunds attempted, by lock: at most one a minute each. */
const refundTried = new Map<string, number>();

/**
 * Seller: the card of each lock this wallet made (or the board shows for an offer this device listed)
 * comes back once the lock has expired unpaid. The refund needs no signature; the claim lock lets
 * it go only to this wallet.
 */
async function refundExpired(me: { lock: chain.ccc.ScriptLike; lockHash: string }) {
  const book = sellBook(me.lockHash);
  for (const rec of Object.values(book.all())) {
    const o = st().market.offers.find((x) => x.id === rec.id && sameCell(x.l1, rec.l1));
    for (const lock of [rec.lock, o?.lock]) {
      if (!lock || (lock === o?.lock && sameCell(lock, rec.lock))) continue;
      const k = cellKey(lock);
      if (Date.now() - (refundTried.get(k) ?? 0) < 60_000) continue;
      refundTried.set(k, Date.now());
      try {
        const out = await swap.refundIfExpired({ lock, sellerLock: me.lock });
        if (out.refundTx) marketStatus(rec.id, L() === "zh" ? "买家没有付款：卡已退回你的钱包" : "The buyer never paid: the card is back in your wallet");
        if (lock === rec.lock) {
          const now = book.get(cellKey(rec.l1));
          if (out.refundTx && now) book.put({ ...now, refundTx: out.refundTx });
          await lockLooked(book, rec, !!out.gone);
        }
      } catch (e) {
        console.warn("refund:", (e as Error).message);
      }
    }
  }
}

/** Two reads of a lock as not live this far apart (and its transaction committed) mean it is spent. */
const LOCK_GONE_MS = 60_000;

/**
 * This wallet's own lock was read as live or not. Spent (claimed, or refunded), the listing is over; but one
 * read is not enough (a lagging RPC, a reorg). The record goes only when the lock is known spent: by this
 * page's own refund, committed; or read as not live twice, at least a minute apart, with the transaction
 * that made it committed. Until then it stays, to be refunded.
 */
async function lockLooked(book: ReturnType<typeof sellBook>, rec: SellRecord, gone: boolean) {
  const k = cellKey(rec.l1);
  const now = book.get(k) ?? rec;
  if (!gone) {
    if (now.lockMissingSinceMs !== undefined) book.put({ ...now, lockMissingSinceMs: undefined });
    return;
  }
  const committed = (tx: string) => chain.client.getTransaction(tx).then((t) => t?.status === "committed", () => false);
  if (now.refundTx && (await committed(now.refundTx))) return book.drop(k);
  const since = now.lockMissingSinceMs;
  if (since === undefined) return book.put({ ...now, lockMissingSinceMs: Date.now() });
  if (Date.now() - since < LOCK_GONE_MS) return;
  if (await committed(rec.lock!.txHash)) book.drop(k);
}

let ticking: Promise<void> | null = null;
let tickAgain = false;
/** Moves every trade this page bought one step on, and refunds expired locks. A seller locks a card only on the player's click (lockOfferForBuyer). */
export async function marketTick() {
  if (!fiber.enabled() || !chain.getSigner()) return;
  // One tick at a time: a call during one runs once more after it.
  if (ticking) {
    tickAgain = true;
    return ticking;
  }
  ticking = (async () => {
    try {
      do {
        tickAgain = false;
        await tick();
      } while (tickAgain);
    } finally {
      ticking = null;
    }
  })();
  return ticking;
}

async function tick() {
  await refreshMarket();
  const mine = await myLock();
  const me = mine.lockHash;
  const book = buyBook(me);
  for (const rec of Object.values(book.all())) {
    // Busy and stalled by offer cell: two records under one board id do not block each other.
    const k = cellKey(rec.l1);
    // A stalled trade is tried again after a while: an error may be passing (an RPC hiccup, the LSP
    // catching up), and the buyer's card must still be claimed with the preimage it paid for.
    if (rec.done || busyOffers.has(k) || (stalled.has(k) && Date.now() - (stalledAt.get(k) ?? 0) < STALL_RETRY_MS)) continue;
    stalled.delete(k);
    // The board's offer for this record: its id and its offer cell.
    const o = st().market.offers.find((x) => x.id === rec.id && sameCell(x.l1, rec.l1));
    if (!rec.lock) {
      // Never locked for this page: forget it once the board shows it went elsewhere.
      const unlisted = !o && Date.now() - (rec.takenAtMs ?? 0) > 60_000;
      const gone = !st().market.error && (unlisted || (!!o && (o.state === "done" || o.state === "cancelled" || o.state === "closed" || (!!o.buyer && o.buyer.lockHash !== me))));
      if (gone && !rec.paid) book.drop(cellKey(rec.l1));
      if (gone || o?.state !== "locked") continue;
    }
    busyOffers.add(k);
    payAndClaim(rec, o)
      .catch((e) => {
        if (e instanceof swap.NotYet) return marketStatus(rec.id, L() === "zh" ? "等锁卡交易确认…" : "Waiting for the lock to confirm…");
        stalled.set(k, rec.id);
        stalledAt.set(k, Date.now());
        marketStatus(rec.id, "! " + String((e as Error).message ?? e));
      })
      .finally(() => busyOffers.delete(k));
  }
  await refundExpired(mine);
  // A card of this wallet's locked for a buyer: its proceeds are collected by the receiver. The tick
  // never opens a wallet prompt for it: it connects only with a seed already on this device.
  const locked = st().market.offers.filter((o) => o.seller.lockHash === me && o.state === "locked");
  if (locked.length) {
    void connectFiber("never").then((r) => {
      if (r) return pollFiber();
      const zh = L() === "zh";
      for (const o of locked) if (!st().market.status[o.id]) marketStatus(o.id, zh ? "在「Fiber 赏金」页登记收款后，这笔货款才会收进来" : "Register on the Fiber screen to collect this sale");
    });
  }
}
