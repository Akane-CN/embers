/**
 * The operator's card market: a notice board, not an escrow. It never holds a card
 * or a payment. The trade itself is atomic on its own (see game/src/chain/swap.ts):
 * the buyer checks the locked card on chain before paying, and the card can only
 * reach the buyer with the preimage that paying reveals.
 *
 *   GET  /api/market                         open and recent offers
 *   POST /api/market/offers                  { token, amount, price, seller_lock, market_auth_hash }
 *   POST /api/market/offers/:id/take         { buyer_lock }                         anyone, first come
 *   POST /api/market/offers/:id/locked       { market_token, lock: {tx_hash,index}, invoice, payment_hash, expiry }
 *   POST /api/market/offers/:id/done         { claim_tx }                           anyone; checked on chain
 *   POST /api/market/offers/:id/cancel       { market_token }                       while nobody has taken it
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ccc } from "fiber-claim-cell";

export type Offer = {
  id: string;
  token: number;
  amount: string;
  /** In shannons, paid over Fiber. */
  price: string;
  seller: { lock: ccc.ScriptLike; lockHash: string };
  marketAuthHash: string;
  state: "open" | "taken" | "locked" | "done" | "cancelled";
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

export class Market {
  private offers: Record<string, Offer>;

  constructor(
    private readonly path: string,
    private readonly client: ccc.Client,
    /** Prices are in this coin when set (8 decimals), otherwise in CKB. */
    private readonly unit: string = "CKB",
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

  list() {
    const cutoff = Date.now() - 24 * 3600_000;
    return Object.keys(this.offers)
      .map((id) => this.get(id))
      .filter((o) => o.state === "open" || o.state === "taken" || o.state === "locked" || o.createdAtMs > cutoff)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map(({ marketAuthHash: _, ...o }) => ({ ...o, unit: o.unit ?? "CKB" }));
  }

  create(b: Record<string, unknown>) {
    const token = Number(b.token);
    const amount = BigInt(String(b.amount ?? "1"));
    const price = BigInt(String(b.price ?? "0"));
    if (!Number.isInteger(token) || token < 0 || token > 6) throw new MarketError(400, "token must be 0–6");
    if (amount < 1n || amount > 1000n) throw new MarketError(400, "amount must be 1–1000");
    // The LSP pays the seller on L1 (path B) only above a cell's minimum: about
    // 62 CKB of plain CKB, or about 143 of the coin for fronting a coin cell.
    const min = this.unit === "CKB" ? 70n : 200n;
    if (price < min * 100_000_000n || price > 1_000_000n * 100_000_000n) throw new MarketError(400, `price must be ${min}–1,000,000 ${this.unit}`);
    if (!HEX32.test(String(b.market_auth_hash))) throw new MarketError(400, "market_auth_hash must be 32 bytes of hex");
    const lock = script(b.seller_lock);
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
    if (o.state !== "locked") throw new MarketError(409, `the offer is ${o.state}`);
    const hash = String(b.claim_tx ?? "");
    if (!HEX32.test(hash)) throw new MarketError(400, "claim_tx must be a transaction hash");
    const tx = await this.client.getTransaction(hash);
    const spends = tx?.transaction?.inputs.some((i) => i.previousOutput.txHash === o.lock!.txHash && Number(i.previousOutput.index) === o.lock!.index);
    if (!spends) throw new MarketError(422, "that transaction does not spend the locked card");
    o.state = "done";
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
    if (method === "GET" && path === "/api/market") return { offers: this.list() };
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
