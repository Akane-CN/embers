// Third adversarial round against the operator: the bounty commitment, the bounty's invoice, and
// the board's take/lapse/late-lock rules and sweep.
// npx tsx --test operator/adversarial3.test.ts
//
// "VULN: ..." tests show an attack (or failure) that works today (they assert the bad outcome);
// "refuses: ..." tests show an attack that is turned away.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ccc, encodeClaimArgs, type Hex } from "fiber-claim-cell";
import { ALLOWANCE, offerLock, tokenCellCapacity } from "../game/src/chain/offerTx.js";
import { receiverIdFor } from "./bounty.js";
import { Market, MarketError, type InvoiceCheck } from "./market.js";
import { OperatorError, payBounty, PaymentUnknown, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";
import { BOUNTY_TAG } from "./verify.js";

// ---------------------------------------------------------------- clock, constants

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
const sha = (s: string) => createHash("sha256").update(s).digest();
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const person = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const SELLER = person("11");
const BUYER = person("22");
const ATTACKER = person("66");
const OFFER_CODE = ("0x" + "0f".repeat(32)) as ccc.Hex;
const CLAIM_CODE = ("0x" + "c1".repeat(32)) as ccc.Hex;
const COIN_SCRIPT = ccc.Script.from({ codeHash: "0x" + "c0".repeat(32), hashType: "type", args: "0x" + "c1".repeat(32) });
const COIN = { name: "EMB", decimals: 8, script: COIN_SCRIPT, cellDeps: [] as ccc.CellDepLike[] };
const CARD = (t: number) => ccc.Script.from({ codeHash: "0x" + "ca".repeat(32), hashType: "type", args: "0x" + t.toString(16).padStart(2, "0").repeat(32) });
const LSP_NODE = "02" + "15".repeat(32);
const mkStatus = (p: Promise<unknown> | (() => unknown)) =>
  Promise.resolve()
    .then(() => (typeof p === "function" ? p() : p))
    .then(() => 200, (e) => (e instanceof MarketError ? e.status : `non-MarketError ${(e as Error).message}`));
const opStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : `non-OperatorError ${(e as Error).message}`));

// ================================================================ bounty: the commitment

// A real result cell (cleared run), as in operator.test.ts; bytes 2..34 are the player's lock hash.
const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
const resultOf = (player: ccc.Script) => RESULT.slice(0, 6) + player.hash().slice(2) + RESULT.slice(70);
const commitment = (token: string, tag: Uint8Array = BOUNTY_TAG, extra = 0) => ccc.bytesConcat(tag, sha(token), new Uint8Array(extra)).slice(0, tag.length + 32 + extra);
const witness = (w: ccc.WitnessArgsLike) => ccc.hexFrom(ccc.WitnessArgs.from(w).toBytes());
const VICTIM = person("3c");
const VICTIM_TOKEN = "5e".repeat(32);

/** One close transaction per result tx hash; inputs listed with their locks and the witnesses at each index. */
function bountyChain() {
  const txs = new Map<string, ccc.Transaction>();
  const cells = new Map<string, ccc.Cell>();
  let n = 0;
  let getCellThrows = false;
  const client = {
    getTransaction: async (h: string) => (txs.has(h) ? { transaction: txs.get(h), status: "committed", blockNumber: 100n } : undefined),
    getCell: async (op: ccc.OutPointLike) => {
      if (getCellThrows) throw new Error("rpc down");
      const o = ccc.OutPoint.from(op);
      return cells.get(`${o.txHash}:${Number(o.index)}`);
    },
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  const close = (resultTx: ccc.Hex, player: ccc.Script, inputs: ccc.Script[], witnesses: ccc.HexLike[]) => {
    const ins = inputs.map((lock) => {
      const c = ccc.Cell.from({ outPoint: { txHash: hash(0xe000 + n++), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock }, outputData: "0x" });
      cells.set(`${c.outPoint.txHash}:0`, c);
      return { previousOutput: c.outPoint };
    });
    txs.set(resultTx, ccc.Transaction.from({ inputs: ins, outputs: [{ lock: player, type: RUN }], outputsData: [resultOf(player)], witnesses }));
  };
  return { client, close, failGetCell: (v: boolean) => void (getCellThrows = v) };
}

function bountyDeps(client: ccc.Client) {
  const paid: string[] = [];
  const deps: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(join(tmp("adv3-op-"), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount) => ({ invoice: `inv:${id}:${amount}`, paymentHash: hash(0x7000 + paid.length) }),
    pay: async (invoice) => (paid.push(invoice), hash(0x7000 + paid.length - 1)),
    paymentStatus: async () => "Success",
    operatorNode: async () => "02" + "00".repeat(32),
  };
  return { deps, paid };
}
const ask = (deps: OperatorDeps, txHash: ccc.Hex, player: ccc.Script, token: unknown, authHash = ("0x" + "ab".repeat(32)) as ccc.Hex) =>
  payBounty(deps, { receiver_id: receiverIdFor(player.hash(), authHash), auth_hash: authHash, bounty_token: token, result: { tx_hash: txHash, index: 0 } });

test("refuses: a commitment anywhere but in the outputType of the witness of the close tx's first input under the player's lock", async () => {
  const c = bountyChain();
  const { deps, paid } = bountyDeps(c.client);
  const T = VICTIM_TOKEN;
  // 1. A run opened by the attacker naming the victim's lock hash (embers-run lets an open with an
  //    empty loadout name any lock), closed with the attacker's own inputs only, its first witness
  //    committing to a token the attacker knows. The result names the victim, so the attacker
  //    registers a receiver under the victim's lock (the LSP takes any lock) and asks.
  const attackerToken = "a7".repeat(32);
  c.close(hash(0x101), VICTIM, [ATTACKER, ATTACKER], [witness({ outputType: commitment(attackerToken) }), "0x"]);
  assert.equal(await opStatus(ask(deps, hash(0x101), VICTIM, attackerToken, ("0x" + "66".repeat(32)) as ccc.Hex)), 403);
  // 2. A non-player input first (with the commitment), then the player's (without).
  c.close(hash(0x102), VICTIM, [ATTACKER, VICTIM], [witness({ outputType: commitment(attackerToken) }), "0x"]);
  assert.equal(await opStatus(ask(deps, hash(0x102), VICTIM, attackerToken)), 403);
  // 3. The commitment on the player's second input only (its first witness is empty).
  c.close(hash(0x103), VICTIM, [VICTIM, VICTIM], ["0x", witness({ outputType: commitment(T) })]);
  assert.equal(await opStatus(ask(deps, hash(0x103), VICTIM, T)), 403);
  // 4. The player's first input at index 1 with no witness there at all.
  c.close(hash(0x104), VICTIM, [ATTACKER, VICTIM], [witness({ outputType: commitment(T) })]);
  assert.equal(await opStatus(ask(deps, hash(0x104), VICTIM, T)), 403);
  // 5. In input_type or lock instead of output_type.
  c.close(hash(0x105), VICTIM, [VICTIM], [witness({ inputType: commitment(T) })]);
  assert.equal(await opStatus(ask(deps, hash(0x105), VICTIM, T)), 403);
  c.close(hash(0x106), VICTIM, [VICTIM], [witness({ lock: commitment(T) })]);
  assert.equal(await opStatus(ask(deps, hash(0x106), VICTIM, T)), 403);
  // 6. Another tag, or a byte too many / too few.
  c.close(hash(0x107), VICTIM, [VICTIM], [witness({ outputType: commitment(T, ccc.bytesFrom("embers-bounty/v2", "utf8")) })]);
  assert.equal(await opStatus(ask(deps, hash(0x107), VICTIM, T)), 403);
  c.close(hash(0x108), VICTIM, [VICTIM], [witness({ outputType: commitment(T, BOUNTY_TAG, 1) })]);
  assert.equal(await opStatus(ask(deps, hash(0x108), VICTIM, T)), 403);
  c.close(hash(0x109), VICTIM, [VICTIM], [witness({ outputType: commitment(T).slice(0, BOUNTY_TAG.length + 31) })]);
  assert.equal(await opStatus(ask(deps, hash(0x109), VICTIM, T)), 403);
  // 7. A witness that is not WitnessArgs at all, and inputs the RPC cannot read: 403, not 500.
  c.close(hash(0x10a), VICTIM, [VICTIM], ["0xdeadbeef"]);
  assert.equal(await opStatus(ask(deps, hash(0x10a), VICTIM, T)), 403);
  c.close(hash(0x10b), VICTIM, [VICTIM], [witness({ outputType: commitment(T) })]);
  c.failGetCell(true);
  assert.equal(await opStatus(ask(deps, hash(0x10b), VICTIM, T)), 403);
  c.failGetCell(false);
  // 8. The token of one run does not open another run of the same player (one token per open tx).
  const T2 = "5f".repeat(32);
  c.close(hash(0x10c), VICTIM, [VICTIM], [witness({ outputType: commitment(T2) })]);
  assert.equal(await opStatus(ask(deps, hash(0x10c), VICTIM, T)), 403);
  // 9. The token's other spellings are not the token (the operator hashes its hex text).
  assert.equal(await opStatus(ask(deps, hash(0x10b), VICTIM, "0x" + T)), 400);
  assert.equal(await opStatus(ask(deps, hash(0x10b), VICTIM, T.toUpperCase())), 400);
  assert.deepEqual(paid, [], "nothing paid, nothing reserved");
  for (const h of [0x101, 0x102, 0x103, 0x104, 0x105, 0x10a, 0x10c]) assert.equal(deps.store.get(`${hash(h)}:0`), undefined);
  // Control: the page's own shape (first input is the player's, with the commitment; more player inputs after) is paid.
  assert.equal(await opStatus(ask(deps, hash(0x10b), VICTIM, T)), 200);
  c.close(hash(0x10d), VICTIM, [VICTIM, ATTACKER, VICTIM], [witness({ outputType: commitment(T2) }), "0x", "0x"]);
  assert.equal(await opStatus(ask(deps, hash(0x10d), VICTIM, T2)), 200);
  assert.equal(paid.length, 2);
});

// ================================================================ bounty: the invoice it pays

const PLAYER = person("c0");
const PLAYER_TOKEN = "7e".repeat(32);
const AUTH = ("0x" + "ab".repeat(32)) as ccc.Hex;

/** The operator as operator/main.ts wires it: requestInvoice calls the LSP, pay() pays whatever invoice it is given. */
function wired(lsp: OperatorDeps["requestInvoice"]) {
  const c = bountyChain();
  c.close(hash(0x201), PLAYER, [PLAYER], [witness({ outputType: commitment(PLAYER_TOKEN) })]);
  /** What the operator's node sends: the invoice's own amount, unit, payee and hash. */
  const invoices = new Map<string, { amount: bigint; udt?: string; payee: string; hash: string }>();
  const sent: { amount: bigint; udt?: string; payee: string; hash: string }[] = [];
  const nodeStatus = new Map<string, string>();
  let throwAfterSend = 0;
  const deps: OperatorDeps = {
    client: c.client,
    run: RUN,
    store: new BountyStore(join(tmp("adv3-op-"), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: lsp,
    pay: async (invoice) => {
      const inv = invoices.get(invoice)!;
      sent.push(inv);
      nodeStatus.set(inv.hash, "Success");
      if (throwAfterSend > 0) {
        throwAfterSend--;
        throw new Error("send_payment: timed out"); // the payment left, the answer was lost
      }
      return inv.hash;
    },
    paymentStatus: async (h) => {
      const s = nodeStatus.get(h);
      if (!s) throw new PaymentUnknown("Payment session not found");
      return s;
    },
    operatorNode: async () => "02" + "00".repeat(32),
  };
  return { deps, invoices, sent, failNextSendAfterItLeft: () => void (throwAfterSend = 1) };
}
const askPlayer = (deps: OperatorDeps) =>
  payBounty(deps, { receiver_id: receiverIdFor(PLAYER.hash(), AUTH), auth_hash: AUTH, bounty_token: PLAYER_TOKEN, result: { tx_hash: hash(0x201), index: 0 } });

test("VULN: the operator pays whatever invoice the LSP hands back: 100x the bounty, in CKB, to another node — nothing reads it before paying", async () => {
  const w = wired(async (_id, amount) => {
    // A hostile or compromised LSP (lsp.ts: "players' bounties may go through a third party's LSP"),
    // or anyone on the path to LSP_URL if it is plain HTTP.
    w.invoices.set("evil", { amount: amount * 100n, udt: undefined, payee: "03" + "ee".repeat(32), hash: hash(0x301) });
    return { invoice: "evil", paymentHash: hash(0x301) };
  });
  const out = await askPlayer(w.deps);
  assert.equal(out.amount, (1000n * EMB).toString(), "the operator reports 1,000 EMB…");
  assert.deepEqual(w.sent, [{ amount: 100_000n * EMB, udt: undefined, payee: "03" + "ee".repeat(32), hash: hash(0x301) }], "…and its node sent 100,000 in CKB to a node that is not the LSP");
});

test("VULN: the payment hash is taken on the LSP's word: an LSP that names another hash than its invoice's gets a bounty paid twice after one lost answer", async () => {
  let n = 0;
  const w = wired(async (_id, amount) => {
    const real = hash(0x400 + n);
    const inv = `inv-${n++}`;
    w.invoices.set(inv, { amount, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE, hash: real });
    return { invoice: inv, paymentHash: hash(0x4ff) }; // not the invoice's hash
  });
  w.failNextSendAfterItLeft();
  assert.equal(await opStatus(askPlayer(w.deps)), 502, "the first payment left, but its answer was lost");
  // The retry asks the node about the recorded hash, which the node never saw: "never started", so it pays again.
  assert.equal(await opStatus(askPlayer(w.deps)), 200);
  assert.equal(w.sent.length, 2);
  assert.equal(w.sent.reduce((s, x) => s + x.amount, 0n), 2000n * EMB, "two bounties for one run");
});

// ================================================================ board: a small chain

const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;

function chain() {
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint }>();
  let n = 0;
  const client = {
    getCellLive: async (op: { txHash: string; index: number | bigint }) => (await new Promise((r) => setImmediate(r)), live.get(key(op))),
    getCell: async (op: { txHash: string; index: number | bigint }) => all.get(key(op)),
    getTransaction: async (h: string) => txs.get(h),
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
  const apply = (txLike: ccc.TransactionLike, status = "committed") => {
    const tx = ccc.Transaction.from(txLike);
    const h = tx.hash();
    tx.outputs.forEach((out, index) => all.set(`${h}:${index}`, ccc.Cell.from({ outPoint: { txHash: h, index }, cellOutput: out, outputData: tx.outputsData[index] ?? "0x" })));
    txs.set(h, { transaction: tx, status, blockNumber: 1n });
    if (status === "committed") commit(h);
    return h;
  };
  /** A pending transaction confirms. */
  const commit = (h: string) => {
    const t = txs.get(h)!;
    t.status = "committed";
    for (const i of t.transaction.inputs) live.delete(key(i.previousOutput));
    t.transaction.outputs.forEach((_, index) => live.set(`${h}:${index}`, all.get(`${h}:${index}`)!));
  };
  /** A committed transaction is rolled back by a reorg (and is not mined again). */
  const reorgOut = (h: string) => {
    const t = txs.get(h)!;
    t.status = "unknown";
    for (const i of t.transaction.inputs) live.set(key(i.previousOutput), all.get(key(i.previousOutput))!);
    t.transaction.outputs.forEach((_, index) => live.delete(`${h}:${index}`));
  };
  return { client, live, all, txs, give, apply, commit, reorgOut };
}
type Chain = ReturnType<typeof chain>;

function list(c: Chain, seller = SELLER, price = 250n * EMB) {
  const card = c.give(seller, CARD(0), 1n);
  const lock = ccc.Script.from(offerLock(OFFER_CODE, { sellerLockHash: seller.hash(), coinTypeHash: COIN_SCRIPT.hash(), price, allowance: ALLOWANCE }));
  const h = c.apply({ inputs: [{ previousOutput: card.outPoint }], outputs: [{ lock, type: CARD(0), capacity: tokenCellCapacity(seller) + ALLOWANCE }], outputsData: [le(1n)] });
  return { txHash: h, index: 0 };
}

/** The seller's lock of the card for `buyer`: spends the offer cell (and a cell of the seller's). */
function lockTx(c: Chain, at: { txHash: string; index: number }, buyer: ccc.Script, paymentHash: Hex, status = "committed") {
  const offer = c.all.get(key(at))!;
  const fee = c.give(SELLER, undefined, 0n, 100n * CKB);
  const args = encodeClaimArgs({
    hashAlgorithm: "ckb_hash",
    paymentHash,
    receiverLockHash: buyer.hash().slice(0, 42) as Hex,
    refundLockHash: SELLER.hash().slice(0, 42) as Hex,
    expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 48n * 3600n,
    receiverCapacity: 0n,
  });
  const h = c.apply(
    { inputs: [{ previousOutput: offer.outPoint }, { previousOutput: fee.outPoint }], outputs: [{ lock: { codeHash: CLAIM_CODE, hashType: "data2", args }, type: CARD(0), capacity: 300n * CKB }], outputsData: [le(1n)] },
    status,
  );
  return { tx_hash: h, index: 0 };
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
const sellerInvoice = (name: string, paymentHash: Hex) => invoiceBook.set(name, { paymentHash, amount: 250n * EMB, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE });

function market(c: Chain) {
  return new Market(join(tmp("adv3-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash(), claimLockCodeHash: CLAIM_CODE }, {}, invoices);
}

// ================================================================ board

test("VULN: a stranger who takes an offer in the gap between its take lapsing and the seller's lock confirming wipes the lapsed buyer: the real lock is never recorded, and the trade is lost", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c);
  const { id } = await m.create({ offer: { tx_hash: at.txHash, index: at.index } });
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.1");
  // The seller locks the card for BUYER at minute 14; the lock is still pending when the take lapses.
  advance(14 * 60_000);
  sellerInvoice("inv-gap", hash(0x501));
  const lk = lockTx(c, at, BUYER, hash(0x501), "pending");
  advance(60_000 + 1000);
  // The board shows the offer open again, and its cell is still live (the lock is not committed):
  // a stranger (any made-up lock, from any address) takes it at once.
  assert.deepEqual(await m.take(id, { buyer_lock: plain(ATTACKER) }, "198.51.100.9"), { state: "taken" });
  c.commit(lk.tx_hash);
  // The seller's page posts the genuine lock and invoice: refused, the board wants a lock for the stranger.
  assert.equal(await mkStatus(m.locked(id, { lock: lk, invoice: "inv-gap" })), 422);
  // The stranger's take lapses in turn; now the stranger is the "last buyer", and BUYER is forgotten,
  // although BUYER's take is only 31 minutes old (the late-lock window is 2 h).
  advance(15 * 60_000 + 1000);
  assert.equal(await mkStatus(m.locked(id, { lock: lk, invoice: "inv-gap" })), 422);
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.state === "open" || o.state === "closed", true);
  assert.equal(o.lastBuyer?.lockHash, ATTACKER.hash());
  assert.equal(o.invoice, undefined, "BUYER's page never sees the invoice; the card sits locked for BUYER until it refunds in 48 h");
});

test("VULN: a lock transaction rolled back by a reorg leaves its offer 'locked' for good: the sweep waits for the lock to commit, and nothing reopens it", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c, person("12"));
  const { id } = await m.create({ offer: { tx_hash: at.txHash, index: at.index } });
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.4");
  sellerInvoice("inv-reorg", hash(0x601));
  // lockTx spends SELLER's fee cell; the offer here is person("12")'s, so build the lock for it directly.
  const offer = c.all.get(key(at))!;
  const fee = c.give(person("12"), undefined, 0n, 100n * CKB);
  const args = encodeClaimArgs({ hashAlgorithm: "ckb_hash", paymentHash: hash(0x601), receiverLockHash: BUYER.hash().slice(0, 42) as Hex, refundLockHash: person("12").hash().slice(0, 42) as Hex, expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 48n * 3600n, receiverCapacity: 0n });
  const h = c.apply({ inputs: [{ previousOutput: offer.outPoint }, { previousOutput: fee.outPoint }], outputs: [{ lock: { codeHash: CLAIM_CODE, hashType: "data2", args }, type: CARD(0), capacity: 300n * CKB }], outputsData: [le(1n)] });
  assert.deepEqual(await m.locked(id, { lock: { tx_hash: h, index: 0 }, invoice: "inv-reorg" }), { state: "locked" });
  // A reorg drops the lock transaction: the offer cell is live again, the lock cell never existed.
  c.reorgOut(h);
  for (let i = 0; i < 5; i++) {
    advance(24 * 3600_000);
    await m.list();
  }
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.state, "locked", "five days later the board still shows the card locked for BUYER");
  assert.ok(c.live.has(key(at)), "while the offer cell is live on chain");
  // Nobody can take it, and an L1 purchase of the live cell cannot be recorded.
  assert.equal(await mkStatus(m.take(id, { buyer_lock: plain(ATTACKER) }, "198.51.100.10")), 409);
  assert.equal(await mkStatus(m.create({ offer: { tx_hash: at.txHash, index: at.index } })), 200, "a post of the cell does not reopen it either");
  assert.equal((await m.list()).find((x) => x.id === id)!.state, "locked");
});

test("refuses: a late lock for the lapsed buyer once someone else's lock has been recorded, and a second lock report for a locked offer", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c);
  const { id } = await m.create({ offer: { tx_hash: at.txHash, index: at.index } });
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.5");
  sellerInvoice("inv-one", hash(0x701));
  const lk = lockTx(c, at, BUYER, hash(0x701));
  assert.deepEqual(await m.locked(id, { lock: lk, invoice: "inv-one" }), { state: "locked" });
  // A second report (another invoice, even a genuine LSP one on the same hash) cannot replace the first.
  sellerInvoice("inv-two", hash(0x701));
  assert.equal(await mkStatus(m.locked(id, { lock: lk, invoice: "inv-two" })), 409);
  assert.equal((await m.list()).find((x) => x.id === id)!.invoice, "inv-one");
});
