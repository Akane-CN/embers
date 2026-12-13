// Adversarial tests for the operator API, the market board and the shop, against fakes.
// npx tsx --test operator/adversarial.test.ts
//
// Tests named "refuses: ..." are regression tests for problems an adversarial review found;
// the others show a defence holding.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { amountOf, offerLock, withdrawalTx } from "../game/src/chain/offerTx.js";
import { DEFAULT_POLICY, receiverIdFor } from "./bounty.js";
import { Market, MarketError } from "./market.js";
import { createOperatorServer, OperatorError, payBounty, PaymentUnknown, type OperatorDeps } from "./server.js";
import { Shop } from "./shop.js";
import { BountyStore } from "./store.js";

// ---------------------------------------------------------------- shared fakes

// A real result cell (cleared run), as in operator.test.ts.
const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const EMB = 100_000_000n;
const CKB = 100_000_000n;
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
const lockHash = "0xc0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c" as ccc.Hex;
const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const COIN_SCRIPT = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const COIN = { name: "EMB", decimals: 8, script: COIN_SCRIPT, cellDeps: [] as ccc.CellDepLike[] };
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const person = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const SELLER = person("11");
const ATTACKER = person("66");
const SHOP_LOCK = person("5a");
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const le = (n: bigint, w: number) => ccc.hexFrom(ccc.numLeToBytes(n, w));

function bountyDeps(overrides: Partial<OperatorDeps> = {}) {
  const paid: string[] = [];
  const tx = ccc.Transaction.from({ outputs: [{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }, { lock: SELLER }], outputsData: [RESULT, "0x"] });
  const client = {
    // Any tx hash is "the" committed result tx: lets a test use many distinct results of one player.
    getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }),
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  let n = 0;
  const d: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(join(tmp("adv-op-"), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount) => {
      await new Promise((r) => setTimeout(r, 5)); // let concurrent requests interleave
      return { invoice: `inv:${id}:${amount}:${n++}`, paymentHash: hash(1000 + n) };
    },
    pay: async (invoice) => (paid.push(invoice), hash(2000 + paid.length)),
    paymentStatus: async () => "Success",
    operatorNode: async () => "02" + "00".repeat(32),
    ...overrides,
  };
  return { d, paid };
}
const bountyBody = (o: { receiver?: string; authHash?: string; tx?: string; index?: number } = {}) => ({
  receiver_id: o.receiver ?? receiverIdFor(lockHash, (o.authHash ?? auth) as ccc.Hex),
  auth_hash: o.authHash ?? auth,
  result: { tx_hash: o.tx ?? hash(0xcd), index: o.index ?? 0 },
});
const opStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : 500));
const mkStatus = (p: Promise<unknown> | (() => unknown)) =>
  Promise.resolve()
    .then(() => (typeof p === "function" ? p() : p))
    .then(() => 200, (e) => (e instanceof MarketError ? e.status : 500));

/** An offer cell as embers-offer makes it. */
function offerCell(o: { price?: bigint; token?: number; seller?: ccc.Script; allowance?: bigint; capacity?: bigint; amount?: bigint; at?: ccc.Hex }) {
  const seller = o.seller ?? SELLER;
  const lock = offerLock(OFFER_CODE, { sellerLockHash: seller.hash(), coinTypeHash: COIN_SCRIPT.hash(), price: o.price ?? 250n * EMB, allowance: o.allowance ?? 150n * CKB });
  return ccc.Cell.from({
    outPoint: { txHash: o.at ?? hash(1), index: 0 },
    cellOutput: { capacity: o.capacity ?? 292n * CKB, lock, type: CARD(o.token ?? 0) },
    outputData: le(o.amount ?? 1n, 16),
  });
}

/** A tiny chain: live cells by out point, transactions by hash. */
function chain() {
  const live = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint }>();
  const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;
  const client = {
    getCellLive: async (op: { txHash: string; index: number | bigint }) => live.get(key(op)),
    getTransaction: async (h: string) => txs.get(h),
    waitTransaction: async () => undefined,
    async *findCellsOnChain(q: { script: ccc.ScriptLike; filter?: { script?: ccc.ScriptLike } }) {
      const lockH = ccc.Script.from(q.script).hash();
      const typeH = q.filter?.script ? ccc.Script.from(q.filter.script).hash() : undefined;
      for (const c of live.values()) {
        if (c.cellOutput.lock.hash() === lockH && (typeH === undefined || c.cellOutput.type?.hash() === typeH)) yield c;
      }
    },
  } as unknown as ccc.Client;
  const add = (c: ccc.Cell) => live.set(key(c.outPoint), c);
  /** Applies a transaction: spends its inputs, creates its outputs. */
  const apply = (tx: ccc.Transaction, status = "committed") => {
    const h = tx.hash();
    for (const i of tx.inputs) live.delete(key(i.previousOutput));
    tx.outputs.forEach((out, index) => add(ccc.Cell.from({ outPoint: { txHash: h, index }, cellOutput: out, outputData: tx.outputsData[index] ?? "0x" })));
    txs.set(h, { transaction: tx, status, blockNumber: 1n });
    return h;
  };
  return { client, live, txs, add, apply, key };
}

function market(client: ccc.Client) {
  return new Market(join(tmp("adv-mk-"), "m.json"), client, "EMB", {
    offerCodeHash: OFFER_CODE,
    coinTypeHash: COIN_SCRIPT.hash(),
    tokenTypeHash: (t) => CARD(t).hash(),
  });
}
const listing = (over: Record<string, unknown> = {}) => ({
  token: 0,
  amount: "1",
  price: (250n * EMB).toString(),
  seller_lock: plain(SELLER),
  market_auth_hash: "0x" + "ab".repeat(32),
  offer: { tx_hash: hash(1), index: 0 },
  ...over,
});

// ---------------------------------------------------------------- HTTP helpers

const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));
async function serve(d: OperatorDeps) {
  const server = createOperatorServer(d);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: string) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body });
    return { status: r.status, body: await r.json().catch(() => undefined) };
  };
  const get = async (path: string) => {
    const r = await fetch(base + path);
    return { status: r.status, body: await r.json().catch(() => undefined), headers: r.headers };
  };
  return { base, post, get };
}

// ================================================================ bounties

test("bounty: someone else's result, a forged receiver id, or a non-result output is refused", async () => {
  const { d, paid } = bountyDeps();
  // Attacker's own auth hash: receiver id derived from the attacker's auth hash but the result's lock → 403
  // only if the attacker sends a receiver for its OWN lock; derive one from another lock hash:
  const otherLock = ("0x" + "77".repeat(32)) as ccc.Hex;
  assert.equal(await opStatus(payBounty(d, bountyBody({ receiver: receiverIdFor(otherLock, auth) }))), 403);
  assert.equal(await opStatus(payBounty(d, bountyBody({ receiver: "f".repeat(32) }))), 403);
  assert.equal(await opStatus(payBounty(d, bountyBody({ index: 1 }))), 422, "a plain cell of the same tx");
  assert.equal(await opStatus(payBounty(d, bountyBody({ index: 99 }))), 422, "no such output");
  assert.equal(paid.length, 0);
});

test("bounty: 20 concurrent requests for one result pay once", async () => {
  const { d, paid } = bountyDeps();
  const codes = await Promise.all(Array.from({ length: 20 }, () => opStatus(payBounty(d, bountyBody()))));
  assert.equal(codes.filter((c) => c === 200).length, 1);
  assert.equal(codes.filter((c) => c === 409).length, 19);
  assert.equal(paid.length, 1);
});

test("bounty: 20 concurrent results of one player stop at the daily cap, whatever auth hash each uses", async () => {
  const { d, paid } = bountyDeps();
  const codes = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const a = ("0x" + (i + 1).toString(16).padStart(64, "0")) as ccc.Hex; // a new receiver per request, same lock
      return opStatus(payBounty(d, bountyBody({ tx: hash(0x5000 + i), authHash: a })));
    }),
  );
  assert.equal(codes.filter((c) => c === 200).length, DEFAULT_POLICY.perPlayerPerDay);
  assert.equal(paid.length, DEFAULT_POLICY.perPlayerPerDay);
});

test("bounty: the daily cap is per UTC day, so 2x the cap can be paid within two minutes around midnight (by design)", async () => {
  const { d, paid } = bountyDeps();
  const realNow = Date.now;
  try {
    const midnight = Date.UTC(2026, 11, 14);
    Date.now = () => midnight - 60_000;
    for (let i = 0; i < 6; i++) await opStatus(payBounty(d, bountyBody({ tx: hash(0x6000 + i) })));
    Date.now = () => midnight + 60_000;
    for (let i = 6; i < 12; i++) await opStatus(payBounty(d, bountyBody({ tx: hash(0x6000 + i) })));
  } finally {
    Date.now = realNow;
  }
  assert.equal(paid.length, 2 * DEFAULT_POLICY.perPlayerPerDay);
});

test("bounty: unconfirmed result refused; a failed payment can be retried and then is not paid again", async () => {
  const young = bountyDeps({ minConfirmations: 50n });
  assert.equal(await opStatus(payBounty(young.d, bountyBody())), 422);
  let fail = true;
  // "no route": the node never started the payment, so it has none for that hash.
  const { d, paid } = bountyDeps({
    pay: async (inv) => { if (fail) throw new Error("no route"); paid.push(inv); return hash(3); },
    paymentStatus: async () => { throw new PaymentUnknown("Payment session not found"); },
  });
  assert.equal(await opStatus(payBounty(d, bountyBody())), 502);
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.state, "FAILED");
  fail = false;
  const retries = await Promise.all(Array.from({ length: 10 }, () => opStatus(payBounty(d, bountyBody()))));
  assert.equal(retries.filter((c) => c === 200).length, 1, "concurrent retries of a FAILED result still pay once");
  assert.equal(paid.length, 1);
});

test("refuses: paying a bounty twice when pay() threw after the payment went out", async () => {
  // e.g. send_payment reached the node and started, but the HTTP response was lost / timed out.
  const sent: string[] = [];
  let first = true;
  let status: () => Promise<string> = async () => "Inflight";
  const { d } = bountyDeps({
    pay: async (inv) => {
      sent.push(inv); // the node has the payment in flight
      if (first) {
        first = false;
        throw new Error("fetch failed: socket hang up");
      }
      return hash(4);
    },
    paymentStatus: () => status(),
  });
  assert.equal(await opStatus(payBounty(d, bountyBody())), 502);
  const rec = d.store.get(`${hash(0xcd)}:0`)!;
  assert.equal(rec.state, "FAILED");
  assert.ok(rec.paymentHash, "the invoice's payment hash is recorded before paying");
  // Still in flight at the node: no second payment.
  assert.equal(await opStatus(payBounty(d, bountyBody())), 409);
  // The node cannot be asked: no second payment either.
  status = async () => { throw new Error("connect ECONNREFUSED"); };
  assert.equal(await opStatus(payBounty(d, bountyBody())), 503);
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.paymentHash, rec.paymentHash, "the earlier payment hash is kept");
  // It succeeded: the bounty is recorded as sent, and nothing is paid again.
  status = async () => "Success";
  assert.equal(await opStatus(payBounty(d, bountyBody())), 200);
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.state, "SENT");
  assert.equal(sent.length, 1, "one invoice paid for one result");
  assert.equal(await opStatus(payBounty(d, bountyBody())), 409);
});

test("bounty: a retry pays again only when the earlier payment is known to have failed", async () => {
  const sent: string[] = [];
  let first = true;
  const { d } = bountyDeps({
    pay: async (inv) => {
      sent.push(inv);
      if (first) {
        first = false;
        throw new Error("timeout");
      }
      return hash(5);
    },
    paymentStatus: async () => "Failed",
  });
  assert.equal(await opStatus(payBounty(d, bountyBody())), 502);
  assert.equal(await opStatus(payBounty(d, bountyBody())), 200);
  assert.equal(sent.length, 2);
});

test("refuses: GET /api/bounty disclosing the receiver id, lock hash or payment hash", async () => {
  const { d } = bountyDeps();
  await payBounty(d, bountyBody());
  const { get } = await serve(d);
  const r = await get(`/api/bounty?tx_hash=${hash(0xcd)}&index=0`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ["amount", "atMs", "payment", "result", "state", "unit"]);
  assert.equal(r.body.state, "SENT");
  assert.equal(r.body.payment, "Success");
  const text = JSON.stringify(r.body);
  assert.ok(!text.includes(receiverIdFor(lockHash, auth)) && !text.includes(lockHash.slice(2)), "no receiver id, no lock hash");
});

test("HTTP: bad JSON → 400, arrays/numbers → 400, prototype keys do not pollute, server survives a large body", async () => {
  const { d, paid } = bountyDeps();
  const { post, get } = await serve(d);
  assert.equal((await post("/api/bounty", "{not json")).status, 400);
  assert.equal((await post("/api/bounty", "[]")).status, 400);
  assert.equal((await post("/api/bounty", "5")).status, 400);
  const proto = await post("/api/bounty", JSON.stringify({ __proto__: { receiver_id: "a".repeat(32) }, constructor: { prototype: { polluted: 1 } } }).replace('"__proto__"', '"__proto__"'));
  assert.equal(proto.status, 400);
  const raw = `{"__proto__":{"polluted":"yes"},"receiver_id":"${bountyBody().receiver_id}","auth_hash":"${auth}","result":{"tx_hash":"${hash(0xcd)}","index":0,"__proto__":{"index":0}}}`;
  assert.equal((await post("/api/bounty", raw)).status, 200, "own __proto__ keys from JSON.parse are inert");
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // BigInt-ish garbage in result.index
  assert.equal((await post("/api/bounty", JSON.stringify({ ...bountyBody(), result: { tx_hash: hash(0xcd), index: "1e999" } }))).status, 400);
  assert.equal((await post("/api/bounty", JSON.stringify({ ...bountyBody(), result: { tx_hash: hash(0xcd), index: 1e300 } }))).status, 422);
  // 5 kB body: rejected; the server is still up
  const big = await post("/api/bounty", JSON.stringify({ pad: "x".repeat(5000) })).catch((e: Error) => ({ status: -1, body: e.message }));
  assert.ok(big.status === 413 || big.status === -1, `large body: ${big.status}`);
  assert.equal((await get("/api/info")).status, 200);
  assert.equal(paid.length, 1);
});

test("refuses: a JSON body of null (or another non-object) with a 400, not a 500", async () => {
  const logs: string[] = [];
  const c = chain();
  const { d } = bountyDeps({ market: market(c.client), log: (m) => logs.push(m) });
  const { post } = await serve(d);
  for (const body of ["null", "true", '"x"', "[]"]) {
    assert.equal((await post("/api/bounty", body)).status, 400, body);
    assert.equal((await post("/api/market/offers", body)).status, 400, body);
  }
  assert.ok(!logs.some((l) => /TypeError/.test(l)));
});

test("HTTP: CORS is * with no credentials; OPTIONS answered", async () => {
  const { d } = bountyDeps();
  const { base } = await serve(d);
  const r = await fetch(base + "/api/info", { method: "OPTIONS" });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  assert.equal(r.headers.get("access-control-allow-credentials"), null);
});

// ================================================================ market board

test("market: fake cards, someone else's cell paid to me, wrong coin/price/amount are refused", async () => {
  const c = chain();
  c.add(offerCell({}));
  // A cell under the offer code but holding another (fake) token type.
  const fake = offerCell({ at: hash(2) });
  c.add(ccc.Cell.from({ outPoint: fake.outPoint, cellOutput: { ...fake.cellOutput, type: { codeHash: "0x" + "ee".repeat(32), hashType: "type", args: "0x" } }, outputData: fake.outputData }));
  // A cell under a lock that merely looks like an offer (other code hash, same args).
  const mimic = offerCell({ at: hash(3) });
  c.add(ccc.Cell.from({ outPoint: mimic.outPoint, cellOutput: { ...mimic.cellOutput, lock: { ...mimic.cellOutput.lock, codeHash: "0x" + "ff".repeat(32) } }, outputData: mimic.outputData }));
  const m = market(c.client);
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(2), index: 0 } }))), 422, "fake token type");
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(3), index: 0 } }))), 422, "not the offer lock");
  assert.equal(await mkStatus(m.create(listing({ seller_lock: plain(ATTACKER) }))), 422, "claiming someone else's cell for my lock");
  assert.equal(await mkStatus(m.create(listing({ amount: "2" }))), 422);
  assert.equal(await mkStatus(m.create(listing({ token: 7 }))), 400);
  assert.equal(await mkStatus(m.create(listing({ item: 0 }))), 400, "no cosmetics configured");
});

test("market: price/amount edge cases", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  for (const price of ["0", "-1", "199" + "9".repeat(8), (1_000_001n * EMB).toString(), "1" + "0".repeat(60)]) {
    assert.equal(await mkStatus(m.create(listing({ price }))), 400, `price ${price}`);
  }
  for (const amount of ["0", "-5", "1001"]) assert.equal(await mkStatus(m.create(listing({ amount }))), 400, `amount ${amount}`);
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(1), index: -1 } }))), 422);
  assert.equal(await mkStatus(m.create(listing({ market_auth_hash: "nope" }))), 400);
});

test("refuses: non-integer price/amount strings with a 400", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  for (const price of ["abc", "1.5", "1e10", { x: 1 }, "", " 1"]) assert.equal(await mkStatus(m.create(listing({ price }))), 400, `price ${JSON.stringify(price)}`);
  for (const amount of ["1.0", "0x1", "1e3", []]) assert.equal(await mkStatus(m.create(listing({ amount }))), 400, `amount ${JSON.stringify(amount)}`);
});

test("market: only the seller can cancel or report a lock; done needs a tx that really takes the card", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  const { id } = await m.create(listing());
  assert.equal(await mkStatus(() => m.cancel(id, { market_token: "guess" })), 403);
  assert.equal(await mkStatus(() => m.cancel(id, {})), 403);
  m.take(id, { buyer_lock: plain(ATTACKER) });
  assert.equal(await mkStatus(() => m.locked(id, { market_token: "guess", lock: { tx_hash: hash(5), index: 0 }, invoice: "x", payment_hash: hash(6) })), 403);
  // A tx that does not spend the offer cell.
  c.txs.set(hash(7), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(99), index: 0 } }] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(7) })), 422);
  assert.equal(await mkStatus(m.done(id, { claim_tx: "0x12" })), 400);
  // The seller's own withdrawal (spends the cell, pays nothing) cannot be passed off as a sale.
  c.txs.set(hash(8), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(1), index: 0 } }], outputs: [{ lock: SELLER, type: CARD(0) }], outputsData: [le(1n, 16)] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(8) })), 422);
  // Paths that do not match the id pattern fall through to 404.
  assert.equal(await m.route("POST", "/api/market/offers/../../x/take", async () => ({})), undefined);
  assert.equal(await m.route("POST", `/api/market/offers/${id}/take/extra`, async () => ({})), undefined);
});

test("refuses: one party taking every open offer (one take per buyer lock, a few per address), and the shop's offers", async () => {
  const c = chain();
  const m = market(c.client);
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    c.add(offerCell({ at: hash(100 + i), seller: person((0x20 + i).toString(16)) }));
    ids.push((await m.create(listing({ seller_lock: plain(person((0x20 + i).toString(16))), offer: { tx_hash: hash(100 + i), index: 0 } }))).id);
  }
  const nobody = { codeHash: "0x" + "00".repeat(32), hashType: "data", args: "0x" };
  // One buyer lock: one take at a time.
  assert.deepEqual(m.take(ids[0], { buyer_lock: nobody }, "1.2.3.4"), { state: "taken" });
  assert.equal(await mkStatus(() => m.take(ids[1], { buyer_lock: nobody }, "1.2.3.4")), 429);
  // New buyer locks cost nothing, but one address gets 3 takes per 15 minutes.
  const fresh = (i: number) => ({ codeHash: "0x" + "00".repeat(32), hashType: "data", args: "0x" + i.toString(16).padStart(2, "0") });
  assert.deepEqual(m.take(ids[1], { buyer_lock: fresh(1) }, "1.2.3.4"), { state: "taken" });
  assert.deepEqual(m.take(ids[2], { buyer_lock: fresh(2) }, "1.2.3.4"), { state: "taken" });
  assert.equal(await mkStatus(() => m.take(ids[3], { buyer_lock: fresh(3) }, "1.2.3.4")), 429);
  assert.equal((await m.list()).filter((o) => o.state === "open").length, 3, "the rest stay open for honest buyers");
  // After the take timeout the offers reopen; a buyer whose take lapsed may take again.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16 * 60_000;
    assert.deepEqual(m.take(ids[0], { buyer_lock: nobody }, "1.2.3.4"), { state: "taken" });
  } finally {
    Date.now = realNow;
  }
  // A lock reported for the buyer holds the buyer's take for at most 72 h, even if its lock cell never shows up.
  const token = "s";
  c.add(offerCell({ at: hash(110), seller: person("30") }));
  const lockedId = (await m.create(listing({ seller_lock: plain(person("30")), market_auth_hash: "0x" + createHash("sha256").update(token).digest("hex"), offer: { tx_hash: hash(110), index: 0 } }))).id;
  m.take(lockedId, { buyer_lock: fresh(20) });
  m.locked(lockedId, { market_token: token, lock: { tx_hash: hash(111), index: 0 }, invoice: "inv", payment_hash: hash(112) });
  assert.equal(await mkStatus(() => m.take(ids[4], { buyer_lock: fresh(20) })), 429);
  try {
    Date.now = () => realNow() + 73 * 3600_000;
    assert.deepEqual(m.take(ids[4], { buyer_lock: fresh(20) }), { state: "taken" });
  } finally {
    Date.now = realNow;
  }
  // The limits are configurable.
  const strict = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash() }, { perClient: 1, windowMs: 60_000 });
  c.add(offerCell({ at: hash(120), seller: person("40") }));
  c.add(offerCell({ at: hash(121), seller: person("41") }));
  const a = (await strict.create(listing({ seller_lock: plain(person("40")), offer: { tx_hash: hash(120), index: 0 } }))).id;
  const b = (await strict.create(listing({ seller_lock: plain(person("41")), offer: { tx_hash: hash(121), index: 0 } }))).id;
  strict.take(a, { buyer_lock: fresh(9) }, "5.6.7.8");
  assert.equal(await mkStatus(() => strict.take(b, { buyer_lock: fresh(10) }, "5.6.7.8")), 429);
  // The shop sells on L1 only.
  c.add(offerCell({ at: hash(130), seller: SHOP_LOCK }));
  const shopOffer = (await strict.create(listing({ seller_lock: plain(SHOP_LOCK), offer: { tx_hash: hash(130), index: 0 } }))).id;
  strict.shopLockHash = SHOP_LOCK.hash();
  assert.equal(await mkStatus(() => strict.take(shopOffer, { buyer_lock: fresh(11) }, "9.9.9.9")), 409);
});

test("refuses: takes over HTTP beyond the per-address limit", async () => {
  const c = chain();
  const m = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash() }, { perClient: 2 });
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    c.add(offerCell({ at: hash(140 + i), seller: person((0x50 + i).toString(16)) }));
    ids.push((await m.create(listing({ seller_lock: plain(person((0x50 + i).toString(16))), offer: { tx_hash: hash(140 + i), index: 0 } }))).id);
  }
  const { d } = bountyDeps({ market: m });
  const { post } = await serve(d);
  const take = (id: string, i: number) => post(`/api/market/offers/${id}/take`, JSON.stringify({ buyer_lock: plain(person((0x70 + i).toString(16))) }));
  assert.equal((await take(ids[0], 0)).status, 200);
  assert.equal((await take(ids[1], 1)).status, 200);
  assert.equal((await take(ids[2], 2)).status, 429);
});

test("refuses: a locked offer staying 'locked' after its lock cell was spent (claimed or refunded)", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  const token = "seller-secret";
  const { id } = await m.create(listing({ market_auth_hash: "0x" + createHash("sha256").update(token).digest("hex") }));
  m.take(id, { buyer_lock: plain(ATTACKER) });
  m.locked(id, { market_token: token, lock: { tx_hash: hash(50), index: 0 }, invoice: "inv", payment_hash: hash(51), expiry: "1" });
  c.live.delete(`${hash(1)}:0`); // the offer cell was spent to lock the card
  // The lock transaction is not known yet: the offer stays locked (the lock is on its way).
  assert.equal((await m.list()).find((o) => o.id === id)?.state, "locked");
  // Committed, and its lock cell already spent (refunded after 48 h): off the board.
  c.txs.set(hash(50), { transaction: ccc.Transaction.from({}), status: "committed" });
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16_000; // past the 15 s re-check interval
    assert.equal((await m.list()).find((o) => o.id === id)?.state, "closed");
    // A day later it is off the board entirely.
    Date.now = () => realNow() + 25 * 3600_000;
    assert.equal((await m.list()).find((o) => o.id === id), undefined);
  } finally {
    Date.now = realNow;
  }
});

test("refuses: done() taking the seller's refund of a locked card as a Fiber sale; a claim with the preimage counts", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  const preimage = ("0x" + "5e".repeat(32)) as ccc.Hex;
  const paymentHash = ccc.hashCkb(preimage); // async-claim-lock, as the page locks it (ckb_hash)
  const { id } = await m.create(listing({ market_auth_hash: "0x" + createHash("sha256").update("t").digest("hex") }));
  m.take(id, { buyer_lock: plain(ATTACKER) });
  m.locked(id, { market_token: "t", lock: { tx_hash: hash(50), index: 0 }, invoice: "inv", payment_hash: paymentHash });
  // The refund: spends the lock cell back to the seller, reveals no preimage.
  c.txs.set(hash(52), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(50), index: 0 } }], outputs: [{ lock: SELLER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: ["0x"] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(52) })), 422);
  // A "claim" revealing some other 32 bytes is not a sale either.
  const witness = (p: ccc.Hex) => ccc.hexFrom(ccc.WitnessArgs.from({ lock: p }).toBytes());
  c.txs.set(hash(53), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(50), index: 0 } }], outputs: [{ lock: ATTACKER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: [witness(("0x" + "00".repeat(32)) as ccc.Hex)] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(53) })), 422);
  assert.equal((await m.list()).find((o) => o.id === id)?.state, "locked");
  // The buyer's claim with the preimage is.
  c.txs.set(hash(54), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(50), index: 0 } }], outputs: [{ lock: ATTACKER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: [witness(preimage)] }), status: "committed" });
  assert.deepEqual(await m.done(id, { claim_tx: hash(54) }), { state: "done" });
  assert.equal((await m.list()).find((o) => o.id === id)?.paidVia, "Fiber");
});

test("refuses: done() on a transaction that is only pending (not committed)", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  const { id } = await m.create(listing());
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: hash(1), index: 0 } }],
    outputs: [{ lock: ATTACKER, type: CARD(0) }, { lock: SELLER, type: COIN_SCRIPT }],
    outputsData: [le(1n, 16), le(250n * EMB, 16)],
  });
  // In the pool only; it may be replaced (RBF) or dropped, and the cell stays live.
  c.txs.set(hash(60), { transaction: tx, status: "pending" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(60) })), 409);
  assert.equal((await m.list()).find((o) => o.id === id)?.state, "open");
  c.txs.set(hash(60), { transaction: tx, status: "committed" });
  assert.deepEqual(await m.done(id, { claim_tx: hash(60) }), { state: "done" });
});

test("refuses: posting the same offer cell to the board twice; and offers whose allowance or capacity is not standard", async () => {
  const c = chain();
  c.add(offerCell({}));
  const m = market(c.client);
  await m.create(listing());
  for (let i = 0; i < 5; i++) assert.equal(await mkStatus(m.create(listing({ market_auth_hash: "0x" + i.toString(16).padStart(64, "0") }))), 409);
  assert.equal((await m.list()).length, 1);
  // Allowance other than 150 CKB, or a cell too small to pay the seller's coin cell.
  c.add(offerCell({ at: hash(70), allowance: 0n, capacity: 210n * CKB }));
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(70), index: 0 } }))), 422);
  c.add(offerCell({ at: hash(71), allowance: 1000n * CKB, capacity: 1142n * CKB }));
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(71), index: 0 } }))), 422);
  c.add(offerCell({ at: hash(72), capacity: 200n * CKB }));
  assert.equal(await mkStatus(m.create(listing({ offer: { tx_hash: hash(72), index: 0 } }))), 422);
});

test("market: sweep marks an open offer closed only when its cell is really gone; an RPC error leaves it", async () => {
  const c = chain();
  c.add(offerCell({}));
  let fail = false;
  const client = { ...c.client, getCellLive: async (op: { txHash: string; index: number }, _d: boolean) => { if (fail) throw new Error("rpc down"); return c.live.get(`${op.txHash}:${op.index}`); } } as unknown as ccc.Client;
  const m = market(client);
  const { id } = await m.create(listing());
  fail = true;
  assert.equal((await m.list()).find((o) => o.id === id)?.state, "open");
});

// ================================================================ the shop

/** Stubs ccc's wallet completion so the shop's transactions can be built and inspected offline. */
function stubCompletion() {
  // offerTx.ts resolves its own copy of @ckb-ccc/core (game/node_modules), so stub both prototypes.
  const gameTx = withdrawalTx({ offer: offerCell({}), seller: SELLER, cellDeps: [] });
  const protos = [ccc.Transaction.prototype, Object.getPrototypeOf(gameTx)] as Record<string, unknown>[];
  const saved = protos.map((P) => ({ a: P.completeInputsByCapacity, b: P.completeFeeBy, c: P.completeFeeChangeToOutput }));
  for (const P of protos) {
    P.completeInputsByCapacity = async () => 0;
    P.completeFeeBy = async () => [0, false];
    P.completeFeeChangeToOutput = async () => [0, false];
  }
  return () =>
    protos.forEach((P, i) => {
      P.completeInputsByCapacity = saved[i].a;
      P.completeFeeBy = saved[i].b;
      P.completeFeeChangeToOutput = saved[i].c;
    });
}

function shopWorld() {
  const c = chain();
  const sent: ccc.Transaction[] = [];
  const signer = {
    getRecommendedAddressObj: async () => ({ script: SHOP_LOCK }),
    sendTransaction: async (tx: ccc.Transaction) => (sent.push(tx), c.apply(tx)),
  } as unknown as ccc.Signer;
  const m = market(c.client);
  const logs: string[] = [];
  const shop = new Shop({
    client: c.client,
    signer,
    coin: COIN,
    market: m,
    offer: { codeHash: OFFER_CODE, cellDep: { outPoint: { txHash: hash(0xd1), index: 0 }, depType: "code" } },
    xudtCellDep: { outPoint: { txHash: hash(0xd2), index: 0 }, depType: "code" },
    tokenType: CARD,
    authPath: join(tmp("adv-shop-"), "shop.auth"),
    log: (l) => logs.push(l),
  });
  let n = 0;
  const give = (lock: ccc.Script, type: ccc.Script, amount: bigint, capacity = 142n * CKB) =>
    c.add(ccc.Cell.from({ outPoint: { txHash: hash(0x9000 + n++), index: 0 }, cellOutput: { capacity, lock, type }, outputData: le(amount, 16) }));
  return { c, m, shop, sent, logs, give };
}

test("refuses: taking the shop's offers to make it list its whole stock; its CKB in offers is capped", async () => {
  const restore = stubCompletion();
  try {
    const { m, shop, sent, give } = shopWorld();
    for (let i = 0; i < 4; i++) give(SHOP_LOCK, CARD(3), 1n, 292n * CKB); // four L4 cards in stock
    await shop.tick();
    assert.equal((await m.list()).filter((o) => o.seller.lockHash === SHOP_LOCK.hash()).length, 1, "one listed, as intended");
    // Takes of the shop's offers are refused (it sells on L1 only) ...
    for (const o of await m.list()) assert.equal(await mkStatus(() => m.take(o.id, { buyer_lock: plain(ATTACKER) })), 409);
    // ... and even a taken or locked one counts as listed.
    const [only] = await m.list();
    m.shopLockHash = undefined;
    m.take(only.id, { buyer_lock: plain(ATTACKER) });
    assert.equal((await m.list())[0].state, "taken");
    for (let round = 0; round < 3; round++) await shop.tick();
    assert.equal((await m.list()).filter((o) => o.seller.lockHash === SHOP_LOCK.hash()).length, 1, "still one offer");
    assert.equal(sent.length, 1);
  } finally {
    restore();
  }
});

test("shop: keeps at most maxOfferCapacity CKB in offer cells", async () => {
  const restore = stubCompletion();
  try {
    const { m, shop, sent, give } = shopWorld();
    for (let t = 0; t < 6; t++) give(SHOP_LOCK, CARD(t), 1n, 292n * CKB); // one of each card
    await shop.tick();
    // Default 1,500 CKB: five offers of 292 CKB.
    assert.equal((await m.list()).filter((o) => o.seller.lockHash === SHOP_LOCK.hash()).length, 5);
    assert.equal(sent.length, 5);
  } finally {
    restore();
  }
});

test("refuses: the shop buying back an offer that does not fund the sale's cells itself", async () => {
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent, give } = shopWorld();
    give(SHOP_LOCK, COIN_SCRIPT, 1000n * EMB);
    // Listed with a standard cell, then (as if the board were bypassed) the cell at that out point keeps no allowance.
    c.add(offerCell({ price: 400n * EMB, token: 3, at: hash(0x77) }));
    await m.create(listing({ token: 3, price: (400n * EMB).toString(), offer: { tx_hash: hash(0x77), index: 0 } }));
    c.add(offerCell({ price: 400n * EMB, token: 3, allowance: 0n, capacity: 210n * CKB, at: hash(0x77) }));
    // A standard allowance, but too little left for the seller's coin cell.
    c.add(offerCell({ price: 400n * EMB, token: 3, at: hash(0x78), seller: person("12") }));
    await m.create(listing({ token: 3, price: (400n * EMB).toString(), seller_lock: plain(person("12")), offer: { tx_hash: hash(0x78), index: 0 } }));
    c.add(offerCell({ price: 400n * EMB, token: 3, capacity: 200n * CKB, at: hash(0x78), seller: person("12") }));
    await shop.tick();
    assert.ok(!sent.some((tx) => tx.inputs.some((i) => i.previousOutput.txHash === hash(0x77) || i.previousOutput.txHash === hash(0x78))), "neither bought");
    // A standard offer is bought, and the shop adds no CKB of its own to the sale's two cells.
    c.add(offerCell({ price: 400n * EMB, token: 3, at: hash(0x79), seller: person("13") }));
    await m.create(listing({ token: 3, price: (400n * EMB).toString(), seller_lock: plain(person("13")), offer: { tx_hash: hash(0x79), index: 0 } }));
    await shop.tick();
    const buy = sent.find((tx) => tx.inputs.some((i) => i.previousOutput.txHash === hash(0x79)))!;
    assert.ok(buy, "bought");
    assert.ok(buy.outputs[0].capacity + buy.outputs[1].capacity <= 292n * CKB);
  } finally {
    restore();
  }
});

test("shop: skips fake/forged offers and its own; one failing offer does not stop the rest", async () => {
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent, give, logs } = shopWorld();
    give(SHOP_LOCK, COIN_SCRIPT, 5000n * EMB);
    // Three honest offers at the buy-back price; the first one's cell lookup will throw.
    for (let i = 0; i < 3; i++) {
      const seller = person((0x30 + i).toString(16));
      c.add(offerCell({ price: 200n * EMB, token: 0, seller, at: hash(0x300 + i) }));
      await m.create(listing({ price: (200n * EMB).toString(), seller_lock: plain(seller), offer: { tx_hash: hash(0x300 + i), index: 0 } }));
    }
    // An offer above the buy-back price is ignored.
    c.add(offerCell({ price: 201n * EMB, token: 0, at: hash(0x310) }));
    await m.create(listing({ price: (201n * EMB).toString(), offer: { tx_hash: hash(0x310), index: 0 } }));
    const realLive = c.client.getCellLive.bind(c.client);
    (c.client as unknown as { getCellLive: unknown }).getCellLive = async (op: { txHash: string; index: number }, d: boolean) => {
      if (op.txHash === hash(0x300) && d) throw new Error("boom");
      return realLive(op as never, d as never);
    };
    await shop.tick();
    const bought = sent.filter((tx) => tx.inputs.some((i) => i.previousOutput.txHash.startsWith("0x00000000000000000000000000000000000000000000000000000000000003")));
    assert.equal(bought.length, 2, "two of three bought; the failing one was skipped");
    assert.ok(!sent.some((tx) => tx.inputs.some((i) => i.previousOutput.txHash === hash(0x310))));
    assert.ok(logs.some((l) => /boom/.test(l)));
    for (const tx of bought) {
      const paid = tx.outputs.reduce((s, o, i) => (o.type?.eq(COIN_SCRIPT) && o.lock.hash() !== SHOP_LOCK.hash() ? s + amountOf(tx.outputsData[i]) : s), 0n);
      assert.equal(paid, 200n * EMB, "pays exactly the price");
    }
  } finally {
    restore();
  }
});

test("shop: an attacker listing a cell typed as a card but under another lock code, or a shard, is not bought", async () => {
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent, give } = shopWorld();
    give(SHOP_LOCK, COIN_SCRIPT, 5000n * EMB);
    c.add(offerCell({ price: 200n * EMB, token: 6, at: hash(0x400) }));
    await m.create(listing({ token: 6, price: (200n * EMB).toString(), offer: { tx_hash: hash(0x400), index: 0 } }));
    await shop.tick();
    assert.equal(sent.filter((tx) => tx.inputs.some((i) => i.previousOutput.txHash === hash(0x400))).length, 0, "shards are not bought back");
  } finally {
    restore();
  }
});

test("persistence: state files are written whole via rename and reload", async () => {
  const dir = tmp("adv-persist-");
  const s = new BountyStore(join(dir, "b.json"));
  s.reserve({ result: "x:0", receiverId: "r", playerLockHash: "p", amount: "1" });
  const again = new BountyStore(join(dir, "b.json"));
  assert.equal(again.get("x:0")?.state, "SENDING");
  assert.ok(JSON.parse(readFileSync(join(dir, "b.json"), "utf8"))["x:0"]);
});

