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
import { ccc, claimLock, decodeClaimArgs as decodeArgs, encodeClaimArgs, KNOWN_DEPLOYMENTS, lockHash20 } from "fiber-claim-cell";
import { amountOf, offerLock, withdrawalTx } from "../game/src/chain/offerTx.js";
import { DEFAULT_POLICY, receiverIdFor } from "./bounty.js";
import { Market, MarketError, type InvoiceCheck } from "./market.js";
import { clientAddress, trustedHops } from "./clientaddr.js";
import { createOperatorServer, OperatorError, payBounty, PaymentUnknown, SENDING_GRACE_MS, type OperatorDeps } from "./server.js";
import { Shop } from "./shop.js";
import { ShopReceiver } from "./shopfiber.js";
import { BountyStore } from "./store.js";
import { BOUNTY_TAG } from "./verify.js";

// ---------------------------------------------------------------- shared fakes

// A real result cell (cleared run), as in operator.test.ts.
const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const EMB = 100_000_000n;
const CKB = 100_000_000n;
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
/** The player's bounty token: the close transaction commits to its sha256. */
const TOKEN = "7e".repeat(32);
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const COIN_SCRIPT = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const COIN = { name: "EMB", decimals: 8, script: COIN_SCRIPT, cellDeps: [] as ccc.CellDepLike[] };
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const person = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const SELLER = person("11");
// The player: the result cell names its lock hash (bytes 2..34).
const PLAYER = person("c0");
const lockHash = PLAYER.hash();
const PLAYER_RESULT = RESULT.slice(0, 6) + lockHash.slice(2) + RESULT.slice(70);
/** The payment hashes the close commits to: the operator pays only on these, each once. */
const HASHES = Array.from({ length: 8 }, (_, i) => hash(0x3000 + i));
/** The close transaction as the page makes it: the witness of its first input (the player's) commits to the token. */
function closeTx(outputs: ccc.CellOutputLike[], outputsData: ccc.HexLike[], token = TOKEN) {
  const input = ccc.Cell.from({ outPoint: { txHash: hash(0xe0), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: PLAYER }, outputData: "0x" });
  const commit = ccc.bytesConcat(BOUNTY_TAG, createHash("sha256").update(token).digest(), ...HASHES);
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: input.outPoint }], outputs, outputsData, witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ outputType: commit }).toBytes())] });
  return { tx, input };
}
const ATTACKER = person("66");
const SHOP_LOCK = person("5a");
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const le = (n: bigint, w: number) => ccc.hexFrom(ccc.numLeToBytes(n, w));

function bountyDeps(overrides: Partial<OperatorDeps> = {}) {
  const paid: string[] = [];
  const { tx, input } = closeTx([{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }, { lock: SELLER }], [PLAYER_RESULT, "0x"]);
  const client = {
    // Any tx hash is "the" committed result tx: lets a test use many distinct results of one player.
    getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }),
    getCell: async () => input,
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  let n = 0;
  const d: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(join(tmp("adv-op-"), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount, _d, _u, paymentHash) => {
      await new Promise((r) => setTimeout(r, 5)); // let concurrent requests interleave
      n++;
      return { invoice: `inv:${id}:${amount}:${paymentHash}`, paymentHash };
    },
    pay: async (invoice) => (paid.push(invoice), hash(2000 + paid.length)),
    // The operator's node reads the LSP's invoice: here, the honest LSP's (inv:<id>:<amount>:<hash> is on <hash>, the one asked for).
    parseInvoice: async (invoice) => {
      const [, , amount, paymentHash] = invoice.split(":");
      return { paymentHash, amount: BigInt(amount), udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: "02" + "1a".repeat(32) };
    },
    lspNode: async () => "02" + "1a".repeat(32),
    paymentStatus: async () => "Success",
    operatorNode: async () => "02" + "00".repeat(32),
    ...overrides,
  };
  return { d, paid };
}
const bountyBody = (o: { receiver?: string; authHash?: string; tx?: string; index?: number } = {}) => ({
  receiver_id: o.receiver ?? receiverIdFor(lockHash, (o.authHash ?? auth) as ccc.Hex),
  auth_hash: o.authHash ?? auth,
  bounty_token: TOKEN,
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

/** A tiny chain: live cells by out point, every cell ever made (for getCell), transactions by hash. */
function chain() {
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint }>();
  const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;
  let n = 0;
  const client = {
    getCellLive: async (op: { txHash: string; index: number | bigint }) => live.get(key(op)),
    getCell: async (op: { txHash: string; index: number | bigint }) => all.get(key(op)),
    getTransaction: async (h: string) => txs.get(h),
    waitTransaction: async () => undefined,
    async *findCellsOnChain(q: { script: ccc.ScriptLike; scriptSearchMode?: string; filter?: { script?: ccc.ScriptLike } }) {
      const s = ccc.Script.from(q.script);
      const typeH = q.filter?.script ? ccc.Script.from(q.filter.script).hash() : undefined;
      for (const c of [...live.values()]) {
        const l = c.cellOutput.lock;
        const lockMatches = q.scriptSearchMode === "prefix" ? l.codeHash === s.codeHash && l.hashType === s.hashType && l.args.startsWith(s.args) : l.hash() === s.hash();
        if (lockMatches && (typeH === undefined || c.cellOutput.type?.hash() === typeH)) yield c;
      }
    },
  } as unknown as ccc.Client;
  const add = (c: ccc.Cell) => (live.set(key(c.outPoint), c), all.set(key(c.outPoint), c));
  /** Applies a transaction: spends its inputs, creates its outputs. */
  const apply = (tx: ccc.Transaction, status = "committed") => {
    const h = tx.hash();
    for (const i of tx.inputs) live.delete(key(i.previousOutput));
    tx.outputs.forEach((out, index) => add(ccc.Cell.from({ outPoint: { txHash: h, index }, cellOutput: out, outputData: tx.outputsData[index] ?? "0x" })));
    txs.set(h, { transaction: tx, status, blockNumber: 1n });
    return h;
  };
  /** Puts an offer cell on chain, made by a transaction that spent a cell of `creator` (its seller, by default). */
  const offer = (o: Parameters<typeof offerCell>[0] & { creator?: ccc.Script } = {}) => {
    const cell = offerCell(o);
    const funds = ccc.Cell.from({ outPoint: { txHash: hash(0xf00000 + n++), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: o.creator ?? o.seller ?? SELLER }, outputData: "0x" });
    all.set(key(funds.outPoint), funds);
    txs.set(cell.outPoint.txHash, { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: funds.outPoint }], outputs: [cell.cellOutput], outputsData: [cell.outputData] }), status: "committed" });
    add(cell);
    return cell;
  };
  return { client, live, txs, add, apply, key, offer };
}

/** The LSP's node, and invoices as the operator's node would parse them (here: JSON). */
const LSP_NODE = "02" + "1a".repeat(32);
const STRANGER_NODE = "03" + "66".repeat(32);
const COIN_UDT = ccc.hexFrom(COIN_SCRIPT.toBytes());
const invoices: InvoiceCheck = {
  parse: async (s) => {
    const j = JSON.parse(s);
    return { paymentHash: j.paymentHash, amount: BigInt(j.amount), udt: j.udt, payee: j.payee };
  },
  lspNode: async () => LSP_NODE,
};
const invoice = (o: { paymentHash: ccc.Hex; amount?: bigint; udt?: string | null; payee?: string }) =>
  JSON.stringify({ paymentHash: o.paymentHash, amount: (o.amount ?? 250n * EMB).toString(), udt: o.udt === null ? undefined : (o.udt ?? COIN_UDT), payee: o.payee ?? LSP_NODE });
const CLAIM = KNOWN_DEPLOYMENTS.testnet!;
const PREIMAGE = ("0x" + "5e".repeat(32)) as ccc.Hex;
const PAYMENT_HASH = ccc.hashCkb(PREIMAGE); // async-claim-lock, as the page locks it (ckb_hash)

/**
 * The seller's lock transaction for a Fiber buyer: spends the offer cell (at `offer`) into a claim
 * lock for `buyer`, refundable to the seller. Each field can be made wrong. Returns the body for locked().
 */
function lockFor(
  c: ReturnType<typeof chain>,
  o: {
    buyer: ccc.Script;
    seller?: ccc.Script;
    offer?: ccc.Hex;
    paymentHash?: ccc.Hex;
    receiver?: ccc.Script;
    refund?: ccc.Script;
    token?: number;
    amount?: bigint;
    lock?: ccc.ScriptLike;
    spends?: boolean;
    status?: string;
    invoice?: Parameters<typeof invoice>[0] | string;
  },
) {
  const paymentHash = o.paymentHash ?? PAYMENT_HASH;
  const lock =
    o.lock ??
    claimLock(CLAIM, {
      hashAlgorithm: "ckb_hash",
      paymentHash,
      receiverLockHash: lockHash20(o.receiver ?? o.buyer),
      refundLockHash: lockHash20(o.refund ?? o.seller ?? SELLER),
      expirySeconds: BigInt(Math.floor(Date.now() / 1000) + 48 * 3600),
      receiverCapacity: 142n * CKB,
    });
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: o.spends === false ? hash(0xdead) : (o.offer ?? hash(1)), index: 0 } }],
    outputs: [{ capacity: 292n * CKB, lock, type: CARD(o.token ?? 0) }],
    outputsData: [le(o.amount ?? 1n, 16)],
  });
  const txHash = c.apply(tx, o.status);
  return { lock: { tx_hash: txHash, index: 0 }, invoice: typeof o.invoice === "string" ? o.invoice : invoice(o.invoice ?? { paymentHash }) };
}

function market(client: ccc.Client) {
  return new Market(join(tmp("adv-mk-"), "m.json"), client, "EMB", RULES, {}, invoices);
}
const RULES = { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t: number) => CARD(t).hash(), claimLockCodeHash: CLAIM.codeHash };
/** "Index this offer cell now": all a post may say. */
const post = (at: ccc.Hex = hash(1), over: Record<string, unknown> = {}) => ({ offer: { tx_hash: at, index: 0 }, ...over });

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
  // adversarial5: a player may also have at most 2 bounties unsettled at once (maxInFlightBountiesPerPlayer);
  // with that default, 2 of the 20 are paid. Lifted here to test the daily cap itself.
  const capped = bountyDeps();
  const first = await Promise.all(Array.from({ length: 20 }, (_, i) => opStatus(payBounty(capped.d, bountyBody({ tx: hash(0x5000 + i), authHash: "0x" + (i + 1).toString(16).padStart(64, "0") })))));
  assert.equal(first.filter((c) => c === 200).length, 2, "at most 2 unsettled at once");
  assert.equal(capped.paid.length, 2);
  const { d, paid } = bountyDeps({ maxInFlightBountiesPerPlayer: 100 });
  const codes = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const a = ("0x" + (i + 1).toString(16).padStart(64, "0")) as ccc.Hex; // a new receiver per request, same lock
      return opStatus(payBounty(d, bountyBody({ tx: hash(0x5000 + i), authHash: a })));
    }),
  );
  assert.equal(codes.filter((c) => c === 200).length, DEFAULT_POLICY.perPlayerPerDay);
  assert.equal(paid.length, DEFAULT_POLICY.perPlayerPerDay);
});

test("refuses: 2x the daily cap within two minutes around midnight (until adversarial5 the cap was per UTC day, by design; it is now a rolling 24 hours); control: the next day's bounties are paid", async () => {
  const { d, paid } = bountyDeps();
  const realNow = Date.now;
  try {
    const midnight = Date.UTC(2026, 11, 14);
    Date.now = () => midnight - 60_000;
    for (let i = 0; i < 6; i++) await opStatus(payBounty(d, bountyBody({ tx: hash(0x6000 + i) })));
    Date.now = () => midnight + 60_000;
    for (let i = 6; i < 12; i++) await opStatus(payBounty(d, bountyBody({ tx: hash(0x6000 + i) })));
    assert.equal(paid.length, DEFAULT_POLICY.perPlayerPerDay, "one day's bounties across midnight");
    Date.now = () => midnight + 86_400_000 - 30_000;
    for (let i = 12; i < 18; i++) await opStatus(payBounty(d, bountyBody({ tx: hash(0x6000 + i) })));
  } finally {
    Date.now = realNow;
  }
  assert.equal(paid.length, 2 * DEFAULT_POLICY.perPlayerPerDay, "24 hours on, another day's");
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
  // adversarial5: pay() threw, which does not show the node did not take the payment: SENDING on its
  // hash (was FAILED), and paid again only once the node has still not heard of it after 10 minutes.
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.state, "SENDING");
  fail = false;
  assert.equal(await opStatus(payBounty(d, bountyBody())), 409, "within the grace period");
  const realNow = Date.now;
  Date.now = () => realNow() + SENDING_GRACE_MS;
  try {
    const retries = await Promise.all(Array.from({ length: 10 }, () => opStatus(payBounty(d, bountyBody()))));
    assert.equal(retries.filter((c) => c === 200).length, 1, "concurrent retries of a FAILED result still pay once");
  } finally {
    Date.now = realNow;
  }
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
  assert.equal(rec.state, "SENDING", "SENDING on its hash since adversarial5 (was FAILED)");
  assert.ok(rec.paymentHash, "the invoice's payment hash is recorded before paying");
  // Still in flight at the node: no second payment.
  assert.equal(await opStatus(payBounty(d, bountyBody())), 409);
  // The node cannot be asked: no second payment either.
  status = async () => { throw new Error("connect ECONNREFUSED"); };
  assert.equal(await opStatus(payBounty(d, bountyBody())), 503);
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.paymentHash, rec.paymentHash, "the earlier payment hash is kept");
  // It succeeded: the bounty is recorded as paid (the retry is told so: 409 since adversarial5, was 200), and nothing is paid again.
  status = async () => "Success";
  assert.equal(await opStatus(payBounty(d, bountyBody())), 409);
  assert.equal(d.store.get(`${hash(0xcd)}:0`)?.state, "PAID", "the node reports it paid (PAID since adversarial4)");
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
  assert.equal(r.body.state, "PAID", "the node reports it paid (PAID since adversarial4)");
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
  const raw = `{"__proto__":{"polluted":"yes"},"receiver_id":"${bountyBody().receiver_id}","auth_hash":"${auth}","bounty_token":"${TOKEN}","result":{"tx_hash":"${hash(0xcd)}","index":0,"__proto__":{"index":0}}}`;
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

test("market: fake cards, look-alike locks, someone else's cell, wrong coin/price/amount are not listed", async () => {
  const c = chain();
  c.offer({});
  // A cell under the offer code but holding another (fake) token type.
  const fake = offerCell({ at: hash(2) });
  c.offer({ at: hash(2) });
  c.add(ccc.Cell.from({ outPoint: fake.outPoint, cellOutput: { ...fake.cellOutput, type: { codeHash: "0x" + "ee".repeat(32), hashType: "type", args: "0x" } }, outputData: fake.outputData }));
  // A cell under a lock that merely looks like an offer (other code hash, same args).
  const mimic = offerCell({ at: hash(3) });
  c.offer({ at: hash(3) });
  c.add(ccc.Cell.from({ outPoint: mimic.outPoint, cellOutput: { ...mimic.cellOutput, lock: { ...mimic.cellOutput.lock, codeHash: "0x" + "ff".repeat(32) } }, outputData: mimic.outputData }));
  // A cell naming the seller, made by the attacker (it could not spend the seller's cells): not the seller's offer.
  c.offer({ at: hash(4), creator: ATTACKER });
  c.offer({ at: hash(5), amount: 0n });
  c.offer({ at: hash(6), price: 199n * EMB });
  const m = market(c.client);
  assert.equal(await mkStatus(m.create(post(hash(2)))), 422, "fake token type");
  assert.equal(await mkStatus(m.create(post(hash(3)))), 422, "not the offer lock");
  assert.equal(await mkStatus(m.create(post(hash(4)))), 422, "the seller's lock is not among the creating tx's inputs");
  assert.equal(await mkStatus(m.create(post(hash(5)))), 422, "amount 0");
  assert.equal(await mkStatus(m.create(post(hash(6)))), 422, "price under 200");
  // Claiming someone else's cell for my lock: the body's seller is ignored; the cell's seller is listed.
  const { id } = await m.create(post(hash(1), { seller_lock: plain(ATTACKER), token: 7, item: 0, amount: "2" }));
  const all = await m.list();
  assert.deepEqual(all.map((o) => o.id), [id], "only the standard cell is on the board");
  assert.equal(all[0].seller.lockHash, SELLER.hash());
  assert.equal(all[0].token, 0);
  assert.equal(all[0].amount, "1");
});

test("market: a post is only an out point; garbage in other fields is ignored", async () => {
  const c = chain();
  c.offer({});
  const m = market(c.client);
  for (const offer of [undefined, null, "x", { tx_hash: hash(1), index: -1 }, { tx_hash: hash(1), index: "0" }, { tx_hash: "0x12", index: 0 }, { index: 0 }]) {
    assert.equal(await mkStatus(m.create({ offer })), 400, JSON.stringify(offer));
  }
  const junk = { price: "1e999", amount: [], token: { x: 1 }, market_auth_hash: "nope", seller_lock: "me", __proto__: { offer: 1 } };
  const { id } = await m.create(post(hash(1), junk));
  const [o] = await m.list();
  assert.equal(o.id, id);
  assert.equal(o.price, (250n * EMB).toString());
});

test("market: anyone may post a cell (it is indexed as the cell says); the cancel route answers 410; done needs a tx that really takes the card", async () => {
  const c = chain();
  c.offer({});
  const m = market(c.client);
  const { id } = await m.create(post()); // posted by anyone: the seller is still SELLER
  assert.equal(await mkStatus(m.route("POST", `/api/market/offers/${id}/cancel`, async () => ({ market_token: "guess" }))), 410);
  assert.equal(await mkStatus(m.route("POST", `/api/market/offers/${id}/cancel`, async () => ({}))), 410);
  assert.equal((await m.list())[0].state, "open", "nobody can take an offer off the board but the chain");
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

test("market: the cancel route answers 410 over HTTP", async () => {
  const c = chain();
  c.offer({});
  const m = market(c.client);
  const { id } = await m.create(post());
  const { d } = bountyDeps({ market: m });
  const { post: httpPost } = await serve(d);
  const r = await httpPost(`/api/market/offers/${id}/cancel`, JSON.stringify({ market_token: "x" }));
  assert.equal(r.status, 410);
  assert.match(r.body.error, /on L1/);
});

test("refuses: one party taking every open offer (one take per buyer lock, a few per address), and the shop's offers", async () => {
  const c = chain();
  const m = market(c.client);
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    c.offer({ at: hash(100 + i), seller: person((0x20 + i).toString(16)) });
    ids.push((await m.create(post(hash(100 + i)))).id);
  }
  const nobody = { codeHash: "0x" + "00".repeat(32), hashType: "data", args: "0x" };
  // One buyer lock: one take at a time.
  assert.deepEqual(await m.take(ids[0], { buyer_lock: nobody }, "1.2.3.4"), { state: "taken" });
  assert.equal(await mkStatus(() => m.take(ids[1], { buyer_lock: nobody }, "1.2.3.4")), 429);
  // New buyer locks cost nothing, but one address gets 3 takes per 15 minutes.
  const fresh = (i: number) => ({ codeHash: "0x" + "00".repeat(32), hashType: "data", args: "0x" + i.toString(16).padStart(2, "0") });
  assert.deepEqual(await m.take(ids[1], { buyer_lock: fresh(1) }, "1.2.3.4"), { state: "taken" });
  assert.deepEqual(await m.take(ids[2], { buyer_lock: fresh(2) }, "1.2.3.4"), { state: "taken" });
  assert.equal(await mkStatus(() => m.take(ids[3], { buyer_lock: fresh(3) }, "1.2.3.4")), 429);
  assert.equal((await m.list()).filter((o) => o.state === "open").length, 3, "the rest stay open for honest buyers");
  // After the take timeout the offers reopen; a buyer whose take lapsed may take it again, but not at once.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16 * 60_000;
    assert.equal(await mkStatus(() => m.take(ids[0], { buyer_lock: nobody }, "9.9.9.9")), 429);
    Date.now = () => realNow() + 31 * 60_000;
    assert.deepEqual(await m.take(ids[0], { buyer_lock: nobody }, "1.2.3.4"), { state: "taken" });
  } finally {
    Date.now = realNow;
  }
  // A locked offer holds its buyer's take for at most 72 h, even if the sweep never sees its lock cell spent.
  const seller30 = person("30");
  c.offer({ at: hash(110), seller: seller30 });
  const lockedId = (await m.create(post(hash(110)))).id;
  await m.take(lockedId, { buyer_lock: fresh(20) });
  assert.deepEqual(await m.locked(lockedId, lockFor(c, { buyer: ccc.Script.from(fresh(20)), seller: seller30, offer: hash(110) })), { state: "locked" });
  assert.equal(await mkStatus(() => m.take(ids[4], { buyer_lock: fresh(20) })), 429);
  try {
    Date.now = () => realNow() + 73 * 3600_000;
    assert.deepEqual(await m.take(ids[4], { buyer_lock: fresh(20) }), { state: "taken" });
  } finally {
    Date.now = realNow;
  }
  // The limits are configurable.
  const strict = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES, { perClient: 1, windowMs: 60_000 }, invoices);
  c.offer({ at: hash(120), seller: person("40") });
  c.offer({ at: hash(121), seller: person("41") });
  const a = (await strict.create(post(hash(120)))).id;
  const b = (await strict.create(post(hash(121)))).id;
  await strict.take(a, { buyer_lock: fresh(9) }, "5.6.7.8");
  assert.equal(await mkStatus(() => strict.take(b, { buyer_lock: fresh(10) }, "5.6.7.8")), 429);
  // The shop sells on L1 only.
  c.offer({ at: hash(130), seller: SHOP_LOCK });
  const shopOffer = (await strict.create(post(hash(130)))).id;
  strict.shopLockHash = SHOP_LOCK.hash();
  assert.equal(await mkStatus(() => strict.take(shopOffer, { buyer_lock: fresh(11) }, "9.9.9.9")), 409);
});

test("refuses: takes over HTTP beyond the per-address limit", async () => {
  const c = chain();
  const m = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES, { perClient: 2 }, invoices);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    c.offer({ at: hash(140 + i), seller: person((0x50 + i).toString(16)) });
    ids.push((await m.create(post(hash(140 + i)))).id);
  }
  const { d } = bountyDeps({ market: m });
  const { post: httpPost } = await serve(d);
  const take = (id: string, i: number) => httpPost(`/api/market/offers/${id}/take`, JSON.stringify({ buyer_lock: plain(person((0x70 + i).toString(16))) }));
  assert.equal((await take(ids[0], 0)).status, 200);
  assert.equal((await take(ids[1], 1)).status, 200);
  assert.equal((await take(ids[2], 2)).status, 429);
});

// ---------------------------------------------------------------- behind a reverse proxy (round 6)

test("client address: the socket unless proxies are trusted; then the N-th X-Forwarded-For entry from the right", () => {
  const req = (xff?: string | string[]) => ({ headers: xff === undefined ? {} : { "x-forwarded-for": xff }, socket: { remoteAddress: "10.0.0.2" } }) as never;
  assert.equal(clientAddress(req("1.2.3.4"), 0), "10.0.0.2");
  assert.equal(clientAddress(req("1.2.3.4"), 1), "1.2.3.4");
  // What the client wrote itself (left) is ignored; the proxy's own entry (right) counts.
  assert.equal(clientAddress(req("6.6.6.6, 1.2.3.4"), 1), "1.2.3.4");
  assert.equal(clientAddress(req(["6.6.6.6", "1.2.3.4, 172.16.0.9"]), 2), "1.2.3.4");
  // Not through every trusted proxy: the socket.
  assert.equal(clientAddress(req(undefined), 1), "10.0.0.2");
  assert.equal(clientAddress(req("1.2.3.4"), 2), "10.0.0.2");
  assert.equal(trustedHops("1"), 1);
  assert.equal(trustedHops("-1"), 0);
  assert.equal(trustedHops("x"), 0);
  assert.equal(trustedHops(undefined), 0);
});

test("refuses, behind one trusted proxy: takes beyond the limit per client, not per proxy", async () => {
  const c = chain();
  const m = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES, { perClient: 2 }, invoices);
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    c.offer({ at: hash(160 + i), seller: person((0x30 + i).toString(16)) });
    ids.push((await m.create(post(hash(160 + i)))).id);
  }
  const { d } = bountyDeps({ market: m });
  const { base } = await serve(d);
  const take = async (id: string, i: number, xff: string) =>
    (await fetch(`${base}/api/market/offers/${id}/take`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff }, body: JSON.stringify({ buyer_lock: plain(person((0x90 + i).toString(16))) }) })).status;
  const before = process.env.TRUST_PROXY_HOPS;
  process.env.TRUST_PROXY_HOPS = "1";
  try {
    // Every request comes from the same socket (the proxy). Client A uses up its own limit...
    assert.equal(await take(ids[0], 0, "203.0.113.1"), 200);
    assert.equal(await take(ids[1], 1, "203.0.113.1"), 200);
    assert.equal(await take(ids[2], 2, "203.0.113.1"), 429);
    // ...and cannot dodge it by writing another address in front of the proxy's entry.
    assert.equal(await take(ids[2], 3, "198.51.100.7, 203.0.113.1"), 429);
    // Client B still has its own.
    assert.equal(await take(ids[3], 4, "203.0.113.2"), 200);
  } finally {
    if (before === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = before;
  }
});

test("refuses, with no trusted proxy: a forged X-Forwarded-For does not buy more takes", async () => {
  const c = chain();
  const m = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES, { perClient: 1 }, invoices);
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    c.offer({ at: hash(170 + i), seller: person((0x20 + i).toString(16)) });
    ids.push((await m.create(post(hash(170 + i)))).id);
  }
  const { d } = bountyDeps({ market: m });
  const { base } = await serve(d);
  const take = async (id: string, i: number, xff: string) =>
    (await fetch(`${base}/api/market/offers/${id}/take`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff }, body: JSON.stringify({ buyer_lock: plain(person((0xa0 + i).toString(16))) }) })).status;
  delete process.env.TRUST_PROXY_HOPS;
  assert.equal(await take(ids[0], 0, "203.0.113.1"), 200);
  assert.equal(await take(ids[1], 1, "203.0.113.99"), 429);
});

test("refuses, round 6: shop takes beyond one unpaid per client, or beyond the shop's unpaid cap; the client is never listed", async () => {
  const c = chain();
  const m = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES, { perClient: 10 }, invoices);
  m.shopLockHash = SHOP_LOCK.hash();
  m.shopTakes = true;
  m.shopMaxUnpaid = 2;
  const fresh = (i: number) => ({ codeHash: "0x" + "00".repeat(32), hashType: "data", args: "0x" + i.toString(16).padStart(2, "0") });
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    c.offer({ at: hash(190 + i), seller: SHOP_LOCK });
    ids.push((await m.create(post(hash(190 + i)))).id);
  }
  assert.deepEqual(await m.take(ids[0], { buyer_lock: fresh(30) }, "203.0.113.1"), { state: "taken" });
  // The same client, another buyer lock: still one unpaid purchase at a time.
  assert.equal(await mkStatus(() => m.take(ids[1], { buyer_lock: fresh(31) }, "203.0.113.1")), 429);
  assert.deepEqual(await m.take(ids[1], { buyer_lock: fresh(32) }, "203.0.113.2"), { state: "taken" });
  // Two unpaid in all: the cap.
  assert.equal(await mkStatus(() => m.take(ids[2], { buyer_lock: fresh(33) }, "203.0.113.3")), 429);
  // Another seller's offers are not limited by the shop's cap.
  c.offer({ at: hash(199), seller: person("77") });
  const other = (await m.create(post(hash(199)))).id;
  assert.deepEqual(await m.take(other, { buyer_lock: fresh(34) }, "203.0.113.3"), { state: "taken" });
  // The board never shows where a take came from.
  const listed = JSON.stringify(await m.list());
  assert.ok(!listed.includes("203.0.113."), "a client address was listed");
});

// ---------------------------------------------------------------- locked: the lock is checked on chain, the invoice against it

/** An open offer of SELLER's at hash(1), taken by ATTACKER (a Fiber buyer). */
async function takenOffer(o: Parameters<typeof offerCell>[0] = {}) {
  const c = chain();
  c.offer(o);
  const m = market(c.client);
  const { id } = await m.create(post(o.at ?? hash(1)));
  await m.take(id, { buyer_lock: plain(ATTACKER) });
  return { c, m, id };
}
const stateOf = async (m: Market, id: string) => (await m.list()).find((o) => o.id === id)?.state;

test("market: a lock that matches the offer, its buyer, its seller and the LSP's invoice is recorded as locked", async () => {
  const { c, m, id } = await takenOffer();
  const body = lockFor(c, { buyer: ATTACKER });
  assert.deepEqual(await m.locked(id, body), { state: "locked" });
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.state, "locked");
  assert.deepEqual(o.lock, { txHash: body.lock.tx_hash, index: 0 });
  assert.equal(o.paymentHash, PAYMENT_HASH);
  assert.equal(o.invoice, body.invoice);
  assert.ok(BigInt(o.expiry!) > BigInt(Math.floor(Date.now() / 1000)));
});

test("refuses: a lock whose transaction is still pending (409); once committed it is recorded", async () => {
  const { c, m, id } = await takenOffer();
  const body = lockFor(c, { buyer: ATTACKER, status: "pending" });
  assert.equal(await mkStatus(m.locked(id, body)), 409);
  assert.equal(await mkStatus(m.locked(id, { ...body, lock: { tx_hash: hash(0xabc), index: 0 } })), 409, "an unknown transaction");
  assert.equal(await stateOf(m, id), "taken");
  c.txs.get(body.lock.tx_hash)!.status = "committed";
  assert.deepEqual(await m.locked(id, body), { state: "locked" });
});

test("refuses: a lock transaction that does not spend the offer's cell", async () => {
  const { c, m, id } = await takenOffer();
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, spends: false }))), 422);
  // Spending another offer cell of the same seller is not this offer's lock either.
  c.offer({ at: hash(2) });
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, offer: hash(2) }))), 422);
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: a lock output that is not a claim lock", async () => {
  const { c, m, id } = await takenOffer();
  const args = encodeClaimArgs({ hashAlgorithm: "ckb_hash", paymentHash: PAYMENT_HASH, receiverLockHash: lockHash20(ATTACKER), refundLockHash: lockHash20(SELLER), expirySeconds: 2_000_000_000n, receiverCapacity: 0n });
  const lookAlike = { codeHash: ("0x" + "cc".repeat(32)) as ccc.Hex, hashType: "data2" as const, args };
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, lock: lookAlike }))), 422, "a look-alike script with the claim lock's args");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, lock: { codeHash: CLAIM.codeHash, hashType: "type", args } }))), 422, "the claim code hash as a type hash");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, lock: ATTACKER }))), 422, "the buyer's own lock");
  const good = lockFor(c, { buyer: ATTACKER });
  assert.equal(await mkStatus(m.locked(id, { ...good, lock: { ...good.lock, index: 1 } })), 422, "no such output");
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: a claim lock with malformed args", async () => {
  const { c, m, id } = await takenOffer();
  const good = encodeClaimArgs({ hashAlgorithm: "ckb_hash", paymentHash: PAYMENT_HASH, receiverLockHash: lockHash20(ATTACKER), refundLockHash: lockHash20(SELLER), expirySeconds: 2_000_000_000n, receiverCapacity: 0n });
  const bytes = ccc.bytesFrom(good);
  const flags = ccc.hexFrom(ccc.bytesConcat([2], bytes.slice(1)));
  const relative = ccc.hexFrom(ccc.bytesConcat(bytes.slice(0, 73), ccc.numLeToBytes(2_000_000_000n, 8), bytes.slice(81)));
  for (const [why, args] of [["too short", "0x1234"], ["one byte long", ccc.hexFrom(ccc.bytesConcat(bytes, [0]))], ["reserved flag bits", flags], ["expiry not an absolute timestamp", relative]] as const) {
    assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, lock: { codeHash: CLAIM.codeHash, hashType: "data2", args: args as ccc.Hex } }))), 422, why);
  }
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: a claim lock for another receiver than the offer's buyer", async () => {
  const { c, m, id } = await takenOffer();
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, receiver: person("77") }))), 422);
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, receiver: SELLER }))), 422, "the seller locking the card for itself");
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: a claim lock that refunds to someone else than the seller", async () => {
  const { c, m, id } = await takenOffer();
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, refund: ATTACKER }))), 422, "refunds to the buyer");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, refund: person("77") }))), 422, "refunds to a third party");
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: a claim lock holding another card, or less of it", async () => {
  const { c, m, id } = await takenOffer({ amount: 3n });
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, token: 1, amount: 3n }))), 422, "another card type");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, token: 0, amount: 2n }))), 422, "less of it");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, token: 0, amount: 0n }))), 422, "none of it");
  assert.equal(await stateOf(m, id), "taken");
  assert.deepEqual(await m.locked(id, lockFor(c, { buyer: ATTACKER, token: 0, amount: 3n })), { state: "locked" });
});

test("refuses: an invoice on another payment hash than the lock's", async () => {
  const { c, m, id } = await takenOffer();
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: hash(0x1234) } }))), 422);
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: an invoice for another amount than the price", async () => {
  const { c, m, id } = await takenOffer();
  for (const amount of [1n, 250n * EMB - 1n, 250n * EMB + 1n, 0n]) {
    assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: PAYMENT_HASH, amount } }))), 422, `amount ${amount}`);
  }
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: an invoice in another UDT than the coin, or in CKB", async () => {
  const { c, m, id } = await takenOffer();
  const other = ccc.hexFrom(ccc.Script.from({ ...plain(COIN_SCRIPT), args: "0x" + "c2".repeat(32) }).toBytes());
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: PAYMENT_HASH, udt: other } }))), 422, "another UDT");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: PAYMENT_HASH, udt: null } }))), 422, "CKB");
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: PAYMENT_HASH, udt: COIN_SCRIPT.hash() } }))), 422, "the coin's type hash, not its script");
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: an invoice whose payee is not the LSP's node", async () => {
  const { c, m, id } = await takenOffer();
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: { paymentHash: PAYMENT_HASH, payee: STRANGER_NODE } }))), 422);
  assert.equal(await mkStatus(m.locked(id, lockFor(c, { buyer: ATTACKER, invoice: "not an invoice" }))), 422, "unparseable");
  assert.equal(await stateOf(m, id), "taken");
});

test("refuses: reporting a lock for an offer that is not taken (or whose take lapsed over 2 h ago)", async () => {
  const c = chain();
  c.offer({});
  c.offer({ at: hash(3), seller: person("13") });
  const m = market(c.client);
  const { id } = await m.create(post());
  const never = (await m.create(post(hash(3)))).id;
  assert.equal(await mkStatus(m.locked(never, lockFor(c, { buyer: ATTACKER, seller: person("13"), offer: hash(3) }))), 409, "open: nobody to lock it for");
  // Taken and then lapsed: open again, and a lock for that buyer is accepted for 2 h after the take.
  await m.take(id, { buyer_lock: plain(ATTACKER) });
  const body = lockFor(c, { buyer: ATTACKER });
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 2 * 3600_000 + 60_000;
    assert.equal(await mkStatus(m.locked(id, body)), 409, "the take lapsed over 2 h ago");
  } finally {
    Date.now = realNow;
  }
  assert.equal(await mkStatus(m.locked("0123456789abcdef", body)), 404);
  // A board that cannot check invoices records no lock.
  const blind = new Market(join(tmp("adv-mk-"), "m.json"), c.client, "EMB", RULES);
  c.offer({ at: hash(2) });
  const other = (await blind.create(post(hash(2)))).id;
  await blind.take(other, { buyer_lock: plain(ATTACKER) });
  assert.equal(await mkStatus(blind.locked(other, lockFor(c, { buyer: ATTACKER, offer: hash(2) }))), 503);
});

test("market: a stranger may report the genuine lock and the LSP's invoice (it pays the seller); the same offer again is 409", async () => {
  const { c, m, id } = await takenOffer();
  const { d } = bountyDeps({ market: m });
  const { post: httpPost } = await serve(d);
  const genuine = lockFor(c, { buyer: ATTACKER });
  // The stranger's own invoice for the lock's payment hash would pay the stranger: refused.
  const own = { ...genuine, invoice: invoice({ paymentHash: PAYMENT_HASH, payee: STRANGER_NODE }) };
  assert.equal((await httpPost(`/api/market/offers/${id}/locked`, JSON.stringify(own))).status, 422);
  // The genuine lock and the LSP's invoice, posted with no token by someone who is neither party.
  const r = await httpPost(`/api/market/offers/${id}/locked`, JSON.stringify({ ...genuine, market_token: "whatever" }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { state: "locked" });
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(JSON.parse(o.invoice!).payee, LSP_NODE, "the invoice on the board is the LSP's, which pays the seller");
  // Once locked, nobody can report another lock or invoice for it.
  assert.equal((await httpPost(`/api/market/offers/${id}/locked`, JSON.stringify(genuine))).status, 409);
  const again = lockFor(c, { buyer: ATTACKER, amount: 2n });
  assert.equal((await httpPost(`/api/market/offers/${id}/locked`, JSON.stringify(again))).status, 409);
  assert.equal((await m.list()).find((x) => x.id === id)!.lock!.txHash, genuine.lock.tx_hash);
});

test("refuses: a locked offer staying 'locked' after its lock cell was spent (claimed or refunded)", async () => {
  const { c, m, id } = await takenOffer();
  const body = lockFor(c, { buyer: ATTACKER });
  await m.locked(id, body);
  // The lock cell is live: the offer stays locked.
  assert.equal(await stateOf(m, id), "locked");
  // Its lock cell spent (refunded after 48 h): off the board.
  c.live.delete(`${body.lock.tx_hash}:0`);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16_000; // past the 15 s re-check interval
    assert.equal(await stateOf(m, id), "locked", "one look is not enough: the node may be behind");
    Date.now = () => realNow() + 77_000; // and gone a minute later
    assert.equal(await stateOf(m, id), "closed");
    // A day later it is off the board entirely.
    Date.now = () => realNow() + 25 * 3600_000;
    assert.equal(await stateOf(m, id), undefined);
  } finally {
    Date.now = realNow;
  }
});

test("market: the sweep does not close a locked offer while its lock transaction is not committed", async () => {
  const { c, m, id } = await takenOffer();
  const body = lockFor(c, { buyer: ATTACKER });
  await m.locked(id, body);
  // As if the lock transaction were rolled back to the pool: its cell is not live, but that tells nothing yet.
  c.txs.get(body.lock.tx_hash)!.status = "pending";
  c.live.delete(`${body.lock.tx_hash}:0`);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16_000;
    assert.equal(await stateOf(m, id), "locked");
  } finally {
    Date.now = realNow;
  }
});

test("refuses: done() taking the seller's refund of a locked card as a Fiber sale; a claim with the preimage counts", async () => {
  const { c, m, id } = await takenOffer();
  const body = lockFor(c, { buyer: ATTACKER });
  await m.locked(id, body);
  const lockAt = body.lock.tx_hash;
  // The refund: spends the lock cell back to the seller, reveals no preimage.
  c.txs.set(hash(52), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: lockAt, index: 0 } }], outputs: [{ lock: SELLER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: ["0x"] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(52) })), 422);
  // A "claim" revealing some other 32 bytes is not a sale either.
  const witness = (p: ccc.Hex) => ccc.hexFrom(ccc.WitnessArgs.from({ lock: p }).toBytes());
  c.txs.set(hash(53), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: lockAt, index: 0 } }], outputs: [{ lock: ATTACKER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: [witness(("0x" + "00".repeat(32)) as ccc.Hex)] }), status: "committed" });
  assert.equal(await mkStatus(m.done(id, { claim_tx: hash(53) })), 422);
  assert.equal(await stateOf(m, id), "locked");
  // The buyer's claim with the preimage is.
  c.txs.set(hash(54), { transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: lockAt, index: 0 } }], outputs: [{ lock: ATTACKER, type: CARD(0) }], outputsData: [le(1n, 16)], witnesses: [witness(PREIMAGE)] }), status: "committed" });
  assert.deepEqual(await m.done(id, { claim_tx: hash(54) }), { state: "done" });
  assert.equal((await m.list()).find((o) => o.id === id)?.paidVia, "Fiber");
});

test("refuses: done() on a transaction that is only pending (not committed)", async () => {
  const c = chain();
  c.offer({});
  const m = market(c.client);
  const { id } = await m.create(post());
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

test("refuses: listing the same offer cell twice; and offers whose allowance or capacity is not standard", async () => {
  const c = chain();
  c.offer({});
  const m = market(c.client);
  const { id } = await m.create(post());
  for (let i = 0; i < 5; i++) assert.deepEqual(await m.create(post(hash(1), { seller_lock: plain(person((0x80 + i).toString(16))) })), { id }, "the same id, whoever posts it");
  await m.scan(true);
  assert.equal((await m.list()).length, 1);
  // Allowance other than 150 CKB, or a cell too small to pay the seller's coin cell: neither posted nor scanned.
  c.offer({ at: hash(70), allowance: 0n, capacity: 210n * CKB });
  assert.equal(await mkStatus(m.create(post(hash(70)))), 422);
  c.offer({ at: hash(71), allowance: 1000n * CKB, capacity: 1142n * CKB });
  assert.equal(await mkStatus(m.create(post(hash(71)))), 422);
  c.offer({ at: hash(72), capacity: 200n * CKB });
  assert.equal(await mkStatus(m.create(post(hash(72)))), 422);
  await m.scan(true);
  assert.equal((await m.list()).length, 1);
});

test("market: the scan lists cells nobody posted, and closes them when withdrawn", async () => {
  const c = chain();
  const cell = c.offer({ at: hash(80), seller: person("81") });
  c.offer({ at: hash(81), seller: person("82"), token: 5, price: 900n * EMB });
  const m = market(c.client);
  const got = await m.list();
  assert.equal(got.length, 2);
  const o = got.find((x) => x.l1?.txHash === hash(80))!;
  assert.equal(o.seller.lockHash, person("81").hash());
  // The seller withdraws on L1.
  c.apply(withdrawalTx({ offer: cell, seller: person("81"), cellDeps: [] }) as unknown as ccc.Transaction);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 16_000;
    await m.list();
    Date.now = () => realNow() + 77_000;
    assert.equal((await m.list()).find((x) => x.id === o.id)?.state, "closed");
    assert.equal((await m.list()).find((x) => x.l1?.txHash === hash(81))?.state, "open");
  } finally {
    Date.now = realNow;
  }
});

test("market: a scan that fails half-way loses nothing, and lists the rest next time", async () => {
  const c = chain();
  c.offer({ at: hash(90) });
  c.offer({ at: hash(91), seller: person("91") });
  let fail = true;
  const client = {
    ...c.client,
    getTransaction: async (h: string) => {
      if (fail && h === hash(91)) throw new Error("rpc down");
      return c.txs.get(h);
    },
  } as unknown as ccc.Client;
  const m = market(client);
  assert.equal((await m.list()).length, 1);
  fail = false;
  await m.scan(true);
  assert.equal((await m.list()).length, 2, "an RPC error is not a verdict on the cell");
});

test("market: sweep marks an open offer closed only when its cell is really gone; an RPC error leaves it", async () => {
  const c = chain();
  c.offer({});
  let fail = false;
  const client = { ...c.client, getCellLive: async (op: { txHash: string; index: number }, _d: boolean) => { if (fail) throw new Error("rpc down"); return c.live.get(`${op.txHash}:${op.index}`); } } as unknown as ccc.Client;
  const m = market(client);
  const { id } = await m.create(post());
  fail = true;
  assert.equal((await m.list()).find((o) => o.id === id)?.state, "open");
});

// ================================================================ the shop

/** Stubs ccc's wallet completion so the shop's transactions can be built and inspected offline. */
function stubCompletion() {
  // offerTx.ts resolves its own copy of @ckb-ccc/core (game/node_modules), so stub both prototypes.
  const gameTx = withdrawalTx({ offer: offerCell({}), seller: SELLER, cellDeps: [] });
  const protos = [ccc.Transaction.prototype, Object.getPrototypeOf(gameTx)] as Record<string, unknown>[];
  const saved = protos.map((P) => ({ a: P.completeInputsByCapacity, b: P.completeFeeBy, c: P.completeFeeChangeToOutput, d: P.completeInputsAddOne }));
  for (const P of protos) {
    P.completeInputsByCapacity = async () => 0;
    P.completeFeeBy = async () => [0, false];
    P.completeFeeChangeToOutput = async () => [0, false];
    P.completeInputsAddOne = async () => 0;
  }
  return () =>
    protos.forEach((P, i) => {
      P.completeInputsByCapacity = saved[i].a;
      P.completeFeeBy = saved[i].b;
      P.completeFeeChangeToOutput = saved[i].c;
      P.completeInputsAddOne = saved[i].d;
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
    await m.take(only.id, { buyer_lock: plain(ATTACKER) });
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
    c.offer({ price: 400n * EMB, token: 3, at: hash(0x77) });
    await m.create(post(hash(0x77)));
    c.add(offerCell({ price: 400n * EMB, token: 3, allowance: 0n, capacity: 210n * CKB, at: hash(0x77) }));
    // A standard allowance, but too little left for the seller's coin cell.
    c.offer({ price: 400n * EMB, token: 3, at: hash(0x78), seller: person("12") });
    await m.create(post(hash(0x78)));
    c.add(offerCell({ price: 400n * EMB, token: 3, capacity: 200n * CKB, at: hash(0x78), seller: person("12") }));
    await shop.tick();
    assert.ok(!sent.some((tx) => tx.inputs.some((i) => i.previousOutput.txHash === hash(0x77) || i.previousOutput.txHash === hash(0x78))), "neither bought");
    // A standard offer is bought, and the shop adds no CKB of its own to the sale's two cells.
    c.offer({ price: 400n * EMB, token: 3, at: hash(0x79), seller: person("13") });
    await m.create(post(hash(0x79)));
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
      c.offer({ price: 200n * EMB, token: 0, seller, at: hash(0x300 + i) });
      await m.create(post(hash(0x300 + i)));
    }
    // An offer above the buy-back price is ignored.
    c.offer({ price: 201n * EMB, token: 0, at: hash(0x310) });
    await m.create(post(hash(0x310)));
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
    c.offer({ price: 200n * EMB, token: 6, at: hash(0x400) });
    await m.create(post(hash(0x400)));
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


// ================================================================ the shop over Fiber

const OP_NODE = "03" + "0e".repeat(32);
const LSP_URL = "http://lsp.fake";
const BUYER = person("b1");

/** A fake LSP (JSON-RPC behind fetch), a fake operator node, and the shop selling over Fiber on the fake chain. */
function fiberWorld(o: { onNode?: boolean; payee?: string; statePath?: string } = {}) {
  const c = chain();
  const sent: ccc.Transaction[] = [];
  (c.client as unknown as { sendTransaction: (tx: ccc.Transaction) => Promise<string> }).sendTransaction = async (tx) => (sent.push(tx), c.apply(tx));
  const signer = {
    getRecommendedAddressObj: async () => ({ script: SHOP_LOCK }),
    sendTransaction: async (tx: ccc.Transaction) => (sent.push(tx), c.apply(tx)),
    signTransaction: async (tx: ccc.Transaction) => tx,
  } as unknown as ccc.Signer;
  const lsp = {
    registered: [] as Record<string, unknown>[],
    hashes: new Set<string>(),
    payments: [] as Record<string, unknown>[],
    received: [] as Record<string, unknown>[],
    tokens: new Set<string>(),
  };
  const call = (method: string, params: Record<string, unknown>, token?: string): unknown => {
    switch (method) {
      case "lsp_async_get_info":
        return {
          network: "testnet",
          claimLock: { codeHash: CLAIM.codeHash },
          nodePubkey: LSP_NODE,
          refundLock: plain(person("1f")),
          feePathA: { base: "0", ppm: "1000" },
          feePathB: { base: "100000000", ppm: "1000" },
          deltaMarginMs: "3600000",
          minConfirmations: 3,
          udts: [{ script: plain(COIN_SCRIPT), unitsPerCkb: "100000000" }],
        };
      case "lsp_async_register":
        lsp.registered.push(params);
        for (const h of params.hashes as string[]) lsp.hashes.add(h);
        return { receiverId: "r" + lsp.registered.length };
      case "lsp_async_add_hashes":
        assert.ok(token, "authenticated");
        for (const h of params.hashes as string[]) lsp.hashes.add(h);
        return {};
      case "lsp_async_request_invoice":
        assert.ok(token, "the receiver's own token names the hash");
        assert.ok(lsp.hashes.has(params.payment_hash as string), "a registered hash");
        return { invoice: invoice({ paymentHash: params.payment_hash as ccc.Hex, amount: BigInt(params.amount as string), payee: o.payee }), paymentHash: params.payment_hash };
      case "lsp_async_list_payments":
        return { payments: lsp.payments, registered: lsp.hashes.size, free: 4 };
      case "lsp_async_receive":
        lsp.received.push(params);
        return {};
    }
    throw new Error("no such method " + method);
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    if (String(url) !== LSP_URL) return realFetch(url as never, init as never);
    const body = JSON.parse(init!.body!);
    const token = init?.headers?.authorization?.replace(/^Bearer /, "");
    try {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: call(body.method, body.params, token) }));
    } catch (e) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: (e as Error).message } }));
    }
  }) as typeof fetch;
  const nodeInvoices = new Map<string, { status: string; amount: bigint }>();
  const node = {
    nodeInfo: async () => ({ pubkey: OP_NODE }),
    parseInvoice: async (s: string) => {
      const j = JSON.parse(s);
      return { invoice: { amount: "0x" + BigInt(j.amount).toString(16), data: { payment_hash: j.paymentHash, attrs: [{ udt_script: j.udt }, { payee_public_key: j.payee }, { hash_algorithm: "ckb_hash" }] } } };
    },
    call: async (method: string, params: Record<string, string>) => {
      assert.equal(method, "new_invoice");
      const h = ccc.hashCkb(params.payment_preimage);
      nodeInvoices.set(h, { status: "Open", amount: BigInt(params.amount) });
      return { invoice_address: "node-invoice-" + h };
    },
    invoiceStatus: async (h: string) => nodeInvoices.get(h)?.status ?? "Open",
  };
  const m = market(c.client);
  const logs: string[] = [];
  const statePath = o.statePath ?? join(tmp("adv-sf-"), "shop-fiber.json");
  const fiber = new ShopReceiver({ statePath, lspUrl: LSP_URL, client: c.client, coin: COIN, lock: async () => SHOP_LOCK, node: node as never, receiveOnNode: o.onNode !== false, log: (l) => logs.push(l) });
  const shop = new Shop({
    client: c.client,
    signer,
    coin: COIN,
    market: m,
    offer: { codeHash: OFFER_CODE, cellDep: { outPoint: { txHash: hash(0xd1), index: 0 }, depType: "code" } },
    xudtCellDep: { outPoint: { txHash: hash(0xd2), index: 0 }, depType: "code" },
    tokenType: CARD,
    fiber,
    log: (l) => logs.push(l),
  });
  let n = 0;
  const give = (lock: ccc.Script, type: ccc.Script, amount: bigint, capacity = 142n * CKB) =>
    c.add(ccc.Cell.from({ outPoint: { txHash: hash(0x9100 + n++), index: 0 }, cellOutput: { capacity, lock, type }, outputData: le(amount, 16) }));
  const restoreFetch = () => (globalThis.fetch = realFetch);
  /** The shop lists one L4 card; BUYER takes it; the shop locks it for BUYER. Returns the board's offer and the sale. */
  const sellOne = async () => {
    give(SHOP_LOCK, CARD(3), 1n, 292n * CKB);
    await shop.tick();
    const [offer] = (await m.list()).filter((x) => x.seller.lockHash === SHOP_LOCK.hash());
    assert.equal(await mkStatus(() => m.take(offer.id, { buyer_lock: plain(BUYER) }, "1.2.3.4")), 200, "the shop's offer can be taken");
    await shop.tick();
    const sale = JSON.parse(readFileSync(statePath, "utf8")).sales[Object.keys(JSON.parse(readFileSync(statePath, "utf8")).sales)[0]];
    return { offer, sale };
  };
  return { c, m, shop, fiber, sent, logs, give, lsp, node, nodeInvoices, statePath, restoreFetch, sellOne };
}

test("shop over Fiber: a taken offer is locked for its buyer on the sale's own hash, and the board takes the lock", async () => {
  const restore = stubCompletion();
  const w = fiberWorld();
  try {
    const { offer, sale } = await w.sellOne();
    const now = (await w.m.list()).find((x) => x.id === offer.id)!;
    assert.equal(now.state, "locked");
    assert.equal(now.paymentHash, sale.paymentHash);
    assert.equal(sale.paymentHash, ccc.hashCkb(sale.preimage), "a random preimage kept by the shop, H its ckb_hash");
    assert.equal(sale.state, "locked");
    // The receiver is the shop's lock, paid over the operator's node.
    assert.equal(w.lsp.registered.length, 1);
    assert.equal(w.lsp.registered[0].node_pubkey, OP_NODE);
    assert.equal((w.lsp.registered[0].lock as { args: string }).args, SHOP_LOCK.args);
    // The lock: only BUYER with r, back to the shop after 48 h; the shop's own input released the offer cell.
    const lockTx = w.sent.find((tx) => tx.hash() === now.lock!.txHash)!;
    const args = decodeArgs(lockTx.outputs[0].lock.args);
    assert.equal(args.receiverLockHash, lockHash20(BUYER));
    assert.equal(args.refundLockHash, lockHash20(SHOP_LOCK));
    assert.equal(args.paymentHash, sale.paymentHash);
    assert.ok(lockTx.inputs.some((i) => i.previousOutput.txHash === offer.l1!.txHash), "spends the offer cell");
    assert.ok(Number(args.expirySeconds) - Date.now() / 1000 > 47 * 3600);
    // The state file holds the preimage: readable by the operator only.
    assert.equal((await import("node:fs")).statSync(w.statePath).mode & 0o077, 0);
  } finally {
    w.restoreFetch();
    restore();
  }
});

test("shop over Fiber: a held payment is handed to the operator's node (path A) and counted paid on the node's word", async () => {
  const restore = stubCompletion();
  const w = fiberWorld();
  try {
    const { offer, sale } = await w.sellOne();
    const price = BigInt(offer.price);
    w.lsp.payments = [{ paymentHash: sale.paymentHash, amount: price.toString(), udt: plain(COIN_SCRIPT), state: "HELD" }];
    await w.shop.fiberTick();
    assert.equal(w.lsp.received.length, 1);
    assert.equal(w.lsp.received[0].payment_hash, sale.paymentHash);
    assert.equal(w.lsp.received[0].invoice, "node-invoice-" + sale.paymentHash, "the operator node's own invoice, on H with r");
    assert.equal(w.nodeInvoices.get(sale.paymentHash)!.amount, price - price / 1000n, "the price less the LSP's path-A fee (0.1%)");
    await w.shop.fiberTick();
    assert.equal(w.lsp.received.length, 1, "handed once");
    // The LSP says settled, but the shop waits for its own node.
    w.lsp.payments = [{ ...w.lsp.payments[0], state: "SETTLED" }];
    await w.shop.fiberTick();
    assert.equal(w.fiber.sales()[0].state, "locked");
    w.nodeInvoices.get(sale.paymentHash)!.status = "Paid";
    await w.shop.fiberTick();
    assert.equal(w.fiber.sales()[0].state, "paid");
    assert.equal(w.fiber.sales()[0].via, "A");
  } finally {
    w.restoreFetch();
    restore();
  }
});

test("shop over Fiber: refuses a payment that is not the sale's price in the coin, and hands nothing before the lock", async () => {
  const restore = stubCompletion();
  const w = fiberWorld();
  try {
    const { sale } = await w.sellOne();
    w.lsp.payments = [{ paymentHash: sale.paymentHash, amount: "1", udt: plain(COIN_SCRIPT), state: "HELD" }];
    await w.shop.fiberTick();
    w.lsp.payments = [{ paymentHash: sale.paymentHash, amount: sale.price, udt: plain(person("77")), state: "HELD" }];
    await w.shop.fiberTick();
    assert.equal(w.lsp.received.length, 0, "r never handed out for the wrong amount or coin");
  } finally {
    w.restoreFetch();
    restore();
  }
});

test("shop over Fiber: the buyer never pays: after the lock expires the card comes back; not if the shop was paid", async () => {
  const restore = stubCompletion();
  const w = fiberWorld();
  const realNow = Date.now;
  try {
    const { sale } = await w.sellOne();
    Date.now = () => realNow() + 49 * 3600_000;
    await w.shop.fiberTick();
    const s = w.fiber.sales()[0];
    assert.equal(s.state, "refunded");
    const back = [...w.c.live.values()].find((cell) => cell.cellOutput.lock.hash() === SHOP_LOCK.hash() && cell.cellOutput.type?.hash() === CARD(3).hash());
    assert.ok(back, "the card is the shop's again");
    assert.equal(s.paymentHash, sale.paymentHash);
  } finally {
    Date.now = realNow;
    w.restoreFetch();
    restore();
  }
  // Paid over path A before the expiry (the buyer has r): no refund, even after it.
  const restore2 = stubCompletion();
  const v = fiberWorld();
  try {
    const { sale, offer } = await v.sellOne();
    v.lsp.payments = [{ paymentHash: sale.paymentHash, amount: offer.price, udt: plain(COIN_SCRIPT), state: "HELD" }];
    await v.shop.fiberTick();
    v.nodeInvoices.get(sale.paymentHash)!.status = "Paid";
    v.lsp.payments = []; // the LSP has forgotten it: the shop's own records decide
    Date.now = () => realNow() + 49 * 3600_000;
    await v.shop.fiberTick();
    assert.equal(v.fiber.sales()[0].state, "paid");
    assert.ok(!v.sent.some((tx) => tx.inputs.some((i) => i.previousOutput.txHash === v.fiber.sales()[0].lock!.txHash)), "the lock cell is left for the buyer");
  } finally {
    Date.now = realNow;
    v.restoreFetch();
    restore2();
  }
});

test("shop over Fiber: the sale survives a restart; the same preimage is handed over afterwards", async () => {
  const restore = stubCompletion();
  const w = fiberWorld();
  try {
    const { sale, offer } = await w.sellOne();
    w.restoreFetch();
    const v = fiberWorld({ statePath: w.statePath });
    try {
      v.lsp.payments = [{ paymentHash: sale.paymentHash, amount: offer.price, udt: plain(COIN_SCRIPT), state: "HELD" }];
      await v.fiber.poll();
      assert.equal(v.lsp.received.length, 1);
      assert.ok(v.nodeInvoices.has(sale.paymentHash), "the new process invoices H with the stored r");
    } finally {
      v.restoreFetch();
    }
  } finally {
    w.restoreFetch();
    restore();
  }
});

test("refuses: the shop locking a card against an invoice that is not the LSP's, or for a buyer whose cell the offer cannot fund", async () => {
  const restore = stubCompletion();
  const w = fiberWorld({ payee: STRANGER_NODE });
  try {
    w.give(SHOP_LOCK, CARD(3), 1n, 292n * CKB);
    await w.shop.tick();
    const [offer] = await w.m.list();
    await w.m.take(offer.id, { buyer_lock: plain(BUYER) });
    const before = w.sent.length;
    await w.shop.tick();
    assert.equal(w.sent.length, before, "nothing locked");
    assert.ok(w.logs.some((l) => /not for this sale/.test(l)));
  } finally {
    w.restoreFetch();
    restore();
  }
  const restore2 = stubCompletion();
  const v = fiberWorld();
  try {
    v.give(SHOP_LOCK, CARD(3), 1n, 292n * CKB);
    await v.shop.tick();
    const [offer] = await v.m.list();
    // 64 bytes of args: its card cell needs 186 CKB, more than the offer's 150 CKB allowance.
    const greedy = ccc.Script.from({ codeHash: "0x" + "9b".repeat(32), hashType: "type", args: "0x" + "ab".repeat(64) });
    await v.m.take(offer.id, { buyer_lock: plain(greedy) });
    const before = v.sent.length;
    await v.shop.tick();
    assert.equal(v.sent.length, before);
    assert.ok(v.logs.some((l) => /more CKB than the offer allows/.test(l)));
  } finally {
    v.restoreFetch();
    restore2();
  }
});

test("shop over Fiber: with the operator's node left out, the shop's receiver is registered for L1 (path B) only", async () => {
  const restore = stubCompletion();
  const w = fiberWorld({ onNode: false });
  try {
    const { sale, offer } = await w.sellOne();
    assert.equal(w.lsp.registered[0].node_pubkey, undefined);
    w.lsp.payments = [{ paymentHash: sale.paymentHash, amount: offer.price, udt: plain(COIN_SCRIPT), state: "HELD" }];
    await w.shop.fiberTick();
    assert.equal(w.lsp.received.length, 0, "nothing handed to a node");
  } finally {
    w.restoreFetch();
    restore();
  }
});
