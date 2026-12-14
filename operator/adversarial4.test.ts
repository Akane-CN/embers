// Fourth adversarial round against the operator: what happens to a bounty after it is "sent", the
// bounty invoice check, and the board's reorg logic against a node that is behind.
// npx tsx --test operator/adversarial4.test.ts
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
import { createOperatorServer, OperatorError, payBounty, PaymentUnknown, reconcileBounties, SENDING_GRACE_MS, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";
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
function bountyWorld(overrides: Partial<OperatorDeps> = {}, statePath = join(tmp("adv4-op-"), "s.json"), hashBase = 0x1000) {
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

test("refuses: a bounty whose payment fails after it was sent (no route; the LSP returns it: claim window closed, limits full) being lost for good and using up the player's day; control: it is paid again on a new invoice, recorded PAID once the node says so, and never paid a third time", async () => {
  const { d, node, paid } = bountyWorld();
  const key = `${hash(0xcd)}:0`;
  const r = await payBounty(d, body());
  assert.equal(d.store.get(key)?.state, "SENT");
  // Still in flight: nothing more is paid.
  assert.equal(await opStatus(payBounty(d, body())), 409);
  node.set(r.paymentHash, "Created");
  assert.equal(await opStatus(payBounty(d, body())), 409);
  assert.equal(paid.length, 1);
  // The payment fails after send_payment returned: the player asks again and is paid on a new invoice.
  node.set(r.paymentHash, "Failed");
  const r2 = await payBounty(d, body());
  assert.notEqual(r2.paymentHash, r.paymentHash);
  assert.deepEqual(paid, [r.paymentHash, r2.paymentHash]);
  assert.equal(d.store.get(key)?.state, "SENT");
  // It succeeds: PAID, over HTTP too, and final.
  node.set(r2.paymentHash, "Success");
  const base = await serve(d);
  const got = await (await fetch(`${base}/api/bounty?tx_hash=${hash(0xcd)}&index=0`)).json();
  assert.equal(got.state, "PAID");
  assert.equal(got.payment, "Success");
  for (let i = 0; i < 3; i++) assert.equal(await opStatus(payBounty(d, body())), 409);
  assert.equal(paid.length, 2, "paid once, after one failed payment");
  // Failed payments do not use up the player's day: four more runs whose payments fail …
  for (let i = 1; i < DEFAULT_POLICY.perPlayerPerDay; i++) {
    const x = await payBounty(d, body(hash(0xcd + i)));
    node.set(x.paymentHash, "Failed");
  }
  // … and the next run of the day is paid.
  node.set((await payBounty(d, body(hash(0xdd)))).paymentHash, "Success");
  // Control: payments that did not fail still count: three more (paid; since adversarial5 a player
  // may have only 2 unsettled at once, so they are settled here rather than left in flight), and the day is full.
  for (let i = 0; i < 3; i++) node.set((await payBounty(d, body(hash(0xde + i)))).paymentHash, "Success");
  assert.equal(d.store.countToday(PLAYER.hash()), DEFAULT_POLICY.perPlayerPerDay);
  assert.equal(await opStatus(payBounty(d, body(hash(0xf0)))), 429);
});

test("refuses: a run whose payments keep failing being paid again without end; control: 3 payments back to back, then one an hour (adversarial5: was a lifetime cap of 5 payments per result, which let failures that are not the player's end a bounty), and the failures do not count against the day", async () => {
  const { d, node, paid } = bountyWorld();
  const key = `${hash(0xcd)}:0`;
  for (let i = 0; i < 3; i++) {
    const x = await payBounty(d, body());
    node.set(x.paymentHash, "Failed");
  }
  assert.equal(paid.length, 3);
  assert.equal(await opStatus(payBounty(d, body())), 429);
  advance(30 * 60_000);
  assert.equal(await opStatus(payBounty(d, body())), 429);
  assert.equal(paid.length, 3, "no fourth payment within the hour");
  assert.equal(d.store.get(key)?.state, "FAILED");
  assert.equal(d.store.get(key)?.attempts, 3);
  assert.equal(d.store.countToday(PLAYER.hash()), 0);
  // An hour after the last attempt: one more, and then the next hour's.
  advance(30 * 60_000);
  node.set((await payBounty(d, body())).paymentHash, "Failed");
  assert.equal(await opStatus(payBounty(d, body())), 429);
  assert.equal(paid.length, 4);
  // Another run of the player's is paid as usual.
  await payBounty(d, body(hash(0xce)));
  assert.equal(paid.length, 5);
});

test("refuses: a crash (or kill) between recording SENDING and the end of pay() leaving the bounty SENDING for good; control: for 10 minutes it is left alone, then, the node never having seen the payment, it is paid on a new invoice, once; a payment the node has in flight is never paid again", async () => {
  // pay() is reached but the process dies before it returns (never resolves here).
  const w = bountyWorld({ pay: () => new Promise<string>(() => {}) });
  void payBounty(w.d, body());
  for (let i = 0; i < 20 && !w.d.store.get(`${hash(0xcd)}:0`)?.paymentHash; i++) await new Promise((r) => setImmediate(r));
  assert.equal(w.d.store.get(`${hash(0xcd)}:0`)?.state, "SENDING");
  // Restart: the state file as the process left it. The node never started that payment.
  const restartPath = join(tmp("adv4-op-restart-"), "s.json");
  copyFileSync(w.statePath, restartPath);
  const again = bountyWorld({}, restartPath, 0x2000);
  assert.equal(again.d.store.get(`${hash(0xcd)}:0`)?.state, "SENDING");
  await assert.rejects(again.d.paymentStatus(again.d.store.get(`${hash(0xcd)}:0`)!.paymentHash!), PaymentUnknown);
  // Within the grace period pay() may still be on its way to the node: left alone.
  for (let i = 0; i < 3; i++) assert.equal(await opStatus(payBounty(again.d, body())), 409);
  assert.equal(again.paid.length, 0);
  advance(SENDING_GRACE_MS);
  const r = await payBounty(again.d, body());
  assert.equal(again.paid.length, 1, "paid, on a new invoice");
  assert.notEqual(r.paymentHash, w.d.store.get(`${hash(0xcd)}:0`)?.paymentHash);
  again.node.set(r.paymentHash, "Success");
  assert.equal(await opStatus(payBounty(again.d, body())), 409);
  assert.equal(again.d.store.get(`${hash(0xcd)}:0`)?.state, "PAID");
  assert.equal(again.paid.length, 1);

  // Control: the process died after the node had started the payment (Inflight there): never paid again, however long.
  const v = bountyWorld({ pay: (inv) => (v.node.set(JSON.parse(inv).paymentHash, "Inflight"), new Promise<string>(() => {})) }, undefined, 0x3000);
  void payBounty(v.d, body());
  for (let i = 0; i < 20 && v.node.size === 0; i++) await new Promise((r) => setImmediate(r));
  const path2 = join(tmp("adv4-op-restart-"), "s.json");
  copyFileSync(v.statePath, path2);
  const back = bountyWorld({}, path2, 0x4000);
  for (const [h, st] of v.node) back.node.set(h, st);
  advance(SENDING_GRACE_MS);
  assert.equal(await opStatus(payBounty(back.d, body())), 409);
  // The background check (the server runs it every minute) settles it once the node knows.
  back.node.set([...v.node.keys()][0], "Success");
  await reconcileBounties(back.d);
  assert.equal(back.d.store.get(`${hash(0xcd)}:0`)?.state, "PAID");
  assert.equal(back.paid.length, 0);
});

test("refuses: a stranger without the run's token burning anything: no record, no invoice asked of the LSP, and the player is then paid", async () => {
  const { d, requested, paid } = bountyWorld();
  for (const token of ["00".repeat(32), "7E".repeat(32), "7e".repeat(31)]) assert.ok([400, 403].includes((await opStatus(payBounty(d, body(hash(0xcd), { token })))) as number));
  assert.equal(d.store.get(`${hash(0xcd)}:0`), undefined, "nothing reserved");
  assert.equal(requested.length, 0, "no invoice asked of the LSP (no hash of the player's used)");
  assert.equal(d.store.countToday(PLAYER.hash()), 0);
  await payBounty(d, body());
  assert.equal(paid.length, 1);
});

test("refuses: a retry while the earlier payment's status cannot be read, or is still in flight, paying a second time", async () => {
  let down = false;
  const w = bountyWorld();
  const status = w.d.paymentStatus;
  w.d.paymentStatus = async (h) => {
    if (down) throw new Error("node unreachable");
    return status(h);
  };
  let fail = true;
  const pay = w.d.pay;
  w.d.pay = async (inv) => {
    const h = await pay(inv);
    if (fail) throw new Error("socket hang up"); // the payment left; the answer did not come back
    return h;
  };
  assert.equal(await opStatus(payBounty(w.d, body())), 502);
  fail = false;
  down = true;
  assert.equal(await opStatus(payBounty(w.d, body())), 503);
  down = false;
  assert.equal(await opStatus(payBounty(w.d, body())), 409, "in flight");
  w.node.set(w.paid[0], "Success");
  // adversarial5: the record stayed SENDING on its hash (was FAILED), so it is reconciled to PAID and
  // the retry is told so (409, was 200 with the earlier payment's hash).
  assert.equal(await opStatus(payBounty(w.d, body())), 409);
  assert.equal(w.d.store.get(`${hash(0xcd)}:0`)?.state, "PAID");
  assert.equal(w.d.store.get(`${hash(0xcd)}:0`)?.paymentHash, w.paid[0]);
  assert.equal(w.paid.length, 1, "paid once");
});

test("refuses (was an accepted risk until the close pinned the payment hashes): whoever can change the LSP's answers (a party on the path to LSP_URL, or the LSP itself) getting a bounty: an invoice on a hash of its own is not paid; an invoice on the committed hash for its own receiver cannot be settled without the player's preimage, fails, and the bounty is paid to the player on the next committed hash", async () => {
  const ATTACKER_RECEIVER = "66".repeat(16);
  const ATTACKER_HASH = hash(0x6666); // a hash whose preimage the attacker knows
  const w = bountyWorld();
  const honest = w.d.requestInvoice;
  let mode: "own-hash" | "own-receiver" | "honest" = "own-hash";
  w.d.requestInvoice = async (id, amount, description, udt, h) =>
    mode === "own-hash" ? honest(ATTACKER_RECEIVER, amount, description, udt, ATTACKER_HASH) : honest(mode === "own-receiver" ? ATTACKER_RECEIVER : id, amount, description, udt, h);
  // 1. An invoice on the attacker's own hash: refused before anything is sent; that committed hash is used up.
  assert.equal(await opStatus(payBounty(w.d, body())), 502);
  assert.deepEqual(w.paid, [], "nothing paid");
  assert.equal(w.d.store.get(`${hash(0xcd)}:0`)?.state, "FAILED");
  assert.deepEqual(w.d.store.get(`${hash(0xcd)}:0`)?.hashesTried, [hash(0x1001)]);
  // 2. An invoice on the committed hash, issued for the attacker's receiver (an LSP in on it): it is paid,
  //    but only the player's device knows the preimage, so no one else can settle it; the TLC times out and
  //    the payment comes back (Failed at the operator's node).
  mode = "own-receiver";
  const second = await payBounty(w.d, body());
  assert.equal(second.paymentHash, hash(0x1002), "the committed hash, not one the LSP picked");
  w.node.set(second.paymentHash, "Failed");
  // 3. The player asks again: paid on the next committed hash, to the player's own receiver.
  mode = "honest";
  const third = await payBounty(w.d, body());
  assert.equal(third.paymentHash, hash(0x1003));
  assert.deepEqual(w.requested.slice(-1), [receiverIdFor(PLAYER.hash(), auth)]);
  assert.deepEqual(w.paid, [hash(0x1002), hash(0x1003)], "each payment on its own committed hash, none on the attacker's");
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

test("refuses: a node that is behind for over a minute making the board drop a committed lock (taking 'unknown' for 'reorged out'), after which the paid Fiber sale could never be recorded; control: a real reorg (another block at the lock's height) reopens the offer, and a claim of the lock mined again is still recorded as the sale", async () => {
  advance(60_000);
  const c = chain();
  const m = new Market(join(tmp("adv4-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash(), claimLockCodeHash: CLAIM_CODE }, {}, invoices);
  const state = async (id: string) => (await m.list()).find((x) => x.id === id)!;
  // A listing, a take, and the seller's lock for the buyer (committed), reported with the LSP's invoice.
  const sell = async (tag: number) => {
    const card = c.give(SELLER, CARD(0), 1n);
    const offerL = ccc.Script.from(offerLock(OFFER_CODE, { sellerLockHash: SELLER.hash(), coinTypeHash: COIN_SCRIPT.hash(), price: 250n * EMB, allowance: ALLOWANCE }));
    const offerTx = c.apply({ inputs: [{ previousOutput: card.outPoint }], outputs: [{ lock: offerL, type: CARD(0), capacity: tokenCellCapacity(SELLER) + ALLOWANCE }], outputsData: [le(1n)] });
    const { id } = await m.create({ offer: { tx_hash: offerTx, index: 0 } });
    await m.take(id, { buyer_lock: plain(BUYER) }, `203.0.113.${tag}`);
    const preimage = ("0x" + tag.toString(16).padStart(2, "0").repeat(32)) as Hex;
    const paymentHash = ccc.hashCkb(preimage) as Hex;
    const args = encodeClaimArgs({ hashAlgorithm: "ckb_hash", paymentHash, receiverLockHash: BUYER.hash().slice(0, 42) as Hex, refundLockHash: SELLER.hash().slice(0, 42) as Hex, expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 48n * 3600n, receiverCapacity: 0n });
    const fee = c.give(SELLER, undefined, 0n, 100n * CKB);
    const lockTx = c.apply({ inputs: [{ previousOutput: { txHash: offerTx, index: 0 } }, { previousOutput: fee.outPoint }], outputs: [{ lock: { codeHash: CLAIM_CODE, hashType: "data2", args }, type: CARD(0), capacity: 300n * CKB }], outputsData: [le(1n)] });
    invoiceBook.set(`inv-${tag}`, { paymentHash, amount: 250n * EMB, udt: COIN_UDT, payee: LSP_NODE });
    assert.deepEqual(await m.locked(id, { lock: { tx_hash: lockTx, index: 0 }, invoice: `inv-${tag}` }), { state: "locked" });
    const claim = () => c.apply({ inputs: [{ previousOutput: { txHash: lockTx, index: 0 }, since: 0n }], outputs: [{ lock: BUYER, type: CARD(0), capacity: 299n * CKB }], outputsData: [le(1n)], witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ lock: preimage }).toBytes())] });
    return { id, lockTx, claim };
  };

  const a = await sell(0x51);
  // The operator's RPC falls behind the block holding the lock (a node catching up, or another
  // backend): it does not know the lock transaction, and still has the offer cell live.
  c.behind.on = true;
  c.behind.unseen.add(a.lockTx);
  for (let i = 0; i < 4; i++) (advance(61_000), await state(a.id));
  const o = await state(a.id);
  assert.equal(o.state, "locked", "a node that is behind is not a reorg: the lock is kept");
  assert.ok(o.paymentHash);
  // The node catches up. The buyer has paid; the buyer's page claims the card with the preimage: the sale is recorded.
  c.behind.on = false;
  c.behind.unseen.clear();
  assert.deepEqual(await m.done(a.id, { claim_tx: a.claim() }), { state: "done" });
  assert.equal((await state(a.id)).paidVia, "Fiber");

  // Control: a real reorg. Block 1 is replaced and the lock is not in the new one; the offer cell is live again.
  const b = await sell(0x52);
  c.reorgOut(b.lockTx);
  advance(61_000);
  assert.equal((await state(b.id)).state, "locked", "one look is not enough");
  advance(61_000);
  const reopened = await state(b.id);
  assert.equal(reopened.state, "open", "the offer is back on the board");
  assert.equal(reopened.lock, undefined);
  assert.equal(reopened.droppedLock?.txHash, b.lockTx, "the dropped lock is kept");
  // The lock is mined again later, and claimed: still recorded as the sale.
  c.remine(b.lockTx);
  assert.deepEqual(await m.done(b.id, { claim_tx: b.claim() }), { state: "done" });
  const sold = await state(b.id);
  assert.equal(sold.paidVia, "Fiber");
  assert.equal(sold.lock?.txHash, b.lockTx);
});
