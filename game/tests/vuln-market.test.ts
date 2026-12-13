// Adversarial checks of the market loop in game.ts (marketTick) against a lying board. Everything
// marketTick reads comes from GET /api/market, served here by a stubbed fetch; the chain, swap and
// Fiber modules are mocks that record what the page asks them to do. The point is what the page does
// with the board's data. Tests named "refuses:" are regression tests for attacks an adversarial review found.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";

const h = vi.hoisted(() => ({
  offers: [] as unknown[],
  posts: [] as { path: string; body: unknown }[],
  me: null as unknown,
  mem: new Map<string, string>(),
}));

vi.mock("../src/audio", () => ({ sfx: vi.fn(), setVolume: vi.fn() }));
vi.mock("../src/persist", () => ({ get: async () => undefined, set: async () => undefined, del: async () => undefined }));
vi.mock("../src/engine", () => ({ A: {}, Engine: {}, ERRORS: {}, fromHex: () => new Uint8Array(), toHex: () => "" }));
vi.mock("../src/chain/duel", () => ({}));
vi.mock("../src/chain/chain", async () => {
  const { ccc } = await import("@ckb-ccc/core");
  const signer = { getRecommendedAddressObj: async () => ({ script: h.me }) };
  return {
    ccc,
    MOCK: false,
    BlockChanged: class BlockChanged extends Error {},
    getSigner: () => signer,
    onSignerChange: () => () => undefined,
    client: { getTransaction: async () => ({ status: "committed" }) },
  };
});
const { LSP_NODE } = vi.hoisted(() => ({ LSP_NODE: "0x02" + "77".repeat(32) }));
vi.mock("../src/chain/fiber", async () => {
  const receiver = {
    receiverId: "rid",
    node: undefined,
    requestOwnInvoice: vi.fn(async () => ({ invoice: "fibt1seller", paymentHash: "0x" + "44".repeat(32) })),
    expect: vi.fn(),
    isSale: () => false,
    poll: async () => [],
    claim: vi.fn(),
  };
  return {
    enabled: () => true,
    OPERATOR_URL: "http://op.test",
    operatorInfo: async () => ({ coin: { name: "EMB", decimals: 8, script: { codeHash: "0x" + "25".repeat(32), hashType: "type", args: "0x" + "e0".repeat(32) }, cellDeps: [] } }),
    Receiver: { open: vi.fn(async () => receiver) },
    receiver,
    nodePayment: vi.fn(),
    parseInvoiceAt: vi.fn(),
    lspNodePubkey: async () => LSP_NODE,
    payFromNode: vi.fn(async () => ({ payment_hash: "0x", status: "Created" })),
  };
});
vi.mock("../src/chain/swap", () => ({
  NotYet: class NotYet extends Error {},
  CLAIM_MARGIN_SECONDS: 12n * 3600n,
  listCard: vi.fn(async () => ({ txHash: "0x" + "0f".repeat(32), index: 0 })),
  readOffer: vi.fn(async () => ({})),
  lockCard: vi.fn(async () => ({ txHash: "0x" + "1c".repeat(32), index: 0, expirySeconds: 1n })),
  verifyLockedCard: vi.fn(async () => ({ expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 40n * 3600n, args: { hashAlgorithm: "ckb_hash" } })),
  claimCard: vi.fn(async () => "0x" + "c1".repeat(32)),
}));

import * as fiber from "../src/chain/fiber";
import * as swap from "../src/chain/swap";
import { buyOffer, lockForBuyer, lockOfferForBuyer, marketTick, sellCard } from "../src/game";
import { useStore, type MarketOffer } from "../src/store";

const secp = (b: string) => ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + b.repeat(20) });
const me = secp("11");
const attacker = secp("a7");
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });
const EMB = 100_000_000n;
const H = "0x" + "77".repeat(32);
const L1 = { txHash: "0x" + "0f".repeat(32), index: 0 };
const unit = ccc.hexFrom(ccc.Script.from({ codeHash: "0x" + "25".repeat(32), hashType: "type", args: "0x" + "e0".repeat(32) }).toBytes());
const receiver = (fiber as unknown as { receiver: { requestOwnInvoice: ReturnType<typeof vi.fn> } }).receiver;

/** An offer as the board shows it. */
const offer = (o: Partial<MarketOffer> & { id: string }): MarketOffer => ({
  token: 0,
  amount: "1",
  price: (300n * EMB).toString(),
  seller: { lock: plain(attacker), lockHash: attacker.hash() },
  state: "open",
  createdAtMs: 0,
  l1: L1,
  ...o,
});
const lockedFor = (o: MarketOffer): MarketOffer => ({
  ...o,
  state: "locked",
  buyer: { lock: plain(me), lockHash: me.hash(), takenAtMs: 0 },
  lock: { txHash: "0x" + "1c".repeat(32), index: 0 },
  invoice: "fibt1seller",
  paymentHash: H,
});

beforeAll(() => {
  h.me = me;
  vi.stubGlobal("localStorage", { getItem: (k: string) => h.mem.get(k) ?? null, setItem: (k: string, v: string) => void h.mem.set(k, v), removeItem: (k: string) => void h.mem.delete(k) });
  vi.stubGlobal("window", { setInterval: () => 1 });
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const path = url.replace("http://op.test", "");
    if (init?.body) h.posts.push({ path, body: JSON.parse(init.body) });
    const body = path === "/api/market" ? { offers: h.offers } : path === "/api/market/offers" ? { id: "s1" } : { state: "ok" };
    return { ok: true, json: async () => body };
  });
  useStore.getState().setProfile({ fiberNode: "http://node.test" });
});
beforeEach(() => {
  h.posts.length = 0;
  h.offers = [];
  h.mem.clear();
  vi.clearAllMocks();
});

describe("seller side against a lying board", () => {
  const taken = (o: Partial<MarketOffer> & { id: string }) =>
    offer({ seller: { lock: plain(me), lockHash: me.hash() }, state: "taken", buyer: { lock: plain(attacker), lockHash: attacker.hash(), takenAtMs: Date.now() }, ...o });

  it("refuses: a board-made 'taken' offer this wallet never listed locks nothing, and a click on it is refused", async () => {
    // Before: lockForBuyer took price, amount, token, l1 and buyer from the board, locked the wallet's own
    // token cells when there was no l1, and opened the wallet prompt by itself on the next tick.
    h.offers = [taken({ id: "a1", token: 5, amount: "3", price: "1", l1: undefined })];
    await marketTick();
    expect(swap.lockCard).not.toHaveBeenCalled();
    await expect(lockForBuyer(h.offers[0] as MarketOffer)).rejects.toThrow(/not listed from this device/);
    expect(receiver.requestOwnInvoice).not.toHaveBeenCalled();
    expect(h.posts.some((p) => p.path.endsWith("/locked"))).toBe(false);
  });

  it("control: an offer this device listed is locked only on the player's click, from its offer cell, at the listed price", async () => {
    await sellCard(0, 300n * EMB);
    h.offers = [taken({ id: "s1" })];
    await marketTick();
    expect(swap.lockCard).not.toHaveBeenCalled();
    await lockOfferForBuyer(h.offers[0] as MarketOffer);
    expect(receiver.requestOwnInvoice.mock.calls[0][0]).toBe(300n * EMB);
    const lock = vi.mocked(swap.lockCard).mock.calls[0][0];
    expect(lock).toMatchObject({ from: L1, price: 300n * EMB, amount: 1n, token: 0 });
    expect(ccc.Script.from(lock.buyerLock).hash()).toBe(attacker.hash());
    expect(h.posts.some((p) => p.path === "/api/market/offers/s1/locked")).toBe(true);
  });

  it("refuses: the board's version of an offer this device listed, at another price, amount, card or offer cell", async () => {
    await sellCard(0, 300n * EMB);
    for (const lie of [{ price: "1" }, { amount: "3" }, { l1: { txHash: "0x" + "aa".repeat(32), index: 0 } }, { token: 5 }]) {
      await expect(lockForBuyer(taken({ id: "s1", ...lie }))).rejects.toThrow(/not the one listed here/);
    }
    expect(swap.lockCard).not.toHaveBeenCalled();
  });

  it("refuses: a listing below the board's minimum (a buy-back of 1 unit would put the card in an offer cell anyone could buy for 1 unit)", async () => {
    await sellCard(0, 1n);
    await sellCard(0, 199n * EMB);
    expect(swap.listCard).not.toHaveBeenCalled();
  });
});

describe("buyer side against a lying board", () => {
  it("refuses: a board-made 'locked' offer naming this wallet as buyer is not paid", async () => {
    // Before: payAndClaim ran for any offer with buyer.lockHash === me and state "locked", whether or not
    // this page ever took it, at the board's current price.
    h.offers = [{ ...lockedFor(offer({ id: "b1", amount: "0", price: (5000n * EMB).toString() })), invoice: "fibt1attacker" }];
    vi.mocked(fiber.nodePayment).mockRejectedValue(new Error("payment not found"));
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 5000n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    await marketTick();
    await new Promise((r) => setTimeout(r, 20));
    expect(swap.verifyLockedCard).not.toHaveBeenCalled();
    expect(fiber.payFromNode).not.toHaveBeenCalled();
  });

  it("control: an offer this page took is checked on chain at take, then paid once locked, from its record", async () => {
    const o = offer({ id: "b2" });
    await buyOffer(o);
    expect(vi.mocked(swap.readOffer).mock.calls[0][0]).toMatchObject({ offer: L1, price: 300n * EMB, amount: 1n, token: 0 });
    expect(h.posts.some((p) => p.path === "/api/market/offers/b2/take")).toBe(true);
    h.offers = [lockedFor(o)];
    vi.mocked(fiber.nodePayment).mockRejectedValueOnce(new Error("payment not found")).mockResolvedValue({ status: "Inflight" });
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 300n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    await marketTick();
    await vi.waitFor(() => expect(fiber.payFromNode).toHaveBeenCalled());
    const v = vi.mocked(swap.verifyLockedCard).mock.calls[0][0];
    expect(v).toMatchObject({ amount: 1n, from: L1, paymentHash: H });
    expect(ccc.Script.from(v.sellerLock).hash()).toBe(attacker.hash());
  });

  it("refuses: an offer this page took whose price the board raised before the seller locked it", async () => {
    const o = offer({ id: "b3" });
    await buyOffer(o);
    h.offers = [{ ...lockedFor(o), price: (5000n * EMB).toString() }];
    vi.mocked(fiber.nodePayment).mockRejectedValue(new Error("payment not found"));
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 5000n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    await marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.b3).toMatch(/not the one this page took/));
    expect(fiber.payFromNode).not.toHaveBeenCalled();
  });

  it("refuses: an invoice on the lock's hash, at the price, in the coin, but routed to another node than the LSP", async () => {
    // Anyone may report a lock to the board. An invoice from the reporter's own node on the same hash
    // could never be settled (only the seller has the preimage): the buyer's money would only be held
    // up. The page pays only an invoice routed to the operator's LSP, which holds it for the seller.
    const o = offer({ id: "b9" });
    await buyOffer(o);
    h.offers = [lockedFor(o)];
    vi.mocked(fiber.nodePayment).mockRejectedValue(new Error("payment not found"));
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 300n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: "0x02" + "66".repeat(32), hashAlgorithm: "ckb_hash" });
    await marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.b9).toMatch(/invoice does not match/));
    expect(fiber.payFromNode).not.toHaveBeenCalled();
  });

  it("control: a buyer's trade that failed once (an RPC hiccup) is tried again a minute later, not left stalled", async () => {
    const o = offer({ id: "b10" });
    await buyOffer(o);
    h.offers = [lockedFor(o)];
    vi.mocked(fiber.nodePayment).mockRejectedValue(new Error("payment not found"));
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 300n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    vi.mocked(swap.verifyLockedCard).mockRejectedValueOnce(new Error("rpc: connection reset"));
    await marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.b10).toMatch(/connection reset/));
    await marketTick();
    expect(fiber.payFromNode).not.toHaveBeenCalled();
    const now = Date.now;
    Date.now = () => now() + 61_000;
    try {
      await marketTick();
      await vi.waitFor(() => expect(fiber.payFromNode).toHaveBeenCalled());
    } finally {
      Date.now = now;
    }
  });

  it("refuses: an invoice for more than the price this page took the offer at", async () => {
    const o = offer({ id: "b4" });
    await buyOffer(o);
    h.offers = [lockedFor(o)];
    vi.mocked(fiber.nodePayment).mockRejectedValue(new Error("payment not found"));
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 5000n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    await marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.b4).toMatch(/invoice does not match/));
    expect(fiber.payFromNode).not.toHaveBeenCalled();
  });

  it("refuses: a board that drops a paid offer does not keep the card from the buyer: it is claimed from the local record", async () => {
    const o = offer({ id: "b5" });
    await buyOffer(o);
    h.offers = [lockedFor(o)];
    vi.mocked(fiber.nodePayment).mockRejectedValueOnce(new Error("payment not found")).mockResolvedValue({ status: "Inflight" });
    vi.mocked(fiber.parseInvoiceAt).mockResolvedValue({ amount: 300n * EMB, paymentHash: H as ccc.Hex, udt: unit, payee: LSP_NODE, hashAlgorithm: "ckb_hash" });
    await marketTick();
    await vi.waitFor(() => expect(useStore.getState().market.status.b5).toMatch(/waiting for the seller/));
    // The seller collects (the preimage is out) and the board drops the offer.
    h.offers = [];
    const preimage = "0x" + "42".repeat(32);
    vi.mocked(fiber.nodePayment).mockResolvedValue({ status: "Success", payment_preimage: preimage as ccc.Hex });
    await marketTick();
    await vi.waitFor(() => expect(swap.claimCard).toHaveBeenCalled());
    const c = vi.mocked(swap.claimCard).mock.calls[0][0];
    expect(c).toMatchObject({ lock: { txHash: "0x" + "1c".repeat(32), index: 0 }, preimage });
    expect(ccc.Script.from(c.sellerLock).hash()).toBe(attacker.hash());
    expect(fiber.payFromNode).toHaveBeenCalledTimes(1);
  });

  it("refuses: taking an offer whose seller lock does not hash to the board's seller lock hash", async () => {
    await buyOffer(offer({ id: "b6", seller: { lock: plain(attacker), lockHash: secp("0f").hash() } }));
    expect(swap.readOffer).not.toHaveBeenCalled();
    expect(h.posts.some((p) => p.path.endsWith("/take"))).toBe(false);
  });
});
