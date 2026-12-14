// Second adversarial round against the operator: bounty, chain-following board, shop.
// npx tsx --test operator/adversarial2.test.ts
//
// "VULN: ..." tests show an attack that works today (they assert the bad outcome);
// "refuses: ..." tests show an attack that is turned away.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AsyncReceiveLsp, ccc, encodeClaimArgs, type FiberRpc, type Hex } from "fiber-claim-cell";
import { ALLOWANCE, offerLock, tokenCellCapacity, withdrawalTx } from "../game/src/chain/offerTx.js";
import { receiverIdFor } from "./bounty.js";
import { Market, MarketError, type InvoiceCheck } from "./market.js";
import { OperatorError, payBounty, type OperatorDeps } from "./server.js";
import { Shop } from "./shop.js";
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
const HOUR = 3_600_000n;
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
const le = (n: bigint, w = 16) => ccc.hexFrom(ccc.numLeToBytes(n, w));
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const person = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const SELLER = person("11");
const BUYER = person("22");
const ATTACKER = person("66");
const SHOP_LOCK = person("5a");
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
const opStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : 500));

// ---------------------------------------------------------------- a small chain

const key = (op: { txHash: string; index: number | bigint }) => `${op.txHash}:${Number(op.index)}`;

function chain() {
  const live = new Map<string, ccc.Cell>();
  const all = new Map<string, ccc.Cell>();
  const txs = new Map<string, { transaction: ccc.Transaction; status: string; blockNumber?: bigint }>();
  const calls = { getCellLive: 0, getTransaction: 0, getCell: 0 };
  /** Out points a lagging RPC backend does not know yet (get_live_cell → "unknown"). */
  const lagging = new Set<string>();
  let n = 0;
  const client = {
    getCellLive: async (op: { txHash: string; index: number | bigint }) => {
      calls.getCellLive++;
      await new Promise((r) => setImmediate(r));
      return lagging.has(key(op)) ? undefined : live.get(key(op));
    },
    getCell: async (op: { txHash: string; index: number | bigint }) => (calls.getCell++, all.get(key(op))),
    getTransaction: async (h: string) => (calls.getTransaction++, txs.get(h)),
    waitTransaction: async () => undefined,
    async *findCellsOnChain(q: { script: ccc.ScriptLike; scriptSearchMode?: string; filter?: { script?: ccc.ScriptLike } }) {
      const s = ccc.Script.from(q.script);
      const typeH = q.filter?.script ? ccc.Script.from(q.filter.script).hash() : undefined;
      for (const c of [...live.values()]) {
        const l = c.cellOutput.lock;
        const match = q.scriptSearchMode === "prefix" ? l.codeHash === s.codeHash && l.hashType === s.hashType && l.args.startsWith(s.args) : l.hash() === s.hash();
        if (match && (typeH === undefined || c.cellOutput.type?.hash() === typeH)) yield c;
      }
    },
  } as unknown as ccc.Client;
  const add = (c: ccc.Cell) => (live.set(key(c.outPoint), c), all.set(key(c.outPoint), c), c);
  /** A cell out of nowhere (a faucet, a mint): no transaction record. */
  const give = (lock: ccc.Script, type: ccc.Script | undefined, amount: bigint, capacity = 200n * CKB) =>
    add(ccc.Cell.from({ outPoint: { txHash: hash(0xf00000 + n++), index: 0 }, cellOutput: { capacity, lock, type }, outputData: type ? le(amount) : "0x" }));
  const apply = (txLike: ccc.TransactionLike, status = "committed") => {
    const tx = ccc.Transaction.from(txLike);
    const h = tx.hash();
    if (status === "committed") for (const i of tx.inputs) live.delete(key(i.previousOutput));
    tx.outputs.forEach((out, index) => {
      const c = ccc.Cell.from({ outPoint: { txHash: h, index }, cellOutput: out, outputData: tx.outputsData[index] ?? "0x" });
      all.set(key(c.outPoint), c);
      if (status === "committed") live.set(key(c.outPoint), c);
    });
    txs.set(h, { transaction: tx, status, blockNumber: 1n });
    return h;
  };
  return { client, live, all, txs, calls, lagging, add, give, apply };
}
type Chain = ReturnType<typeof chain>;

/** The page's listing: the seller's card cell into an offer cell (standard terms). */
function list(c: Chain, o: { seller?: ccc.Script; card?: ccc.Cell; token?: number; price?: bigint; amount?: bigint; capacity?: bigint; allowance?: bigint; coin?: ccc.Script; funder?: ccc.Script }) {
  const seller = o.seller ?? SELLER;
  const card = o.card ?? c.give(o.funder ?? seller, CARD(o.token ?? 0), o.amount ?? 1n);
  const lock = ccc.Script.from(offerLock(OFFER_CODE, { sellerLockHash: seller.hash(), coinTypeHash: (o.coin ?? COIN_SCRIPT).hash(), price: o.price ?? 250n * EMB, allowance: o.allowance ?? ALLOWANCE }));
  const h = c.apply({
    inputs: [{ previousOutput: card.outPoint }],
    outputs: [{ lock, type: card.cellOutput.type, capacity: o.capacity ?? tokenCellCapacity(seller) + ALLOWANCE }],
    outputsData: [le(o.amount ?? 1n)],
  });
  return { txHash: h, index: 0 };
}

/** Seller withdraws an offer cell (its own input unlocks it); returns the card cell back. */
function withdraw(c: Chain, at: { txHash: string; index: number }, seller = SELLER, extra: { outputs?: ccc.CellOutputLike[]; outputsData?: ccc.HexLike[]; inputs?: ccc.Cell[] } = {}) {
  const offer = c.live.get(key(at))!;
  const fee = c.give(seller, undefined, 0n, 100n * CKB);
  const h = c.apply({
    inputs: [{ previousOutput: offer.outPoint }, { previousOutput: fee.outPoint }, ...(extra.inputs ?? []).map((x) => ({ previousOutput: x.outPoint }))],
    outputs: [{ lock: seller, type: offer.cellOutput.type, capacity: tokenCellCapacity(seller) }, ...(extra.outputs ?? [])],
    outputsData: [le(ccc.numLeFromBytes(ccc.bytesFrom(offer.outputData).slice(0, 16))), ...(extra.outputsData ?? [])],
  });
  return c.live.get(`${h}:0`)!;
}

/** Parsed invoices by text, as the operator's node would read them. */
const invoiceBook = new Map<string, { paymentHash: string; amount: bigint; udt?: string; payee?: string }>();
const invoices: InvoiceCheck = {
  parse: async (inv) => {
    const p = invoiceBook.get(inv);
    if (!p) throw new Error("bad invoice");
    return p;
  },
  lspNode: async () => LSP_NODE,
};

function market(c: Chain, limits = {}) {
  return new Market(join(tmp("adv2-mk-"), "m.json"), c.client, "EMB", {
    offerCodeHash: OFFER_CODE,
    coinTypeHash: COIN_SCRIPT.hash(),
    tokenTypeHash: (t) => CARD(t).hash(),
    claimLockCodeHash: CLAIM_CODE,
  }, limits, invoices);
}
const post = (m: Market, at: { txHash: string; index: number }) => m.create({ offer: { tx_hash: at.txHash, index: at.index } });

/** The seller's lock of a taken offer: spends the offer cell, claim lock for `buyer`, refund to seller. */
function lockTx(c: Chain, at: { txHash: string; index: number }, o: { buyer?: ccc.Script; seller?: ccc.Script; paymentHash?: Hex; amount?: bigint; type?: ccc.Script; status?: string; spend?: boolean; refund?: ccc.Script; code?: ccc.Hex }) {
  const seller = o.seller ?? SELLER;
  const offer = c.all.get(key(at))!;
  const fee = c.give(seller, undefined, 0n, 100n * CKB);
  const args = encodeClaimArgs({
    hashAlgorithm: "ckb_hash",
    paymentHash: o.paymentHash ?? hash(0xabc),
    receiverLockHash: (o.buyer ?? BUYER).hash().slice(0, 42) as Hex,
    refundLockHash: (o.refund ?? seller).hash().slice(0, 42) as Hex,
    expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 48n * 3600n,
    receiverCapacity: 0n,
  });
  const h = c.apply(
    {
      inputs: [...(o.spend === false ? [] : [{ previousOutput: offer.outPoint }]), { previousOutput: fee.outPoint }],
      outputs: [{ lock: { codeHash: o.code ?? CLAIM_CODE, hashType: "data2", args }, type: o.type ?? offer.cellOutput.type, capacity: 300n * CKB }],
      outputsData: [le(o.amount ?? 1n)],
    },
    o.status ?? "committed",
  );
  return { tx_hash: h, index: 0 };
}

// ================================================================ bounty

/** The payment hashes a close commits to (the player's own, registered with its receiver). */
const COMMITTED = Array.from({ length: 8 }, (_, i) => hash(0x5151 + i));
/** A close transaction: the witness of its first input (under `player`) commits to sha256(token) and COMMITTED, unless `token` is undefined. */
function closeTx(player: ccc.Script, outputs: ccc.CellOutputLike[], outputsData: ccc.HexLike[], token?: string) {
  const input = ccc.Cell.from({ outPoint: { txHash: hash(0xe0), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: player }, outputData: "0x" });
  const witness = token === undefined ? "0x" : ccc.hexFrom(ccc.WitnessArgs.from({ outputType: ccc.bytesConcat(BOUNTY_TAG, createHash("sha256").update(token).digest(), ...COMMITTED) }).toBytes());
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: input.outPoint }], outputs, outputsData, witnesses: [witness] });
  return { tx, input };
}

test("refuses: anyone stealing any player's bounty: the LSP registers a receiver for a lock without proof of owning it, but the bounty needs the token the player's close tx commits to", async () => {
  // A real result cell (cleared run) of the victim, as in operator.test.ts.
  const RESULT =
    "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
  const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
  // The victim's result: the real cell with the victim's lock hash in it (bytes 2..34). A lock script is public
  // (it is in every transaction its owner made), and the result names its hash.
  const victimLock = person("3c");
  const result = RESULT.slice(0, 6) + victimLock.hash().slice(2) + RESULT.slice(6 + 64);
  // The victim's page committed to its own token in the close transaction (its signature covers that witness).
  const victimToken = "5e".repeat(32);
  const close = closeTx(victimLock, [{ lock: victimLock, type: RUN }], [result], victimToken);

  // The LSP (fiber-claim-cell), with a stand-in Fiber node.
  const ATTACKER_NODE = "03" + "66".repeat(32);
  const status = new Map<string, string>();
  const forwarded: string[] = [];
  const fiber = {
    nodeInfo: async () => ({ pubkey: LSP_NODE }),
    newHoldInvoice: async (p: { paymentHash: Hex }) => (status.set(p.paymentHash, "Open"), { invoice_address: `lsp-invoice-${p.paymentHash}` }),
    invoiceStatus: async (h: Hex) => status.get(h) ?? "Open",
    incomingTlc: async () => ({ channelId: "0x01", peer: "02" + "aa".repeat(32), expiryMs: BigInt(Date.now()) + 24n * HOUR }),
    cancelInvoice: async (h: Hex) => void status.set(h, "Cancelled"),
    parseInvoice: async (inv: string) => ({
      invoice: {
        amount: "0x" + (990n * EMB).toString(16),
        data: { payment_hash: inv.split(":")[1], attrs: [{ payee_public_key: ATTACKER_NODE }, { udt_script: ccc.hexFrom(COIN_SCRIPT.toBytes()) }] },
      },
    }),
    sendPayment: async (p: { invoice: string }) => (forwarded.push(p.invoice), { status: "Inflight" }),
  } as unknown as FiberRpc;
  const PAYER_KEY = "operator-payer-key";
  const sha = (s: string) => ccc.hexFrom(createHash("sha256").update(s).digest());
  const lsp = new AsyncReceiveLsp({
    fiber,
    client: {} as ccc.Client,
    signer: { getRecommendedAddressObj: async () => ({ script: person("77") }) } as unknown as ccc.Signer,
    deployment: { txHash: hash(1), index: 0, codeHash: CLAIM_CODE },
    statePath: join(tmp("adv2-lsp-"), "lsp.json"),
    currency: "Fibt",
    feePathA: { base: 0n, ppm: 1000n },
    feePathB: { base: 1n * CKB, ppm: 1000n },
    dFinalMs: 24n * HOUR,
    dMinMs: 160n * 60_000n,
    dRandMs: 4n * HOUR,
    dFwdMs: 4n * HOUR,
    deltaSettleMs: 4n * HOUR,
    tWakeMs: 20_000n,
    wMinMs: 6n * HOUR,
    deltaMarginMs: 1n * HOUR,
    invoiceExpirySeconds: 3600n,
    payerKeyHashes: [sha(PAYER_KEY)],
    udts: [{ name: "EMB", script: COIN_SCRIPT, cellDeps: [], unitsPerCkb: 100_000_000n }],
    wake: async () => {},
  });
  await lsp.init();

  // The attacker registers the VICTIM's lock, with the attacker's own node and auth token. No signature asked.
  const attackerToken = "attacker-token";
  const attackerAuth = sha(attackerToken) as ccc.Hex;
  const reg = lsp.register({ lock: victimLock, nodePubkey: ATTACKER_NODE, hashAlgorithm: "ckb_hash", hashes: [hash(0x5150)], authHash: attackerAuth });
  assert.equal(reg.receiverId, receiverIdFor(victimLock.hash(), attackerAuth), "the id the operator recomputes from the result's lock");

  // The operator, wired to that LSP as operator/main.ts wires it.
  const store = new BountyStore(join(tmp("adv2-op-"), "s.json"));
  let onChain = close;
  const deps: OperatorDeps = {
    client: { getTransaction: async () => ({ transaction: onChain.tx, status: "committed", blockNumber: 100n }), getCell: async () => onChain.input, getTip: async () => 110n } as unknown as ccc.Client,
    run: RUN,
    store,
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: (receiverId, amount, description, udt, paymentHash) => lsp.requestInvoice({ receiverId, amount, description, udt, token: PAYER_KEY, paymentHash: paymentHash as Hex }),
    pay: async (invoice) => {
      const h = invoice.replace("lsp-invoice-", "");
      status.set(h, "Received"); // the operator's payment reaches the LSP and is held
      return h;
    },
    // The operator's node reads the LSP's invoice (what the LSP issued for that hash).
    parseInvoice: async (invoice) => {
      const h = invoice.replace("lsp-invoice-", "") as Hex;
      const p = lsp.getPayment(h);
      return { paymentHash: h, amount: BigInt(p.amount), udt: p.udt && ccc.hexFrom(ccc.Script.from(p.udt as ccc.ScriptLike).toBytes()), payee: LSP_NODE };
    },
    lspNode: async () => LSP_NODE,
    paymentStatus: async () => "Inflight",
    operatorNode: async () => "02" + "00".repeat(32),
  };
  // The victim's result is public on chain, but the attacker does not know the victim's token.
  const steal = (token: unknown) => payBounty(deps, { receiver_id: reg.receiverId, auth_hash: attackerAuth, bounty_token: token, result: { tx_hash: hash(0xcd), index: 0 } });
  assert.equal(await opStatus(steal(undefined)), 400, "no token");
  assert.equal(await opStatus(steal("66".repeat(32))), 403, "a token the close tx does not commit to");
  assert.equal(await opStatus(steal(victimToken.toUpperCase())), 400, "another spelling of the token");
  assert.equal(store.get(`${hash(0xcd)}:0`), undefined, "nothing was reserved or paid");
  assert.deepEqual(forwarded, []);
  // The real player, with its token and its own receiver, is paid.
  const victimAuth = sha("victim-token") as ccc.Hex;
  lsp.register({ lock: victimLock, hashAlgorithm: "ckb_hash", hashes: [hash(0x5150 + 0x100), ...COMMITTED], authHash: victimAuth });
  const out = await payBounty(deps, { receiver_id: receiverIdFor(victimLock.hash(), victimAuth), auth_hash: victimAuth, bounty_token: victimToken, result: { tx_hash: hash(0xcd), index: 0 } });
  assert.equal(out.amount, (1000n * EMB).toString());
  assert.equal(out.paymentHash, COMMITTED[0], "on the first hash the player's close committed to (not whichever the LSP would pick)");
  // A close transaction with no commitment earns no bounty, whoever asks.
  onChain = closeTx(victimLock, [{ lock: victimLock, type: RUN }], [result]);
  assert.equal(await opStatus(payBounty(deps, { receiver_id: receiverIdFor(victimLock.hash(), victimAuth), auth_hash: victimAuth, bounty_token: victimToken, result: { tx_hash: hash(0xce), index: 0 } })), 403);
});

test("refuses: replaying one result's bounty under another spelling (upper-case hash, string or -0 index)", async () => {
  const RESULT =
    "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
  const lockHash = SELLER.hash();
  const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
  const token = "7e".repeat(32);
  const { tx, input } = closeTx(SELLER, [{ lock: SELLER, type: RUN }], [RESULT.slice(0, 6) + lockHash.slice(2) + RESULT.slice(70)], token);
  const paid: string[] = [];
  const deps: OperatorDeps = {
    client: { getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }), getCell: async () => input, getTip: async () => 110n } as unknown as ccc.Client,
    run: RUN,
    store: new BountyStore(join(tmp("adv2-op-"), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (_id, amount, _d, _u, h) => ({ invoice: `inv:${amount}:${h}`, paymentHash: h }),
    pay: async (i) => (paid.push(i), i.split(":")[2]),
    parseInvoice: async (i) => ({ paymentHash: i.split(":")[2], amount: BigInt(i.split(":")[1]), udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE }),
    lspNode: async () => LSP_NODE,
    paymentStatus: async () => "Success",
    operatorNode: async () => "02",
  };
  const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;
  const body = (tx_hash: string, index: unknown) => ({ receiver_id: receiverIdFor(lockHash, auth), auth_hash: auth, bounty_token: token, result: { tx_hash, index } });
  assert.equal(await opStatus(payBounty(deps, body(hash(0xcd), 0))), 200);
  assert.equal(await opStatus(payBounty(deps, body(hash(0xcd).toUpperCase().replace("0X", "0x"), 0))), 400);
  assert.equal(await opStatus(payBounty(deps, body(hash(0xcd), "0"))), 400);
  assert.equal(await opStatus(payBounty(deps, body(hash(0xcd), -0))), 409);
  assert.equal(await opStatus(payBounty(deps, body(hash(0xcd), 0.0))), 409);
  assert.equal(paid.length, 1);
});

// ================================================================ board: scan, sweep, state

test("refuses: junk offer cells (other coin, odd price, no card, odd allowance, seller not among the inputs) are never listed, and each is read only once", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  list(c, { coin: person("99") }); // asks for another coin
  list(c, { price: 199n * EMB }); // under the board's minimum
  list(c, { price: 1_000_001n * EMB });
  list(c, { allowance: 0n, capacity: tokenCellCapacity(SELLER) }); // the buyer would fund the cells
  list(c, { amount: 0n }); // nothing in it
  // A card type the game does not know.
  const fake = c.give(SELLER, ccc.Script.from({ codeHash: "0x" + "ee".repeat(32), hashType: "type", args: "0x" }), 1n);
  list(c, { card: fake });
  // A real card, but the offer names SELLER while only ATTACKER's cells made it: the seller's lock is unknown.
  list(c, { seller: SELLER, funder: ATTACKER });
  await m.scan(true);
  assert.equal((await m.list()).length, 0);
  const before = { ...c.calls };
  for (let i = 0; i < 3; i++) {
    advance(11_000);
    await m.scan(true);
  }
  assert.equal(c.calls.getTransaction, before.getTransaction, "no junk cell is read twice");
  assert.equal(c.calls.getCell, before.getCell);
});

test("refuses: one card listed and withdrawn over and over growing the board for good: GET /api/market shows at most 50 ended offers, and the file drops them after 7 days", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  let card = c.give(ATTACKER, CARD(6), 1n);
  const CYCLES = 150;
  for (let i = 0; i < CYCLES; i++) {
    const at = list(c, { seller: ATTACKER, card, price: 1_000_000n * EMB });
    await post(m, at); // or wait for the scan
    card = withdraw(c, at, ATTACKER); // two transactions a cycle, one card, no cost but fees
  }
  // The sweep closes each: gone at two looks a minute apart.
  advance(16_000);
  await m.list();
  advance(61_000);
  const offers = await m.list();
  assert.equal(offers.length, 50, "at most 50 closed or done offers are served");
  assert.ok(offers.every((o) => o.state === "closed"));
  // A week later they are gone from the file too.
  advance(7 * 24 * 3600_000 + 1000);
  assert.equal((await m.list()).length, 0);
  const file = JSON.parse(readFileSync((m as unknown as { path: string }).path, "utf8"));
  assert.equal(Object.keys(file).length, 0, "ended records are pruned");
});

test("refuses: GET /api/market waiting on a slow sweep: at most 8 get_live_cell at once, and the request returns within a few seconds", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const N = 120;
  for (let i = 0; i < N; i++) await post(m, list(c, { seller: ATTACKER, token: 6, price: 1_000_000n * EMB }));
  advance(16_000);
  // A slow node: 200 ms a call (one after another, 24 s for all).
  const real = c.client.getCellLive.bind(c.client);
  let now = 0;
  let most = 0;
  let calls = 0;
  (c.client as unknown as Record<string, unknown>).getCellLive = async (...a: Parameters<typeof real>) => {
    most = Math.max(most, ++now);
    calls++;
    await new Promise((r) => setTimeout(r, 200));
    now--;
    return real(...a);
  };
  const t0 = realNow();
  const offers = await m.list();
  const took = realNow() - t0;
  assert.ok(took < 3000, `GET took ${took} ms`);
  assert.equal(offers.length, N, "the board answers with what it knows");
  assert.ok(most <= 8, `${most} calls at once`);
  // The sweep finishes in the background.
  while (calls < N || now > 0) await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls, N);
});

test("refuses: a lagging RPC (or a reorg) closing a live offer for good: one 'not live' closes nothing, and a closed offer whose cell is live comes back", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c, {});
  const { id } = await post(m, at);
  const stateOf = async () => (await m.list()).find((o) => o.id === id)?.state;
  // One get_live_cell answered by a node a few blocks behind ("unknown" → undefined), 15 s later.
  c.lagging.add(key(at));
  advance(16_000);
  assert.equal(await stateOf(), "open", "one look closes nothing");
  c.lagging.clear();
  advance(16_000);
  assert.equal(await stateOf(), "open");
  // Behind for over a minute: closed in error...
  c.lagging.add(key(at));
  advance(16_000);
  await m.list();
  advance(61_000);
  assert.equal(await stateOf(), "closed");
  c.lagging.clear();
  assert.ok(c.live.has(key(at)), "the offer cell is still live on chain");
  // ... and back with the next scan; a buyer can take it.
  advance(11_000);
  await m.scan(true);
  assert.equal(await stateOf(), "open");
  assert.deepEqual(await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.5"), { state: "taken" });

  // A re-post brings one back too.
  const at2 = list(c, { seller: person("12") });
  const { id: id2 } = await post(m, at2);
  c.lagging.add(key(at2));
  advance(16_000);
  await m.list();
  advance(61_000);
  assert.equal((await m.list()).find((o) => o.id === id2)?.state, "closed");
  c.lagging.clear();
  assert.deepEqual(await post(m, at2), { id: id2 });
  assert.equal((await m.list()).find((o) => o.id === id2)?.state, "open");
});

// ================================================================ takes and locks

// Not fixed, by decision (per-address limits behind a proxy are left to the deployment).
test("VULN: takes cost nothing: made-up buyer locks hold every offer, renewed every 15 min; behind a reverse proxy one attacker spends everyone's take budget", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push((await post(m, list(c, { seller: person((0x30 + i).toString(16)) }))).id);
  // Two client addresses, a fresh made-up buyer lock per take (the per-buyer limit never bites).
  const fresh = (i: number) => plain(person((0xa0 + i).toString(16)));
  for (let i = 0; i < 6; i++) assert.deepEqual(await m.take(ids[i], { buyer_lock: fresh(i) }, i < 3 ? "198.51.100.1" : "198.51.100.2"), { state: "taken" });
  assert.equal(await mkStatus(() => m.take(ids[0], { buyer_lock: plain(BUYER) }, "203.0.113.9")), 409, "an honest buyer finds every offer taken");
  // 15 minutes later every take lapses together, and the attacker takes them all again at once.
  advance(15 * 60_000 + 1000);
  for (let i = 0; i < 6; i++) assert.deepEqual(await m.take(ids[i], { buyer_lock: fresh(10 + i) }, i < 3 ? "198.51.100.1" : "198.51.100.2"), { state: "taken" });
  // Behind a proxy every client is 127.0.0.1 (DEPLOY.md): three takes by anyone block all takes for 15 min.
  const c2 = chain();
  const m2 = market(c2);
  const more: string[] = [];
  for (let i = 0; i < 4; i++) more.push((await post(m2, list(c2, { seller: person((0x40 + i).toString(16)) }))).id);
  for (let i = 0; i < 3; i++) await m2.take(more[i], { buyer_lock: fresh(20 + i) }, "127.0.0.1");
  assert.equal(await mkStatus(() => m2.take(more[3], { buyer_lock: plain(BUYER) }, "127.0.0.1")), 429, "the honest buyer is rate-limited by the attacker's takes");
});

test("refuses: a take that lapses while the seller's lock confirms losing the trade: the late lock is recorded, a stranger cannot take the spent offer, and the buyer cannot re-take at once", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c, {});
  const { id } = await post(m, at);
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.1");
  // The seller clicks "lock" at minute 14; the lock commits at minute 15 and a bit.
  advance(14 * 60_000);
  const lk = lockTx(c, at, { paymentHash: hash(0x77) });
  invoiceBook.set("seller-invoice", { paymentHash: hash(0x77), amount: 250n * EMB, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE });
  advance(60_000 + 1000);
  // The take lapsed, but the offer's cell is spent: nobody can take it.
  assert.equal(await mkStatus(m.take(id, { buyer_lock: plain(ATTACKER) }, "198.51.100.7")), 409);
  // A lock for anyone but the lapsed buyer is refused; the real lock (for BUYER) is recorded.
  const other = lockTx(c, at, { paymentHash: hash(0x77), buyer: ATTACKER });
  assert.equal(await mkStatus(m.locked(id, { lock: other, invoice: "seller-invoice" })), 422);
  assert.deepEqual(await m.locked(id, { lock: lk, invoice: "seller-invoice" }), { state: "locked" });
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.buyer?.lockHash, BUYER.hash(), "the board names BUYER, whose page keeps the trade");
  // Even after the sweep closed the lapsed offer (2 looks a minute apart), its lock is accepted for 2 h after the take.
  const at2 = list(c, { seller: person("12") });
  const { id: id2 } = await post(m, at2);
  const buyer2 = person("23");
  await m.take(id2, { buyer_lock: plain(buyer2) }, "203.0.113.2");
  const lk2 = lockTx(c, at2, { seller: person("12"), buyer: buyer2, paymentHash: hash(0x78) });
  invoiceBook.set("seller-invoice-2", { paymentHash: hash(0x78), amount: 250n * EMB, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE });
  advance(15 * 60_000 + 1000);
  await m.list();
  advance(61_000);
  assert.equal((await m.list()).find((x) => x.id === id2)?.state, "closed");
  assert.deepEqual(await m.locked(id2, { lock: lk2, invoice: "seller-invoice-2" }), { state: "locked" });
  // A buyer whose take lapsed may not take the same offer again at once (it would hold it for good).
  const at3 = list(c, { seller: person("13") });
  const { id: id3 } = await post(m, at3);
  const buyer3 = person("24");
  await m.take(id3, { buyer_lock: plain(buyer3) }, "203.0.113.3");
  advance(15 * 60_000 + 1000);
  assert.equal(await mkStatus(m.take(id3, { buyer_lock: plain(buyer3) }, "203.0.113.3")), 429);
  advance(15 * 60_000);
  assert.deepEqual(await m.take(id3, { buyer_lock: plain(buyer3) }, "203.0.113.3"), { state: "taken" });
});

test("refuses: forged lock reports (pending, not spending the offer, other buyer, other refund, no card, wrong claim code, invoice not the LSP's / other hash / other price / other coin)", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c, {});
  const { id } = await post(m, at);
  await m.take(id, { buyer_lock: plain(BUYER) }, "203.0.113.2");
  const ph = hash(0x88);
  const good = { paymentHash: ph, amount: 250n * EMB, udt: ccc.hexFrom(COIN_SCRIPT.toBytes()), payee: LSP_NODE };
  invoiceBook.set("good", good);
  invoiceBook.set("other-node", { ...good, payee: "03" + "66".repeat(32) });
  invoiceBook.set("other-hash", { ...good, paymentHash: hash(0x89) });
  invoiceBook.set("cheap", { ...good, amount: 1n });
  invoiceBook.set("ckb", { ...good, udt: undefined });
  const report = (lock: { tx_hash: string; index: number }, invoice = "good") => mkStatus(m.locked(id, { lock, invoice }));
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, status: "pending" })), 409);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, spend: false })), 422);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, buyer: ATTACKER })), 422);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, refund: ATTACKER })), 422);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, type: CARD(1) })), 422);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, amount: 0n })), 422);
  assert.equal(await report(lockTx(c, at, { paymentHash: ph, code: OFFER_CODE })), 422);
  const real = lockTx(c, at, { paymentHash: ph });
  for (const bad of ["other-node", "other-hash", "cheap", "ckb", "garbage"]) assert.equal(await report(real, bad), 422, bad);
  assert.equal((await m.list())[0].state, "taken");
  // Anyone may post the real lock with the seller's own invoice: that pays the seller.
  assert.equal(await report(real), 200);
  assert.equal((await m.list())[0].state, "locked");
});

test("refuses: a seller faking an L1 sale: a withdrawal that also pays the seller its own coin is not recorded as 'done, paid on L1'", async () => {
  advance(60_000);
  const c = chain();
  const m = market(c);
  const at = list(c, { price: 900_000n * EMB });
  const { id } = await post(m, at);
  const myCoin = c.give(SELLER, COIN_SCRIPT, 900_000n * EMB);
  withdraw(c, at, SELLER, { inputs: [myCoin], outputs: [{ lock: SELLER, type: COIN_SCRIPT, capacity: 200n * CKB }], outputsData: [le(900_000n * EMB)] });
  const wtx = [...c.txs.keys()].at(-1)!;
  assert.equal(await mkStatus(m.done(id, { claim_tx: wtx })), 422);
  const o = (await m.list()).find((x) => x.id === id)!;
  assert.equal(o.paidVia, undefined, "no sale is shown");
  // A buyer's purchase (no input of the seller's) is a sale.
  const at2 = list(c, { price: 300n * EMB, seller: person("12") });
  const { id: id2 } = await post(m, at2);
  const coin = c.give(BUYER, COIN_SCRIPT, 300n * EMB);
  const offer = c.live.get(key(at2))!;
  const buy = c.apply({
    inputs: [{ previousOutput: offer.outPoint }, { previousOutput: coin.outPoint }],
    outputs: [{ lock: person("12"), type: COIN_SCRIPT, capacity: tokenCellCapacity(person("12")) }, { lock: BUYER, type: offer.cellOutput.type, capacity: ALLOWANCE }],
    outputsData: [le(300n * EMB), le(1n)],
  });
  assert.deepEqual(await m.done(id2, { claim_tx: buy }), { state: "done" });
  assert.equal((await m.list()).find((x) => x.id === id2)?.paidVia, "L1");
});

// ================================================================ the shop

/** Stubs ccc's wallet completion (both copies of ccc: offerTx.ts resolves its own). */
function stubCompletion() {
  const gameTx = withdrawalTx({ offer: ccc.Cell.from({ outPoint: { txHash: hash(1), index: 0 }, cellOutput: { capacity: 1n, lock: SELLER }, outputData: le(1n) }), seller: SELLER, cellDeps: [] });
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

/**
 * The shop on a chain that checks xUDT amounts as the chain would: no output total above the input total.
 * `fate` says what becomes of a sent transaction: committed (default), "rejected" (replaced or dropped) or "pending".
 */
function shopWorld(over: { fate?: (tx: ccc.Transaction) => string | undefined } = {}) {
  const c = chain();
  const sent: ccc.Transaction[] = [];
  const signer = {
    getRecommendedAddressObj: async () => ({ script: SHOP_LOCK }),
    sendTransaction: async (txLike: ccc.TransactionLike) => {
      const tx = ccc.Transaction.from(txLike);
      const totals = new Map<string, bigint>();
      for (const i of tx.inputs) {
        const cell = c.live.get(key(i.previousOutput));
        if (!cell) throw new Error("TransactionFailedToResolve");
        const t = cell.cellOutput.type?.hash();
        if (t) totals.set(t, (totals.get(t) ?? 0n) + ccc.numLeFromBytes(ccc.bytesFrom(cell.outputData).slice(0, 16)));
      }
      tx.outputs.forEach((o, n) => {
        const t = o.type?.hash();
        if (t) totals.set(t, (totals.get(t) ?? 0n) - ccc.numLeFromBytes(ccc.bytesFrom(tx.outputsData[n]).slice(0, 16)));
      });
      if ([...totals.values()].some((v) => v < 0n)) throw new Error("TransactionFailedToVerify: xUDT outputs exceed inputs");
      sent.push(tx);
      const fate = over.fate?.(tx);
      if (fate === "rejected") return (c.txs.set(tx.hash(), { transaction: tx, status: "rejected" }), tx.hash());
      return c.apply(tx, fate ?? "committed");
    },
  } as unknown as ccc.Signer;
  const m = market(c);
  const logs: string[] = [];
  const shop = new Shop({
    client: c.client,
    signer,
    coin: COIN,
    market: m,
    offer: { codeHash: OFFER_CODE, cellDep: { outPoint: { txHash: hash(0xd1), index: 0 }, depType: "code" } },
    xudtCellDep: { outPoint: { txHash: hash(0xd2), index: 0 }, depType: "code" },
    tokenType: CARD,
    wait: { pollMs: 10, graceMs: 50, maxMs: 300 },
    log: (l) => logs.push(l),
  });
  return { c, m, shop, sent, logs };
}

test("refuses: a 0-amount card cell sent to the shop's address (needs no card: xUDT lets anyone make one) stopping the shop reselling that card", async () => {
  advance(60_000);
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent, logs } = shopWorld();
    // The attacker: a cell of the L1 card's type, amount 0, under the shop's lock. Older than any stock the shop buys later.
    const dust = c.give(SHOP_LOCK, CARD(0), 0n, 142n * CKB);
    // The shop's real stock arrives afterwards (bought back).
    c.give(SHOP_LOCK, CARD(0), 1n, 142n * CKB);
    c.give(SHOP_LOCK, CARD(0), 1n, 142n * CKB);
    for (let i = 0; i < 3; i++) {
      advance(11_000);
      await shop.tick();
    }
    assert.equal(sent.length, 1, "one listing, as keepListed says");
    assert.ok(!sent[0].inputs.some((i) => key(i.previousOutput) === key(dust.outPoint)), "not from the dust cell");
    assert.equal(logs.filter((l) => /listing L1 failed/.test(l)).length, 0);
    assert.equal((await m.list()).filter((o) => o.seller.lockHash === SHOP_LOCK.hash()).length, 1, "L1 is on sale");
  } finally {
    restore();
  }
});

test("refuses: a lagging RPC that closes the shop's live offer making it list another: the shop counts its own offer cells on chain", async () => {
  advance(60_000);
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent } = shopWorld();
    for (let i = 0; i < 4; i++) c.give(SHOP_LOCK, CARD(2), 1n, 142n * CKB);
    // An offer cell that names the shop as seller, made by someone else: not the shop's, so not counted.
    list(c, { seller: SHOP_LOCK, funder: ATTACKER, token: 2 });
    await shop.tick();
    assert.equal(sent.length, 1);
    // For well over a minute every get_live_cell of the shop's open offer hits a backend that is behind.
    const mine = (await m.list()).filter((o) => o.seller.lockHash === SHOP_LOCK.hash() && o.l1);
    assert.equal(mine.length, 1);
    c.lagging.add(key(mine[0].l1!));
    for (let round = 0; round < 6; round++) {
      advance(16_000);
      await shop.tick();
    }
    assert.equal((await m.list()).find((o) => o.id === mine[0].id)?.state, "closed", "the board closed it in error");
    c.lagging.clear();
    const liveOffers = [...c.live.values()].filter((x) => x.cellOutput.lock.codeHash === OFFER_CODE && x.cellOutput.lock.args.startsWith(SHOP_LOCK.hash())).length;
    assert.equal(liveOffers, 2, "the shop's one offer, and the stranger's that names it");
    assert.equal(sent.length, 1, "no second listing: keepListed is 1");
    advance(11_000);
    assert.equal((await m.list()).find((o) => o.id === mine[0].id)?.state, "open", "and the board has it back");
  } finally {
    restore();
  }
});

test("refuses: a buy-back whose transaction is replaced (RBF) or dropped stalling the whole shop: it gives up on 'rejected' after a short grace", async () => {
  advance(60_000);
  // ccc's waitTransaction treats a rejected transaction like a pending one: it only ends at the timeout. The shop polls itself.
  const rejected = { getTransaction: async () => ({ status: "rejected", transaction: undefined, blockNumber: undefined }) };
  const t0 = realNow();
  await assert.rejects(ccc.Client.prototype.waitTransaction.call(rejected as unknown as ccc.Client, hash(1), 0, 300, 50), /timeout|Timeout/);
  assert.ok(realNow() - t0 >= 250, "it waited out the whole timeout");

  const restore = stubCompletion();
  try {
    // The attacker lists a card at the buy-back price, then replaces the shop's purchase with a withdrawal.
    const { c, m, shop, sent, logs } = shopWorld({ fate: (tx) => (tx.outputs.some((o) => o.lock.hash() === ATTACKER.hash()) ? "rejected" : undefined) });
    c.give(SHOP_LOCK, COIN_SCRIPT, 10_000n * EMB, 300n * CKB);
    c.give(SHOP_LOCK, CARD(4), 1n, 142n * CKB);
    await post(m, list(c, { seller: ATTACKER, token: 0, price: 200n * EMB }));
    const t1 = realNow();
    await shop.tick();
    assert.ok(realNow() - t1 < 1000, "the tick is not held up");
    assert.ok(logs.some((l) => /buy-back .* failed: .* was rejected/.test(l)), logs.join("\n"));
    assert.equal(sent.length, 2, "the purchase, then the resale of the L5 card in stock");
    assert.ok(sent[1].outputs[0].type?.eq(CARD(4)));
  } finally {
    restore();
  }
});

test("refuses: a transaction stuck pending holding the shop: the tick ends after the wait, and the next leaves its cells alone", async () => {
  advance(60_000);
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent } = shopWorld({ fate: (tx) => (tx.outputs.some((o) => o.lock.hash() === ATTACKER.hash()) ? "pending" : undefined) });
    c.give(SHOP_LOCK, COIN_SCRIPT, 10_000n * EMB, 300n * CKB);
    await post(m, list(c, { seller: ATTACKER, token: 0, price: 200n * EMB }));
    const t1 = realNow();
    await assert.rejects(shop.tick(), /not committed after/);
    assert.ok(realNow() - t1 < 1000);
    assert.equal(sent.length, 1);
    advance(11_000);
    await shop.tick();
    assert.equal(sent.length, 1, "the offer its purchase spends is not bought again meanwhile");
  } finally {
    restore();
  }
});

test("refuses: the shop buying shards or offers over its buy-back price", async () => {
  advance(60_000);
  const restore = stubCompletion();
  try {
    const { c, m, shop, sent } = shopWorld();
    c.give(SHOP_LOCK, COIN_SCRIPT, 10_000n * EMB, 300n * CKB);
    await post(m, list(c, { seller: ATTACKER, token: 6, price: 200n * EMB }));
    await post(m, list(c, { seller: ATTACKER, token: 0, price: 201n * EMB }));
    await post(m, list(c, { seller: ATTACKER, token: 5, price: 1001n * EMB }));
    await shop.tick();
    assert.equal(sent.length, 0);
  } finally {
    restore();
  }
});

// Keep the file's own fixtures honest.
test("fixture: the state file exists after a listing", async () => {
  const c = chain();
  const m = market(c);
  await post(m, list(c, {}));
  assert.ok(statSync((m as unknown as { path: string }).path).size > 0);
});
