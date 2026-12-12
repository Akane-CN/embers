// Run controller: owns the engine handle, applies actions, hands events to the
// board for animation, and keeps the local save (collection, tapes, run in progress).

import { sfx, setVolume } from "./audio";
import { PAGES, type Lang } from "./content";
import { A, Engine, ERRORS, fromHex, toHex, type GameEvent, type State } from "./engine";
import { ERROR_TEXT } from "./i18n";
import * as db from "./persist";
import * as chain from "./chain/chain";
import * as duel from "./chain/duel";
import * as fduel from "./chain/fiberDuel";
import * as fiber from "./chain/fiber";
import * as swap from "./chain/swap";
import { DEFAULT_PROFILE, useStore, type MarketOffer, type ChainOp, type ChainRun, type Commission, type DuelRun, type Payout, type Profile, type TapeRecord } from "./store";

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
  const history = (await db.get<TapeRecord[]>("history")) ?? [];
  const saved = await db.get<SavedRun>("current");
  setVolume(profile.volume);
  st().set({ profile, history, hasSaved: !!saved, screen: "title" });
  chain.onSignerChange(() => void refreshWallet());
  if (chain.MOCK) void refreshWallet();
  void chain.reachable().then((ok) => st().set({ chainStatus: ok ? "ready" : "unavailable", chainMode: ok }));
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
    // A Fiber duel needs no signature: the commitment goes to the operator at once.
    if (run.duel.fiber) void refreshFiberDuels();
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
  const history = [record, ...st().history].slice(0, 40);
  await db.set("history", history);
  await db.del("current");
  sfx(result.status === "cleared" ? "clear" : "extinguish");
  st().set({ history, hasSaved: false, result: record });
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
  const op: ChainOp = { title, steps };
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

async function saveRecord(record: TapeRecord) {
  const history = st().history.map((h) => (h.id === record.id && h.date === record.date ? record : h));
  await db.set("history", history);
  st().set({ history, result: st().result?.id === record.id ? record : st().result });
}

/** Records a finished run on chain (close), then claims its payout. */
export async function submitRecord(record: TapeRecord) {
  if (!record.chain) return;
  let rec = record;
  const c = rec.chain!;
  const zh = L() === "zh";
  if (!c.closeTx) {
    const closed = await withOp(zh ? "把结果记上链" : "Record the result on chain", (p) =>
      chain.closeRun(c.openTx, c.blockHash, fromHex(rec.hex), c.result!.data, p),
    );
    if (!closed) return;
    rec = { ...rec, chain: { ...c, closeTx: closed.closeTx, result: closed.result } };
    await saveRecord(rec);
  }
  const pay = rec.chain!.payout;
  // Under the keyless result lock, the claim needs no signature: the page sends it at once,
  // and a result that pays nothing simply gives the player's CKB back.
  if (!rec.chain!.claimTx && rec.chain!.result && (await chain.isKeyless(rec.chain!.result))) {
    const p = pay ? { token: pay.token, amount: BigInt(pay.amount) } : null;
    const claimed = await withOp(zh ? (pay ? "领取委托奖励（无需签名）" : "取回结果 Cell 的 CKB（无需签名）") : pay ? "Claim the commission (no signature)" : "Get the result cell's CKB back (no signature)", (pr) => chain.claimKeyless(rec.chain!.result!, p, pr), [], true);
    if (!claimed) return;
    rec = { ...rec, chain: { ...rec.chain!, claimTx: claimed.claimTx } };
    await saveRecord(rec);
    if (pay) sfx("coin");
  } else if (pay && !rec.chain!.claimTx) {
    const claimed = await withOp(zh ? "领取委托奖励" : "Claim the commission", (p) => chain.claim(rec.chain!.result!, pay.token, BigInt(pay.amount), p));
    if (!claimed) return;
    rec = { ...rec, chain: { ...rec.chain!, claimTx: claimed.claimTx } };
    await saveRecord(rec);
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
    steps: [
      { label: zh ? "赞助池生成 claim cell" : "The pool makes a claim cell for you", state: "todo" },
      { label: zh ? "用原像领进你的钱包" : "Claim it into your wallet", state: "todo" },
    ],
    note: zh ? "两笔交易都不需要你签名，也不需要你有 CKB。" : "Neither transaction needs your signature or any CKB.",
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
    st().set({ op: { ...cur, steps: cur.steps.map((s) => (s.state === "active" ? { ...s, state: "error" } : s)), error: String((e as Error).message ?? e).slice(0, 400) } });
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

export async function eraseSave() {
  await db.del("profile");
  await db.del("history");
  await db.del("current");
  st().set({ profile: { ...DEFAULT_PROFILE }, history: [], hasSaved: false });
}

export async function deleteTape(id: string) {
  const history = st().history.filter((h) => h.id !== id);
  await db.set("history", history);
  st().set({ history });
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

async function duelOp(title: string, f: (p: chain.Progress) => Promise<unknown>) {
  // The duel cell moves with every step. If the indexer still showed a cell the
  // rival had just spent, read it again and rebuild.
  const retrying = async (p: chain.Progress) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await f(p);
      } catch (e) {
        if (attempt >= 4 || !/Unknown\(OutPoint|Dead|conflict|Duplicated/i.test(String((e as Error).message ?? e))) throw e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  const done = await withOp(title, retrying);
  void refreshDuels();
  void refreshWallet();
  return done;
}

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
  const done = await duelOp(zh ? "结算对决" : "Settle the duel", async (p) => duel.resolve(await current(id), p));
  if (done) {
    await db.del(`duel:${id}`);
    sfx("coin");
  }
  return done;
}

// --------------------------------------------------------- Fiber duels (EMB stakes)

const fstatus = (id: string, text: string) => {
  const f = st().fiberDuels;
  st().set({ fiberDuels: { ...f, status: { ...f.status, [id]: text } } });
};

/** The Fiber receiver, with the player's own node: staking pays from it. */
async function duelReceiver() {
  const zh = L() === "zh";
  const r = await connectFiber();
  if (!r) throw new Error(st().fiber.error ?? (zh ? "先在 Fiber 页连接（登记一次）" : "Connect on the Fiber screen first (one registration)"));
  if (!r.node) throw new Error(zh ? "押 EMB 要用你自己的 Fiber 节点付押注：先在 Fiber 页填上节点地址" : "EMB stakes are paid from your own Fiber node: add its address on the Fiber screen");
  return r;
}

let advancing = false;
/** Reads the operator's duels, and commits or reveals this device's tapes when it is time. No signature. */
export async function refreshFiberDuels() {
  if (!fiber.enabled()) return;
  try {
    const { duels: list, limits } = await fduel.list();
    st().set({ fiberDuels: { ...st().fiberDuels, list, minStake: limits.minStake, error: undefined } });
    if (advancing || !receiver) return;
    advancing = true;
    try {
      const me = receiver.lock.hash();
      for (const d of list) {
        const side = fduel.sideOf(d, me);
        if (side === null || d.state !== "playing") continue;
        const secret = await duelSecret(d.id);
        const mine = d.sides[side];
        if (!secret) continue;
        if (!mine.commitment && Date.now() <= d.commitDeadlineMs!) {
          await fduel.commit(receiver, d.id, fduel.commitmentOf(me, "0x" + secret.salt, "0x" + secret.tape));
          fstatus(d.id, L() === "zh" ? "已提交承诺" : "committed");
        } else if (mine.commitment && !mine.reveal && fduel.revealOpen(d)) {
          await fduel.reveal(receiver, d.id, "0x" + secret.salt, "0x" + secret.tape);
          fstatus(d.id, L() === "zh" ? "已揭示，等运营方重放" : "revealed; the operator replays it");
        }
      }
    } finally {
      advancing = false;
    }
  } catch (e) {
    st().set({ fiberDuels: { ...st().fiberDuels, error: String((e as Error).message ?? e) } });
  }
}

async function fiberDuelStep(id: string, what: string, f: () => Promise<unknown>) {
  fstatus(id, what + "…");
  try {
    await f();
    fstatus(id, "");
    await refreshFiberDuels();
    return true;
  } catch (e) {
    const text = String((e as Error).message ?? e);
    fstatus(id, text);
    st().notify(text, "error");
    return false;
  }
}

export async function offerFiberDuel(o: { stake: bigint; loadout: number[]; commitWindowS: number; revealWindowS: number }) {
  const zh = L() === "zh";
  return fiberDuelStep("new", zh ? "发起" : "Offering", async () => {
    const { id } = await fduel.create(await duelReceiver(), o);
    fstatus(id, zh ? "等对手接受" : "waiting for a taker");
  });
}

export async function cancelFiberDuel(d: fduel.FiberDuel) {
  return fiberDuelStep(d.id, L() === "zh" ? "撤回" : "Withdrawing", async () => fduel.cancel(await duelReceiver(), d.id));
}

/** Pays this side's stake from the player's node, after the page has checked whose hash locks it. */
export async function payFiberStake(d: fduel.FiberDuel) {
  const zh = L() === "zh";
  return fiberDuelStep(d.id, zh ? "核对并付押注" : "Checking and paying the stake", async () => {
    const r = await duelReceiver();
    const side = fduel.sideOf(d, r.lock.hash());
    if (side === null) throw new Error(zh ? "你不在这场对决里" : "You are not in this duel");
    await fduel.payStake(r, d, side);
    sfx("coin");
  });
}

export async function acceptFiberDuel(d: fduel.FiberDuel, loadout: number[]) {
  const zh = L() === "zh";
  const ok = await fiberDuelStep(d.id, zh ? "接受" : "Accepting", async () => fduel.accept(await duelReceiver(), d.id, loadout));
  if (!ok) return;
  const now = st().fiberDuels.list.find((x) => x.id === d.id);
  if (now) await payFiberStake(now);
}

/** Plays a Fiber duel on its seed, once both stakes are in. */
export async function playFiberDuel(d: fduel.FiberDuel) {
  const zh = L() === "zh";
  if (await duelSecret(d.id)) return st().notify(zh ? "这场对决你已经打完了" : "You have already played this duel", "info");
  const saved = await db.get<SavedRun>("current");
  if (saved?.duel?.id === d.id) return continueRun();
  const side = fduel.sideOf(d, st().wallet?.lockHash ?? receiver?.lock.hash() ?? "");
  if (side === null || d.state !== "playing" || !d.seed?.blockHash) return st().notify(zh ? "这场对决还不能开打" : "This duel cannot be played yet", "error");
  const seed = fduel.seedOf(d);
  newRun(d.sides[side].loadout, { blockHash: fromHex(seed.blockHash), outPoint: seed.outPoint, duel: { id: d.id, side, fiber: true } });
}

// ---------------------------------------------------------------- Fiber bounties

let receiver: fiber.Receiver | null = null;
let receiverFor = "";
let fiberTimer: number | undefined;

/** Registers this wallet with the operator's LSP (one signature, once per wallet) and starts watching bounties. */
export async function connectFiber(): Promise<fiber.Receiver | null> {
  const signer = chain.getSigner();
  if (!fiber.enabled() || !signer) return null;
  const node = st().profile.fiberNode || undefined;
  const key = `${(await signer.getRecommendedAddressObj()).script.hash()}|${node ?? ""}`;
  if (receiver && receiverFor === key) return receiver;
  st().set({ fiber: { ...st().fiber, state: "connecting", error: undefined } });
  try {
    receiver = await fiber.Receiver.open(signer, node);
    receiverFor = key;
    st().set({ fiber: { state: "ready", receiverId: receiver.receiverId, node: receiver.node?.pubkey, bounties: [] } });
    void pollFiber();
    if (fiberTimer === undefined) fiberTimer = window.setInterval(() => void pollFiber(), 4000);
    return receiver;
  } catch (e) {
    receiver = null;
    st().set({ fiber: { ...st().fiber, state: "error", error: String((e as Error).message ?? e) } });
    return null;
  }
}

let polling = false;
export async function pollFiber() {
  if (!receiver || polling) return;
  polling = true;
  try {
    const bounties = await receiver.poll();
    void refreshFiberDuels();
    // Proceeds of a card sale are claimed at once: the buyer gets the card only when the seller is paid.
    const sales = new Set(st().market.offers.map((o) => o.paymentHash).filter(Boolean));
    for (const b of bounties) if (b.status === "ready" && sales.has(b.paymentHash)) await receiver.claim(b.paymentHash).catch(() => undefined);
    const before = new Map(st().fiber.bounties.map((b) => [b.paymentHash, b.status]));
    st().set({ fiber: { ...st().fiber, bounties, error: undefined } });
    for (const b of bounties) if (b.status === "arrived" && before.get(b.paymentHash) && before.get(b.paymentHash) !== "arrived") sfx("coin");
  } catch (e) {
    st().set({ fiber: { ...st().fiber, error: String((e as Error).message ?? e) } });
  } finally {
    polling = false;
  }
}

/** Asks the operator for a recorded run's Fiber bounty. Waits for the confirmations the operator needs. */
export async function requestBounty(record: TapeRecord) {
  const zh = L() === "zh";
  const result = record.chain?.result;
  if (!result || record.chain?.bounty) return;
  const r = await connectFiber();
  if (!r) return st().notify(st().fiber.error ?? (zh ? "连不上 Fiber 奖励服务" : "Fiber rewards are unavailable"), "error");
  for (let i = 0; ; i++) {
    try {
      const sent = await r.requestBounty(result);
      const rec = { ...record, chain: { ...record.chain!, bounty: { paymentHash: sent.paymentHash, amount: sent.amount } } };
      await saveRecord(rec);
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

export function resetFiber() {
  receiver = null;
  receiverFor = "";
  st().set({ fiber: { state: "off", bounties: [] } });
}
chain.onSignerChange(() => resetFiber());

// ---------------------------------------------------------------- card market

const busyOffers = new Set<string>();
/** Offers whose last step failed: retried only when the player asks, so a failure never loops wallet prompts. */
const stalled = new Set<string>();
export const retryOffer = (id: string) => {
  stalled.delete(id);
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
    const { offers } = await api<{ offers: MarketOffer[] }>("/api/market");
    st().set({ market: { ...st().market, offers, error: undefined } });
  } catch (e) {
    st().set({ market: { ...st().market, error: String((e as Error).message ?? e) } });
  }
}

/** Lists a card for sale. Registers with the LSP first, so the seller can be paid. */
export async function sellCard(token: number, priceCkb: number) {
  const r = await connectFiber();
  if (!r) return st().notify(st().fiber.error ?? "Fiber unavailable", "error");
  try {
    const me = await myLock();
    await api("/api/market/offers", { token, amount: "1", price: (BigInt(Math.round(priceCkb)) * 100_000_000n).toString(), seller_lock: me.lock, market_auth_hash: r.marketAuth().authHash });
    await refreshMarket();
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
}

export async function cancelOffer(o: MarketOffer) {
  const r = await connectFiber();
  if (!r) return;
  await api(`/api/market/offers/${o.id}/cancel`, { market_token: r.marketAuth().token }).catch((e) => st().notify(String(e.message ?? e), "error"));
  await refreshMarket();
}

/** Takes an offer. Paying needs the player's own Fiber node (set on the Fiber screen). */
export async function buyOffer(o: MarketOffer) {
  const zh = L() === "zh";
  if (!st().profile.fiberNode) return st().notify(zh ? "先在「Fiber 赏金」页填好你的 Fiber 节点，用它付款" : "Set your Fiber node on the Fiber screen first: it pays", "error");
  try {
    await api(`/api/market/offers/${o.id}/take`, { buyer_lock: (await myLock()).lock });
    await refreshMarket();
    void marketTick();
  } catch (e) {
    st().notify(String((e as Error).message ?? e), "error");
  }
}

/** Seller: a buyer took the offer, so ask the LSP for an invoice and lock the card for that buyer (one signature). */
async function lockForBuyer(o: MarketOffer) {
  const zh = L() === "zh";
  const r = await connectFiber();
  if (!r) return;
  marketStatus(o.id, zh ? "有人要买：向 LSP 要一张收款发票，再把卡锁给买家" : "A buyer: asking the LSP for an invoice, then locking the card for them");
  const coin = (await fiber.operatorInfo()).coin;
  const { invoice, paymentHash } = await r.requestOwnInvoice(BigInt(o.price), `Embers card L${o.token + 1} ${o.id}`, coin.script);
  const locked = await withOp(zh ? "把卡锁给买家" : "Lock the card for the buyer", (p) =>
    swap.lockCard({ token: o.token, amount: BigInt(o.amount), buyerLock: o.buyer!.lock as chain.ccc.ScriptLike, paymentHash, progress: p }),
  );
  if (!locked) throw new Error(st().op?.error ?? (zh ? "没有锁卡" : "the card was not locked"));
  st().set({ op: null });
  await api(`/api/market/offers/${o.id}/locked`, { market_token: r.marketAuth().token, lock: { tx_hash: locked.txHash, index: locked.index }, invoice, payment_hash: paymentHash, expiry: locked.expirySeconds.toString() });
  marketStatus(o.id, zh ? "卡已锁给买家，等买家经 Fiber 付款" : "Card locked for the buyer; waiting for their Fiber payment");
}

/** Buyer: checks the locked card on chain, pays over Fiber, and claims the card with the preimage. */
async function payAndClaim(o: MarketOffer) {
  const zh = L() === "zh";
  const node = st().profile.fiberNode!;
  const me = await myLock();
  const key = `embers.swap.${o.id}`;
  let paid = localStorage.getItem(key);
  // Another tab or device may already have paid from this node: never pay the same hash twice.
  if (!paid && (await fiber.nodePayment(node, o.paymentHash!).then((x) => x.status !== "Failed", () => false))) paid = o.paymentHash!;
  if (!paid) {
    marketStatus(o.id, zh ? "在链上核对锁住的卡" : "Checking the locked card on chain");
    const v = await swap.verifyLockedCard({ lock: o.lock!, token: o.token, amount: BigInt(o.amount), buyerLock: me.lock as chain.ccc.ScriptLike, sellerLockHash: o.seller.lockHash, paymentHash: o.paymentHash! });
    const inv = await fiber.parseInvoiceAt(node, o.invoice!);
    const coin = (await fiber.operatorInfo()).coin;
    const unit = chain.ccc.hexFrom(chain.ccc.Script.from(coin.script).toBytes());
    if (inv.paymentHash !== o.paymentHash || inv.amount !== BigInt(o.price) || inv.udt !== unit) throw new Error(zh ? "发票和挂单对不上" : "the invoice does not match the offer");
    const limitMs = (v.expirySeconds - swap.CLAIM_MARGIN_SECONDS) * 1000n - BigInt(Date.now());
    marketStatus(o.id, zh ? "卡已在链上锁给你。正在用你的 Fiber 节点付款" : "The card is locked for you on chain. Paying from your Fiber node");
    await fiber.payFromNode(node, o.invoice!, limitMs);
    localStorage.setItem(key, o.paymentHash!);
    paid = o.paymentHash!;
  }
  const pay = await fiber.nodePayment(node, paid);
  if (pay.status === "Failed") {
    localStorage.removeItem(key);
    throw new Error((zh ? "付款失败：" : "Payment failed: ") + (pay.failed_error ?? ""));
  }
  if (pay.status !== "Success" || !pay.payment_preimage) {
    return marketStatus(o.id, zh ? "已付款，等卖家收款（收款会公开原像）" : "Paid; waiting for the seller to collect (that reveals the preimage)");
  }
  marketStatus(o.id, zh ? "拿到原像：领取卡（无需签名）" : "Got the preimage: claiming the card (no signature)");
  const seller = chain.ccc.Script.from(o.seller.lock as chain.ccc.ScriptLike);
  const claimTx = await swap.claimCard({ lock: o.lock!, preimage: pay.payment_preimage, buyerLock: me.lock as chain.ccc.ScriptLike, sellerLock: seller });
  for (let i = 0; i < 60; i++) {
    const t = await chain.client.getTransaction(claimTx);
    if (t?.status === "committed") break;
    await new Promise((res) => setTimeout(res, 3000));
  }
  await api(`/api/market/offers/${o.id}/done`, { claim_tx: claimTx });
  marketStatus(o.id, zh ? "卡已到手" : "The card is yours");
  sfx("coin");
  void refreshWallet();
}

/** Moves every trade this page is part of one step on. */
export async function marketTick() {
  if (!fiber.enabled() || !chain.getSigner()) return;
  await refreshMarket();
  const me = (await myLock()).lockHash;
  for (const o of st().market.offers) {
    if (busyOffers.has(o.id) || stalled.has(o.id)) continue;
    const mine = o.seller.lockHash === me;
    const bought = o.buyer?.lockHash === me;
    const step = mine && o.state === "taken" ? lockForBuyer : bought && o.state === "locked" ? payAndClaim : null;
    if (!step) continue;
    busyOffers.add(o.id);
    step(o)
      .catch((e) => {
        if (e instanceof swap.NotYet) return marketStatus(o.id, L() === "zh" ? "等锁卡交易确认…" : "Waiting for the lock to confirm…");
        stalled.add(o.id);
        marketStatus(o.id, "! " + String((e as Error).message ?? e));
      })
      .finally(() => busyOffers.delete(o.id));
  }
  if (st().market.offers.some((o) => o.seller.lockHash === me && o.state === "locked")) void connectFiber().then(() => pollFiber());
}
