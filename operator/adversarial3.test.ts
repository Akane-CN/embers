// Third adversarial round against the operator: the bounty commitment, the bounty's invoice, and
// the board's take/lapse/late-lock rules and sweep.
// npx tsx --test operator/adversarial3.test.ts
//
// Each "refuses: ..." test shows an attack (or failure) that is turned away, with a control for the
// honest path. Most were written as "VULN: ..." tests that asserted the bad outcome, then fixed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ccc, encodeClaimArgs, type Hex } from "fiber-claim-cell";
import { ALLOWANCE, offerLock, tokenCellCapacity } from "../game/src/chain/offerTx.js";
import { receiverIdFor } from "./bounty.js";
import { coinUnitsPerCkb, lspConfig } from "./lsp.js";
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
const COIN_UDT = ccc.hexFrom(COIN_SCRIPT.toBytes());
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
/** The payment hashes a close commits to (the player's; the operator pays only on these, each once). */
const COMMITTED = Array.from({ length: 8 }, (_, i) => hash(0x8000 + i));
const commitment = (token: string, tag: Uint8Array = BOUNTY_TAG, extra = 0) =>
  ccc.bytesConcat(tag, sha(token), ...COMMITTED, new Uint8Array(extra)).slice(0, tag.length + 32 * (1 + COMMITTED.length) + extra);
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
    requestInvoice: async (id, amount, _d, _u, h) => ({ invoice: `inv:${id}:${amount}:${h}`, paymentHash: h }),
    pay: async (invoice) => (paid.push(invoice), invoice.split(":")[3]),
    parseInvoice: async (invoice) => {
      const [, , amount, h] = invoice.split(":");
      return { paymentHash: h, amount: BigInt(amount), udt: COIN_UDT, payee: LSP_NODE };
    },
    lspNode: async () => LSP_NODE,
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
  // 6. Another tag (the old v1 one), or a byte too many / too few.
  c.close(hash(0x107), VICTIM, [VICTIM], [witness({ outputType: commitment(T, ccc.bytesFrom("embers-bounty/v1", "utf8")) })]);
  assert.equal(await opStatus(ask(deps, hash(0x107), VICTIM, T)), 403);
  c.close(hash(0x108), VICTIM, [VICTIM], [witness({ outputType: commitment(T, BOUNTY_TAG, 1) })]);
  assert.equal(await opStatus(ask(deps, hash(0x108), VICTIM, T)), 403);
  c.close(hash(0x109), VICTIM, [VICTIM], [witness({ outputType: commitment(T).slice(0, -1) })]);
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
  const invoices = new Map<string, { amount: bigint; udt?: string; payee: string; hash: string; algorithm?: string }>();
  const sent: { amount: bigint; udt?: string; payee: string; hash: string; algorithm?: string }[] = [];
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
    // parse_invoice on the operator's own node: what the invoice itself says.
    parseInvoice: async (invoice) => {
      const inv = invoices.get(invoice);
      if (!inv) throw new Error("invalid invoice");
      return { paymentHash: inv.hash, amount: inv.amount, udt: inv.udt, payee: inv.payee, hashAlgorithm: inv.algorithm };
    },
    lspNode: async () => LSP_NODE,
    paymentStatus: async (h) => {
      const s = nodeStatus.get(h);
      if (!s) throw new PaymentUnknown("Payment session not found");
      return s;
    },
    operatorNode: async () => "02" + "00".repeat(32),
  };
  return { deps, invoices, sent, store: deps.store, failNextSendAfterItLeft: () => void (throwAfterSend = 1) };
}
const askPlayer = (deps: OperatorDeps) =>
  payBounty(deps, { receiver_id: receiverIdFor(PLAYER.hash(), AUTH), auth_hash: AUTH, bounty_token: PLAYER_TOKEN, result: { tx_hash: hash(0x201), index: 0 } });

test("refuses: paying whatever invoice the LSP hands back (another amount, CKB, another UDT, another node, sha256, garbage); control: the LSP's own invoice for the bounty is paid", async () => {
  type Inv = { amount: bigint; udt?: string; payee: string; hash: string; algorithm?: string };
  let make: (amount: bigint, h: string) => Inv | "garbage" = (amount, h) => ({ amount, udt: COIN_UDT, payee: LSP_NODE, hash: h });
  let n = 0;
  const w = wired(async (_id, amount, _d, _u, h) => {
    // A hostile or compromised LSP (lsp.ts: "players' bounties may go through a third party's LSP"),
    // or anyone on the path to LSP_URL if it is plain HTTP. It is asked for an invoice on hash h.
    const inv = make(amount, h);
    const name = `inv-${n++}`;
    if (inv !== "garbage") w.invoices.set(name, inv);
    return { invoice: name, paymentHash: inv === "garbage" ? h : inv.hash };
  });
  const attempts: [string, (amount: bigint, h: string) => Inv | "garbage"][] = [
    ["100x the bounty", (amount, h) => ({ amount: amount * 100n, udt: COIN_UDT, payee: LSP_NODE, hash: h })],
    ["one unit more", (amount, h) => ({ amount: amount + 1n, udt: COIN_UDT, payee: LSP_NODE, hash: h })],
    ["in CKB", (amount, h) => ({ amount, udt: undefined, payee: LSP_NODE, hash: h })],
    ["in another UDT", (amount, h) => ({ amount, udt: ccc.hexFrom(CARD(1).toBytes()), payee: LSP_NODE, hash: h })],
    ["to another node", (amount, h) => ({ amount, udt: COIN_UDT, payee: "03" + "ee".repeat(32), hash: h })],
    ["under sha256", (amount, h) => ({ amount, udt: COIN_UDT, payee: LSP_NODE, hash: h, algorithm: "sha256" })],
    ["not an invoice", () => "garbage"],
  ];
  for (const [what, f] of attempts) {
    make = f;
    assert.equal(await opStatus(askPlayer(w.deps)), 502, what);
    assert.deepEqual(w.sent, [], `${what}: nothing sent`);
    assert.equal(w.store.get(`${hash(0x201)}:0`)?.state, "FAILED");
  }
  // Each refused invoice used up its committed hash: the next ask is on the next one.
  assert.deepEqual(w.store.get(`${hash(0x201)}:0`)?.hashesTried, COMMITTED.slice(0, attempts.length));
  // Control: the LSP's invoice — its node, the bounty's amount, the coin, ckb_hash (named or not), the hash asked for.
  make = (amount, h) => ({ amount, udt: COIN_UDT, payee: LSP_NODE, hash: h, algorithm: "ckb_hash" });
  const out = await askPlayer(w.deps);
  assert.equal(out.amount, (1000n * EMB).toString());
  const last = COMMITTED[attempts.length];
  assert.deepEqual(w.sent, [{ amount: 1000n * EMB, udt: COIN_UDT, payee: LSP_NODE, hash: last, algorithm: "ckb_hash" }]);
  assert.equal(w.store.get(`${hash(0x201)}:0`)?.paymentHash, last);
});

test("refuses: an LSP naming another payment hash than its invoice's (which would get a bounty paid twice after one lost answer); control: a lost answer for an honest invoice is not paid twice", async () => {
  let n = 0;
  let lie = true;
  const w = wired(async (_id, amount, _d, _u, h) => {
    const real = h; // the committed hash it was asked for
    const inv = `inv-${n++}`;
    w.invoices.set(inv, { amount, udt: COIN_UDT, payee: LSP_NODE, hash: real });
    return { invoice: inv, paymentHash: lie ? hash(0x4ff) : real }; // not the invoice's hash, while lying
  });
  w.failNextSendAfterItLeft();
  assert.equal(await opStatus(askPlayer(w.deps)), 502);
  assert.equal(w.sent.length, 0, "not paid: the invoice is on another hash than the LSP said");
  assert.equal(w.store.get(`${hash(0x201)}:0`)?.paymentHash, undefined);
  // Control: the honest LSP. The first payment leaves but its answer is lost; the retry asks the
  // node about the invoice's own hash, finds it paid, and pays nothing more (and, since
  // adversarial5, answers 409 "has been paid" where it answered 200: the record stayed SENDING on
  // its hash and is reconciled to PAID before anything else).
  lie = false;
  assert.equal(await opStatus(askPlayer(w.deps)), 502, "the payment left, but its answer was lost");
  assert.equal(w.sent.length, 1);
  assert.equal(w.store.get(`${hash(0x201)}:0`)?.paymentHash, w.sent[0].hash, "the hash read from the invoice is recorded");
  assert.equal(await opStatus(askPlayer(w.deps)), 409);
  assert.equal(await opStatus(askPlayer(w.deps)), 409);
  assert.equal(w.sent.length, 1, "one bounty for one run");
  assert.equal(w.store.get(`${hash(0x201)}:0`)?.state, "PAID", "the node reports it paid (PAID since adversarial4)");
});

test("LSP_COIN_PER_CKB sets the rate path B charges for the CKB it fronts (default 1 coin per CKB)", () => {
  assert.equal(coinUnitsPerCkb(undefined, 8), 100_000_000n);
  assert.equal(coinUnitsPerCkb("", 8), 100_000_000n);
  assert.equal(coinUnitsPerCkb("2.5", 8), 250_000_000n);
  assert.equal(coinUnitsPerCkb("0.00000001", 8), 1n);
  for (const bad of ["0", "0.0", "-1", "abc", "1e3", "1.000000001", " 1 2"]) assert.throws(() => coinUnitsPerCkb(bad, 8), /LSP_COIN_PER_CKB/, bad);
  const base = { fiber: {} as never, client: {} as never, signer: {} as never, statePath: "x", coin: COIN };
  assert.equal(lspConfig(base).udts![0].unitsPerCkb, 100_000_000n);
  assert.equal(lspConfig({ ...base, coinUnitsPerCkb: 250_000_000n }).udts![0].unitsPerCkb, 250_000_000n);
});

// ================================================================ board: a small chain

const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;

function chain() {
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint; blockHash?: string }>();
  /** The chain's block hash at each height (every transaction here is in block 1). */
  const headers = new Map<bigint, string>([[1n, hash(0xb10c1)]]);
  let n = 0;
  const client = {
    getHeaderByNumber: async (b: bigint) => (headers.has(BigInt(b)) ? { number: BigInt(b), hash: headers.get(BigInt(b)) } : undefined),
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
    txs.set(h, { transaction: tx, status, blockNumber: 1n, blockHash: headers.get(1n) });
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
  /** A committed transaction is rolled back by a reorg (and is not mined again): its block is replaced. */
  const reorgOut = (h: string) => {
    const t = txs.get(h)!;
    t.status = "unknown";
    headers.set(1n, hash(0xb10c2));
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
function lockTx(c: Chain, at: { txHash: string; index: number }, buyer: ccc.Script, paymentHash: Hex, status = "committed", hashAlgorithm: "ckb_hash" | "sha256" = "ckb_hash") {
  const offer = c.all.get(key(at))!;
  const fee = c.give(SELLER, undefined, 0n, 100n * CKB);
  const args = encodeClaimArgs({
    hashAlgorithm,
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

const invoiceBook = new Map<string, { paymentHash: string; amount: bigint; udt?: string; payee?: string; hashAlgorithm?: string }>();
const invoices: InvoiceCheck = {
  parse: async (inv) => {
    const p = invoiceBook.get(inv);
    if (!p) throw new Error("bad invoice");
    return p;
  },
  lspNode: async () => LSP_NODE,
};
const sellerInvoice = (name: string, paymentHash: Hex, hashAlgorithm?: string) => invoiceBook.set(name, { paymentHash, amount: 250n * EMB, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE, hashAlgorithm });

function market(c: Chain) {
  return new Market(join(tmp("adv3-mk-"), "m.json"), c.client, "EMB", { offerCodeHash: OFFER_CODE, coinTypeHash: COIN_SCRIPT.hash(), tokenTypeHash: (t) => CARD(t).hash(), claimLockCodeHash: CLAIM_CODE }, {}, invoices);
}

// ================================================================ board

test("refuses: a stranger who takes an offer in the gap between its take lapsing and the seller's lock confirming wiping the lapsed buyer; every buyer lapsed in the last 2 h can still be locked for", async () => {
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
  // The seller's page posts the genuine lock and invoice: recorded, for BUYER.
  assert.deepEqual(await m.locked(id, { lock: lk, invoice: "inv-gap" }), { state: "locked" });
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.buyer?.lockHash, BUYER.hash());
  assert.equal(o.invoice, "inv-gap", "BUYER's page sees the invoice");
  assert.equal(o.lastBuyer, undefined);

  // The same when the stranger's take has lapsed too (BUYER is no longer the last buyer).
  const BUYER2 = person("23");
  const at2 = list(c);
  const { id: id2 } = await m.create({ offer: { tx_hash: at2.txHash, index: at2.index } });
  await m.take(id2, { buyer_lock: plain(BUYER2) }, "203.0.113.2");
  advance(14 * 60_000);
  sellerInvoice("inv-gap2", hash(0x502));
  const lk2 = lockTx(c, at2, BUYER2, hash(0x502), "pending");
  advance(60_000 + 1000);
  const STRANGER2 = person("67");
  await m.take(id2, { buyer_lock: plain(STRANGER2) }, "198.51.100.11");
  advance(15 * 60_000 + 1000);
  assert.equal((await m.list()).find((x) => x.id === id2)!.lastBuyer?.lockHash, STRANGER2.hash());
  c.commit(lk2.tx_hash);
  // A lock for a lock that never took the offer is refused; BUYER2's (taken 31 minutes ago) is recorded.
  sellerInvoice("inv-nobody", hash(0x503));
  const nobody = lockTx(c, at2, person("68"), hash(0x503));
  assert.equal(await mkStatus(m.locked(id2, { lock: nobody, invoice: "inv-nobody" })), 422);
  assert.deepEqual(await m.locked(id2, { lock: lk2, invoice: "inv-gap2" }), { state: "locked" });
  assert.equal((await m.list()).find((x) => x.id === id2)!.buyer?.lockHash, BUYER2.hash());

  // Control: the window is 2 h from the take. A lock for a buyer whose take was 2 h ago is refused.
  const BUYER3 = person("24");
  const at3 = list(c);
  const { id: id3 } = await m.create({ offer: { tx_hash: at3.txHash, index: at3.index } });
  await m.take(id3, { buyer_lock: plain(BUYER3) }, "203.0.113.3");
  sellerInvoice("inv-late", hash(0x504));
  const lk3 = lockTx(c, at3, BUYER3, hash(0x504));
  advance(2 * 3600_000 + 1000);
  assert.equal(await mkStatus(m.locked(id3, { lock: lk3, invoice: "inv-late" })), 409);
});

test("refuses: a lock transaction rolled back by a reorg leaving its offer 'locked' for good; control: a lock back in the pool, or a node that does not see the offer cell, keeps it locked", async () => {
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
  const state = async () => (await m.list()).find((x) => x.id === id)!;

  // A reorg drops the lock transaction; it is back in the pool (pending): it will be mined again. Kept.
  c.reorgOut(h);
  c.txs.get(h)!.status = "pending";
  for (let i = 0; i < 3; i++) (advance(3600_000), await m.list());
  assert.equal((await state()).state, "locked");
  // The node does not know it, but says the offer cell is gone too (it is behind, or the cell went another way): kept.
  c.txs.get(h)!.status = "unknown";
  c.live.delete(key(at));
  for (let i = 0; i < 3; i++) (advance(3600_000), await m.list());
  assert.equal((await state()).state, "locked");

  // Unknown, and the offer cell live again: not on the first look, but on a second one a minute later.
  c.live.set(key(at), c.all.get(key(at))!);
  advance(3600_000);
  assert.equal((await state()).state, "locked", "one look is not enough");
  advance(61_000);
  const o = await state();
  assert.equal(o.state, "open", "the offer is back on the board");
  for (const k of ["lock", "invoice", "paymentHash", "buyer", "lockedAtMs"] as const) assert.equal(o[k], undefined, k);
  // It can be taken again (BUYER's lock is gone; someone else takes it), and the seller can lock it for that buyer.
  assert.deepEqual(await m.take(id, { buyer_lock: plain(ATTACKER) }, "198.51.100.10"), { state: "taken" });
});

test("refuses: a locked card whose invoice and lock use another hash algorithm than ckb_hash (a seller registered with sha256)", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const cases: [string, "ckb_hash" | "sha256", string | undefined, number][] = [
    ["sha256 invoice, ckb_hash lock", "ckb_hash", "sha256", 422],
    ["ckb_hash invoice, sha256 lock", "sha256", "ckb_hash", 422],
    ["sha256 invoice, sha256 lock", "sha256", "sha256", 422],
    ["no attribute (ckb_hash), sha256 lock", "sha256", undefined, 422],
    ["no attribute (ckb_hash), ckb_hash lock", "ckb_hash", undefined, 200],
    ["ckb_hash invoice, ckb_hash lock", "ckb_hash", "ckb_hash", 200],
  ];
  for (const [i, [what, lockAlg, invAlg, want]] of cases.entries()) {
    const buyer = person((0x30 + i).toString(16));
    const at = list(c);
    const { id } = await m.create({ offer: { tx_hash: at.txHash, index: at.index } });
    await m.take(id, { buyer_lock: plain(buyer) }, `203.0.113.${20 + i}`);
    sellerInvoice(`inv-alg-${i}`, hash(0x800 + i), invAlg);
    const lk = lockTx(c, at, buyer, hash(0x800 + i), "committed", lockAlg);
    assert.equal(await mkStatus(m.locked(id, { lock: lk, invoice: `inv-alg-${i}` })), want, what);
  }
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
