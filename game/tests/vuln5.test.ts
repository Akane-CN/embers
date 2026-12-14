// Fifth adversarial round over the browser page, on what round 4 added: run records changed by key
// (editHistory / patchRecord / mergeRecord, the Web Lock and the history channel), chain.closeOf adopting a close
// found on chain, receivers kept across node changes, the L1-only fallback, the bounty token kept under its own
// key, sendSigned / inputGone, and the keyless claim. Same harness as vuln4.test.ts (a fake chain behind ccc's
// ClientPublicTestnet; operator, LSP and the player's node as a stubbed fetch; an in-memory IndexedDB behind
// persist.ts). Nothing reaches the network.
//
// "refuses: …" is an attack that holds (each was a "VULN: …" asserting the bad outcome, before its fix), with a
// control where it has one.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { KNOWN_DEPLOYMENTS } from "fiber-claim-cell/receiver";
import deployment from "../../contracts/deployments/testnet.json";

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
import * as Dc from "../src/chain/duelCodec";
import { DuelChain } from "../src/chain/duelTx";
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
const RECEIVERS_KEY = `embers.fiber.receivers.${me.hash()}`;
const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const rand32 = () => ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
let seq = 0;
function put(o: { lock: ccc.ScriptLike; type?: ccc.ScriptLike; capacity: bigint; data?: string; at?: { txHash: string; index: number } }) {
  const at = o.at ?? { txHash: "0x" + (++seq).toString(16).padStart(64, "0"), index: 0 };
  const cell = ccc.Cell.from({ outPoint: at, cellOutput: { lock: o.lock, type: o.type, capacity: o.capacity }, outputData: o.data ?? "0x" });
  (h.cells as ccc.Cell[]).push(cell);
  return cell;
}
const unput = (at: { txHash: string; index: number }) => {
  const i = (h.cells as ccc.Cell[]).findIndex((c) => c.outPoint.eq(ccc.OutPoint.from(at)));
  if (i >= 0) h.cells.splice(i, 1);
};
const sent = () => h.sent as ccc.Transaction[];
const mintLock = (t: number) => ccc.Script.from({ codeHash: deployment.mint.codeHash, hashType: "data2", args: deployment.tokens[t].mintLockArgs });
const history = () => h.db.get("history") as TapeRecord[] | undefined;
const bountyPosts = () => h.posts.filter((p) => p.path === "/api/bounty");
/** The receiver's own chain client (fiber.ts builds a real ccc client: its answers are set per test). */
const clientOf = (r: unknown) => (r as { client: { getTransaction: (hash: string) => Promise<unknown> } }).client;
const viewOf = (hash: string) => useStore.getState().fiber.bounties.find((b) => b.paymentHash === hash);
const claimCell = () => ({ txHash: op("c7").txHash, index: 0, receiverCapacity: (142n * CKB).toString(), expirySeconds: String(Math.floor(Date.now() / 1000) + 86400) });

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

/** Drives setTimeout-based waits (MINT_RETRY_MS, sendSigned's pause) with fake timers until `f` settles. */
async function drive<T>(f: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    const p = f();
    let done = false;
    let out: { ok: boolean; v?: T; e?: unknown } = { ok: false };
    p.then((v) => ((out = { ok: true, v }), (done = true)), (e) => ((out = { ok: false, e }), (done = true)));
    for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(chain.MINT_RETRY_MS / 4);
    if (!out.ok) throw out.e;
    return out.v as T;
  } finally {
    vi.useRealTimers();
  }
}

/** Replaces the fake chain's sendTransaction for the length of `f`. */
async function withSend<T>(send: (tx: ccc.Transaction, n: number) => string, f: () => Promise<T>): Promise<T> {
  const client = h.client as { sendTransaction: (tx: ccc.Transaction) => Promise<string> };
  const orig = client.sendTransaction;
  let n = 0;
  client.sendTransaction = async (tx) => {
    h.sent.push(tx);
    return send(tx, n++);
  };
  try {
    return await f();
  } finally {
    client.sendTransaction = orig;
  }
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
/** The run's bounty secret (the record's bountyToken field): the token it shows and the hashes it is paid on follow from it. */
const token = "7e".repeat(32);
const keys = fiber.bountyKeys(token);
const tokenKey = `embers.bountyToken.${openTx}`;
/** A run recorded on chain (closed under the keyless result lock), its reward claimed unless `over` says otherwise. */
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
    commission: { card: 0 },
    payout: { kind: "card", card: 0, tier: "full" },
    chain: { openTx, blockHash: "0x" + "bb".repeat(32), runData: "0x", closeTx: RESULT.txHash, claimTx: "0x" + "c1".repeat(32), result: { txHash: RESULT.txHash, index: 0, data: "0x01" }, payout: { token: 0, amount: "1" }, bountyToken: token, ...over },
  }) as unknown as TapeRecord;
const seeded = (rec: TapeRecord) => {
  h.db.set("history", [rec]);
  useStore.getState().set({ history: [rec], result: rec });
};
/** The close transaction on chain: spends `inputs`, makes this player's keyless result cell, carries the commitment `commit` (its bytes). */
function closeOnChain(o: { inputs: { txHash: string; index: number }[]; commit?: string; live?: boolean; lock?: ccc.Script }) {
  const output = ccc.CellOutput.from({ lock: o.lock ?? chain.resultLock(me.hash()), type: chain.runType, capacity: 400n * CKB });
  if (o.live !== false) put({ lock: output.lock, type: output.type, capacity: output.capacity, data: "0x01", at: RESULT });
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: op("99") }, ...o.inputs.map((i) => ({ previousOutput: i }))], outputs: [output], outputsData: ["0x01"] });
  if (o.commit) tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: o.commit }));
  h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: tx });
  return tx;
}

// ---------------------------------------------------------------------------- the bounty after it was sent

describe("a run's bounty once it was sent", () => {
  it("refuses: a bounty whose payment came back (FAILED: path B left unclaimed, no route) is asked for again: the new payment is expected and added to the run's list (merged as a union across tabs), and the run is done once one of them arrives; control: not asked again while the current one is on its way", async () => {
    // The run's first two committed hashes: the operator pays each payment of a bounty on the next one.
    const H = keys.hashes[0];
    const amount = (5n * EMB).toString();
    const rec = closed({ bounty: { paymentHash: H, amount } });
    seeded(rec);
    h.paymentsBy = { "rid-l1": [{ paymentHash: H, amount, udt: plain(COIN), state: "HELD", createdAtMs: 0 }] };
    const r = (await game.connectFiber("user"))!;
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(H)?.status).toBe("sending");
    });
    // Control: still on its way: "Collect" asks nothing.
    h.bountyReply = { paymentHash: keys.hashes[1], amount };
    await game.requestBounty(rec);
    expect(bountyPosts()).toHaveLength(0);
    // The LSP returned it to the operator, which records it FAILED and pays it again on a new invoice when asked.
    h.paymentsBy = { "rid-l1": [{ paymentHash: H, amount, udt: plain(COIN), state: "FAILED", createdAtMs: 0 }] };
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(H)?.status).toBe("returned");
    });
    const H2 = keys.hashes[1];
    h.bountyReply = { paymentHash: H2, amount };
    await game.requestBounty(rec);
    expect(bountyPosts()).toHaveLength(1);
    expect((bountyPosts()[0].body as { bounty_token: string }).bounty_token).toBe(keys.token);
    let saved = history()![0].chain!;
    expect(saved.bounty!.paymentHash).toBe(H2);
    expect(saved.bounties!.map((b) => b.paymentHash)).toEqual([H, H2]);
    // H2 is expected (recorded for this amount): another amount on it is refused.
    expect(() => r.expect(H2, 5n * EMB)).not.toThrow();
    expect(() => r.expect(H2, 6n * EMB)).toThrow(/did not commit to for a bounty/);
    // A tab that still has only the first payment writes the history whole: the next write keeps both.
    h.db.set("history", [rec]);
    await game.deleteTape("nothing");
    saved = history()![0].chain!;
    expect(saved.bounties!.map((b) => b.paymentHash)).toEqual([H, H2]);
    expect(saved.bounty!.paymentHash).toBe(H2);
    expect(game.pendingRecord(history()![0])).toBe(true);
    // H2 arrives on L1, by this page's own claim, committed: the run's bounty is done.
    const claimTx = rand32();
    h.mem.set("embers.fiber.claims.rid-l1", JSON.stringify({ [H2]: claimTx }));
    clientOf(r).getTransaction = async (x: string) => (x === claimTx ? { status: "committed" } : undefined);
    h.paymentsBy = {
      "rid-l1": [
        { paymentHash: H, amount, udt: plain(COIN), state: "FAILED", createdAtMs: 0 },
        { paymentHash: H2, amount, udt: plain(COIN), state: "CLAIMED", createdAtMs: 0, cell: claimCell() },
      ],
    };
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(history()![0].chain!.bountyDone).toBe(true);
    });
    expect(viewOf(H2)).toMatchObject({ status: "arrived", path: "B", tx: claimTx });
    expect(game.pendingRecord(history()![0])).toBe(false);
    await game.deleteTape("r1");
    expect(history()!.some((x) => x.id === "r1")).toBe(false);
  });

  it("refuses: the LSP's word 'SETTLED' (or 'CLAIMED') alone does not mark a bounty collected: the run keeps its token and its record; control: path A arrives once this page had its own node invoice the hash and the node reports it Paid", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const r = (await game.connectFiber("user"))!;
    expect(r.receiverId).toBe("rid-node");
    // One of the run's committed hashes (its preimage kept by this wallet), so that this page could forward it.
    const H = r.keepBounty(token, openTx).hashes[0];
    const amount = (5n * EMB).toString();
    seeded(closed({ bounty: { paymentHash: H, amount } }));
    h.db.set(tokenKey, token);
    r.expect(H, 5n * EMB);
    const pay = (state: string, cell?: unknown) => ({ "rid-node": [{ paymentHash: H, amount, udt: plain(COIN), state, createdAtMs: 0, ...(cell ? { cell } : {}) }] });
    // Neither forwarded (path A) nor claimed by this page (path B). The LSP just reports the payment settled.
    h.paymentsBy = pay("SETTLED");
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(H)).toMatchObject({ status: "unconfirmed", path: "A" });
    });
    // ... or claimed on L1, by no claim of this page's.
    h.paymentsBy = pay("CLAIMED", claimCell());
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(H)).toMatchObject({ status: "unconfirmed", path: "B" });
    });
    expect(history()![0].chain!.bountyDone).toBeUndefined();
    expect(h.db.get(tokenKey)).toBe(token);
    expect(game.pendingRecord(history()![0])).toBe(true);
    await game.deleteTape("r1");
    expect(history()!.some((x) => x.id === "r1")).toBe(true);
    // Control: held, the page has its node invoice the hash and hands that to the LSP (path A).
    h.paymentsBy = pay("HELD");
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(h.lspCalls.some((c) => c.method === "lsp_async_receive")).toBe(true);
    });
    expect(h.nodeCalls.some((c) => c.method === "new_invoice")).toBe(true);
    // Settled, says the LSP; the node does not report its invoice paid yet: on its way, not arrived.
    h.paymentsBy = pay("SETTLED");
    h.invoiceStatus = "Open";
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(H)).toMatchObject({ status: "forwarding", path: "A" });
    });
    expect(history()![0].chain!.bountyDone).toBeUndefined();
    // The node reports it Paid: arrived; the token is let go and the record may go.
    h.invoiceStatus = "Paid";
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(history()![0].chain!.bountyDone).toBe(true);
    });
    expect(viewOf(H)).toMatchObject({ status: "arrived", path: "A" });
    expect(h.nodeCalls.some((c) => c.method === "get_invoice" && (c.params as { payment_hash: string }[])[0].payment_hash === H)).toBe(true);
    expect(h.db.has(tokenKey)).toBe(false);
    await game.deleteTape("r1");
    expect(history()!.some((x) => x.id === "r1")).toBe(false);
  });
});

// ---------------------------------------------------------------------------- the keyless claim, once spent

describe("the keyless claim of a recorded run", () => {
  it("refuses: a keyless result a stranger claimed first (anyone may: no signature, and the lock pays only the player) is recorded as claimed: nothing sent, nothing signed, and the record is no longer stuck; with the indexer, the stranger's claim is the one stored", async () => {
    // (No bounty token here: a run with a bounty still to ask for is kept for that reason alone.)
    const rec = closed({ claimTx: undefined, bountyToken: undefined });
    seeded(rec);
    closeOnChain({ inputs: [{ txHash: openTx, index: 0 }], live: false }); // the result cell is spent already
    put({ lock: mintLock(0), capacity: 200n * CKB });
    await withSend(
      () => {
        throw new Error("TransactionFailedToResolve: Resolve failed Dead(OutPoint(0x" + RESULT.txHash.slice(2) + "00000000))");
      },
      () => game.submitRecord(rec),
    );
    expect(sent()).toHaveLength(0);
    expect(h.signTx).not.toHaveBeenCalled();
    expect(useStore.getState().op?.error).toBeUndefined();
    // No indexer here: the close (whose output was spent) stands for the claim.
    expect(history()![0].chain!.claimTx).toBe(RESULT.txHash);
    expect(game.pendingRecord(history()![0])).toBe(false);
    await game.deleteTape("r1");
    expect(history()!.some((x) => x.id === "r1")).toBe(false);
    // With the indexer: the transaction that spent the result cell is found and stored.
    const theirs = ccc.Transaction.from({ inputs: [{ previousOutput: RESULT }], outputs: [{ lock: me, capacity: 399n * CKB }], outputsData: ["0x"] });
    h.txs.set(theirs.hash(), { status: "committed", blockNumber: 101n, transaction: theirs });
    const decoy = ccc.Transaction.from({ inputs: [{ previousOutput: op("44") }] });
    h.txs.set(decoy.hash(), { status: "committed", blockNumber: 101n, transaction: decoy });
    (h.client as { findTransactionsByLock?: unknown }).findTransactionsByLock = async function* (lock: ccc.Script) {
      expect(lock.eq(chain.resultLock(me.hash()))).toBe(true);
      yield { txHash: decoy.hash(), isInput: true }; // spends something else under that lock: not this cell's claim
      yield { txHash: RESULT.txHash, isInput: false };
      yield { txHash: theirs.hash(), isInput: true };
    };
    seeded(closed({ claimTx: undefined }));
    await game.submitRecord(closed({ claimTx: undefined }));
    expect(history()![0].chain!.claimTx).toBe(theirs.hash());
    expect(sent()).toHaveLength(0);
  });

  it("refuses: the same in the signed claim (a result under the player's own lock, spent from another device) and when the result goes while a claim is retried; control: a live result is claimed as before", async () => {
    // Under the player's own lock only the player can spend it: spent and its close committed, it was claimed.
    const RES = op("e7");
    const close = ccc.Transaction.from({ inputs: [{ previousOutput: op("98") }], outputs: [{ lock: me, type: chain.runType, capacity: 400n * CKB }], outputsData: ["0x01"] });
    h.txs.set(RES.txHash, { status: "committed", blockNumber: 100n, transaction: close });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    put({ lock: me, capacity: 1000n * CKB });
    await expect(chain.claim({ txHash: RES.txHash, index: 0, data: "0x01" }, 0, 1n, () => undefined)).resolves.toEqual({ claimTx: RES.txHash });
    expect(h.signTx).not.toHaveBeenCalled();
    // A close not committed (yet) is not taken for a claim: the claim is built, signed and sent.
    h.txs.set(RES.txHash, { status: "pending", transaction: close });
    put({ lock: me, type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RES });
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
    vi.spyOn(ccc.Transaction.prototype, "completeFeeBy").mockResolvedValue([0, false] as never);
    await chain.claim({ txHash: RES.txHash, index: 0, data: "0x01" }, 0, 1n, () => undefined);
    expect(h.signTx).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(1);
    // Keyless, the result taken while this page's claim was refused (a stranger's claim went first): claimed.
    const rec = closed({ claimTx: undefined });
    seeded(rec);
    closeOnChain({ inputs: [{ txHash: openTx, index: 0 }] });
    h.sent.length = 0;
    await withSend(
      () => {
        unput(RESULT);
        throw new Error("TransactionFailedToResolve: Resolve failed Dead(OutPoint(0x" + RESULT.txHash.slice(2) + "00000000))");
      },
      () => game.submitRecord(rec),
    );
    expect(sent()).toHaveLength(1);
    expect(history()![0].chain!.claimTx).toBe(RESULT.txHash);
  });

  it("refuses: the page's RPC clients have no fallback nodes (as the LSP and operator, R4-P2): a lagging fallback cannot answer for the primary; and a claim the primary took (its answer lost) reads as claimed at the next Record, with no second claim", async () => {
    // What chain.ts builds: ccc's public testnet client with { fallbacks: [] }, one transport (ccc's default has several).
    expect(h.clientConfigs).toContainEqual({ fallbacks: [] });
    // ccc itself, not this file's mock of it (which swaps the client for the test's).
    const real = (await vi.importActual<typeof import("@ckb-ccc/core")>("@ckb-ccc/core")).ccc;
    const one = new real.ClientPublicTestnet({ fallbacks: [] }) as unknown as { requestor: { transport: { transports?: unknown[] } } };
    expect(one.requestor.transport.transports?.length ?? 1).toBe(1);
    const dflt = new real.ClientPublicTestnet() as unknown as { requestor: { transport: { transports?: unknown[] } } };
    expect(dflt.requestor.transport.transports!.length).toBeGreaterThan(1);
    // The receiver's own client (fiber.ts, made by chain/rpc.ts; offline in unit tests, so the real factory is read).
    const rpc = await vi.importActual<typeof import("../src/chain/rpc")>("../src/chain/rpc");
    const own = rpc.receiverClient() as unknown as { requestor: { transport: { transports?: unknown[] } } };
    expect(own.requestor.transport.transports?.length ?? 1).toBe(1);
    const relayed = rpc.receiverClient("http://127.0.0.1:18114/") as unknown as { requestor: { transport: { transports?: unknown[] } } };
    expect(relayed.requestor.transport.transports?.length ?? 1).toBe(1);
    // The claim committed (from a send whose answer was lost): the next Record sends nothing and records it.
    const rec = closed({ claimTx: undefined, bountyToken: undefined });
    seeded(rec);
    closeOnChain({ inputs: [{ txHash: openTx, index: 0 }], live: false });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    await game.submitRecord(rec);
    expect(sent()).toHaveLength(0);
    expect(history()![0].chain!.claimTx).toBe(RESULT.txHash);
    expect(game.pendingRecord(history()![0])).toBe(false);
  });
});

// ---------------------------------------------------------------------------- closeOf

describe("chain.closeOf: a close found on chain", () => {
  const unrecorded = (over: Record<string, unknown> = {}) => closed({ closeTx: undefined, claimTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, ...over });

  it("refuses: a committed transaction that makes this player's result with this tape's data, but does not spend the run cell, is not taken as the close (nothing signed, nothing adopted)", async () => {
    const rec = unrecorded();
    seeded(rec);
    put({ lock: me, capacity: 1000n * CKB });
    // The run cell is spent (not live). The planted transaction spends something else.
    closeOnChain({ inputs: [op("31")], commit: fiber.bountyCommitment(token) });
    await game.submitRecord(rec);
    expect(h.signTx).not.toHaveBeenCalled();
    expect(useStore.getState().op?.error).toMatch(/Nothing was signed/);
    expect(history()![0].chain!.closeTx).toBeUndefined();
  });

  it("refuses: one under the player's lock but another tape's result data, or a pending (not committed) one, is not taken either", async () => {
    const rec = unrecorded();
    seeded(rec);
    const tx = closeOnChain({ inputs: [{ txHash: openTx, index: 0 }] });
    h.txs.set(RESULT.txHash, { status: "pending", transaction: tx });
    await game.submitRecord(rec);
    expect(history()![0].chain!.closeTx).toBeUndefined();
    const other = unrecorded({ result: { txHash: "", index: 0, data: "0x0102" } });
    seeded(other);
    h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: tx });
    await game.submitRecord(other);
    expect(history()![0].chain!.closeTx).toBeUndefined();
    expect(h.signTx).not.toHaveBeenCalled();
  });

  it("refuses: a close that spent the run cell (only this player's signature can) but commits to another token is adopted without signing again; the record keeps its own token, not the one the close names", async () => {
    const rec = unrecorded();
    seeded(rec);
    const otherToken = "3c".repeat(32);
    closeOnChain({ inputs: [{ txHash: openTx, index: 0 }], commit: fiber.bountyCommitment(otherToken) });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await game.submitRecord(rec);
    expect(h.signTx).not.toHaveBeenCalled();
    expect(history()![0].chain!.closeTx).toBe(RESULT.txHash);
    expect(history()![0].chain!.bountyToken).toBe(token);
    expect(warn.mock.calls.some((c) => /does not commit to this run's bounty secret/.test(String(c[0])))).toBe(true);
  });
});

// ---------------------------------------------------------------------------- history records and the lock

describe("history records: crafted, stale, and the cross-tab lock", () => {
  it("refuses: crafted stored history (null, numbers, strings, a chain that is a string, a numeric openTx, odd dates) neither crashes a write nor drops the good record; a malformed token under its own key is ignored", async () => {
    const good = closed({ bountyToken: undefined });
    h.db.set("history", [null, 5, "x", { id: "c", chain: "str" }, { id: "d", chain: { openTx: 5 } }, { id: "e", date: "zz", chain: null }, good]);
    h.db.set(tokenKey, "not-a-token");
    useStore.getState().set({ history: [] });
    await game.deleteTape("nothing");
    expect(history()!.some((r) => r && r.id === "r1")).toBe(true);
    h.db.set("history", { not: "an array" });
    await game.deleteTape("nothing");
    expect(Array.isArray(history())).toBe(true);
    // The malformed secret is not used: a record with none asks for nothing (its close commits to no hash this
    // device could be paid on).
    h.db.set("history", [good]);
    useStore.getState().set({ history: [good] });
    h.bountyReply = { paymentHash: keys.hashes[0], amount: "1" };
    await game.requestBounty(good);
    expect(bountyPosts()).toHaveLength(0);
    expect(h.lspCalls.some((c) => c.method === "lsp_async_add_hashes" && JSON.stringify(c.params).includes("not-a-token"))).toBe(false);
  });

  it("refuses: an older page in another tab that writes the history whole (erasing the close and the token in storage) is undone by this tab's next write: what this tab knows of each record is merged back", async () => {
    const fresh = closed({ claimTx: undefined });
    const stale = { ...fresh, chain: { ...fresh.chain!, closeTx: undefined, bountyToken: undefined, result: { txHash: "", index: 0, data: "0x01" } } } as TapeRecord;
    const other = { ...fresh, id: "r2", date: 2, chain: undefined } as TapeRecord;
    h.db.set("history", [stale, other]);
    useStore.getState().set({ history: [fresh, other] });
    await game.deleteTape("r2");
    const saved = history()!.find((r) => r.id === "r1")!.chain!;
    expect(saved.closeTx).toBe(RESULT.txHash);
    expect(saved.bountyToken).toBe(token);
    expect(saved.result!.txHash).toBe(RESULT.txHash);
  });

  it("refuses: a Web Lock request that fails once (another tab's lock aborted) does not wedge the history queue: the next change goes through, under the lock named embers.history", async () => {
    const names: string[] = [];
    let n = 0;
    const locks = {
      request: async (name: string, cb: () => Promise<unknown>) => {
        names.push(name);
        if (n++ === 0) throw new DOMException("aborted", "AbortError");
        return cb();
      },
    };
    const prev = globalThis.navigator;
    vi.stubGlobal("navigator", { locks });
    try {
      const rec = closed();
      const other = { ...rec, id: "r2", date: 2, chain: undefined } as TapeRecord;
      h.db.set("history", [rec, other]);
      useStore.getState().set({ history: [rec, other] });
      await expect(game.deleteTape("r2")).rejects.toThrow(/aborted/);
      await game.deleteTape("r2");
      expect(history()!.map((r) => r.id)).toEqual(["r1"]);
      expect(names).toEqual(["embers.history", "embers.history"]);
    } finally {
      vi.stubGlobal("navigator", prev);
    }
  });

  it("refuses: 'Erase local save' keeps the runs that still have something to collect (a reward to claim, a bounty token in the record or only under its own key), and changes the history under the lock; control: the rest goes, with the profile and the run in progress", async () => {
    const names: string[] = [];
    const prev = globalThis.navigator;
    vi.stubGlobal("navigator", { locks: { request: async (name: string, cb: () => Promise<unknown>) => (names.push(name), cb()) } });
    try {
      const toClaim = closed({ claimTx: undefined, bounty: undefined });
      const open2 = "0x" + "0b".repeat(32);
      const tokenOnly = closed({ openTx: open2, bountyToken: undefined });
      tokenOnly.id = "r2";
      const open3 = "0x" + "0c".repeat(32);
      const done = closed({ openTx: open3, bounty: { paymentHash: rand32(), amount: "1" }, bountyDone: true });
      done.id = "r3";
      const practice = { ...closed(), id: "p1", date: 5, chain: undefined } as TapeRecord;
      seeded(toClaim);
      h.db.set("history", [toClaim, tokenOnly, done, practice]);
      useStore.getState().set({ history: [toClaim, tokenOnly, done, practice] });
      h.db.set(tokenKey, token);
      h.db.set(`embers.bountyToken.${open2}`, "3c".repeat(32));
      h.db.set("profile", { lang: "en", shards: 9 });
      h.db.set("current", { hex: "" });
      expect(game.keptOnErase()).toBe(1); // what the confirm text counts from the records alone (the token-only one is found on erase)
      await game.eraseSave();
      expect(h.db.has("profile")).toBe(false);
      expect(h.db.has("current")).toBe(false);
      expect(history()!.map((x) => x.id).sort()).toEqual(["r1", "r2"]);
      expect(useStore.getState().history.map((x) => x.id).sort()).toEqual(["r1", "r2"]);
      // The tokens are still named by their runs: their bounties can still be asked for.
      expect(h.db.get(tokenKey)).toBe(token);
      expect(names).toEqual(["embers.history"]);
    } finally {
      vi.stubGlobal("navigator", prev);
    }
  });
});

// ---------------------------------------------------------------------------- receivers

describe("receivers kept across node and LSP changes, and the L1-only fallback", () => {
  it("refuses: an LSP that reports another node key at each registration does not make the page keep (and poll) one more receiver each time: at most MAX_RECEIVERS are kept, the quiet ones go first, a quiet one is forgotten after a while, and earlier receivers are polled once a minute; control: one with a payment on its way is never dropped", async () => {
    h.uniqueIds = true;
    const key = (i: number) => "02" + (i + 1).toString(16).padStart(2, "0").repeat(32);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      h.lspInfo = lspInfo({ nodePubkey: key(i) });
      game.resetFiber();
      const r = (await game.connectFiber("user"))!;
      ids.push(r.receiverId);
      // The first one has a payment on its way (held at the LSP): it is never quiet.
      if (i === 0) h.paymentsBy = { [r.receiverId]: [{ paymentHash: rand32(), amount: "1", udt: plain(COIN), state: "HELD", createdAtMs: 0 }] };
      await flush(30); // the poll that connecting starts
    }
    const stored = () => Object.values(JSON.parse(h.mem.get(RECEIVERS_KEY)!) as Record<string, { id: string; quietSinceMs?: number }>);
    expect(stored()).toHaveLength(fiber.MAX_RECEIVERS);
    expect(stored().map((e) => e.id)).toContain(ids[0]);
    expect(stored().map((e) => e.id)).toContain(ids[11]);
    expect(stored().find((e) => e.id === ids[0])!.quietSinceMs).toBeUndefined();
    // Earlier receivers were polled when this one opened; within the minute only the current one is.
    h.lspCalls.length = 0;
    await game.pollFiber();
    await game.pollFiber();
    expect(new Set(h.lspCalls.filter((c) => c.method === "lsp_async_list_payments").map((c) => c.params.receiver_id))).toEqual(new Set([ids[11]]));
    // A minute later, all of them again.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + fiber.RETIRED_POLL_MS + 1000);
    h.lspCalls.length = 0;
    await game.pollFiber();
    expect(new Set(h.lspCalls.filter((c) => c.method === "lsp_async_list_payments").map((c) => c.params.receiver_id)).size).toBe(fiber.MAX_RECEIVERS);
    // A week on, the quiet ones are forgotten at the next registration; the one with a payment on its way stays.
    vi.spyOn(Date, "now").mockReturnValue(now + fiber.RECEIVER_QUIET_MS + 60_000);
    h.lspInfo = lspInfo({ nodePubkey: key(20) });
    game.resetFiber();
    const last = (await game.connectFiber("user"))!;
    expect(stored().map((e) => e.id).sort()).toEqual([ids[0], last.receiverId].sort());
  });

  it("refuses: an operator that names another LSP URL does not drop the receivers at the old one: each is followed at its own LSP, on that LSP's terms (checked as the current one's); a sale's payment waiting there is still seen; control: an old LSP that no longer passes the checks is not followed", async () => {
    const r1 = (await game.connectFiber("user"))!;
    const { paymentHash } = await r1.requestOwnInvoice(300n * EMB, "Embers card L1 s1", COIN, op("0f"));
    h.paymentsBy = { "rid-l1": [{ paymentHash, amount: (300n * EMB).toString(), udt: plain(COIN), state: "CELL_LIVE", createdAtMs: 0 }] };
    h.opLsp = LSP2;
    game.resetFiber();
    const r2 = (await game.connectFiber("user"))!;
    // The new LSP gave the same receiver id: both are kept, apart.
    expect(r2.receiverId).toBe("rid-l1");
    expect(r2.lspUrl).toBe(LSP2);
    expect(Object.keys(JSON.parse(h.mem.get(RECEIVERS_KEY)!)).sort()).toEqual(["rid-l1", `rid-l1@${LSP2}`]);
    expect(h.lspCalls.some((c) => c.url === LSP && c.method === "lsp_async_get_info")).toBe(true);
    h.lspCalls.length = 0;
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(viewOf(paymentHash)).toBeTruthy();
    });
    expect(h.lspCalls.some((c) => c.url === LSP && c.method === "lsp_async_list_payments" && c.params.receiver_id === "rid-l1")).toBe(true);
    expect(h.lspCalls.some((c) => c.url === LSP2 && c.method === "lsp_async_list_payments")).toBe(true);
    const old = (r2 as unknown as { others: fiber.Receiver[] }).others;
    expect(old.map((o) => o.lspUrl)).toEqual([LSP]);
    // Control: the old LSP now says it is on mainnet: it is not followed (nothing is asked of it).
    h.lspInfoAt = { [LSP]: lspInfo({ network: "mainnet" }) };
    game.resetFiber();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r3 = (await game.connectFiber("user"))!;
    expect((r3 as unknown as { others: fiber.Receiver[] }).others).toHaveLength(0);
    expect(warn.mock.calls.some((c) => String(c[0]).includes(LSP))).toBe(true);
  });

  it("refuses: a node that did not answer at connect is asked again once a minute: when it answers, the receiver opens again with it, and a payment held for path A is forwarded; the player's own click asks at once", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const r1 = (await game.connectFiber("user"))!;
    expect(r1.receiverId).toBe("rid-node");
    const H = r1.keepBounty(token, openTx).hashes[0];
    r1.expect(H, 5n * EMB);
    const held = [{ paymentHash: H, amount: (5n * EMB).toString(), udt: plain(COIN), state: "HELD", createdAtMs: 0 }];
    h.paymentsBy = { "rid-node": held };
    // A reload while the node does not answer: the L1-only receiver opens; the node's receiver is followed, retired.
    game.resetFiber();
    h.nodeDown = true;
    const r2 = (await game.connectFiber("never"))!;
    expect(r2.receiverId).toBe("rid-l1");
    h.nodeDown = false;
    h.lspCalls.length = 0;
    h.nodeCalls.length = 0;
    await flush();
    await game.pollFiber();
    // Within the minute: not asked again.
    expect(h.nodeCalls.some((c) => c.method === "node_info")).toBe(false);
    expect(useStore.getState().fiber.receiverId).toBe("rid-l1");
    // A minute on, the next poll asks; it answers: the receiver is opened again with the node, and the held payment forwarded.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + game.NODE_RECHECK_MS + 1000);
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(h.lspCalls.some((c) => c.method === "lsp_async_receive" && c.params.receiver_id === "rid-node")).toBe(true);
    });
    expect(h.nodeCalls.some((c) => c.method === "node_info")).toBe(true);
    expect(h.nodeCalls.some((c) => c.method === "new_invoice")).toBe(true);
    expect(useStore.getState().fiber).toMatchObject({ receiverId: "rid-node", node: NODE_PUB, warning: undefined });
    expect((await game.connectFiber("user"))!.receiverId).toBe("rid-node");
    // The player's own click asks at once (no minute's wait).
    vi.restoreAllMocks();
    game.resetFiber();
    h.nodeDown = true;
    expect((await game.connectFiber("never"))!.receiverId).toBe("rid-l1");
    h.nodeDown = false;
    expect((await game.connectFiber("user"))!.receiverId).toBe("rid-node");
  });

  it("refuses: an earlier receiver registered with the player's node as it is now (another LSP key) is given the node: a payment held for it is forwarded (path A); control: an earlier L1-only one is not", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    h.uniqueIds = true;
    const K1 = "02" + "11".repeat(32);
    h.lspInfo = lspInfo({ nodePubkey: K1 });
    const r1 = (await game.connectFiber("user"))!;
    const H = r1.keepBounty(token, openTx).hashes[0];
    r1.expect(H, 5n * EMB);
    // An L1-only receiver at K1 as well (registered while there was no node).
    useStore.getState().setProfile({ fiberNode: undefined });
    game.resetFiber();
    const l1 = (await game.connectFiber("user"))!;
    expect(l1.node).toBeUndefined();
    // The LSP's key changes: a new receiver; the two at K1 are followed, retired.
    useStore.getState().setProfile({ fiberNode: NODE });
    h.lspInfo = lspInfo({ nodePubkey: "02" + "22".repeat(32) });
    game.resetFiber();
    h.paymentsBy = { [r1.receiverId]: [{ paymentHash: H, amount: (5n * EMB).toString(), udt: plain(COIN), state: "HELD", createdAtMs: 0 }] };
    h.lspCalls.length = 0;
    const r3 = (await game.connectFiber("user"))!;
    expect(r3.receiverId).not.toBe(r1.receiverId);
    const others = (r3 as unknown as { others: fiber.Receiver[] }).others;
    expect(others.find((o) => o.receiverId === r1.receiverId)!.node).toEqual({ url: NODE, pubkey: NODE_PUB });
    expect(others.find((o) => o.receiverId === l1.receiverId)!.node).toBeUndefined();
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(h.lspCalls.some((c) => c.method === "lsp_async_receive" && c.params.receiver_id === r1.receiverId)).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------- sendSigned and inputGone

describe("sendSigned and the input-gone retry", () => {
  const RES = op("e6");
  const signedResult = () => {
    put({ lock: me, type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RES });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    put({ lock: me, capacity: 1000n * CKB });
    vi.spyOn(ccc.Transaction.prototype, "completeFeeBy").mockResolvedValue([0, false] as never);
    return { txHash: RES.txHash, index: 0, data: "0x01" };
  };

  it("refuses: an RPC that never answers is sent the same signed claim at most three times, then given up: one prompt, no rebuild", async () => {
    const res = signedResult();
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
    await expect(
      withSend(
        () => {
          throw new TypeError("Failed to fetch");
        },
        () => drive(() => chain.claim(res, 0, 1n, () => undefined)),
      ),
    ).rejects.toThrow(/Failed to fetch/);
    expect(h.signTx).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(3);
    expect(new Set(sent().map((t) => t.hash())).size).toBe(1);
  });

  it("refuses: the node's words in an error raised before signing (an indexer's 'Unknown(OutPoint)' while building) are not a refusal after sending: no retry, no prompt", async () => {
    const res = signedResult();
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockRejectedValue(new Error("Resolve failed Unknown(OutPoint(0x" + "55".repeat(32) + "00000000))") as never);
    await expect(drive(() => chain.claim(res, 0, 1n, () => undefined))).rejects.toThrow(/Unknown\(OutPoint/);
    expect(h.signTx).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(0);
    expect(chain.inputGone(new Error("Dead(OutPoint"))).toBe(false);
    expect(chain.inputGone(new chain.SendRefused("Dead(OutPoint"))).toBe(true);
  });

  it("refuses: a duplicate in the pool counts as sent: the same transaction, no rebuild, no second prompt", async () => {
    const res = signedResult();
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
    const tx = ccc.Transaction.from({});
    await expect(
      withSend(
        () => {
          throw new Error("PoolRejectedDuplicatedTransaction");
        },
        () => chain.sendSigned(tx),
      ),
    ).resolves.toBe(tx.hash());
    expect(res).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------- duel V2: the offer cell's size

describe("duels: the offer cell is sized for the match", () => {
  const amount16 = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
  const a = secp("a7");
  /** The duel cell's capacity once it holds a match: 8 + lock (65) + type (32 + 1 + typeArgs + 36) + MATCH_LEN bytes. */
  const matchCap = BigInt(8 + 65 + 33 + (ccc.bytesFrom(deployment.duel!.typeArgs).length + 36) + Dc.MATCH_LEN) * CKB;

  it("refuses: an offer whose duel cell holds only the offer's data (the accepter would have to add CKB to it, which the redeployed script refuses); the offer cell is sized for the match from the start", async () => {
    const dch = new DuelChain(h.client as ccc.Client, deployment as never);
    put({ lock: me, type: dch.tokenType(6), capacity: 142n * CKB, data: amount16(3n) });
    const tx = await dch.offer(me, { stake: { token: 6, amount: 1n }, loadout: [], ask: { token: 6, amount: 1n }, commitWindow: 900, revealWindow: 900 });
    const out = tx.outputs[0];
    expect(Dc.decode(tx.outputsData[0])!.matched).toBe(false);
    expect((ccc.bytesFrom(tx.outputsData[0]).length)).toBe(Dc.MATCH_LEN - 172);
    expect(out.capacity).toBe(matchCap);
    expect(out.capacity).toBe(dch.duelCapacity(out.type!));
    // More than the offer's own data needs: by exactly the match's extra 172 bytes.
    expect(out.capacity - BigInt(out.occupiedSize + ccc.bytesFrom(tx.outputsData[0]).length) * CKB).toBe(172n * CKB);
  });

  it("refuses: accepting an offer cell too small to hold the match (one an older page made); control: one sized for the match is accepted, and the match keeps its capacity exactly (B adds nothing)", async () => {
    const accept = async (capacity: bigint) => {
      h.cells.length = 0;
      h.gone.length = 0;
      const dch = new DuelChain(h.client as ccc.Client, deployment as never);
      const type = dch.duelType(op("01"));
      const offer = Dc.newOffer({ rulesVersion: deployment.rulesVersion, commitWindow: 900, revealWindow: 900, a: { lockHash: a.hash(), token: 6, amount: 1n, loadout: [] }, b: { token: 6, amount: 1n } });
      const cell = put({ lock: dch.duelLock(), type, capacity, data: Dc.encode(offer) });
      // A's stake cell, made by a transaction that spent a cell of A's (that is how A's lock is found).
      const spent = ccc.Cell.from({ outPoint: op("a5"), cellOutput: { lock: a, capacity: 1000n * CKB }, outputData: "0x" });
      h.gone.push(spent);
      put({ lock: dch.stakeLock(a.hash(), type.hash()), type: dch.tokenType(6), capacity: 186n * CKB, data: amount16(1n), at: op("a6") });
      h.txs.set(op("a6").txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: spent.outPoint }] }) });
      put({ lock: me, type: dch.tokenType(6), capacity: 142n * CKB, data: amount16(3n) });
      return dch.accept(me, { cell, duel: offer }, []);
    };
    const offerSized = BigInt(8 + 65 + 33 + (ccc.bytesFrom(deployment.duel!.typeArgs).length + 36) + Dc.MATCH_LEN - 172) * CKB;
    await expect(accept(offerSized)).rejects.toThrow(/too small to hold the match/);
    await expect(accept(matchCap - 1n)).rejects.toThrow(/too small to hold the match/);
    const tx = await accept(matchCap);
    expect(Dc.decode(tx.outputsData[0])!.matched).toBe(true);
    expect(ccc.bytesFrom(tx.outputsData[0]).length).toBe(Dc.MATCH_LEN);
    expect(tx.outputs[0].capacity).toBe(matchCap);
    // A larger deposit is kept as it is, too.
    expect((await accept(matchCap + 5n * CKB)).outputs[0].capacity).toBe(matchCap + 5n * CKB);
  });
});

// ---------------------------------------------------------------------------- the buy book, written from a stale copy

describe("market: a trade's record written from an older copy", () => {
  it("refuses: payAndClaim's writes merge by key with the record as stored: another tab's claim (claimTx, paid, sending) is neither erased nor sent again; control: the node's own Failed is the one thing that takes 'paid' off", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const buyKey = `embers.market.buy.${me.hash()}`;
    const X = op("0f");
    const seller = secp("5e");
    const P = rand32();
    const C = rand32();
    const base = { id: "t1", l1: X, token: 0, amount: "1", price: (300n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, takenAtMs: Date.now(), lock: op("1c"), invoice: "fibt1lsp", paymentHash: P, paid: true, sending: true };
    h.mem.set(buyKey, JSON.stringify({ [`${X.txHash}:0`]: base }));
    h.nodeReply = { get_payment: { status: "Success", payment_preimage: "0x" + "77".repeat(32) } };
    // The tick reads the book; meanwhile another tab claims the card and records it (claimTx), then this page goes on.
    const signer = h.signer as { getRecommendedAddressObj: () => Promise<unknown> };
    const orig = signer.getRecommendedAddressObj;
    let calls = 0;
    signer.getRecommendedAddressObj = async () => {
      if (++calls === 2) h.mem.set(buyKey, JSON.stringify({ [`${X.txHash}:0`]: { ...base, claimTx: C } }));
      return orig();
    };
    try {
      await game.marketTick();
      await vi.waitFor(() => expect(JSON.parse(h.mem.get(buyKey)!)[`${X.txHash}:0`].done).toBe(true));
    } finally {
      signer.getRecommendedAddressObj = orig;
    }
    const rec = JSON.parse(h.mem.get(buyKey)!)[`${X.txHash}:0`];
    expect(rec).toMatchObject({ claimTx: C, paid: true, sending: true, done: true });
    // The claim the other tab sent is the one reported: no second claim was built or sent.
    expect(sent()).toHaveLength(0);
    expect(h.posts.find((p) => p.path === "/api/market/offers/t1/done")?.body).toEqual({ claim_tx: C });
    // Control: the node reports the payment Failed: 'paid' goes (to be paid again); 'sending' and the rest stay.
    h.mem.set(buyKey, JSON.stringify({ [`${X.txHash}:0`]: { ...base } }));
    h.nodeReply = { get_payment: { status: "Failed", failed_error: "no route" } };
    await game.marketTick();
    await vi.waitFor(() => expect(JSON.parse(h.mem.get(buyKey)!)[`${X.txHash}:0`].paid).toBe(false));
    expect(JSON.parse(h.mem.get(buyKey)!)[`${X.txHash}:0`]).toMatchObject({ sending: true, paymentHash: P, lock: op("1c") });
  });
});

describe("reading the wallet: one query for every card and shard", () => {
  it("control: each token is counted by its own type from one xUDT query; another xUDT (the coin) counts for none of them", async () => {
    const amount16 = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
    put({ lock: me, type: chain.tokenType(0), capacity: 142n * CKB, data: amount16(2n) });
    put({ lock: me, type: chain.tokenType(0), capacity: 142n * CKB, data: amount16(1n) });
    put({ lock: me, type: chain.tokenType(6), capacity: 142n * CKB, data: amount16(5n) });
    put({ lock: me, type: { ...chain.tokenType(0), args: "0x" + "ee".repeat(32) }, capacity: 142n * CKB, data: amount16(999n) });
    const client = h.client as { findCellsByLock: (...a: unknown[]) => AsyncGenerator<unknown> };
    const orig = client.findCellsByLock;
    const queries: unknown[] = [];
    client.findCellsByLock = (...a: unknown[]) => (queries.push(a[1]), orig(...a));
    try {
      const acct = (await chain.readAccount())!;
      expect(acct.tokens[0]).toBe(3n);
      expect(acct.tokens[6]).toBe(5n);
      expect(acct.tokens.slice(1, 6)).toEqual([0n, 0n, 0n, 0n, 0n]);
      // The xUDT query, the run cells, the results under the keyless result lock: not one query per token.
      expect(queries.length).toBeLessThanOrEqual(3);
    } finally {
      client.findCellsByLock = orig;
    }
  });
});
