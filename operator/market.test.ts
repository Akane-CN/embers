// npx tsx --test operator/market.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { Market, MarketError, offerId, type OfferRules } from "./market.js";

const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const COIN = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const OTHER_COIN = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c2".repeat(32) });
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });
const ITEM = (i: number) => ccc.Script.from({ codeHash: "0x" + "ce".repeat(32), hashType: "type", args: "0x" + i.toString(16).padStart(2, "0").repeat(32) });
const SELLER = ccc.Script.from({ codeHash: "0x" + "9b".repeat(32), hashType: "type", args: "0x" + "11".repeat(20) });
const OTHER = ccc.Script.from({ codeHash: "0x" + "9b".repeat(32), hashType: "type", args: "0x" + "22".repeat(20) });
const EMB = 100_000_000n;
const CKB = 100_000_000n;
const le = (n: bigint, w: number) => ccc.hexFrom(ccc.numLeToBytes(n, w));
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof MarketError ? e.status : 500));

type CellSpec = {
  at?: ccc.Hex;
  price?: bigint;
  token?: number;
  type?: ccc.Script | null;
  seller?: ccc.Script;
  /** Whose cell the creating transaction spent (the seller's, unless a test says otherwise). */
  creator?: ccc.Script;
  coin?: ccc.Script;
  allowance?: bigint;
  capacity?: bigint;
  amount?: bigint;
  data?: ccc.Hex;
  lockCode?: ccc.Hex;
};

/** A tiny chain: live cells, every cell ever made (for getCell), and transactions. */
function chain() {
  const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string }>();
  let n = 0;
  const client = {
    getCellLive: async (op: { txHash: string; index: number | bigint }) => live.get(key(op)),
    getCell: async (op: { txHash: string; index: number | bigint }) => all.get(key(op)),
    getTransaction: async (h: string) => txs.get(h),
    async *findCellsOnChain(q: { script: ccc.ScriptLike; scriptType: string; scriptSearchMode?: string }) {
      const s = ccc.Script.from(q.script);
      for (const c of [...live.values()]) {
        const l = q.scriptType === "lock" ? c.cellOutput.lock : c.cellOutput.type;
        if (!l) continue;
        if (q.scriptSearchMode === "prefix" ? l.codeHash === s.codeHash && l.hashType === s.hashType && l.args.startsWith(s.args) : l.eq(s)) yield c;
      }
    },
  } as unknown as ccc.Client;
  /** Puts an offer cell on chain, made by a transaction that spent one of its creator's cells. */
  const offer = (o: CellSpec = {}) => {
    const seller = o.seller ?? SELLER;
    const args = ccc.bytesConcat(seller.hash(), (o.coin ?? COIN).hash(), ccc.numLeToBytes(o.price ?? 250n * EMB, 16), ccc.numLeToBytes(o.allowance ?? 150n * CKB, 8));
    const cell = ccc.Cell.from({
      outPoint: { txHash: o.at ?? hash(1), index: 0 },
      cellOutput: {
        capacity: o.capacity ?? 292n * CKB,
        lock: { codeHash: o.lockCode ?? OFFER_CODE, hashType: "data2", args: ccc.hexFrom(args) },
        type: o.type === null ? undefined : (o.type ?? CARD(o.token ?? 0)),
      },
      outputData: o.data ?? le(o.amount ?? 1n, 16),
    });
    const funds = ccc.Cell.from({ outPoint: { txHash: hash(0xf00000 + n++), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: o.creator ?? seller }, outputData: "0x" });
    all.set(key(funds.outPoint), funds);
    txs.set(cell.outPoint.txHash, { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: funds.outPoint }], outputs: [cell.cellOutput], outputsData: [cell.outputData] }), status: "committed" });
    live.set(key(cell.outPoint), cell);
    all.set(key(cell.outPoint), cell);
    return cell;
  };
  /** Spends the offer cell at `at` in a committed transaction `h`, paying the seller `paid` of the coin (or nothing). */
  const spend = (h: ccc.Hex, paid: bigint | undefined, at = hash(1)) => {
    live.delete(key({ txHash: at, index: 0 }));
    const outputs = [ccc.CellOutput.from({ capacity: 142n * CKB, lock: SELLER, type: paid === undefined ? undefined : COIN })];
    txs.set(h, { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: at, index: 0 } }], outputs, outputsData: [paid === undefined ? "0x" : le(paid, 16)] }), status: "committed" });
  };
  return { client, live, txs, offer, spend };
}

const RULES: OfferRules = { offerCodeHash: OFFER_CODE, coinTypeHash: COIN.hash(), tokenTypeHash: (t) => CARD(t).hash() };
const board = (client: ccc.Client, rules: Partial<OfferRules> = {}) => new Market(join(mkdtempSync(join(tmpdir(), "mk-")), "m.json"), client, "EMB", { ...RULES, ...rules });
const post = (at: ccc.Hex = hash(1), over: Record<string, unknown> = {}) => ({ offer: { tx_hash: at, index: 0 }, ...over });

test("a listing is the offer cell on chain: the body's terms are ignored, the seller is the one the cell names", async () => {
  const c = chain();
  c.offer({ price: 300n * EMB, token: 2, amount: 3n });
  const m = board(c.client);
  const { id } = await m.create(post(hash(1), { token: 5, amount: "1000", price: "1", seller_lock: { codeHash: OTHER.codeHash, hashType: OTHER.hashType, args: OTHER.args }, market_auth_hash: "0x" + "ab".repeat(32) }));
  assert.equal(id, offerId({ txHash: hash(1), index: 0 }), "the id is the cell's");
  const [o] = await m.list();
  assert.equal(o.id, id);
  assert.equal(o.token, 2);
  assert.equal(o.amount, "3");
  assert.equal(o.price, (300n * EMB).toString());
  assert.equal(o.seller.lockHash, SELLER.hash());
  assert.ok(ccc.Script.from(o.seller.lock).eq(SELLER), "the seller's lock script is read from the transaction that made the cell");
  assert.deepEqual(o.l1, { txHash: hash(1), index: 0 });
  assert.equal(o.state, "open");
  assert.ok(!("marketAuthHash" in o));
});

test("the scan lists offer cells nobody posted, and cosmetics as items", async () => {
  const c = chain();
  c.offer({});
  c.offer({ at: hash(2), type: ITEM(1), seller: OTHER });
  const m = board(c.client, { items: 2, itemTypeHash: (i) => ITEM(i).hash() });
  const got = await m.list();
  assert.equal(got.length, 2);
  const card = got.find((o) => o.l1?.txHash === hash(1))!;
  const item = got.find((o) => o.l1?.txHash === hash(2))!;
  assert.equal(card.token, 0);
  assert.equal(item.token, -1);
  assert.equal(item.item, 1);
  assert.equal(item.seller.lockHash, OTHER.hash());
  // A cell put on chain later is found by a forced scan (list() scans at most every 10 s).
  c.offer({ at: hash(3), token: 4 });
  assert.equal((await m.list()).length, 2, "not yet: the last scan was under 10 s ago");
  await m.scan(true);
  assert.equal((await m.list()).length, 3);
});

test("the same cell posted twice, or posted and scanned, is one listing", async () => {
  const c = chain();
  c.offer({});
  const m = board(c.client);
  const a = await m.create(post());
  const b = await m.create(post(hash(1), { seller_lock: { codeHash: OTHER.codeHash, hashType: OTHER.hashType, args: OTHER.args } }));
  assert.deepEqual(a, b);
  await m.scan(true);
  const all = await m.list();
  assert.equal(all.length, 1);
  assert.equal(all[0].seller.lockHash, SELLER.hash(), "posting it again does not make the poster its seller");
});

test("a cell with non-standard terms is not listed, by the scan or by a post (422)", async () => {
  const bad: [string, CellSpec][] = [
    ["another coin", { coin: OTHER_COIN }],
    ["allowance 0", { allowance: 0n, capacity: 210n * CKB }],
    ["allowance 1000 CKB", { allowance: 1000n * CKB, capacity: 1142n * CKB }],
    ["capacity too small for the seller's coin cell", { capacity: 291n * CKB }],
    ["price under 200", { price: 200n * EMB - 1n }],
    ["price over 1,000,000", { price: 1_000_000n * EMB + 1n }],
    ["price 0", { price: 0n }],
    ["an unknown card type", { token: 7 }],
    ["a fake token type", { type: ccc.Script.from({ codeHash: "0x" + "ee".repeat(32), hashType: "type", args: "0x" }) }],
    ["no type at all", { type: null }],
    ["a cosmetic id out of range", { type: ITEM(2) }],
    ["amount 0", { amount: 0n }],
    ["amount 1001", { amount: 1001n }],
    ["32 bytes of data", { data: ccc.hexFrom(ccc.bytesConcat(ccc.numLeToBytes(1n, 16), new Uint8Array(16))) }],
    ["8 bytes of data", { data: le(1n, 8) }],
    ["the seller's lock is not among the creating transaction's inputs", { creator: OTHER }],
  ];
  for (const [why, spec] of bad) {
    const c = chain();
    c.offer(spec);
    const m = board(c.client, { items: 2, itemTypeHash: (i) => ITEM(i).hash() });
    assert.equal((await m.list()).length, 0, `scan: ${why}`);
    assert.equal(await status(m.create(post())), 422, `post: ${why}`);
    assert.equal((await m.list()).length, 0, why);
  }
  // A cell under another lock that merely looks like an offer is not even seen by the scan; posted, it is refused.
  const c = chain();
  c.offer({ lockCode: ("0x" + "ff".repeat(32)) as ccc.Hex });
  const m = board(c.client);
  assert.equal((await m.list()).length, 0);
  assert.equal(await status(m.create(post())), 422, "not the offer lock");
  assert.equal(await status(m.create(post(hash(2)))), 422, "no such cell");
  // The edges of the standard terms are listed.
  for (const spec of [{ price: 200n * EMB }, { price: 1_000_000n * EMB }, { amount: 1000n }, { token: 6 }]) {
    const c2 = chain();
    c2.offer(spec);
    assert.equal(await status(board(c2.client).create(post())), 200, JSON.stringify(spec, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  }
});

test("refuses: listing an offer cell with no type script as a cosmetic whose type the board does not know", async () => {
  // A gap in the cosmetics' ids: itemTypeHash(0) is undefined, as is an untyped cell's type hash.
  const c = chain();
  c.offer({ type: null });
  const m = board(c.client, { items: 2, itemTypeHash: (i) => (i === 1 ? ITEM(1).hash() : undefined) });
  assert.equal((await m.list()).length, 0);
  assert.equal(await status(m.create(post())), 422);
});

test("a post must name an out point", async () => {
  const c = chain();
  c.offer({});
  const m = board(c.client);
  for (const offer of [undefined, { tx_hash: hash(1) }, { tx_hash: hash(1), index: -1 }, { tx_hash: hash(1), index: 1.5 }, { tx_hash: "0x12", index: 0 }, { tx_hash: hash(1).toUpperCase(), index: 0 }]) {
    assert.equal(await status(m.create({ offer })), 400, JSON.stringify(offer));
  }
});

test("an L1 purchase is recorded only if it paid the seller the price", async () => {
  const short = chain();
  short.offer({});
  const m1 = board(short.client);
  const { id } = await m1.create(post());
  short.spend(hash(9), 249n * EMB);
  assert.equal(await status(m1.done(id, { claim_tx: hash(9) })), 422);

  const paid = chain();
  paid.offer({});
  const m2 = board(paid.client);
  const o = await m2.create(post());
  paid.spend(hash(9), 250n * EMB);
  const out = await m2.done(o.id, { claim_tx: hash(9) });
  assert.equal(out.state, "done");
  assert.equal((await m2.list()).find((x) => x.id === o.id)!.paidVia, "L1");
});

test("a withdrawn offer cell is closed by the sweep, and the scan does not list it again", async () => {
  const c = chain();
  c.offer({});
  const m = board(c.client);
  const [o] = await m.list();
  c.spend(hash(9), undefined); // the seller withdraws on L1
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16_000; // past the sweep's 15 s re-check
    await m.list();
    Date.now = () => realNow() + 77_000; // gone twice, a minute apart
    assert.equal((await m.list()).find((x) => x.id === o.id)!.state, "closed");
    await m.scan(true);
    assert.equal((await m.list()).length, 1);
  } finally {
    Date.now = realNow;
  }
  // Posting it again answers with its id; it stays closed.
  assert.deepEqual(await m.create(post()), { id: o.id });
  assert.equal((await m.list())[0].state, "closed");
});

test("the cancel route answers 410: a seller withdraws on chain", async () => {
  const c = chain();
  c.offer({});
  const m = board(c.client);
  const [o] = await m.list();
  assert.equal(await status(m.route("POST", `/api/market/offers/${o.id}/cancel`, async () => ({ market_token: "anything" }))), 410);
  assert.equal((await m.list())[0].state, "open");
});

test("the board reloads its listings from its file, and a scan adds no duplicate", async () => {
  const c = chain();
  c.offer({});
  const path = join(mkdtempSync(join(tmpdir(), "mk-")), "m.json");
  const m = new Market(path, c.client, "EMB", RULES);
  const [o] = await m.list();
  const again = new Market(path, c.client, "EMB", RULES);
  const got = await again.list();
  assert.equal(got.length, 1);
  assert.equal(got[0].id, o.id);
});
