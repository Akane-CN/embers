/**
 * The operator's card shop: it buys cards back from players and sells them again. It creates no
 * card: Ledger cards are minted only by the keyless mint lock, for results recorded on chain, so
 * the shop's stock is what it bought back (or what the operator won playing). It trades through
 * the same offers on L1 as everyone (contracts/embers-offer), with its own L1 wallet:
 *
 * - Buy-back: any open offer at or under the shop's buy-back price for that card is bought at
 *   once, on L1, in one transaction that pays the seller.
 * - Resale: the shop keeps up to `keepListed` offers of each card it holds, at its selling price.
 *
 * The spread between the two prices is EMB that flows back to the operator: a sink for the coin
 * that bounties issue. The shop also sells cosmetics (game/src/cosmetics.ts): the operator's own
 * goods, issued as tokens of their own, which change how the table looks and nothing else. Anyone can see the shop's offers and prices on the board, and both sides
 * of every trade are the offer lock's: the shop cannot take a card without paying for it.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ccc } from "fiber-claim-cell";
import { ALLOWANCE, amountOf, decodeOffer, listingTx, PURCHASE_CARD_OUTPUT, purchaseTx, tokenCellCapacity } from "../game/src/chain/offerTx.js";
import { COSMETICS } from "../game/src/cosmetics.js";
import type { Coin } from "./bounty.js";
import type { Market } from "./market.js";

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
  /** Where the shop keeps its market token (it proves the shop's offers are its own). */
  authPath: string;
  keepListed?: number;
  /**
   * Most CKB (shannons) the shop keeps in its own offer cells at once, counting every offer of its
   * that is open, taken or locked. Default 1,500 CKB (five offers of about 292 CKB).
   */
  maxOfferCapacity?: bigint;
  prices?: typeof SHOP_PRICES;
  log?: (m: string) => void;
};

export class Shop {
  /** The last "not listing more" note, so it is logged once rather than every tick. */
  private capNote = "";
  private lock?: ccc.Script;
  private token: string;
  private busy = false;
  readonly prices: typeof SHOP_PRICES;

  constructor(private readonly deps: ShopDeps) {
    this.prices = deps.prices ?? SHOP_PRICES;
    if (!existsSync(deps.authPath)) writeFileSync(deps.authPath, randomBytes(32).toString("hex"), { mode: 0o600 });
    this.token = readFileSync(deps.authPath, "utf8").trim();
  }

  async lockScript() {
    this.lock ??= (await this.deps.signer.getRecommendedAddressObj()).script;
    // The board refuses Fiber takes of the shop's offers: the shop sells on L1 only.
    this.deps.market.shopLockHash = this.lock.hash();
    return this.lock;
  }

  /** What the board shows about the shop. */
  async info() {
    return {
      lockHash: (await this.lockScript()).hash(),
      buyBack: this.prices.buyBack.map(String),
      sell: this.prices.sell.map(String),
    };
  }

  private async send(tx: ccc.Transaction, changeTo?: number) {
    const { signer, client } = this.deps;
    await tx.completeInputsByCapacity(signer);
    if (changeTo === undefined) await tx.completeFeeBy(signer, 1000);
    else await tx.completeFeeChangeToOutput(signer, changeTo, 1000);
    const hash = await signer.sendTransaction(tx);
    await client.waitTransaction(hash, 0, 600_000, 3000);
    return hash;
  }

  private async cells(type: ccc.Script) {
    const out: ccc.Cell[] = [];
    for await (const c of this.deps.client.findCellsOnChain({ script: await this.lockScript(), scriptType: "lock", scriptSearchMode: "exact", filter: { script: type } }, "asc", 50)) out.push(c);
    return out;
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
          this.deps.log?.(`shop: buy-back of ${o.id} failed: ${(err as Error).message}`);
        }
      }
      // Resale. An offer that is taken or locked is still listed (and still holds the shop's CKB):
      // counting only open ones would let anyone make the shop list its whole stock by taking each.
      const keep = this.deps.keepListed ?? 1;
      const listedNow = (o: (typeof offers)[number]) => o.seller.lockHash === me.hash() && (o.state === "open" || o.state === "taken" || o.state === "locked");
      const perOffer = tokenCellCapacity(me) + ALLOWANCE;
      const maxCapacity = this.deps.maxOfferCapacity ?? 1500n * 100_000_000n;
      let inOffers = BigInt(offers.filter(listedNow).length) * perOffer;
      const room = () => {
        if (inOffers + perOffer <= maxCapacity) return true;
        const note = `shop: ${inOffers / 100_000_000n} CKB already in offer cells; not listing more`;
        if (note !== this.capNote) this.deps.log?.(note);
        this.capNote = note;
        return false;
      };
      for (let token = 0; token <= 5; token++) {
        const listed = offers.filter((o) => listedNow(o) && o.token === token && o.item === undefined).length;
        if (listed >= keep) continue;
        if (!room()) break;
        const stock = await this.cells(this.deps.tokenType(token));
        if (stock.reduce((n, c) => n + amountOf(c.outputData), 0n) < 1n) continue;
        try {
          const tx = listingTx({ offerCodeHash: this.deps.offer.codeHash, seller: me, cards: [stock[0]], amount: 1n, price: this.prices.sell[token], coin: this.deps.coin.script, cellDeps: [this.deps.xudtCellDep] });
          const hash = await this.send(tx);
          inOffers += perOffer;
          await this.deps.market.create({
            token,
            amount: "1",
            price: this.prices.sell[token].toString(),
            seller_lock: { codeHash: me.codeHash, hashType: me.hashType, args: me.args },
            market_auth_hash: "0x" + createHash("sha256").update(this.token).digest("hex"),
            offer: { tx_hash: hash, index: 0 },
          });
          this.deps.log?.(`shop: listed L${token + 1} at ${this.prices.sell[token] / EMB} ${this.deps.coin.name}: ${hash}`);
        } catch (err) {
          this.deps.log?.(`shop: listing L${token + 1} failed: ${(err as Error).message}`);
        }
      }
      // Cosmetics: one of each on sale while the shop holds any.
      for (const item of this.deps.cosmetics ?? []) {
        if (offers.some((o) => listedNow(o) && o.item === item.id)) continue;
        if (!room()) break;
        const stock = await this.cells(ccc.Script.from(item.script));
        if (stock.reduce((n, c) => n + amountOf(c.outputData), 0n) < 1n) continue;
        const price = BigInt(COSMETICS.find((c) => c.id === item.id)!.price) * EMB;
        try {
          const tx = listingTx({ offerCodeHash: this.deps.offer.codeHash, seller: me, cards: [stock[0]], amount: 1n, price, coin: this.deps.coin.script, cellDeps: [this.deps.xudtCellDep] });
          const hash = await this.send(tx);
          inOffers += perOffer;
          await this.deps.market.create({
            item: item.id,
            amount: "1",
            price: price.toString(),
            seller_lock: { codeHash: me.codeHash, hashType: me.hashType, args: me.args },
            market_auth_hash: "0x" + createHash("sha256").update(this.token).digest("hex"),
            offer: { tx_hash: hash, index: 0 },
          });
          this.deps.log?.(`shop: listed cosmetic ${item.id} at ${price / EMB} ${this.deps.coin.name}: ${hash}`);
        } catch (err) {
          this.deps.log?.(`shop: listing cosmetic ${item.id} failed: ${(err as Error).message}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
