/**
 * The operator's card market: a notice board, not an escrow. It never holds a card
 * or a payment. Every listing is a card already locked on L1 in an offer cell
 * (contracts/embers-offer), which the board checks on chain. A buyer then either pays
 * on L1 in the same transaction that takes the card, or pays over Fiber: the seller's
 * page locks the card for that buyer and the card can only reach the buyer with the
 * preimage that paying reveals (see game/src/chain/swap.ts).
 *
 *   GET  /api/market                         open and recent offers
 *   POST /api/market/offers                  { token, amount, price, seller_lock, market_auth_hash, offer: {tx_hash,index} }
 *   POST /api/market/offers/:id/take         { buyer_lock }                         a Fiber buyer, first come (rationed; not the shop's)
 *   POST /api/market/offers/:id/locked       { market_token, lock: {tx_hash,index}, invoice, payment_hash, expiry }
 *   POST /api/market/offers/:id/done         { claim_tx }                           anyone; checked on chain (a Fiber claim or an L1 purchase)
 *   POST /api/market/offers/:id/cancel       { market_token }                       while nobody has taken it
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ccc, hashPreimage, spendOfClaimCell } from "fiber-claim-cell";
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
  marketAuthHash: string;
  /** "closed": the offer cell was spent without a report to the board (sold or withdrawn on L1). */
  state: "open" | "taken" | "locked" | "done" | "cancelled" | "closed";
  /** The offer cell on L1 that holds the card while it is listed. */
  l1?: { txHash: string; index: number };
  /** How the card was paid for. */
  paidVia?: "L1" | "Fiber";
  createdAtMs: number;
  buyer?: { lock: ccc.ScriptLike; lockHash: string; takenAtMs: number };
  lock?: { txHash: string; index: number };
  lockedAtMs?: number;
  invoice?: string;
  paymentHash?: string;
  expiry?: string;
  claimTx?: string;
  /** What the price is in: "CKB", or the operator's coin. Older records without it are in CKB. */
  unit?: string;
};

export class MarketError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** A taken offer the seller has not locked by then goes back on the board. */
const TAKE_TIMEOUT_MS = 15 * 60_000;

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
const sha256 = (s: string) => "0x" + createHash("sha256").update(s).digest("hex");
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
export type OfferRules = { offerCodeHash: string; coinTypeHash: string; tokenTypeHash: (token: number) => string; itemTypeHash?: (item: number) => string | undefined };

const amountOf = (data: ccc.HexLike) => ccc.numLeFromBytes(ccc.bytesFrom(data).slice(0, 16));

/** A decimal integer from a request: anything else is a 400, not a SyntaxError. */
function integer(v: unknown, name: string): bigint {
  if ((typeof v === "string" && /^-?[0-9]{1,80}$/.test(v)) || (typeof v === "number" && Number.isSafeInteger(v))) return BigInt(v);
  throw new MarketError(400, `${name} must be an integer`);
}

export class Market {
  private offers: Record<string, Offer>;
  private checkedAt = new Map<string, number>();
  /** Recent takes per client address. */
  private takesBy = new Map<string, number[]>();
  private readonly takeLimits: TakeLimits;
  /** The operator's shop, when it runs: shown on the board with its prices. */
  shopInfo?: () => Promise<{ lockHash: string; buyBack: string[]; sell: string[] }>;
  /** The shop's lock hash: its offers are sold on L1 only, so they cannot be taken. */
  shopLockHash?: string;

  constructor(
    private readonly path: string,
    private readonly client: ccc.Client,
    /** The operator's coin (8 decimals): every price is in it. */
    private readonly unit: string,
    private readonly rules: OfferRules,
    takeLimits: Partial<TakeLimits> = {},
  ) {
    this.offers = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    this.takeLimits = { ...DEFAULT_TAKE_LIMITS, ...takeLimits };
  }

  private persist() {
    writeFileSync(this.path + ".tmp", JSON.stringify(this.offers, null, 2));
    renameSync(this.path + ".tmp", this.path);
  }

  private get(id: string) {
    const o = this.offers[id];
    if (!o) throw new MarketError(404, "no such offer");
    if (o.state === "taken" && Date.now() - o.buyer!.takenAtMs > TAKE_TIMEOUT_MS) {
      o.state = "open";
      delete o.buyer;
      this.persist();
    }
    return o;
  }

  private seller(o: Offer, token: unknown) {
    if (typeof token !== "string" || sha256(token) !== o.marketAuthHash) throw new MarketError(403, "only the seller can do that");
  }

  /**
   * Offers whose cell was spent without a report. Checked at most every 15 s each:
   * - open: the offer cell was spent (sold or withdrawn on L1);
   * - locked: the lock cell for the Fiber buyer was spent (claimed or refunded). Only once the
   *   lock transaction is committed, so a lock still on its way is not mistaken for a spent one.
   * A taken offer is left alone: its seller spends the cell to lock the card for the Fiber buyer,
   * and reports that.
   */
  private async sweep() {
    for (const o of Object.values(this.offers)) {
      const at = o.state === "open" ? o.l1 : o.state === "locked" ? o.lock : undefined;
      if (!at) continue;
      if (Date.now() - (this.checkedAt.get(o.id) ?? 0) < 15_000) continue;
      this.checkedAt.set(o.id, Date.now());
      try {
        if (o.state === "locked") {
          const made = await this.client.getTransaction(at.txHash as ccc.Hex);
          if (made?.status !== "committed") continue;
        }
        const live = await this.client.getCellLive({ txHash: at.txHash as ccc.Hex, index: at.index }, false);
        if (live === undefined) {
          o.state = "closed";
          this.persist();
        }
      } catch {
        // An RPC error tells nothing: try again later.
      }
    }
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

  async list() {
    await this.sweep();
    const cutoff = Date.now() - 24 * 3600_000;
    return Object.keys(this.offers)
      .map((id) => this.get(id))
      .filter((o) => o.state === "open" || o.state === "taken" || o.state === "locked" || o.createdAtMs > cutoff)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map(({ marketAuthHash: _, ...o }) => ({ ...o, unit: o.unit ?? "CKB" }));
  }

  async create(b: Record<string, unknown>) {
    const item = b.item === undefined ? undefined : Number(b.item);
    const itemType = item === undefined ? undefined : this.rules.itemTypeHash?.(item);
    if (item !== undefined && !itemType) throw new MarketError(400, "no such cosmetic");
    const token = item === undefined ? Number(b.token) : -1;
    const amount = integer(b.amount ?? "1", "amount");
    const price = integer(b.price ?? "0", "price");
    if (item === undefined && (!Number.isInteger(token) || token < 0 || token > 6)) throw new MarketError(400, "token must be 0–6");
    if (amount < 1n || amount > 1000n) throw new MarketError(400, "amount must be 1–1000");
    // The LSP pays a seller with no channel on L1 (path B), and keeps about 143 of
    // the coin for fronting the seller's coin cell.
    const min = 200n;
    if (price < min * 100_000_000n || price > 1_000_000n * 100_000_000n) throw new MarketError(400, `price must be ${min}–1,000,000 ${this.unit}`);
    if (!HEX32.test(String(b.market_auth_hash))) throw new MarketError(400, "market_auth_hash must be 32 bytes of hex");
    const lock = script(b.seller_lock);
    // The card must already be in an offer cell on L1 with exactly these terms.
    const at = b.offer as { tx_hash?: string; index?: number } | undefined;
    if (!HEX32.test(at?.tx_hash ?? "") || !Number.isInteger(at?.index)) throw new MarketError(400, "offer must be { tx_hash, index } of the offer cell");
    const cell = await this.client.getCellLive({ txHash: at!.tx_hash as ccc.Hex, index: at!.index! }, true);
    if (!cell) throw new MarketError(422, "the offer cell is not live on chain (yet)");
    const ol = cell.cellOutput.lock;
    const args = ccc.bytesFrom(ol.args);
    if (ol.codeHash !== this.rules.offerCodeHash || ol.hashType !== "data2" || args.length !== 88) throw new MarketError(422, "that cell is not an offer cell");
    if (ccc.hexFrom(args.slice(0, 32)) !== lock.hash()) throw new MarketError(422, "the offer cell pays someone else than this seller");
    if (ccc.hexFrom(args.slice(32, 64)) !== this.rules.coinTypeHash) throw new MarketError(422, "the offer cell asks for another coin");
    if (ccc.numLeFromBytes(args.slice(64, 80)) !== price) throw new MarketError(422, "the offer cell's price is not the listed price");
    if (cell.cellOutput.type?.hash() !== (itemType ?? this.rules.tokenTypeHash(token)) || amountOf(cell.outputData) !== amount) throw new MarketError(422, "the offer cell does not hold that card or item");
    // The buyer's allowance must be the standard one, and what is left must pay for the seller's coin cell:
    // otherwise the buyer (the shop, say) funds the cells of the sale out of its own CKB.
    const allowance = ccc.numLeFromBytes(args.slice(80, 88));
    if (allowance !== ALLOWANCE) throw new MarketError(422, `the offer cell's allowance must be ${ALLOWANCE / 100_000_000n} CKB`);
    if (cell.cellOutput.capacity < allowance + tokenCellCapacity(lock)) throw new MarketError(422, "the offer cell does not hold enough CKB for the seller's payment");
    // One listing per offer cell.
    if (Object.values(this.offers).some((o) => !!o.l1 && o.l1.txHash === at!.tx_hash && o.l1.index === at!.index && this.active(o))) {
      throw new MarketError(409, "that offer cell is already on the board");
    }
    const id = randomBytes(8).toString("hex");
    this.offers[id] = {
      id,
      token,
      amount: amount.toString(),
      price: price.toString(),
      seller: { lock: plain(lock), lockHash: lock.hash() },
      marketAuthHash: String(b.market_auth_hash),
      state: "open",
      createdAtMs: Date.now(),
      unit: this.unit,
      l1: { txHash: at!.tx_hash!, index: at!.index! },
      ...(item !== undefined ? { item } : {}),
    };
    this.persist();
    return { id };
  }

  /**
   * A Fiber buyer reserves an offer. `client` is the caller's address (the HTTP route always gives
   * it); takes are limited per address and per buyer lock, since a take costs the caller nothing.
   */
  take(id: string, b: Record<string, unknown>, client?: string) {
    const o = this.get(id);
    if (o.state !== "open") throw new MarketError(409, "someone else has taken this offer");
    const lock = script(b.buyer_lock);
    if (lock.hash() === o.seller.lockHash) throw new MarketError(400, "you cannot buy your own offer");
    if (this.shopLockHash !== undefined && o.seller.lockHash === this.shopLockHash) throw new MarketError(409, "the shop sells on L1 only: buy it on L1");
    const held = Object.values(this.offers).filter((x) => x.buyer?.lockHash === lock.hash() && this.holdsBuyer(x)).length;
    if (held >= this.takeLimits.perBuyer) throw new MarketError(429, "this buyer already has an offer taken; finish or let it lapse first");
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
    o.buyer = { lock: plain(lock), lockHash: lock.hash(), takenAtMs: Date.now() };
    this.persist();
    return { state: o.state };
  }

  locked(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    this.seller(o, b.market_token);
    if (o.state !== "taken") throw new MarketError(409, `the offer is ${o.state}`);
    const lock = b.lock as { tx_hash?: string; index?: number };
    if (!HEX32.test(lock?.tx_hash ?? "") || !Number.isInteger(lock.index)) throw new MarketError(400, "lock must be { tx_hash, index }");
    if (!HEX32.test(String(b.payment_hash)) || typeof b.invoice !== "string" || b.invoice.length > 2000) throw new MarketError(400, "invoice and payment_hash are required");
    o.state = "locked";
    o.lock = { txHash: lock.tx_hash!, index: lock.index! };
    o.lockedAtMs = Date.now();
    o.invoice = b.invoice;
    o.paymentHash = String(b.payment_hash);
    o.expiry = String(b.expiry ?? "");
    this.persist();
    return { state: o.state };
  }

  async done(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    const hash = String(b.claim_tx ?? "");
    if (!HEX32.test(hash)) throw new MarketError(400, "claim_tx must be a transaction hash");
    const got = await this.client.getTransaction(hash);
    // Only a committed transaction counts: a pending one may still be replaced or dropped.
    if (got?.transaction && got.status !== "committed") throw new MarketError(409, "that transaction is not committed yet");
    const tx = got?.transaction;
    const spends = (at?: { txHash: string; index: number }) => !!at && !!tx?.inputs.some((i) => i.previousOutput.txHash === at.txHash && Number(i.previousOutput.index) === at.index);
    if ((o.state === "locked" || (o.state === "closed" && o.lock)) && spends(o.lock)) {
      // A Fiber sale is a claim of the lock cell, which reveals the preimage the buyer's payment
      // released (async-claim-lock; the page locks with ckb_hash). A refund reveals none.
      const preimage = spendOfClaimCell(ccc.Transaction.from(tx!), { txHash: o.lock!.txHash, index: o.lock!.index })?.preimage;
      const paid = !!preimage && !!o.paymentHash && (hashPreimage("ckb_hash", preimage) === o.paymentHash || hashPreimage("sha256", preimage) === o.paymentHash);
      if (!paid) throw new MarketError(422, "that transaction does not reveal the payment's preimage (a refund is not a sale)");
      o.state = "done";
      o.paidVia = "Fiber";
    } else if ((o.state === "open" || o.state === "taken" || o.state === "closed") && spends(o.l1)) {
      // Bought on L1: the same transaction pays the seller (the offer lock makes sure of it).
      const paid = tx!.outputs.reduce((n, out, i) => (out.lock.hash() === o.seller.lockHash && out.type?.hash() === this.rules.coinTypeHash ? n + amountOf(tx!.outputsData[i] ?? "0x") : n), 0n);
      if (paid < BigInt(o.price)) throw new MarketError(422, "that transaction does not pay the seller");
      o.state = "done";
      o.paidVia = "L1";
    } else throw new MarketError(422, `the offer is ${o.state}, and that transaction does not take its card`);
    o.claimTx = hash;
    this.persist();
    return { state: o.state };
  }

  cancel(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    this.seller(o, b.market_token);
    if (o.state !== "open") throw new MarketError(409, `the offer is ${o.state}`);
    o.state = "cancelled";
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
      return this.cancel(id, await body());
    }
    return undefined;
  }
}
