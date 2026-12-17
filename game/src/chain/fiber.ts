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
 * The pool's preimages come from one wallet signature (fiber-claim-cell's receive key),
 * so another device with the same wallet recovers them. The LSP only sees hashes.
 *
 * That signature is over the library's generic message: any other page built on the
 * library (or a page that imitates one) can get the same seed from the same wallet. So
 * the seed only ever opens what pays the player (the pool, the LSP token). What it must
 * not open (a sale's preimage, which releases a card to its buyer, and a run's bounty
 * secret) is drawn at random and kept on this device.
 *
 * A run's bounty is paid on payment hashes the run's close transaction commits to
 * (bountyKeys): their preimages come from the run's own secret, so no one else (the LSP
 * above all) can know them, and the operator pays only an invoice on one of them. The
 * pool's hashes, which the LSP may hand anyone, are for nothing else the operator pays.
 */
import {
  buildClaimForVerifiedCell,
  ccc,
  ClaimCellRejected,
  type Deployment,
  deriveAuth,
  derivePool,
  FEE_CAP,
  FEE_RESERVE,
  hashPreimage,
  KNOWN_DEPLOYMENTS,
  minimalCapacity,
  receiveSeedMessage,
  seedFromSignature,
  udtCellCapacity,
  verifyClaimCell,
} from "fiber-claim-cell/receiver";
import type { CellRef } from "./chain";
import { receiverClient } from "./rpc";
import { COIN_NAME, MAX_FEE_BASE, MAX_FEE_PPM, MAX_UNITS_PER_CKB, pinnedCoin, pinnedCosmetic } from "./pinned";

const params = new URLSearchParams(location.search);
/** Dev and test builds may be pointed at a local operator and RPC relay from the URL. */
const OVERRIDES = import.meta.env.DEV || import.meta.env.VITE_TEST_HOOKS === "1";
const override = (name: string) => (OVERRIDES ? params.get(name) : null);

export const OPERATOR_URL = (override("operator") ?? import.meta.env.VITE_OPERATOR_URL ?? "").replace(/\/$/, "");
const RPC_URL = override("rpc") ?? undefined;

const BATCH = 16;
/** The most pool hashes this page derives, whatever the LSP says is registered. */
export const MAX_POOL = 4096;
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
  /**
   * sending → (path A) channel → arrived | (path B) confirming → ready → claiming → arrived | returned.
   * "arrived" only on this device's own evidence (path A: an invoice it handed its node, which reports it Paid;
   * path B: its own claim, committed). "unconfirmed": the LSP says paid or claimed, and nothing here confirms it.
   */
  status: "sending" | "forwarding" | "confirming" | "ready" | "claiming" | "arrived" | "unconfirmed" | "returning" | "returned" | "error";
  path?: "A" | "B";
  net?: bigint;
  /** Path B: the CKB of the player's coin cell (theirs to keep), which the LSP fronted and took out of the bounty at its rate. */
  ckb?: bigint;
  /** "CKB", or the operator's coin. */
  unit: string;
  /** Seconds left to claim (path B). */
  left?: number;
  tx?: string;
  note?: string;
  createdAtMs: number;
};

export const enabled = () => !!OPERATOR_URL;
/**
 * What this device recorded for a payment hash; a sale names its offer cell and keeps its invoice
 * and its preimage (random, from this device). A sale recorded before preimages were random has none:
 * its preimage is the old one derived from the seed (saleEntry).
 */
type Expected = { amount?: string; sale?: boolean; offer?: string; invoice?: string; preimage?: string; bounty?: string };
/** A Fiber node public key (compressed secp256k1, hex), as the LSP and the player's node report it. */
export const NODE_PUBKEY = /^0[23][0-9a-f]{64}$/;
const HEX32 = /^0x[0-9a-f]{64}$/;
/** An out point as a record key. */
const offerKey = (o: { txHash: string; index: number }) => `${o.txHash.toLowerCase()}:${Number(o.index)}`;
const randomPreimage = () => ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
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

/** An answer from the player's node itself (a JSON-RPC error): not a failure to reach it. */
export class NodeRpcError extends Error {
  override name = "NodeRpcError";
}

async function nodeRpc<T>(url: string, method: string, callParams?: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: callParams ? [callParams] : [] }),
  });
  const body = (await response.json().catch(() => ({}))) as { result?: T; error?: { message?: string } | string };
  // A proxy's or server's HTTP error is not the node's answer: its text is not taken as one.
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  if (body.error) throw new NodeRpcError(`${method}: ${typeof body.error === "string" ? body.error : String(body.error.message ?? "error")}`);
  return body.result as T;
}


const store = (key: string, value?: string) => {
  if (value !== undefined) localStorage.setItem(key, value);
  return localStorage.getItem(key);
};
/** A stored record book (an object), or an empty one. */
function book<T>(key: string): Record<string, T> {
  try {
    const v = JSON.parse(store(key) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

/** Two records of one payment hash (another tab's, this one's): a field once set is kept. */
function mergeExpected(a: Expected | undefined, b: Expected | undefined): Expected | undefined {
  if (!a || typeof a !== "object") return b;
  if (!b || typeof b !== "object") return a;
  return { amount: a.amount ?? b.amount, sale: a.sale || b.sale || undefined, offer: a.offer ?? b.offer, invoice: a.invoice ?? b.invoice, preimage: a.preimage ?? b.preimage, bounty: a.bounty ?? b.bounty };
}

/**
 * Every receiver this wallet registered (one per LSP, LSP node and player node). Stored by receiver id; one
 * whose id another LSP already gave is stored as `id@lsp`. `quietSinceMs`: since when its polls found nothing
 * unsettled (unset while something is on its way to it).
 */
type KnownReceiver = { id: string; scope: string; lsp: string; addedMs: number; quietSinceMs?: number };
const receiversKey = (lock: ccc.Script) => `embers.fiber.receivers.${lock.hash()}`;
/** Only a receiver's own scope (see Receiver.open) is ever derived for a stored receiver. */
const RECEIVER_SCOPE = /^embers-receiver\/0[23][0-9a-f]{64}(:0[23][0-9a-f]{64})?$/;
/** The most receivers kept for a wallet: beyond it, the quiet ones (nothing unsettled) go, oldest first. */
export const MAX_RECEIVERS = 8;
/** A receiver kept only to be followed, quiet this long, is forgotten. */
export const RECEIVER_QUIET_MS = 7 * 24 * 3600_000;
/** A receiver kept only to be followed is polled at most this often. */
export const RETIRED_POLL_MS = 60_000;
/** LSP states after which nothing more is on its way. */
const FINAL_STATES = new Set(["SETTLED", "CLAIMED", "FAILED"]);
const finiteOr = (x: unknown, d?: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
function knownReceivers(lock: ccc.Script) {
  const out: Record<string, KnownReceiver> = {};
  for (const [key, e] of Object.entries(book<Partial<KnownReceiver>>(receiversKey(lock)))) {
    if (!e || typeof e.scope !== "string" || !RECEIVER_SCOPE.test(e.scope) || typeof e.lsp !== "string") continue;
    const id = typeof e.id === "string" ? e.id : key;
    out[key] = { id, scope: e.scope, lsp: e.lsp, addedMs: finiteOr(e.addedMs, 0)!, quietSinceMs: finiteOr(e.quietSinceMs) };
  }
  return out;
}
const keyOfReceiver = (all: Record<string, KnownReceiver>, id: string, lsp: string) => Object.keys(all).find((k) => all[k].id === id && all[k].lsp === lsp);
/**
 * Adds a receiver (the one just registered, `id` at `lsp`) and prunes the rest: one quiet for RECEIVER_QUIET_MS is
 * forgotten, and beyond MAX_RECEIVERS the quiet ones go, oldest first. One with something on its way, or never
 * polled yet, is kept whatever the count.
 */
function rememberReceiver(lock: ccc.Script, id: string, scope: string, lsp: string) {
  const all = knownReceivers(lock);
  let keep = keyOfReceiver(all, id, lsp);
  if (!keep) {
    keep = all[id] ? `${id}@${lsp}` : id;
    all[keep] = { id, scope, lsp, addedMs: Date.now() };
  }
  const now = Date.now();
  for (const [k, e] of Object.entries(all)) if (k !== keep && e.quietSinceMs !== undefined && now - e.quietSinceMs > RECEIVER_QUIET_MS) delete all[k];
  const quiet = Object.entries(all)
    .filter(([k, e]) => k !== keep && e.quietSinceMs !== undefined)
    .sort((a, b) => a[1].addedMs - b[1].addedMs);
  while (Object.keys(all).length > MAX_RECEIVERS && quiet.length) delete all[quiet.shift()![0]];
  store(receiversKey(lock), JSON.stringify(all));
}
/** What a poll of a stored receiver found: something on its way to it, or nothing. */
function markReceiver(lock: ccc.Script, id: string, lsp: string, quiet: boolean) {
  const all = knownReceivers(lock);
  const k = keyOfReceiver(all, id, lsp);
  if (!k || (all[k].quietSinceMs !== undefined) === quiet) return;
  all[k] = { ...all[k], quietSinceMs: quiet ? Date.now() : undefined };
  store(receiversKey(lock), JSON.stringify(all));
}
/** Payment hashes this device had its own node invoice (path A), per wallet: the evidence a path-A bounty arrived. */
const handedKey = (lock: ccc.Script) => `embers.fiber.handed.${lock.hash()}`;

/** The LSP at `url`, checked as this page requires: testnet, the known claim lock, a node key. */
async function lspInfoAt(url: string): Promise<LspInfo> {
  const info = await lsp<LspInfo>(url, "get_info");
  // This build talks to testnet only, so it trusts only the testnet claim lock, whatever the LSP says.
  if (info.network !== "testnet") throw new Error(`the LSP says it is on ${String(info.network)}; this page is for testnet`);
  if (KNOWN_DEPLOYMENTS.testnet!.codeHash !== info.claimLock?.codeHash) throw new Error("the LSP uses a claim lock this page does not know");
  // The LSP's key names the scope this wallet's hashes and token are derived in: only a node key is taken.
  if (typeof info.nodePubkey !== "string" || !NODE_PUBKEY.test(info.nodePubkey)) throw new Error("the LSP's node public key is not a node public key");
  return info;
}
/** `p`, or a rejection once `ms` have passed without an answer. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("no answer in time")), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export async function operatorInfo() {
  const info = await json<OperatorInfo>(`${OPERATOR_URL}/api/info`);
  const b = info.bounty;
  if (!info.coin) throw new Error("this operator does not name its game coin; bounties and prices are paid only in it");
  // The coin and the cosmetics are pinned in this build: an operator that names others is refused.
  if (!ccc.Script.from(info.coin.script).eq(pinnedCoin())) throw new Error("this operator names a game coin this page does not know");
  const cosmetics = info.cosmetics && { ...info.cosmetics, items: info.cosmetics.items.filter((x) => !!pinnedCosmetic(x.id)?.eq(ccc.Script.from(x.script))) };
  // The coin's name is pinned too: the operator's label is never shown.
  return {
    lsp: info.lsp,
    operatorNode: info.operatorNode,
    coin: { ...info.coin, name: COIN_NAME },
    cosmetics,
    unit: COIN_NAME,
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
  private expected: Record<string, Expected>;
  /** Sale preimages, by hash: one per offer cell, derived from the seed (never from the pool). */
  private sales = new Map<string, ccc.Hex>();
  /** Bounty preimages, by hash: those a run's close committed to (bountyKeys), never from the pool. */
  private bountyPreimages = new Map<string, ccc.Hex>();
  /**
   * The receivers this wallet registered before (another player node, none, another LSP key): payments
   * sent to them are still followed and claimed. Never registered with again.
   */
  private others: Receiver[] = [];
  /** A receiver kept only to follow what was sent to it: it asks the LSP for no more hashes. */
  private retired = false;
  /** When a retired receiver was last polled, and what that poll found (shown until the next one). */
  private lastPolled = 0;
  private lastViews: BountyView[] = [];
  /** Set when the player's saved node did not answer: this receiver is the L1-only one (path B) meanwhile. */
  nodeDown?: string;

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
    this.claims = {};
    this.expected = {};
    this.load();
  }

  private get expectKey() {
    return `embers.fiber.expect.${this.lock.hash()}`;
  }
  private get claimsKey() {
    return `embers.fiber.claims.${this.receiverId}`;
  }

  /**
   * Reads this wallet's records again: another tab (another Receiver of the same wallet) may have added a
   * sale or a bounty, or sent a claim, since. Records are only ever added to, never taken from: what this
   * tab knows and the stored ones are merged, and every write goes through here first.
   */
  private load() {
    for (const [hash, e] of Object.entries(book<Expected>(this.expectKey))) {
      const merged = mergeExpected(this.expected[hash], e);
      if (!merged) continue;
      this.expected[hash] = merged;
      if (merged.sale && !this.sales.has(hash)) this.addSale(hash, merged);
      if (merged.bounty && !merged.sale && !this.bountyPreimages.has(hash)) this.addBountyPreimage(hash, merged);
    }
    // The stored claims are the truth: a claim is recorded there before it is sent, and taken off only when refused.
    this.claims = book<string>(this.claimsKey);
  }

  private addSale(hash: string, e: Expected) {
    // A sale's own random preimage; a sale from before has the one derived from the seed.
    let preimage = typeof e.preimage === "string" && HEX32.test(e.preimage) ? (e.preimage as ccc.Hex) : undefined;
    if (!preimage && !e.preimage && e.offer) {
      const [txHash, index] = e.offer.split(":");
      preimage = saleEntry(this.seed, { txHash, index: Number(index) }).preimage;
    }
    if (preimage && hashPreimage("ckb_hash", preimage) === hash) this.sales.set(hash, preimage);
  }

  private addBountyPreimage(hash: string, e: Expected) {
    if (typeof e.preimage === "string" && HEX32.test(e.preimage) && hashPreimage("ckb_hash", e.preimage) === hash) this.bountyPreimages.set(hash, e.preimage as ccc.Hex);
  }

  /** Records (or forgets) one claim: read again, changed by this one key, written back. */
  private setClaim(paymentHash: string, tx?: string) {
    const now = book<string>(this.claimsKey);
    if (tx === undefined) delete now[paymentHash];
    else now[paymentHash] = tx;
    store(this.claimsKey, JSON.stringify(now));
    this.claims = now;
  }

  /**
   * Registers this wallet with the operator's LSP. `prompt` says whether the wallet may be asked for
   * the seed's signature (see walletSeed): "never" opens only with a seed already on this device.
   */
  static async open(signer: ccc.Signer, nodeUrl?: string, prompt: SeedPrompt = "user"): Promise<Receiver> {
    const lock = (await signer.getRecommendedAddressObj()).script;
    // Nothing to ask the operator or the LSP for when it could not go on without a prompt anyway.
    if (prompt === "never" && !storedSeed(lock)) throw new NoSeed("no wallet seed on this device yet");
    const op = await operatorInfo();
    const info = await lspInfoAt(op.lsp);
    const deployment: Deployment = KNOWN_DEPLOYMENTS.testnet!;
    // One node, no silent fallbacks: a lagging fallback's answer would have a claim sent again (or a payment
    // misread) after the primary had taken it.
    const client = receiverClient(RPC_URL);

    const seed = await walletSeed(signer, lock, prompt);
    let node: { url: string; pubkey: string } | undefined;
    let nodeDown: string | undefined;
    if (nodeUrl) {
      const nodeInfo = await nodeRpc<{ pubkey: string }>(nodeUrl, "node_info").catch(() => undefined);
      if (!nodeInfo) {
        // The node does not answer (offline, or no CORS): receive on L1 (path B) meanwhile, rather than not at all.
        nodeDown = `cannot reach your Fiber node at ${nodeUrl} (is CORS enabled for this page?): receiving on L1 (path B) until it answers`;
      } else {
        if (typeof nodeInfo.pubkey !== "string" || !NODE_PUBKEY.test(nodeInfo.pubkey)) throw new Error("your Fiber node reports a public key that is not one");
        node = { url: nodeUrl, pubkey: nodeInfo.pubkey };
      }
    }
    // One receiver per (LSP, node): a registration's node cannot change later, so a
    // wallet that adds a node gets a second receiver id with its own hashes. The prefix keeps
    // this scope apart from every other scope derived from the seed.
    const scope = `embers-receiver/${node ? `${info.nodePubkey}:${node.pubkey}` : info.nodePubkey}`;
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
    ready.grow(Math.max(BATCH, Number(reg.registered) || 0));
    ready.nodeDown = nodeDown;
    // Every receiver registered for this wallet is kept (up to MAX_RECEIVERS, see rememberReceiver) and followed:
    // a node added, changed or removed, or another LSP, makes a new one, and what was already sent to the old one
    // is still collected. Each at its own LSP, on that LSP's terms (checked as this one's are).
    rememberReceiver(lock, reg.receiverId, scope, op.lsp);
    const old = Object.values(knownReceivers(lock)).filter((e) => !(e.id === reg.receiverId && e.lsp === op.lsp));
    const infos = new Map<string, Promise<LspInfo | undefined>>([[op.lsp, Promise.resolve(info)]]);
    for (const e of old) {
      if (infos.has(e.lsp)) continue;
      const at = /^https?:\/\//.test(e.lsp) ? within(lspInfoAt(e.lsp), 10_000) : Promise.reject(new Error("not an LSP URL"));
      infos.set(e.lsp, at.catch((err) => (console.warn(`LSP ${e.lsp}:`, (err as Error).message), undefined)));
    }
    for (const e of old) {
      const at = await infos.get(e.lsp)!;
      if (!at) continue;
      const a = deriveAuth(seed, e.scope);
      // A receiver registered with the player's node as it is now: path A again, through it.
      const withNode = node && e.scope.endsWith(`:${node.pubkey}`) ? node : undefined;
      const o = new Receiver(e.id, a.authHash, a.token, seed, e.scope, lock, e.lsp, at, client, deployment, op.coin, withNode);
      o.retired = true;
      o.grow(BATCH);
      ready.others.push(o);
    }
    return ready;
  }

  /** Derives the pool up to `upTo` hashes, never past MAX_POOL. */
  private grow(upTo: number) {
    upTo = Math.min(upTo, MAX_POOL);
    if (!(upTo > this.preimages.size)) return;
    for (const e of derivePool(this.seed, this.scope, this.preimages.size, upTo - this.preimages.size, "ckb_hash")) this.preimages.set(e.hash, e.preimage);
  }

  /**
   * Records what a bounty to `paymentHash` must be: the amount the operator sent, in the coin. Refuses
   * a hash already recorded for anything else (a sale above all) or whose preimage is already out.
   */
  expect(paymentHash: string, amount: bigint) {
    this.load();
    const had = this.expected[paymentHash];
    if (had && !had.sale && had.amount !== undefined && BigInt(had.amount) === amount) return;
    // Only a hash one of this wallet's runs committed to, not yet given an amount.
    if (!had?.bounty || had.sale || had.amount !== undefined || !this.bountyPreimages.has(paymentHash)) throw new Error("the operator names a payment hash this device did not commit to for a bounty");
    if (this.claims[paymentHash] || this.forwarded.has(paymentHash)) throw new Error("the operator names a payment hash that was already paid");
    this.record(paymentHash, { amount: amount.toString() });
  }

  /**
   * Keeps a run's bounty preimages (from its secret, see bountyKeys) in this wallet's records, so that
   * whatever is paid on them is collected (by this receiver or another of this wallet's). Refuses if a
   * hash is already recorded for anything else. Returns the run's keys.
   */
  keepBounty(secret: string, openTx: string) {
    const keys = bountyKeys(secret);
    this.load();
    const run = openTx.toLowerCase();
    for (let i = 0; i < keys.hashes.length; i++) {
      const had = this.expected[keys.hashes[i]];
      if (had && (had.sale || had.bounty !== run)) throw new Error("this run's bounty hashes are already used for something else");
      if (!had) this.record(keys.hashes[i], { bounty: run, preimage: keys.preimages[i] });
    }
    return keys;
  }

  /**
   * Registers a run's bounty hashes at the LSP under one of this wallet's receivers there, before its close
   * is sent: the hashes are public once the close is on chain, and the LSP takes each hash once, so a stranger
   * who registered them first could keep the bounty from being paid (never take it). Returns the receiver
   * that holds them: this one, or one registered before at the same LSP that took them earlier.
   */
  async holdBounty(secret: string, openTx: string): Promise<Receiver> {
    const keys = this.keepBounty(secret, openTx);
    let first: unknown;
    for (const r of [this, ...this.others.filter((o) => o.lspUrl === this.lspUrl)]) {
      try {
        await lsp(r.lspUrl, "add_hashes", { receiver_id: r.receiverId, hashes: keys.hashes }, r.token);
        return r;
      } catch (err) {
        first ??= err;
      }
    }
    const why = (first as Error)?.message ?? String(first);
    throw new Error(/already registered/.test(why) ? "this run's bounty hashes were registered at the LSP by someone else: its bounty cannot be paid there" : why);
  }

  /** Adds to a payment hash's record: read again and merged first, so another tab's records are never written over. */
  private record(paymentHash: string, e: Expected) {
    this.load();
    this.expected[paymentHash] = mergeExpected(this.expected[paymentHash], e)!;
    if (e.sale && !this.sales.has(paymentHash)) this.addSale(paymentHash, this.expected[paymentHash]);
    store(this.expectKey, JSON.stringify(this.expected));
  }

  /** A pool, sale or bounty preimage of this wallet's. */
  private preimageOf(paymentHash: string) {
    return this.preimages.get(paymentHash) ?? this.sales.get(paymentHash) ?? this.bountyPreimages.get(paymentHash);
  }

  /** Whether this device sold something for this payment hash. */
  isSale(paymentHash: string) {
    this.load();
    return !!this.expected[paymentHash]?.sale;
  }

  /**
   * The terms a payment is checked against: the coin, and the amount this device recorded, never the
   * LSP's word. Throws for a payment this device did not ask for, or in another unit or amount.
   */
  private terms(p: LspPayment) {
    const want = this.expected[p.paymentHash];
    if (!want || want.amount === undefined) throw new Error("this device did not ask for this payment");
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
   * An LSP invoice that pays this receiver for the sale of the card in `offer` (its offer cell). The
   * hash is the sale's own: its preimage is drawn at random on this device and kept in the sale's
   * record, so no one else (the LSP, or another page the wallet's seed signature was given to) can
   * know it, and no other payment uses it. It is registered (add_hashes), then asked for.
   */
  async requestOwnInvoice(amount: bigint, description: string, udt: ccc.ScriptLike, offer: { txHash: string; index: number }) {
    const u = ccc.Script.from(udt);
    if (!u.eq(ccc.Script.from(this.coin.script))) throw new Error("a sale is paid only in the game coin");
    if (amount < 1n) throw new Error("nothing to be paid");
    const key = offerKey(offer);
    this.load();
    // This offer's sale, if this device already started it: the same hash (and invoice) again.
    const had = Object.entries(this.expected).find(([, e]) => e.sale && e.offer === key);
    let hash: ccc.Hex;
    if (had) {
      const [h, e] = had;
      hash = h as ccc.Hex;
      if (e.amount === undefined || BigInt(e.amount) !== amount) throw new Error("this offer's payment hash is already used for something else");
      if (this.claims[hash] || this.forwarded.has(hash) || this.seen.has(hash)) throw new Error("this offer's payment hash was already paid");
      if (!this.sales.has(hash)) throw new Error("this device no longer has the preimage of this offer's sale");
      // Asked again (the lock failed, say): the same invoice.
      if (e.invoice) return { invoice: e.invoice, paymentHash: hash };
    } else {
      const preimage = randomPreimage();
      hash = hashPreimage("ckb_hash", preimage);
      if (this.expected[hash] || this.preimages.has(hash)) throw new Error("this offer's payment hash is already used for something else");
      // Recorded first (with its preimage), so that no bounty can be put on it meanwhile and a reload keeps it.
      this.record(hash, { amount: amount.toString(), sale: true, offer: key, preimage });
      if (this.sales.get(hash) !== preimage) throw new Error("this offer's payment hash is already used for something else");
    }
    const sale = { hash, preimage: this.sales.get(hash)! };
    await lsp(this.lspUrl, "add_hashes", { receiver_id: this.receiverId, hashes: [sale.hash] }, this.token);
    const got = await lsp<{ invoice: string; paymentHash: ccc.Hex }>(this.lspUrl, "request_invoice", {
      receiver_id: this.receiverId,
      amount: amount.toString(),
      description,
      udt: { codeHash: u.codeHash, hashType: u.hashType, args: u.args },
      payment_hash: sale.hash,
    }, this.token); // the receiver's own token: it alone may name the hash
    if (got.paymentHash !== sale.hash) throw new Error("the LSP's invoice is not on the payment hash this sale asked for");
    // With a node of its own, the page reads the invoice too. Without one, a short invoice is caught
    // when the money arrives: it is collected only if it is the full price (terms above).
    if (this.node) {
      const inv = await parseInvoiceAt(this.node.url, got.invoice);
      if (inv.paymentHash !== got.paymentHash || inv.amount !== amount || inv.udt !== ccc.hexFrom(u.toBytes()) || inv.hashAlgorithm !== "ckb_hash") throw new Error("the LSP's invoice is not for this sale");
    }
    this.record(sale.hash, { amount: amount.toString(), sale: true, offer: key, invoice: got.invoice });
    return got;
  }

  /**
   * Asks the operator for a recorded run's bounty, showing the token its close transaction committed to
   * (from the run's secret, see bountyKeys). The run's hashes are registered first (again: a no-op where
   * they already are), under the receiver that holds them, and the operator's answer must name one of them.
   */
  async requestBounty(result: CellRef, openTx: string, secret: string) {
    if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("this run's bounty secret is malformed");
    const keys = bountyKeys(secret);
    const holder = await this.holdBounty(secret, openTx);
    const sent = await json<{ paymentHash: string; amount: string }>(`${OPERATOR_URL}/api/bounty`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiver_id: holder.receiverId, auth_hash: holder.authHash, bounty_token: keys.token, result: { tx_hash: result.txHash, index: result.index } }),
    });
    if (!keys.hashes.includes(sent.paymentHash as ccc.Hex)) throw new Error("the operator names a payment hash this run's close did not commit to");
    return sent;
  }

  /** Path A: hands the LSP an invoice from the player's own node for the same hash. */
  private async forward(p: LspPayment) {
    if (!this.node || this.forwarded.has(p.paymentHash)) return;
    const preimage = this.preimageOf(p.paymentHash);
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
      // Kept: this device's own node invoices this hash (the evidence its arrival is read by, see describe).
      const handed = book<string>(handedKey(this.lock));
      handed[p.paymentHash] = this.node.pubkey;
      store(handedKey(this.lock), JSON.stringify(handed));
      await lsp(this.lspUrl, "receive", { receiver_id: this.receiverId, payment_hash: p.paymentHash, invoice: invoice_address }, this.token);
    } catch (err) {
      // The LSP falls back to path B by itself; nothing is lost.
      console.warn("path A:", (err as Error).message);
    }
  }

  /** Path B: claims a verified claim cell. No signature, no CKB of the player's own. */
  async claim(paymentHash: string): Promise<string | undefined> {
    // A payment sent to a receiver registered before: claimed through it.
    if (!this.ready.has(paymentHash))
      for (const o of this.others)
        if (o.ready.has(paymentHash)) {
          o.lastPolled = 0; // read again on the next poll
          return o.claim(paymentHash);
        }
    this.load();
    const cell = this.ready.get(paymentHash);
    const preimage = this.preimageOf(paymentHash);
    if (!cell || !preimage || this.claims[paymentHash]) return;
    // No preimage goes out in a claim that could not be valid.
    this.checkChange(cell);
    const tx = buildClaimForVerifiedCell({ deployment: this.deployment, cell, preimage, receiverLock: this.lock, refundLock: this.info.refundLock });
    store(`embers.fiber.claimtx.${paymentHash}`, ccc.hexFrom(tx.toBytes()));
    // Recorded before sending: once sent, the preimage is public and the claim must not be dropped.
    this.setClaim(paymentHash, tx.hash());
    try {
      await this.client.sendTransaction(tx);
    } catch (err) {
      // Refused: forget it, so that the claim can be built and sent again.
      this.forgetClaim(paymentHash);
      throw err;
    }
    return tx.hash();
  }

  private forgetClaim(paymentHash: string) {
    this.setClaim(paymentHash);
    localStorage.removeItem?.(`embers.fiber.claimtx.${paymentHash}`);
  }

  /** The claim's change goes to the LSP's refund lock: it must be able to form a cell there. */
  private checkChange(cell: { capacity: bigint; args: { receiverCapacity: bigint } }) {
    const surplus = cell.capacity - cell.args.receiverCapacity;
    const change = surplus > FEE_CAP ? surplus - FEE_RESERVE : 0n;
    if (change > 0n && change < minimalCapacity(this.info.refundLock)) throw new ClaimCellRejected("the claim's change is too small for the LSP's refund lock: no claim could be valid");
  }

  private async describe(p: LspPayment): Promise<BountyView> {
    const v = await this.describeState(p);
    return v.path === "B" ? { ...v, ckb: udtCellCapacity(this.lock, this.coin.script) } : v;
  }

  private async describeState(p: LspPayment): Promise<BountyView> {
    const want = this.expected[p.paymentHash];
    const amount = want?.amount !== undefined ? BigInt(want.amount) : BigInt(p.amount);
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
      case "CLAIMED": {
        // The LSP's word is not taken for an arrival: only this device's own evidence.
        if (p.cell) {
          const net = this.netOrNothing(p, this.info.feePathB, "B");
          // Path B: this page's own claim, committed.
          if (claimed) {
            const sent = await this.client.getTransaction(claimed).catch(() => undefined);
            if (sent?.status === "committed") return { ...base, status: "arrived", path: "B", net, tx: claimed };
            return { ...base, status: "claiming", path: "B", net, tx: claimed };
          }
          return { ...base, status: "unconfirmed", path: "B", net, tx: p.cell.txHash, note: "The LSP reports this claimed on L1, but not by a claim this page sent: it is not counted as arrived." };
        }
        const net = this.netOrNothing(p, this.info.feePathA, "A");
        // Path A: an invoice this device had its node make for the hash, which the node reports Paid.
        if (book<string>(handedKey(this.lock))[p.paymentHash]) {
          const inv = this.node ? await nodeRpc<{ status?: string }>(this.node.url, "get_invoice", { payment_hash: p.paymentHash }).catch(() => undefined) : undefined;
          if (inv?.status === "Paid") return { ...base, status: "arrived", path: "A", net };
          return { ...base, status: "forwarding", path: "A", net, note: "The LSP reports this paid; your node does not report it paid yet." };
        }
        return { ...base, status: "unconfirmed", path: "A", net, note: "The LSP reports this paid over a channel, but this page never had your node invoice it: it is not counted as arrived." };
      }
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
        const ok = await this.client.sendTransaction(ccc.Transaction.fromBytes(saved)).then(() => true, () => false);
        // Refused again: forget it, so that the next poll can build a new claim.
        if (!ok) this.forgetClaim(p.paymentHash);
      }
      return { ...base, status: "claiming", path: "B", tx: claimed };
    }
    const preimage = this.preimageOf(p.paymentHash);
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
      this.checkChange(cell);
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

  /**
   * Every bounty of this receiver and of the ones this wallet registered before, newest first; forwards held
   * ones over path A when it can.
   */
  async poll(): Promise<BountyView[]> {
    const views = await this.pollOwn();
    for (const o of this.others) {
      try {
        // Less often than this one: what the last poll found is shown meanwhile.
        // (One whose LSP does not answer is not asked again at every tick either.)
        if (Date.now() - o.lastPolled >= RETIRED_POLL_MS) {
          o.lastPolled = Date.now();
          o.lastViews = await o.pollOwn();
        }
        for (const v of o.lastViews) if (!views.some((x) => x.paymentHash === v.paymentHash)) views.push(v);
      } catch (e) {
        console.warn(`receiver ${o.receiverId}:`, (e as Error).message);
      }
    }
    return views;
  }

  private async pollOwn(): Promise<BountyView[]> {
    this.load();
    const result = await lsp<{ payments: LspPayment[]; registered: number; free: number }>(this.lspUrl, "list_payments", { receiver_id: this.receiverId }, this.token);
    // The LSP's count is only a hint: at most one batch more than this device knows, up to MAX_POOL.
    this.grow(Math.min(Number(result.registered) || 0, this.preimages.size + BATCH));
    if (!this.retired && result.free < 4 && this.preimages.size < MAX_POOL) {
      const start = this.preimages.size;
      const next = derivePool(this.seed, this.scope, start, BATCH, "ckb_hash");
      await lsp(this.lspUrl, "add_hashes", { receiver_id: this.receiverId, hashes: next.map((e) => e.hash) }, this.token);
      this.grow(start + BATCH);
    }
    // Whether anything is still on its way to this receiver (see rememberReceiver).
    markReceiver(this.lock, this.receiverId, this.lspUrl, result.payments.every((p) => FINAL_STATES.has(p.state)));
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

/**
 * When the page may ask the wallet for the seed's signature: "user" on the player's own action (a
 * click); "auto" when a screen opens (not again for a while after the player declined); "never" from
 * timers and renders, which use only a seed already on this device.
 */
export type SeedPrompt = "user" | "auto" | "never";
/** No seed on this device, and the wallet was not asked for one. */
export class NoSeed extends Error {
  override name = "NoSeed";
}
/** After the player declines the seed's signature, "auto" does not ask again for this long. */
export const SEED_BACKOFF_MS = 5 * 60_000;
/** The signature being asked for, by lock hash: one prompt at a time. */
const asking = new Map<string, Promise<ccc.Hex>>();
/** When the player last declined the seed's signature, by lock hash. */
const declined = new Map<string, number>();

/** The wallet seed this device already has for `lock`, if any. */
export const storedSeed = (lock: ccc.Script) => store(`embers.fiber.seed.${lock.hash()}`) as ccc.Hex | null;

/**
 * The wallet's seed for the receiver: from its signature of fiber-claim-cell's fixed message, so the
 * same wallet gets it back on any device (one signature, the first time on a device). Any page using
 * the library asks for the same message, so the seed opens only what pays the player. One prompt at a
 * time; see SeedPrompt for when the wallet is asked at all.
 */
export async function walletSeed(signer: ccc.Signer, lock?: ccc.Script, prompt: SeedPrompt = "user"): Promise<ccc.Hex> {
  lock ??= (await signer.getRecommendedAddressObj()).script;
  const seedKey = `embers.fiber.seed.${lock.hash()}`;
  const seed = storedSeed(lock);
  if (seed) return seed;
  const pending = asking.get(seedKey);
  if (pending) return pending;
  if (prompt === "never") throw new NoSeed("no wallet seed on this device yet");
  if (prompt === "auto" && Date.now() - (declined.get(seedKey) ?? -Infinity) < SEED_BACKOFF_MS) throw new NoSeed("the wallet declined to sign; register again to retry");
  const message = receiveSeedMessage(lock);
  const asked = (async () => {
    try {
      const signed = await signer.signMessage(message);
      declined.delete(seedKey);
      return store(seedKey, seedFromSignature(signed.signature)) as ccc.Hex;
    } catch (e) {
      declined.set(seedKey, Date.now());
      throw e;
    }
  })();
  asking.set(seedKey, asked);
  const done = () => {
    if (asking.get(seedKey) === asked) asking.delete(seedKey);
  };
  asked.then(done, done);
  return asked;
}

/**
 * A sale's preimage and hash as pages before random sale preimages derived them: from the seed and the
 * offer cell. Used only for such sales' records, which kept no preimage of their own.
 */
export function saleEntry(seed: ccc.HexLike, offer: { txHash: string; index: number }) {
  return derivePool(seed, `embers-sale/${offerKey(offer)}`, 0, 1, "ckb_hash")[0];
}

/** Tag of the bounty commitment in a close transaction (operator/verify.ts reads it). */
export const BOUNTY_TAG = ccc.bytesFrom("embers-bounty/v2", "utf8");
/** The payment hashes a close commits to: one per payment of the bounty (operator/verify.ts BOUNTY_HASHES). */
export const BOUNTY_HASHES = 8;

const sha256Of = (text: string) => hashPreimage("sha256", ccc.bytesFrom(text, "utf8"));

/**
 * What a run's secret (random, drawn before its close, kept with its record) gives:
 * - `token`: shown to the operator to ask for the bounty; the close commits to sha256 of its text.
 * - `preimages` and their ckb_hash `hashes`: the bounty is paid on one of these hashes, each at most
 *   once. Only this device knows the secret, so only it knows the preimages: not the LSP, not the
 *   operator (it is shown the token, from which they do not follow).
 */
export function bountyKeys(secret: string) {
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("a bounty secret is 32 bytes of lower-case hex");
  const token = sha256Of(`embers-bounty-token/v2:${secret}`).slice(2);
  const preimages = Array.from({ length: BOUNTY_HASHES }, (_, i) => sha256Of(`embers-bounty-preimage/v2:${secret}:${i}`));
  const hashes = preimages.map((p) => hashPreimage("ckb_hash", p));
  return { token, tokenHash: sha256Of(token), preimages, hashes };
}

/** The bytes a run's close puts in its witness: BOUNTY_TAG ‖ sha256(token) ‖ its payment hashes. */
export function bountyCommitment(secret: string): ccc.Hex {
  const k = bountyKeys(secret);
  return ccc.hexFrom(ccc.bytesConcat(BOUNTY_TAG, k.tokenHash, ...k.hashes));
}

/** A new run's bounty secret, drawn at random (see bountyKeys). */
export function newBountySecret() {
  return randomPreimage().slice(2);
}

export async function parseInvoiceAt(nodeUrl: string, invoice: string) {
  const r = await nodeRpc<{ invoice: { amount?: string | null; currency: string; data: { payment_hash: ccc.Hex; attrs: Record<string, unknown>[] } } }>(nodeUrl, "parse_invoice", { invoice });
  const attr = (name: string) => r.invoice.data.attrs.find((a) => name in a)?.[name];
  const algorithm = attr("hash_algorithm");
  return {
    amount: r.invoice.amount ? BigInt(r.invoice.amount) : 0n,
    paymentHash: r.invoice.data.payment_hash,
    udt: attr("udt_script") as string | undefined,
    /** The node the payment is routed to. */
    payee: attr("payee_public_key") as string | undefined,
    /** How the preimage hashes to the payment hash: Fiber's default, ckb_hash, when the invoice names none. */
    hashAlgorithm: algorithm === undefined || algorithm === null ? "ckb_hash" : String(algorithm),
  };
}

let lspNode: Promise<string> | undefined;
/** The operator's LSP's node: a card's invoice must be payable to it, where the payment is held for the seller. */
export function lspNodePubkey() {
  lspNode ??= operatorInfo()
    .then((op) => lsp<LspInfo>(op.lsp, "get_info"))
    .then((i) => {
      if (typeof i.nodePubkey !== "string" || !NODE_PUBKEY.test(i.nodePubkey)) throw new Error("the LSP's node public key is not a node public key");
      return i.nodePubkey;
    })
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
  // One query per token code (the indexer matches the type script by prefix: code hash and hash type find every
  // item of that code), then matched here by type, instead of one query per item.
  const items = cosmetics.items.map((x) => ({ id: x.id, script: ccc.Script.from(x.script) }));
  const held = new Set<string>();
  const codes = new Map<string, ccc.Script>();
  for (const x of items) codes.set(`${x.script.codeHash}:${x.script.hashType}`, ccc.Script.from({ codeHash: x.script.codeHash, hashType: x.script.hashType, args: "0x" }));
  for (const code of codes.values()) {
    for await (const c of client.findCellsOnChain({ script: lock, scriptType: "lock", scriptSearchMode: "exact", filter: { script: code } }, "asc", 100)) {
      if (c.cellOutput.type && ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16)) > 0n) held.add(c.cellOutput.type.hash());
    }
  }
  return items.filter((x) => held.has(x.script.hash())).map((x) => x.id);
}

/** How much of the coin a lock holds on L1. */
export async function coinBalance(client: ccc.Client, lock: ccc.ScriptLike, coin: CoinInfo) {
  let total = 0n;
  for await (const c of client.findCellsOnChain({ script: lock, scriptType: "lock", scriptSearchMode: "exact", filter: { script: coin.script } }, "asc", 100)) {
    total += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
  }
  return total;
}
