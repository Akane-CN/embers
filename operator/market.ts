/**
 * The operator's card market: a notice board, not an escrow. It never holds a card
 * or a payment. The board is a view of the chain: every live offer cell
 * (contracts/embers-offer) with standard terms is on it, found by scanning the chain,
 * and nobody posts or claims a listing. The seller is whoever the offer cell's args name;
 * withdrawing is spending the cell on L1. A buyer then either pays on L1 in the same
 * transaction that takes the card, or pays over Fiber: the seller's page locks the card
 * for that buyer and the card can only reach the buyer with the preimage that paying
 * reveals (see game/src/chain/swap.ts).
 *
 * No request needs the seller's say-so, so none takes a secret: each is checked on chain.
 *
 *   GET  /api/market                         open and recent offers
 *   POST /api/market/offers                  { offer: {tx_hash,index} }                   "index this offer cell now" (the scan finds it anyway)
 *   POST /api/market/offers/:id/take         { buyer_lock }                               a Fiber buyer, first come (rationed; the shop's only when it sells over Fiber)
 *   POST /api/market/offers/:id/locked       { lock: {tx_hash,index}, invoice }           anyone; the lock is checked on chain, the invoice against it
 *   POST /api/market/offers/:id/done         { claim_tx }                                 anyone; checked on chain (a Fiber claim or an L1 purchase)
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ccc, decodeClaimArgs, hashPreimage, spendOfClaimCell } from "fiber-claim-cell";
import { transactionFromNode } from "./verify.js";
import { ALLOWANCE, tokenCellCapacity } from "../game/src/chain/offerTx.js";

export type Offer = {
  id: string;
  /** A Ledger card (0–5) or shards (6); for a cosmetic, `item` is set and `token` is -1. */
  token: number;
  item?: number;
  amount: string;
  /** In the coin's smallest unit (8 decimals), paid over Fiber. */
  price: string;
  seller: { lock: ccc.ScriptLike; lockHash: string };
  /** "closed": the offer cell was spent without a report to the board (sold or withdrawn on L1). "cancelled" is in older records only. */
  state: "open" | "taken" | "locked" | "done" | "cancelled" | "closed";
  /** The offer cell on L1 that holds the card while it is listed. */
  l1?: { txHash: string; index: number };
  /** How the card was paid for. */
  paidVia?: "L1" | "Fiber";
  createdAtMs: number;
  /** `client`: the address the take came from (clientaddr.ts), for the shop's per-client limit; never listed. */
  buyer?: { lock: ccc.ScriptLike; lockHash: string; takenAtMs: number; client?: string };
  /** The buyer of the take that lapsed last: the seller's lock for it may still be confirming. */
  lastBuyer?: LapsedBuyer;
  /**
   * Every buyer whose take lapsed in the last 2 h (newest last, a few at most): a lock for any of
   * them is still accepted, even if someone else took the offer since.
   */
  lapsedBuyers?: LapsedBuyer[];
  /** When the offer was closed or done. */
  endedAtMs?: number;
  lock?: { txHash: string; index: number };
  /** The block the lock transaction was committed in, when it was reported (or first seen committed). */
  lockBlock?: { number: string; hash?: string };
  /**
   * A lock the board gave up on (a reorg took its block and it was not mined again): kept, so that
   * a claim of it (it may be mined again later) is still recorded as the sale.
   */
  droppedLock?: { txHash: string; index: number; paymentHash?: string; lockBlock?: { number: string; hash?: string }; droppedAtMs: number };
  lockedAtMs?: number;
  invoice?: string;
  paymentHash?: string;
  expiry?: string;
  claimTx?: string;
  /** What the price is in: "CKB", or the operator's coin. Older records without it are in CKB. */
  unit?: string;
};

type LapsedBuyer = { lock: ccc.ScriptLike; lockHash: string; takenAtMs: number; lapsedAtMs: number };

export class MarketError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** A taken offer the seller has not locked by then goes back on the board. */
const TAKE_TIMEOUT_MS = 15 * 60_000;
/** A lock for a lapsed take is still accepted this long after the take (the seller's lock may have been confirming). */
const LATE_LOCK_MS = 2 * 3600_000;
/** An offer cell must be seen gone twice, this far apart, before the offer is closed: one answer may come from a node that is behind. */
const GONE_CONFIRM_MS = 60_000;
/** Lapsed buyers kept per offer (takes lapse after 15 min, so 2 h holds about 8). */
const MAX_LAPSED_BUYERS = 16;
/** Closed and done offers are dropped from the board's file this long after they ended. */
const KEEP_ENDED_MS = 7 * 24 * 3600_000;
/** Most closed or done offers (from the last 24 h) a listing shows. */
const MAX_ENDED_LISTED = 50;
/** get_live_cell calls the sweep makes at once. */
const SWEEP_PARALLEL = 8;
/** How long a listing waits for the scan and the sweep; they finish in the background. */
const LIST_WAIT_MS = 2000;

/**
 * Limits on takes. A take needs no payment and no signature, so it is rationed: one buyer lock
 * holds at most `perBuyer` taken or locked offers, and one client address may take at most
 * `perClient` offers per `windowMs`.
 */
export type TakeLimits = { perBuyer: number; perClient: number; windowMs: number };
export const DEFAULT_TAKE_LIMITS: TakeLimits = { perBuyer: 1, perClient: 3, windowMs: 15 * 60_000 };
/**
 * A locked offer stops counting against its buyer's takes after this long, even if the sweep never
 * sees its lock cell spent (say the seller reported a lock that never reached the chain). The page
 * locks for 48 h.
 */
const LOCK_HOLD_MS = 72 * 3600_000;
/** States in which an offer's card is still on the board (its cell, or the lock for a Fiber buyer, is live). */
const ACTIVE = ["open", "taken", "locked"] as const;
const HEX32 = /^0x[0-9a-f]{64}$/;

function script(v: unknown): ccc.Script {
  try {
    const s = ccc.Script.from(v as ccc.ScriptLike);
    if (!HEX32.test(s.codeHash) || !/^0x([0-9a-f]{2})*$/.test(s.args) || s.args.length > 2 + 2 * 64) throw new Error();
    return s;
  } catch {
    throw new MarketError(400, "a lock must be { codeHash, hashType, args }");
  }
}
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });

/** What the board checks an offer cell against. */
export type OfferRules = {
  offerCodeHash: string;
  coinTypeHash: string;
  tokenTypeHash: (token: number) => string;
  itemTypeHash?: (item: number) => string | undefined;
  /** How many cosmetics there are (ids 0…n-1), so the scan can tell an item's type. */
  items?: number;
  /** The claim lock (async-claim-lock) a card is locked under for a Fiber buyer. */
  claimLockCodeHash?: string;
};

/**
 * Reads a Fiber invoice (the operator's own node) and names the LSP's node: an invoice for a
 * locked card must be the LSP's, on the lock's payment hash, for the price, in the coin. Then it
 * pays the seller whoever posts it: the LSP holds the payment for the receiver that owns the hash.
 */
export type InvoiceCheck = {
  /** `hashAlgorithm` is the invoice's hash_algorithm attribute ("ckb_hash" or "sha256"; absent means ckb_hash). */
  parse: (invoice: string) => Promise<{ paymentHash: string; amount: bigint; udt?: string; payee?: string; hashAlgorithm?: string }>;
  lspNode: () => Promise<string>;
};

/** A listing's id: from its offer cell's out point, so the same cell is always the same listing. */
export const offerId = (at: { txHash: string; index: number }) => createHash("sha256").update(`${at.txHash.toLowerCase()}:${Number(at.index)}`).digest("hex").slice(0, 16);
const outKey = (at: { txHash: string; index: number | bigint }) => `${at.txHash.toLowerCase()}:${Number(at.index)}`;
/** The first 20 bytes of a lock hash, as the claim lock's args hold it. */
const hash20 = (h: string) => h.slice(0, 42);

const amountOf = (data: ccc.HexLike) => ccc.numLeFromBytes(ccc.bytesFrom(data).slice(0, 16));

/** A decimal integer from a request: anything else is a 400, not a SyntaxError. */
function integer(v: unknown, name: string): bigint {
  if ((typeof v === "string" && /^-?[0-9]{1,80}$/.test(v)) || (typeof v === "number" && Number.isSafeInteger(v))) return BigInt(v);
  throw new MarketError(400, `${name} must be an integer`);
}

export class Market {
  private offers: Record<string, Offer>;
  private checkedAt = new Map<string, number>();
  /** Offer cells the scan found not listable (other coin, odd terms…), so it does not read them again. */
  private ignored = new Set<string>();
  private scannedAt = 0;
  private scanning?: Promise<void>;
  private refreshing?: Promise<void>;
  /** When the sweep first saw an offer's cell not live. */
  private goneAt = new Map<string, number>();
  /** When the sweep first saw a locked offer's lock transaction unknown to the node, with the offer cell live. */
  private lockDroppedAt = new Map<string, number>();
  /** Recent takes per client address. */
  private takesBy = new Map<string, number[]>();
  private readonly takeLimits: TakeLimits;
  /** The operator's shop, when it runs: shown on the board with its prices. */
  shopInfo?: () => Promise<{ lockHash: string; buyBack: string[]; sell: string[]; fiber?: boolean }>;
  /** The shop's lock hash. */
  shopLockHash?: string;
  /** At most this many of the shop's sales over Fiber taken or locked and not yet paid (SHOP_FIBER_MAX_UNPAID). */
  shopMaxUnpaid = 100;
  /** Whether the shop sells over Fiber: otherwise its offers are sold on L1 only, and cannot be taken. */
  shopTakes?: boolean;

  constructor(
    private readonly path: string,
    private readonly client: ccc.Client,
    /** The operator's coin (8 decimals): every price is in it. */
    private readonly unit: string,
    private readonly rules: OfferRules,
    takeLimits: Partial<TakeLimits> = {},
    private readonly invoices?: InvoiceCheck,
  ) {
    this.offers = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    this.takeLimits = { ...DEFAULT_TAKE_LIMITS, ...takeLimits };
  }

  private persist() {
    this.prune();
    writeFileSync(this.path + ".tmp", JSON.stringify(this.offers, null, 2));
    renameSync(this.path + ".tmp", this.path);
  }

  /** Drops closed and done offers a week after they ended. Returns how many. */
  private prune(now = Date.now()) {
    let pruned = 0;
    for (const [id, o] of Object.entries(this.offers)) {
      if ((ACTIVE as readonly string[]).includes(o.state) || (o.endedAtMs ?? o.createdAtMs) > now - KEEP_ENDED_MS) continue;
      delete this.offers[id];
      this.checkedAt.delete(id);
      this.goneAt.delete(id);
      this.lockDroppedAt.delete(id);
      pruned++;
    }
    return pruned;
  }

  private get(id: string) {
    const o = this.offers[id];
    if (!o) throw new MarketError(404, "no such offer");
    if (o.state === "taken" && Date.now() - o.buyer!.takenAtMs > TAKE_TIMEOUT_MS) {
      o.state = "open";
      // Kept: the seller's lock for this buyer may still be confirming (see locked()). Every such
      // buyer of the last 2 h is kept, so a stranger taking the offer in the gap does not wipe it.
      o.lastBuyer = { ...o.buyer!, lapsedAtMs: o.buyer!.takenAtMs + TAKE_TIMEOUT_MS };
      o.lapsedBuyers = [...this.lapsed(o).filter((b) => b.lockHash !== o.lastBuyer!.lockHash), o.lastBuyer].slice(-MAX_LAPSED_BUYERS);
      delete o.buyer;
      this.persist();
    }
    return o;
  }

  /** The buyers whose takes lapsed in the last 2 h (a lock for them may still come). */
  private lapsed(o: Offer): LapsedBuyer[] {
    const all = o.lapsedBuyers ?? (o.lastBuyer ? [o.lastBuyer] : []);
    return all.filter((b) => Date.now() - b.takenAtMs <= LATE_LOCK_MS);
  }

  /**
   * A closed offer whose cell is live after all (a node that was behind, a reorg) goes back on the
   * board. A lock it held is kept as `droppedLock` (as lockDropped does): if that lock is mined
   * again and claimed, the paid Fiber sale is still recorded.
   */
  private reopen(o: Offer) {
    if (o.state !== "closed") return;
    o.state = "open";
    if (o.lock) o.droppedLock = { ...o.lock, paymentHash: o.paymentHash, lockBlock: o.lockBlock, droppedAtMs: Date.now() };
    for (const k of ["endedAtMs", "buyer", "lock", "lockBlock", "lockedAtMs", "invoice", "paymentHash", "expiry"] as const) delete o[k];
    this.goneAt.delete(o.id);
    this.persist();
  }

  /**
   * Puts every live offer cell with standard terms on the board: the board follows the chain, so
   * nobody can post someone else's offer, and a seller need not post at all. At most every 10 s.
   */
  async scan(force = false) {
    if (this.scanning) return this.scanning;
    if (!force && Date.now() - this.scannedAt < 10_000) return;
    this.scannedAt = Date.now();
    this.scanning = (async () => {
      const known = new Map(Object.values(this.offers).flatMap((o) => (o.l1 ? [[outKey(o.l1), o] as const] : [])));
      try {
        const script = { codeHash: this.rules.offerCodeHash as ccc.Hex, hashType: "data2" as const, args: "0x" as ccc.Hex };
        for await (const cell of this.client.findCellsOnChain({ script, scriptType: "lock", scriptSearchMode: "prefix", withData: true })) {
          const key = outKey(cell.outPoint);
          const o = known.get(key);
          if (o?.state === "closed") {
            // The indexer has it live: closed in error, if the node agrees now.
            if (await this.client.getCellLive(cell.outPoint, false).catch(() => undefined)) this.reopen(o);
            continue;
          }
          if (o || this.ignored.has(key)) continue;
          try {
            await this.admit(cell);
          } catch (e) {
            // Not a listing (or not yet readable): a 422 is final for this cell, anything else is tried again.
            if (e instanceof MarketError && e.status === 422) this.ignored.add(key);
          }
        }
      } catch {
        // An RPC error tells nothing: the next scan tries again.
      } finally {
        this.scanning = undefined;
      }
    })();
    return this.scanning;
  }

  /** Lists one live offer cell, if its terms are standard. Returns its id. */
  private async admit(cell: ccc.Cell) {
    const ol = cell.cellOutput.lock;
    const args = ccc.bytesFrom(ol.args);
    if (ol.codeHash !== this.rules.offerCodeHash || ol.hashType !== "data2" || args.length !== 88) throw new MarketError(422, "that cell is not an offer cell");
    if (ccc.hexFrom(args.slice(32, 64)) !== this.rules.coinTypeHash) throw new MarketError(422, "the offer cell asks for another coin");
    const price = ccc.numLeFromBytes(args.slice(64, 80));
    if (price < 200n * 100_000_000n || price > 1_000_000n * 100_000_000n) throw new MarketError(422, `the price must be 200–1,000,000 ${this.unit}`);
    // What the cell holds: a card (0–6) or a cosmetic, by its type.
    const typeHash = cell.cellOutput.type?.hash();
    let token = -1;
    let item: number | undefined;
    for (let t = 0; t <= 6 && token < 0; t++) if (typeHash === this.rules.tokenTypeHash(t)) token = t;
    // An untyped cell must not match a cosmetic id whose type is unknown (undefined === undefined).
    if (token < 0 && typeHash !== undefined) for (let i = 0; i < (this.rules.items ?? 0) && item === undefined; i++) if (typeHash === this.rules.itemTypeHash?.(i)) item = i;
    if (token < 0 && item === undefined) throw new MarketError(422, "the offer cell holds no card or item of this game");
    const amount = amountOf(cell.outputData);
    if (ccc.bytesFrom(cell.outputData).length !== 16 || amount < 1n || amount > 1000n) throw new MarketError(422, "the offer cell must hold 1–1000 of it");
    // The buyer's allowance must be the standard one, and what is left must pay for the seller's coin cell:
    // otherwise the buyer (the shop, say) funds the cells of the sale out of its own CKB.
    const allowance = ccc.numLeFromBytes(args.slice(80, 88));
    if (allowance !== ALLOWANCE) throw new MarketError(422, `the offer cell's allowance must be ${ALLOWANCE / 100_000_000n} CKB`);
    // The seller's lock script (a buyer needs it to pay on L1): the args hold only its hash, and the
    // transaction that made the offer cell spent the seller's own cells.
    const sellerHash = ccc.hexFrom(args.slice(0, 32));
    const lock = await this.lockOf(sellerHash, cell.outPoint.txHash);
    if (cell.cellOutput.capacity < allowance + tokenCellCapacity(lock)) throw new MarketError(422, "the offer cell does not hold enough CKB for the seller's payment");
    const at = { txHash: cell.outPoint.txHash, index: Number(cell.outPoint.index) };
    const id = offerId(at);
    if (this.offers[id]) return id;
    this.offers[id] = {
      id,
      token,
      amount: amount.toString(),
      price: price.toString(),
      seller: { lock: plain(lock), lockHash: sellerHash },
      state: "open",
      createdAtMs: Date.now(),
      unit: this.unit,
      l1: at,
      ...(item !== undefined ? { item } : {}),
    };
    this.persist();
    return id;
  }

  /** A lock script from its hash, among the inputs of `txHash`. */
  private async lockOf(lockHash: string, txHash: string) {
    const got = await this.client.getTransaction(txHash as ccc.Hex);
    if (!got?.transaction) throw new MarketError(503, "the offer's transaction is not readable yet");
    for (const input of got.transaction.inputs.slice(0, 64)) {
      const cell = await this.client.getCell(input.previousOutput);
      if (cell?.cellOutput.lock.hash() === lockHash) return cell.cellOutput.lock;
    }
    throw new MarketError(422, "the seller's lock is not among the inputs that made the offer cell");
  }

  /**
   * Offers whose cell was spent without a report. Checked at most every 15 s each:
   * - open: the offer cell was spent (sold or withdrawn on L1);
   * - locked: the lock cell for the Fiber buyer was spent (claimed or refunded). Only once the
   *   lock transaction is committed, so a lock still on its way is not mistaken for a spent one.
   *   A lock transaction a reorg dropped (the chain holds another block at the lock's height, the
   *   lock is unknown or rejected and the offer cell live, on two looks a minute apart) puts the
   *   offer back on the board, open; the lock is kept as `droppedLock`. A node that is merely
   *   behind (no block at that height yet) drops nothing.
   * A taken offer is left alone: its seller spends the cell to lock the card for the Fiber buyer,
   * and reports that.
   */
  private async sweep() {
    // get() first: a take that lapsed is open again, and its cell is checked like any open offer's.
    const due = Object.keys(this.offers).map((id) => this.get(id)).filter(
      (o) => ((o.state === "open" && o.l1) || (o.state === "locked" && o.lock)) && Date.now() - (this.checkedAt.get(o.id) ?? 0) >= 15_000,
    );
    let next = 0;
    const worker = async () => {
      while (next < due.length) await this.check(due[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(SWEEP_PARALLEL, due.length) }, worker));
  }

  /** One offer of the sweep. A cell is taken as gone only when two checks a minute apart say so. */
  private async check(o: Offer) {
    const state = o.state;
    const at = state === "open" ? o.l1 : o.lock;
    if (!at) return;
    this.checkedAt.set(o.id, Date.now());
    try {
      if (state === "locked") {
        // The node's own answer: ccc's cache keeps calling a lock a reorg took out "committed".
        const made = await transactionFromNode(this.client, at.txHash as ccc.Hex);
        if (made?.status !== "committed") {
          if (made && made.status !== "unknown" && made.status !== "rejected") {
            this.lockDroppedAt.delete(o.id); // pending: on its way (back) into a block
            return;
          }
          return await this.lockDropped(o);
        }
        this.lockDroppedAt.delete(o.id);
        // Where the lock is committed (it may have been mined again elsewhere after a reorg).
        const block = made.blockNumber !== undefined ? { number: made.blockNumber.toString(), hash: made.blockHash } : undefined;
        if (block && (o.lockBlock?.number !== block.number || o.lockBlock?.hash !== block.hash) && o.state === "locked" && this.offers[o.id] === o) {
          o.lockBlock = block;
          this.persist();
        }
      }
      const live = await this.client.getCellLive({ txHash: at.txHash as ccc.Hex, index: at.index }, false);
      // The offer may have moved on while the node answered.
      if (o.state !== state || this.offers[o.id] !== o) return;
      if (live !== undefined) {
        this.goneAt.delete(o.id);
        return;
      }
      const first = this.goneAt.get(o.id);
      if (first === undefined) {
        this.goneAt.set(o.id, Date.now());
        return;
      }
      if (Date.now() - first < GONE_CONFIRM_MS) return;
      this.goneAt.delete(o.id);
      o.state = "closed";
      o.endedAtMs = Date.now();
      this.persist();
    } catch {
      // An RPC error tells nothing: try again later.
    }
  }

  /**
   * A locked offer whose lock transaction the node does not know. That alone is not a reorg: a node
   * that is behind does not know it either. It is taken as dropped only when the chain at the
   * lock's height holds another block than the one the lock was committed in, and the offer cell
   * is live again, on two looks a minute apart. The offer is then open again; the lock is kept as
   * `droppedLock`, so that if it is mined again and claimed the sale is still recorded.
   */
  private async lockDropped(o: Offer) {
    const at = o.lockBlock;
    let reorged = false;
    if (at?.hash) {
      const header = await this.client.getHeaderByNumber(BigInt(at.number)).catch(() => undefined);
      reorged = !!header && header.hash !== at.hash;
    }
    const live = reorged && o.l1 && (await this.client.getCellLive({ txHash: o.l1.txHash as ccc.Hex, index: o.l1.index }, false));
    if (o.state !== "locked" || this.offers[o.id] !== o) return;
    if (!live) {
      this.lockDroppedAt.delete(o.id);
      return;
    }
    const first = this.lockDroppedAt.get(o.id);
    if (first === undefined) {
      this.lockDroppedAt.set(o.id, Date.now());
      return;
    }
    if (Date.now() - first < GONE_CONFIRM_MS) return;
    this.lockDroppedAt.delete(o.id);
    o.state = "open";
    o.droppedLock = { ...o.lock!, paymentHash: o.paymentHash, lockBlock: o.lockBlock, droppedAtMs: Date.now() };
    for (const k of ["buyer", "lock", "lockBlock", "lockedAtMs", "invoice", "paymentHash", "expiry", "endedAtMs"] as const) delete o[k];
    this.persist();
  }

  /** Whether an offer still holds its card for someone (for the uniqueness and per-buyer checks). */
  private active(o: Offer) {
    if (o.state === "taken") return Date.now() - o.buyer!.takenAtMs <= TAKE_TIMEOUT_MS;
    return (ACTIVE as readonly string[]).includes(o.state);
  }

  /** Whether an offer still counts against its buyer's takes. */
  private holdsBuyer(o: Offer) {
    if (o.state === "locked") return Date.now() - (o.lockedAtMs ?? o.buyer?.takenAtMs ?? o.createdAtMs) <= LOCK_HOLD_MS;
    return o.state === "taken" && this.active(o);
  }

  /** The scan, then the sweep; one run at a time. */
  private refresh() {
    this.refreshing ??= (async () => {
      await this.scan();
      await this.sweep();
    })().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  /**
   * Open, taken and locked offers, and the most recent closed or done ones (at most 50, from the
   * last 24 h). Waits at most a couple of seconds for the chain to be read; the rest is read in
   * the background, for the next caller.
   */
  async list() {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, LIST_WAIT_MS);
      const done = () => (clearTimeout(timer), resolve());
      this.refresh().then(done, done);
    });
    if (this.prune() > 0) this.persist();
    const cutoff = Date.now() - 24 * 3600_000;
    const all = Object.keys(this.offers).map((id) => this.get(id));
    const ended = (o: Offer) => o.endedAtMs ?? o.createdAtMs;
    const recent = all
      .filter((o) => !(ACTIVE as readonly string[]).includes(o.state) && ended(o) > cutoff)
      .sort((a, b) => ended(b) - ended(a))
      .slice(0, MAX_ENDED_LISTED);
    return [...all.filter((o) => (ACTIVE as readonly string[]).includes(o.state)), ...recent]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((o) => {
        const { marketAuthHash: _, ...rest } = o as Offer & { marketAuthHash?: string };
        // A take's client address stays on the server.
        const listed = JSON.parse(JSON.stringify(rest, (k, v) => (k === "client" ? undefined : v))) as typeof rest;
        return { ...listed, unit: o.unit ?? "CKB" };
      });
  }

  /**
   * "Index this offer cell now": the scan finds every offer cell anyway; this only saves the
   * seller's page the wait. It takes nothing but the cell's out point, so it can list nothing the
   * scan would not.
   */
  async create(b: Record<string, unknown>) {
    const at = b.offer as { tx_hash?: string; index?: number } | undefined;
    if (!HEX32.test(at?.tx_hash ?? "") || !Number.isInteger(at?.index) || at!.index! < 0) throw new MarketError(400, "offer must be { tx_hash, index } of the offer cell");
    const known = this.offers[offerId({ txHash: at!.tx_hash!, index: at!.index! })];
    if (known && known.state !== "closed") return { id: known.id };
    const cell = await this.client.getCellLive({ txHash: at!.tx_hash as ccc.Hex, index: at!.index! }, true);
    if (known) {
      // Closed, but live after all: back on the board.
      if (cell) this.reopen(known);
      return { id: known.id };
    }
    if (!cell) throw new MarketError(422, "the offer cell is not live on chain (yet)");
    return { id: await this.admit(cell) };
  }

  /**
   * A Fiber buyer reserves an offer. `client` is the caller's address (the HTTP route always gives
   * it); takes are limited per address and per buyer lock, since a take costs the caller nothing.
   */
  async take(id: string, b: Record<string, unknown>, client?: string) {
    const first = this.get(id);
    if (first.state !== "open") throw new MarketError(409, "someone else has taken this offer");
    const lock = script(b.buyer_lock);
    if (lock.hash() === first.seller.lockHash) throw new MarketError(400, "you cannot buy your own offer");
    if (this.shopLockHash !== undefined && first.seller.lockHash === this.shopLockHash && !this.shopTakes) throw new MarketError(409, "the shop sells on L1 only: buy it on L1");
    // The offer cell must still be there: a take that lapsed while the seller's lock confirmed
    // leaves an open offer whose cell is spent.
    let live: ccc.Cell | undefined;
    try {
      live = first.l1 && (await this.client.getCellLive({ txHash: first.l1.txHash as ccc.Hex, index: first.l1.index }, false));
    } catch {
      throw new MarketError(503, "cannot read the offer's cell; try again");
    }
    if (!live) throw new MarketError(409, "the offer's cell is not live on chain");
    // Checked again: the board may have moved on while the node answered.
    const o = this.get(id);
    if (o.state !== "open") throw new MarketError(409, "someone else has taken this offer");
    // Re-taking at once what lapsed would hold the offer for good.
    if (this.lapsed(o).some((b) => b.lockHash === lock.hash() && Date.now() - b.lapsedAtMs < TAKE_TIMEOUT_MS)) {
      throw new MarketError(429, "your take of this offer lapsed; you may take it again later");
    }
    const held = Object.values(this.offers).filter((x) => x.buyer?.lockHash === lock.hash() && this.holdsBuyer(x)).length;
    if (held >= this.takeLimits.perBuyer) throw new MarketError(429, "this buyer already has an offer taken; finish or let it lapse first");
    // The shop locks a taken card for 48 hours by itself, so takes nobody pays for could hold its stock:
    // at most shopMaxUnpaid unpaid sales in all, and one per client.
    if (this.shopLockHash !== undefined && o.seller.lockHash === this.shopLockHash) {
      const unpaid = Object.values(this.offers).filter((x) => x.seller.lockHash === this.shopLockHash && ((x.state === "taken" && this.active(x)) || x.state === "locked"));
      if (unpaid.length >= this.shopMaxUnpaid) throw new MarketError(429, "the shop has too many unpaid sales over Fiber right now; buy on L1, or try again later");
      if (client !== undefined && unpaid.some((x) => x.buyer?.client === client)) throw new MarketError(429, "you already have an unpaid purchase from the shop; pay for it or let it lapse first");
    }
    if (client !== undefined) {
      const now = Date.now();
      const recent = (this.takesBy.get(client) ?? []).filter((t) => now - t < this.takeLimits.windowMs);
      if (recent.length >= this.takeLimits.perClient) {
        this.takesBy.set(client, recent);
        throw new MarketError(429, "too many takes from this address; try again later");
      }
      recent.push(now);
      this.takesBy.set(client, recent);
      if (this.takesBy.size > 10_000) for (const [k, v] of this.takesBy) if (v.every((t) => now - t >= this.takeLimits.windowMs)) this.takesBy.delete(k);
    }
    o.state = "taken";
    o.buyer = { lock: plain(lock), lockHash: lock.hash(), takenAtMs: Date.now(), ...(client !== undefined ? { client } : {}) };
    this.persist();
    return { state: o.state };
  }

  /**
   * The card of a taken offer is locked for its buyer. Anyone may report it: the lock must be on
   * chain, made by spending this offer's cell (only the seller can), for this buyer, refundable to
   * the seller, holding the card; and the invoice must be the LSP's, on the lock's payment hash,
   * for the price in the coin. Such an invoice pays the seller, whoever posts it.
   */
  async locked(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    if (this.lockBuyers(o).length === 0) throw new MarketError(409, `the offer is ${o.state}`);
    const at = b.lock as { tx_hash?: string; index?: number } | undefined;
    if (!HEX32.test(at?.tx_hash ?? "") || !Number.isInteger(at?.index) || at!.index! < 0) throw new MarketError(400, "lock must be { tx_hash, index }");
    if (typeof b.invoice !== "string" || b.invoice.length > 2000) throw new MarketError(400, "invoice is required");
    if (!this.invoices || !this.rules.claimLockCodeHash) throw new MarketError(503, "this board cannot check invoices");
    const got = await transactionFromNode(this.client, at!.tx_hash as ccc.Hex);
    if (!got?.transaction || got.status !== "committed") throw new MarketError(409, "the lock transaction is not committed yet");
    const tx = got.transaction;
    if (!tx.inputs.some((i) => i.previousOutput.txHash === o.l1?.txHash && Number(i.previousOutput.index) === o.l1?.index)) throw new MarketError(422, "the lock transaction does not spend this offer's cell");
    const out = tx.outputs[at!.index!];
    if (!out || out.lock.codeHash !== this.rules.claimLockCodeHash || out.lock.hashType !== "data2") throw new MarketError(422, "that output is not a claim lock");
    let args: ReturnType<typeof decodeClaimArgs>;
    try {
      args = decodeClaimArgs(out.lock.args);
    } catch {
      throw new MarketError(422, "the claim lock's args are malformed");
    }
    const cardType = o.item !== undefined ? this.rules.itemTypeHash?.(o.item) : this.rules.tokenTypeHash(o.token);
    // Its taker, or a buyer whose take lapsed in the last 2 h (whoever took the offer since).
    const buyer = this.lockBuyers(o).find((x) => args.receiverLockHash === hash20(x.lockHash));
    if (!buyer) throw new MarketError(422, "the card is not locked for this offer's buyer");
    if (args.refundLockHash !== hash20(o.seller.lockHash)) throw new MarketError(422, "the lock does not refund to the seller");
    if (cardType === undefined || out.type?.hash() !== cardType || amountOf(tx.outputsData[at!.index!] ?? "0x") < BigInt(o.amount)) throw new MarketError(422, "the lock does not hold the card");
    let inv: Awaited<ReturnType<InvoiceCheck["parse"]>>;
    try {
      inv = await this.invoices.parse(b.invoice);
    } catch {
      throw new MarketError(422, "that is not an invoice");
    }
    const coin = this.rules.coinTypeHash;
    let udt: string | undefined;
    try {
      udt = inv.udt ? ccc.Script.fromBytes(inv.udt).hash() : undefined;
    } catch {
      throw new MarketError(422, "the invoice's UDT is not a script");
    }
    if (inv.paymentHash !== args.paymentHash || inv.amount !== BigInt(o.price) || udt !== coin || inv.payee !== (await this.invoices.lspNode())) {
      throw new MarketError(422, "the invoice is not the LSP's invoice for this lock's payment hash, at the price, in the coin");
    }
    // The preimage that pays the invoice must open the lock: the same hash under the same
    // algorithm, and ckb_hash (what the page locks with; a seller registered with sha256 could
    // otherwise sell an invoice whose preimage the lock does not take).
    const algorithm = inv.hashAlgorithm ?? "ckb_hash";
    if (algorithm !== "ckb_hash" || algorithm !== args.hashAlgorithm) {
      throw new MarketError(422, "the invoice and the lock must both use ckb_hash");
    }
    // The offer may have moved on while the chain and the node were read.
    if (!this.lockBuyers(this.get(id)).some((x) => x.lockHash === buyer.lockHash)) throw new MarketError(409, `the offer is ${o.state}`);
    o.state = "locked";
    o.buyer = { lock: buyer.lock, lockHash: buyer.lockHash, takenAtMs: buyer.takenAtMs };
    delete o.lastBuyer;
    delete o.lapsedBuyers;
    delete o.endedAtMs;
    this.goneAt.delete(o.id);
    this.lockDroppedAt.delete(o.id);
    o.lock = { txHash: at!.tx_hash!, index: at!.index! };
    o.lockBlock = got.blockNumber !== undefined ? { number: got.blockNumber.toString(), hash: got.blockHash } : undefined;
    delete o.droppedLock;
    o.lockedAtMs = Date.now();
    o.invoice = b.invoice;
    o.paymentHash = args.paymentHash;
    o.expiry = args.expirySeconds.toString();
    this.persist();
    return { state: o.state };
  }

  /**
   * Whom a lock for this offer may be for: its taker, and every buyer whose take lapsed in the
   * last 2 h (the seller's lock may have confirmed only after the take lapsed, and someone else
   * may have taken the offer in that gap). None once the offer is locked or done.
   */
  private lockBuyers(o: Offer): { lock: ccc.ScriptLike; lockHash: string; takenAtMs: number }[] {
    if (o.state === "taken") return [o.buyer!, ...this.lapsed(o)];
    if (o.state === "open" || o.state === "closed") return this.lapsed(o);
    return [];
  }

  async done(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    const hash = String(b.claim_tx ?? "");
    if (!HEX32.test(hash)) throw new MarketError(400, "claim_tx must be a transaction hash");
    const got = await transactionFromNode(this.client, hash);
    // Only a committed transaction counts: a pending one may still be replaced or dropped.
    if (got?.transaction && got.status !== "committed") throw new MarketError(409, "that transaction is not committed yet");
    const tx = got?.transaction;
    const spends = (at?: { txHash: string; index: number }) => !!at && !!tx?.inputs.some((i) => i.previousOutput.txHash === at.txHash && Number(i.previousOutput.index) === at.index);
    // A lock the board gave up on (see lockDropped) may have been mined again and claimed.
    const fiberLock =
      (o.state === "locked" || (o.state === "closed" && o.lock)) && spends(o.lock)
        ? { at: o.lock!, paymentHash: o.paymentHash }
        : o.state !== "locked" && o.state !== "done" && o.droppedLock && spends(o.droppedLock)
          ? { at: o.droppedLock, paymentHash: o.droppedLock.paymentHash }
          : undefined;
    if (fiberLock) {
      // A Fiber sale is a claim of the lock cell, which reveals the preimage the buyer's payment
      // released (async-claim-lock; the page locks with ckb_hash). A refund reveals none.
      const preimage = spendOfClaimCell(ccc.Transaction.from(tx!), { txHash: fiberLock.at.txHash, index: fiberLock.at.index })?.preimage;
      const paid = !!preimage && !!fiberLock.paymentHash && (hashPreimage("ckb_hash", preimage) === fiberLock.paymentHash || hashPreimage("sha256", preimage) === fiberLock.paymentHash);
      if (!paid) throw new MarketError(422, "that transaction does not reveal the payment's preimage (a refund is not a sale)");
      o.state = "done";
      o.paidVia = "Fiber";
      if (o.droppedLock && fiberLock.at === o.droppedLock) {
        o.lock = { txHash: o.droppedLock.txHash, index: o.droppedLock.index };
        o.paymentHash = o.droppedLock.paymentHash;
        delete o.droppedLock;
      }
    } else if ((o.state === "open" || o.state === "taken" || o.state === "closed") && spends(o.l1)) {
      // Bought on L1: the same transaction pays the seller (the offer lock makes sure of it).
      const paid = tx!.outputs.reduce((n, out, i) => (out.lock.hash() === o.seller.lockHash && out.type?.hash() === this.rules.coinTypeHash ? n + amountOf(tx!.outputsData[i] ?? "0x") : n), 0n);
      if (paid < BigInt(o.price)) throw new MarketError(422, "that transaction does not pay the seller");
      // A sale is the offer lock's buy branch. With an input of the seller's it is the seller's
      // withdrawal, which may pay the seller its own coin.
      if (tx!.inputs.length > 64) throw new MarketError(422, "that transaction has too many inputs to check");
      for (const input of tx!.inputs) {
        const cell = await this.client.getCell(input.previousOutput);
        if (!cell) throw new MarketError(503, "cannot read that transaction's inputs; try again");
        if (cell.cellOutput.lock.hash() === o.seller.lockHash) throw new MarketError(422, "that transaction is the seller's withdrawal, not a sale");
      }
      o.state = "done";
      o.paidVia = "L1";
    } else throw new MarketError(422, `the offer is ${o.state}, and that transaction does not take its card`);
    o.endedAtMs = Date.now();
    o.claimTx = hash;
    this.persist();
    return { state: o.state };
  }

  /** Routes /api/market…; returns undefined for other paths. */
  async route(method: string, path: string, body: () => Promise<Record<string, unknown>>, client?: string) {
    if (method === "GET" && path === "/api/market") return { offers: await this.list(), shop: this.shopInfo ? await this.shopInfo() : undefined };
    if (method === "POST" && path === "/api/market/offers") return this.create(await body());
    const m = path.match(/^\/api\/market\/offers\/([0-9a-f]{16})\/(take|locked|done|cancel)$/);
    if (method === "POST" && m) {
      const [, id, action] = m;
      if (action === "take") return this.take(id, await body(), client ?? "unknown");
      if (action === "locked") return this.locked(id, await body());
      if (action === "done") return this.done(id, await body());
      // The board follows the chain: a seller withdraws by spending the offer cell on L1.
      throw new MarketError(410, "withdraw the card from its offer cell on L1; the board follows the chain");
    }
    return undefined;
  }
}
