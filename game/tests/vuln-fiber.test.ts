// Adversarial checks of the bounty receiver (fiber.ts) against a lying LSP. The operator API, the LSP
// and the player's node are served by a stubbed fetch; the chain by a fake client put in place of the
// receiver's own. Tests named "refuses:" are regression tests for attacks an adversarial review found.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { claimLock, KNOWN_DEPLOYMENTS, lockHash20, udtClaimCellCapacity, type Deployment } from "fiber-claim-cell/receiver";

const OP = "http://op.test";
const LSP = "http://lsp.test";
const NODE = "http://node.test";
const CKB = 100_000_000n;
const xudt = (b: string) => ({ codeHash: "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb" as ccc.Hex, hashType: "type" as const, args: ("0x" + b.repeat(32)) as ccc.Hex });
const EMB = xudt("e0");
const JUNK = xudt("0a");
const player = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "11".repeat(20) });
const lspRefund = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "22".repeat(20) });
const EVIL: Deployment = { txHash: ("0x" + "e7".repeat(32)) as ccc.Hex, index: 0, codeHash: ("0x" + "ee".repeat(32)) as ccc.Hex };
const BOUNTY = 1000n * CKB; // what the operator paid: 1,000 EMB (8 decimals)
/** A run's bounty secret and open transaction (its committed payment hashes follow from them). */
const SECRET = "3c".repeat(32);
const OPEN_TX = "0x" + "0a".repeat(32);

type Rpc = { method: string; params: Record<string, unknown> | Record<string, unknown>[] };
let lspInfo: Record<string, unknown>;
let payments: Record<string, unknown>[];
/** The coin /api/info names. */
let opCoin = EMB;
/** The payment hash the LSP puts on a seller's invoice. */
let invoiceHash: string = ccc.hashCkb("0x" + "99".repeat(32));
const nodeCalls: Rpc[] = [];

function lspInfoFor(over: Record<string, unknown> = {}) {
  return {
    claimLock: { ...KNOWN_DEPLOYMENTS.testnet!, hashType: "data2" },
    nodePubkey: "02" + "ab".repeat(32),
    refundLock: lspRefund,
    network: "testnet",
    feePathA: { base: "0", ppm: "1000" },
    feePathB: { base: "100000000", ppm: "1000" },
    deltaMarginMs: "3600000",
    minConfirmations: 4,
    udts: [{ name: "EMB", script: EMB, cellDeps: [], unitsPerCkb: "100000000" }],
    ...over,
  };
}

const mem = new Map<string, string>();
beforeAll(() => {
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: `?operator=${OP}` });
  vi.stubEnv("VITE_TEST_HOOKS", "1");
  // This build's pinned coin, for the test: EMB here.
  vi.stubEnv("VITE_COIN_ARGS", EMB.args);
  mem.set(`embers.fiber.seed.${player.hash()}`, "0x" + "5a".repeat(32));
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const reply = (body: unknown) => ({ ok: true, json: async () => body });
    if (url === `${OP}/api/info`)
      return reply({ lsp: LSP, operatorNode: "op", bounty: { cleared: "1", base: "1", perNight: "1", minFights: 1, perPlayerPerDay: 5 }, coin: { name: "EMB", decimals: 8, script: opCoin, cellDeps: [] } });
    const rpc = JSON.parse(init!.body!) as Rpc;
    if (url === NODE) {
      nodeCalls.push(rpc);
      if (rpc.method === "node_info") return reply({ result: { pubkey: "03" + "cd".repeat(32) } });
      if (rpc.method === "new_invoice") return reply({ result: { invoice_address: "fibt1..." } });
    }
    if (url === LSP) {
      if (rpc.method === "lsp_async_get_info") return reply({ result: lspInfo });
      if (rpc.method === "lsp_async_register") return reply({ result: { receiverId: "rid", registered: 16 } });
      if (rpc.method === "lsp_async_list_payments") return reply({ result: { payments, registered: 16, free: 16 } });
      if (rpc.method === "lsp_async_receive") return reply({ result: {} });
      if (rpc.method === "lsp_async_add_hashes") return reply({ result: { free: 16, registered: 17 } });
      if (rpc.method === "lsp_async_request_invoice") return reply({ result: { invoice: "fibt1lsp", paymentHash: invoiceHash } });
    }
    return { ok: false, json: async () => ({ error: `unexpected ${url}` }) };
  });
});
afterEach(() => {
  nodeCalls.length = 0;
  // Each test starts with no claim on record (a claim is remembered per receiver id).
  for (const k of [...mem.keys()]) if (k.startsWith("embers.fiber.claim") || k.startsWith("embers.fiber.expect")) mem.delete(k);
  opCoin = EMB;
});

const signer = { getRecommendedAddressObj: async () => ({ script: player }), signMessage: async () => ({ signature: "0x" }) } as unknown as ccc.Signer;

/** A receiver opened against the stubbed LSP, its chain swapped for `cells`. */
async function open(nodeUrl?: string) {
  const fiber = await import("../src/chain/fiber");
  const r = await fiber.Receiver.open(signer, nodeUrl);
  const priv = r as unknown as { preimages: Map<string, ccc.Hex>; client: unknown };
  // A bounty is paid only on a hash a run's close committed to (fiber.ts bountyKeys): the first of this run's.
  const keys = r.keepBounty(SECRET, OPEN_TX);
  const [hash, preimage] = [keys.hashes[0], keys.preimages[0]];
  const cells = new Map<string, ccc.Cell>();
  const sent: ccc.Transaction[] = [];
  priv.client = {
    getCellLive: async (op: ccc.OutPointLike) => cells.get(ccc.OutPoint.from(op).txHash),
    getTransaction: async () => ({ blockNumber: 100n }),
    getTipHeader: async () => ({ number: 200n, timestamp: BigInt(Date.now()) }),
    sendTransaction: async (tx: ccc.Transaction) => (sent.push(tx), tx.hash()),
  };
  return { r, hash, preimage, cells, sent };
}

/** A UDT claim cell for the player, under `deployment`'s lock code. */
function claimCell(deployment: Deployment, paymentHash: ccc.Hex, udt: typeof EMB, amount: bigint) {
  const { capacity, receiverCapacity } = udtClaimCellCapacity(player, lspRefund, udt);
  const lock = claimLock(deployment, {
    hashAlgorithm: "ckb_hash",
    paymentHash,
    receiverLockHash: lockHash20(player),
    refundLockHash: lockHash20(lspRefund),
    expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + 20n * 3600n,
    receiverCapacity,
  });
  const txHash = ("0x" + "c1".repeat(32)) as ccc.Hex;
  return { txHash, cell: ccc.Cell.from({ outPoint: { txHash, index: 0 }, cellOutput: { lock, type: udt, capacity }, outputData: ccc.hexFrom(ccc.numLeToBytes(amount, 16)) }) };
}

const live = (hash: string, amount: bigint, udt: typeof EMB | undefined, txHash: string) => ({
  paymentHash: hash,
  amount: amount.toString(),
  ...(udt ? { udt } : {}),
  state: "CELL_LIVE",
  createdAtMs: Date.now(),
  cell: { txHash, index: 0, receiverCapacity: "0", expirySeconds: String(Math.floor(Date.now() / 1000) + 20 * 3600) },
});

describe("bounty receiver against a lying LSP", () => {
  it("control: a known deployment refuses a claim lock the page does not know", async () => {
    lspInfo = lspInfoFor({ claimLock: { ...EVIL, hashType: "data2" } });
    await expect(open()).rejects.toThrow(/does not know/);
  });

  it("refuses: an operator that names a game coin this build did not pin", async () => {
    lspInfo = lspInfoFor();
    opCoin = JUNK;
    await expect(open()).rejects.toThrow(/coin this page does not know/);
  });

  for (const network of ["devnet", "mainnet"]) {
    it(`refuses: an LSP that says network "${network}" (it would pick the claim-lock code the page verifies against)`, async () => {
      // Before: KNOWN_DEPLOYMENTS has no devnet or mainnet entry, so the page fell back to the LSP's own
      // claimLock and revealed the preimage to a look-alike lock. This build is for testnet only.
      lspInfo = lspInfoFor({ network, claimLock: { ...EVIL, hashType: "data2" } });
      await expect(open()).rejects.toThrow(/this page is for testnet/);
      lspInfo = lspInfoFor({ network });
      await expect(open()).rejects.toThrow(/this page is for testnet/);
    });
  }

  it("control: a bounty this device asked for, in the coin, for the recorded amount, is ready and claimed under the testnet lock", async () => {
    lspInfo = lspInfoFor();
    const { r, hash, preimage, cells, sent } = await open();
    r.expect(hash, BOUNTY);
    const { txHash, cell } = claimCell(KNOWN_DEPLOYMENTS.testnet!, hash as ccc.Hex, EMB, 900n * CKB);
    cells.set(txHash, cell);
    payments = [live(hash, BOUNTY, EMB, txHash)];
    const [view] = await r.poll();
    expect(view.status).toBe("ready");
    // What the page shows: the EMB in the cell, and the cell's CKB, which the player keeps (path B).
    expect(view.path).toBe("B");
    expect(view.net).toBeGreaterThan(0n);
    expect(view.ckb).toBeGreaterThan(100n * CKB);
    expect(view.ckb).toBeLessThan(200n * CKB);
    await r.claim(hash);
    expect(sent[0].cellDeps[0].outPoint.txHash).toBe(KNOWN_DEPLOYMENTS.testnet!.txHash);
    expect(sent[0].witnesses[0]).toContain(preimage.slice(2));
  });

  it("refuses: the LSP's fee terms do not set the minimum: with feePathB ppm 999,000 a claim cell holding 0 EMB (or 847 EMB) for a 1,000 EMB bounty is not ready", async () => {
    // The page caps the fee at 1% + 1 CKB, plus the coin cell the LSP fronts (142 CKB at 1 EMB per CKB): 848 EMB at least.
    lspInfo = lspInfoFor({ feePathB: { base: "0", ppm: "999000" } });
    const { r, hash, cells } = await open();
    r.expect(hash, BOUNTY);
    for (const held of [0n, 847n * CKB]) {
      const { txHash, cell } = claimCell(KNOWN_DEPLOYMENTS.testnet!, hash as ccc.Hex, EMB, held);
      cells.set(txHash, cell);
      payments = [live(hash, BOUNTY, EMB, txHash)];
      const [view] = await r.poll();
      expect(view.status).toBe("error");
      expect(view.note).toMatch(/expected at least 84800000000/);
    }
  });

  it("refuses: a claim cell of a junk xUDT the LSP lists (and names 'EMB') for an EMB bounty", async () => {
    lspInfo = lspInfoFor({ udts: [{ name: "EMB", script: JUNK, cellDeps: [], unitsPerCkb: "100000000" }] });
    const { r, hash, cells } = await open();
    r.expect(hash, BOUNTY);
    const { txHash, cell } = claimCell(KNOWN_DEPLOYMENTS.testnet!, hash as ccc.Hex, JUNK, BOUNTY);
    cells.set(txHash, cell);
    payments = [live(hash, BOUNTY, JUNK, txHash)];
    const [view] = await r.poll();
    expect(view.status).toBe("error");
    expect(view.note).toMatch(/not in the game coin/);
  });

  it("refuses: an amount the LSP reports that is not what the operator said it sent, or a payment this device never asked for", async () => {
    lspInfo = lspInfoFor();
    const { r, hash, cells } = await open();
    const { txHash, cell } = claimCell(KNOWN_DEPLOYMENTS.testnet!, hash as ccc.Hex, EMB, 1n * CKB);
    cells.set(txHash, cell);
    payments = [live(hash, 1n * CKB, EMB, txHash)];
    expect((await r.poll())[0]).toMatchObject({ status: "error", note: expect.stringMatching(/did not ask/) });
    r.expect(hash, BOUNTY);
    expect((await r.poll())[0]).toMatchObject({ status: "error", note: expect.stringMatching(/another amount/) });
  });

  it("refuses: path A: the LSP's feePathA does not set the invoice amount; the page caps the fee at 1%", async () => {
    lspInfo = lspInfoFor({ feePathA: { base: "0", ppm: "999000" } });
    const { r, hash, preimage } = await open(NODE);
    r.expect(hash, BOUNTY);
    payments = [{ paymentHash: hash, amount: BOUNTY.toString(), udt: EMB, state: "HELD", createdAtMs: Date.now() }];
    await r.poll();
    const inv = nodeCalls.find((c) => c.method === "new_invoice")!;
    const p = (inv.params as Record<string, string>[])[0];
    expect(p.payment_preimage).toBe(preimage);
    expect(BigInt(p.amount)).toBe(990n * CKB);
    expect(p.currency).toBe("Fibt");
  });

  it("refuses: path A: no invoice with the preimage for a held payment this device never asked for", async () => {
    lspInfo = lspInfoFor();
    const { r, hash } = await open(NODE);
    payments = [{ paymentHash: hash, amount: BOUNTY.toString(), udt: EMB, state: "HELD", createdAtMs: Date.now() }];
    await r.poll();
    expect(nodeCalls.some((c) => c.method === "new_invoice")).toBe(false);
  });

  it("refuses: a seller's invoice on any payment hash but the sale's own (random, kept by this device for the offer cell), or one already used", async () => {
    // lockForBuyer (game.ts) locks the card under this hash. If the LSP chose a hash whose preimage it
    // holds, it would settle the buyer's payment itself and the seller would never be paid.
    lspInfo = lspInfoFor();
    const fiber = await import("../src/chain/fiber");
    const { r, hash } = await open();
    const offer = { txHash: "0x" + "0f".repeat(32), index: 0 };
    // A pool hash, or any other, is refused.
    for (const other of [ccc.hashCkb("0x" + "99".repeat(32)), hash]) {
      invoiceHash = other;
      await expect(r.requestOwnInvoice(300n * CKB, "Embers card L1 x", EMB, offer)).rejects.toThrow(/not on the payment hash this sale asked for/);
    }
    // The sale's own hash: one per offer cell, the same on every try, and not the one the seed would derive.
    const sales = [...(r as unknown as { sales: Map<string, ccc.Hex> }).sales.keys()];
    expect(sales).toHaveLength(1);
    const sale = { hash: sales[0] };
    expect(sale.hash).not.toBe(fiber.saleEntry("0x" + "5a".repeat(32), offer).hash);
    invoiceHash = sale.hash;
    await expect(r.requestOwnInvoice(300n * CKB, "Embers card L1 x", EMB, offer)).resolves.toMatchObject({ paymentHash: sale.hash });
    expect(r.isSale(sale.hash)).toBe(true);
    // Asked again for the same offer: the same invoice. At another price: refused.
    await expect(r.requestOwnInvoice(300n * CKB, "Embers card L1 x", EMB, offer)).resolves.toMatchObject({ paymentHash: sale.hash });
    await expect(r.requestOwnInvoice(301n * CKB, "Embers card L1 y", EMB, offer)).rejects.toThrow(/already used/);
    // A bounty can never be put on it.
    expect(() => r.expect(sale.hash, BOUNTY)).toThrow(/did not commit to for a bounty/);
    await expect(r.requestOwnInvoice(300n * CKB, "Embers card L1 z", JUNK, { ...offer, index: 1 })).rejects.toThrow(/only in the game coin/);
  });
});
