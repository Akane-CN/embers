/**
 * Fiber bounties: the operator pays a recorded run's bounty over Fiber, through an
 * LSP, to payment hashes this page registered for the player.
 *
 * - Path A: the player has a Fiber node with a channel to the LSP and this page
 *   can reach it. The LSP forwards the payment over that channel.
 * - Path B: no node, no channel, or the page is closed. The LSP locks the
 *   bounty on L1 in a claim cell that only pays the player's own address. The page
 *   claims it with the preimage: no signature and no CKB needed.
 * - Nobody claims before expiry: the LSP takes the cell back, cancels the held
 *   payment, and the bounty returns to the operator's node.
 *
 * The preimages come from one wallet signature (fiber-claim-cell's receive key),
 * so another device with the same wallet recovers them. The LSP only sees hashes.
 */
import {
  buildClaimForVerifiedCell,
  ccc,
  ClaimCellRejected,
  type Deployment,
  deriveAuth,
  derivePool,
  KNOWN_DEPLOYMENTS,
  receiveSeedMessage,
  seedFromSignature,
  udtCellCapacity,
  verifyClaimCell,
} from "fiber-claim-cell/receiver";
import type { CellRef } from "./chain";
import { MAX_FEE_BASE, MAX_FEE_PPM, MAX_UNITS_PER_CKB, pinnedCoin, pinnedCosmetic } from "./pinned";

const params = new URLSearchParams(location.search);
/** Dev and test builds may be pointed at a local operator and RPC relay from the URL. */
const OVERRIDES = import.meta.env.DEV || import.meta.env.VITE_TEST_HOOKS === "1";
const override = (name: string) => (OVERRIDES ? params.get(name) : null);

export const OPERATOR_URL = (override("operator") ?? import.meta.env.VITE_OPERATOR_URL ?? "").replace(/\/$/, "");
const RPC_URL = override("rpc") ?? undefined;

const BATCH = 16;
const MIN_CONFIRMATIONS = 4n;
const MIN_MARGIN_SECONDS = 60n;

export type Bounties = { cleared: bigint; base: bigint; perNight: bigint; minFights: number; perPlayerPerDay: number };
/** The operator's game coin: every bounty, price and stake is in it, never CKB. */
export type CoinInfo = { name: string; decimals: number; script: ccc.ScriptLike; cellDeps: ccc.CellDepLike[] };
/** The operator's cosmetics, each a token of its own type (game/src/cosmetics.ts has how they look). */
export type CosmeticTokens = { items: { id: number; script: ccc.ScriptLike }[]; cellDeps: ccc.CellDepLike[] };
type OperatorInfo = { lsp: string; operatorNode: string; bounty: Record<keyof Bounties, string | number>; coin?: CoinInfo; cosmetics?: CosmeticTokens };
type LspInfo = {
  claimLock: Deployment & { hashType: string };
  nodePubkey: string;
  refundLock: ccc.ScriptLike;
  network: "mainnet" | "testnet" | "devnet";
  feePathA: { base: string; ppm: string };
  feePathB: { base: string; ppm: string };
  deltaMarginMs: string;
  minConfirmations: number;
  udts?: { name: string; script: ccc.ScriptLike; cellDeps: ccc.CellDepLike[]; unitsPerCkb: string }[];
};
type LspPayment = {
  paymentHash: ccc.Hex;
  amount: string;
  /** The UDT the payment is in; CKB when absent. */
  udt?: ccc.ScriptLike;
  state: string;
  createdAtMs: number;
  note?: string;
  cell?: { txHash: ccc.Hex; index: number; receiverCapacity: string; expirySeconds: string };
};

/** What the player sees for one bounty. */
export type BountyView = {
  paymentHash: string;
  amount: bigint;
  /** sending → (path A) channel → arrived | (path B) confirming → ready → claiming → arrived | returned */
  status: "sending" | "forwarding" | "confirming" | "ready" | "claiming" | "arrived" | "returning" | "returned" | "error";
  path?: "A" | "B";
  net?: bigint;
  /** "CKB", or the operator's coin. */
  unit: string;
  /** Seconds left to claim (path B). */
  left?: number;
  tx?: string;
  note?: string;
  createdAtMs: number;
};

export const enabled = () => !!OPERATOR_URL;
/** `x`, at least 0 and at most `max`. */
const cap = (x: bigint, max: bigint) => (x < 0n ? 0n : x > max ? max : x);

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}

async function lsp<T>(url: string, method: string, callParams: Record<string, unknown> = {}, token?: string): Promise<T> {
  const body = await json<{ result?: T; error?: { message: string } }>(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: `lsp_async_${method}`, params: callParams }),
  });
  if (body.error) throw new Error(body.error.message);
  return body.result as T;
}

async function nodeRpc<T>(url: string, method: string, callParams?: Record<string, unknown>): Promise<T> {
  const body = await json<{ result?: T; error?: { message: string } }>(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: callParams ? [callParams] : [] }),
  });
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

const store = (key: string, value?: string) => {
  if (value !== undefined) localStorage.setItem(key, value);
  return localStorage.getItem(key);
};

export async function operatorInfo() {
  const info = await json<OperatorInfo>(`${OPERATOR_URL}/api/info`);
  const b = info.bounty;
  if (!info.coin) throw new Error("this operator does not name its game coin; bounties and prices are paid only in it");
  // The coin and the cosmetics are pinned in this build: an operator that names others is refused.
  if (!ccc.Script.from(info.coin.script).eq(pinnedCoin())) throw new Error("this operator names a game coin this page does not know");
  const cosmetics = info.cosmetics && { ...info.cosmetics, items: info.cosmetics.items.filter((x) => !!pinnedCosmetic(x.id)?.eq(ccc.Script.from(x.script))) };
  return {
    lsp: info.lsp,
    operatorNode: info.operatorNode,
    coin: info.coin,
    cosmetics,
    unit: info.coin.name,
    bounty: { cleared: BigInt(b.cleared), base: BigInt(b.base), perNight: BigInt(b.perNight), minFights: Number(b.minFights), perPlayerPerDay: Number(b.perPlayerPerDay) } as Bounties,
  };
}

/** What a run would earn under the operator's table (the operator decides; this is for display). */
export function expectedBounty(b: Bounties, status: string, fightsPassed: number) {
  if (status === "conceded" || status === "abandoned" || fightsPassed < b.minFights) return 0n;
  if (status === "cleared") return b.cleared;
  return b.base + b.perNight * BigInt(Math.floor(fightsPassed / 3));
}

/**
 * A registered receiver: this wallet at this LSP, optionally with the player's own
 * Fiber node for path A. Registering costs one wallet signature, once per wallet.
 */
export class Receiver {
  private preimages = new Map<string, ccc.Hex>();
  private claims: Record<string, string>;
  private ready = new Map<string, Awaited<ReturnType<typeof verifyClaimCell>>>();
  private forwarded = new Set<string>();
  /** Hashes the LSP has reported a payment for (past OPEN). */
  private seen = new Set<string>();
  /** What this device asked to be paid, by payment hash: the bounty the operator sent, or a sale's price. */
  private expected: Record<string, { amount: string; sale?: boolean }>;

  private constructor(
    readonly receiverId: string,
    readonly authHash: ccc.Hex,
    private readonly token: string,
    private readonly seed: ccc.Hex,
    private readonly scope: string,
    readonly lock: ccc.Script,
    readonly lspUrl: string,
    readonly info: LspInfo,
    private readonly client: ccc.Client,
    private readonly deployment: Deployment,
    private readonly coin: CoinInfo,
    readonly node?: { url: string; pubkey: string },
  ) {
    this.claims = JSON.parse(store(`embers.fiber.claims.${receiverId}`) ?? "{}");
    this.expected = JSON.parse(store(`embers.fiber.expect.${lock.hash()}`) ?? "{}");
  }

  static async open(signer: ccc.Signer, nodeUrl?: string): Promise<Receiver> {
    const op = await operatorInfo();
    const info = await lsp<LspInfo>(op.lsp, "get_info");
    // This build talks to testnet only, so it trusts only the testnet claim lock, whatever the LSP says.
    if (info.network !== "testnet") throw new Error(`the LSP says it is on ${String(info.network)}; this page is for testnet`);
    const deployment: Deployment = KNOWN_DEPLOYMENTS.testnet!;
    if (deployment.codeHash !== info.claimLock?.codeHash) throw new Error("the LSP uses a claim lock this page does not know");
    const client = new ccc.ClientPublicTestnet(RPC_URL ? { url: RPC_URL } : undefined);
    const lock = (await signer.getRecommendedAddressObj()).script;

    const seedKey = `embers.fiber.seed.${lock.hash()}`;
    let seed = store(seedKey) as ccc.Hex | null;
    if (!seed) {
      const signed = await signer.signMessage(receiveSeedMessage(lock));
      seed = store(seedKey, seedFromSignature(signed.signature)) as ccc.Hex;
    }
    let node: { url: string; pubkey: string } | undefined;
    if (nodeUrl) {
      const nodeInfo = await nodeRpc<{ pubkey: string }>(nodeUrl, "node_info").catch(() => {
        throw new Error(`cannot reach your Fiber node at ${nodeUrl} (is CORS enabled for this page?)`);
      });
      node = { url: nodeUrl, pubkey: nodeInfo.pubkey };
    }
    // One receiver per (LSP, node): a registration's node cannot change later, so a
    // wallet that adds a node gets a second receiver id with its own hashes.
    const scope = node ? `${info.nodePubkey}:${node.pubkey}` : info.nodePubkey;
    const auth = deriveAuth(seed, scope);
    const r = new Receiver("", auth.authHash, auth.token, seed, scope, lock, op.lsp, info, client, deployment, op.coin, node);
    r.grow(BATCH);
    const reg = await lsp<{ receiverId: string; registered: number }>(op.lsp, "register", {
      lock: { codeHash: lock.codeHash, hashType: lock.hashType, args: lock.args },
      hash_algorithm: "ckb_hash",
      hashes: [...r.preimages.keys()],
      auth_hash: auth.authHash,
      ...(node ? { node_pubkey: node.pubkey } : {}),
    });
    const ready = new Receiver(reg.receiverId, auth.authHash, auth.token, seed, scope, lock, op.lsp, info, client, deployment, op.coin, node);
    ready.grow(Math.max(BATCH, reg.registered));
    return ready;
  }

  private grow(upTo: number) {
    if (upTo <= this.preimages.size) return;
    for (const e of derivePool(this.seed, this.scope, this.preimages.size, upTo - this.preimages.size, "ckb_hash")) this.preimages.set(e.hash, e.preimage);
  }

  /** Records what a payment to `paymentHash` must be: the amount the operator sent, or a sale's price, in the coin. */
  expect(paymentHash: string, amount: bigint, sale = false) {
    this.expected[paymentHash] = { amount: amount.toString(), ...(sale ? { sale } : {}) };
    store(`embers.fiber.expect.${this.lock.hash()}`, JSON.stringify(this.expected));
  }

  /** Whether this device sold something for this payment hash. */
  isSale(paymentHash: string) {
    return !!this.expected[paymentHash]?.sale;
  }

  /**
   * The terms a payment is checked against: the coin, and the amount this device recorded, never the
   * LSP's word. Throws for a payment this device did not ask for, or in another unit or amount.
   */
  private terms(p: LspPayment) {
    const want = this.expected[p.paymentHash];
    if (!want) throw new Error("this device did not ask for this payment");
    const coin = ccc.Script.from(this.coin.script);
    if (!p.udt || !ccc.Script.from(p.udt).eq(coin)) throw new Error("the payment is not in the game coin");
    if (BigInt(p.amount) !== BigInt(want.amount)) throw new Error("the LSP reports another amount than was sent");
    const u = (this.info.udts ?? []).find((x) => ccc.Script.from(x.script).eq(coin));
    if (!u) throw new Error("the LSP does not list the game coin");
    return { amount: BigInt(want.amount), unitsPerCkb: cap(BigInt(u.unitsPerCkb), MAX_UNITS_PER_CKB) };
  }

  /** A payment's net after a path's fee, in the coin: the LSP's rule (see fiber-claim-cell), with its terms capped by this page. */
  private net(p: LspPayment, f: { base: string; ppm: string }, path: "A" | "B") {
    const { amount, unitsPerCkb } = this.terms(p);
    const toUdt = (shannons: bigint) => (shannons * unitsPerCkb + 99_999_999n) / 100_000_000n;
    const net = amount - toUdt(cap(BigInt(f.base), MAX_FEE_BASE)) - (amount * cap(BigInt(f.ppm), MAX_FEE_PPM)) / 1_000_000n;
    return path === "A" ? net : net - toUdt(udtCellCapacity(this.lock, this.coin.script));
  }

  private netOrNothing(p: LspPayment, f: { base: string; ppm: string }, path: "A" | "B") {
    try {
      return this.net(p, f, path);
    } catch {
      return undefined;
    }
  }

  /**
   * An LSP invoice that pays this receiver (for a sale): the LSP picks one of its registered hashes.
   * The card is then locked under that hash, so it must be one of this wallet's own, never used before.
   */
  async requestOwnInvoice(amount: bigint, description: string, udt: ccc.ScriptLike) {
    const u = ccc.Script.from(udt);
    if (!u.eq(ccc.Script.from(this.coin.script))) throw new Error("a sale is paid only in the game coin");
    if (amount < 1n) throw new Error("nothing to be paid");
    const got = await lsp<{ invoice: string; paymentHash: ccc.Hex }>(this.lspUrl, "request_invoice", {
      receiver_id: this.receiverId,
      amount: amount.toString(),
      description,
      udt: { codeHash: u.codeHash, hashType: u.hashType, args: u.args },
    }, this.token); // the receiver's own token: its requests are not held to the LSP's anonymous cap
    if (!this.preimages.has(got.paymentHash)) throw new Error("the LSP's invoice is not locked by one of this wallet's own payment hashes");
    if (this.expected[got.paymentHash] || this.claims[got.paymentHash] || this.forwarded.has(got.paymentHash) || this.seen.has(got.paymentHash)) {
      throw new Error("the LSP's invoice reuses a payment hash that was already paid");
    }
    // With a node of its own, the page reads the invoice too. Without one, a short invoice is caught
    // when the money arrives: it is collected only if it is the full price (terms above).
    if (this.node) {
      const inv = await parseInvoiceAt(this.node.url, got.invoice);
      if (inv.paymentHash !== got.paymentHash || inv.amount !== amount || inv.udt !== ccc.hexFrom(u.toBytes())) throw new Error("the LSP's invoice is not for this sale");
    }
    this.expect(got.paymentHash, amount, true);
    return got;
  }

  /** Asks the operator for a recorded run's bounty. */
  async requestBounty(result: CellRef) {
    return json<{ paymentHash: string; amount: string }>(`${OPERATOR_URL}/api/bounty`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiver_id: this.receiverId, auth_hash: this.authHash, result: { tx_hash: result.txHash, index: result.index } }),
    });
  }

  /** Path A: hands the LSP an invoice from the player's own node for the same hash. */
  private async forward(p: LspPayment) {
    if (!this.node || this.forwarded.has(p.paymentHash)) return;
    const preimage = this.preimages.get(p.paymentHash);
    if (!preimage) return;
    // Only a payment this device asked for, in the coin, for the recorded amount, less capped fees.
    const net = this.netOrNothing(p, this.info.feePathA, "A");
    if (net === undefined || net <= 0n) return;
    this.forwarded.add(p.paymentHash);
    try {
      const coin = ccc.Script.from(this.coin.script);
      const { invoice_address } = await nodeRpc<{ invoice_address: string }>(this.node.url, "new_invoice", {
        amount: "0x" + net.toString(16),
        currency: "Fibt",
        payment_preimage: preimage,
        hash_algorithm: "ckb_hash",
        allow_mpp: false,
        udt_type_script: { code_hash: coin.codeHash, hash_type: coin.hashType, args: coin.args },
      });
      await lsp(this.lspUrl, "receive", { receiver_id: this.receiverId, payment_hash: p.paymentHash, invoice: invoice_address }, this.token);
    } catch (err) {
      // The LSP falls back to path B by itself; nothing is lost.
      console.warn("path A:", (err as Error).message);
    }
  }

  /** Path B: claims a verified claim cell. No signature, no CKB of the player's own. */
  async claim(paymentHash: string) {
    const cell = this.ready.get(paymentHash);
    const preimage = this.preimages.get(paymentHash);
    if (!cell || !preimage || this.claims[paymentHash]) return;
    const tx = buildClaimForVerifiedCell({ deployment: this.deployment, cell, preimage, receiverLock: this.lock, refundLock: this.info.refundLock });
    store(`embers.fiber.claimtx.${paymentHash}`, ccc.hexFrom(tx.toBytes()));
    // Recorded before sending: once sent, the preimage is public and the claim must not be dropped.
    this.claims[paymentHash] = tx.hash();
    store(`embers.fiber.claims.${this.receiverId}`, JSON.stringify(this.claims));
    await this.client.sendTransaction(tx);
    return tx.hash();
  }

  private async describe(p: LspPayment): Promise<BountyView> {
    const want = this.expected[p.paymentHash];
    const amount = want ? BigInt(want.amount) : BigInt(p.amount);
    const base = { paymentHash: p.paymentHash, amount, unit: this.coin.name, createdAtMs: p.createdAtMs, note: p.note };
    const claimed = this.claims[p.paymentHash];
    switch (p.state) {
      case "OPEN":
      case "HELD":
      case "CELL_PENDING":
        return { ...base, status: "sending" };
      case "FORWARDING":
        return { ...base, status: "forwarding", path: "A", net: this.netOrNothing(p, this.info.feePathA, "A") };
      case "SETTLED":
      case "CLAIMED":
        return p.cell
          ? { ...base, status: "arrived", path: "B", net: this.netOrNothing(p, this.info.feePathB, "B"), tx: claimed ?? p.cell.txHash }
          : { ...base, status: "arrived", path: "A", net: this.netOrNothing(p, this.info.feePathA, "A") };
      case "REFUNDING":
        return { ...base, status: "returning", path: "B" };
      case "FAILED":
        return { ...base, status: "returned", path: p.cell ? "B" : undefined };
    }
    // CELL_LIVE
    if (claimed) {
      const sent = await this.client.getTransaction(claimed).catch(() => undefined);
      const saved = store(`embers.fiber.claimtx.${p.paymentHash}`);
      if ((!sent || sent.status === "unknown" || sent.status === "rejected") && saved) {
        await this.client.sendTransaction(ccc.Transaction.fromBytes(saved)).catch(() => undefined);
      }
      return { ...base, status: "claiming", path: "B", tx: claimed };
    }
    const preimage = this.preimages.get(p.paymentHash);
    if (!p.cell || !preimage) return { ...base, status: "error", note: p.note ?? "not for this wallet" };
    const marginSeconds = BigInt(this.info.deltaMarginMs) / 1000n > MIN_MARGIN_SECONDS ? BigInt(this.info.deltaMarginMs) / 1000n : MIN_MARGIN_SECONDS;
    try {
      // Nothing the LSP says is trusted: the minimum comes from this device's own record and capped
      // fees, and the cell is read back from the chain and checked.
      const minAmount = this.net(p, this.info.feePathB, "B");
      if (minAmount <= 0n) throw new Error("the fees would take the whole payment");
      const cell = await verifyClaimCell({
        client: this.client,
        deployment: this.deployment,
        outPoint: { txHash: p.cell.txHash, index: p.cell.index },
        entry: { preimage, hash: p.paymentHash },
        hashAlgorithm: "ckb_hash",
        receiverLock: this.lock,
        minReceiverCapacity: 0n,
        udt: { script: this.coin.script, minAmount, cellDeps: this.coin.cellDeps },
        minConfirmations: BigInt(Math.max(this.info.minConfirmations, Number(MIN_CONFIRMATIONS))),
        marginSeconds,
      });
      this.ready.set(p.paymentHash, cell);
      const left = Number(BigInt(p.cell.expirySeconds) - marginSeconds) - Date.now() / 1000;
      return { ...base, status: "ready", path: "B", net: cell.udt?.amount, left: Math.max(0, Math.floor(left)), tx: p.cell.txHash };
    } catch (err) {
      const text = (err as Error).message;
      if (err instanceof ClaimCellRejected && /confirmations/.test(text)) return { ...base, status: "confirming", path: "B", tx: p.cell.txHash };
      if (err instanceof ClaimCellRejected && /expiry/.test(text)) return { ...base, status: "returning", path: "B", note: "too close to expiry to claim safely" };
      return { ...base, status: "error", note: text };
    }
  }

  /** Every bounty of this receiver, newest first; forwards held ones over path A when it can. */
  async poll(): Promise<BountyView[]> {
    const result = await lsp<{ payments: LspPayment[]; registered: number; free: number }>(this.lspUrl, "list_payments", { receiver_id: this.receiverId }, this.token);
    this.grow(result.registered);
    if (result.free < 4) {
      const next = derivePool(this.seed, this.scope, result.registered, BATCH, "ckb_hash");
      await lsp(this.lspUrl, "add_hashes", { receiver_id: this.receiverId, hashes: next.map((e) => e.hash) }, this.token);
      this.grow(result.registered + BATCH);
    }
    for (const p of result.payments) if (p.state !== "OPEN") this.seen.add(p.paymentHash);
    for (const p of result.payments) if (p.state === "HELD" && !p.cell) await this.forward(p);
    const views: BountyView[] = [];
    for (const p of result.payments) if (p.state !== "OPEN") views.push(await this.describe(p));
    return views;
  }
}

/** The player's own Fiber node: pays an invoice, limiting how far out its TLC may expire. */
export async function payFromNode(nodeUrl: string, invoice: string, tlcExpiryLimitMs: bigint) {
  return nodeRpc<{ payment_hash: ccc.Hex; status: string }>(nodeUrl, "send_payment", { invoice, tlc_expiry_limit: "0x" + tlcExpiryLimitMs.toString(16) });
}

export async function nodePayment(nodeUrl: string, paymentHash: string) {
  return nodeRpc<{ status: string; payment_preimage?: ccc.Hex | null; failed_error?: string | null }>(nodeUrl, "get_payment", { payment_hash: paymentHash });
}

export async function parseInvoiceAt(nodeUrl: string, invoice: string) {
  const r = await nodeRpc<{ invoice: { amount?: string | null; currency: string; data: { payment_hash: ccc.Hex; attrs: Record<string, unknown>[] } } }>(nodeUrl, "parse_invoice", { invoice });
  const attr = (name: string) => r.invoice.data.attrs.find((a) => name in a)?.[name];
  return {
    amount: r.invoice.amount ? BigInt(r.invoice.amount) : 0n,
    paymentHash: r.invoice.data.payment_hash,
    udt: attr("udt_script") as string | undefined,
    /** The node the payment is routed to. */
    payee: attr("payee_public_key") as string | undefined,
  };
}

let lspNode: Promise<string> | undefined;
/** The operator's LSP's node: a card's invoice must be payable to it, where the payment is held for the seller. */
export function lspNodePubkey() {
  lspNode ??= operatorInfo()
    .then((op) => lsp<LspInfo>(op.lsp, "get_info"))
    .then((i) => i.nodePubkey)
    .catch((e) => {
      lspNode = undefined;
      throw e;
    });
  return lspNode;
}

/** The coin on the player's own node: its side of every channel funded in the coin. */
export async function nodeCoinBalance(nodeUrl: string, coin: CoinInfo) {
  const args = ccc.Script.from(coin.script).args;
  const r = await nodeRpc<{ channels: { local_balance: string; state: { state_name: string }; funding_udt_type_script?: { args: string } | null }[] }>(nodeUrl, "list_channels", {});
  return r.channels.filter((c) => c.funding_udt_type_script?.args === args && /READY/i.test(c.state.state_name)).reduce((n, c) => n + BigInt(c.local_balance), 0n);
}

export async function nodePubkey(nodeUrl: string) {
  return (await nodeRpc<{ pubkey: string }>(nodeUrl, "node_info")).pubkey;
}

/** Which cosmetics a lock holds on L1. */
export async function ownedCosmetics(client: ccc.Client, lock: ccc.ScriptLike, cosmetics: CosmeticTokens) {
  const owned: number[] = [];
  for (const item of cosmetics.items) {
    for await (const c of client.findCellsOnChain({ script: lock, scriptType: "lock", scriptSearchMode: "exact", filter: { script: item.script } }, "asc", 10)) {
      if (ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16)) > 0n) {
        owned.push(item.id);
        break;
      }
    }
  }
  return owned;
}

/** How much of the coin a lock holds on L1. */
export async function coinBalance(client: ccc.Client, lock: ccc.ScriptLike, coin: CoinInfo) {
  let total = 0n;
  for await (const c of client.findCellsOnChain({ script: lock, scriptType: "lock", scriptSearchMode: "exact", filter: { script: coin.script } }, "asc", 100)) {
    total += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
  }
  return total;
}
