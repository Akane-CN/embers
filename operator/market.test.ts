// npx tsx --test operator/market.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { Market, MarketError } from "./market.js";

const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const COIN = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });
const SELLER = ccc.Script.from({ codeHash: "0x" + "9b".repeat(32), hashType: "type", args: "0x" + "11".repeat(20) });
const EMB = 100_000_000n;
const le = (n: bigint, w: number) => ccc.hexFrom(ccc.numLeToBytes(n, w));
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;

function offerCell(price: bigint, token = 0, seller = SELLER) {
  const args = ccc.bytesConcat(seller.hash(), COIN.hash(), ccc.numLeToBytes(price, 16), ccc.numLeToBytes(150n * EMB, 8));
  return {
    cellOutput: ccc.CellOutput.from({ capacity: 292n * EMB, lock: { codeHash: OFFER_CODE, hashType: "data2", args: ccc.hexFrom(args) }, type: CARD(token) }),
    outputData: le(1n, 16),
  };
}

/** A chain with one offer cell at hash(1):0, which a test may spend. */
function world(cell = offerCell(250n * EMB)) {
  let live = true;
  const txs = new Map<string, unknown>();
  const client = {
    getCellLive: async (op: { txHash: string; index: number }) => (live && op.txHash === hash(1) && op.index === 0 ? cell : undefined),
    getTransaction: async (h: string) => txs.get(h),
  } as unknown as ccc.Client;
  const market = new Market(join(mkdtempSync(join(tmpdir(), "mk-")), "m.json"), client, "EMB", {
    offerCodeHash: OFFER_CODE,
    coinTypeHash: COIN.hash(),
    tokenTypeHash: (t) => CARD(t).hash(),
  });
  const spend = (h: ccc.Hex, paid: bigint | undefined) => {
    live = false;
    const outputs = [ccc.CellOutput.from({ capacity: 142n * EMB, lock: SELLER, type: paid === undefined ? undefined : COIN })];
    txs.set(h, { status: "committed", transaction: { inputs: [{ previousOutput: { txHash: hash(1), index: 0n } }], outputs, outputsData: [paid === undefined ? "0x" : le(paid, 16)] } });
  };
  return { market, spend };
}

const listing = (over: Record<string, unknown> = {}) => ({
  token: 0,
  amount: "1",
  price: (250n * EMB).toString(),
  seller_lock: { codeHash: SELLER.codeHash, hashType: SELLER.hashType, args: SELLER.args },
  market_auth_hash: "0x" + "ab".repeat(32),
  offer: { tx_hash: hash(1), index: 0 },
  ...over,
});
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof MarketError ? e.status : 500));

test("a listing must be the offer cell on chain, with exactly its terms", async () => {
  const { market } = world();
  assert.equal(await status(market.create(listing({ price: (300n * EMB).toString() }))), 422, "another price than the cell's");
  assert.equal(await status(market.create(listing({ token: 1 }))), 422, "another card");
  assert.equal(await status(market.create(listing({ offer: { tx_hash: hash(2), index: 0 } }))), 422, "no such cell");
  const other = ccc.Script.from({ ...SELLER, args: "0x" + "22".repeat(20) });
  assert.equal(await status(market.create(listing({ seller_lock: { codeHash: other.codeHash, hashType: other.hashType, args: other.args } }))), 422, "a cell paying someone else");
  assert.equal(await status(market.create(listing())), 200);
});

test("an L1 purchase is recorded only if it paid the seller the price", async () => {
  const short = world();
  const { id } = await short.market.create(listing());
  short.spend(hash(9), 249n * EMB);
  assert.equal(await status(short.market.done(id, { claim_tx: hash(9) })), 422);

  const paid = world();
  const o = await paid.market.create(listing());
  paid.spend(hash(9), 250n * EMB);
  const out = await paid.market.done(o.id, { claim_tx: hash(9) });
  assert.equal(out.state, "done");
  assert.equal((await paid.market.list()).find((x) => x.id === o.id)!.paidVia, "L1");
});

test("an offer whose cell was spent without a report leaves the board", async () => {
  const { market, spend } = world();
  const { id } = await market.create(listing());
  spend(hash(9), undefined);
  const after = (await market.list()).find((x) => x.id === id)!;
  assert.equal(after.state, "closed");
});
