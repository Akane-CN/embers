// The bounty's payment hashes are pinned in the run's close transaction: the close commits to
// BOUNTY_TAG ‖ sha256(token) ‖ 8 payment hashes whose preimages follow from the run's secret (fiber.ts bountyKeys),
// the page registers them at the LSP before the close makes them public, and it takes a bounty only on one of them.
// Same harness as vuln5.test.ts (a fake chain behind ccc's ClientPublicTestnet; operator, LSP and the player's node
// as a stubbed fetch; an in-memory IndexedDB behind persist.ts). Nothing reaches the network.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { hashPreimage, KNOWN_DEPLOYMENTS } from "fiber-claim-cell/receiver";

type Rpc = { method: string; params: unknown };
const h = vi.hoisted(() => {
  (globalThis as unknown as { location: unknown }).location = { search: "?operator=http://op.test" };
  return {
    cells: [] as unknown[],
    txs: new Map<string, unknown>(),
    sent: [] as unknown[],
    submitted: [] as unknown[],
    signer: null as unknown,
    client: null as unknown,
    mem: new Map<string, string>(),
    db: new Map<string, unknown>(),
    posts: [] as { path: string; body: unknown }[],
    bountyReply: null as unknown,
    lspInfo: null as unknown,
    /** The LSP URL the operator names in /api/info. */
    opLsp: "http://lsp.test",
    /** Receiver ids per registration (one per scope) instead of the fixed rid-l1 / rid-node. */
    uniqueIds: false,
    paymentsBy: {} as Record<string, unknown[]>,
    lspCalls: [] as { url: string; method: string; params: Record<string, unknown> }[],
    nodeCalls: [] as Rpc[],
    nodeDown: false,
    waitFails: new Set<string>(),
    /** What the player's node reports for get_invoice (status). */
    invoiceStatus: undefined as string | undefined,
    /** get_info per LSP URL, over lspInfo. */
    lspInfoAt: {} as Record<string, unknown>,
    /** The configs ccc's ClientPublicTestnet was built with (chain.ts's client). */
    clientConfigs: [] as unknown[],
    /** Replies of the player's node, by method (over the defaults below). */
    nodeReply: {} as Record<string, unknown>,
    /** Cells already spent (for getCell). */
    gone: [] as unknown[],
    sign: null as unknown as (m: string) => Promise<{ signature: string }>,
    signTx: null as unknown as (tx: unknown) => Promise<unknown>,
    /** What happened, in order: LSP calls by method, and "close-built" when a close transaction is built. */
    events: [] as string[],
    /** add_hashes refusals, by receiver id (the LSP's error message). */
    refuseAdd: {} as Record<string, string>,
  };
});

vi.mock("../src/audio", () => ({ sfx: vi.fn(), setVolume: vi.fn() }));
vi.mock("../src/persist", () => ({
  get: async (k: string) => (h.db.has(k) ? structuredClone(h.db.get(k)) : undefined),
  set: async (k: string, v: unknown) => void h.db.set(k, structuredClone(v)),
  del: async (k: string) => void h.db.delete(k),
}));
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
    async *findCellsOnChain(key: { script: ccc.ScriptLike; scriptType: "lock" | "type"; filter?: { script?: ccc.ScriptLike } }) {
      const s = ccc.Script.from(key.script);
      for (const c of [...all()]) {
        const t = key.scriptType === "lock" ? c.cellOutput.lock : c.cellOutput.type;
        if (!t || !t.eq(s)) continue;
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
    getKnownScript: (k: ccc.KnownScript) => known.getKnownScript(k),
    sendTransaction: async (tx: ccc.Transaction) => {
      h.sent.push(tx);
      return tx.hash();
    },
    waitTransaction: async (hash: string) => {
      if (h.waitFails.has(hash)) throw new Error("Wait transaction timeout");
      return {};
    },
  };
  return {
    ...original,
    ccc: {
      ...ccc,
      ClientPublicTestnet: function (config?: unknown) {
        h.clientConfigs.push(config);
        return h.client;
      },
    },
  };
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
  return { D, DUELS: true, list: vi.fn(async () => []), duelId: () => "x", sideOf: () => null };
});

import * as chain from "../src/chain/chain";
import * as fiber from "../src/chain/fiber";
import { pinnedCoin } from "../src/chain/pinned";
import * as game from "../src/game";
import { useStore, type TapeRecord } from "../src/store";

const OP = "http://op.test";
const LSP = "http://lsp.test";
const LSP2 = "http://lsp2.test";
const NODE = "http://node.test";
const CKB = 100_000_000n;
const EMB = 100_000_000n;
const LSP_PUB = "02" + "ab".repeat(32);
const NODE_PUB = "03" + "cd".repeat(32);
const SECP = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const secp = (b: string) => ccc.Script.from({ codeHash: SECP, hashType: "type", args: "0x" + b.repeat(20) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const COIN = pinnedCoin();
const me = secp("11");
const op = (b: string, index = 0) => ({ txHash: "0x" + b.repeat(32), index });
const SEED_KEY = `embers.fiber.seed.${me.hash()}`;
const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const rand32 = () => ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
let seq = 0;
function put(o: { lock: ccc.ScriptLike; type?: ccc.ScriptLike; capacity: bigint; data?: string; at?: { txHash: string; index: number } }) {
  const at = o.at ?? { txHash: "0x" + (++seq).toString(16).padStart(64, "0"), index: 0 };
  const cell = ccc.Cell.from({ outPoint: at, cellOutput: { lock: o.lock, type: o.type, capacity: o.capacity }, outputData: o.data ?? "0x" });
  (h.cells as ccc.Cell[]).push(cell);
  return cell;
}
const history = () => h.db.get("history") as TapeRecord[] | undefined;
const bountyPosts = () => h.posts.filter((p) => p.path === "/api/bounty");
/** The receiver's own chain client (fiber.ts builds a real ccc client: its answers are set per test). */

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



beforeAll(async () => {
  h.signer = {
    getRecommendedAddressObj: async () => ({ script: me }),
    getRecommendedAddress: async () => "ckt1qtest",
    signMessage: (m: string) => h.sign(m),
    signTransaction: (tx: unknown) => h.signTx(tx),
    getBalance: async () => 0n,
  };
  chain.setSigner(h.signer as ccc.Signer);
  await flush();
  vi.stubGlobal("localStorage", { getItem: (k: string) => h.mem.get(k) ?? null, setItem: (k: string, v: string) => void h.mem.set(k, v), removeItem: (k: string) => void h.mem.delete(k) });
  vi.stubGlobal("window", { setInterval: () => 1 });
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
    if (url.startsWith(OP)) {
      const path = url.slice(OP.length);
      if (init?.body) h.posts.push({ path, body: JSON.parse(init.body) });
      if (path === "/api/info")
        return reply({ lsp: h.opLsp, operatorNode: "op", bounty: { cleared: "1", base: "1", perNight: "1", minFights: 1, perPlayerPerDay: 5 }, coin: { name: "EMB", decimals: 8, script: plain(COIN), cellDeps: [] } });
      if (path === "/api/market") return reply({ offers: [] });
      if (path === "/api/bounty") return reply(h.bountyReply);
      return reply({ state: "ok" });
    }
    const rpc = JSON.parse(init!.body!) as Rpc;
    const params = rpc.params as Record<string, unknown>;
    if (url === LSP || url === LSP2) {
      h.lspCalls.push({ url, method: rpc.method, params });
      h.events.push(rpc.method);
      if (rpc.method === "lsp_async_add_hashes" && h.refuseAdd[String(params.receiver_id)]) return reply({ error: { message: h.refuseAdd[String(params.receiver_id)] } });
      if (rpc.method === "lsp_async_get_info") return reply({ result: h.lspInfoAt[url] ?? h.lspInfo });
      if (rpc.method === "lsp_async_register") {
        const id = h.uniqueIds ? `rid-${String(params.auth_hash).slice(2, 10)}` : params.node_pubkey ? "rid-node" : "rid-l1";
        return reply({ result: { receiverId: id, registered: 16 } });
      }
      if (rpc.method === "lsp_async_list_payments") return reply({ result: { payments: h.paymentsBy[(url === LSP2 ? "lsp2:" : "") + String(params.receiver_id)] ?? [], registered: 16, free: 16 } });
      if (rpc.method === "lsp_async_request_invoice") return reply({ result: { invoice: "fibt1lsp", paymentHash: params.payment_hash } });
      return reply({ result: {} });
    }
    if (url === NODE) {
      if (h.nodeDown) throw new TypeError("Failed to fetch");
      h.nodeCalls.push(rpc);
      if (rpc.method === "node_info") return reply({ result: { pubkey: NODE_PUB } });
      if (rpc.method === "new_invoice") return reply({ result: { invoice_address: "fibt1node" } });
      if (rpc.method === "get_invoice") return reply({ result: { status: h.invoiceStatus } });
      if (h.nodeReply[rpc.method]) return reply({ result: h.nodeReply[rpc.method] });
      return reply({ result: {} });
    }
    return reply({ error: `unexpected ${url}` }, 500);
  });
});

beforeEach(() => {
  h.cells.length = 0;
  h.txs.clear();
  h.sent.length = 0;
  h.submitted.length = 0;
  h.db.clear();
  h.posts.length = 0;
  h.paymentsBy = {};
  h.lspCalls.length = 0;
  h.events.length = 0;
  h.refuseAdd = {};
  h.bountyReply = null;
  h.nodeCalls.length = 0;
  h.nodeDown = false;
  h.waitFails.clear();
  h.invoiceStatus = undefined;
  h.nodeReply = {};
  h.lspInfoAt = {};
  h.gone.length = 0;
  delete (h.client as { findTransactionsByLock?: unknown }).findTransactionsByLock;
  h.opLsp = LSP;
  h.uniqueIds = false;
  h.lspInfo = lspInfo();
  h.sign = vi.fn(async () => ({ signature: "0x" }));
  h.signTx = vi.fn(async (tx: unknown) => tx);
  for (const k of [...h.mem.keys()]) h.mem.delete(k);
  h.mem.set(SEED_KEY, "0x" + "5a".repeat(32));
  game.resetFiber();
  useStore.getState().setProfile({ fiberNode: undefined, lang: "en" });
  useStore.getState().set({ op: null, history: [], result: null, market: { offers: [], status: {} } });
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const openTx = "0x" + "0a".repeat(32);
const RESULT = op("e5");
const SECRET = "7e".repeat(32);
const keys = fiber.bountyKeys(SECRET);
const sha256Text = (t: string) => hashPreimage("sha256", ccc.bytesFrom(t, "utf8"));
const posted = () => bountyPosts().map((p) => p.body as { receiver_id: string; auth_hash: string; bounty_token: string });
/** A run recorded on chain (closed), with `over` on its chain record. */
const closed = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    date: 1,
    hex: "",
    status: "cleared",
    fights_passed: 9,
    total_settlement: 0,
    embers: 0,
    debt: 0,
    state_hash: "",
    loadout: [],
    commission: null,
    payout: { kind: "none" },
    chain: { openTx, blockHash: "0x" + "bb".repeat(32), runData: "0x", closeTx: RESULT.txHash, result: { txHash: RESULT.txHash, index: 0, data: "0x01" }, payout: null, bountyToken: SECRET, ...over },
  }) as unknown as TapeRecord;
const seeded = (rec: TapeRecord) => {
  h.db.set("history", [rec]);
  useStore.getState().set({ history: [rec], result: rec });
};
/** Runs Record up to the close transaction (built, not sent), and returns it. */
async function recordUpToClose(rec: TapeRecord) {
  put({ lock: me, capacity: 1000n * CKB });
  put({ lock: me, type: chain.runType, capacity: 300n * CKB, data: "0x00", at: { txHash: openTx, index: 0 } });
  seeded(rec);
  let built: ccc.Transaction | undefined;
  const spy = vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockImplementation(async function (this: ccc.Transaction) {
    built = this;
    h.events.push("close-built");
    throw new Error("captured");
  } as never);
  try {
    await game.submitRecord(rec);
  } finally {
    spy.mockRestore();
  }
  return built!;
}

describe("bounty payment hashes pinned in the close", () => {
  it("control: the close's witness 0 is exactly bountyCommitment(secret), and its 8 hashes were registered at the LSP (this wallet's receiver, its own token) before the close was built", async () => {
    const close = await recordUpToClose(closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, bountyToken: undefined }));
    const secret = history()![0].chain!.bountyToken!;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const k = fiber.bountyKeys(secret);
    expect(ccc.WitnessArgs.fromBytes(close.witnesses[0]).outputType).toBe(fiber.bountyCommitment(secret));
    expect(fiber.bountyCommitment(secret)).toBe(ccc.hexFrom(ccc.bytesConcat(fiber.BOUNTY_TAG, k.tokenHash, ...k.hashes)));
    expect(k.hashes).toHaveLength(fiber.BOUNTY_HASHES);
    expect(new Set(k.hashes).size).toBe(fiber.BOUNTY_HASHES);
    const add = h.lspCalls.find((c) => c.method === "lsp_async_add_hashes")!;
    expect(add.params).toEqual({ receiver_id: "rid-l1", hashes: k.hashes });
    expect(h.events.indexOf("lsp_async_add_hashes")).toBeGreaterThanOrEqual(0);
    expect(h.events.indexOf("lsp_async_add_hashes")).toBeLessThan(h.events.indexOf("close-built"));
    // Each hash's preimage is kept in this wallet's records, for this run.
    const book = JSON.parse(h.mem.get(`embers.fiber.expect.${me.hash()}`)!);
    k.hashes.forEach((x, i) => expect(book[x]).toEqual({ bounty: openTx, preimage: k.preimages[i] }));
    for (let i = 0; i < k.hashes.length; i++) expect(hashPreimage("ckb_hash", k.preimages[i])).toBe(k.hashes[i]);
  });

  it("control: if the LSP cannot take the hashes before the close, the close still commits to them (the request registers them later)", async () => {
    h.refuseAdd = { "rid-l1": "the LSP is busy" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const close = await recordUpToClose(closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" } }));
    expect(ccc.WitnessArgs.fromBytes(close.witnesses[0]).outputType).toBe(fiber.bountyCommitment(SECRET));
    expect(warn.mock.calls.some((c) => /bounty hashes/.test(String(c[0])))).toBe(true);
  });

  it("refuses: the preimages do not follow from the token the operator is shown: the token is not the secret, and sha256(token) is the committed token hash", async () => {
    seeded(closed());
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    await game.requestBounty(closed());
    const [body] = posted();
    expect(body.bounty_token).toBe(keys.token);
    expect(body.bounty_token).not.toBe(SECRET);
    expect(body.bounty_token).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Text(body.bounty_token)).toBe(keys.tokenHash);
    // Nothing the operator holds (the token, its hash, the commitment) is a preimage of a committed hash.
    const known = [body.bounty_token, "0x" + body.bounty_token, keys.tokenHash, sha256Text(body.bounty_token)];
    for (const x of known) for (const hh of keys.hashes) expect(hashPreimage("ckb_hash", ccc.hexFrom(ccc.bytesFrom(x.startsWith("0x") ? x : "0x" + x)))).not.toBe(hh);
    expect(history()![0].chain!.bounty).toEqual({ paymentHash: keys.hashes[0], amount: (5n * EMB).toString() });
  });

  it("refuses: the operator naming a pool hash, or any hash the close did not commit to, gets nothing recorded: no bounty on the run, no amount expected for it", async () => {
    const r = (await game.connectFiber("user"))!;
    const pool = [...(r as unknown as { preimages: Map<string, string> }).preimages.keys()][0];
    for (const paymentHash of [pool, rand32()]) {
      seeded(closed());
      h.bountyReply = { paymentHash, amount: (5n * EMB).toString() };
      await game.requestBounty(closed());
      expect(history()![0].chain!.bounty).toBeUndefined();
      await expect(r.requestBounty({ ...RESULT, data: "0x01" }, openTx, SECRET)).rejects.toThrow(/did not commit to/);
      const book = JSON.parse(h.mem.get(`embers.fiber.expect.${me.hash()}`) ?? "{}");
      expect(book[paymentHash]).toBeUndefined();
      expect(() => r.expect(paymentHash, 5n * EMB)).toThrow(/did not commit to for a bounty/);
    }
    // Nor any committed hash at an amount once another was recorded for it.
    r.expect(keys.hashes[2], 5n * EMB);
    expect(() => r.expect(keys.hashes[2], 6n * EMB)).toThrow(/did not commit to for a bounty/);
  });

  it("control: after a reload (a new Receiver), a payment held on a committed hash is forwarded over path A with that hash's bounty preimage", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    seeded(closed());
    h.bountyReply = { paymentHash: keys.hashes[1], amount: (5n * EMB).toString() };
    await game.requestBounty(closed());
    expect(history()![0].chain!.bounty?.paymentHash).toBe(keys.hashes[1]);
    // A reload: nothing of the first Receiver is kept but what is stored.
    game.resetFiber();
    const r = (await game.connectFiber("user"))!;
    expect((r as unknown as { preimageOf: (x: string) => string | undefined }).preimageOf(keys.hashes[1])).toBe(keys.preimages[1]);
    h.paymentsBy = { "rid-node": [{ paymentHash: keys.hashes[1], amount: (5n * EMB).toString(), udt: plain(COIN), state: "HELD", createdAtMs: 0 }] };
    h.nodeCalls.length = 0;
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(h.nodeCalls.some((c) => c.method === "new_invoice")).toBe(true);
    });
    const inv = h.nodeCalls.find((c) => c.method === "new_invoice");
    expect((inv!.params as Record<string, string>[])[0].payment_preimage).toBe(keys.preimages[1]);
    expect(h.lspCalls.some((c) => c.method === "lsp_async_receive" && c.params.payment_hash === keys.hashes[1])).toBe(true);
  });

  it("control: if the current receiver's add_hashes is refused (the hashes are another receiver's) but a retired one at the same LSP took them, the bounty is asked for in that receiver's name", async () => {
    // A receiver with the player's node (rid-node) took the hashes; the node was then removed: rid-l1 is current.
    useStore.getState().setProfile({ fiberNode: NODE });
    const first = (await game.connectFiber("user"))!;
    expect(first.receiverId).toBe("rid-node");
    await first.holdBounty(SECRET, openTx);
    useStore.getState().setProfile({ fiberNode: undefined });
    game.resetFiber();
    const r = (await game.connectFiber("user"))!;
    expect(r.receiverId).toBe("rid-l1");
    const retired = (r as unknown as { others: fiber.Receiver[] }).others.find((o) => o.receiverId === "rid-node")!;
    expect(retired).toBeTruthy();
    h.refuseAdd = { "rid-l1": `payment hash already registered: ${keys.hashes[0]}` };
    seeded(closed());
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    await game.requestBounty(closed());
    const [body] = posted();
    expect(body.receiver_id).toBe("rid-node");
    expect(body.auth_hash).toBe(retired.authHash);
    expect(history()![0].chain!.bounty?.paymentHash).toBe(keys.hashes[0]);
  });

  it("refuses: if every receiver of this wallet at the LSP is refused (a stranger registered the hashes first), the player is told so and the operator is not asked", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    await game.connectFiber("user");
    useStore.getState().setProfile({ fiberNode: undefined });
    game.resetFiber();
    const r = (await game.connectFiber("user"))!;
    expect((r as unknown as { others: fiber.Receiver[] }).others.map((o) => o.receiverId)).toContain("rid-node");
    const taken = `payment hash already registered: ${keys.hashes[0]}`;
    h.refuseAdd = { "rid-l1": taken, "rid-node": taken };
    await expect(r.holdBounty(SECRET, openTx)).rejects.toThrow(/registered at the LSP by someone else/);
    seeded(closed());
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    const notify = vi.spyOn(useStore.getState(), "notify");
    await game.requestBounty(closed());
    expect(bountyPosts()).toHaveLength(0);
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/registered at the LSP by someone else/), "error");
    expect(history()![0].chain!.bounty).toBeUndefined();
  });
});
