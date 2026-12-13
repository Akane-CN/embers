// Third adversarial round over the browser page: the per-run bounty token, sale preimages and the
// chosen-hash invoice, the auto-refund of expired locks, the buy and sell records, marketTick, the
// anyone-can-pay refusal, the newcomer grant's pool choice, and wallet prompts nobody asked for.
// Same harness as vuln2.test.ts: a fake chain behind ccc's ClientPublicTestnet (the real chain.ts,
// swap.ts and fiber.ts run against it), and the operator, its board, its LSP and the player's own
// Fiber node as a stubbed fetch. Nothing reaches the network.
//
// "VULN: …" asserts an attack that works against the page as it is; "refuses: …" one it stops.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ccc } from "@ckb-ccc/core";
import { claimLock, deriveAuth, derivePool, hashPreimage, KNOWN_DEPLOYMENTS, lockHash20, receiveSeedMessage, seedFromSignature } from "fiber-claim-cell/receiver";
import deployment from "../../contracts/deployments/testnet.json";

type Rpc = { method: string; params: unknown };
const h = vi.hoisted(() => {
  (globalThis as unknown as { location: unknown }).location = { search: "?operator=http://op.test" };
  return {
    cells: [] as unknown[],
    gone: [] as unknown[],
    txs: new Map<string, unknown>(),
    sent: [] as unknown[],
    submitted: [] as unknown[],
    signer: null as unknown,
    client: null as unknown,
    mem: new Map<string, string>(),
    offers: [] as unknown[],
    posts: [] as { path: string; body: unknown }[],
    /** The id the board gives a new listing. */
    listingId: "s1",
    bountyReply: null as unknown,
    lspInfo: null as unknown,
    payments: [] as unknown[],
    lspCalls: [] as { method: string; params: Record<string, unknown>; auth?: string }[],
    parse: null as unknown,
    /** What the player's node says of a payment once it has been sent (before: "not found"). */
    nodePay: null as unknown,
    nodePaid: false,
    nodeCalls: [] as Rpc[],
    /** The wallet's signMessage. */
    sign: null as unknown as (m: string) => Promise<{ signature: string }>,
  };
});

vi.mock("../src/audio", () => ({ sfx: vi.fn(), setVolume: vi.fn() }));
vi.mock("../src/persist", () => ({ get: async () => undefined, set: async () => undefined, del: async () => undefined }));
vi.mock("../src/engine", () => ({ A: {}, Engine: {}, ERRORS: {}, fromHex: () => new Uint8Array(), toHex: () => "" }));
vi.mock("@ckb-ccc/connector-react", async () => {
  const { ccc } = await import("@ckb-ccc/core");
  const known = new ccc.ClientPublicTestnet();
  type C = ccc.Cell;
  const all = () => h.cells as C[];
  h.client = {
    async *findCellsByLock(lock: ccc.ScriptLike, type?: ccc.ScriptLike | null) {
      for (const c of [...all()]) {
        if (!c.cellOutput.lock.eq(ccc.Script.from(lock))) continue;
        if (type && !c.cellOutput.type?.eq(ccc.Script.from(type))) continue;
        yield c;
      }
    },
    async *findCellsOnChain(key: { script: ccc.ScriptLike; scriptType: "lock" | "type"; scriptSearchMode?: string; filter?: { script?: ccc.ScriptLike } }) {
      const s = ccc.Script.from(key.script);
      for (const c of [...all()]) {
        const t = key.scriptType === "lock" ? c.cellOutput.lock : c.cellOutput.type;
        if (!t) continue;
        const ok = key.scriptSearchMode === "prefix" ? t.codeHash === s.codeHash && t.hashType === s.hashType && t.args.startsWith(s.args) : t.eq(s);
        if (!ok) continue;
        if (key.filter?.script && !c.cellOutput.type?.eq(ccc.Script.from(key.filter.script))) continue;
        yield c;
      }
    },
    getCellLive: async (op: ccc.OutPointLike) => all().find((c) => c.outPoint.eq(ccc.OutPoint.from(op))),
    getCell: async (op: ccc.OutPointLike) => [...all(), ...(h.gone as C[])].find((c) => c.outPoint.eq(ccc.OutPoint.from(op))),
    getTransaction: async (hash: string) =>
      h.txs.get(hash) ?? { status: "committed", blockNumber: 100n, blockHash: "0x" + "bb".repeat(32), transaction: ccc.Transaction.from({}) },
    getTip: async () => 200n,
    getTipHeader: async () => ({ number: 200n, timestamp: BigInt(Date.now()) }),
    getHeaderByHash: async () => ({ timestamp: BigInt(Date.now()) }),
    getKnownScript: (k: ccc.KnownScript) => known.getKnownScript(k),
    sendTransaction: async (tx: ccc.Transaction) => {
      h.sent.push(tx);
      return tx.hash();
    },
    waitTransaction: async () => ({}),
  };
  return { ccc: { ...ccc, ClientPublicTestnet: function () { return h.client; } } };
});
vi.mock("../src/chain/chain", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/chain")>();
  const done = async (tx: unknown) => {
    h.submitted.push(tx);
    return { hash: "0x" + "ab".repeat(32), blockHash: "0x" + "bb".repeat(32) };
  };
  return { ...actual, getSigner: () => h.signer, submitTx: vi.fn(done), submitTxChangeTo: vi.fn(done) };
});
vi.mock("../src/chain/duel", async () => {
  const D = await vi.importActual<typeof import("../src/chain/duelCodec")>("../src/chain/duelCodec");
  return { D, DUELS: true, list: vi.fn(async () => []), accept: vi.fn(async () => "0x" + "ac".repeat(32)), duelId: () => "x", sideOf: () => null };
});

import * as chain from "../src/chain/chain";
import * as fiber from "../src/chain/fiber";
import * as G from "../src/chain/grant";
import { pinnedCoin } from "../src/chain/pinned";
import * as swap from "../src/chain/swap";
import * as game from "../src/game";
import { useStore, type MarketOffer, type TapeRecord } from "../src/store";
import { BountyLine } from "../src/ui/FiberScreen";
import { MarketScreen } from "../src/ui/MarketScreen";

const OP = "http://op.test";
const LSP = "http://lsp.test";
const NODE = "http://node.test";
const CKB = 100_000_000n;
const EMB = 100_000_000n;
const LSP_PUB = "02" + "ab".repeat(32);
const NODE_PUB = "03" + "cd".repeat(32);
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const secp = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const COIN = pinnedCoin();
const unitHex = ccc.hexFrom(COIN.toBytes());
const me = secp("11");
const tokenType = chain.tokenType;
const amount16 = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const op = (b: string, index = 0) => ({ txHash: "0x" + b.repeat(32), index });
const SEED_KEY = `embers.fiber.seed.${me.hash()}`;
const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
function put(o: { lock: ccc.ScriptLike; type?: ccc.ScriptLike; capacity: bigint; data?: string; at?: { txHash: string; index: number } }) {
  const at = o.at ?? { txHash: "0x" + (++seq).toString(16).padStart(64, "0"), index: 0 };
  const cell = ccc.Cell.from({ outPoint: at, cellOutput: { lock: o.lock, type: o.type, capacity: o.capacity }, outputData: o.data ?? "0x" });
  (h.cells as ccc.Cell[]).push(cell);
  return cell;
}
const submitted = () => h.submitted as ccc.Transaction[];
const sent = () => h.sent as ccc.Transaction[];
const sha256 = async (hex: string) => ccc.hexFrom(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(ccc.bytesFrom(hex)))));
/** What most wallets do: the same message gives the same signature (RFC 6979 secp256k1, EIP-191). */
const deterministicSign = async (m: string) => ({ signature: ccc.hexFrom(ccc.hashCkb(ccc.bytesFrom(m, "utf8"))) });

function lspInfo(over: Record<string, unknown> = {}) {
  return {
    claimLock: { ...KNOWN_DEPLOYMENTS.testnet!, hashType: "data2" },
    nodePubkey: LSP_PUB,
    refundLock: secp("22"),
    network: "testnet",
    feePathA: { base: "0", ppm: "1000" },
    feePathB: { base: "100000000", ppm: "1000" },
    deltaMarginMs: "3600000",
    minConfirmations: 4,
    udts: [{ name: "EMB", script: plain(COIN), cellDeps: [], unitsPerCkb: "100000000" }],
    ...over,
  };
}

beforeAll(() => {
  h.signer = {
    getRecommendedAddressObj: async () => ({ script: me }),
    getRecommendedAddress: async () => "ckt1qtest",
    signMessage: (m: string) => h.sign(m),
    getBalance: async () => 0n,
  };
  chain.setSigner(h.signer as ccc.Signer);
  vi.stubGlobal("localStorage", { getItem: (k: string) => h.mem.get(k) ?? null, setItem: (k: string, v: string) => void h.mem.set(k, v), removeItem: (k: string) => void h.mem.delete(k) });
  vi.stubGlobal("window", { setInterval: () => 1 });
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
    if (url.startsWith(OP)) {
      const path = url.slice(OP.length);
      if (init?.body) h.posts.push({ path, body: JSON.parse(init.body) });
      if (path === "/api/info")
        return reply({ lsp: LSP, operatorNode: "op", bounty: { cleared: "1", base: "1", perNight: "1", minFights: 1, perPlayerPerDay: 5 }, coin: { name: "EMB", decimals: 8, script: plain(COIN), cellDeps: [] } });
      if (path === "/api/market") return reply({ offers: h.offers });
      if (path === "/api/market/offers") return reply({ id: h.listingId });
      if (path === "/api/bounty") return reply(h.bountyReply);
      return reply({ state: "ok" });
    }
    const rpc = JSON.parse(init!.body!) as Rpc;
    if (url === LSP) {
      h.lspCalls.push({ method: rpc.method, params: rpc.params as Record<string, unknown>, auth: init?.headers?.authorization });
      if (rpc.method === "lsp_async_get_info") return reply({ result: h.lspInfo });
      if (rpc.method === "lsp_async_register") return reply({ result: { receiverId: "rid", registered: 16 } });
      if (rpc.method === "lsp_async_list_payments") return reply({ result: { payments: h.payments, registered: 16, free: 16 } });
      if (rpc.method === "lsp_async_request_invoice") return reply({ result: { invoice: "fibt1lsp", paymentHash: (rpc.params as { payment_hash?: string }).payment_hash } });
      return reply({ result: {} });
    }
    if (url === NODE) {
      h.nodeCalls.push(rpc);
      if (rpc.method === "node_info") return reply({ result: { pubkey: NODE_PUB } });
      if (rpc.method === "parse_invoice") return reply({ result: h.parse });
      if (rpc.method === "send_payment") {
        h.nodePaid = true;
        return reply({ result: { payment_hash: "0x", status: "Created" } });
      }
      if (rpc.method === "get_payment") return h.nodePaid && h.nodePay ? reply({ result: h.nodePay }) : reply({ error: { message: "payment not found" } });
      return reply({ result: {} });
    }
    return reply({ error: `unexpected ${url}` }, 500);
  });
});

beforeEach(() => {
  h.cells.length = 0;
  h.gone.length = 0;
  h.txs.clear();
  h.sent.length = 0;
  h.submitted.length = 0;
  h.offers = [];
  h.posts.length = 0;
  h.listingId = "s1";
  h.payments = [];
  h.lspCalls.length = 0;
  h.bountyReply = null;
  h.nodeCalls.length = 0;
  h.nodePay = null;
  h.nodePaid = false;
  h.parse = null;
  h.lspInfo = lspInfo();
  h.sign = vi.fn(async () => ({ signature: "0x" }));
  for (const k of [...h.mem.keys()]) h.mem.delete(k);
  h.mem.set(SEED_KEY, "0x" + "5a".repeat(32));
  game.resetFiber();
  useStore.getState().setProfile({ fiberNode: undefined });
  useStore.getState().set({ op: null, history: [] });
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------- buying over Fiber

describe("buyer over Fiber: the invoice's hash algorithm", () => {
  it("VULN: a seller whose LSP invoice uses sha256 while the card's lock uses ckb_hash is paid, and the buyer's preimage cannot open the card", async () => {
    // Any player can register a receiver of its own at the operator's LSP with hash_algorithm "sha256" and
    // ask (with its own token) for an invoice on a hash of its choosing: the LSP's hold invoice then uses
    // sha256. The seller locks the card under ckb_hash on that same hash value, which verifyLockedCard
    // accepts. payAndClaim checks the invoice's hash, amount, coin and payee, never its hash algorithm.
    useStore.getState().setProfile({ fiberNode: NODE });
    const seller = secp("5e");
    const price = 300n * EMB;
    const X = op("0f");
    const p2 = ("0x" + "42".repeat(32)) as ccc.Hex;
    const H = await sha256(p2);
    expect(hashPreimage("ckb_hash", p2)).not.toBe(H);
    // The lock: ckb_hash, the buyer as receiver, the seller as refund, made by a transaction that spent the offer cell.
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: H as ccc.Hex, receiverLockHash: lockHash20(me), refundLockHash: lockHash20(seller), expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 40n * 3600n, receiverCapacity: 142n * CKB });
    const cell = put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n), at: op("1c") });
    h.txs.set(op("1c").txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: X }] }) });
    // This page took the offer (its record), and the board now shows it locked.
    h.mem.set(`embers.market.buy.${me.hash()}`, JSON.stringify({ [`${X.txHash}:0`]: { id: "t1", l1: X, token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, takenAtMs: Date.now() } }));
    h.offers = [{ id: "t1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, state: "locked", createdAtMs: 0, l1: X, buyer: { lock: plain(me), lockHash: me.hash(), takenAtMs: 0 }, lock: op("1c"), invoice: "fibt1lsp", paymentHash: H }];
    // The LSP's invoice: right hash, price, coin and payee; sha256.
    h.parse = { invoice: { amount: "0x" + price.toString(16), currency: "Fibt", data: { payment_hash: H, attrs: [{ udt_script: unitHex }, { payee_public_key: LSP_PUB }, { hash_algorithm: "sha256" }] } } };
    // The seller settles with p2 (sha256(p2) = H): the buyer's node gets p2 as the proof of payment.
    h.nodePay = { status: "Success", payment_preimage: p2 };
    await game.marketTick();
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(h.nodeCalls.some((c) => c.method === "send_payment")).toBe(true);
    const claim = sent()[0];
    expect(claim.inputs[0].previousOutput.eq(cell.outPoint)).toBe(true);
    expect(ccc.WitnessArgs.fromBytes(claim.witnesses[0]).lock).toBe(p2);
    // The claim lock checks ckb_hash(preimage) = H: this claim is invalid, and the card goes back to the seller at expiry.
    expect(hashPreimage("ckb_hash", p2)).not.toBe(H);
    expect(hashPreimage("sha256", p2)).toBe(H);
  });
});

// ---------------------------------------------------------------------------- the wallet seed

describe("secrets derived from the wallet seed", () => {
  const X = op("0f");
  const openTx = "0x" + "0a".repeat(32);

  it("VULN: any other fiber-claim-cell page that got the same receive-key signature derives this seller's sale preimages and run bounty tokens", async () => {
    // The seed is sha256 of the wallet's signature over fiber-claim-cell's generic receive-key message, which
    // names no app or origin and tells the player it can only ever release payments to the player. Every app
    // built on the library asks for exactly this message. Embers derives from it what does far more: the sale
    // preimage of each offer cell (it opens a card's lock for its buyer) and each run's bounty token.
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(deterministicSign);
    const r = (await game.connectFiber())!;
    const { paymentHash } = await r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X);
    const bountyHash = await fiber.bountyProof(h.signer as ccc.Signer, openTx);
    // Another site, on another origin, asks the same wallet for the library's message.
    const msg = receiveSeedMessage(me);
    expect(msg).not.toMatch(/embers/i);
    const seed = seedFromSignature((await deterministicSign(msg)).signature);
    const [sale] = derivePool(seed, `embers-sale/${X.txHash}:${X.index}`, 0, 1, "ckb_hash");
    expect(hashPreimage("ckb_hash", sale.preimage)).toBe(paymentHash);
    // With it, a buyer that site works with claims the card from its lock without paying (claimCard needs only the preimage).
    expect(deriveAuth(seed, `embers-bounty/${openTx}`).authHash).toBe(bountyHash);
  });

  it("VULN: the LSP names the bounty scope as its node pubkey and is handed a run's bounty token as its bearer token", async () => {
    // nodePubkey is not checked to be a public key; it is the scope of deriveAuth, as `embers-bounty/<openTx>`
    // is for the bounty token. With the token, anyone can register a receiver under the player's lock with a
    // node of its own and ask the operator for that run's bounty.
    h.lspInfo = lspInfo({ nodePubkey: `embers-bounty/${openTx}` });
    const r = (await game.connectFiber())!;
    await r.poll();
    const bountyHash = await fiber.bountyProof(h.signer as ccc.Signer, openTx);
    const register = h.lspCalls.find((c) => c.method === "lsp_async_register")!;
    expect(register.params.auth_hash).toBe(bountyHash);
    const bearer = h.lspCalls.find((c) => c.method === "lsp_async_list_payments")!.auth!.replace("Bearer ", "");
    expect(await sha256(ccc.hexFrom(ccc.bytesFrom(bearer, "utf8")))).toBe(bountyHash);
  });

  it("refuses: the LSP names a sale's scope as its node pubkey, so its pool hash 0 is a sale's hash, but no preimage serves both a bounty and a sale", async () => {
    h.lspInfo = lspInfo({ nodePubkey: `embers-sale/${X.txHash}:0` });
    const sale = fiber.saleEntry("0x" + "5a".repeat(32), X);
    const r = (await game.connectFiber())!;
    const pool = [...(r as unknown as { preimages: Map<string, string> }).preimages.keys()];
    expect(pool[0]).toBe(sale.hash);
    // The operator names that hash for a bounty first: the sale on it is then refused, so the preimage a
    // bounty claim reveals never opens a card.
    r.expect(sale.hash, 1n);
    await expect(r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X)).rejects.toThrow(/already used/);
  });

  it("VULN (low, availability): a wallet whose signatures are not deterministic (passkeys) loses a run's bounty once the stored seed is gone", async () => {
    let n = 0;
    h.sign = vi.fn(async () => ({ signature: ccc.hexFrom(ccc.numLeToBytes(++n, 32)) }));
    h.mem.delete(SEED_KEY);
    const committed = await fiber.bountyProof(h.signer as ccc.Signer, openTx);
    h.mem.delete(SEED_KEY);
    const later = await fiber.bountyProof(h.signer as ccc.Signer, openTx);
    // The close transaction committed to the first; every later request shows a token for the second.
    expect(later).not.toBe(committed);
  });
});

// ---------------------------------------------------------------------------- prompts nobody asked for

describe("wallet prompts the page opens on its own", () => {
  const openTx = "0x" + "0a".repeat(32);
  const myLockedOffer = { id: "m1", token: 0, amount: "1", price: (300n * EMB).toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "locked", createdAtMs: 0, l1: op("0f") };

  it("VULN: a board that shows any 'locked' offer naming this wallet as seller makes every market tick (every 4 s, on any screen) open a signMessage prompt", async () => {
    // boot() runs marketTick every 4 s while the operator is configured; the tick calls connectFiber whenever
    // the board shows one of this wallet's offers locked. With no seed stored yet, each call signs again.
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(async () => {
      throw new Error("User rejected");
    });
    h.offers = [myLockedOffer];
    await game.marketTick();
    await flush();
    await game.marketTick();
    await flush();
    await game.marketTick();
    await flush();
    expect(h.sign).toHaveBeenCalledTimes(3);
  });

  it("VULN: connectFiber has no in-flight guard: calls while a prompt is open stack more prompts (BountyLine calls it on every render while not ready)", async () => {
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(() => new Promise<{ signature: string }>(() => undefined));
    void game.connectFiber();
    void game.connectFiber();
    void game.connectFiber();
    await flush();
    expect(h.sign).toHaveBeenCalledTimes(3);
    // The Result screen's BountyLine calls connectFiber from its render body.
    const record = { id: "r1", date: 1, hex: "", status: "cleared", fights_passed: 9, total_settlement: 0, embers: 0, debt: 0, state_hash: "", loadout: [], commission: null, payout: { kind: "none" }, chain: { openTx, blockHash: "0x", runData: "0x", closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x" }, bounty: { paymentHash: "0x" + "99".repeat(32), amount: "1" } } } as unknown as TapeRecord;
    const init = useStore.getInitialState();
    const saved = { wallet: init.wallet, fiber: init.fiber };
    Object.assign(init, { wallet: { address: "ckt1qtest", lockHash: me.hash(), ckb: 0n, tokens: [0n, 0n, 0n, 0n, 0n, 0n, 0n], openRuns: [], results: [] }, fiber: { state: "error", bounties: [] } });
    try {
      renderToString(createElement(BountyLine, { record, zh: false }));
      renderToString(createElement(BountyLine, { record, zh: false }));
    } finally {
      Object.assign(init, saved);
    }
    await flush();
    expect(h.sign).toHaveBeenCalledTimes(5);
  });
  it("refuses: with a seed stored, the board's locked offers make the tick connect without any prompt", async () => {
    h.offers = [myLockedOffer];
    await game.marketTick();
    await flush();
    expect(h.sign).not.toHaveBeenCalled();
    expect(submitted()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- market records

describe("market records on this device", () => {
  const seller = secp("5e");
  const buyKey = `embers.market.buy.${me.hash()}`;
  const sellKey = `embers.market.sell.${me.hash()}`;
  const price = 300n * EMB;
  const book = () => JSON.parse(h.mem.get(buyKey) ?? "{}") as Record<string, Record<string, unknown>>;

  it("VULN: two buy records an older page kept under two board ids for one offer cell collapse to the later one, and the market loop then deletes the paid trade", async () => {
    // The page at HEAD keyed buy records by the board's id, and let the player take the same offer cell again
    // under a new id. The migration keeps whichever comes last; here the unpaid one, which the loop drops.
    const paid = { id: "x1", l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, lock: op("1c"), invoice: "fibt1lsp", paymentHash: "0x" + "44".repeat(32), paid: true };
    const again = { id: "x2", l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() } };
    h.mem.set(buyKey, JSON.stringify({ x1: paid, x2: again }));
    h.offers = [];
    await game.marketTick();
    await flush();
    expect(Object.values(book()).some((r) => r.paid)).toBe(false);
    expect(h.mem.get(buyKey)).toBe("{}");
  });

  /** An expired lock of this seller's card, and the sell record that remembers it. */
  const expiredLock = () => {
    const expiry = BigInt(Math.floor(Date.now() / 1000)) - 3600n;
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: ("0x" + "44".repeat(32)) as ccc.Hex, receiverLockHash: lockHash20(secp("b7")), refundLockHash: lockHash20(me), expirySeconds: expiry, receiverCapacity: 142n * CKB });
    return put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n) });
  };

  it("VULN: the board answers a new listing with the id of an older one: its sell record (and the lock it must refund) is overwritten", async () => {
    const locked = expiredLock();
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: op("0f"), token: 0, amount: "1", price: price.toString(), lock: { txHash: locked.outPoint.txHash, index: 0 } } }));
    expect(game.listing(me.hash(), "s1")?.lock).toBeTruthy();
    // The player lists another card; the board says its id is "s1".
    put({ lock: me, type: tokenType(1), capacity: 142n * CKB, data: amount16(1n) });
    h.listingId = "s1";
    await game.sellCard(1, price);
    expect(game.listing(me.hash(), "s1")?.lock).toBeUndefined();
    await game.marketTick();
    await flush();
    // The expired lock is never refunded by the page (no other record of it is kept).
    expect(sent()).toHaveLength(0);
  });

  it("VULN (low): Withdraw on a row the board shows goes to the offer cell this device recorded under that id, not the cell the row shows", async () => {
    const offerLock = swap.offerLock({ sellerLockHash: me.hash(), coinTypeHash: COIN.hash(), price, allowance: swap.ALLOWANCE });
    const A = put({ lock: offerLock, type: tokenType(5), capacity: 292n * CKB, data: amount16(1n) });
    const B = put({ lock: offerLock, type: tokenType(0), capacity: 292n * CKB, data: amount16(1n) });
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: { txHash: A.outPoint.txHash, index: 0 }, token: 5, amount: "1", price: price.toString() } }));
    const row: MarketOffer = { id: "s1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "open", createdAtMs: 0, l1: { txHash: B.outPoint.txHash, index: 0 } };
    await game.cancelOffer(row);
    expect(submitted()[0].inputs[0].previousOutput.eq(A.outPoint)).toBe(true);
  });

  it("refuses: an expired claim cell anyone made, refunding to this seller, is refunded keylessly to the seller only; a lock still inside the 15 min margin is left; a missing one costs nothing", async () => {
    // The board names locks for this device's listing: a planted cell, then one that expired 5 min ago, then none.
    const planted = expiredLock();
    const recent = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: ("0x" + "45".repeat(32)) as ccc.Hex, receiverLockHash: lockHash20(secp("b7")), refundLockHash: lockHash20(me), expirySeconds: BigInt(Math.floor(Date.now() / 1000)) - 300n, receiverCapacity: 142n * CKB });
    const fresh = put({ lock: recent, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n) });
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: op("0f"), token: 0, amount: "1", price: price.toString() } }));
    const board = (lock: { txHash: string; index: number }) => [{ id: "s1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "locked", createdAtMs: 0, l1: op("0f"), lock }];
    h.offers = board({ txHash: planted.outPoint.txHash, index: 0 });
    await game.marketTick();
    h.offers = board({ txHash: fresh.outPoint.txHash, index: 0 });
    await game.marketTick();
    h.offers = board(op("9e"));
    await game.marketTick();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(planted.outPoint)).toBe(true);
    expect(sent()[0].outputs.every((o) => o.lock.eq(me))).toBe(true);
    expect(submitted()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- the wallet refusal

describe("the anyone-can-pay refusal", () => {
  it("VULN (low): the connector's signer object switching to an anyone-can-pay account is never checked again (setSigner returns early on the same object)", async () => {
    const actual = await vi.importActual<typeof import("../src/chain/chain")>("../src/chain/chain");
    const acp = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.AnyoneCanPay);
    let script = secp("3e");
    const wallet = { ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }) } as unknown as ccc.Signer;
    try {
      chain.setSigner(wallet);
      await flush();
      expect(actual.getSigner()).toBe(wallet);
      // The account changes inside the same signer object (the connector keeps it when the wallet reports a switch).
      script = ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: "0x" + "3e".repeat(20) });
      chain.setSigner(wallet);
      await flush();
      expect(chain.signerRefusal()).toBe(null);
      expect(actual.getSigner()).toBe(wallet);
      expect(await swap.anyoneCanUnlock((await wallet.getRecommendedAddressObj()).script)).toBe(true);
    } finally {
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
  });
});

// ---------------------------------------------------------------------------- the newcomer grant

describe("newcomer grant: the largest pool cell wins", () => {
  const s = deployment.sponsor as G.SponsorPool;
  const poolLock = G.poolLockOf(s);
  const head = ccc.hexFrom([0, s.partitions ?? 1]);
  const occupiedBytes = (c: { lock: ccc.Script }, data: string) => BigInt(8 + 32 + 1 + ccc.bytesFrom(c.lock.args).length + ccc.bytesFrom(data).length) * CKB;

  it("VULN (low): a decoy 1 CKB larger than the pool that lists the newcomer makes the page say 'already had its grant'", async () => {
    put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    put({ lock: poolLock, capacity: 100_001n * CKB, data: ccc.hexFrom(ccc.bytesConcat(head, ccc.bytesFrom(me.hash()).slice(0, 20))) });
    await expect(chain.requestGrant(() => undefined)).rejects.toBeInstanceOf(chain.AlreadyGranted);
    expect(sent()).toHaveLength(0);
  });

  it("VULN (low): a decoy 1 CKB larger than the pool whose list fills its capacity: every grant the page builds from it is invalid (no newcomer is served)", async () => {
    put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    const junk = ccc.hexFrom(ccc.bytesConcat(head, new Uint8Array(99_000).fill(7)));
    const decoy = put({ lock: poolLock, capacity: 100_001n * CKB, data: junk });
    await chain.requestGrant(() => undefined);
    const tx = sent()[0];
    expect(tx.inputs[0].previousOutput.eq(decoy.outPoint)).toBe(true);
    // The pool cell it gives back cannot hold its own data (ccc raises its capacity to fit), so the outputs ask for
    // more than the decoy holds: the chain refuses the grant, with an error the page does not retry.
    expect(occupiedBytes(tx.outputs[0], tx.outputsData[0])).toBeGreaterThan(decoy.cellOutput.capacity - G.GRANT_FEE - BigInt(s.grant));
    expect(tx.outputs.reduce((n, o) => n + o.capacity, 0n)).toBeGreaterThan(decoy.cellOutput.capacity);
  });
});

// ---------------------------------------------------------------------------- what the board shows

describe("what an offer row shows", () => {
  it("VULN (low): an offer cell of Ash shards (token 6) is shown as card 'L7 Soot-Stained Folio' (PAGES[6], an in-run page)", () => {
    Object.assign(useStore.getInitialState(), {
      chainStatus: "ready",
      wallet: { address: "ckt1qtest", lockHash: me.hash(), ckb: 0n, tokens: [0n, 0n, 0n, 0n, 0n, 0n, 0n], openRuns: [], results: [] },
      market: { offers: [{ id: "a6", token: 6, amount: "1", price: "30000000000", seller: { lock: plain(secp("5e")), lockHash: secp("5e").hash() }, state: "open", createdAtMs: 0, l1: op("0f") }], status: {} },
    });
    const html = renderToString(createElement(MarketScreen)).replace(/<!-- -->/g, "");
    expect(html).toContain("L7 Soot-Stained Folio");
    expect(html).not.toMatch(/Ash shard/i);
    expect(deployment.tokens[6].name).toBe("Ash shard");
  });
});
