// Third adversarial round over the browser page: the per-run bounty token, sale preimages and the
// chosen-hash invoice, the auto-refund of expired locks, the buy and sell records, marketTick, the
// anyone-can-pay refusal, the newcomer grant's pool choice, and wallet prompts nobody asked for.
// Same harness as vuln2.test.ts: a fake chain behind ccc's ClientPublicTestnet (the real chain.ts,
// swap.ts and fiber.ts run against it), and the operator, its board, its LSP and the player's own
// Fiber node as a stubbed fetch. Nothing reaches the network.
//
// Each attack this round found is now a "refuses: …" regression test, next to a "control: …" that the
// legitimate flow still works.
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
// The chain modules import ccc from @ckb-ccc/core: the same ccc, with the client swapped for this test's.
vi.mock("@ckb-ccc/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@ckb-ccc/core")>();
  const { ccc } = original;
  const known = new ccc.ClientPublicTestnet();
  type C = ccc.Cell;
  const all = () => h.cells as C[];
  // As the CKB indexer filters: a filter script matches by prefix (code hash, hash type, then args from the start).
  const prefixOf = (cell: ccc.Script | undefined, f: ccc.ScriptLike) => {
    const want = ccc.Script.from(f);
    return !!cell && cell.codeHash === want.codeHash && cell.hashType === want.hashType && cell.args.startsWith(want.args);
  };
  h.client = {
    async *findCellsByLock(lock: ccc.ScriptLike, type?: ccc.ScriptLike | null) {
      for (const c of [...all()]) {
        if (!c.cellOutput.lock.eq(ccc.Script.from(lock))) continue;
        if (type && !prefixOf(c.cellOutput.type, type)) continue;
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
        if (key.filter?.script && !prefixOf(c.cellOutput.type, key.filter.script)) continue;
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
  const seller = secp("5e");
  const price = 300n * EMB;
  /** A card locked (ckb_hash, on H) for this buyer from the offer cell X this page took, and the board showing it locked. */
  const lockedTrade = (H: string, X = op("0f"), at = op("1c")) => {
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: H as ccc.Hex, receiverLockHash: lockHash20(me), refundLockHash: lockHash20(seller), expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 40n * 3600n, receiverCapacity: 142n * CKB });
    const cell = put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n), at });
    h.txs.set(at.txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: X }] }) });
    h.mem.set(`embers.market.buy.${me.hash()}`, JSON.stringify({ [`${X.txHash}:0`]: { id: "t1", l1: X, token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, takenAtMs: Date.now() } }));
    h.offers = [{ id: "t1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, state: "locked", createdAtMs: 0, l1: X, buyer: { lock: plain(me), lockHash: me.hash(), takenAtMs: 0 }, lock: at, invoice: "fibt1lsp", paymentHash: H }];
    return cell;
  };
  const invoice = (H: string, attrs: Record<string, unknown>[] = []) => ({ invoice: { amount: "0x" + price.toString(16), currency: "Fibt", data: { payment_hash: H, attrs: [{ udt_script: unitHex }, { payee_public_key: LSP_PUB }, ...attrs] } } });

  it("refuses: a seller whose LSP invoice uses sha256 while the card's lock uses ckb_hash is not paid (its preimage could not open the card)", async () => {
    // Any player can register a receiver of its own at the operator's LSP with hash_algorithm "sha256" and
    // ask for an invoice on a hash of its choosing; the seller then locks the card under ckb_hash on that hash.
    useStore.getState().setProfile({ fiberNode: NODE });
    const p2 = ("0x" + "42".repeat(32)) as ccc.Hex;
    const H = await sha256(p2);
    expect(hashPreimage("ckb_hash", p2)).not.toBe(H);
    lockedTrade(H);
    h.parse = invoice(H, [{ hash_algorithm: "sha256" }]);
    h.nodePay = { status: "Success", payment_preimage: p2 };
    await game.marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/hash algorithm/));
    expect(h.nodeCalls.some((c) => c.method === "send_payment")).toBe(false);
    expect(sent()).toHaveLength(0);
  });

  it("control: an invoice that names ckb_hash, or none (Fiber's default), is paid and the card claimed with the preimage", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    // Offer cells of their own: the refused trade above stays stalled until the player retries it.
    for (const [attrs, X, at] of [[[{ hash_algorithm: "ckb_hash" }], op("0d"), op("1d")], [[], op("0c"), op("1e")]] as const) {
      h.cells.length = 0;
      h.sent.length = 0;
      h.nodeCalls.length = 0;
      h.nodePaid = false;
      game.resetFiber();
      const p = ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
      const H = hashPreimage("ckb_hash", p);
      const cell = lockedTrade(H, X, at);
      h.parse = invoice(H, [...attrs]);
      h.nodePay = { status: "Success", payment_preimage: p };
      await game.marketTick();
      await vi.waitFor(() => expect(sent()).toHaveLength(1));
      expect(h.nodeCalls.some((c) => c.method === "send_payment")).toBe(true);
      expect(sent()[0].inputs[0].previousOutput.eq(cell.outPoint)).toBe(true);
      expect(ccc.WitnessArgs.fromBytes(sent()[0].witnesses[0]).lock).toBe(p);
      await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/yours/));
    }
  });

  it("control: parseInvoiceAt reports the invoice's hash algorithm, ckb_hash when it names none", async () => {
    h.parse = invoice("0x" + "11".repeat(32), [{ hash_algorithm: "sha256" }]);
    expect((await fiber.parseInvoiceAt(NODE, "fibt1x")).hashAlgorithm).toBe("sha256");
    h.parse = invoice("0x" + "11".repeat(32));
    expect((await fiber.parseInvoiceAt(NODE, "fibt1x")).hashAlgorithm).toBe("ckb_hash");
  });
});

// ---------------------------------------------------------------------------- the wallet seed

describe("secrets derived from the wallet seed", () => {
  const X = op("0f");
  const openTx = "0x" + "0a".repeat(32);
  /** A finished on-chain run in the history, not yet recorded (closed). */
  const finished = (over: Record<string, unknown> = {}) =>
    ({ id: "r1", date: 1, hex: "", status: "cleared", fights_passed: 9, total_settlement: 0, embers: 0, debt: 0, state_hash: "", loadout: [], commission: null, payout: { kind: "none" }, chain: { openTx, blockHash: "0x" + "bb".repeat(32), runData: "0x", result: { txHash: "", index: 0, data: "0x01" }, payout: null, ...over } }) as unknown as TapeRecord;
  /** Runs submitRecord up to the close transaction, and returns the close as built (it is not sent). */
  const recordUpToClose = async (record: TapeRecord) => {
    put({ lock: me, capacity: 1000n * CKB });
    // The run cell itself, live (a close is built only for a run cell still there to close: round 4, B).
    if (!(h.cells as ccc.Cell[]).some((c) => c.outPoint.eq(ccc.OutPoint.from({ txHash: openTx, index: 0 })))) put({ lock: me, type: chain.runType, capacity: 300n * CKB, data: "0x00", at: { txHash: openTx, index: 0 } });
    useStore.getState().set({ history: [record] });
    let built: ccc.Transaction | undefined;
    const spy = vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockImplementation(async function (this: ccc.Transaction) {
      built = this;
      throw new Error("captured");
    } as never);
    try {
      await game.submitRecord(record);
    } finally {
      spy.mockRestore();
    }
    return built!;
  };
  /** The commitment a close carries in witness 0: BOUNTY_TAG ‖ sha256(token) ‖ its payment hashes. */
  const committed = (close: ccc.Transaction) => ccc.hexFrom(ccc.WitnessArgs.fromBytes(close.witnesses[0]).outputType!);
  const bountyBody = () => h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string };
  const sha256Text = (t: string) => hashPreimage("sha256", ccc.bytesFrom(t, "utf8"));

  it("refuses: another fiber-claim-cell page that got the same receive-key signature derives neither this seller's sale preimage nor a run's bounty token", async () => {
    // The seed is sha256 of the wallet's signature over fiber-claim-cell's generic receive-key message, which
    // names no app. A sale's preimage (it opens a card's lock for its buyer) and a run's bounty token are now
    // random, kept on this device: nothing derived from that signature gives them.
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(deterministicSign);
    const r = (await game.connectFiber())!;
    const { paymentHash } = await r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X);
    const msg = receiveSeedMessage(me);
    expect(msg).not.toMatch(/embers/i);
    const seed = seedFromSignature((await deterministicSign(msg)).signature);
    expect(h.mem.get(SEED_KEY)).toBe(seed);
    const [sale] = derivePool(seed, `embers-sale/${X.txHash}:${X.index}`, 0, 1, "ckb_hash");
    expect(paymentHash).not.toBe(sale.hash);
    expect(paymentHash).not.toBe(fiber.saleEntry(seed, X).hash);
    // The run's bounty: the close commits to a random secret kept with the record, not to anything of the seed's.
    const close = await recordUpToClose(finished());
    const secret = useStore.getState().history[0].chain!.bountyToken!;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(committed(close)).toBe(fiber.bountyCommitment(secret));
    expect(committed(close)).not.toContain(deriveAuth(seed, `embers-bounty/${openTx}`).authHash.slice(2));
    const pool = new Set(derivePool(seed, `embers-receiver/${LSP_PUB}`, 0, 64, "ckb_hash").map((e) => e.hash));
    expect(fiber.bountyKeys(secret).hashes.some((x) => pool.has(x))).toBe(false);
    expect(h.sign).toHaveBeenCalledTimes(1); // the secret cost no signature
  });

  it("control: the sale's random preimage is kept in its record and settles it after a reload; a bounty request shows the record's token", async () => {
    useStore.getState().setProfile({ fiberNode: undefined });
    const r = (await game.connectFiber())!;
    const { paymentHash } = await r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X);
    const rec = JSON.parse(h.mem.get(`embers.fiber.expect.${me.hash()}`)!)[paymentHash];
    expect(rec).toMatchObject({ sale: true, offer: `${X.txHash}:0`, invoice: "fibt1lsp" });
    expect(hashPreimage("ckb_hash", rec.preimage)).toBe(paymentHash);
    // Asked again for the same offer: the same hash and invoice.
    await expect(r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X)).resolves.toEqual({ invoice: "fibt1lsp", paymentHash });
    game.resetFiber();
    const again = (await game.connectFiber())!;
    expect(again.isSale(paymentHash)).toBe(true);
    expect((again as unknown as { sales: Map<string, string> }).sales.get(paymentHash)).toBe(rec.preimage);
    // The bounty: the token from the record's secret, whose hash the close committed to.
    const close = await recordUpToClose(finished());
    const secret = useStore.getState().history[0].chain!.bountyToken!;
    const keys = fiber.bountyKeys(secret);
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    const closedRec = { ...useStore.getState().history[0], chain: { ...useStore.getState().history[0].chain!, closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x01" } } };
    useStore.getState().set({ history: [closedRec] });
    await game.requestBounty(closedRec);
    expect(bountyBody().bounty_token).toBe(keys.token);
    expect(committed(close)).toBe(ccc.hexFrom(ccc.bytesConcat(fiber.BOUNTY_TAG, sha256Text(bountyBody().bounty_token), ...keys.hashes)));
    // A close that failed is tried again with the same secret (it is in the record before the close is sent).
    const retry = await recordUpToClose(finished({ bountyToken: secret }));
    expect(committed(retry)).toBe(fiber.bountyCommitment(secret));
  });

  it("control: a sale recorded before random preimages still works (the derived one); refuses: a run recorded without a bounty secret asks for nothing (its close commits to no hash this device could be paid on)", async () => {
    const seed = "0x" + "5a".repeat(32);
    const legacy = fiber.saleEntry(seed, X);
    h.mem.set(`embers.fiber.expect.${me.hash()}`, JSON.stringify({ [legacy.hash]: { amount: (300n * EMB).toString(), sale: true, offer: `${X.txHash}:0`, invoice: "fibt1old" } }));
    const r = (await game.connectFiber())!;
    expect(r.isSale(legacy.hash)).toBe(true);
    expect((r as unknown as { sales: Map<string, string> }).sales.get(legacy.hash)).toBe(legacy.preimage);
    await expect(r.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, X)).resolves.toEqual({ invoice: "fibt1old", paymentHash: legacy.hash });
    // A run closed without a secret (an older page's, or another device's): nothing is asked for.
    const [poolHash] = [...(r as unknown as { preimages: Map<string, string> }).preimages.keys()];
    h.bountyReply = { paymentHash: poolHash, amount: (5n * EMB).toString() };
    const old = finished({ closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x01" } });
    useStore.getState().set({ history: [old] });
    const notify = vi.spyOn(useStore.getState(), "notify");
    await game.requestBounty(old);
    expect(h.posts.some((p) => p.path === "/api/bounty")).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/no bounty secret|没有赏金凭证/), "error");
    expect(useStore.getState().history[0].chain?.bounty).toBeUndefined();
  });

  it("refuses: the LSP naming a derivation scope (a run's bounty scope, a sale's scope) as its node pubkey is not registered with, nor a node whose key is not one", async () => {
    for (const nodePubkey of [`embers-bounty/${openTx}`, `embers-sale/${X.txHash}:0`, "0x" + LSP_PUB, "04" + "ab".repeat(32), LSP_PUB.toUpperCase()]) {
      game.resetFiber();
      h.lspCalls.length = 0;
      h.lspInfo = lspInfo({ nodePubkey });
      expect(await game.connectFiber()).toBe(null);
      expect(useStore.getState().fiber.error).toMatch(/node public key/);
      expect(h.lspCalls.map((c) => c.method)).toEqual(["lsp_async_get_info"]);
    }
    // The player's own node reporting a scope as its key (it would name the receiver's scope too).
    h.lspInfo = lspInfo();
    const real = globalThis.fetch;
    const bad = "http://bad-node.test";
    vi.stubGlobal("fetch", async (url: string, init?: unknown) => (url === bad ? { ok: true, status: 200, json: async () => ({ result: { pubkey: `embers-bounty/${openTx}` } }) } : (real as (u: string, i?: unknown) => Promise<unknown>)(url, init)));
    try {
      h.lspCalls.length = 0;
      await expect(fiber.Receiver.open(h.signer as ccc.Signer, bad)).rejects.toThrow(/public key/);
      expect(h.lspCalls.some((c) => c.method === "lsp_async_register")).toBe(false);
    } finally {
      vi.stubGlobal("fetch", real);
    }
  });

  it("control: a real LSP key is registered with, in a scope of the receiver's own (prefixed): never a bounty's or a sale's", async () => {
    const seed = "0x" + "5a".repeat(32);
    const r = (await game.connectFiber())!;
    await r.poll();
    const register = h.lspCalls.find((c) => c.method === "lsp_async_register")!;
    expect(register.params.auth_hash).toBe(deriveAuth(seed, `embers-receiver/${LSP_PUB}`).authHash);
    expect(register.params.hashes).toEqual(derivePool(seed, `embers-receiver/${LSP_PUB}`, 0, 16, "ckb_hash").map((e) => e.hash));
    const bearer = h.lspCalls.find((c) => c.method === "lsp_async_list_payments")!.auth!.replace("Bearer ", "");
    expect(bearer).toBe(deriveAuth(seed, `embers-receiver/${LSP_PUB}`).token);
  });

  it("refuses (availability): a wallet whose signatures are not deterministic (passkeys) keeps a run's bounty once the stored seed is gone: the token and the preimages come from the record's secret", async () => {
    let n = 0;
    h.sign = vi.fn(async () => ({ signature: ccc.hexFrom(ccc.numLeToBytes(++n, 32)) }));
    h.mem.delete(SEED_KEY);
    const close = await recordUpToClose(finished());
    const secret = useStore.getState().history[0].chain!.bountyToken!;
    const keys = fiber.bountyKeys(secret);
    // The seed is gone (site data cleared, say): the next one differs, but the bounty request shows the record's token,
    // and the new receiver holds the committed hashes' preimages (from the secret, not the seed).
    h.mem.delete(SEED_KEY);
    for (const k of [...h.mem.keys()]) if (k.startsWith("embers.fiber.expect")) h.mem.delete(k);
    game.resetFiber();
    const r = (await game.connectFiber())!;
    h.bountyReply = { paymentHash: keys.hashes[3], amount: (5n * EMB).toString() };
    const rec = { ...useStore.getState().history[0], chain: { ...useStore.getState().history[0].chain!, closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x01" } } };
    useStore.getState().set({ history: [rec] });
    await game.requestBounty(rec);
    expect(committed(close)).toBe(fiber.bountyCommitment(secret));
    expect(sha256Text(bountyBody().bounty_token)).toBe(keys.tokenHash);
    expect((r as unknown as { preimageOf: (h: string) => string | undefined }).preimageOf(keys.hashes[3])).toBe(keys.preimages[3]);
    expect(useStore.getState().history[0].chain?.bounty).toEqual({ paymentHash: keys.hashes[3], amount: (5n * EMB).toString() });
  });
});

// ---------------------------------------------------------------------------- prompts nobody asked for

describe("wallet prompts the page opens on its own", () => {
  const openTx = "0x" + "0a".repeat(32);
  const myLockedOffer = { id: "m1", token: 0, amount: "1", price: (300n * EMB).toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "locked", createdAtMs: 0, l1: op("0f") };

  it("refuses: a board that shows a 'locked' offer naming this wallet as seller makes no market tick open a signMessage prompt (no seed yet)", async () => {
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(async () => {
      throw new Error("User rejected");
    });
    h.offers = [myLockedOffer];
    for (let i = 0; i < 3; i++) {
      await game.marketTick();
      await flush();
    }
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.lspCalls).toHaveLength(0);
    expect(useStore.getState().fiber.state).toBe("off");
    // The seller is told how to collect.
    expect(useStore.getState().market.status.m1).toMatch(/Register on the Fiber screen/);
  });

  it("refuses: one prompt at a time: connectFiber calls while one is open share it, and BountyLine's render opens none", async () => {
    h.mem.delete(SEED_KEY);
    let answer!: (x: { signature: string }) => void;
    h.sign = vi.fn(() => new Promise<{ signature: string }>((res) => (answer = res)));
    const calls = [game.connectFiber(), game.connectFiber(), game.connectFiber("auto"), game.connectFiber("never")];
    await flush();
    expect(h.sign).toHaveBeenCalledTimes(1);
    // The Result screen's BountyLine: a bounty under way, the receiver not ready.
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
    expect(h.sign).toHaveBeenCalledTimes(1);
    // The one signature answers every call.
    answer(await deterministicSign(receiveSeedMessage(me)));
    const got = await Promise.all(calls);
    expect(got.every((r) => r && r === got[0])).toBe(true);
    expect(h.lspCalls.filter((c) => c.method === "lsp_async_register")).toHaveLength(1);
  });

  it("refuses: after the player declines the signature, opening a screen ('auto') does not ask again; their own click does", async () => {
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(async () => {
      throw new Error("User rejected");
    });
    expect(await game.connectFiber("user")).toBe(null);
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(await game.connectFiber("auto")).toBe(null);
    expect(await game.connectFiber("auto")).toBe(null);
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(useStore.getState().fiber).toMatchObject({ state: "error" });
    // The Register / Retry button.
    h.sign = vi.fn(deterministicSign);
    expect(await game.connectFiber("user")).not.toBe(null);
    expect(h.sign).toHaveBeenCalledTimes(1);
  });

  it("control: a click while a quiet (no-prompt) registration is under way still asks the wallet, once", async () => {
    h.mem.delete(SEED_KEY);
    h.sign = vi.fn(deterministicSign);
    const quiet = game.connectFiber("never");
    const click = game.connectFiber("user");
    expect(await quiet).toBe(null);
    expect(await click).not.toBe(null);
    expect(h.sign).toHaveBeenCalledTimes(1);
  });

  it("control: with a seed stored, the board's locked offers make the tick connect without any prompt", async () => {
    h.offers = [myLockedOffer];
    await game.marketTick();
    await flush();
    expect(h.sign).not.toHaveBeenCalled();
    expect(submitted()).toHaveLength(0);
    expect(useStore.getState().fiber.state).toBe("ready");
  });
});

// ---------------------------------------------------------------------------- market records

describe("market records on this device", () => {
  const seller = secp("5e");
  const buyKey = `embers.market.buy.${me.hash()}`;
  const sellKey = `embers.market.sell.${me.hash()}`;
  const price = 300n * EMB;
  const book = () => JSON.parse(h.mem.get(buyKey) ?? "{}") as Record<string, Record<string, unknown>>;
  const cell0e = `${op("0e").txHash}:0`;

  it("refuses: of two buy records an older page kept under two board ids for one offer cell, the paid one is kept, and the market loop never deletes it", async () => {
    const paid = { id: "x1", l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, lock: op("1c"), invoice: "fibt1lsp", paymentHash: "0x" + "44".repeat(32), paid: true, takenAtMs: 1 };
    const again = { id: "x2", l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, takenAtMs: 2 };
    for (const order of [{ x1: paid, x2: again }, { x2: again, x1: paid }]) {
      h.mem.set(buyKey, JSON.stringify(order));
      h.offers = [];
      await game.marketTick();
      await flush();
      expect(book()).toEqual({ [cell0e]: expect.objectContaining({ id: "x1", paid: true, lock: op("1c") }) });
    }
  });

  it("control: of two unpaid records for one cell a locked one is kept over a newer unlocked one; of two unlocked ones the newer; an unpaid, unlocked trade the board dropped is forgotten", async () => {
    const base = { l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() } };
    h.mem.set(buyKey, JSON.stringify({ x1: { ...base, id: "x1", lock: op("1c"), invoice: "fibt1lsp", paymentHash: "0x" + "44".repeat(32), takenAtMs: 1 }, x2: { ...base, id: "x2", takenAtMs: 2 } }));
    await game.marketTick();
    await flush();
    expect(book()).toEqual({ [cell0e]: expect.objectContaining({ id: "x1", lock: op("1c") }) });
    // Another offer cell (a trade that failed stays stalled until the player retries it).
    const other = { ...base, l1: op("0b") };
    h.mem.set(buyKey, JSON.stringify({ x1: { ...other, id: "x1", takenAtMs: 1 }, x2: { ...other, id: "x2", takenAtMs: 2 } }));
    h.offers = [{ id: "x2", token: 5, amount: "1", price: base.price, seller: base.seller, state: "open", createdAtMs: 0, l1: op("0b") }];
    await game.marketTick();
    await flush();
    expect(book()).toEqual({ [`${op("0b").txHash}:0`]: expect.objectContaining({ id: "x2", takenAtMs: 2 }) });
    // The board drops it (more than a minute after it was taken): the unpaid, unlocked record goes.
    h.offers = [];
    await game.marketTick();
    await flush();
    expect(book()).toEqual({});
  });

  /** An expired lock of this seller's card, and the sell record that remembers it. */
  const expiredLock = () => {
    const expiry = BigInt(Math.floor(Date.now() / 1000)) - 3600n;
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: ("0x" + "44".repeat(32)) as ccc.Hex, receiverLockHash: lockHash20(secp("b7")), refundLockHash: lockHash20(me), expirySeconds: expiry, receiverCapacity: 142n * CKB });
    return put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n) });
  };

  it("refuses: the board answers a new listing with the id of an older one: both sell records are kept (by offer cell), and the older one's expired lock is still refunded", async () => {
    const locked = expiredLock();
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: op("0f"), token: 0, amount: "1", price: price.toString(), lock: { txHash: locked.outPoint.txHash, index: 0 } } }));
    put({ lock: me, type: tokenType(1), capacity: 142n * CKB, data: amount16(1n) });
    h.listingId = "s1";
    await game.sellCard(1, price);
    expect(game.listingOf(me.hash(), { id: "s1", l1: op("0f") })?.lock).toEqual({ txHash: locked.outPoint.txHash, index: 0 });
    expect(Object.values(JSON.parse(h.mem.get(sellKey)!))).toHaveLength(2);
    await game.marketTick();
    await flush();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(locked.outPoint)).toBe(true);
    expect(sent()[0].outputs.every((o) => o.lock.eq(me))).toBe(true);
  });

  it("refuses: Withdraw signs only for the offer cell the row shows, and not at all when this device listed that cell under another board id; Lock for buyer likewise", async () => {
    const offerLock = swap.offerLock({ sellerLockHash: me.hash(), coinTypeHash: COIN.hash(), price, allowance: swap.ALLOWANCE });
    const A = put({ lock: offerLock, type: tokenType(5), capacity: 292n * CKB, data: amount16(1n) });
    const B = put({ lock: offerLock, type: tokenType(0), capacity: 292n * CKB, data: amount16(1n) });
    const cellA = { txHash: A.outPoint.txHash, index: 0 };
    const cellB = { txHash: B.outPoint.txHash, index: 0 };
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: cellA, token: 5, amount: "1", price: price.toString() } }));
    const row = (id: string, l1: { txHash: string; index: number }, state: MarketOffer["state"] = "open"): MarketOffer => ({ id, token: 0, amount: "1", price: price.toString(), seller: { lock: plain(me), lockHash: me.hash() }, state, createdAtMs: 0, l1, buyer: { lock: plain(secp("b7")), lockHash: secp("b7").hash(), takenAtMs: 0 } });
    // The board shows cell A under another id: this device and the board disagree. Nothing is signed.
    await game.cancelOffer(row("s9", cellA));
    expect(submitted()).toHaveLength(0);
    await expect(game.lockForBuyer(row("s9", cellA, "taken"))).rejects.toThrow(/not the one listed here/);
    // The board shows "s1" on cell B: Lock for buyer is refused (this device listed "s1" as cell A) ...
    await expect(game.lockForBuyer(row("s1", cellB, "taken"))).rejects.toThrow(/not the one listed here/);
    expect(submitted()).toHaveLength(0);
    // ... and Withdraw takes back the cell the row shows (B), never A.
    await game.cancelOffer(row("s1", cellB));
    expect(submitted()).toHaveLength(1);
    expect(submitted()[0].inputs[0].previousOutput.eq(B.outPoint)).toBe(true);
    expect(game.listingOf(me.hash(), { id: "s1", l1: cellA })).toBeTruthy();
  });

  it("control: Withdraw on a row this device listed takes back that cell and forgets its record", async () => {
    const offerLock = swap.offerLock({ sellerLockHash: me.hash(), coinTypeHash: COIN.hash(), price, allowance: swap.ALLOWANCE });
    const A = put({ lock: offerLock, type: tokenType(5), capacity: 292n * CKB, data: amount16(1n) });
    const cellA = { txHash: A.outPoint.txHash, index: 0 };
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: cellA, token: 5, amount: "1", price: price.toString() } }));
    await game.cancelOffer({ id: "s1", token: 5, amount: "1", price: price.toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "open", createdAtMs: 0, l1: cellA });
    expect(submitted()[0].inputs[0].previousOutput.eq(A.outPoint)).toBe(true);
    expect(game.listingOf(me.hash(), { id: "s1", l1: cellA })).toBeUndefined();
  });

  it("control: an expired claim cell anyone made, refunding to this seller, is refunded keylessly to the seller only; a lock still inside the 15 min margin is left; a missing one costs nothing", async () => {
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
  const actualChain = () => vi.importActual<typeof import("../src/chain/chain")>("../src/chain/chain");
  const acpOf = async (b: string) => {
    const acp = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.AnyoneCanPay);
    return ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: "0x" + b.repeat(20) });
  };

  it("refuses: the connector's signer object switching to an anyone-can-pay account is judged again (offered again, or read again by readAccount)", async () => {
    const actual = await actualChain();
    let script = secp("3e");
    const wallet = { ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }) } as unknown as ccc.Signer;
    try {
      chain.setSigner(wallet);
      await flush();
      expect(actual.getSigner()).toBe(wallet);
      // The account changes inside the same signer object, which the connector offers again.
      script = await acpOf("3e");
      chain.setSigner(wallet);
      await flush();
      expect(chain.signerRefusal()).toBe("anyone-can-pay");
      expect(actual.getSigner()).toBe(null);
      // Back to a plain account: accepted again.
      script = secp("3f");
      chain.setSigner(wallet);
      await flush();
      expect(chain.signerRefusal()).toBe(null);
      expect(actual.getSigner()).toBe(wallet);
      // The switch seen only by readAccount (nothing offered again): no account is read for it, and it is refused.
      script = await acpOf("40");
      expect(await actual.readAccount()).toBe(null);
      await flush();
      expect(chain.signerRefusal()).toBe("anyone-can-pay");
      expect(actual.getSigner()).toBe(null);
    } finally {
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
  });

  it("refuses: a wallet that reports the switch (onReplaced) is judged again at once", async () => {
    const actual = await actualChain();
    let script = secp("3e");
    let replaced: (() => void) | undefined;
    const wallet = { ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }), onReplaced: (f: () => void) => ((replaced = f), () => (replaced = undefined)) } as unknown as ccc.Signer;
    try {
      chain.setSigner(wallet);
      await flush();
      expect(actual.getSigner()).toBe(wallet);
      script = await acpOf("3e");
      replaced!();
      await flush();
      expect(chain.signerRefusal()).toBe("anyone-can-pay");
      expect(actual.getSigner()).toBe(null);
    } finally {
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
    expect(replaced).toBeUndefined(); // unhooked when another signer is offered
    expect(actual.getSigner()).toBe(h.signer);
  });
});

// ---------------------------------------------------------------------------- the newcomer grant

describe("newcomer grant: pool candidates", () => {
  const s = deployment.sponsor as G.SponsorPool;
  const poolLock = G.poolLockOf(s);
  const head = ccc.hexFrom([0, s.partitions ?? 1]);
  const listsMe = ccc.hexFrom(ccc.bytesConcat(head, ccc.bytesFrom(me.hash()).slice(0, 20)));
  const occupiedBytes = (c: { lock: ccc.Script }, data: string) => BigInt(8 + 32 + 1 + ccc.bytesFrom(c.lock.args).length + ccc.bytesFrom(data).length) * CKB;

  it("refuses: a decoy 1 CKB larger than the pool that lists the newcomer does not make the page say 'already had its grant': the pool pays", async () => {
    const pool = put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    put({ lock: poolLock, capacity: 100_001n * CKB, data: listsMe });
    await expect(chain.requestGrant(() => undefined)).resolves.toBeTruthy();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(pool.outPoint)).toBe(true);
  });

  it("refuses: a decoy 1 CKB larger than the pool whose list fills its capacity is skipped (no valid grant can come from it): the pool pays, validly", async () => {
    const pool = put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    const junk = ccc.hexFrom(ccc.bytesConcat(head, new Uint8Array(99_000).fill(7)));
    put({ lock: poolLock, capacity: 100_001n * CKB, data: junk });
    await chain.requestGrant(() => undefined);
    const tx = sent()[0];
    expect(tx.inputs[0].previousOutput.eq(pool.outPoint)).toBe(true);
    expect(occupiedBytes(tx.outputs[0], tx.outputsData[0])).toBeLessThanOrEqual(tx.outputs[0].capacity);
    expect(tx.outputs.reduce((n, o) => n + o.capacity, 0n)).toBeLessThanOrEqual(pool.cellOutput.capacity);
  });

  it("control: 'already granted' when every pool cell a grant could come from lists the newcomer; 'empty' when none could", async () => {
    put({ lock: poolLock, capacity: 100_001n * CKB, data: listsMe });
    put({ lock: poolLock, capacity: 100_000n * CKB, data: listsMe });
    put({ lock: poolLock, capacity: 900n * CKB, data: head }); // too small to grant from
    await expect(chain.requestGrant(() => undefined)).rejects.toBeInstanceOf(chain.AlreadyGranted);
    h.cells.length = 0;
    put({ lock: poolLock, capacity: 900n * CKB, data: head });
    await expect(chain.requestGrant(() => undefined)).rejects.toThrow(/empty/);
    expect(sent()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- what the board shows

describe("what an offer row shows", () => {
  const show = (lang: "en" | "zh") => {
    useStore.getState().setProfile({ lang });
    Object.assign(useStore.getInitialState(), {
      chainStatus: "ready",
      profile: { ...useStore.getInitialState().profile, lang },
      wallet: { address: "ckt1qtest", lockHash: me.hash(), ckb: 0n, tokens: [0n, 0n, 0n, 0n, 0n, 0n, 0n], openRuns: [], results: [] },
      market: { offers: [{ id: "a6", token: 6, amount: "1", price: "30000000000", seller: { lock: plain(secp("5e")), lockHash: secp("5e").hash() }, state: "open", createdAtMs: 0, l1: op("0f") }, { id: "a0", token: 0, amount: "1", price: "30000000000", seller: { lock: plain(secp("5e")), lockHash: secp("5e").hash() }, state: "open", createdAtMs: 0, l1: op("0e") }], status: {} },
    });
    return renderToString(createElement(MarketScreen)).replace(/<!-- -->/g, "");
  };

  it("refuses: an offer cell of Ash shards (token 6) is shown as Ash shards, not as card 'L7 Soot-Stained Folio' (PAGES[6], an in-run page)", () => {
    const en = show("en");
    expect(en).toContain("Ash shard");
    expect(en).not.toContain("Soot-Stained Folio");
    expect(en).not.toContain("L7 ");
    expect(show("zh")).toContain("灰烬碎片");
    expect(deployment.tokens[6].name).toBe("Ash shard");
  });

  it("control: a card offer is still shown as its card", () => {
    expect(show("en")).toContain("L1 ");
  });
});

// ---------------------------------------------------------------------------- mint cells cycled by anyone

describe("claims against cycled mint cells", () => {
  const mintLock = (t: number) => ccc.Script.from({ codeHash: deployment.mint.codeHash, hashType: "data2", args: deployment.tokens[t].mintLockArgs });
  const RESULT = op("e5");
  /** A recorded result of this player's under the keyless result lock, paying token 0. */
  const result = () => {
    const cell = put({ lock: chain.resultLock(me.hash()), type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RESULT });
    h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ outputs: [cell.cellOutput], outputsData: [cell.outputData] }) });
    return { txHash: RESULT.txHash, index: 0, data: "0x01" };
  };
  /** Runs `f` with sendTransaction failing as a cycled mint cell makes it fail, `fails` times; drives the retry waits. */
  const withCycling = async <T,>(fails: number, onFail: (tx: ccc.Transaction) => void, f: () => Promise<T>) => {
    const client = h.client as { sendTransaction: (tx: ccc.Transaction) => Promise<string> };
    const orig = client.sendTransaction;
    let n = 0;
    client.sendTransaction = async (tx) => {
      h.sent.push(tx);
      if (n++ < fails) {
        onFail(tx);
        throw new Error(`TransactionFailedToResolve: Resolve failed Dead(OutPoint(${tx.inputs[0].previousOutput.txHash}))`);
      }
      return tx.hash();
    };
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const p = f();
      let done = false;
      let out: { ok: boolean; v?: T; e?: unknown } = { ok: false };
      p.then((v) => ((out = { ok: true, v }), (done = true)), (e) => ((out = { ok: false, e }), (done = true)));
      for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(chain.MINT_RETRY_MS / 4);
      if (!out.ok) throw out.e;
      return out.v as T;
    } finally {
      vi.useRealTimers();
      client.sendTransaction = orig;
    }
  };
  /** Anyone spends the mint cell and gives it back: a new out point. */
  const cycle = (tx: ccc.Transaction) => {
    const i = (h.cells as ccc.Cell[]).findIndex((c) => c.outPoint.eq(tx.inputs[0].previousOutput));
    if (i < 0) return;
    const [old] = (h.cells as ccc.Cell[]).splice(i, 1);
    h.gone.push(old);
    put({ lock: old.cellOutput.lock, capacity: old.cellOutput.capacity });
  };

  it("refuses: a mint cell cycled under a keyless claim does not lose the claim: it is built again on the mint cell as it is now", async () => {
    put({ lock: mintLock(0), capacity: 200n * CKB });
    const res = result();
    const out = await withCycling(2, cycle, () => chain.claimKeyless(res, { token: 0, amount: 1n }, () => undefined));
    expect(out.claimTx).toMatch(/^0x/);
    expect(sent()).toHaveLength(3);
    const live = (h.cells as ccc.Cell[]).find((c) => c.cellOutput.lock.eq(mintLock(0)))!;
    expect(sent()[2].inputs[0].previousOutput.eq(live.outPoint)).toBe(true);
    expect(sent()[2].inputs[1].previousOutput.eq(ccc.OutPoint.from(RESULT))).toBe(true);
    expect(sent()[0].inputs[0].previousOutput.eq(sent()[2].inputs[0].previousOutput)).toBe(false);
  });

  it("control: retries are bounded, and stop once the result cell itself is gone (claimed elsewhere: then recorded as claimed, R5-G3)", async () => {
    put({ lock: mintLock(0), capacity: 200n * CKB });
    const res = result();
    await expect(withCycling(99, cycle, () => chain.claimKeyless(res, { token: 0, amount: 1n }, () => undefined))).rejects.toThrow(/Dead/);
    expect(sent()).toHaveLength(chain.MINT_RETRIES);
    h.sent.length = 0;
    const gone = (tx: ccc.Transaction) => {
      cycle(tx);
      h.cells = (h.cells as ccc.Cell[]).filter((c) => !c.outPoint.eq(ccc.OutPoint.from(RESULT)));
    };
    // The result cell is gone and its close committed: it was claimed (the result lock pays only the player), so the
    // claim reports it claimed (no indexer here: the close stands for the claim) and sends nothing more.
    await expect(withCycling(99, gone, () => chain.claimKeyless(res, { token: 0, amount: 1n }, () => undefined))).resolves.toEqual({ claimTx: res.txHash });
    expect(sent()).toHaveLength(1);
  });
});
