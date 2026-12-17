/**
 * The operator's API. The game site stays static; it calls this service only
 * to ask for a run's Fiber bounty, and for the card market.
 *
 * Every amount is in the operator's game coin (EMB). CKB is never a bounty, a
 * or a price, so a player needs no CKB to be paid.
 *
 *   GET  /api/info                    the LSP to register with, the bounty table
 *   POST /api/bounty                  { receiver_id, auth_hash, bounty_token, result: { tx_hash, index } }
 *                                     bounty_token: the player's token for this run (32 bytes of lower-case
 *                                     hex, no 0x); the run's close tx commits to its sha256 (see verify.ts)
 *   GET  /api/bounty?tx_hash=&index=  what happened to that result's bounty: { state, amount, unit, atMs, payment }
 *                                     (no receiver id, lock hash or payment hash: anyone can ask)
 *
 * A bounty is a Fiber payment from the operator's node to the player's receiver
 * id at the LSP, locked by a payment hash the player registered there. The LSP
 * forwards it over the player's channel if the player is online with a Fiber
 * node (path A), or locks it on L1 for the player to claim with no signature
 * and no CKB (path B). Unclaimed, it returns to the operator's node.
 *
 * A bounty is SENT once the operator's node has started its payment, which may still fail (no
 * route; the LSP returns it when its claim window closes or its limits are full). A request for
 * a SENT or SENDING bounty asks the node: "Success" records it PAID (final); "Failed" makes it
 * FAILED, and it is paid again on a new invoice, as a FAILED bounty is; still in flight is a 409.
 * A pay() call that throws leaves the bounty SENDING on its payment hash (a timeout does not show
 * that the node did not queue the payment). A SENDING record whose payment the node has never
 * heard of, older than `SENDING_GRACE_MS` (10 minutes: the process stopped between recording it
 * and paying, or pay() never reached the node), is taken as never sent, but only by the node it
 * was paid from: each record names that node, and after a switch of node such a record is left
 * for manual review (409). Only an error before paying (the invoice) makes a bounty FAILED at once.
 * A failed payment does not count against the player's day. The server also does this for every
 * unsettled bounty once a minute.
 *
 * Retries: the first `bountyFreeAttempts` payments of a result (default 3) may follow each other
 * at once; after that, one new payment per `bountyRetryIntervalMs` (default 1 hour), without a
 * lifetime limit (failures that are not the player's, such as a full LSP, must not end a bounty).
 * Each player has at most `policy.perPlayerPerDay` bounties paid or in flight in any 24 hours
 * (rolling), and at most `maxInFlightBountiesPerPlayer` (default 2) unsettled at once.
 *
 * Payment hashes: the close transaction commits to BOUNTY_HASHES payment hashes of the player's
 * (operator/verify.ts), whose preimages only the player's device holds. Each payment of a bounty is
 * asked for on the next of them not yet tried (`payment_hash` with the operator's payer key), and
 * paid only if the invoice, read on the operator's own node, is on that hash, for the bounty, in
 * the coin, payable to the LSP's node, under ckb_hash. The LSP never picks the hash, so neither it
 * nor anyone on the path to LSP_URL can know the preimage: they can make a bounty fail (it comes
 * back, and is paid again on the next hash), never take it. Once every committed hash was tried the
 * run's bounty can no longer be paid (410).
 */
import { createHash } from "node:crypto";
import { clientAddress } from "./clientaddr.js";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { ccc } from "fiber-claim-cell";
import { bountyFor, DEFAULT_POLICY, receiverIdFor, type Coin, type Policy } from "./bounty.js";
import { type InvoiceCheck, Market, MarketError } from "./market.js";
import type { Shop } from "./shop.js";
import { type BountyRecord, BountyStore, paymentsTried, unresolved } from "./store.js";
import { NotARecordedRun, verifyResult, type RunScript } from "./verify.js";

export type OperatorDeps = {
  client: ccc.Client;
  run: RunScript;
  store: BountyStore;
  policy?: Policy;
  minConfirmations?: bigint;
  /** Where players register (shown to the page). */
  lspUrl: string;
  /** The operator's coin: bounties, prices and stakes are all in it. */
  coin: Coin;
  /** The LSP's lsp_async_request_invoice, in the coin, on `paymentHash` (one of the receiver's own, named with the payer key). */
  requestInvoice: (receiverId: string, amount: bigint, description: string, udt: ccc.ScriptLike, paymentHash: string) => Promise<{ invoice: string; paymentHash: string }>;
  /** Pays an invoice from the operator's Fiber node; returns the payment hash. */
  pay: (invoice: string) => Promise<string>;
  /** Reads an invoice on the operator's own node (parse_invoice): what pay() would send. */
  parseInvoice: InvoiceCheck["parse"];
  /** The LSP's node id (from lsp_async_get_info): a bounty is paid only to an invoice of that node. */
  lspNode: () => Promise<string>;
  /**
   * The payment's status at the operator's node ("Created", "Inflight", "Success", "Failed").
   * Throws `PaymentUnknown` when the node has no payment for that hash.
   */
  paymentStatus: (paymentHash: string) => Promise<string>;
  operatorNode: () => Promise<string>;
  /** Payments of one result that may be tried back to back (default 3); after that, see bountyRetryIntervalMs. */
  bountyFreeAttempts?: number;
  /** Once a result's free attempts are used, at most one new payment per this long (default 1 hour). No lifetime limit. */
  bountyRetryIntervalMs?: number;
  /** Bounties of one player that may be unsettled (SENDING, SENT, or of unknown outcome) at once (default 2). */
  maxInFlightBountiesPerPlayer?: number;
  /** The card market's notice board (optional). */
  market?: Market;
  /** The operator's card shop on that board (optional): buys cards back, sells them again. */
  shop?: Shop;
  /** The cosmetics' token types, shown to the page so it can read what a wallet holds. */
  cosmetics?: { items: { id: number; script: ccc.ScriptLike }[]; cellDeps: ccc.CellDepLike[] };
  log?: (message: string) => void;
};

export class OperatorError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The node has no payment for that hash: it never started. */
export class PaymentUnknown extends Error {}

const HEX32 = /^0x[0-9a-f]{64}$/;

/** A SENDING record whose payment the node does not know is taken as never sent after this long. */
export const SENDING_GRACE_MS = 10 * 60_000;
export const DEFAULT_BOUNTY_FREE_ATTEMPTS = 3;
export const DEFAULT_BOUNTY_RETRY_INTERVAL_MS = 3_600_000;
export const DEFAULT_MAX_IN_FLIGHT_BOUNTIES_PER_PLAYER = 2;
/** How long /api/info reuses the operator node's key before asking the node again. */
export const INFO_NODE_TTL_MS = 60_000;

/** Results whose bounty this process is paying right now (per store): never reconciled meanwhile. */
const payingNow = new WeakMap<BountyStore, Set<string>>();
const paying = (deps: OperatorDeps) => {
  let set = payingNow.get(deps.store);
  if (!set) payingNow.set(deps.store, (set = new Set()));
  return set;
};

/**
 * Reads the LSP's invoice on the operator's own node before it is paid: the node pays what the
 * invoice says, not what the LSP's answer around it claims. It must be on `paymentHash` (the
 * committed hash this payment asked for), for the bounty's amount, in the coin, payable to the LSP's
 * node, under ckb_hash. Returns the invoice's payment hash.
 *
 * The hash is what makes this safe whoever answers: only the player's device knows its preimage, so
 * an invoice on it can be settled only by the player (on L1 with a claim, or by the player's node).
 * An LSP, or a party on the path to LSP_URL, that issues it for another receiver, or never forwards
 * the payment, cannot settle it: the payment fails and comes back.
 */
async function checkBountyInvoice(deps: OperatorDeps, got: { invoice: string; paymentHash: string }, amount: bigint, paymentHash: string): Promise<string> {
  if (typeof got?.invoice !== "string" || got.invoice === "") throw new Error("the LSP returned no invoice");
  let inv: Awaited<ReturnType<InvoiceCheck["parse"]>>;
  try {
    inv = await deps.parseInvoice(got.invoice);
  } catch (err) {
    throw new Error(`the LSP's invoice cannot be read: ${(err as Error).message}`);
  }
  let udt: string | undefined;
  try {
    udt = inv.udt ? ccc.Script.fromBytes(inv.udt).hash() : undefined;
  } catch {
    udt = undefined;
  }
  const wrong: string[] = [];
  if (inv.amount !== amount) wrong.push(`amount ${inv.amount}, not ${amount}`);
  if (udt === undefined || udt !== ccc.Script.from(deps.coin.script).hash()) wrong.push(`not in ${deps.coin.name}`);
  if (!inv.payee || inv.payee !== (await deps.lspNode())) wrong.push("not payable to the LSP's node");
  if ((inv.hashAlgorithm ?? "ckb_hash") !== "ckb_hash") wrong.push(`hash algorithm ${inv.hashAlgorithm}, not ckb_hash`);
  if (typeof inv.paymentHash !== "string" || inv.paymentHash !== paymentHash || got.paymentHash !== paymentHash) wrong.push("not on the committed payment hash it was asked for");
  if (wrong.length > 0) throw new Error(`the LSP's invoice is wrong (${wrong.join("; ")}); not paid`);
  return inv.paymentHash;
}

/**
 * Whether a record was paid from another Fiber node than `current` (the operator switched nodes, or
 * the node's store was wiped and it came back under a new key). Such a node has never heard of the
 * record's payment whether or not it went out, so "unknown" there says nothing. Records from before
 * nodes were recorded are taken as the current node's.
 */
const otherNode = (r: BountyRecord, current: string) => r.node !== undefined && r.node !== current;

const reviewMessage = (r: BountyRecord) =>
  `this run's bounty was paid from another Fiber node (${r.node?.slice(0, 12)}…) than the operator's current one, which cannot say whether it went out; it is left for manual review`;

/**
 * Brings a record whose payment may still be going out (SENDING, SENT, or FAILED on a payment hash
 * the node has not said failed) up to date with the operator's node: "Success" → PAID; "Failed" →
 * FAILED (known failed); in flight → SENT; a SENDING or FAILED record the node has no payment for
 * (or no payment hash yet), older than SENDING_GRACE_MS, → FAILED (it never reached the node), but
 * only if the record was paid from the node asked (otherwise it is left, for manual review).
 * Anything else is left as it is. Returns the record as it then stands. Throws a 503 if the node
 * cannot be asked.
 */
export async function reconcileBounty(deps: OperatorDeps, key: string) {
  const r = deps.store.get(key);
  if (!r || !unresolved(r) || paying(deps).has(key)) return r;
  const expect = { state: r.state, paymentHash: r.paymentHash, atMs: r.atMs };
  const stale = r.state !== "SENT" && Date.now() - r.atMs >= SENDING_GRACE_MS;
  let status: string | undefined;
  if (r.paymentHash) {
    try {
      status = await deps.paymentStatus(r.paymentHash);
    } catch (err) {
      if (!(err instanceof PaymentUnknown)) throw new OperatorError(503, `cannot tell what became of this run's payment: ${(err as Error).message}`);
    }
  }
  if (status === "Success") {
    if (deps.store.transition(key, expect, { state: "PAID", error: undefined, paymentFailed: undefined })) deps.log?.(`bounty for ${key}: ${r.paymentHash} paid`);
  } else if (status === "Failed") {
    if (deps.store.transition(key, expect, { state: "FAILED", paymentFailed: true, error: "the payment failed" })) deps.log?.(`bounty for ${key}: ${r.paymentHash} failed; it may be asked for again`);
  } else if (status !== undefined) {
    // Created / Inflight: the node has it.
    if (r.state !== "SENT" && deps.store.transition(key, expect, { state: "SENT" })) deps.log?.(`bounty for ${key}: ${r.paymentHash} is ${status} at the node`);
  } else if (stale && r.paymentHash && otherNode(r, await deps.operatorNode().catch(() => ""))) {
    if (r.error !== reviewMessage(r) && deps.store.transition(key, expect, { error: reviewMessage(r) })) deps.log?.(`bounty for ${key}: ${reviewMessage(r)}`);
  } else if (stale) {
    if (deps.store.transition(key, expect, { state: "FAILED", paymentFailed: true, error: "the payment never reached the operator's node" })) deps.log?.(`bounty for ${key}: never paid; it may be asked for again`);
  }
  return deps.store.get(key);
}

/** Reconciles every unsettled bounty (the server's background check). */
export async function reconcileBounties(deps: OperatorDeps) {
  for (const r of deps.store.unsettled()) await reconcileBounty(deps, r.result).catch(() => undefined);
}

export async function payBounty(deps: OperatorDeps, body: Record<string, unknown>) {
  const receiverId = String(body.receiver_id ?? "");
  const authHash = String(body.auth_hash ?? "") as ccc.Hex;
  const result = (body.result ?? {}) as { tx_hash?: string; index?: number };
  if (!/^[0-9a-f]{32}$/.test(receiverId)) throw new OperatorError(400, "receiver_id must be 16 bytes of hex");
  if (!HEX32.test(authHash)) throw new OperatorError(400, "auth_hash must be 32 bytes of hex");
  const bountyToken = body.bounty_token;
  if (typeof bountyToken !== "string" || !/^[0-9a-f]{64}$/.test(bountyToken)) throw new OperatorError(400, "bounty_token must be 32 bytes of hex (the player's token for this run)");
  if (!HEX32.test(result.tx_hash ?? "") || !Number.isInteger(result.index) || result.index! < 0) {
    throw new OperatorError(400, "result must be { tx_hash, index }");
  }
  const outPoint = { txHash: result.tx_hash as ccc.Hex, index: result.index! };
  const key = `${outPoint.txHash}:${outPoint.index}`;

  let facts;
  try {
    facts = await verifyResult(deps.client, deps.run, outPoint, deps.minConfirmations ?? 3n);
  } catch (err) {
    if (err instanceof NotARecordedRun) throw new OperatorError(422, err.message);
    throw err;
  }
  // Only the player can have committed to this run's token: the commitment is in a witness the
  // player's signature covers. A receiver id says only which lock a receiver was registered under,
  // and anyone can register one under someone else's lock.
  if (!facts.bountyCommit || "0x" + createHash("sha256").update(bountyToken).digest("hex") !== facts.bountyCommit.tokenHash) {
    throw new OperatorError(403, "this run's close transaction does not commit to that token: only its player can ask for its bounty");
  }
  if (receiverIdFor(facts.playerLockHash, authHash) !== receiverId) {
    throw new OperatorError(403, "this receiver is not registered with the lock that played this run");
  }
  const policy = deps.policy ?? DEFAULT_POLICY;
  const amount = bountyFor(facts, policy);
  if (amount === 0n) throw new OperatorError(422, "this run earns no bounty");
  // Payments known to have failed do not count: bring this player's unsettled ones up to date, and
  // this run's (a SENT or SENDING bounty whose payment failed, or never left, is paid again, as a
  // FAILED one is). The node is asked first; from the counts to the reservation nothing is
  // awaited, so that concurrent requests cannot all pass them.
  const node = await deps.operatorNode().catch((err) => {
    throw new OperatorError(503, `cannot reach the operator's Fiber node: ${(err as Error).message}`);
  });
  for (const r of deps.store.inFlight(facts.playerLockHash, key)) await reconcileBounty(deps, r.result).catch(() => undefined);
  await reconcileBounty(deps, key);
  const previous = deps.store.get(key);
  if (previous?.state === "PAID") throw new OperatorError(409, "this run's bounty has been paid");
  if (previous && unresolved(previous)) {
    if (previous.paymentHash && otherNode(previous, node) && Date.now() - previous.atMs >= SENDING_GRACE_MS) throw new OperatorError(409, reviewMessage(previous));
    throw new OperatorError(409, "this run's bounty has been sent and is not settled yet; try again later");
  }
  // Each payment that failed is paid again on a new invoice, on the next committed hash: a few at
  // once, then one an hour. A hash once asked for is never asked for again.
  const tried = previous ? paymentsTried(previous) : 0;
  const hashesTried = previous?.hashesTried ?? [];
  const paymentHash = facts.bountyCommit.paymentHashes.find((h) => !hashesTried.includes(h));
  if (!paymentHash) throw new OperatorError(410, "every payment hash this run's close committed to has been tried: its bounty can no longer be paid");
  const free = deps.bountyFreeAttempts ?? DEFAULT_BOUNTY_FREE_ATTEMPTS;
  const interval = deps.bountyRetryIntervalMs ?? DEFAULT_BOUNTY_RETRY_INTERVAL_MS;
  if (previous && tried >= free && Date.now() - previous.atMs < interval) {
    const at = new Date(previous.atMs + interval).toISOString();
    throw new OperatorError(429, `this run's bounty payment has failed ${tried} times; it may be asked for again after ${at}`);
  }
  if (deps.store.countToday(facts.playerLockHash) >= policy.perPlayerPerDay) {
    throw new OperatorError(429, "this player has had today's bounties (the last 24 hours)");
  }
  const maxInFlight = deps.maxInFlightBountiesPerPlayer ?? DEFAULT_MAX_IN_FLIGHT_BOUNTIES_PER_PLAYER;
  if (deps.store.inFlight(facts.playerLockHash, key).length >= maxInFlight) {
    throw new OperatorError(429, "this player's earlier bounties are still being paid; try again once they settle");
  }
  if (!deps.store.reserve({ result: key, receiverId, playerLockHash: facts.playerLockHash, amount: amount.toString(), node, hashesTried })) {
    throw new OperatorError(409, "this run's bounty has already been sent");
  }
  paying(deps).add(key);
  try {
    return await payReserved(deps, key, receiverId, amount, tried, facts, paymentHash);
  } finally {
    paying(deps).delete(key);
  }
}

async function payReserved(
  deps: OperatorDeps,
  key: string,
  receiverId: string,
  amount: bigint,
  tried: number,
  facts: Awaited<ReturnType<typeof verifyResult>>,
  committed: string,
) {
  const done = (paymentHash: string) => ({ paymentHash, amount: amount.toString(), unit: deps.coin.name, status: facts.status, fightsPassed: facts.fightsPassed });
  /** This hash is used up: asked for once, it is never asked for (or paid on) again. */
  const burn = () => {
    const r = deps.store.get(key);
    if (!r?.hashesTried?.includes(committed)) deps.store.update(key, { hashesTried: [...(r?.hashesTried ?? []), committed] });
  };
  let paymentHash: string;
  try {
    let invoice: { invoice: string; paymentHash: string };
    try {
      invoice = await deps.requestInvoice(receiverId, amount, `Embers bounty ${key}`, deps.coin.script, committed);
    } catch (err) {
      // The LSP no longer has it as this receiver's unused hash (an invoice was made on it before, or the
      // receiver never registered it): it is not asked for again. Any other refusal leaves it for the next try.
      if (/not an unused hash/i.test((err as Error).message)) burn();
      throw err;
    }
    burn();
    // The hash read from the invoice itself (the one the node will pay), and it must be the committed one.
    paymentHash = await checkBountyInvoice(deps, invoice, amount, committed);
    // Recorded before paying: if pay() throws after the payment left, the node is asked by this hash.
    deps.store.update(key, { paymentHash, attempts: tried + 1 });
    try {
      const sent = await deps.pay(invoice.invoice);
      if (sent !== paymentHash) deps.log?.(`bounty for ${key}: the node reports payment ${sent} for invoice hash ${paymentHash}`);
    } catch (err) {
      // pay() threw, but that does not show the node did not take the payment (a timeout while the
      // node is busy, a lost answer): it stays SENDING on its hash, and is paid again only once the
      // node says it failed, or has still not heard of it after SENDING_GRACE_MS.
      deps.store.update(key, { error: (err as Error).message });
      deps.log?.(`bounty for ${key}: pay() failed (${(err as Error).message}); ${paymentHash} is left SENDING until the node says what became of it`);
      throw new OperatorError(502, `could not confirm the bounty was sent (${(err as Error).message}); it is checked with the node, ask again later`);
    }
  } catch (err) {
    if (err instanceof OperatorError) throw err;
    // Before paying (the invoice could not be had or is wrong): nothing went out.
    deps.store.update(key, { state: "FAILED", paymentHash: undefined, paymentFailed: undefined, error: (err as Error).message });
    throw new OperatorError(502, `could not send the bounty: ${(err as Error).message}`);
  }
  deps.store.update(key, { state: "SENT", paymentHash });
  deps.log?.(`bounty ${ccc.fixedPointToString(amount)} ${deps.coin.name} for ${key} → ${receiverId.slice(0, 8)}…: ${paymentHash}`);
  return done(paymentHash);
}

function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4096) {
        reject(new OperatorError(413, "request too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        return reject(new OperatorError(400, "body must be JSON"));
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) return reject(new OperatorError(400, "body must be a JSON object"));
      resolve(body as Record<string, unknown>);
    });
    request.on("error", reject);
  });
}

export function createOperatorServer(deps: OperatorDeps): Server {
  // The game is a static site on another origin; nothing here uses cookies.
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    // A JSON POST is preflighted: let browsers reuse the answer (they cap it; Chromium at 2 hours).
    "access-control-max-age": "86400",
  };
  const policy = deps.policy ?? DEFAULT_POLICY;
  // The operator's node key, for /api/info: asked of the node at most once a minute, not at every page's request.
  let nodeKey: { value: Promise<string>; atMs: number } | undefined;
  const operatorNode = () => {
    if (!nodeKey || Date.now() - nodeKey.atMs > INFO_NODE_TTL_MS) {
      const value = deps.operatorNode();
      nodeKey = { value, atMs: Date.now() };
      value.catch(() => (nodeKey = undefined)); // an error is not kept
    }
    return nodeKey.value;
  };
  const server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      // GET answers carry an ETag: a page that polls gets 304 and no body while nothing changed. "no-cache" makes
      // the browser ask every time (it never shows a stale board), only sparing the bytes.
      if (request.method === "GET" && status === 200) {
        const etag = `"${createHash("sha256").update(text).digest("base64url").slice(0, 27)}"`;
        const headers = { "content-type": "application/json", "cache-control": "no-cache", etag, ...cors };
        if (request.headers["if-none-match"] === etag) {
          response.writeHead(304, headers);
          return response.end();
        }
        response.writeHead(200, headers);
        return response.end(text);
      }
      response.writeHead(status, { "content-type": "application/json", ...cors });
      response.end(text);
    };
    try {
      const url = new URL(request.url ?? "/", "http://operator");
      if (request.method === "OPTIONS") {
        response.writeHead(204, cors);
        return response.end();
      }
      if (request.method === "GET" && url.pathname === "/api/info") {
        return send(200, {
          network: "testnet",
          lsp: deps.lspUrl,
          operatorNode: await operatorNode(),
          coin: {
            name: deps.coin.name,
            decimals: deps.coin.decimals,
            script: (({ codeHash, hashType, args }) => ({ codeHash, hashType, args }))(ccc.Script.from(deps.coin.script)),
            cellDeps: deps.coin.cellDeps,
          },
          cosmetics: deps.cosmetics,
          bounty: {
            cleared: policy.cleared.toString(),
            base: policy.base.toString(),
            perNight: policy.perNight.toString(),
            minFights: policy.minFights,
            perPlayerPerDay: policy.perPlayerPerDay,
          },
        });
      }
      if (request.method === "POST" && url.pathname === "/api/bounty") {
        return send(200, await payBounty(deps, await readJson(request)));
      }
      if (request.method === "GET" && url.pathname === "/api/bounty") {
        const key = `${url.searchParams.get("tx_hash")}:${url.searchParams.get("index")}`;
        // Brought up to date first (PAID, or FAILED so that the player's page asks again).
        const record = await reconcileBounty(deps, key).catch(() => deps.store.get(key));
        if (!record) return send(404, { error: "no bounty for that result" });
        const payment = record.paymentHash ? await deps.paymentStatus(record.paymentHash).catch(() => "unknown") : undefined;
        // Public: anyone can read result tx hashes off chain. The receiver id would let a stranger
        // ask the LSP for invoices in the player's name; the lock and payment hashes are not needed.
        return send(200, { result: record.result, state: record.state, amount: record.amount, unit: deps.coin.name, atMs: record.atMs, payment });
      }
      if (deps.market && url.pathname.startsWith("/api/market")) {
        const out = await deps.market.route(request.method ?? "GET", url.pathname, () => readJson(request), clientAddress(request));
        if (out !== undefined) return send(200, out);
      }
      send(404, { error: "not found" });
    } catch (err) {
      if (err instanceof OperatorError || err instanceof MarketError) return send(err.status, { error: err.message });
      deps.log?.(`error: ${(err as Error).stack ?? err}`);
      send(500, { error: "internal error" });
    }
  });
  // Bounties whose payment is still unsettled: recorded PAID or FAILED once the node knows.
  const reconciler = setInterval(() => void reconcileBounties(deps), 60_000);
  reconciler.unref();
  server.on("close", () => clearInterval(reconciler));
  if (deps.shop) {
    const shop = deps.shop;
    const timer = setInterval(() => void shop.tick().catch((e) => deps.log?.(`shop: ${(e as Error).message}`)), 10_000);
    // Its Fiber sales, more often: a held payment is handed to the operator's node within the LSP's wake window.
    const fiberTimer = setInterval(() => void shop.fiberTick().catch((e) => deps.log?.(`shop: ${(e as Error).message}`)), 5_000);
    server.on("close", () => {
      clearInterval(timer);
      clearInterval(fiberTimer);
    });
  }
  return server;
}
