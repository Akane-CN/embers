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
 *   POST /api/market/offers/:id/take         { buyer_lock }                         a Fiber buyer, first come
 *   POST /api/market/offers/:id/locked       { market_token, lock: {tx_hash,index}, invoice, payment_hash, expiry }
 *   POST /api/market/offers/:id/done         { claim_tx }                           anyone; checked on chain (a Fiber claim or an L1 purchase)
 *   POST /api/market/offers/:id/cancel       { market_token }                       while nobody has taken it
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ccc } from "fiber-claim-cell";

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

export class Market {
  private offers: Record<string, Offer>;
  private checkedAt = new Map<string, number>();
  /** The operator's shop, when it runs: shown on the board with its prices. */
  shopInfo?: () => Promise<{ lockHash: string; buyBack: string[]; sell: string[] }>;

  constructor(
    private readonly path: string,
    private readonly client: ccc.Client,
    /** The operator's coin (8 decimals): every price is in it. */
    private readonly unit: string,
    private readonly rules: OfferRules,
  ) {
    this.offers = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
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
   * Open offers whose cell was spent without a report: sold or withdrawn on L1. Checked at most
   * every 15 s each. A taken offer is left alone: its seller spends the cell to lock the card for
   * the Fiber buyer, and reports that.
   */
  private async sweep() {
    for (const o of Object.values(this.offers)) {
      if (!o.l1 || o.state !== "open") continue;
      if (Date.now() - (this.checkedAt.get(o.id) ?? 0) < 15_000) continue;
      this.checkedAt.set(o.id, Date.now());
      const live = await this.client.getCellLive({ txHash: o.l1.txHash as ccc.Hex, index: o.l1.index }, false).catch(() => "unknown" as const);
      if (live === undefined) {
        o.state = "closed";
        this.persist();
      }
    }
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
    const amount = BigInt(String(b.amount ?? "1"));
    const price = BigInt(String(b.price ?? "0"));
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

  take(id: string, b: Record<string, unknown>) {
    const o = this.get(id);
    if (o.state !== "open") throw new MarketError(409, "someone else has taken this offer");
    const lock = script(b.buyer_lock);
    if (lock.hash() === o.seller.lockHash) throw new MarketError(400, "you cannot buy your own offer");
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
    const tx = (await this.client.getTransaction(hash))?.transaction;
    const spends = (at?: { txHash: string; index: number }) => !!at && !!tx?.inputs.some((i) => i.previousOutput.txHash === at.txHash && Number(i.previousOutput.index) === at.index);
    if (o.state === "locked" && spends(o.lock)) {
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
  async route(method: string, path: string, body: () => Promise<Record<string, unknown>>) {
    if (method === "GET" && path === "/api/market") return { offers: await this.list(), shop: this.shopInfo ? await this.shopInfo() : undefined };
    if (method === "POST" && path === "/api/market/offers") return this.create(await body());
    const m = path.match(/^\/api\/market\/offers\/([0-9a-f]{16})\/(take|locked|done|cancel)$/);
    if (method === "POST" && m) {
      const [, id, action] = m;
      if (action === "take") return this.take(id, await body());
      if (action === "locked") return this.locked(id, await body());
      if (action === "done") return this.done(id, await body());
      return this.cancel(id, await body());
    }
    return undefined;
  }
}
