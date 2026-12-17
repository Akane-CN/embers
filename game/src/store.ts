import { hadWallet } from "./wallet";
import { create } from "zustand";
import type { Lang } from "./content";
import type { Preview, State } from "./engine";
import type { Account, CellRef } from "./chain/chain";
import type { DuelCell } from "./chain/duelTx";
import type { Equipped } from "./cosmetics";
import type { BountyView } from "./chain/fiber";

export type Screen = "loading" | "title" | "ledger" | "game" | "result" | "codex" | "logic" | "history" | "settings" | "duel" | "fiber" | "market";

export type Profile = {
  lang: Lang;
  volume: number;
  speed: 1 | 2 | 4;
  unlockAll: boolean;
  /** Owned count of each Ledger card L1–L6 (stands in for xUDT balances). */
  collection: number[];
  shards: number;
  /** The player's own Fiber node RPC (with CORS allowed for this page), for path A. */
  fiberNode?: string;
  /** Equipped cosmetics, by kind (only ones the wallet holds can be equipped). */
  cosmetics?: Equipped;
};

export const DEFAULT_PROFILE: Profile = {
  lang: navigator.language?.startsWith("zh") ? "zh" : "en",
  volume: 0.7,
  speed: 1,
  unlockAll: false,
  collection: [0, 0, 0, 0, 0, 0],
  shards: 0,
};

/** The reward declared before the run: a Ledger card id (0–5). */
export type Commission = { card: number };

export type Payout = { kind: "card"; card: number; tier: "full" | "lower" } | { kind: "shards"; n: number } | { kind: "none" };

/** A duel run: which match (the accepting transaction) and which side. */
export type DuelRun = { id: string; side: 0 | 1 };

type LockLike = { codeHash: string; hashType: string; args: string };
export type MarketOffer = {
  id: string;
  token: number;
  amount: string;
  price: string;
  seller: { lock: LockLike; lockHash: string };
  state: "open" | "taken" | "locked" | "done" | "cancelled" | "closed";
  createdAtMs: number;
  /** The offer cell on L1 that holds the card while it is listed. */
  l1?: { txHash: string; index: number };
  paidVia?: "L1" | "Fiber";
  /** A cosmetic for sale (token is then -1). */
  item?: number;
  buyer?: { lock: LockLike; lockHash: string; takenAtMs: number };
  lock?: { txHash: string; index: number };
  invoice?: string;
  paymentHash?: string;
  expiry?: string;
  claimTx?: string;
  /** "CKB", or the operator's coin. */
  unit?: string;
};

/** A run opened on chain: its seed source and its run cell data. */
export type ChainRun = { openTx: string; blockHash: string; runData: string };

/** On-chain progress of a finished run. */
export type ChainRecord = ChainRun & {
  closeTx?: string;
  claimTx?: string;
  result?: CellRef;
  payout?: { token: number; amount: string } | null;
  /** The bounty payment the operator sent last (the current one). */
  bounty?: { paymentHash: string; amount: string };
  /**
   * Every bounty payment the operator sent for this run, in the order asked: one that came back (unclaimed, no
   * route) is asked for again, on a new payment. The bounty is collected once any of them arrived.
   */
  bounties?: { paymentHash: string; amount: string }[];
  /**
   * This run's bounty secret (random, 32 bytes of hex; the field keeps its old name): the token the bounty
   * request shows and the payment hashes the bounty is paid on follow from it (fiber.ts bountyKeys), and the
   * close commits to both.
   */
  bountyToken?: string;
  /** The bounty arrived (its token, kept under its own key until then, is no longer needed). */
  bountyDone?: boolean;
};

export type OpStep = { label: string; state: "todo" | "active" | "done" | "error"; hash?: string };
/** `keyless`: the transaction needs no signature (the page sends it itself), so there is nothing to confirm in the wallet. */
export type ChainOp = { title: string; steps: OpStep[]; error?: string; done?: boolean; note?: string; keyless?: boolean };

export type TapeRecord = {
  id: string;
  date: number;
  hex: string;
  status: string;
  fights_passed: number;
  total_settlement: number;
  embers: number;
  debt: number;
  state_hash: string;
  loadout: number[];
  commission: Commission | null;
  payout: Payout | null;
  chain?: ChainRecord;
  duel?: DuelRun;
};

export type RunMeta = {
  mode: "play" | "replay";
  loadout: number[];
  commission: Commission | null;
  actionsTotal?: number;
  actionIndex?: number;
  chain?: ChainRun;
  duel?: DuelRun;
};

export type Tooltip = { x: number; y: number; top?: number; title: string; body?: string; color?: string } | null;
export type Toast = { id: number; text: string; kind: "info" | "error" | "good" } | null;
export type Modal =
  | { kind: "arcana"; slot: number }
  | { kind: "menu" }
  | { kind: "info" }
  | { kind: "concede" }
  | null;

type Store = {
  screen: Screen;
  prev: Screen;
  profile: Profile;
  history: TapeRecord[];
  hasSaved: boolean;
  run: RunMeta | null;
  state: State | null;
  selected: number[];
  busy: boolean;
  preview: Preview | null;
  tooltip: Tooltip;
  toast: Toast;
  modal: Modal;
  result: TapeRecord | null;
  replayPaused: boolean;
  /** "ready" when the testnet is reachable from this page. */
  chainStatus: "unknown" | "unavailable" | "ready";
  chainMode: boolean;
  wallet: Account | null;
  walletLoading: boolean;
  /** Whether the wallet connector is loaded (see wallet.ts): at boot after a saved connection, else on "Connect". */
  walletConnector: boolean;
  op: ChainOp | null;
  /** Runs whose Record (close and claim) is under way, by game.recKey: their buttons are disabled. */
  recording: string[];
  duels: DuelCell[] | null;
  duelsLoading: boolean;
  /** Fiber bounties: off until the player registers this wallet with the LSP. */
  fiber: { state: "off" | "connecting" | "ready" | "error"; receiverId?: string; node?: string; error?: string; warning?: string; bounties: BountyView[] };
  /** The card market: offers on the operator's board, and what this page is doing about each. */
  market: { offers: MarketOffer[]; status: Record<string, string>; error?: string; shop?: { lockHash: string; buyBack: string[]; sell: string[]; fiber?: boolean } };
  /** Cosmetic ids this wallet holds (read from L1 against the operator's catalog). */
  ownedCosmetics: number[];
  set: (p: Partial<Store>) => void;
  setProfile: (p: Partial<Profile>) => void;
  go: (screen: Screen) => void;
  notify: (text: string, kind?: "info" | "error" | "good") => void;
};

let toastId = 0;

export const useStore = create<Store>((set, get) => ({
  screen: "loading",
  prev: "title",
  profile: DEFAULT_PROFILE,
  history: [],
  hasSaved: false,
  run: null,
  state: null,
  selected: [],
  busy: false,
  preview: null,
  tooltip: null,
  toast: null,
  modal: null,
  result: null,
  replayPaused: false,
  chainStatus: "unknown",
  chainMode: true,
  wallet: null,
  walletLoading: false,
  walletConnector: hadWallet(),
  op: null,
  recording: [],
  duels: null,
  duelsLoading: false,
  fiber: { state: "off", bounties: [] },
  market: { offers: [], status: {} },
  ownedCosmetics: [],
  set: (p) => set(p),
  setProfile: (p) => set({ profile: { ...get().profile, ...p } }),
  go: (screen) => set({ prev: get().screen, screen, tooltip: null, modal: null }),
  notify: (text, kind = "info") => {
    const id = ++toastId;
    set({ toast: { id, text, kind } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2200);
  },
}));

export const lang = () => useStore.getState().profile.lang;

/** The cards the player may bring: owned ones, or all of them in testing mode. */
export const owned = (p: Profile, id: number) => (p.unlockAll ? Math.max(1, p.collection[id]) : p.collection[id]);
