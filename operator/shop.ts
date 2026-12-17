/**
 * The operator's card shop: it buys cards back from players and sells them again. It creates no
 * card: Ledger cards are minted only by the keyless mint lock, for results recorded on chain, so
 * the shop's stock is what it bought back (or what the operator won playing). It trades through
 * the same offers on L1 as everyone (contracts/embers-offer), with its own L1 wallet:
 *
 * - Buy-back: any open offer at or under the shop's buy-back price for that card is bought at
 *   once, on L1, in one transaction that pays the seller.
 * - Resale: the shop keeps up to `keepListed` offers of each card it holds, at its selling price.
 * - Over Fiber (with `fiber`): a buyer may take one of the shop's offers; the shop locks the card for that buyer
 *   and is paid over Fiber, like a player's page (shopfiber.ts).
 *
 * The spread between the two prices is EMB that flows back to the operator: a sink for the coin
 * that bounties issue. The shop also sells cosmetics (game/src/cosmetics.ts): the operator's own
 * goods, issued as tokens of their own, which change how the table looks and nothing else. Anyone can see the shop's offers and prices on the board, and both sides
 * of every trade are the offer lock's: the shop cannot take a card without paying for it.
 */
import { ccc } from "fiber-claim-cell";
import { ALLOWANCE, amountOf, decodeOffer, listingTx, LOCK_SECONDS, lockForBuyerTx, PURCHASE_CARD_OUTPUT, purchaseTx, tokenCellCapacity } from "../game/src/chain/offerTx.js";
import { KNOWN_DEPLOYMENTS } from "fiber-claim-cell";
import { COSMETICS } from "../game/src/cosmetics.js";
import type { Coin } from "./bounty.js";
import type { Market, Offer } from "./market.js";
import type { ShopReceiver } from "./shopfiber.js";
import { transactionFromNode } from "./verify.js";

const EMB = 100_000_000n;

/** Card prices in EMB, by rarity: common L1–L3, rare L4–L5, legendary L6. */
export const SHOP_PRICES = {
  buyBack: [200n, 200n, 200n, 400n, 400n, 1000n].map((p) => p * EMB),
  sell: [300n, 300n, 300n, 600n, 600n, 1500n].map((p) => p * EMB),
};

export type ShopDeps = {
  client: ccc.Client;
  signer: ccc.Signer;
  coin: Coin;
  market: Market;
  offer: { codeHash: string; cellDep: ccc.CellDepLike };
  xudtCellDep: ccc.CellDepLike;
  tokenType: (token: number) => ccc.Script;
  /** The cosmetics' token types, if issued (scripts/fiber/cosmetics.mts). */
  cosmetics?: { id: number; script: ccc.ScriptLike }[];
  keepListed?: number;
  /**
   * Most CKB (shannons) the shop keeps in its own offer cells at once, counting every live offer
   * cell of its on chain (open, taken or locked alike). Default 1,500 CKB (five offers of about 292 CKB).
   */
  maxOfferCapacity?: bigint;
  prices?: typeof SHOP_PRICES;
  /** Sells over Fiber too: a taken offer of the shop's is locked for its buyer and paid through the LSP (shopfiber.ts). */
  fiber?: ShopReceiver;
  /** How a sent transaction is waited for, in ms. Default: every 3 s, up to 120 s; 9 s for one the node rejected or does not know. */
  wait?: { pollMs: number; graceMs: number; maxMs: number };
  log?: (m: string) => void;
};

const WAIT = { pollMs: 3000, graceMs: 9000, maxMs: 120_000 };
/** How long the cells of a sent transaction are left alone, and its listing counted, until seen on chain. */
const IN_FLIGHT_MS = 10 * 60_000;
const outKey = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;

/** A sent transaction still not committed after the wait: the tick ends rather than hold the shop. */
class StillPending extends Error {}

export class Shop {
  /** The last "not listing more" note, so it is logged once rather than every tick. */
  private capNote = "";
  private lock?: ccc.Script;
  private busy = false;
  /** Transactions sent and not yet seen on chain: the cells they spend, and what they list. */
  private inFlight = new Map<string, { spends: string[]; lists?: string; untilMs: number }>();
  /** Offer cells naming the shop as seller: whether the shop made them (anyone can name it). */
  private mine = new Map<string, boolean>();
  readonly prices: typeof SHOP_PRICES;

  constructor(private readonly deps: ShopDeps) {
    this.prices = deps.prices ?? SHOP_PRICES;
  }

  async lockScript() {
    this.lock ??= (await this.deps.signer.getRecommendedAddressObj()).script;
    // The board takes Fiber buyers for the shop's offers only when the shop sells over Fiber.
    this.deps.market.shopLockHash = this.lock.hash();
    this.deps.market.shopTakes = !!this.deps.fiber;
    return this.lock;
  }

  /** What the board shows about the shop. */
  async info() {
    return {
      lockHash: (await this.lockScript()).hash(),
      buyBack: this.prices.buyBack.map(String),
      sell: this.prices.sell.map(String),
      fiber: !!this.deps.fiber,
    };
  }

  /** Sends a transaction and waits for it to commit; `lists` names what it puts on sale. */
  private async send(tx: ccc.Transaction, changeTo?: number, lists?: string) {
    const { signer } = this.deps;
    await tx.completeInputsByCapacity(signer);
    if (changeTo === undefined) await tx.completeFeeBy(signer, 1000);
    else await tx.completeFeeChangeToOutput(signer, changeTo, 1000);
    const hash = await signer.sendTransaction(tx);
    this.inFlight.set(hash, { spends: tx.inputs.map((i) => outKey(i.previousOutput)), lists, untilMs: Date.now() + IN_FLIGHT_MS });
    await this.confirm(hash);
    // Committed: its inputs are spent on chain. A listing stays counted until the indexer shows its offer.
    if (lists === undefined) this.inFlight.delete(hash);
    return hash;
  }

  /**
   * Polls the node until `hash` commits. ccc's waitTransaction takes a rejected transaction (replaced
   * or dropped) for a pending one and waits out its whole timeout, with the shop stopped meanwhile.
   */
  private async confirm(hash: ccc.Hex) {
    const { pollMs, graceMs, maxMs } = this.deps.wait ?? WAIT;
    const start = Date.now();
    for (;;) {
      let status: string | undefined;
      try {
        // The node's own answer: through ccc's cache a transaction this shop sent reads "sent" for
        // good once the node drops it, and would never be given up.
        status = (await transactionFromNode(this.deps.client, hash))?.status ?? "unknown";
      } catch {
        // An RPC error tells nothing about the transaction.
      }
      if (status === "committed") return;
      const waited = Date.now() - start;
      if ((status === "rejected" || status === "unknown") && waited >= graceMs) {
        this.inFlight.delete(hash);
        throw new Error(`transaction ${hash} was ${status}`);
      }
      if (waited >= maxMs) throw new StillPending(`transaction ${hash} is not committed after ${maxMs / 1000} s; leaving it`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  private spentInFlight(op: { txHash: string; index: number | bigint }) {
    const k = outKey(op);
    return [...this.inFlight.values()].some((f) => f.spends.includes(k));
  }

  /** The shop's cells of a type that hold some of it, and that no transaction in flight spends. */
  private async cells(type: ccc.Script) {
    const out: ccc.Cell[] = [];
    for await (const c of this.deps.client.findCellsOnChain({ script: await this.lockScript(), scriptType: "lock", scriptSearchMode: "exact", filter: { script: type } }, "asc", 50)) {
      // A 0-amount cell of the type is dust anyone can send to the shop's address.
      if (amountOf(c.outputData) >= 1n && !this.spentInFlight(c.outPoint)) out.push(c);
    }
    return out;
  }

  /** What an offer cell holds: "t<card>" or "i<cosmetic id>". */
  private kindOf(type: ccc.Script | undefined) {
    const h = type?.hash();
    for (let t = 0; t <= 6; t++) if (h === this.deps.tokenType(t).hash()) return `t${t}`;
    const item = (this.deps.cosmetics ?? []).find((c) => ccc.Script.from(c.script).hash() === h);
    return item ? `i${item.id}` : undefined;
  }

  /**
   * The shop's own offers, read from the chain rather than the board (whose view a node that is behind
   * can get wrong): its live offer cells, and listings sent but not yet indexed. Returns each one's
   * kind and capacity.
   */
  private async ownOffers(me: ccc.Script) {
    const out: { kind?: string; capacity: bigint }[] = [];
    const seen = new Set<string>();
    const script = { codeHash: this.deps.offer.codeHash as ccc.Hex, hashType: "data2" as const, args: me.hash() };
    for await (const c of this.deps.client.findCellsOnChain({ script, scriptType: "lock", scriptSearchMode: "prefix" }, "asc", 50)) {
      if (out.length >= 200) break;
      seen.add(c.outPoint.txHash);
      if (!(await this.madeByMe(c, me))) continue;
      out.push({ kind: this.kindOf(c.cellOutput.type), capacity: c.cellOutput.capacity });
    }
    const perOffer = tokenCellCapacity(me) + ALLOWANCE;
    for (const [hash, f] of this.inFlight) {
      if (f.untilMs < Date.now() || (f.lists !== undefined && seen.has(hash))) this.inFlight.delete(hash);
      else if (f.lists !== undefined) out.push({ kind: f.lists, capacity: perOffer });
    }
    return out;
  }

  /** Whether the shop made an offer cell: anyone can make one naming the shop as seller. */
  private async madeByMe(c: ccc.Cell, me: ccc.Script) {
    const k = outKey(c.outPoint);
    if (!this.mine.has(k)) {
      const got = await this.deps.client.getTransaction(c.outPoint.txHash);
      if (!got?.transaction) return false; // not readable yet: asked again next time
      let mine = false;
      for (const input of got.transaction.inputs.slice(0, 64)) {
        mine = (await this.deps.client.getCell(input.previousOutput))?.cellOutput.lock.hash() === me.hash();
        if (mine) break;
      }
      if (this.mine.size > 1000) this.mine.clear();
      this.mine.set(k, mine);
    }
    return this.mine.get(k)!;
  }

  /**
   * Its offers taken by a Fiber buyer: asks the LSP for an invoice on the sale's own hash, then moves the card from
   * the offer cell into a lock for that buyer (with the shop's own input, which releases the offer cell), and reports
   * the lock and the invoice to the board, which checks both. A buyer whose lock the shop could not pay out to is
   * left alone: the take lapses.
   */
  private async sellTaken(me: ccc.Script, offers: Offer[]) {
    const fiber = this.deps.fiber!;
    for (const o of offers) {
      if (o.seller.lockHash !== me.hash() || o.state !== "taken" || !o.buyer || !o.l1) continue;
      const at = `${o.l1.txHash.toLowerCase()}:${o.l1.index}`;
      if (fiber.busyWith(at) || this.spentInFlight(o.l1)) continue;
      try {
        const buyer = ccc.Script.from(o.buyer.lock as ccc.ScriptLike);
        if (buyer.hash() !== o.buyer.lockHash || buyer.hash() === me.hash()) throw new Error("the buyer's lock does not match");
        // The claim lock keeps 20 bytes of a lock hash, and the buyer's card cell comes out of the offer's allowance.
        if (ccc.bytesFrom(buyer.args).length > 64 || tokenCellCapacity(buyer) > ALLOWANCE) throw new Error("the buyer's lock needs more CKB than the offer allows");
        const offer = await this.deps.client.getCellLive({ txHash: o.l1.txHash as ccc.Hex, index: o.l1.index }, true);
        if (!offer || offer.cellOutput.lock.codeHash !== this.deps.offer.codeHash || !(await this.madeByMe(offer, me))) throw new Error("the offer cell is not the shop's (or is gone)");
        const terms = decodeOffer(offer.cellOutput.lock.args);
        const kind = this.kindOf(offer.cellOutput.type);
        if (terms.sellerLockHash !== me.hash() || terms.price !== BigInt(o.price) || kind !== (o.item !== undefined ? `i${o.item}` : `t${o.token}`) || amountOf(offer.outputData) < BigInt(o.amount)) {
          throw new Error("the board's offer is not the shop's offer cell");
        }
        const what = o.item !== undefined ? `cosmetic ${o.item}` : `L${o.token + 1}`;
        const sale = await fiber.invoiceFor({ offerId: o.id, offer: at, token: o.token, item: o.item, amount: BigInt(o.amount), price: BigInt(o.price), buyerLock: buyer, description: `Embers shop: ${what} ${o.id}` });
        const expirySeconds = BigInt(Math.floor(Date.now() / 1000)) + LOCK_SECONDS;
        const tx = lockForBuyerTx({
          offer,
          seller: me,
          buyerLock: buyer,
          type: offer.cellOutput.type!,
          amount: BigInt(o.amount),
          paymentHash: sale.paymentHash,
          expirySeconds,
          claim: KNOWN_DEPLOYMENTS.testnet!,
          cellDeps: [this.deps.xudtCellDep, this.deps.offer.cellDep],
        });
        const { signer } = this.deps;
        await tx.completeInputsAddOne(signer);
        await tx.completeInputsByCapacity(signer);
        await tx.completeFeeChangeToOutput(signer, tx.outputs.length - 1, 1000);
        const signed = await signer.signTransaction(tx);
        const hash = signed.hash() as ccc.Hex;
        // Recorded before it is sent: the card's lock can always be found (and refunded) again.
        fiber.locking(sale.paymentHash, hash, expirySeconds);
        try {
          await this.deps.client.sendTransaction(signed);
        } catch (err) {
          fiber.lockFailed(sale.paymentHash, (err as Error).message);
          throw err;
        }
        this.inFlight.set(hash, { spends: signed.inputs.map((i) => outKey(i.previousOutput)), untilMs: Date.now() + IN_FLIGHT_MS });
        await this.confirm(hash);
        this.inFlight.delete(hash);
        fiber.locked(sale.paymentHash);
        // The board checks the lock on chain and the invoice against it; its node may lag a few seconds.
        for (let attempt = 0; ; attempt++) {
          try {
            await this.deps.market.locked(o.id, { lock: { tx_hash: hash, index: 0 }, invoice: sale.invoice });
            break;
          } catch (err) {
            if (attempt >= 5 || !/not committed/.test((err as Error).message)) throw err;
            await new Promise((r) => setTimeout(r, 4000));
          }
        }
        this.deps.log?.(`shop: locked ${what} for a Fiber buyer, ${BigInt(o.price) / EMB} ${this.deps.coin.name}: ${hash}`);
      } catch (err) {
        if (err instanceof StillPending) throw err;
        this.deps.log?.(`shop: Fiber sale of ${o.id} failed: ${(err as Error).message}`);
      }
    }
  }

  /** The Fiber side of the shop's sales (payments, claims, refunds): every few seconds, beside the tick. */
  async fiberTick() {
    await this.deps.fiber?.poll();
  }

  /** Buys open offers at or under the buy-back price; keeps its stock listed. Call it every few seconds. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const me = await this.lockScript();
      const offers = await this.deps.market.list();
      // Buy-back.
      for (const o of offers) {
        if (o.state !== "open" || !o.l1 || o.seller.lockHash === me.hash() || o.token < 0 || o.token > 5 || BigInt(o.price) > this.prices.buyBack[o.token]) continue;
        if (this.spentInFlight(o.l1)) continue; // the shop's purchase of it is on its way
        try {
          const offer = await this.deps.client.getCellLive({ txHash: o.l1.txHash as ccc.Hex, index: o.l1.index }, true);
          if (!offer || offer.cellOutput.lock.codeHash !== this.deps.offer.codeHash || !offer.cellOutput.type?.eq(this.deps.tokenType(o.token))) continue;
          // The offer must fund the sale's cells itself: the standard allowance for the shop's card
          // cell, and the rest for the seller's coin cell. Otherwise the shop pays them in CKB.
          const terms = decodeOffer(offer.cellOutput.lock.args);
          const sellerLock = ccc.Script.from(o.seller.lock as ccc.ScriptLike);
          if (terms.allowance !== ALLOWANCE || offer.cellOutput.capacity - terms.allowance < tokenCellCapacity(sellerLock) || tokenCellCapacity(me) > terms.allowance) {
            this.deps.log?.(`shop: skipped ${o.id}: its offer cell does not fund the sale (allowance ${terms.allowance}, capacity ${offer.cellOutput.capacity})`);
            continue;
          }
          const coinType = ccc.Script.from(this.deps.coin.script);
          const coins: ccc.Cell[] = [];
          let have = 0n;
          for (const c of await this.cells(coinType)) {
            coins.push(c);
            have += amountOf(c.outputData);
            if (have >= BigInt(o.price)) break;
          }
          if (have < BigInt(o.price)) {
            this.deps.log?.(`shop: not enough ${this.deps.coin.name} on L1 to buy back L${o.token + 1}`);
            continue;
          }
          const tx = purchaseTx({ offer, buyer: me, sellerLock, coin: coinType, coins, cellDeps: [this.deps.offer.cellDep, this.deps.xudtCellDep, ...this.deps.coin.cellDeps] });
          const hash = await this.send(tx, PURCHASE_CARD_OUTPUT);
          await this.deps.market.done(o.id, { claim_tx: hash });
          this.deps.log?.(`shop: bought back L${o.token + 1} for ${BigInt(o.price) / EMB} ${this.deps.coin.name}: ${hash}`);
        } catch (err) {
          if (err instanceof StillPending) throw err;
          this.deps.log?.(`shop: buy-back of ${o.id} failed: ${(err as Error).message}`);
        }
      }
      if (this.deps.fiber) await this.sellTaken(me, offers);
      // Resale. Counted on chain: an offer that is taken or locked still holds the shop's CKB, and
      // the board may show an offer closed that is still live (a node that is behind).
      const keep = this.deps.keepListed ?? 1;
      const own = await this.ownOffers(me);
      const listed = (kind: string) => own.filter((x) => x.kind === kind).length;
      const perOffer = tokenCellCapacity(me) + ALLOWANCE;
      const maxCapacity = this.deps.maxOfferCapacity ?? 1500n * 100_000_000n;
      let inOffers = own.reduce((n, x) => n + x.capacity, 0n);
      const room = () => {
        if (inOffers + perOffer <= maxCapacity) return true;
        const note = `shop: ${inOffers / 100_000_000n} CKB already in offer cells; not listing more`;
        if (note !== this.capNote) this.deps.log?.(note);
        this.capNote = note;
        return false;
      };
      for (let token = 0; token <= 5; token++) {
        if (listed(`t${token}`) >= keep) continue;
        if (!room()) break;
        // cells() holds only cells with some of the card: one of them is enough for one card, the rest goes back as change.
        const stock = await this.cells(this.deps.tokenType(token));
        if (stock.length === 0) continue;
        try {
          const tx = listingTx({ offerCodeHash: this.deps.offer.codeHash, seller: me, cards: [stock[0]], amount: 1n, price: this.prices.sell[token], coin: this.deps.coin.script, cellDeps: [this.deps.xudtCellDep] });
          const hash = await this.send(tx, undefined, `t${token}`);
          inOffers += perOffer;
          // The board follows the chain; this only lists the new offer cell without waiting for its scan.
          await this.deps.market.create({ offer: { tx_hash: hash, index: 0 } });
          this.deps.log?.(`shop: listed L${token + 1} at ${this.prices.sell[token] / EMB} ${this.deps.coin.name}: ${hash}`);
        } catch (err) {
          if (err instanceof StillPending) throw err;
          this.deps.log?.(`shop: listing L${token + 1} failed: ${(err as Error).message}`);
        }
      }
      // Cosmetics: one of each on sale while the shop holds any. The card sets first: they are what the game page
      // (client/, the 4.6 page) sells; the earlier page's effects follow as room allows.
      const kindOf = (id: number) => COSMETICS.find((c) => c.id === id)?.kind;
      const order = [...(this.deps.cosmetics ?? [])].sort((a, b) => Number(kindOf(b.id) === "cards") - Number(kindOf(a.id) === "cards") || a.id - b.id);
      for (const item of order) {
        if (listed(`i${item.id}`) > 0) continue;
        if (!room()) break;
        const stock = await this.cells(ccc.Script.from(item.script));
        if (stock.length === 0) continue;
        const price = BigInt(COSMETICS.find((c) => c.id === item.id)!.price) * EMB;
        try {
          const tx = listingTx({ offerCodeHash: this.deps.offer.codeHash, seller: me, cards: [stock[0]], amount: 1n, price, coin: this.deps.coin.script, cellDeps: [this.deps.xudtCellDep] });
          const hash = await this.send(tx, undefined, `i${item.id}`);
          inOffers += perOffer;
          // The board follows the chain; this only lists the new offer cell without waiting for its scan.
          await this.deps.market.create({ offer: { tx_hash: hash, index: 0 } });
          this.deps.log?.(`shop: listed cosmetic ${item.id} at ${price / EMB} ${this.deps.coin.name}: ${hash}`);
        } catch (err) {
          if (err instanceof StillPending) throw err;
          this.deps.log?.(`shop: listing cosmetic ${item.id} failed: ${(err as Error).message}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
