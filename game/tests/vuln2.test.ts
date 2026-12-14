// Second adversarial round over every flow of the browser page. The page trusts only its own code and
// the chain; here the operator API, its board, its LSP, other players and cells anyone can create on
// chain are all hostile. The chain is a fake client (put behind ccc's ClientPublicTestnet, so the real
// chain.ts, swap.ts and duelTx.ts run against it); the operator, the LSP and the player's own Fiber node
// are a stubbed fetch. Nothing reaches the network.
//
// "refuses: …" asserts the page refused an attack (each was a "VULN: …" test that showed the attack
// succeed, before the fix); "control: …" shows the honest path still works.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ccc } from "@ckb-ccc/core";
import { claimLock, decodeClaimArgs, KNOWN_DEPLOYMENTS, hashPreimage, lockHash20, udtCellCapacity } from "fiber-claim-cell/receiver";
import deployment from "../../contracts/deployments/testnet.json";

type Rpc = { method: string; params: unknown };
const h = vi.hoisted(() => {
  // fiber.ts reads the operator URL from the location when it loads (test builds only).
  (globalThis as unknown as { location: unknown }).location = { search: "?operator=http://op.test" };
  return {
    /** Live cells on the fake chain, in the indexer's ascending order. */
    cells: [] as unknown[],
    /** Spent cells, still readable by getCell. */
    gone: [] as unknown[],
    txs: new Map<string, unknown>(),
    sent: [] as unknown[],
    /** Transactions handed to the wallet (submitTx / submitTxChangeTo). */
    submitted: [] as unknown[],
    signer: null as unknown,
    client: null as unknown,
    mem: new Map<string, string>(),
    // The operator, its LSP and the player's node.
    offers: [] as unknown[],
    posts: [] as { path: string; body: unknown }[],
    takeStatus: 200,
    bountyReply: null as unknown,
    lspInfo: null as unknown,
    payments: [] as unknown[],
    registered: 16,
    /** The hash the LSP puts on a seller's invoice: "" for the one asked for. */
    invoiceHash: "",
    /** What register says is registered. */
    registeredAtOpen: 16,
    lspCalls: [] as { method: string; params: Record<string, unknown>; auth?: string }[],
    parse: null as unknown,
    nodePay: null as unknown,
    nodeCalls: [] as Rpc[],
    cosmetics: undefined as unknown,
  };
});

vi.mock("../src/audio", () => ({ sfx: vi.fn(), setVolume: vi.fn() }));
vi.mock("../src/persist", () => ({ get: async () => undefined, set: async () => undefined, del: async () => undefined }));
vi.mock("../src/engine", () => ({ A: {}, Engine: {}, ERRORS: {}, fromHex: () => new Uint8Array(), toHex: () => "" }));
// The fake chain, behind the client chain.ts creates.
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
  return {
    D,
    DUELS: true,
    list: vi.fn(async () => []),
    accept: vi.fn(async () => "0x" + "ac".repeat(32)),
    duelId: (dc: { cell: { outPoint: { txHash: string } } }) => dc.cell.outPoint.txHash,
    sideOf: () => null,
  };
});

import * as chain from "../src/chain/chain";
import * as duel from "../src/chain/duel";
import { DuelChain, RESOLVE_FEE } from "../src/chain/duelTx";
import * as D from "../src/chain/duelCodec";
import * as fiber from "../src/chain/fiber";
import * as G from "../src/chain/grant";
import { pinnedCoin, pinnedCosmetic } from "../src/chain/pinned";
import * as swap from "../src/chain/swap";
import * as game from "../src/game";
import { useStore, type MarketOffer, type TapeRecord } from "../src/store";
import { BountyRow } from "../src/ui/FiberScreen";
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
/** A lock of the attacker's own code (anyone may deploy one on testnet), with `n` bytes of args. */
const longLock = (n: number, b = "a7") => ccc.Script.from({ codeHash: "0x" + "a1".repeat(32), hashType: "type", args: "0x" + b.repeat(n) });
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const occupied = (s: ccc.Script) => BigInt(8 + 32 + 1 + ccc.bytesFrom(s.args).length) * CKB;
const COIN = pinnedCoin();
const unitHex = ccc.hexFrom(COIN.toBytes());
const me = secp("11");
const tokenType = chain.tokenType;
const amount16 = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const op = (b: string, index = 0) => ({ txHash: "0x" + b.repeat(32), index });
let seq = 0;
/** A cell on the fake chain (appended: the newest in the indexer's order). */
function put(o: { lock: ccc.ScriptLike; type?: ccc.ScriptLike; capacity: bigint; data?: string; at?: { txHash: string; index: number } }) {
  const at = o.at ?? { txHash: "0x" + (++seq).toString(16).padStart(64, "0"), index: 0 };
  const cell = ccc.Cell.from({ outPoint: at, cellOutput: { lock: o.lock, type: o.type, capacity: o.capacity }, outputData: o.data ?? "0x" });
  (h.cells as ccc.Cell[]).push(cell);
  return cell;
}
const submitted = () => h.submitted as ccc.Transaction[];
const sent = () => h.sent as ccc.Transaction[];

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
    signMessage: async () => ({ signature: "0x" }),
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
        return reply({ lsp: LSP, operatorNode: "op", bounty: { cleared: "1", base: "1", perNight: "1", minFights: 1, perPlayerPerDay: 5 }, coin: { name: "EMB", decimals: 8, script: plain(COIN), cellDeps: [] }, cosmetics: h.cosmetics });
      if (path === "/api/market") return reply({ offers: h.offers });
      if (path === "/api/market/offers") return reply({ id: "s1" });
      if (path.endsWith("/take")) return h.takeStatus === 200 ? reply({ state: "taken" }) : reply({ error: "someone else has taken this offer" }, h.takeStatus);
      if (path === "/api/bounty") return reply(h.bountyReply);
      return reply({ state: "ok" });
    }
    const rpc = JSON.parse(init!.body!) as Rpc;
    if (url === LSP) {
      h.lspCalls.push({ method: rpc.method, params: rpc.params as Record<string, unknown>, auth: init?.headers?.authorization });
      if (rpc.method === "lsp_async_get_info") return reply({ result: h.lspInfo });
      if (rpc.method === "lsp_async_register") return reply({ result: { receiverId: "rid", registered: h.registeredAtOpen } });
      if (rpc.method === "lsp_async_list_payments") return reply({ result: { payments: h.payments, registered: h.registered, free: 16 } });
      if (rpc.method === "lsp_async_request_invoice") return reply({ result: { invoice: "fibt1lsp", paymentHash: h.invoiceHash || (rpc.params as { payment_hash?: string }).payment_hash } });
      return reply({ result: {} });
    }
    if (url === NODE) {
      h.nodeCalls.push(rpc);
      if (rpc.method === "node_info") return reply({ result: { pubkey: NODE_PUB } });
      if (rpc.method === "new_invoice") return reply({ result: { invoice_address: "fibt1node" } });
      if (rpc.method === "parse_invoice") return reply({ result: h.parse });
      if (rpc.method === "get_payment") return h.nodePay ? reply({ result: h.nodePay }) : reply({ error: { message: "payment not found" } });
      return reply({ result: { payment_hash: "0x", status: "Created" } });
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
  h.takeStatus = 200;
  h.payments = [];
  h.registered = 16;
  h.registeredAtOpen = 16;
  h.invoiceHash = "";
  h.lspCalls.length = 0;
  h.bountyReply = null;
  h.nodeCalls.length = 0;
  h.nodePay = null;
  h.cosmetics = undefined;
  h.lspInfo = lspInfo();
  for (const k of [...h.mem.keys()]) h.mem.delete(k);
  // The receive seed this wallet's signature gives (as on any device with the same wallet).
  h.mem.set(`embers.fiber.seed.${me.hash()}`, "0x" + "5a".repeat(32));
  game.resetFiber();
  useStore.getState().setProfile({ fiberNode: undefined });
  useStore.getState().set({ op: null, history: [] });
  vi.clearAllMocks();
});

/** A receiver opened against the stubbed LSP, its chain swapped for a map of claim cells. */
async function openReceiver(node?: string) {
  const r = await fiber.Receiver.open(h.signer as ccc.Signer, node);
  const priv = r as unknown as { preimages: Map<string, ccc.Hex>; client: unknown };
  const cells = new Map<string, ccc.Cell>();
  const out: ccc.Transaction[] = [];
  priv.client = {
    getCellLive: async (o: ccc.OutPointLike) => cells.get(ccc.OutPoint.from(o).txHash),
    getTransaction: async () => ({ blockNumber: 100n }),
    getTipHeader: async () => ({ number: 200n, timestamp: BigInt(Date.now()) }),
    sendTransaction: async (tx: ccc.Transaction) => (out.push(tx), tx.hash()),
  };
  return { r, priv, cells, out, entries: [...priv.preimages.entries()] };
}
/** A run's bounty secret: the hashes its close committed to (fiber.ts bountyKeys) are what a bounty is paid on. */
const SECRET = "3c".repeat(32);
/** The `i`th payment hash (and preimage) a run's close committed to, kept in this wallet's records by `r`. */
const bountyEntry = (r: fiber.Receiver, i = 0): [ccc.Hex, ccc.Hex] => {
  const k = r.keepBounty(SECRET, "0x" + "0a".repeat(32));
  return [k.hashes[i], k.preimages[i]];
};
const held = (paymentHash: string, amount: bigint) => ({ paymentHash, amount: amount.toString(), udt: plain(COIN), state: "HELD", createdAtMs: Date.now() });
const newInvoices = () => h.nodeCalls.filter((c) => c.method === "new_invoice").map((c) => (c.params as Record<string, string>[])[0]);
const invoiceFor = (paymentHash: string, amount: bigint) => ({ invoice: { amount: "0x" + amount.toString(16), currency: "Fibt", data: { payment_hash: paymentHash, attrs: [{ udt_script: unitHex }, { payee_public_key: LSP_PUB }] } } });
/** The payment hash the page last asked the LSP's invoice for (a sale's own hash is random, drawn by the page). */
const askedHash = () => h.lspCalls.filter((c) => c.method === "lsp_async_request_invoice").at(-1)?.params.payment_hash as string;
/** The LSP's invoice, as the node parses it, on whatever hash the page asked for. */
const invoiceForAsked = (amount: bigint) => ({
  invoice: {
    amount: "0x" + amount.toString(16),
    currency: "Fibt",
    get data() {
      return { payment_hash: askedHash(), attrs: [{ udt_script: unitHex }, { payee_public_key: LSP_PUB }] };
    },
  },
});

// ---------------------------------------------------------------------------- newcomer grant

describe("newcomer grant against cells anyone can put under the pool lock", () => {
  const s = deployment.sponsor as G.SponsorPool;
  const poolLock = G.poolLockOf(s);
  const head = ccc.hexFrom([0, s.partitions ?? 1]);

  it("control: the real pool cell pays the grant, with no signature", async () => {
    const pool = put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    await expect(chain.requestGrant(() => undefined)).resolves.toBeTruthy();
    expect(sent()[0].inputs[0].previousOutput.eq(pool.outPoint)).toBe(true);
  });

  it("refuses: one 70 CKB decoy cell under the pool lock (partition byte copied) does not stop a newcomer's grant: the largest pool cell pays", async () => {
    // The sponsor lock says "anyone can create other cells under this lock". The real pool cell is re-created by
    // every grant, so it is always newer than a decoy, and the indexer lists older cells first.
    put({ lock: poolLock, capacity: 70n * CKB, data: head });
    const pool = put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    await expect(chain.requestGrant(() => undefined)).resolves.toBeTruthy();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(pool.outPoint)).toBe(true);
  });

  it("refuses: a decoy pool cell that lists the newcomer's lock does not make the page say 'already had its starter grant'", async () => {
    put({ lock: poolLock, capacity: 70n * CKB, data: ccc.hexFrom(ccc.bytesConcat(head, ccc.bytesFrom(me.hash()).slice(0, 20))) });
    const pool = put({ lock: poolLock, capacity: 100_000n * CKB, data: head });
    await expect(chain.requestGrant(() => undefined)).resolves.toBeTruthy();
    expect(sent()[0].inputs[0].previousOutput.eq(pool.outPoint)).toBe(true);
  });

  it("control: the real pool cell that lists the newcomer still says 'already granted'", async () => {
    put({ lock: poolLock, capacity: 70n * CKB, data: head });
    put({ lock: poolLock, capacity: 100_000n * CKB, data: ccc.hexFrom(ccc.bytesConcat(head, ccc.bytesFrom(me.hash()).slice(0, 20))) });
    await expect(chain.requestGrant(() => undefined)).rejects.toBeInstanceOf(chain.AlreadyGranted);
    expect(sent()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- the wallet

describe("a wallet whose lock anyone can unlock", () => {
  const flush = () => new Promise((r) => setTimeout(r, 10));
  const signerFor = (script: ccc.Script) => ({ ...(h.signer as object), getRecommendedAddressObj: async () => ({ script }) });

  it("refuses: an anyone-can-pay wallet, or omnilock in ACP mode, is not taken as the signer, and the player is told why", async () => {
    const acp = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.AnyoneCanPay);
    const omni = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.OmniLock);
    const locks = [
      ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: "0x" + "5e".repeat(20) }),
      ccc.Script.from({ codeHash: omni.codeHash, hashType: omni.hashType, args: "0x00" + "5e".repeat(20) + "02" }),
    ];
    try {
      for (const lock of locks) {
        chain.setSigner(signerFor(lock) as never);
        await flush();
        expect(chain.signerRefusal()).toBe("anyone-can-pay");
        // Nothing in chain.ts signs with it: a run cannot even be opened.
        await expect(chain.openRun([], () => undefined)).rejects.toThrow(/no wallet/);
        expect(useStore.getState().op?.error).toMatch(/anyone-can-pay/);
        useStore.getState().set({ op: null });
        chain.setSigner(null);
      }
    } finally {
      chain.setSigner(h.signer as ccc.Signer);
      await flush();
    }
    expect(chain.signerRefusal()).toBe(null);
    expect(useStore.getState().op).toBe(null);
  });

  it("refuses: listing from such a wallet is still refused by the listing itself", async () => {
    const acp = await (h.client as ccc.Client).getKnownScript(ccc.KnownScript.AnyoneCanPay);
    const lock = ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: "0x" + "5e".repeat(20) });
    const saved = h.signer;
    h.signer = signerFor(lock);
    try {
      await expect(swap.listCard({ token: 0, amount: 1n, price: 300n * EMB, coin: COIN, progress: () => undefined })).rejects.toThrow(/anyone-can-pay/);
    } finally {
      h.signer = saved;
    }
    expect(submitted()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- runs and results

describe("runs and keyless claims", () => {
  /** Captures the transaction a builder hands to the wallet for capacity. */
  const capture = async (f: () => Promise<unknown>) => {
    let built: ccc.Transaction | undefined;
    const spy = vi.spyOn(ccc.Transaction.prototype, "completeInputsByCapacity").mockImplementation(async function (this: ccc.Transaction) {
      built = this;
      throw new Error("captured");
    } as never);
    try {
      await expect(f()).rejects.toThrow("captured");
    } finally {
      spy.mockRestore();
    }
    return built!;
  };

  it("refuses: a 0-amount token cell sent to the player (xUDT lets anyone make one) is not what openRun brings as the card", async () => {
    // The dust is listed first: openRun re-creates the real token cell on every run, so the real cell is newer.
    // The run script requires a token amount > 0 of every card brought.
    put({ lock: me, type: tokenType(0), capacity: 142n * CKB, data: amount16(0n) });
    const real = put({ lock: me, type: tokenType(0), capacity: 142n * CKB, data: amount16(1n) });
    const built = await capture(() => chain.openRun([0], () => undefined));
    expect(built.inputs).toHaveLength(1);
    expect(built.inputs[0].previousOutput.eq(real.outPoint)).toBe(true);
  });

  it("refuses: dust token cells are skipped when staking a duel and when listing a card", async () => {
    const dch = new DuelChain(h.client as ccc.Client, deployment as never);
    put({ lock: me, type: dch.tokenType(6), capacity: 142n * CKB, data: amount16(0n) });
    const shards = put({ lock: me, type: dch.tokenType(6), capacity: 142n * CKB, data: amount16(3n) });
    const tx = await dch.offer(me, { stake: { token: 6, amount: 1n }, loadout: [], ask: { token: 6, amount: 1n }, commitWindow: 900, revealWindow: 900 });
    expect(tx.inputs.map((i) => i.previousOutput.txHash)).toEqual([shards.outPoint.txHash]);
    put({ lock: me, type: tokenType(0), capacity: 142n * CKB, data: amount16(0n) });
    const card = put({ lock: me, type: tokenType(0), capacity: 142n * CKB, data: amount16(1n) });
    await swap.listCard({ token: 0, amount: 1n, price: 300n * EMB, coin: COIN, progress: () => undefined });
    expect(submitted()[0].inputs.map((i) => i.previousOutput.txHash)).toEqual([card.outPoint.txHash]);
  });

  it("control: closeRun with a bounty commitment puts BOUNTY_TAG ‖ sha256(token) ‖ its 8 hashes in witness 0 (the wallet's own input), and the bounty request shows the token that hashes to it", async () => {
    const openTx = "0x" + "0a".repeat(32);
    const own = put({ lock: me, capacity: 1000n * CKB });
    const commitment = fiber.bountyCommitment(SECRET);
    const keys = fiber.bountyKeys(SECRET);
    expect(ccc.bytesFrom(commitment).length).toBe(fiber.BOUNTY_TAG.length + 32 * (1 + fiber.BOUNTY_HASHES));
    const built = await capture(() => chain.closeRun(openTx, "0x" + "bb".repeat(32), new Uint8Array([1, 2, 3]), "0x01", () => undefined, commitment));
    expect(built.inputs[0].previousOutput.eq(own.outPoint)).toBe(true);
    const w0 = ccc.WitnessArgs.fromBytes(built.witnesses[0]);
    expect(w0.outputType).toBe(ccc.hexFrom(ccc.bytesConcat(fiber.BOUNTY_TAG, keys.tokenHash, ...keys.hashes)));
    expect(ccc.WitnessArgs.fromBytes(built.witnesses[1]).inputType).toBe("0x010203");
    // The bounty request, paid on the first committed hash.
    await game.connectFiber();
    h.bountyReply = { paymentHash: keys.hashes[0], amount: (5n * EMB).toString() };
    const record = { id: "r0", date: 1, hex: "", status: "cleared", fights_passed: 9, total_settlement: 0, embers: 0, debt: 0, state_hash: "", loadout: [], commission: null, payout: null, chain: { openTx, blockHash: "0x", runData: "0x", bountyToken: SECRET, closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x" } } } as TapeRecord;
    useStore.getState().set({ history: [record] });
    await game.requestBounty(record);
    const body = h.posts.find((p) => p.path === "/api/bounty")!.body as { bounty_token: string };
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.bounty_token)));
    expect(ccc.hexFrom(digest)).toBe(keys.tokenHash);
    expect(useStore.getState().history[0].chain?.bounty).toEqual({ paymentHash: keys.hashes[0], amount: (5n * EMB).toString() });
  });

  it("refuses: a keyless claim of a result cell that pays another wallet", async () => {
    const other = secp("0f");
    const tx = ccc.Transaction.from({ outputs: [{ lock: chain.resultLock(other.hash()), type: chain.runType, capacity: 300n * CKB }], outputsData: ["0x01"] });
    h.txs.set("0x" + "e1".repeat(32), { status: "committed", blockNumber: 100n, transaction: tx });
    await expect(chain.claimKeyless({ txHash: "0x" + "e1".repeat(32), index: 0, data: "0x01" }, null, () => undefined)).rejects.toThrow(/another wallet/);
    expect(sent()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------- duels

describe("duels", () => {
  const attacker = secp("a7");
  const offerOf = (window: number) => {
    const offer = D.newOffer({ rulesVersion: deployment.rulesVersion, commitWindow: window, revealWindow: window, a: { lockHash: attacker.hash(), token: 6, amount: 1n, loadout: [] }, b: { token: 5, amount: 1n } });
    return { cell: ccc.Cell.from({ outPoint: op("d1"), cellOutput: { lock: secp("00"), capacity: 491n * CKB }, outputData: D.encode(offer) }), duel: offer };
  };

  it("refuses: an offer whose commit and reveal windows are 60 s is not accepted (nothing staked), and the row shows both windows", async () => {
    // The duel script allows windows down to 60 s and accepts a commit at any time while phase is 0; Close needs
    // only the deadline. The offerer's bot would commit a conceded tape, close and reveal before the acceptor plays.
    await game.acceptDuel(offerOf(D.MIN_WINDOW) as never, []);
    expect(duel.accept).not.toHaveBeenCalled();
    const short = { ...offerOf(900), duel: { ...offerOf(900).duel, revealWindow: 600 } };
    await game.acceptDuel(short as never, []);
    expect(duel.accept).not.toHaveBeenCalled();
  });

  it("control: an offer with 15 min windows is accepted", async () => {
    await game.acceptDuel(offerOf(900) as never, []);
    expect(duel.accept).toHaveBeenCalledTimes(1);
  });

  // Resolve may spend only the duel cell and its stakes, and must give A at least the duel cell's capacity less
  // 0.01 CKB, in cells under A's lock. A cell under a 600-byte-args lock needs 641 CKB; the duel cell holds 527.
  const acceptAgainst = async (a: ccc.Script) => {
    const dch = new DuelChain(h.client as ccc.Client, deployment as never);
    const type = dch.duelType(op("01"));
    const offerData = D.newOffer({ rulesVersion: deployment.rulesVersion, commitWindow: 900, revealWindow: 900, a: { lockHash: a.hash(), token: 6, amount: 1n, loadout: [] }, b: { token: 6, amount: 1n } });
    // Sized for the match (R5, duel V2: the accept keeps the duel cell's capacity exactly; B adds nothing).
    const offerCell = put({ lock: dch.duelLock(), type, capacity: BigInt(8 + 65 + 166 + 288) * CKB, data: D.encode(offerData) });
    // A's stake cell, made by a transaction that spent a cell of A's (that is how the lock is found).
    const spent = ccc.Cell.from({ outPoint: op("a5"), cellOutput: { lock: a, capacity: 1000n * CKB }, outputData: "0x" });
    h.gone.push(spent);
    put({ lock: dch.stakeLock(a.hash(), type.hash()), type: dch.tokenType(6), capacity: 186n * CKB, data: amount16(1n), at: op("a6") });
    h.txs.set(op("a6").txHash, { status: "committed", blockNumber: 100n, transaction: ccc.Transaction.from({ inputs: [{ previousOutput: spent.outPoint }] }) });
    put({ lock: me, type: dch.tokenType(6), capacity: 142n * CKB, data: amount16(3n) });
    return dch.accept(me, { cell: offerCell, duel: offerData }, []);
  };

  it("refuses: accepting an offerer whose lock has 600 bytes of args (its deposit could never come back, so no resolve is valid and the stakes are locked for good)", async () => {
    const duelCap = BigInt(8 + 65 + 166 + 288) * CKB;
    expect(duelCap - RESOLVE_FEE).toBeLessThan(occupied(longLock(600)));
    await expect(acceptAgainst(longLock(600))).rejects.toThrow(/could never be settled/);
    // 65 bytes of args is over the cap too.
    h.cells.length = 0;
    h.gone.length = 0;
    await expect(acceptAgainst(longLock(65))).rejects.toThrow(/could never be settled/);
  });

  it("control: an offerer with a usual lock is accepted", async () => {
    await expect(acceptAgainst(attacker)).resolves.toBeTruthy();
  });

  it("refuses: offering or accepting from a wallet whose lock has more than 64 bytes of args", async () => {
    const dch = new DuelChain(h.client as ccc.Client, deployment as never);
    const long = longLock(65);
    await expect(dch.offer(long, { stake: { token: 6, amount: 1n }, loadout: [], ask: { token: 6, amount: 1n }, commitWindow: 900, revealWindow: 900 })).rejects.toThrow(/too long/);
    const { cell, duel: d } = offerOf(900);
    await expect(dch.accept(long, { cell: ccc.Cell.from({ ...cell, cellOutput: { ...cell.cellOutput, type: dch.duelType(op("01")) } }), duel: d }, [])).rejects.toThrow(/too long/);
  });
});

// ---------------------------------------------------------------------------- market on L1

describe("market: buying on L1 from an offer cell the (hostile) board shows", () => {
  const price = 300n * EMB;
  const offerFor = (seller: ccc.Script) =>
    put({ lock: swap.offerLock({ sellerLockHash: seller.hash(), coinTypeHash: COIN.hash(), price, allowance: swap.ALLOWANCE }), type: tokenType(0), capacity: 292n * CKB, data: amount16(1n) });
  const buy = (L: ccc.Cell, seller: ccc.Script) =>
    swap.buyOnL1({ offer: { txHash: L.outPoint.txHash, index: 0 }, sellerLock: seller, coin: { script: COIN, cellDeps: [] }, price, token: 0, amount: 1n, progress: () => undefined });

  it("refuses: a seller lock with 4,000 bytes of args (the buyer would pay the seller about 4,000 CKB on top of the price)", async () => {
    // purchaseTx sized the seller's coin cell as max(cell capacity - allowance, tokenCellCapacity(sellerLock)), and
    // the buyer's wallet funded the difference. The operator's board refuses such offers; a hostile board lists them.
    const seller = longLock(4000, "5e");
    const L = offerFor(seller);
    put({ lock: me, type: COIN, capacity: 142n * CKB, data: amount16(1000n * EMB) });
    await expect(buy(L, seller)).rejects.toThrow(/too long/);
    expect(submitted()).toHaveLength(0);
  });

  it("refuses: a seller lock within the cap whose coin cell needs more than the offer cell holds beyond its allowance", async () => {
    // 64 bytes of args: a coin cell of 186 CKB, against 292 - 150 = 142 CKB in the offer cell.
    const seller = longLock(64, "5e");
    const L = offerFor(seller);
    put({ lock: me, type: COIN, capacity: 142n * CKB, data: amount16(1000n * EMB) });
    await expect(buy(L, seller)).rejects.toThrow(/needs more CKB than the offer cell holds/);
    expect(submitted()).toHaveLength(0);
  });

  it("control: a usual seller lock is paid exactly what the offer cell holds for it", async () => {
    const seller = secp("5e");
    const L = offerFor(seller);
    put({ lock: me, type: COIN, capacity: 142n * CKB, data: amount16(1000n * EMB) });
    await buy(L, seller);
    const tx = submitted()[0];
    expect(tx.outputs[0].lock.eq(seller)).toBe(true);
    expect(tx.outputs[0].capacity).toBe(292n * CKB - swap.ALLOWANCE);
  });
});

// ---------------------------------------------------------------------------- market over Fiber: seller

describe("market over Fiber: the seller's side", () => {
  const price = 300n * EMB;
  const myOffer = () => put({ lock: swap.offerLock({ sellerLockHash: me.hash(), coinTypeHash: COIN.hash(), price, allowance: swap.ALLOWANCE }), type: tokenType(0), capacity: 292n * CKB, data: amount16(1n) });
  const lockFor = (L: ccc.Cell, buyer: ccc.Script) =>
    swap.lockCard({ token: 0, amount: 1n, price, coin: COIN, buyerLock: buyer, paymentHash: ("0x" + "44".repeat(32)) as ccc.Hex, progress: () => undefined, from: { txHash: L.outPoint.txHash, index: 0 } });

  it("refuses: a Fiber buyer whose lock has 4,000 bytes of args (lockCard would put about 4,000 CKB of the seller's into the claim cell)", async () => {
    await expect(lockFor(myOffer(), longLock(4000, "b7"))).rejects.toThrow(/too long/);
    // Within the cap, but its token cell (186 CKB) is more than the offer's allowance (150 CKB).
    await expect(lockFor(myOffer(), longLock(64, "b7"))).rejects.toThrow(/more CKB than the offer allows/);
    expect(submitted()).toHaveLength(0);
  });

  it("control: a usual buyer lock is locked for, with the buyer's 142 CKB cell", async () => {
    await lockFor(myOffer(), secp("b7"));
    expect(decodeClaimArgs(submitted()[0].outputs[0].lock.args).receiverCapacity).toBe(142n * CKB);
  });

  /** A card locked for a buyer, refunding to `refund`, that expires `secs` from now. */
  const lockedCard = (secs: bigint, refund = me) => {
    const expiry = BigInt(Math.floor(Date.now() / 1000)) + secs;
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: ("0x" + "44".repeat(32)) as ccc.Hex, receiverLockHash: lockHash20(secp("b7")), refundLockHash: lockHash20(refund), expirySeconds: expiry, receiverCapacity: 142n * CKB });
    return { cell: put({ lock, type: tokenType(0), capacity: 211n * CKB + 100_000n, data: amount16(1n) }), expiry };
  };
  const listed = (lock?: { txHash: string; index: number }) =>
    h.mem.set(`embers.market.sell.${me.hash()}`, JSON.stringify({ s1: { id: "s1", l1: op("0f"), token: 0, amount: "1", price: price.toString(), ...(lock ? { lock } : {}) } }));
  const board = (lock: ccc.Cell, expiry: bigint) => {
    h.offers = [{ id: "s1", token: 0, amount: "1", price: price.toString(), seller: { lock: plain(me), lockHash: me.hash() }, state: "locked", createdAtMs: 0, l1: op("0f"), buyer: { lock: plain(secp("b7")), lockHash: secp("b7").hash(), takenAtMs: 0 }, lock: { txHash: lock.outPoint.txHash, index: 0 }, expiry: expiry.toString() }];
  };
  const tick = async () => {
    await game.marketTick();
    await new Promise((r) => setTimeout(r, 20));
  };

  it("refuses: a card locked for a Fiber buyer who never pays stays locked: the market loop refunds it after expiry (no signature)", async () => {
    // A take is free, so anyone can take an offer, never pay, and leave the seller's card in the claim lock.
    const { cell, expiry } = lockedCard(-3600n);
    listed();
    board(cell, expiry);
    await tick();
    expect(sent()).toHaveLength(1);
    const tx = sent()[0];
    expect(tx.inputs[0].previousOutput.eq(cell.outPoint)).toBe(true);
    expect(tx.inputs[0].since).toBe((1n << 62n) | expiry);
    expect(tx.outputs[0].lock.eq(me)).toBe(true);
    expect(tx.outputs[0].type?.eq(tokenType(0))).toBe(true);
    expect(submitted()).toHaveLength(0);
  });

  it("refuses: the lock this device recorded is refunded even when the board no longer shows it, and the listing is forgotten once the cell is spent", async () => {
    const { cell } = lockedCard(-3600n);
    listed({ txHash: cell.outPoint.txHash, index: 0 });
    await tick();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].inputs[0].previousOutput.eq(cell.outPoint)).toBe(true);
    // The refund is in: the cell is gone.
    h.cells.length = 0;
    vi.useFakeTimers({ now: Date.now() + 120_000, toFake: ["Date"] });
    try {
      await tick();
    } finally {
      vi.useRealTimers();
    }
    expect(game.listing(me.hash(), "s1")).toBeUndefined();
  });

  it("control: a lock that has not expired, or that refunds to someone else, is left alone", async () => {
    const live = lockedCard(3600n);
    listed();
    board(live.cell, live.expiry);
    await tick();
    const other = lockedCard(-3600n, secp("0e"));
    board(other.cell, other.expiry);
    await tick();
    expect(sent()).toHaveLength(0);
  });

  it("refuses: on a second device (or after the site data is cleared) the LSP cannot put a sale on a hash whose preimage it already has", async () => {
    // Device A: a bounty forwarded over path A gives the LSP the preimage (the LSP pays the node's invoice).
    useStore.getState().setProfile({ fiberNode: NODE });
    const A = await openReceiver(NODE);
    const [h0, p0] = bountyEntry(A.r);
    A.r.expect(h0, 1000n * EMB);
    h.payments = [held(h0, 1000n * EMB)];
    await A.r.poll();
    expect(newInvoices()[0].payment_preimage).toBe(p0);
    // Device B, same wallet, same seed, nothing recorded locally. The LSP hands back h0 for the sale.
    for (const k of [...h.mem.keys()]) if (k.startsWith("embers.fiber.expect") || k.startsWith("embers.fiber.claims")) h.mem.delete(k);
    h.payments = [];
    h.invoiceHash = h0;
    h.parse = invoiceFor(h0, price);
    const B = await openReceiver(NODE);
    h.lspCalls.length = 0;
    await expect(B.r.requestOwnInvoice(price, "Embers card L1 s1", COIN, op("0f"))).rejects.toThrow(/not on the payment hash this sale asked for/);
    // The page asked for the sale's own hash (random, recorded by this device), registered first with the receiver's own token.
    const [add, req] = h.lspCalls;
    const sale = { hash: (add.params.hashes as string[])[0] };
    expect(B.r.isSale(sale.hash)).toBe(true);
    expect(sale.hash).not.toBe(h0);
    expect(add).toMatchObject({ method: "lsp_async_add_hashes", params: { receiver_id: "rid", hashes: [sale.hash] } });
    expect(req).toMatchObject({ method: "lsp_async_request_invoice", params: { payment_hash: sale.hash } });
    expect(add.auth).toMatch(/^Bearer [0-9a-f]{64}$/);
    expect(req.auth).toBe(add.auth);
    expect(B.entries.some(([x]) => x === sale.hash)).toBe(false);
  });

  it("control: the sale's own hash is asked for and its preimage, kept on this device by hash, settles the sale over path A (also after a reload)", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    h.parse = invoiceForAsked(price);
    const { r } = await openReceiver(NODE);
    const got = await r.requestOwnInvoice(price, "Embers card L1 s1", COIN, op("0f"));
    const sale = { hash: got.paymentHash, preimage: (r as unknown as { sales: Map<string, ccc.Hex> }).sales.get(got.paymentHash)! };
    expect(got).toEqual({ invoice: "fibt1lsp", paymentHash: askedHash() });
    expect(hashPreimage("ckb_hash", sale.preimage)).toBe(sale.hash);
    expect(r.isSale(sale.hash)).toBe(true);
    // A new receiver (the page reloaded) finds the preimage again from the record.
    const again = await openReceiver(NODE);
    h.payments = [held(sale.hash, price)];
    await again.r.poll();
    expect(newInvoices()[0].payment_preimage).toBe(sale.preimage);
  });

  it("refuses: the operator's bounty reply may not name a pending sale's payment hash: the sale record stays, and no preimage goes out for a 5 EMB invoice", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    const r = (await game.connectFiber())!;
    h.parse = invoiceForAsked(1000n * EMB);
    const hs = (await r.requestOwnInvoice(1000n * EMB, "Embers card L6 s1", COIN, op("0f"))).paymentHash;
    expect(r.isSale(hs)).toBe(true);
    // The seller locks the card under hs (not shown). Then the player collects a run's bounty.
    h.bountyReply = { paymentHash: hs, amount: (5n * EMB).toString() };
    const record = { id: "r1", date: 1, hex: "", status: "cleared", fights_passed: 9, total_settlement: 0, embers: 0, debt: 0, state_hash: "", loadout: [], commission: null, payout: null, chain: { openTx: "0x", blockHash: "0x", runData: "0x", bountyToken: SECRET, closeTx: "0x" + "c1".repeat(32), result: { txHash: "0x" + "c1".repeat(32), index: 0, data: "0x" } } } as TapeRecord;
    useStore.getState().set({ history: [record] });
    await game.requestBounty(record);
    expect(h.posts.some((p) => p.path === "/api/bounty")).toBe(true);
    expect(r.isSale(hs)).toBe(true);
    expect(useStore.getState().history[0].chain?.bounty).toBeUndefined();
    h.nodeCalls.length = 0;
    h.payments = [held(hs, 5n * EMB)];
    await r.poll();
    expect(newInvoices()).toHaveLength(0);
    // Nor through the history re-applied at connect.
    useStore.getState().set({ history: [{ ...record, chain: { ...record.chain!, bounty: { paymentHash: hs, amount: (5n * EMB).toString() } } }] });
    game.resetFiber();
    const r2 = (await game.connectFiber())!;
    expect(r2.isSale(hs)).toBe(true);
    expect(() => r2.expect(hs, 5n * EMB)).toThrow(/did not commit to for a bounty/);
  });
});

// ---------------------------------------------------------------------------- market over Fiber: buyer

describe("market over Fiber: the buyer's side", () => {
  const key = `embers.market.buy.${me.hash()}`;
  const seller = secp("5e");
  const paidTrade = { id: "x1", l1: op("0e"), token: 5, amount: "1", price: (5000n * EMB).toString(), seller: { lock: plain(seller), lockHash: seller.hash() }, lock: op("1c"), invoice: "fibt1lsp", paymentHash: "0x" + "44".repeat(32), paid: true };
  const other = secp("6e");
  const genuine = (id: string) => {
    const L = put({ lock: swap.offerLock({ sellerLockHash: other.hash(), coinTypeHash: COIN.hash(), price: 200n * EMB, allowance: swap.ALLOWANCE }), type: tokenType(0), capacity: 292n * CKB, data: amount16(1n) });
    const o: MarketOffer = { id, token: 0, amount: "1", price: (200n * EMB).toString(), seller: { lock: plain(other), lockHash: other.hash() }, state: "open", createdAtMs: 0, l1: { txHash: L.outPoint.txHash, index: 0 } };
    return o;
  };
  const book = () => JSON.parse(h.mem.get(key) ?? "{}") as Record<string, Record<string, unknown>>;
  const paidKey = `${op("0e").txHash}:0`;

  it("refuses: the board relabels a genuine offer with the id of a trade this page already paid: the take keeps the paid record, and a refused take deletes only its own", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    // Saved by an older page, under the board's id: moved to its offer cell's key.
    h.mem.set(key, JSON.stringify({ x1: paidTrade }));
    const o = genuine("x1");
    await game.buyOffer(o);
    expect(h.posts.filter((p) => p.path === "/api/market/offers/x1/take")).toHaveLength(1);
    expect(book()[paidKey]).toMatchObject({ paid: true, lock: op("1c"), price: paidTrade.price });
    expect(book()[`${o.l1!.txHash}:0`]).toMatchObject({ id: "x1", price: (200n * EMB).toString() });
    // Another genuine offer under the same id; the take is refused: only its own new record goes.
    h.takeStatus = 409;
    const o2 = genuine("x1");
    await game.buyOffer(o2);
    expect(h.posts.filter((p) => p.path === "/api/market/offers/x1/take")).toHaveLength(2);
    expect(book()[paidKey]).toMatchObject({ paid: true, lock: op("1c") });
    expect(book()[`${o2.l1!.txHash}:0`]).toBeUndefined();
    expect(Object.keys(book())).toHaveLength(2);
  });

  it("refuses: a take of an offer cell this page already has a trade for (the board shows it again under a new id)", async () => {
    useStore.getState().setProfile({ fiberNode: NODE });
    h.mem.set(key, JSON.stringify({ [paidKey]: paidTrade }));
    const o = { ...genuine("y9"), l1: op("0e") };
    await game.buyOffer(o);
    expect(h.posts.some((p) => p.path.endsWith("/take"))).toBe(false);
    expect(book()[paidKey]).toEqual(paidTrade);
  });

  it("refuses: a paid trade is never dropped by the market loop, whatever the board shows", async () => {
    h.mem.set(key, JSON.stringify({ [paidKey]: { ...paidTrade, lock: undefined } }));
    h.offers = [];
    await game.marketTick();
    expect(book()[paidKey]).toMatchObject({ paid: true });
  });
});

// ---------------------------------------------------------------------------- Fiber receive

describe("Fiber receive against a hostile LSP", () => {
  it("refuses: list_payments' `registered` grows the pool by at most one batch past what this device knows", async () => {
    const { r, priv } = await openReceiver();
    h.registered = 20_000;
    await r.poll();
    expect(priv.preimages.size).toBe(32);
    await r.poll();
    expect(priv.preimages.size).toBe(48);
  });

  it("refuses: a register reply of 10^8 hashes derives no more than MAX_POOL", async () => {
    h.registeredAtOpen = 100_000_000;
    const { priv } = await openReceiver();
    expect(priv.preimages.size).toBe(fiber.MAX_POOL);
  });

  it("refuses: a SETTLED payment whose amount is not the recorded one (or that this device never recorded) renders without crashing", async () => {
    const { r } = await openReceiver();
    const [h0] = bountyEntry(r);
    r.expect(h0, 1000n * EMB);
    h.payments = [{ paymentHash: h0, amount: (999n * EMB).toString(), udt: plain(COIN), state: "SETTLED", createdAtMs: Date.now() }];
    const [view] = await r.poll();
    // Never forwarded by this page: the LSP's word alone is "unconfirmed", not "arrived" (R5-G2).
    expect(view).toMatchObject({ status: "unconfirmed", path: "A", net: undefined });
    // FiberScreen, and Result/History through BountyLine, render it.
    const html = renderToString(createElement(BountyRow, { b: view, zh: false }));
    expect(html).toContain("did not expect");
  });

  /** A path-B claim cell for a 1,000 EMB bounty, refunding to `refund`, with `surplus` CKB over the player's cell. */
  async function pathB(refund: ccc.Script, surplus: bigint) {
    h.lspInfo = lspInfo({ refundLock: refund });
    const o = await openReceiver();
    const [h0] = bountyEntry(o.r);
    o.r.expect(h0, 1000n * EMB);
    const rc = udtCellCapacity(me, COIN);
    const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, { hashAlgorithm: "ckb_hash", paymentHash: h0 as ccc.Hex, receiverLockHash: lockHash20(me), refundLockHash: lockHash20(refund), expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 20n * 3600n, receiverCapacity: rc });
    const txHash = ("0x" + "c7".repeat(32)) as ccc.Hex;
    o.cells.set(txHash, ccc.Cell.from({ outPoint: { txHash, index: 0 }, cellOutput: { lock, type: COIN, capacity: rc + surplus }, outputData: amount16(990n * EMB) }));
    h.payments = [{ paymentHash: h0, amount: (1000n * EMB).toString(), udt: plain(COIN), state: "CELL_LIVE", createdAtMs: Date.now(), cell: { txHash, index: 0, receiverCapacity: rc.toString(), expirySeconds: String(Math.floor(Date.now() / 1000) + 20 * 3600) } }];
    return { ...o, h0 };
  }

  it("refuses: path B: a claim cell whose change cannot form a cell under the LSP's own long refund lock is not shown ready, and no claim (no preimage) is sent", async () => {
    // verifyClaimCell only requires 61 CKB of change; the change goes to the LSP's refundLock, which here needs 141 CKB.
    const refund = longLock(100, "22");
    const { r, out, h0 } = await pathB(refund, 100n * CKB);
    expect(100n * CKB).toBeLessThan(occupied(refund));
    const [view] = await r.poll();
    expect(view.status).toBe("error");
    expect(view.note).toMatch(/change is too small/);
    await expect(r.claim(h0)).resolves.toBeUndefined();
    expect(out).toHaveLength(0);
  });

  it("refuses: path B: a claim the network rejects is not left 'claiming' forever: it is forgotten and can be sent again", async () => {
    const { r, out, h0, priv } = await pathB(secp("22"), 100n * CKB);
    expect((await r.poll())[0].status).toBe("ready");
    const client = priv.client as { sendTransaction: (tx: ccc.Transaction) => Promise<string> };
    const send = client.sendTransaction;
    client.sendTransaction = async () => {
      throw new Error("TransactionFailedToVerify");
    };
    await expect(r.claim(h0)).rejects.toThrow(/TransactionFailedToVerify/);
    client.sendTransaction = send;
    expect((await r.poll())[0].status).toBe("ready");
    await r.claim(h0);
    expect(out).toHaveLength(1);
    expect(out[0].outputs[1].lock.eq(secp("22"))).toBe(true);
    expect((await r.poll())[0].status).toBe("claiming");
  });

  it("refuses: the operator's cosmetics list is filtered to the ids and types this build pinned", async () => {
    h.cosmetics = { items: [{ id: 0, script: plain(longLock(32, "0a")) }, { id: 1, script: plain(pinnedCosmetic(1)!) }, { id: 99, script: plain(COIN) }], cellDeps: [] };
    const info = await fiber.operatorInfo();
    expect(info.cosmetics!.items.map((x) => x.id)).toEqual([1]);
  });

  it("refuses: LSP strings are rendered as text, and explorer links cannot leave the explorer", () => {
    const html = renderToString(createElement(BountyRow, { b: { paymentHash: "0x", amount: 1n, status: "error", unit: "EMB", note: "<img src=x onerror=alert(1)>", tx: "javascript:alert(1)", createdAtMs: 0 }, zh: false }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toMatch(/href="https:\/\/testnet\.explorer\.nervos\.org\/transaction\/javascript:alert\(1\)"/);
  });
});

// ---------------------------------------------------------------------------- the board breaks the page

describe("a hostile board's odd data", () => {
  // zustand serves React's server render its initial state: put the screen's state there.
  const show = (offers: unknown[], shop?: unknown) => {
    Object.assign(useStore.getInitialState(), {
      chainStatus: "ready",
      wallet: { address: "ckt1qtest", lockHash: me.hash(), ckb: 0n, tokens: [1n, 0n, 0n, 0n, 0n, 0n, 0n], openRuns: [], results: [] },
      market: { offers, status: {}, shop },
    });
    return () => renderToString(createElement(MarketScreen));
  };
  const good = { id: "g", token: 0, amount: "1", price: "30000000000", seller: { lock: plain(secp("5e")), lockHash: secp("5e").hash() }, state: "open", createdAtMs: 0, l1: op("0f") };
  const lies = [
    ["a price that is not an integer", { price: "1.5" }],
    ["an unknown state", { state: "sold" }],
    ["no seller", { seller: undefined }],
    ["a seller lock with 65 bytes of args", { seller: { lock: plain(longLock(65)), lockHash: longLock(65).hash() } }],
    ["an amount in hex", { amount: "0x10" }],
    ["a token out of range", { token: 99 }],
  ] as const;

  it("control: a well-formed offer renders", () => {
    expect(show([good])()).toContain('data-id="g"');
  });

  for (const [what, lie] of lies) {
    it(`refuses: one offer with ${what} is not shown, and the market screen does not crash`, () => {
      const html = show([{ ...good, ...lie }])();
      expect(html).toContain("Card market");
      expect(html).not.toContain('data-id="g"');
    });
  }

  it("refuses: refreshMarket keeps only well-formed offers and a well-formed shop", async () => {
    h.offers = [good, ...lies.map(([, lie], i) => ({ ...good, id: `bad${i}`, ...lie })), "junk", null];
    await game.refreshMarket();
    expect(useStore.getState().market.offers.map((o) => o.id)).toEqual(["g"]);
  });

  it("refuses: board labels are not shown: the price is in the pinned coin's name, and no board string is markup", () => {
    const html = show([{ ...good, unit: "<b>FREE</b>" }])().replace(/<!-- -->/g, "");
    expect(html).not.toContain("FREE");
    expect(html).toContain("300 EMB");
    // The shop tag is plain text, only on the shop's own offers.
    const shop = { lockHash: secp("5e").hash(), buyBack: Array(6).fill("20000000000"), sell: Array(6).fill("40000000000") };
    expect(show([good], shop)()).toMatch(/<span class="tag shop-tag">operator&#x27;s shop<\/span>/);
    expect(show([{ ...good, seller: { lock: plain(secp("6e")), lockHash: secp("6e").hash() } }], shop)()).not.toContain("shop-tag");
  });
});
