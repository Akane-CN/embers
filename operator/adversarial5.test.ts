// Fifth adversarial round against the operator: the round-4 bounty states (SENDING / SENT / PAID /
// FAILED) and their reconciliation, the 5-attempt cap, and the board's reorg rule as it behaves
// behind a real ccc client (whose cache answers for transactions the node no longer knows).
// npx tsx --test operator/adversarial5.test.ts
//
// Each "refuses: ..." test shows an attack (or failure) that is turned away, with a control for the
// honest path. They were written as "VULN: ..." tests that asserted the bad outcome, then fixed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ccc, encodeClaimArgs, type Hex } from "fiber-claim-cell";
import { ALLOWANCE, offerLock, tokenCellCapacity } from "../game/src/chain/offerTx.js";
import { DEFAULT_POLICY, receiverIdFor } from "./bounty.js";
import { Market, MarketError, type InvoiceCheck } from "./market.js";
import { createOperatorServer, OperatorError, payBounty, PaymentUnknown, reconcileBounty, reconcileBounties, SENDING_GRACE_MS, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";
import { Shop } from "./shop.js";
import { BOUNTY_TAG } from "./verify.js";

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const advance = (ms: number) => void (skew += ms);
after(() => void (Date.now = realNow));

const EMB = 100_000_000n;
const CKB = 100_000_000n;
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
const le = (n: bigint, w = 16) => ccc.hexFrom(ccc.numLeToBytes(n, w));
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const person = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const COIN_SCRIPT = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const COIN = { name: "EMB", decimals: 8, script: COIN_SCRIPT, cellDeps: [] as ccc.CellDepLike[] };
const COIN_UDT = ccc.hexFrom(COIN_SCRIPT.toBytes());
const LSP_NODE = "02" + "1a".repeat(32);
const opStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : `non-OperatorError ${(e as Error).message}`));
const mkStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof MarketError ? e.status : `non-MarketError ${(e as Error).message}`));

// ================================================================ bounties

const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
const PLAYER = person("c0");
const PLAYER_RESULT = RESULT.slice(0, 6) + PLAYER.hash().slice(2) + RESULT.slice(70);
const TOKEN = "7e".repeat(32);
const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;

/**
 * The operator against a fake chain (every tx hash is a cleared run of PLAYER that commits to TOKEN),
 * a fake LSP (an honest invoice per request) and a fake node whose payments the test drives:
 * pay() starts a payment ("Inflight"), as fnn's send_payment does, and `node` sets how it ends.
 */
function bountyWorld(overrides: Partial<OperatorDeps> = {}, statePath = join(tmp("adv5-op-"), "s.json"), hashBase = 0x1000) {
  const input = ccc.Cell.from({ outPoint: { txHash: hash(0xe0), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: PLAYER }, outputData: "0x" });
  // The payment hashes this close commits to: hash(hashBase + 1), … — the k-th payment is on hash(hashBase + k), as each payment burns one.
  const committed = Array.from({ length: 8 }, (_, i) => hash(hashBase + 1 + i));
  const commit = ccc.bytesConcat(BOUNTY_TAG, createHash("sha256").update(TOKEN).digest(), ...committed);
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: input.outPoint }],
    outputs: [{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }],
    outputsData: [PLAYER_RESULT],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ outputType: commit }).toBytes())],
  });
  const client = {
    getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }),
    getCell: async () => input,
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  const node = new Map<string, string>();
  const requested: string[] = [];
  const paid: string[] = [];
  let k = 0;
  const d: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(statePath),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount, _d, _u, h) => {
      k++;
      requested.push(id);
      return { invoice: JSON.stringify({ paymentHash: h, amount: amount.toString(), receiver: id }), paymentHash: h };
    },
    parseInvoice: async (inv) => {
      const j = JSON.parse(inv);
      return { paymentHash: j.paymentHash, amount: BigInt(j.amount), udt: COIN_UDT, payee: LSP_NODE };
    },
    lspNode: async () => LSP_NODE,
    pay: async (inv) => {
      const h = JSON.parse(inv).paymentHash as string;
      paid.push(h);
      node.set(h, "Inflight");
      return h;
    },
    paymentStatus: async (h) => {
      const s = node.get(h);
      if (!s) throw new PaymentUnknown("Payment session not found");
      return s;
    },
    operatorNode: async () => "02" + "00".repeat(32),
    ...overrides,
  };
  return { d, node, paid, requested, statePath };
}
const body = (tx = hash(0xcd), o: { token?: string } = {}) => ({
  receiver_id: receiverIdFor(PLAYER.hash(), auth),
  auth_hash: auth,
  bounty_token: o.token ?? TOKEN,
  result: { tx_hash: tx, index: 0 },
});

const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));
async function serve(d: OperatorDeps) {
  const server = createOperatorServer(d);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}


const K = `${hash(0xcd)}:0`;

test("refuses: pay() throwing before the node has registered the payment (a timeout while fnn is busy; the request is still queued there) marking the bounty FAILED at once, so that the player's immediate retry pays a second invoice and both land; control: the record stays SENDING on its hash, the retry waits, the queued payment settles it PAID, and a payment that never reached the node is paid again once, after 10 minutes", async () => {
  const w = bountyWorld();
  let landLate: (() => void) | undefined;
  const started: string[] = [];
  let first = true;
  w.d.pay = async (inv) => {
    const h = JSON.parse(inv).paymentHash as string;
    if (first) {
      first = false;
      // The RPC reached the node, which will start the payment a little later; the client gave up.
      landLate = () => (started.push(h), w.node.set(h, "Inflight"));
      throw new Error("fetch failed: UND_ERR_HEADERS_TIMEOUT");
    }
    started.push(h);
    w.node.set(h, "Inflight");
    return h;
  };
  assert.equal(await opStatus(payBounty(w.d, body())), 502);
  const rec = w.d.store.get(K)!;
  assert.equal(rec.state, "SENDING", "SENDING, on its payment hash");
  assert.ok(rec.paymentHash);
  // The player's page asks again straight away: the node has not heard of the payment yet, and it is within the grace.
  for (let i = 0; i < 3; i++) assert.equal(await opStatus(payBounty(w.d, body())), 409);
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "SENDING");
  // The node now gets round to the first send_payment, and it lands.
  landLate!();
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "SENT", "in flight at the node");
  for (const h of started) w.node.set(h, "Success");
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "PAID");
  assert.deepEqual(started, [rec.paymentHash], "one payment for one result");
  assert.equal(await opStatus(payBounty(w.d, body())), 409);

  // Control: pay() never reached the node at all. Left alone for 10 minutes, then paid again, once.
  const c = bountyWorld({}, undefined, 0x7000);
  const pay = c.d.pay;
  let down = true;
  c.d.pay = async (inv) => {
    if (down) throw new Error("connect ECONNREFUSED");
    return pay(inv);
  };
  assert.equal(await opStatus(payBounty(c.d, body())), 502);
  down = false;
  assert.equal(await opStatus(payBounty(c.d, body())), 409);
  assert.equal(c.paid.length, 0);
  advance(SENDING_GRACE_MS);
  const r = await payBounty(c.d, body());
  assert.deepEqual(c.paid, [r.paymentHash]);
  assert.equal(await opStatus(payBounty(c.d, body())), 409);
  assert.equal(c.paid.length, 1);
});

test("refuses: the operator switching Fiber nodes (OPERATOR_FIBER_RPC changed, or its store wiped) turning every SENDING record whose payment the old node did make into 'never sent' after 10 minutes, and paying it again; control: each record names the node it was paid from, and such a record is left for manual review (409, with the reason) while one of the same node is paid again as before", async () => {
  const OLD = "02" + "00".repeat(32);
  const NEW = "03" + "99".repeat(32);
  // Process 1: the old node starts the payment, the process dies before recording SENT.
  const v = bountyWorld({}, undefined, 0x5000);
  v.d.pay = (inv) => (v.node.set(JSON.parse(inv).paymentHash, "Inflight"), new Promise<string>(() => {}));
  void payBounty(v.d, body());
  for (let i = 0; i < 20 && v.node.size === 0; i++) await new Promise((r) => setImmediate(r));
  const oldHash = [...v.node.keys()][0];
  v.node.set(oldHash, "Success"); // the player got it
  assert.equal(v.d.store.get(K)?.node, OLD, "the paying node is recorded");
  // A record of another result left FAILED on a payment hash by the code before this round (pay() threw).
  const K2 = `${hash(0xce)}:0`;
  v.d.store.reserve({ result: K2, receiverId: receiverIdFor(PLAYER.hash(), auth), playerLockHash: PLAYER.hash(), amount: "1", node: OLD });
  v.d.store.update(K2, { state: "FAILED", paymentHash: hash(0x5fff), attempts: 1, error: "socket hang up" });
  v.node.set(hash(0x5fff), "Success");
  // Process 2, on a new node that has never heard of either payment.
  const path = join(tmp("adv5-op-switch-"), "s.json");
  copyFileSync(v.statePath, path);
  const w = bountyWorld({ operatorNode: async () => NEW }, path, 0x6000);
  assert.equal(w.d.store.get(K)?.state, "SENDING");
  advance(SENDING_GRACE_MS);
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "SENDING", "not taken as never sent");
  assert.match(w.d.store.get(K)?.error ?? "", /manual review/);
  for (const k of [hash(0xcd), hash(0xce)]) {
    await assert.rejects(payBounty(w.d, body(k)), (e: unknown) => e instanceof OperatorError && e.status === 409 && /another Fiber node.*manual review/.test(e.message));
  }
  assert.equal(w.paid.length, 0, "nothing paid again on the new node");
  assert.equal(w.d.store.get(K2)?.state, "FAILED");

  // Control: the same restart on the same node, whose payment never reached it: paid again, once.
  const u = bountyWorld({ pay: () => new Promise<string>(() => {}) }, undefined, 0x8000);
  void payBounty(u.d, body());
  for (let i = 0; i < 20 && !u.d.store.get(K)?.paymentHash; i++) await new Promise((r) => setImmediate(r));
  const path2 = join(tmp("adv5-op-switch-"), "s.json");
  copyFileSync(u.statePath, path2);
  const same = bountyWorld({}, path2, 0x9000);
  advance(SENDING_GRACE_MS);
  const r = await payBounty(same.d, body());
  assert.deepEqual(same.paid, [r.paymentHash]);
});

test("refuses (low): a payment whose pay() answer was lost being FAILED in the store while the node completes it, never settled (the background check skipped FAILED records) and not counted toward the day, so that the player is paid 6 bounties in a day; control: it stays SENDING and is reconciled PAID; a FAILED record on a payment hash (as the code before this round left one) is reconciled too and counts until the node says Failed", async () => {
  const w = bountyWorld();
  let lose = true;
  const pay = w.d.pay;
  w.d.pay = async (inv) => {
    const h = await pay(inv);
    if (lose) throw new Error("socket hang up");
    return h;
  };
  assert.equal(await opStatus(payBounty(w.d, body())), 502);
  lose = false;
  assert.equal(w.d.store.get(K)?.state, "SENDING");
  w.node.set(w.paid[0], "Success");
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "PAID", "the background check settles it");
  for (let i = 1; i <= DEFAULT_POLICY.perPlayerPerDay; i++) {
    const x = await opStatus(payBounty(w.d, body(hash(0xcd + i))).then((r) => w.node.set(r.paymentHash, "Success")));
    assert.equal(x, i < DEFAULT_POLICY.perPlayerPerDay ? 200 : 429, `run ${i}`);
  }
  const succeeded = w.paid.filter((h) => w.node.get(h) === "Success").length;
  assert.equal(succeeded, DEFAULT_POLICY.perPlayerPerDay, "5 successful bounties to one player in the day, no more");
  assert.equal(w.d.store.countToday(PLAYER.hash()), DEFAULT_POLICY.perPlayerPerDay);

  // A FAILED record on a payment hash, as the code before this round left one when pay() threw.
  const x = bountyWorld({}, undefined, 0xa000);
  const K2 = `${hash(0xce)}:0`;
  const legacy = (k: string, h: ccc.Hex) => {
    x.d.store.reserve({ result: k, receiverId: receiverIdFor(PLAYER.hash(), auth), playerLockHash: PLAYER.hash(), amount: "1" });
    x.d.store.update(k, { state: "FAILED", paymentHash: h, attempts: 1, error: "socket hang up" });
  };
  legacy(K, hash(0xa0f1));
  legacy(K2, hash(0xa0f2));
  x.node.set(hash(0xa0f1), "Inflight");
  x.node.set(hash(0xa0f2), "Inflight");
  assert.equal(x.d.store.countToday(PLAYER.hash()), 2, "counted while their outcome is unknown");
  x.node.set(hash(0xa0f1), "Success");
  x.node.set(hash(0xa0f2), "Failed");
  await reconcileBounties(x.d);
  assert.equal(x.d.store.get(K)?.state, "PAID");
  assert.equal(x.d.store.get(K2)?.state, "FAILED");
  assert.equal(x.d.store.countToday(PLAYER.hash()), 1, "control: the one the node says Failed no longer counts");
  // … and is paid again on a new invoice; the PAID one is not.
  assert.equal(await opStatus(payBounty(x.d, body())), 409);
  await payBounty(x.d, body(hash(0xce)));
  assert.equal(x.paid.length, 1);
});

test("refuses (griefing; see fiber-claim-cell lsp/test/adversarial5.test.ts): payments returned for reasons that are not the player's (the LSP's payer-key share full of a farmer's unclaimed path-B bounties, or no route) ending the bounty for good after five, even once the LSP recovers; control: 3 payments back to back, then one an hour with no lifetime limit, and a player (a farmer) has at most 2 bounties unsettled at once", async () => {
  const { d, node, paid } = bountyWorld();
  for (let i = 0; i < 5; i++) {
    const x = await payBounty(d, body());
    // The LSP held each one ~13 h waiting for room, then returned it (TLC cancelled): Failed at the operator's node.
    node.set(x.paymentHash, "Failed");
    advance(13 * 3_600_000);
  }
  // The LSP has room again; the player's run is still a valid, unpaid result: paid.
  const r = await payBounty(d, body());
  node.set(r.paymentHash, "Success");
  assert.equal(paid.length, 6);
  assert.equal(paid.filter((h) => node.get(h) === "Success").length, 1, "the player is paid");
  assert.equal(await opStatus(payBounty(d, body())), 409);
  assert.equal(d.store.get(K)?.state, "PAID");

  // Control: failures back to back. Three, then one an hour, until the close's 8 committed payment
  // hashes are used (pinned hashes: each payment is on its own committed hash, never reused; the
  // limit is the close's, not a policy that failures not the player's could reach sooner).
  const c = bountyWorld({}, undefined, 0xb000);
  const R = hash(0xcf);
  for (let i = 0; i < 3; i++) c.node.set((await payBounty(c.d, body(R))).paymentHash, "Failed");
  assert.equal(await opStatus(payBounty(c.d, body(R))), 429);
  advance(3_600_000);
  for (let h = 0; h < 5; h++) {
    c.node.set((await payBounty(c.d, body(R))).paymentHash, "Failed");
    assert.equal(await opStatus(payBounty(c.d, body(R))), h < 4 ? 429 : 410);
    advance(3_600_000);
  }
  assert.equal(c.paid.length, 8, "one an hour, on each committed hash once");
  assert.equal(new Set(c.paid).size, 8, "never the same hash twice");
  assert.equal(await opStatus(payBounty(c.d, body(R))), 410, "every committed hash tried: the bounty can no longer be paid");

  // Control: a farmer's (or anyone's) bounties left unsettled (path-B cells left unclaimed): at most 2 at once.
  const f = bountyWorld({}, undefined, 0xc000);
  await payBounty(f.d, body(hash(0x7001)));
  await payBounty(f.d, body(hash(0x7002)));
  assert.equal(await opStatus(payBounty(f.d, body(hash(0x7003)))), 429);
  f.node.set(f.paid[0], "Success");
  await payBounty(f.d, body(hash(0x7003)));
  assert.equal(f.paid.length, 3);
});

test("refuses: racing the background check, GET /api/bounty and several POSTs on a payment that just failed into paying more than once; control: exactly one new payment", async () => {
  const w = bountyWorld();
  // A slow node, so that every reconcile and retry overlaps.
  const status = w.d.paymentStatus;
  w.d.paymentStatus = async (h) => (await new Promise((r) => setTimeout(r, 5)), status(h));
  const r1 = await payBounty(w.d, body());
  w.node.set(r1.paymentHash, "Failed");
  const base = await serve(w.d);
  const results = await Promise.all([
    reconcileBounties(w.d).then(() => "bg"),
    fetch(`${base}/api/bounty?tx_hash=${hash(0xcd)}&index=0`).then((r) => r.status),
    opStatus(payBounty(w.d, body())),
    reconcileBounty(w.d, K).then(() => "one"),
    opStatus(payBounty(w.d, body())),
    fetch(`${base}/api/bounty?tx_hash=${hash(0xcd)}&index=0`).then((r) => r.status),
    opStatus(payBounty(w.d, body())),
    reconcileBounties(w.d).then(() => "bg"),
  ]);
  assert.equal(results.filter((x) => x === 200).length >= 1, true, String(results));
  assert.equal(w.paid.length, 2, `exactly one new payment (${results})`);
  assert.equal(w.d.store.get(K)?.attempts, 2);
});

test("refuses: GET /api/bounty (anyone, no token) moving a record anywhere the node does not say: a SENDING record of this process is never touched; a SENT one stays SENT while unknown", async () => {
  const w = bountyWorld({ pay: () => new Promise<string>(() => {}) });
  void payBounty(w.d, body());
  for (let i = 0; i < 20 && !w.d.store.get(K)?.paymentHash; i++) await new Promise((r) => setImmediate(r));
  const base = await serve(w.d);
  advance(SENDING_GRACE_MS * 2);
  for (let i = 0; i < 3; i++) await fetch(`${base}/api/bounty?tx_hash=${hash(0xcd)}&index=0`);
  await reconcileBounties(w.d);
  assert.equal(w.d.store.get(K)?.state, "SENDING", "pay() still running here: left alone, however long");
});

/**
 * ccc's own getTransaction and sendTransaction (Client.prototype, @ckb-ccc/core 1.24 client.ts:1020-1071)
 * in front of a node whose answers `node` gives (undefined: the node does not hold the transaction).
 */
function cccFront(node: (h: string) => Promise<ccc.ClientTransactionResponse | undefined>) {
  const cache = new ccc.ClientCacheMemory();
  const getTransactionNoCache = async (h: ccc.HexLike) => node(ccc.hexFrom(h));
  const self = { getTransactionNoCache, cache } as unknown as ccc.Client;
  return {
    cache,
    getTransactionNoCache,
    getTransaction: (h: ccc.HexLike) => ccc.Client.prototype.getTransaction.call(self, h),
  };
}

test("refuses: behind a real ccc client, a run's close transaction that a reorg took out (the node no longer knows it; ccc's cache still says 'committed') being paid a bounty; control: once it is mined again, it is paid", async () => {
  const w = bountyWorld();
  const real = w.d.client.getTransaction.bind(w.d.client);
  let reorged = false;
  const front = cccFront(async (h) => (reorged ? undefined : ccc.ClientTransactionResponse.from((await real(h))!)));
  Object.assign(w.d.client, { getTransaction: front.getTransaction, getTransactionNoCache: front.getTransactionNoCache });
  // The close transaction's own hash (ccc's cache keys transactions by it).
  const close = (await real(hash(0)))!.transaction.hash();
  assert.equal((await w.d.client.getTransaction(close))?.status, "committed", "read once through ccc");
  reorged = true;
  assert.equal((await w.d.client.getTransaction(close))?.status, "committed", "ccc answers from its cache");
  assert.equal(await opStatus(payBounty(w.d, body(close))), 422);
  assert.equal(w.paid.length, 0);
  assert.equal(w.d.store.get(`${close}:0`), undefined);
  reorged = false;
  await payBounty(w.d, body(close));
  assert.equal(w.paid.length, 1);
});

test("refuses: behind a real ccc client, a shop transaction the node dropped (ccc's cache says 'sent' for good) holding the shop for the whole wait instead of being given up; control: one still pending at the node is waited on until the wait ends", async () => {
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: hash(0x51), index: 0 } }], outputs: [{ lock: PLAYER, capacity: 100n * CKB }], outputsData: ["0x"] });
  const confirm = (Shop.prototype as unknown as { confirm: (h: ccc.Hex) => Promise<void> }).confirm;
  const run = async (atNode: string | undefined) => {
    const front = cccFront(async () => (atNode ? ccc.ClientTransactionResponse.from({ transaction: tx, status: atNode as ccc.TransactionStatus }) : undefined));
    await front.cache.markTransactions(tx); // what ccc's sendTransaction records
    assert.equal((await front.getTransaction(tx.hash()))?.status, atNode ?? "sent");
    const shop = { deps: { client: front, wait: { pollMs: 5, graceMs: 30, maxMs: 400 } }, inFlight: new Map([[tx.hash(), { spends: [], untilMs: Date.now() + 60_000 }]]) };
    const t0 = realNow();
    const err = await confirm.call(shop, tx.hash()).then(() => undefined, (e: Error) => e.message);
    return { err, ms: realNow() - t0, inFlight: shop.inFlight.size };
  };
  const dropped = await run(undefined);
  assert.match(dropped.err ?? "", /was unknown/);
  assert.ok(dropped.ms < 300, `given up after the grace (${dropped.ms} ms)`);
  assert.equal(dropped.inFlight, 0);
  const pending = await run("pending");
  assert.match(pending.err ?? "", /not committed after/);
  assert.equal(pending.inFlight, 1, "a pending transaction's inputs stay held");
});

// ================================================================ board

const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;
const SELLER = person("11");
const BUYER = person("22");
const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const CLAIM_CODE = ("0x" + "c1".repeat(32)) as ccc.Hex;
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });

/** As in adversarial3, plus a node that is `behind` the chain: it does not know what was committed after it fell behind. */
function chain() {
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint; blockHash?: string }>();
  const behind = { on: false, unseen: new Set<string>() };
  /** The chain's block hash at each height (every transaction here is in block 1). */
  const headers = new Map<bigint, string>([[1n, hash(0xb10c1)]]);
  let n = 0;
  const client = {
    // A node that is behind has no block at the height of what it has not seen.
    getHeaderByNumber: async (b: bigint) => (behind.on || !headers.has(BigInt(b)) ? undefined : { number: BigInt(b), hash: headers.get(BigInt(b)) }),
    getCellLive: async (op: { txHash: string; index: number | bigint }) => {
      const k = key(op);
      // A node behind still has the cells that the transactions it has not seen spent.
      if (behind.on) for (const h of behind.unseen) if (txs.get(h)!.transaction.inputs.some((i) => key(i.previousOutput) === k)) return all.get(k);
      return live.get(k);
    },
    getCell: async (op: { txHash: string; index: number | bigint }) => all.get(key(op)),
    getTransaction: async (h: string) => (behind.on && behind.unseen.has(h) ? undefined : txs.get(h)),
    async *findCellsOnChain(q: { script: ccc.ScriptLike; scriptSearchMode?: string }) {
      const s = ccc.Script.from(q.script);
      for (const c of [...live.values()]) {
        const l = c.cellOutput.lock;
        if (q.scriptSearchMode === "prefix" ? l.codeHash === s.codeHash && l.hashType === s.hashType && l.args.startsWith(s.args) : l.hash() === s.hash()) yield c;
      }
    },
  } as unknown as ccc.Client;
  const add = (c: ccc.Cell) => (live.set(key(c.outPoint), c), all.set(key(c.outPoint), c), c);
  const give = (lock: ccc.Script, type: ccc.Script | undefined, amount: bigint, capacity = 200n * CKB) =>
    add(ccc.Cell.from({ outPoint: { txHash: hash(0xf00000 + n++), index: 0 }, cellOutput: { capacity, lock, type }, outputData: type ? le(amount) : "0x" }));
  const apply = (txLike: ccc.TransactionLike) => {
    const tx = ccc.Transaction.from(txLike);
    const h = tx.hash();
    tx.outputs.forEach((out, index) => all.set(`${h}:${index}`, ccc.Cell.from({ outPoint: { txHash: h, index }, cellOutput: out, outputData: tx.outputsData[index] ?? "0x" })));
    txs.set(h, { transaction: tx, status: "committed", blockNumber: 1n, blockHash: headers.get(1n) });
    for (const i of tx.inputs) live.delete(key(i.previousOutput));
    tx.outputs.forEach((_, index) => live.set(`${h}:${index}`, all.get(`${h}:${index}`)!));
    return h;
  };
  /** A reorg replaces block 1, and the committed transaction `h` is not in the new one. */
  const reorgOut = (h: string) => {
    const t = txs.get(h)!;
    headers.set(1n, hash(0xb10c2));
    t.status = "unknown";
    for (const i of t.transaction.inputs) live.set(key(i.previousOutput), all.get(key(i.previousOutput))!);
    t.transaction.outputs.forEach((_, index) => live.delete(`${h}:${index}`));
  };
  /** … and is mined again later. */
  const remine = (h: string) => apply(txs.get(h)!.transaction);
  return { client, live, all, txs, give, apply, behind, reorgOut, remine };
}

const invoiceBook = new Map<string, { paymentHash: string; amount: bigint; udt?: string; payee?: string }>();
const invoices: InvoiceCheck = {
  parse: async (inv) => {
    const p = invoiceBook.get(inv);
    if (!p) throw new Error("bad invoice");
    return p;
  },
  lspNode: async () => LSP_NODE,
};


/**
 * Puts ccc's own getTransaction (Client.getTransaction, @ckb-ccc/core 1.24 client.ts:1060) in front of
 * the fake node: the node answers `transaction: null` for a transaction it does not know (or rejected),
 * which ccc's transformer turns into undefined, and ccc then answers from its cache instead. The
 * operator's and the LSP's clients are ccc.ClientPublicTestnet, whose cache is a ClientCacheMemory.
 */
function behindCcc(client: ccc.Client, withNoCache = true) {
  const node = client.getTransaction.bind(client);
  const cache = new ccc.ClientCacheMemory();
  const getTransactionNoCache = async (h: ccc.HexLike) => {
    const r = await node(ccc.hexFrom(h));
    return r && r.status !== "unknown" && r.status !== "rejected" ? r : undefined;
  };
  (client as { getTransaction: unknown }).getTransaction = (h: ccc.HexLike) => ccc.Client.prototype.getTransaction.call({ getTransactionNoCache, cache } as unknown as ccc.Client, h);
  // Every ccc client has getTransactionNoCache (the node's own answer), which the board now reads.
  if (withNoCache) (client as { getTransactionNoCache?: unknown }).getTransactionNoCache = getTransactionNoCache;
  return { cache, getTransactionNoCache };
}

/** The round-4 reorg scenario behind ccc: a Fiber sale locked, the lock reorged out, then mined again and claimed. */
async function reorgBehindCcc(withNoCache: boolean) {
  const c = chain();
  const ccx = behindCcc(c.client, withNoCache);
  const m = new Market(join(tmp("adv5-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash(), claimLockCodeHash: CLAIM_CODE }, {}, invoices);
  const state = async (id: string) => (await m.list()).find((x) => x.id === id)!;
  const card = c.give(SELLER, CARD(0), 1n);
  const offerL = ccc.Script.from(offerLock(OFFER_CODE, { sellerLockHash: SELLER.hash(), coinTypeHash: COIN_SCRIPT.hash(), price: 250n * EMB, allowance: ALLOWANCE }));
  const offerTx = c.apply({ inputs: [{ previousOutput: card.outPoint }], outputs: [{ lock: offerL, type: CARD(0), capacity: tokenCellCapacity(SELLER) + ALLOWANCE }], outputsData: [le(1n)] });
  const { id } = await m.create({ offer: { tx_hash: offerTx, index: 0 } });
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.9");
  const preimage = ("0x" + "53".repeat(32)) as Hex;
  const paymentHash = ccc.hashCkb(preimage) as Hex;
  const args = encodeClaimArgs({ hashAlgorithm: "ckb_hash", paymentHash, receiverLockHash: BUYER.hash().slice(0, 42) as Hex, refundLockHash: SELLER.hash().slice(0, 42) as Hex, expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 48n * 3600n, receiverCapacity: 0n });
  const fee = c.give(SELLER, undefined, 0n, 100n * CKB);
  const lockTx = c.apply({ inputs: [{ previousOutput: { txHash: offerTx, index: 0 } }, { previousOutput: fee.outPoint }], outputs: [{ lock: { codeHash: CLAIM_CODE, hashType: "data2", args }, type: CARD(0), capacity: 300n * CKB }], outputsData: [le(1n)] });
  invoiceBook.set("inv-53", { paymentHash, amount: 250n * EMB, udt: COIN_UDT, payee: LSP_NODE });
  assert.deepEqual(await m.locked(id, { lock: { tx_hash: lockTx, index: 0 }, invoice: "inv-53" }), { state: "locked" });

  // Read once through ccc's getTransaction (as any other caller in the process would): its cache now holds "committed".
  assert.equal((await c.client.getTransaction(lockTx))?.status, "committed");
  // A real reorg: block 1 replaced, the lock not in the new one, the offer cell live again.
  c.reorgOut(lockTx);
  assert.equal(await ccx.getTransactionNoCache(lockTx), undefined, "the node does not know the lock transaction");
  assert.equal((await c.client.getTransaction(lockTx))?.status, "committed", "ccc's getTransaction answers 'committed' from its cache");
  for (let i = 0; i < 4; i++) (advance(61_000), await state(id));
  const reopened = await state(id);
  // The lock is mined again and the buyer, who paid, claims the card with the preimage.
  c.remine(lockTx);
  const claim = c.apply({ inputs: [{ previousOutput: { txHash: lockTx, index: 0 }, since: 0n }], outputs: [{ lock: BUYER, type: CARD(0), capacity: 299n * CKB }], outputsData: [le(1n)], witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ lock: preimage }).toBytes())] });
  const done = await mkStatus(m.done(id, { claim_tx: claim }));
  return { reopened, lockTx, done, sold: await state(id) };
}

test("refuses: behind a real ccc client, the round-4 reorg rule never running (a lock reorged out reads 'committed' from ccc's cache, the board closes the offer, the scan's reopen() wipes the lock without keeping droppedLock) so that the claim of the lock mined again cannot be recorded as the paid Fiber sale; control: the board reads the node's own answer and reopens the offer with droppedLock, and even a client without getTransactionNoCache (the sweep misled into closing) keeps the lock through reopen()", async () => {
  advance(60_000);
  const v = await reorgBehindCcc(true);
  assert.equal(v.reopened.state, "open");
  assert.equal(v.reopened.lock, undefined);
  assert.equal(v.reopened.droppedLock?.txHash, v.lockTx, "lockDropped() ran: the dropped lock is kept");
  assert.equal(v.done, 200, "the paid Fiber sale is recorded");
  assert.equal(v.sold.state, "done");
  assert.equal(v.sold.paidVia, "Fiber");
  assert.equal(v.sold.lock?.txHash, v.lockTx);

  // Control: only ccc's cached getTransaction to go by. The sweep is misled (closed, then reopened by the scan), but reopen() keeps the lock.
  const k = await reorgBehindCcc(false);
  assert.equal(k.reopened.state, "open");
  assert.equal(k.reopened.droppedLock?.txHash, k.lockTx, "reopen() keeps the wiped lock as droppedLock");
  assert.equal(k.done, 200);
  assert.equal(k.sold.paidVia, "Fiber");
});
