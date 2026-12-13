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
 * The LSP's invoice is read on the operator's own node before it is paid: it must be the LSP
 * node's, for the bounty, in the coin, under ckb_hash, on the payment hash the LSP named.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { ccc } from "fiber-claim-cell";
import { bountyFor, DEFAULT_POLICY, receiverIdFor, type Coin, type Policy } from "./bounty.js";
import { type InvoiceCheck, Market, MarketError } from "./market.js";
import type { Shop } from "./shop.js";
import { BountyStore } from "./store.js";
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
  /** The LSP's lsp_async_request_invoice, in the coin. */
  requestInvoice: (receiverId: string, amount: bigint, description: string, udt: ccc.ScriptLike) => Promise<{ invoice: string; paymentHash: string }>;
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

/**
 * Reads the LSP's invoice on the operator's own node before it is paid: whatever the LSP (or
 * anyone between it and this service) hands back, the node pays what the invoice says. It must
 * be for the bounty's amount, in the coin, payable to the LSP's node, under ckb_hash, on the
 * payment hash the LSP named. Returns the invoice's payment hash.
 */
async function checkBountyInvoice(deps: OperatorDeps, got: { invoice: string; paymentHash: string }, amount: bigint): Promise<string> {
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
  if (typeof inv.paymentHash !== "string" || !HEX32.test(inv.paymentHash) || inv.paymentHash !== got.paymentHash) wrong.push("not on the payment hash the LSP named");
  if (wrong.length > 0) throw new Error(`the LSP's invoice is wrong (${wrong.join("; ")}); not paid`);
  return inv.paymentHash;
}

/**
 * Before a FAILED bounty is paid again: did the previous payment go out after all? A pay() call
 * can throw after the node started the payment (a lost response, a timeout). Returns "paid" when it
 * succeeded, "retry" when it failed or never reached the node; throws while it is unresolved.
 */
async function previousPayment(deps: OperatorDeps, paymentHash: string): Promise<"paid" | "retry"> {
  let status: string;
  try {
    status = await deps.paymentStatus(paymentHash);
  } catch (err) {
    if (err instanceof PaymentUnknown) return "retry";
    throw new OperatorError(503, `cannot tell whether the previous payment went out: ${(err as Error).message}`);
  }
  if (status === "Success") return "paid";
  if (status === "Failed") return "retry";
  throw new OperatorError(409, `the previous payment for this run is ${status}; try again later`);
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
  if (!facts.bountyCommit || "0x" + createHash("sha256").update(bountyToken).digest("hex") !== facts.bountyCommit) {
    throw new OperatorError(403, "this run's close transaction does not commit to that token: only its player can ask for its bounty");
  }
  if (receiverIdFor(facts.playerLockHash, authHash) !== receiverId) {
    throw new OperatorError(403, "this receiver is not registered with the lock that played this run");
  }
  const policy = deps.policy ?? DEFAULT_POLICY;
  const amount = bountyFor(facts, policy);
  if (amount === 0n) throw new OperatorError(422, "this run earns no bounty");
  if (deps.store.countToday(facts.playerLockHash) >= policy.perPlayerPerDay) {
    throw new OperatorError(429, "this player has had today's bounties");
  }
  const previous = deps.store.get(key);
  if (!deps.store.reserve({ result: key, receiverId, playerLockHash: facts.playerLockHash, amount: amount.toString() })) {
    throw new OperatorError(409, "this run's bounty has already been sent");
  }
  const done = (paymentHash: string) => ({ paymentHash, amount: amount.toString(), unit: deps.coin.name, status: facts.status, fightsPassed: facts.fightsPassed });
  // A retry of a FAILED bounty whose payment had started: pay again only if that payment is known to have failed.
  if (previous?.state === "FAILED" && previous.paymentHash) {
    try {
      if ((await previousPayment(deps, previous.paymentHash)) === "paid") {
        deps.store.update(key, { state: "SENT", paymentHash: previous.paymentHash, error: undefined });
        deps.log?.(`bounty for ${key}: the earlier payment ${previous.paymentHash} went out after all`);
        return done(previous.paymentHash);
      }
    } catch (err) {
      deps.store.update(key, { state: "FAILED", paymentHash: previous.paymentHash, error: (err as Error).message });
      throw err;
    }
  }
  let paymentHash: string | undefined;
  try {
    const invoice = await deps.requestInvoice(receiverId, amount, `Embers bounty ${key}`, deps.coin.script);
    // The hash read from the invoice itself (the one the node will pay), not the LSP's word for it.
    const invoiceHash = await checkBountyInvoice(deps, invoice, amount);
    // Recorded before paying: if pay() throws after the payment left, a retry finds it by this hash.
    paymentHash = invoiceHash;
    deps.store.update(key, { paymentHash });
    const sent = await deps.pay(invoice.invoice);
    if (sent !== invoiceHash) deps.log?.(`bounty for ${key}: the node reports payment ${sent} for invoice hash ${invoiceHash}`);
    deps.store.update(key, { state: "SENT", paymentHash });
    deps.log?.(`bounty ${ccc.fixedPointToString(amount)} ${deps.coin.name} for ${key} → ${receiverId.slice(0, 8)}…: ${paymentHash}`);
    return done(paymentHash);
  } catch (err) {
    deps.store.update(key, { state: "FAILED", paymentHash, error: (err as Error).message });
    throw new OperatorError(502, `could not send the bounty: ${(err as Error).message}`);
  }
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
  };
  const policy = deps.policy ?? DEFAULT_POLICY;
  const server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json", ...cors });
      response.end(JSON.stringify(body));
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
          operatorNode: await deps.operatorNode(),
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
        const record = deps.store.get(key);
        if (!record) return send(404, { error: "no bounty for that result" });
        const payment = record.paymentHash ? await deps.paymentStatus(record.paymentHash).catch(() => "unknown") : undefined;
        // Public: anyone can read result tx hashes off chain. The receiver id would let a stranger
        // ask the LSP for invoices in the player's name; the lock and payment hashes are not needed.
        return send(200, { result: record.result, state: record.state, amount: record.amount, unit: deps.coin.name, atMs: record.atMs, payment });
      }
      if (deps.market && url.pathname.startsWith("/api/market")) {
        const out = await deps.market.route(request.method ?? "GET", url.pathname, () => readJson(request), request.socket.remoteAddress ?? "unknown");
        if (out !== undefined) return send(200, out);
      }
      send(404, { error: "not found" });
    } catch (err) {
      if (err instanceof OperatorError || err instanceof MarketError) return send(err.status, { error: err.message });
      deps.log?.(`error: ${(err as Error).stack ?? err}`);
      send(500, { error: "internal error" });
    }
  });
  if (deps.shop) {
    const shop = deps.shop;
    const timer = setInterval(() => void shop.tick().catch((e) => deps.log?.(`shop: ${(e as Error).message}`)), 10_000);
    server.on("close", () => clearInterval(timer));
  }
  return server;
}
