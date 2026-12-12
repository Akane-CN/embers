/**
 * The operator's API. The game site stays static; it calls this service only
 * to ask for a run's Fiber bounty, for the card market and for Fiber duels.
 *
 * Every amount is in the operator's game coin (EMB). CKB is never a bounty, a
 * price or a stake, so a player needs no CKB to be paid.
 *
 *   GET  /api/info                    the LSP to register with, the bounty table
 *   POST /api/bounty                  { receiver_id, auth_hash, result: { tx_hash, index } }
 *   GET  /api/bounty?tx_hash=&index=  what happened to that result's bounty
 *
 * A bounty is a Fiber payment from the operator's node to the player's receiver
 * id at the LSP, locked by a payment hash the player registered there. The LSP
 * forwards it over the player's channel if the player is online with a Fiber
 * node (path A), or locks it on L1 for the player to claim with no signature
 * and no CKB (path B). Unclaimed, it returns to the operator's node.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { ccc } from "fiber-claim-cell";
import { bountyFor, DEFAULT_POLICY, receiverIdFor, type Coin, type Policy } from "./bounty.js";
import { DuelError, type Duels } from "./duel.js";
import { Market, MarketError } from "./market.js";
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
  /** The payment's status at the operator's node. */
  paymentStatus: (paymentHash: string) => Promise<string>;
  operatorNode: () => Promise<string>;
  /** The card market's notice board (optional). */
  market?: Market;
  /** Duels with EMB stakes over Fiber (optional). */
  duels?: Duels;
  log?: (message: string) => void;
};

export class OperatorError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const HEX32 = /^0x[0-9a-f]{64}$/;

export async function payBounty(deps: OperatorDeps, body: Record<string, unknown>) {
  const receiverId = String(body.receiver_id ?? "");
  const authHash = String(body.auth_hash ?? "") as ccc.Hex;
  const result = (body.result ?? {}) as { tx_hash?: string; index?: number };
  if (!/^[0-9a-f]{32}$/.test(receiverId)) throw new OperatorError(400, "receiver_id must be 16 bytes of hex");
  if (!HEX32.test(authHash)) throw new OperatorError(400, "auth_hash must be 32 bytes of hex");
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
  if (receiverIdFor(facts.playerLockHash, authHash) !== receiverId) {
    throw new OperatorError(403, "this receiver is not registered with the lock that played this run");
  }
  const policy = deps.policy ?? DEFAULT_POLICY;
  const amount = bountyFor(facts, policy);
  if (amount === 0n) throw new OperatorError(422, "this run earns no bounty");
  if (deps.store.countToday(facts.playerLockHash) >= policy.perPlayerPerDay) {
    throw new OperatorError(429, "this player has had today's bounties");
  }
  if (!deps.store.reserve({ result: key, receiverId, playerLockHash: facts.playerLockHash, amount: amount.toString() })) {
    throw new OperatorError(409, "this run's bounty has already been sent");
  }
  try {
    const { invoice } = await deps.requestInvoice(receiverId, amount, `Embers bounty ${key}`, deps.coin.script);
    const paymentHash = await deps.pay(invoice);
    deps.store.update(key, { state: "SENT", paymentHash });
    deps.log?.(`bounty ${ccc.fixedPointToString(amount)} ${deps.coin.name} for ${key} → ${receiverId.slice(0, 8)}…: ${paymentHash}`);
    return { paymentHash, amount: amount.toString(), unit: deps.coin.name, status: facts.status, fightsPassed: facts.fightsPassed };
  } catch (err) {
    deps.store.update(key, { state: "FAILED", error: (err as Error).message });
    throw new OperatorError(502, `could not send the bounty: ${(err as Error).message}`);
  }
}

function readJson(request: IncomingMessage, limit = 4096): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new OperatorError(413, "request too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new OperatorError(400, "body must be JSON"));
      }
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
        return send(200, { ...record, payment });
      }
      if (deps.market && url.pathname.startsWith("/api/market")) {
        const out = await deps.market.route(request.method ?? "GET", url.pathname, () => readJson(request));
        if (out !== undefined) return send(200, out);
      }
      if (deps.duels && url.pathname.startsWith("/api/duels")) {
        // A reveal carries a whole tape.
        const out = await deps.duels.route(request.method ?? "GET", url.pathname, () => readJson(request, 32_768));
        if (out !== undefined) return send(200, out);
      }
      send(404, { error: "not found" });
    } catch (err) {
      if (err instanceof OperatorError || err instanceof MarketError || err instanceof DuelError) return send(err.status, { error: err.message });
      deps.log?.(`error: ${(err as Error).stack ?? err}`);
      send(500, { error: "internal error" });
    }
  });
  if (deps.duels) {
    const duels = deps.duels;
    const timer = setInterval(() => void duels.tick(), 3000);
    server.on("close", () => clearInterval(timer));
  }
  return server;
}
