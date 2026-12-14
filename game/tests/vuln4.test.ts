// Fourth adversarial round over the browser page, on what rounds 2 and 3 added: the per-run bounty token in
// the run record, random sale preimages in the receiver's records, the prompt modes, the automatic refund of
// expired locks, the stalled-trade retry, claim retries against cycled mint cells, and the anyone-can-pay
// check on account switches. Same harness as vuln3.test.ts (a fake chain behind ccc's ClientPublicTestnet,
// and the operator, board, LSP and the player's node as a stubbed fetch), plus an in-memory IndexedDB
// (persist.ts) so that run records really are saved and read back. Nothing reaches the network.
//
// Attacks that hold are "refuses: …" (each with a control). Every "VULN: …" this round found is fixed and is
// now a "refuses: …" test.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { claimLock, hashPreimage, KNOWN_DEPLOYMENTS, lockHash20 } from "fiber-claim-cell/receiver";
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
    /** localStorage. */
    mem: new Map<string, string>(),
    /** IndexedDB (persist.ts). */
    db: new Map<string, unknown>(),
    offers: [] as unknown[],
    posts: [] as { path: string; body: unknown }[],
    bountyReply: null as unknown,
    /** Holds the operator's bounty reply until it resolves. */
    bountyGate: null as Promise<void> | null,
    lspInfo: null as unknown,
    /** list_payments by receiver id. */
    paymentsBy: {} as Record<string, unknown[]>,
    lspCalls: [] as { method: string; params: Record<string, unknown>; auth?: string }[],
    parse: null as unknown,
    nodePay: null as unknown,
    nodePaid: false,
    nodeCalls: [] as Rpc[],
    /** The player's node does not answer at all. */
    nodeDown: false,
    /** send_payment is taken by the node, but its answer is lost (a 502 from a proxy, a dropped connection). */
    sendAnswerLost: false,
    /** get_payment fails (the node is restarting, a CORS hiccup). */
    getPaymentFails: false,
    /** Uses the real chain.getSigner (the account-switch tests) instead of the fixed test signer. */
    realSigner: false,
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
  return { ...actual, getSigner: () => (h.realSigner ? actual.getSigner() : h.signer), submitTx: vi.fn(done), submitTxChangeTo: vi.fn(done) };
});
vi.mock("../src/chain/duel", async () => {
  const D = await vi.importActual<typeof import("../src/chain/duelCodec")>("../src/chain/duelCodec");
  return { D, DUELS: true, list: vi.fn(async () => []), accept: vi.fn(async () => "0x" + "ac".repeat(32)), duelId: () => "x", sideOf: () => null };
});

import * as chain from "../src/chain/chain";
import * as fiber from "../src/chain/fiber";
import { pinnedCoin } from "../src/chain/pinned";
import * as game from "../src/game";
import { useStore, type TapeRecord } from "../src/store";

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
const EXPECT_KEY = `embers.fiber.expect.${me.hash()}`;
const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const rand32 = () => ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
let seq = 0;
function put(o: { lock: ccc.ScriptLike; type?: ccc.ScriptLike; capacity: bigint; data?: string; at?: { txHash: string; index: number } }) {
  const at = o.at ?? { txHash: "0x" + (++seq).toString(16).padStart(64, "0"), index: 0 };
  const cell = ccc.Cell.from({ outPoint: at, cellOutput: { lock: o.lock, type: o.type, capacity: o.capacity }, outputData: o.data ?? "0x" });
  (h.cells as ccc.Cell[]).push(cell);
  return cell;
}
const submitted = () => h.submitted as ccc.Transaction[];
const sent = () => h.sent as ccc.Transaction[];
const mintLock = (t: number) => ccc.Script.from({ codeHash: deployment.mint.codeHash, hashType: "data2", args: deployment.tokens[t].mintLockArgs });
const history = () => h.db.get("history") as TapeRecord[] | undefined;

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

/** Drives setTimeout-based retry waits (MINT_RETRY_MS) with fake timers until `p` settles. */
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
        return reply({ lsp: LSP, operatorNode: "op", bounty: { cleared: "1", base: "1", perNight: "1", minFights: 1, perPlayerPerDay: 5 }, coin: { name: "EMB", decimals: 8, script: plain(COIN), cellDeps: [] } });
      if (path === "/api/market") return reply({ offers: h.offers });
      if (path === "/api/bounty") {
        if (h.bountyGate) await h.bountyGate;
        return reply(h.bountyReply);
      }
      return reply({ state: "ok" });
    }
    const rpc = JSON.parse(init!.body!) as Rpc;
    const params = rpc.params as Record<string, unknown>;
    if (url === LSP) {
      h.lspCalls.push({ method: rpc.method, params, auth: init?.headers?.authorization });
      if (rpc.method === "lsp_async_get_info") return reply({ result: h.lspInfo });
      // One receiver per (lock, node): registering with a node gives another receiver id.
      if (rpc.method === "lsp_async_register") return reply({ result: { receiverId: params.node_pubkey ? "rid-node" : "rid-l1", registered: 16 } });
      if (rpc.method === "lsp_async_list_payments") return reply({ result: { payments: h.paymentsBy[params.receiver_id as string] ?? [], registered: 16, free: 16 } });
      if (rpc.method === "lsp_async_request_invoice") return reply({ result: { invoice: "fibt1lsp", paymentHash: params.payment_hash } });
      return reply({ result: {} });
    }
    if (url === NODE) {
      if (h.nodeDown) throw new TypeError("Failed to fetch");
      h.nodeCalls.push(rpc);
      if (rpc.method === "node_info") return reply({ result: { pubkey: NODE_PUB } });
      if (rpc.method === "parse_invoice") return reply({ result: h.parse });
      if (rpc.method === "send_payment") {
        h.nodePaid = true;
        if (h.sendAnswerLost) return reply({ error: "bad gateway" }, 502);
        return reply({ result: { payment_hash: "0x", status: "Created" } });
      }
      if (rpc.method === "get_payment") {
        if (h.getPaymentFails) throw new TypeError("Failed to fetch");
        return h.nodePaid && h.nodePay ? reply({ result: h.nodePay }) : reply({ error: { message: "payment not found" } });
      }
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
  h.db.clear();
  h.offers = [];
  h.posts.length = 0;
  h.paymentsBy = {};
  h.lspCalls.length = 0;
  h.bountyReply = null;
  h.bountyGate = null;
  h.nodeCalls.length = 0;
  h.nodePay = null;
  h.nodePaid = false;
  h.nodeDown = false;
  h.sendAnswerLost = false;
  h.getPaymentFails = false;
  h.realSigner = false;
  h.parse = null;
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

// ---------------------------------------------------------------------------- run records and their bounty token

describe("run records: the bounty token and what is saved with it", () => {
  const openTx = "0x" + "0a".repeat(32);
  const RESULT = op("e5");
  /** The run's bounty secret (the record's bountyToken field): the token it shows and the hashes it is paid on follow from it. */
  const token = "7e".repeat(32);
  const keys = fiber.bountyKeys(token);
  /** The commitment a close carries in witness 0. */
  const commitmentIn = (tx: ccc.Transaction) => ccc.hexFrom(ccc.WitnessArgs.fromBytes(tx.witnesses[0]).outputType!);
  /** A run recorded on chain (closed), its reward not yet claimed, its bounty not yet asked for. */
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
      chain: { openTx, blockHash: "0x" + "bb".repeat(32), runData: "0x", closeTx: RESULT.txHash, result: { txHash: RESULT.txHash, index: 0, data: "0x01" }, payout: { token: 0, amount: "1" }, bountyToken: token, ...over },
    }) as unknown as TapeRecord;
  /** The keyless result cell of this player's, and a mint cell to claim it against. */
  const resultCell = () => {
    const cell = put({ lock: chain.resultLock(me.hash()), type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RESULT });
    h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ outputs: [cell.cellOutput], outputsData: [cell.outputData] }) });
    put({ lock: mintLock(0), capacity: 200n * CKB });
  };

  it("refuses: a bounty request that waits for confirmations adds only the bounty to the record as stored then: the claim that completed meanwhile stays ('Claim reward' does not come back)", async () => {
    // The Result screen shows "Collect bounty" as soon as the close is saved, while submitRecord goes on to
    // the keyless claim. The operator answers "needs confirmations" for a while (requestBounty retries for up
    // to 4 minutes). Here the reply is simply held back.
    resultCell();
    const rec = closed();
    useStore.getState().set({ history: [rec], result: rec });
    h.db.set("history", [rec]);
    let release!: () => void;
    h.bountyGate = new Promise<void>((r) => (release = r));
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    const asking = game.requestBounty(rec);
    await vi.waitFor(() => expect(h.posts.some((p) => p.path === "/api/bounty")).toBe(true));
    // Meanwhile the claim goes through and is saved.
    await game.submitRecord(rec);
    expect(sent()).toHaveLength(1);
    expect(history()![0].chain!.claimTx).toBe(sent()[0].hash());
    release();
    await asking;
    // The bounty request added the bounty to the record as stored: the claim is still there.
    const after = history()![0].chain!;
    expect(after.bounty).toEqual(h.bountyReply);
    expect(after.claimTx).toBe(sent()[0].hash());
    expect(after.closeTx).toBe(RESULT.txHash);
    expect(after.bountyToken).toBe(token);
    expect(useStore.getState().history[0].chain!.claimTx).toBe(sent()[0].hash());
    expect(useStore.getState().result!.chain!.bounty).toEqual(h.bountyReply);
    // Control: one request was made, with the run's token; asked again, the stored bounty is kept (no second request).
    expect(h.posts.filter((p) => p.path === "/api/bounty")).toHaveLength(1);
    expect((h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string }).bounty_token).toBe(keys.token);
    await game.requestBounty(rec);
    expect(h.posts.filter((p) => p.path === "/api/bounty")).toHaveLength(1);
  });
  it("refuses: another tab (or any write from a page loaded earlier) with a stale copy of the history keeps the run's bounty token and its close: records are changed by key, on what is stored", async () => {
    // Tab A recorded the run: token saved, close committed and saved. Tab B was opened before; its memory has
    // the run as it was. A history write of tab B's (deleting a tape) changes only the stored records it names.
    // Simulated here with one module: the db holds tab A's write, the store tab B's memory.
    const fresh = closed();
    const stale = { ...fresh, chain: { ...fresh.chain!, closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, bountyToken: undefined } } as TapeRecord;
    const other = { ...fresh, id: "r2", date: 2, chain: undefined } as TapeRecord;
    h.db.set("history", [fresh, other]);
    useStore.getState().set({ history: [stale, other] });
    await game.deleteTape("r2");
    expect(history()!.map((r) => r.id)).toEqual(["r1"]);
    const saved = history()![0].chain!;
    expect(saved.bountyToken).toBe(token);
    expect(saved.closeTx).toBe(RESULT.txHash);
    expect(saved.result).toEqual({ txHash: RESULT.txHash, index: 0, data: "0x01" });
    // This tab now shows the stored record too, and its bounty can be collected, with the token the close committed to.
    expect(useStore.getState().history[0].chain!.closeTx).toBe(RESULT.txHash);
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    await game.requestBounty(stale);
    expect((h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string }).bounty_token).toBe(keys.token);
    expect(history()![0].chain!.bounty).toEqual(h.bountyReply);
  });

  it("refuses: a run with something still to collect is never dropped (not by the 40-record cap, not by a delete); control: old practice tapes beyond the cap go", async () => {
    const pending = closed(); // closed, its reward not claimed, its bounty not asked for
    const practice = Array.from({ length: 45 }, (_, i) => ({ ...pending, id: `p${i}`, date: 100 + i, chain: undefined }) as TapeRecord);
    h.db.set("history", [...practice].reverse().concat(pending));
    useStore.getState().set({ history: [] });
    await game.deleteTape("p44");
    const kept = history()!;
    expect(kept).toHaveLength(game.HISTORY_CAP + 1);
    expect(kept.some((r) => r.id === "r1")).toBe(true);
    expect(kept.some((r) => r.id === "p0" || r.id === "p44")).toBe(false); // the oldest practice tapes (and the deleted one) went
    // Deleting the pending run itself is refused.
    await game.deleteTape("r1");
    expect(history()!.some((r) => r.id === "r1")).toBe(true);
    // Once its reward is claimed and its bounty arrived, it is an old record like any other.
    expect(game.pendingRecord({ ...pending, chain: { ...pending.chain!, claimTx: "0x" + "c2".repeat(32), bounty: { paymentHash: rand32(), amount: "1" }, bountyDone: true } })).toBe(false);
  });

  it("refuses: the bounty token is kept under its own key until the bounty is collected: a record that lost it still asks with it; control: the key goes once the bounty arrived", async () => {
    const key = `embers.bountyToken.${openTx}`;
    // A record written without its token (by a page from before, or a device that had only the close).
    const rec = closed({ bountyToken: undefined });
    h.db.set("history", [rec]);
    h.db.set(key, token);
    useStore.getState().set({ history: [rec], result: rec });
    const paymentHash = keys.hashes[0];
    h.bountyReply = { paymentHash, amount: (5n * EMB).toString() };
    await game.requestBounty(rec);
    expect((h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string }).bounty_token).toBe(keys.token);
    expect(history()![0].chain!.bounty).toEqual(h.bountyReply);
    expect(h.db.get(key)).toBe(token); // still there: the bounty is on its way, not collected
    // It arrives: on L1, by this page's own claim, committed (R5-G2: the LSP's word "SETTLED" alone no longer counts).
    const claimTx = rand32();
    h.mem.set("embers.fiber.claims.rid-l1", JSON.stringify({ [paymentHash]: claimTx }));
    const r = (await game.connectFiber("never"))!;
    (r as unknown as { client: { getTransaction: (x: string) => Promise<unknown> } }).client.getTransaction = async (x: string) => (x === claimTx ? { status: "committed" } : undefined);
    const cell = { txHash: "0x" + "c7".repeat(32), index: 0, receiverCapacity: (142n * CKB).toString(), expirySeconds: String(Math.floor(Date.now() / 1000) + 86400) };
    h.paymentsBy = { "rid-l1": [{ paymentHash, amount: (5n * EMB).toString(), udt: plain(COIN), state: "CLAIMED", createdAtMs: 0, cell }] };
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(history()![0].chain!.bountyDone).toBe(true);
    });
    expect(h.db.has(key)).toBe(false);
  });

  it("refuses: in a window that keeps nothing (persist fell back to memory), Record warns before anything is signed; pressed again, it goes on", async () => {
    // A tab that keeps nothing (private mode): persist.set says where the write landed.
    const set = vi.fn(async (k: string, v: unknown) => (h.db.set(k, structuredClone(v)), "memory"));
    const persist = await import("../src/persist");
    const real = persist.set;
    (persist as unknown as { set: unknown }).set = set;
    try {
      const rec = closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, bountyToken: undefined, payout: null });
      useStore.getState().set({ history: [rec], result: rec });
      put({ lock: me, type: chain.runType, capacity: 300n * CKB, data: "0x00", at: { txHash: openTx, index: 0 } });
      put({ lock: me, capacity: 1000n * CKB });
      vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
      vi.spyOn(ccc.Transaction.prototype, "completeFeeBy").mockResolvedValue([0, false] as never);
      await game.submitRecord(rec);
      expect(useStore.getState().op?.error).toMatch(/stores? nothing|store nothing/);
      expect(h.signTx).not.toHaveBeenCalled();
      // The token was made and kept (in this tab) before the warning; pressed again, the same token is committed.
      const kept = useStore.getState().history[0].chain!.bountyToken!;
      expect(kept).toMatch(/^[0-9a-f]{64}$/);
      await game.submitRecord(rec);
      expect(h.signTx).toHaveBeenCalledTimes(1);
      expect(commitmentIn(sent()[0])).toBe(fiber.bountyCommitment(kept));
    } finally {
      (persist as unknown as { set: unknown }).set = real;
    }
  });
  it("refuses: a close that committed while the page was closed (or whose wait timed out) is found on chain: Record signs nothing again, takes it as the run's close, and claims", async () => {
    // The token is saved, the close is signed and sent, then the tab is closed during "Wait for a block".
    // The record keeps the token but no closeTx. The run cell is spent (it is not live on the fake chain).
    const rec = closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" } });
    useStore.getState().set({ history: [rec], result: rec });
    h.db.set("history", [rec]);
    // The close on chain: it spends the run cell, makes this player's result cell, and commits to the token.
    const cell = put({ lock: chain.resultLock(me.hash()), type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RESULT });
    const close = ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: "0x" + "99".repeat(32), index: 0 } }, { previousOutput: { txHash: openTx, index: 0 } }], outputs: [cell.cellOutput], outputsData: [cell.outputData] });
    close.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: fiber.bountyCommitment(token) }));
    h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: close });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    await game.submitRecord(rec);
    expect(h.signTx).not.toHaveBeenCalled();
    const saved = history()![0].chain!;
    expect(saved.closeTx).toBe(RESULT.txHash);
    expect(saved.result).toEqual({ txHash: RESULT.txHash, index: 0, data: "0x01" });
    expect(saved.bountyToken).toBe(token);
    // The keyless claim followed (no signature).
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs.some((i) => i.previousOutput.eq(cell.outPoint))).toBe(true);
    expect(saved.claimTx).toBe(sent()[0].hash());
    // The bounty can be asked for: with the token the close found on chain commits to.
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    await game.requestBounty(rec);
    expect((h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string }).bounty_token).toBe(keys.token);
  });

  it("refuses: a spent run cell whose close is not found (not committed yet, or another player's result) is not signed for: the player is told to try again", async () => {
    const rec = closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" } });
    useStore.getState().set({ history: [rec], result: rec });
    put({ lock: me, capacity: 1000n * CKB });
    // A transaction that spends the run cell into a result cell of another player's is not taken.
    const other = secp("0f");
    const cell = put({ lock: chain.resultLock(other.hash()), type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RESULT });
    h.txs.set(RESULT.txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: openTx, index: 0 } }], outputs: [cell.cellOutput], outputsData: [cell.outputData] }) });
    await game.submitRecord(rec);
    expect(h.signTx).not.toHaveBeenCalled();
    expect(useStore.getState().op?.error).toMatch(/already spent.*Nothing was signed/);
    expect(useStore.getState().history[0].chain!.closeTx).toBeUndefined();
  });

  it("control: a run cell still live is closed as before (one signature, committing to the run's token)", async () => {
    const rec = closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, payout: null });
    useStore.getState().set({ history: [rec], result: rec });
    put({ lock: me, type: chain.runType, capacity: 300n * CKB, data: "0x00", at: { txHash: openTx, index: 0 } });
    put({ lock: me, capacity: 1000n * CKB });
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
    vi.spyOn(ccc.Transaction.prototype, "completeFeeBy").mockResolvedValue([0, false] as never);
    await game.submitRecord(rec);
    expect(h.signTx).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs.some((i) => i.previousOutput.eq(ccc.OutPoint.from({ txHash: openTx, index: 0 })))).toBe(true);
    expect(history()![0].chain!.closeTx).toBe(sent()[0].hash());
    expect(commitmentIn(sent()[0])).toBe(fiber.bountyCommitment(token));
  });
  it("refuses: two clicks on Record (in-flight guard) make one close, committing to the one token saved (in the record and under its own key) before it is signed", async () => {
    const rec = closed({ closeTx: undefined, result: { txHash: "", index: 0, data: "0x01" }, bountyToken: undefined });
    useStore.getState().set({ history: [rec], result: rec });
    h.db.set("history", [rec]);
    put({ lock: me, type: chain.runType, capacity: 300n * CKB, data: "0x00", at: { txHash: openTx, index: 0 } });
    put({ lock: me, capacity: 1000n * CKB });
    const built: ccc.Transaction[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockImplementation(async function (this: ccc.Transaction) {
      built.push(this);
      await gate;
      throw new Error("stopped before signing");
    } as never);
    const a = game.submitRecord(rec);
    const b = game.submitRecord(rec);
    await vi.waitFor(() => expect(built).toHaveLength(1));
    await flush();
    expect(built).toHaveLength(1);
    // The button is disabled meanwhile.
    expect(useStore.getState().recording).toEqual([game.recKey(rec)]);
    const committed = commitmentIn;
    const savedToken = history()![0].chain!.bountyToken!;
    expect(fiber.bountyCommitment(savedToken)).toBe(committed(built[0]));
    expect(h.db.get(`embers.bountyToken.${openTx}`)).toBe(savedToken);
    release();
    await Promise.all([a, b]);
    expect(useStore.getState().recording).toEqual([]);
    // Control: pressed again after it failed, the same token is committed again.
    const c = game.submitRecord(rec);
    await vi.waitFor(() => expect(built).toHaveLength(2));
    await c;
    expect(committed(built[1])).toBe(committed(built[0]));
  });
});

// ---------------------------------------------------------------------------- the receiver's records

describe("the receiver's records: sale preimages and receiver ids", () => {
  const X = op("0f");
  const price = 300n * EMB;

  it("refuses: two tabs (two Receivers of one wallet): a write from the one opened earlier keeps the other's sale preimage, and sees the sale", async () => {
    const tabA = await fiber.Receiver.open(h.signer as ccc.Signer, undefined, "user");
    const tabB = await fiber.Receiver.open(h.signer as ccc.Signer, undefined, "user");
    // Tab A: the seller locks a card for a buyer; its sale's random preimage is recorded.
    const { paymentHash } = await tabA.requestOwnInvoice(price, "Embers card L1 s1", COIN, X);
    const preimage = JSON.parse(h.mem.get(EXPECT_KEY)!)[paymentHash].preimage;
    expect(preimage).toBeTruthy();
    // Tab B: the player asks for a run's bounty there (on a hash its close committed to). Its records are read
    // again and merged before writing.
    const runTx = "0x" + "0a".repeat(32);
    const keys = tabB.keepBounty("3c".repeat(32), runTx);
    const bounty = keys.hashes[0];
    tabB.expect(bounty, 5n * EMB);
    const stored = JSON.parse(h.mem.get(EXPECT_KEY)!);
    expect(stored[paymentHash]).toMatchObject({ sale: true, offer: `${X.txHash}:0`, preimage, invoice: "fibt1lsp" });
    expect(stored[bounty]).toEqual({ amount: (5n * EMB).toString(), bounty: runTx, preimage: keys.preimages[0] });
    // Tab B knows the sale too (it collects it if its poll sees the payment), and puts no bounty on its hash.
    expect(tabB.isSale(paymentHash)).toBe(true);
    expect((tabB as unknown as { sales: Map<string, string> }).sales.get(paymentHash)).toBe(preimage);
    expect(() => tabB.expect(paymentHash, 5n * EMB)).toThrow(/did not commit to for a bounty/);
    // A later page (a reload) knows both.
    const reload = await fiber.Receiver.open(h.signer as ccc.Signer, undefined, "user");
    expect(reload.isSale(paymentHash)).toBe(true);
    expect((reload as unknown as { sales: Map<string, string> }).sales.get(paymentHash)).toBe(preimage);
    expect(() => reload.expect(bounty, 5n * EMB)).not.toThrow();
  });
  it("refuses: adding (or changing, or removing) the Fiber node makes a new receiver id, and the old one is still polled and claimed on: a sale already sent to it is not lost", async () => {
    const r1 = (await game.connectFiber("user"))!;
    expect(r1.receiverId).toBe("rid-l1");
    const { paymentHash } = await r1.requestOwnInvoice(price, "Embers card L1 s1", COIN, X);
    // The buyer pays; the LSP holds it for rid-l1 and puts it in a claim cell on L1 (path B).
    const payment = { paymentHash, amount: price.toString(), udt: plain(COIN), state: "CELL_LIVE", createdAtMs: 0, cell: { txHash: op("c7").txHash, index: 0, receiverCapacity: (142n * CKB).toString(), expirySeconds: String(Math.floor(Date.now() / 1000) + 86400) } };
    h.paymentsBy = { "rid-l1": [payment] };
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(useStore.getState().fiber.bounties.some((b) => b.paymentHash === paymentHash)).toBe(true);
    });
    // The player then saves a Fiber node on the Fiber screen (saveNode: profile, resetFiber, connectFiber("user")).
    useStore.getState().setProfile({ fiberNode: NODE });
    game.resetFiber();
    h.lspCalls.length = 0;
    const r2 = (await game.connectFiber("user"))!;
    expect(r2.receiverId).toBe("rid-node");
    expect(Object.keys(JSON.parse(h.mem.get(`embers.fiber.receivers.${me.hash()}`)!)).sort()).toEqual(["rid-l1", "rid-node"]);
    await vi.waitFor(async () => {
      await game.pollFiber();
      expect(useStore.getState().fiber.bounties.some((b) => b.paymentHash === paymentHash)).toBe(true);
    });
    const polled = new Set(h.lspCalls.filter((c) => c.method === "lsp_async_list_payments").map((c) => c.params.receiver_id));
    expect([...polled].sort()).toEqual(["rid-l1", "rid-node"]);
    // The old receiver is only followed: it is not registered again and asks for no more hashes.
    expect(h.lspCalls.filter((c) => c.method === "lsp_async_register")).toHaveLength(1);
    expect(h.lspCalls.some((c) => c.method === "lsp_async_add_hashes" && c.params.receiver_id === "rid-l1")).toBe(false);
    expect(r2.isSale(paymentHash)).toBe(true);
  });
  it("refuses: with a Fiber node saved but offline, the L1-only receiver (path B) opens instead, and the player is told", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    h.nodeDown = true;
    const paymentHash = rand32();
    h.paymentsBy = { "rid-l1": [{ paymentHash, amount: "1", udt: plain(COIN), state: "CELL_LIVE", createdAtMs: 0 }] };
    // From the market loop (seed already on this device), as from the player's click.
    const r = (await game.connectFiber("never"))!;
    expect(r.receiverId).toBe("rid-l1");
    expect(r.node).toBeUndefined();
    expect(useStore.getState().fiber.state).toBe("ready");
    expect(useStore.getState().fiber.warning).toMatch(/cannot reach your Fiber node.*path B/);
    await vi.waitFor(() => expect(h.lspCalls.some((c) => c.method === "lsp_async_list_payments" && c.params.receiver_id === "rid-l1")).toBe(true));
    const register = h.lspCalls.find((c) => c.method === "lsp_async_register")!;
    expect(register.params.node_pubkey).toBeUndefined();
    // Control: a node that answers is registered with (path A).
    h.nodeDown = false;
    game.resetFiber();
    expect((await game.connectFiber("user"))!.receiverId).toBe("rid-node");
    expect(useStore.getState().fiber.warning).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------- the market loop

describe("market loop: stalled trades and expired locks", () => {
  const seller = secp("5e");
  const price = 300n * EMB;
  const buyKey = `embers.market.buy.${me.hash()}`;
  const sellKey = `embers.market.sell.${me.hash()}`;
  /** A card locked (ckb_hash, on H) for this buyer from offer cell X, the board showing it locked, and a buy record. */
  const lockedTrade = (H: string, X: { txHash: string; index: number }, at: { txHash: string; index: number }) => {
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: H as ccc.Hex, receiverLockHash: lockHash20(me), refundLockHash: lockHash20(seller), expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 40n * 3600n, receiverCapacity: 142n * CKB });
    const cell = put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n), at });
    h.txs.set(at.txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: X }] }) });
    h.mem.set(buyKey, JSON.stringify({ [`${X.txHash}:0`]: { id: "t1", l1: X, token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, takenAtMs: Date.now() } }));
    h.offers = [{ id: "t1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, state: "locked", createdAtMs: 0, l1: X, buyer: { lock: plain(me), lockHash: me.hash(), takenAtMs: 0 }, lock: at, invoice: "fibt1lsp", paymentHash: H }];
    h.parse = { invoice: { amount: "0x" + price.toString(16), currency: "Fibt", data: { payment_hash: H, attrs: [{ udt_script: unitHex }, { payee_public_key: LSP_PUB }, { hash_algorithm: "ckb_hash" }] } } };
    return cell;
  };
  const sends = () => h.nodeCalls.filter((c) => c.method === "send_payment").length;
  const later = (ms: number) => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + ms);
  };

  it("refuses: a get_payment that fails (node restarting, a dropped connection) is not read as 'not paid': the trade stalls, and the invoice is sent again only once the node reports the payment Failed", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const p = rand32();
    lockedTrade(hashPreimage("ckb_hash", p), op("41"), op("42"));
    h.sendAnswerLost = true; // the node took the payment; the page did not hear back
    await game.marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/^! /));
    expect(sends()).toBe(1);
    const saved = () => JSON.parse(h.mem.get(buyKey)!)[`${op("41").txHash}:0`];
    expect(saved().paid).toBeFalsy();
    expect(saved().sending).toBe(true); // saved before the node was asked
    // A minute later, the node's get_payment fails once: the trade stalls, nothing is sent.
    h.getPaymentFails = true;
    h.sendAnswerLost = false;
    later(61_000);
    await game.marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/Failed to fetch/));
    await flush();
    expect(sends()).toBe(1);
    // The node answers, but does not know the payment: still not sent again (it was handed to the node).
    h.getPaymentFails = false;
    later(61_000);
    await game.marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/does not pay again/));
    await flush();
    expect(sends()).toBe(1);
    // Control: the node reports the payment Failed: then it is paid again.
    h.nodePay = { status: "Failed", failed_error: "no route" };
    later(61_000);
    await game.marketTick();
    await vi.waitFor(() => expect(sends()).toBe(2));
  });
  it("refuses: the stalled-trade retry opens no wallet prompt, spends nothing from the wallet, and never pays again a payment the node knows", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const p = rand32();
    const cell = lockedTrade(hashPreimage("ckb_hash", p), op("43"), op("44"));
    h.nodePay = { status: "Success", payment_preimage: p };
    // The claim is refused once (the node's pool is full, say): the trade stalls.
    const client = h.client as { sendTransaction: (tx: ccc.Transaction) => Promise<string> };
    const orig = client.sendTransaction;
    let n = 0;
    client.sendTransaction = async (tx) => {
      h.sent.push(tx);
      if (n++ === 0) throw new Error("PoolIsFull");
      return tx.hash();
    };
    try {
      await game.marketTick();
      await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/PoolIsFull/));
      // Within the minute: nothing more.
      await game.marketTick();
      await flush();
      expect(sent()).toHaveLength(1);
      later(61_000);
      await game.marketTick();
      await vi.waitFor(() => expect(useStore.getState().market.status.t1).toMatch(/yours/));
    } finally {
      client.sendTransaction = orig;
    }
    expect(sends()).toBe(1);
    expect(sent()).toHaveLength(2);
    expect(sent().every((tx) => tx.inputs[0].previousOutput.eq(cell.outPoint))).toBe(true);
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.signTx).not.toHaveBeenCalled();
    expect(submitted()).toHaveLength(0);
  });

  it("refuses: one read of the seller's lock as not live (a lagging RPC, a reorg) keeps the sale record: the card is refunded after expiry once the lock is seen", async () => {
    const at = op("3a");
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: op("3b"), token: 0, amount: "1", price: price.toString(), lock: at } }));
    // The lock's transaction is committed, but this RPC does not have the cell yet.
    await game.marketTick();
    const rec = JSON.parse(h.mem.get(sellKey)!)[`${op("3b").txHash}:0`];
    expect(rec).toMatchObject({ id: "s1", lock: at });
    expect(rec.lockMissingSinceMs).toBeTypeOf("number");
    // The lock is there (and expired, the buyer never paid): it is refunded.
    const expiry = BigInt(Math.floor(Date.now() / 1000)) - 3600n;
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: rand32() as ccc.Hex, receiverLockHash: lockHash20(secp("b7")), refundLockHash: lockHash20(me), expirySeconds: expiry, receiverCapacity: 142n * CKB });
    const cell = put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n), at });
    later(120_000);
    await game.marketTick();
    await game.marketTick();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(cell.outPoint)).toBe(true);
    expect(sent()[0].outputs[0].lock.eq(me)).toBe(true);
    expect(JSON.parse(h.mem.get(sellKey)!)[`${op("3b").txHash}:0`].lockMissingSinceMs).toBeUndefined();
  });

  it("control: a lock read as not live twice, a minute apart, its transaction committed, is known spent: the listing is forgotten", async () => {
    h.mem.set(sellKey, JSON.stringify({ s1: { id: "s1", l1: op("3d"), token: 0, amount: "1", price: price.toString(), lock: op("3c") } }));
    await game.marketTick();
    expect(JSON.parse(h.mem.get(sellKey)!)).not.toEqual({});
    later(30_000);
    await game.marketTick();
    expect(JSON.parse(h.mem.get(sellKey)!)).not.toEqual({}); // not a minute yet
    later(40_000);
    await game.marketTick();
    expect(JSON.parse(h.mem.get(sellKey)!)).toEqual({});
  });
});

// ---------------------------------------------------------------------------- claims and prompts

describe("signed claims against cycled mint cells", () => {
  const RESULT = op("e6");
  /** A result cell under the player's own lock (recorded before the keyless result lock): its claim is signed. */
  const signedResult = () => {
    put({ lock: me, type: chain.runType, capacity: 400n * CKB, data: "0x01", at: RESULT });
    put({ lock: mintLock(0), capacity: 200n * CKB });
    put({ lock: me, capacity: 1000n * CKB });
    vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockResolvedValue(0 as never);
    vi.spyOn(ccc.Transaction.prototype, "completeFeeBy").mockResolvedValue([0, false] as never);
    return { txHash: RESULT.txHash, index: 0, data: "0x01" };
  };

  it("refuses: the player declining the claim's signature ('User rejected request') is not taken for a cycled mint cell: one prompt, no retry", async () => {
    const res = signedResult();
    h.signTx = vi.fn(async () => {
      throw new Error("User rejected request");
    });
    await expect(drive(() => chain.claim(res, 0, 1n, () => undefined))).rejects.toThrow(/User rejected/);
    expect(h.signTx).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(0);
  });

  it("control: the node refusing the claim for a gone input (Dead(OutPoint…), after sending) is built again on another mint cell; an answer lost on the way is sent again with the same signature", async () => {
    const res = signedResult();
    put({ lock: mintLock(0), capacity: 200n * CKB });
    const client = h.client as { sendTransaction: (tx: ccc.Transaction) => Promise<string> };
    const orig = client.sendTransaction;
    const replies: (() => never | void)[] = [
      () => {
        throw new Error("TransactionFailedToResolve: Resolve failed Dead(OutPoint(0x" + "77".repeat(32) + "00000000))");
      },
      () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    client.sendTransaction = async (tx) => {
      h.sent.push(tx);
      replies.shift()?.();
      return tx.hash();
    };
    try {
      await drive(() => chain.claim(res, 0, 1n, () => undefined));
    } finally {
      client.sendTransaction = orig;
    }
    // Rebuilt once (a new signature), then the second build sent twice with one signature.
    expect(h.signTx).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(3);
    expect(sent()[2].hash()).toBe(sent()[1].hash());
    expect(sent()[1].inputs[2].previousOutput.eq(sent()[0].inputs[2].previousOutput)).toBe(false);
  });
  it("control: a claim error that is not about inputs is not retried (one prompt)", async () => {
    const res = signedResult();
    h.signTx = vi.fn(async () => {
      throw new Error("the wallet is locked");
    });
    await expect(drive(() => chain.claim(res, 0, 1n, () => undefined))).rejects.toThrow(/locked/);
    expect(h.signTx).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------- account switches

describe("the anyone-can-pay check on account switches", () => {
  const actualChain = () => vi.importActual<typeof import("../src/chain/chain")>("../src/chain/chain");
  const acpOf = async (b: string) => {
    const acp = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.AnyoneCanPay);
    return ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: "0x" + b.repeat(20) });
  };

  it("refuses: a switch the wallet does not report (no onReplaced, not offered again) is judged before anything is built: no duel is offered from the anyone-can-pay account", async () => {
    const actual = await actualChain();
    const duelReal = await vi.importActual<typeof import("../src/chain/duel")>("../src/chain/duel");
    let script = secp("3e");
    const wallet = { ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }) } as unknown as ccc.Signer;
    h.realSigner = true;
    try {
      chain.setSigner(wallet);
      await flush();
      expect(actual.getSigner()).toBe(wallet);
      // The account changes inside the same signer object; nothing calls readAccount before the next action.
      const acp = await acpOf("3e");
      script = acp;
      put({ lock: acp, type: tokenType(6), capacity: 142n * CKB, data: amount16(2n) });
      await expect(duelReal.offer({ stake: { token: 6, amount: 1n }, loadout: [], ask: { token: 6, amount: 1n }, commitWindow: 900, revealWindow: 900 }, () => undefined)).rejects.toThrow(/anyone-can-pay/);
      expect(submitted()).toHaveLength(0);
      expect(chain.signerRefusal()).toBe("anyone-can-pay");
      expect(actual.getSigner()).toBe(null);
      // Nothing in chain.ts signs with it either.
      await expect(actual.submitTx(ccc.Transaction.from({}), () => undefined)).rejects.toThrow(/no wallet/);
    } finally {
      h.realSigner = false;
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
  });

  it("control: a silent switch to another plain account is judged on the spot and goes through", async () => {
    const actual = await actualChain();
    const duelReal = await vi.importActual<typeof import("../src/chain/duel")>("../src/chain/duel");
    let script = secp("3e");
    const wallet = { ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }) } as unknown as ccc.Signer;
    h.realSigner = true;
    try {
      chain.setSigner(wallet);
      await flush();
      script = secp("3f");
      const stake = put({ lock: script, type: tokenType(6), capacity: 142n * CKB, data: amount16(2n) });
      await duelReal.offer({ stake: { token: 6, amount: 1n }, loadout: [], ask: { token: 6, amount: 1n }, commitWindow: 900, revealWindow: 900 }, () => undefined);
      expect(submitted()).toHaveLength(1);
      expect(submitted()[0].inputs.some((i) => i.previousOutput.eq(stake.outPoint))).toBe(true);
      expect(chain.signerRefusal()).toBe(null);
      expect(actual.getSigner()).toBe(wallet);
    } finally {
      h.realSigner = false;
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
  });
});
