/**
 * The chain, for the 4.6 page: the project's own wallet, transaction, Fiber, market and duel code
 * (../../game/src: chain/*.ts and the run controller game.ts), bundled into one module the page loads only when a
 * chain screen opens (build.mjs). Nothing here signs, builds or checks a transaction itself: every call goes to the
 * same functions the earlier page used, so the contracts see exactly what they saw before.
 *
 * The canvas reads `state()` each frame and calls the functions below; `window.embersChain` is set once booted.
 */
import { ccc } from "@ckb-ccc/connector";
import * as chain from "../../game/src/chain/chain";
import * as fiber from "../../game/src/chain/fiber";
import * as swap from "../../game/src/chain/swap";
import { DUELS, D, duelId, sideOf, type DuelCell } from "../../game/src/chain/duel";
import { COIN_NAME, pinnedCosmetic } from "../../game/src/chain/pinned";
import { COSMETICS } from "../../game/src/cosmetics";
import * as G from "../../game/src/game";
import { useStore, type TapeRecord } from "../../game/src/store";
import mirror from "../../game/public/ckbfs/mirror.json";
import { joyIdTestSigner, keyTestSigner } from "../../game/src/chain/testsigner";

/** True only in a test build (VITE_TEST_HOOKS=1, set by build.mjs): the signer hooks below are left out of every other build. */
declare const EMBERS_TEST_HOOKS: boolean;

const st = () => useStore.getState();

// ---------------------------------------------------------------- wallet

// CCC's connector (the web component the React provider wraps): every wallet it supports, the same saved
// connection ("ccc-connection-info"), and the signer handed to chain.ts exactly as the earlier page did.
let connector: ccc.WebComponentConnector | null = null;
let ownerNow: { dispose(): Promise<void> } | undefined;

function mountConnector(locale: string) {
  if (connector) return connector;
  const el = document.createElement("ccc-connector") as ccc.WebComponentConnector;
  el.client = chain.client;
  el.name = "Embers";
  el.signersController = new ccc.SignersController();
  el.clientOptions = [{ name: "CKB Testnet", client: chain.client }];
  el.locale = (locale === "zh" ? "zh-Hans" : "en") as never;
  const style = el.style as CSSStyleDeclaration & Record<string, string>;
  style.zIndex = "999";
  style.display = "none";
  for (const [k, v] of Object.entries({ "--background": "#fff", "--divider": "#eee", "--btn-primary": "#f8f8f8", "--btn-primary-hover": "#efeeee", "--btn-secondary": "#ddd", "--btn-secondary-hover": "#ccc", "--icon-primary": "#1E1E1E", "--icon-secondary": "#666666", "--tip-color": "#666" }))
    style.setProperty(k, v);
  style.color = "#1e1e1e";
  el.addEventListener(ccc.ConnectorCloseEvent.eventName, () => (style.display = "none"));
  el.addEventListener(ccc.ConnectorConnectionEvent.eventName, (event) => {
    const e = event as ccc.ConnectorConnectionEvent;
    e.stopPropagation();
    if (e.connectionOwner && !e.connectionOwner.isValid) return;
    const owner = e.connectionOwner?.map((c) => c);
    const previous = ownerNow;
    ownerNow = owner;
    const signer = owner?.value.signerInfo.signer ?? null;
    chain.setSigner(signer);
    signer?.onReplaced(() => {
      if (ownerNow === owner) {
        ownerNow = undefined;
        chain.setSigner(null);
      }
      void owner?.dispose().catch(() => {});
    });
    void previous?.dispose().catch(() => {});
  });
  document.body.append(el);
  connector = el;
  return el;
}

// ---------------------------------------------------------------- the API

/** What the canvas draws from: plain values, copied from the store. */
function state() {
  const s = st();
  return {
    mock: chain.MOCK,
    chainStatus: s.chainStatus,
    wallet: s.wallet,
    walletLoading: s.walletLoading,
    op: s.op,
    history: s.history.filter((h) => h.chain),
    recording: s.recording,
    run: s.run ? { loadout: s.run.loadout, commission: s.run.commission, chain: s.run.chain } : null,
    duels: s.duels,
    market: s.market,
    fiber: s.fiber,
    cosmetics: s.ownedCosmetics,
    toast: s.toast,
    /** The player's own Fiber node (its RPC URL), if set: it pays Fiber purchases and receives bounties over its channel. */
    fiberNode: s.profile.fiberNode ?? "",
    /** The wallet's game coin (EMB) on L1, read from chain; null until read or with no operator coin. */
    coin: coinL1.lock === s.wallet?.lockHash ? coinL1.amount : null,
  };
}

// The wallet's EMB on L1: read when the wallet changes and every 20 s (not while the tab is hidden), as the earlier
// page's Fiber screen did. The wallet's tokens are the run's own (Ledger cards and Ash shards), never the coin.
let coinL1: { lock: string | null; amount: bigint | null } = { lock: null, amount: null };
async function readCoin() {
  const w = st().wallet;
  const signer = chain.getSigner();
  if (!w || !signer || !fiber.enabled()) return;
  const i = await fiber.operatorInfo();
  if (!i.coin) return;
  const lock = (await signer.getRecommendedAddressObj()).script;
  const amount = await fiber.coinBalance(chain.client, lock, i.coin);
  if (st().wallet?.lockHash !== w.lockHash) return;
  const changed = coinL1.lock !== w.lockHash || coinL1.amount !== amount;
  coinL1 = { lock: w.lockHash, amount };
  // Wake the page's subscribers: the store itself did not change.
  if (changed) st().set({});
}
useStore.subscribe((s, prev) => {
  if (s.wallet !== prev.wallet) void readCoin().catch(() => {});
});
setInterval(() => document.visibilityState !== "hidden" && void readCoin().catch(() => {}), 20_000);

const api = {
  state,
  subscribe: (f: () => void) => useStore.subscribe(f),
  constants: {
    MIN_CKB: chain.MIN_CKB,
    RULES_VERSION: chain.RULES_VERSION,
    EXPLORER: chain.EXPLORER,
    FAUCET: chain.FAUCET,
    COIN_NAME,
    fiber: fiber.enabled(),
    duels: DUELS,
    offersOnL1: swap.offersOnL1(),
    sponsor: !!chain.sponsor,
    grant: chain.grantAmount(),
    mirror,
  },
  txLink: chain.txLink,
  shortAddress: chain.shortAddress,
  ckbText: chain.ckbText,

  connect(locale = "en") {
    // The simulated chain (VITE_MOCK_CHAIN, for the browser tests) has its own wallet, as on the earlier page.
    if (chain.MOCK) {
      chain.mock.connect();
      void G.refreshWallet();
      return;
    }
    const el = mountConnector(locale);
    el.style.display = "";
    el.requestUpdate();
  },
  disconnect() {
    if (chain.MOCK) {
      chain.mock.disconnect();
      void G.refreshWallet();
      return;
    }
    connector?.disconnect();
    chain.setSigner(null);
  },
  refresh: () => G.refreshWallet(),
  dismiss: () => st().set({ op: null }),
  /** The player's own Fiber node, as the earlier page's Fiber screen set it. */
  node: {
    /** Reads a node: its key, and the coin in its channels (if it answers this page: CORS). */
    async test(url: string) {
      const info = await fiber.operatorInfo();
      const pubkey = await fiber.nodePubkey(url);
      const coin = info.coin ? await fiber.nodeCoinBalance(url, info.coin).catch(() => undefined) : undefined;
      return { pubkey, coin };
    },
    /** Bounties and sale payments still on their way: another node registers another receiver (the old one is still followed). */
    pending: () => G.pendingReceipts(),
    /** Saves the node (or none) and registers with the LSP again. */
    async set(url: string) {
      const next = url.trim() || undefined;
      if (next && !/^https?:\/\/[^\s]+$/.test(next)) throw new Error("not an http(s) URL");
      await G.saveProfile({ fiberNode: next });
      G.resetFiber();
      if (chain.getSigner()) await G.connectFiber("user").catch(() => null);
    },
  },
  grant: () => G.getGrant(),

  /** Opens a run on chain (signed by the wallet), then returns its seed source for the table. */
  async openRun(loadout: number[]) {
    await G.newChainRun(loadout);
    return seedSource();
  },
  /** A run already open in the wallet (opened elsewhere, or before a reload): its seed source. */
  async resumeRun(cell: chain.CellRef) {
    await G.playOpenRun(cell);
    return seedSource();
  },
  /** The table's actions, mirrored into the controller's engine: it keeps the tape and records the result. */
  act: (bytes: number[]) => G.act(bytes),
  /** Rebuilds the controller's run from its save (after a reload). */
  continueRun: () => G.continueRun(),
  /** The controller's copy of the run (its engine's state), for checks. */
  engineState: () => st().state,
  /** The finished run's record (made by the controller when the run ended). */
  latest(openTx: string): TapeRecord | undefined {
    return st().history.find((h) => h.chain?.openTx === openTx);
  },
  /** Records the result on chain, then claims the commission (game.ts submitRecord). */
  submit: (r: TapeRecord) => G.submitRecord(r),
  pending: (r: TapeRecord) => G.pendingRecord(r),
  claimResult: (cell: chain.CellRef) => G.claimResultCell(cell),
  bounty: (r: TapeRecord) => G.requestBounty(r),
  /** Connects the Fiber receiver quietly (only with a seed already on this device: never a wallet prompt), so that
   *  the bounties' states show after a reload. */
  watchFiber: () => G.connectFiber("never"),
  /** A recorded run's current bounty payment and what the receiver reports of it (null before one was asked for). */
  bountyView: (r: TapeRecord) => {
    const asked = G.bountiesOf(r.chain);
    const cur = asked[asked.length - 1];
    if (!r.chain || !cur) return null;
    const v = st().fiber.bounties.find((b) => b.paymentHash === cur.paymentHash);
    return { paymentHash: cur.paymentHash, amount: BigInt(cur.amount), net: v?.net, path: v?.path, ckb: v?.ckb, done: !!r.chain.bountyDone, status: v?.status ?? null, left: v?.left, unit: v?.unit ?? COIN_NAME };
  },
  claimBounty: (paymentHash: string) => G.claimBounty(paymentHash),
  connectFiber: () => G.connectFiber("user"),
  bountiesOf: G.bountiesOf,

  market: {
    refresh: () => G.refreshMarket(),
    sell: (token: number, price: bigint) => G.sellCard(token, price),
    cancel: (o: Parameters<typeof G.cancelOffer>[0]) => G.cancelOffer(o),
    buy: (o: Parameters<typeof G.buyOffer>[0]) => G.buyOffer(o),
    buyOnL1: (o: Parameters<typeof G.buyOfferOnL1>[0]) => G.buyOfferOnL1(o),
    /** Seller: a buyer took this device's offer over Fiber; lock the card for them (one signature). */
    lock: (o: Parameters<typeof G.lockOfferForBuyer>[0]) => G.lockOfferForBuyer(o),
    /** Runs the market's work now: pays and claims what this device bought, refunds and collects what it sold. */
    tick: () => G.marketTick(),
    MIN_PRICE: G.MIN_PRICE,
  },
  /**
   * The card atelier's sets 1–4: cosmetics 8–11, tokens on CKB. What the wallet holds is read with the page's own
   * pinned token types (no operator needed); a set is bought from the operator's shop, which lists one of each.
   */
  cardSets: {
    prices: Object.fromEntries(COSMETICS.filter((c) => c.kind === "cards").map((c) => [c.skin!, c.price])) as Record<number, number>,
    async held(): Promise<number[]> {
      const signer = chain.getSigner();
      if (chain.MOCK || !signer) return [];
      const lock = (await signer.getRecommendedAddressObj()).script;
      const sets = COSMETICS.filter((c) => c.kind === "cards");
      const items = sets.flatMap((c) => (pinnedCosmetic(c.id) ? [{ id: c.id, script: pinnedCosmetic(c.id)! }] : []));
      const owned = await fiber.ownedCosmetics(chain.client, lock, { items, cellDeps: [] });
      return sets.filter((c) => owned.includes(c.id)).map((c) => c.skin!);
    },
    /** An open offer of a set, the shop's first (after `market.refresh`); `shopOnly` for the shop's alone. */
    offer: (skin: number, shopOnly = false) => {
      const id = COSMETICS.find((c) => c.kind === "cards" && c.skin === skin)?.id;
      // The board also shows sets other wallets put up on the same offer contract: the shop's own offer first.
      const open = st().market.offers.filter((o) => o.item === id && o.state === "open");
      const shop = st().market.shop?.lockHash;
      return open.find((o) => o.seller.lockHash === shop) ?? (shopOnly ? undefined : open[0]);
    },
    async buy(skin: number) {
      if (!fiber.enabled()) return "no-operator" as const;
      if (!chain.getSigner() && !chain.MOCK) return "no-wallet" as const;
      await G.refreshMarket();
      const o = api.cardSets.offer(skin);
      if (!o) return "none" as const;
      await (swap.offersOnL1() && o.l1 ? G.buyOfferOnL1(o) : G.buyOffer(o));
      return "sent" as const;
    },
    /** Takes the shop's offer of a set over Fiber: the shop locks it for this wallet and the player's node pays. Returns the offer's id. */
    async buyOverFiber(skin: number): Promise<{ id?: string; error?: "no-operator" | "no-wallet" | "none" | "no-node" | "l1-only" }> {
      if (!fiber.enabled()) return { error: "no-operator" };
      if (!chain.getSigner()) return { error: "no-wallet" };
      if (!st().profile.fiberNode) return { error: "no-node" };
      await G.refreshMarket();
      if (!st().market.shop?.fiber) return { error: "l1-only" };
      // Only the shop locks a set for a Fiber buyer on its own; another seller would have to be online to do it.
      const o = api.cardSets.offer(skin, true);
      if (!o) return { error: "none" };
      await G.buyOffer(o);
      return { id: o.id };
    },
  },
  duel: {
    rows: () => duelRows,
    refresh: () => G.refreshDuels(),
    offer: (o: Parameters<typeof G.offerDuel>[0]) => G.offerDuel(o),
    cancel: (id: string) => {
      const dc = cellOf(id);
      return dc ? G.cancelDuel(dc) : undefined;
    },
    accept: async (id: string, loadout: number[]) => {
      const dc = cellOf(id);
      if (!dc) return null;
      await G.acceptDuel(dc, loadout);
      return seedSource();
    },
    play: async (id: string) => {
      await G.playDuel(id);
      return seedSource();
    },
    commit: (id: string) => G.commitDuel(id),
    close: (id: string) => G.closeDuel(id),
    reveal: (id: string) => G.revealDuel(id),
    resolve: (id: string) => G.resolveDuel(id),
  },
};

/** The run the controller just started, as the table needs it: block hash and out point (hex) from its tape. */
function seedSource() {
  const r = st().run;
  const tape = G.currentTape();
  if (!r || !tape) return null;
  const t = G.getEngine().decodeTape(tape);
  if ("error" in t) return null;
  return { blockHash: t.block_hash, outPoint: t.out_point, loadout: r.loadout, commission: r.commission, openTx: r.chain?.openTx ?? null, duel: r.duel ?? null };
}

// ---------------------------------------------------------------- duels, as rows

// CKB judges a `since` time by the median of the last 37 blocks, a few minutes behind the clock (as the earlier
// page did: Close and Settle are offered once that has passed too).
const MEDIAN_LAG = 300;
type Text = { zh: string; en: string };
export type DuelRow = {
  id: string;
  mine: boolean;
  side: 0 | 1 | null;
  matched: boolean;
  stakes: [{ token: number; amount: string; loadout: number[] }, { token: number; amount: string; loadout: number[] }];
  me?: Text;
  rival?: Text;
  clock?: Text;
  windows: [number, number];
  short: boolean;
  action: { key: "accept" | "cancel" | "play" | "commit" | "close" | "reveal" | "resolve"; label: Text } | null;
};
const entryText = (e: D.Entry): Text =>
  e.revealed
    ? { zh: `${["通关", "熄灭", "放弃"][e.status] ?? "?"} · ${e.settlement} · ${e.embers}E`, en: `${["cleared", "extinguished", "conceded"][e.status] ?? "?"} · ${e.settlement} · ${e.embers}E` }
    : D.committed(e)
      ? { zh: "已承诺", en: "committed" }
      : { zh: "未承诺", en: "not committed" };
const left = (secs: number): Text => {
  if (secs <= 0) return { zh: "已到期", en: "over" };
  const m = Math.ceil(secs / 60);
  const v = m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
  return { zh: v, en: v };
};
let duelRows: DuelRow[] = [];
async function buildDuelRows() {
  const s = st();
  const me = s.wallet?.lockHash;
  const now = Date.now() / 1000;
  const rows: DuelRow[] = [];
  for (const dc of (s.duels ?? []) as DuelCell[]) {
    const d = dc.duel;
    const id = duelId(dc);
    const side = me ? sideOf(d, me) : null;
    const stakes = d.sides.map((x) => ({ token: x.token, amount: String(x.amount), loadout: x.loadout })) as DuelRow["stakes"];
    const short = d.commitWindow < G.MIN_ACCEPT_WINDOW || d.revealWindow < G.MIN_ACCEPT_WINDOW;
    const row: DuelRow = { id, mine: side !== null, side, matched: d.matched, stakes, windows: [d.commitWindow, d.revealWindow], short, action: null };
    if (side === null) {
      if (!d.matched) row.action = { key: "accept", label: short ? { zh: "时限太短", en: "Windows too short" } : { zh: "接受并开打", en: "Accept and play" } };
      rows.push(row);
      continue;
    }
    if (!d.matched) {
      row.action = { key: "cancel", label: { zh: "撤回", en: "Withdraw" } };
      rows.push(row);
      continue;
    }
    const mineE = d.entries[side];
    const theirs = d.entries[1 - side];
    const hasTape = !!(await G.duelSecret(id));
    const commitLeft = d.originSet ? D.commitDeadline(d) + MEDIAN_LAG - now : null;
    const revealLeft = d.originSet ? D.revealDeadline(d) + MEDIAN_LAG - now : null;
    const bothRevealed = d.entries[0].revealed && d.entries[1].revealed;
    if (bothRevealed || (revealLeft !== null && revealLeft <= 0 && d.phase === 1)) {
      const w = D.winner(d);
      row.action = { key: "resolve", label: w === null ? { zh: "平局：各自取回", en: "Tie: take back" } : w === side ? { zh: "我赢了：领取", en: "I won: collect" } : { zh: "结算（对方赢）", en: "Settle (they won)" } };
    } else if (d.phase === 0 && !D.committed(mineE)) row.action = hasTape ? { key: "commit", label: { zh: "提交承诺", en: "Commit" } } : { key: "play", label: { zh: "开打", en: "Play" } };
    else if (d.phase === 0 && commitLeft !== null && commitLeft <= 0) row.action = { key: "close", label: { zh: "结束承诺期", en: "Close commits" } };
    else if (d.phase === 1 && D.committed(mineE) && !mineE.revealed && hasTape) row.action = { key: "reveal", label: { zh: "揭示", en: "Reveal" } };
    row.me = entryText(mineE);
    row.rival = entryText(theirs);
    const c = d.phase === 0 ? commitLeft : !bothRevealed ? revealLeft : null;
    if (c !== null) {
      const l = left(c);
      row.clock = { zh: (d.phase === 0 ? "承诺截止 " : "揭示截止 ") + l.zh, en: (d.phase === 0 ? "commits close " : "reveals close ") + l.en };
    }
    rows.push(row);
  }
  duelRows = rows;
}
useStore.subscribe((s, prev) => {
  if (s.duels !== prev.duels || s.wallet !== prev.wallet) void buildDuelRows();
});
const cellOf = (id: string) => ((st().duels ?? []) as DuelCell[]).find((dc) => duelId(dc) === id);

// The market's work goes on while the page is open: a Fiber purchase is paid and its card claimed, a sale's card
// is refunded if its buyer never paid and its payment collected, as on the earlier page's market screen.
setInterval(() => {
  if (document.visibilityState === "hidden" || !chain.getSigner() || !fiber.enabled()) return;
  void G.marketTick().catch(() => {});
}, 15_000);

export type EmbersChain = typeof api;

/** Boots the controller (its engine, saved history and wallet) once, in the page's language. */
export async function boot(lang: "zh" | "en" | "ja") {
  // The controller's own messages exist in Chinese and English; Japanese is shown from the English.
  await G.boot();
  await G.saveProfile({ lang: lang === "zh" ? "zh" : "en" });
  // A wallet connected before is restored, as the earlier page did at boot.
  if (localStorage.getItem("ccc-connection-info")) mountConnector(lang);
  // Test builds only: drive the chain flows with a testnet key instead of a wallet (recordings, end-to-end runs).
  if (EMBERS_TEST_HOOKS)
    (api as unknown as Record<string, unknown>).test = {
      useJoyIdKey: async (pem: string) => chain.setSigner(await joyIdTestSigner(chain.client, pem)),
      useKey: (privateKey: string) => chain.setSigner(keyTestSigner(chain.client, privateKey)),
    };
  (globalThis as { embersChain?: EmbersChain }).embersChain = api;
  return api;
}
