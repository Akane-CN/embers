/**
 * Runs the fiber-claim-cell LSP module (RFC 0001: async receive) next to an LSP Fiber node.
 * The operator may run this itself, or players' bounties may go through a third party's LSP.
 *
 *   LSP_FIBER_RPC   the LSP node's RPC, e.g. http://127.0.0.1:8237
 *   LSP_KEY_FILE    a file holding the L1 key that funds claim cells (path B) and receives refunds
 *   LSP_PORT        default 18300 (players' browsers call it: put it behind HTTPS)
 *   LSP_STATE       default ./lsp-state.json
 *   CKB_RPC_URL     default https://testnet.ckb.dev/
 *   LSP_PAYER_KEY_HASHES   comma-separated sha256 (0x hex) of payer keys (the operator's
 *                   EMBERS_LSP_PAYER_KEY): those payers may use a receiver's whole invoice cap
 *   LSP_PAYER_KEY_FILE     a file holding the operator's payer key itself (the same file as the
 *                   operator's EMBERS_LSP_PAYER_KEY_FILE): its hash is added to LSP_PAYER_KEY_HASHES
 *   LSP_ANON_INVOICES      unpaid anonymous invoices per receiver (default 4)
 *   LSP_ANON_EXPIRY_SECONDS  expiry of anonymous invoices (default 600)
 *   LSP_MAX_RECEIVERS      default 50000
 *   LSP_REGISTRATIONS_PER_HOUR  registrations per client address per hour (default 30)
 *   TRUST_PROXY_HOPS            reverse proxies in front of the API whose X-Forwarded-For is trusted (default 0)
 *   LSP_MAX_EXPOSURE_CKB               most CKB out in claim cells at once (default 50000)
 *   LSP_MAX_EXPOSURE_PER_RECEIVER_CKB  the same for one receiver (default 2000)
 *   LSP_MAX_EXPOSURE_PER_PEER_CKB      the same for payments that came in through one channel
 *                   peer (default 25000): receiver ids cost nothing, channels do. Counted apart for
 *                   payments with a payer key and for the rest
 *   LSP_MAX_ANON_EXPOSURE_CKB          the part of LSP_MAX_EXPOSURE_CKB anonymous payments (no token)
 *                   may use (default 10% of it)
 *   LSP_PAYER_RESERVED_EXPOSURE_CKB    the part of LSP_MAX_EXPOSURE_CKB kept for payments with a payer
 *                   key (the operator's bounties; default half of it): payments without one, anonymous
 *                   or with a receiver's own token (anyone can register a receiver), cannot use it.
 *                   Strangers can still fill the rest, and make sellers' path-B sales wait.
 *   A path-B payment in EMB ties up about 211 CKB of LSP_KEY_FILE's wallet until it is claimed
 *   or refunded. Over a limit, a payment waits for room, and goes back to its payer if none
 *   appears before its claim window closes.
 *   LSP_COIN_PER_CKB   the rate path B charges for fronting a receiver's coin cell (about 142 CKB,
 *                   repaid out of the payment, in the coin): coins per CKB, a decimal (default 1,
 *                   e.g. "2.5"). That is the LSP selling CKB for the coin, so it is done only for
 *                   invoices requested with a payer key (the operator's bounties) or with the
 *                   receiver's own token (a seller's sale); an anonymous coin invoice is not issued
 *                   to a receiver with no Fiber node. Set the rate at or above what a CKB is worth
 *                   in the coin, or the LSP's CKB is sold cheap to every bounty winner and seller.
 *
 * The chain client has no fallbacks (`fallbacks: []`): ccc's public client otherwise sends a
 * request that failed on CKB_RPC_URL to other public nodes, and the claim-cell logic must not take
 * another node's answer ("unknown out point" from one that is behind) for its own node's.
 *
 * The operator reaches this API at its LSP_URL with its payer key and names the payment hash of
 * each bounty invoice itself (one the run's close committed to): this LSP cannot settle a bounty
 * or a sale without the player's preimage, only refuse it. Its payer key travels as a bearer token,
 * so put the path behind TLS (operator/main.ts).
 *
 *   npx tsx operator/lsp.ts
 */
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { clientAddress } from "./clientaddr.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AsyncReceiveLsp, ccc, createLspServer, type Deployment, FiberRpc, type LspConfig } from "fiber-claim-cell";
import type { Coin } from "./bounty.js";
import deploymentJson from "fiber-claim-cell/deployments/testnet.json" with { type: "json" };

const CKB = 100_000_000n;
const HOUR = 3_600_000n;
const MINUTE = 60_000n;

/**
 * Limits on the LSP's public methods (fiber-claim-cell after the request_invoice hardening). Kept
 * as an intersection so this file also compiles against an older fiber-claim-cell, which ignores them.
 */
export type LspLimits = {
  payerKeyHashes?: string[];
  maxAnonymousInvoicesPerReceiver?: number;
  anonymousInvoiceExpirySeconds?: bigint;
  maxInvoiceAmount?: bigint;
  maxDescriptionBytes?: number;
  maxReceivers?: number;
  pruneFailedAfterDays?: number;
  maxExposure?: bigint;
  maxExposurePerReceiver?: bigint;
  maxExposurePerPeer?: bigint;
  maxAnonymousExposure?: bigint;
  payerKeyReservedExposure?: bigint;
};

/**
 * LSP_COIN_PER_CKB → the coin's base units per CKB (`unitsPerCkb`). A positive decimal with at most
 * the coin's decimals; unset means 1 coin per CKB.
 */
export function coinUnitsPerCkb(value: string | undefined, decimals: number): bigint {
  if (value === undefined || value.trim() === "") return 10n ** BigInt(decimals);
  const v = value.trim();
  const m = /^([0-9]{1,12})(?:\.([0-9]+))?$/.exec(v);
  if (!m || (m[2]?.length ?? 0) > decimals) throw new Error(`LSP_COIN_PER_CKB must be a positive decimal with at most ${decimals} decimals, got ${JSON.stringify(value)}`);
  const units = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
  if (units <= 0n) throw new Error("LSP_COIN_PER_CKB must be more than 0");
  return units;
}

/** The LSP's parameters. Timings follow RFC 0001; see fiber-claim-cell for what each one bounds. */
export function lspConfig(p: {
  fiber: FiberRpc;
  client: ccc.Client;
  signer: ccc.Signer;
  statePath: string;
  tWakeSeconds?: bigint;
  /** TEST ONLY: shortens the claim window to show a refund in minutes. */
  testClaimExpirySeconds?: bigint;
  /** The operator's coin: accepted at `coinUnitsPerCkb` for fronting coin cells on path B. */
  coin: Coin;
  /** The coin's base units per CKB that path B charges for the CKB it fronts (default 1 coin per CKB). */
  coinUnitsPerCkb?: bigint;
  /** sha256 (0x hex) of payer keys that may use a receiver's whole invoice cap (the operator's). */
  payerKeyHashes?: string[];
  limits?: LspLimits;
  log?: (m: string) => void;
}): LspConfig & LspLimits {
  return {
    maxAnonymousInvoicesPerReceiver: 4,
    anonymousInvoiceExpirySeconds: 600n,
    maxDescriptionBytes: 512,
    // The LSP's CKB in claim cells: without limits, unclaimed path-B payments could tie up its whole wallet.
    maxExposure: 50_000n * CKB,
    maxExposurePerReceiver: 2_000n * CKB,
    maxExposurePerPeer: 25_000n * CKB,
    ...p.limits,
    payerKeyHashes: p.payerKeyHashes ?? p.limits?.payerKeyHashes ?? [],
    fiber: p.fiber,
    client: p.client,
    signer: p.signer,
    deployment: deploymentJson as Deployment,
    statePath: p.statePath,
    currency: "Fibt",
    feePathA: { base: 0n, ppm: 1000n },
    feePathB: { base: 1n * CKB, ppm: 1000n },
    dFinalMs: 24n * HOUR,
    dMinMs: 160n * MINUTE,
    dRandMs: 4n * HOUR,
    dFwdMs: 4n * HOUR,
    deltaSettleMs: 4n * HOUR,
    tWakeMs: (p.tWakeSeconds ?? 20n) * 1000n,
    wMinMs: 6n * HOUR,
    deltaMarginMs: 1n * HOUR,
    minConfirmations: 4,
    invoiceExpirySeconds: 3600n,
    testClaimExpirySeconds: p.testClaimExpirySeconds,
    udts: [{ name: p.coin.name, script: p.coin.script, cellDeps: p.coin.cellDeps, unitsPerCkb: p.coinUnitsPerCkb ?? 10n ** BigInt(p.coin.decimals ?? 8) }],
    wake: async () => {},
    log: p.log,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`set ${name}`);
    return v;
  };
  // One node, no silent fallbacks (see above).
  const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/", fallbacks: [] });
  const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);
  const coin: Coin = JSON.parse(readFileSync(need("EMBERS_COIN"), "utf8"));
  const lsp = new AsyncReceiveLsp(
    lspConfig({
      fiber: new FiberRpc(need("LSP_FIBER_RPC")),
      client,
      signer: new ccc.SignerCkbPrivateKey(client, readFileSync(need("LSP_KEY_FILE"), "utf8").trim()),
      statePath: process.env.LSP_STATE ?? "lsp-state.json",
      coin,
      coinUnitsPerCkb: coinUnitsPerCkb(process.env.LSP_COIN_PER_CKB, coin.decimals ?? 8),
      payerKeyHashes: [
        ...(process.env.LSP_PAYER_KEY_HASHES ?? "").split(",").map((h) => h.trim().toLowerCase()).filter((h) => /^0x[0-9a-f]{64}$/.test(h)),
        ...(process.env.LSP_PAYER_KEY_FILE ? ["0x" + createHash("sha256").update(readFileSync(process.env.LSP_PAYER_KEY_FILE, "utf8").trim()).digest("hex")] : []),
      ],
      limits: {
        ...(process.env.LSP_ANON_INVOICES ? { maxAnonymousInvoicesPerReceiver: Number(process.env.LSP_ANON_INVOICES) } : {}),
        ...(process.env.LSP_ANON_EXPIRY_SECONDS ? { anonymousInvoiceExpirySeconds: BigInt(process.env.LSP_ANON_EXPIRY_SECONDS) } : {}),
        ...(process.env.LSP_MAX_RECEIVERS ? { maxReceivers: Number(process.env.LSP_MAX_RECEIVERS) } : {}),
        ...(process.env.LSP_MAX_EXPOSURE_CKB ? { maxExposure: BigInt(process.env.LSP_MAX_EXPOSURE_CKB) * CKB } : {}),
        ...(process.env.LSP_MAX_EXPOSURE_PER_RECEIVER_CKB ? { maxExposurePerReceiver: BigInt(process.env.LSP_MAX_EXPOSURE_PER_RECEIVER_CKB) * CKB } : {}),
        ...(process.env.LSP_MAX_EXPOSURE_PER_PEER_CKB ? { maxExposurePerPeer: BigInt(process.env.LSP_MAX_EXPOSURE_PER_PEER_CKB) * CKB } : {}),
        ...(process.env.LSP_MAX_ANON_EXPOSURE_CKB ? { maxAnonymousExposure: BigInt(process.env.LSP_MAX_ANON_EXPOSURE_CKB) * CKB } : {}),
        ...(process.env.LSP_PAYER_RESERVED_EXPOSURE_CKB ? { payerKeyReservedExposure: BigInt(process.env.LSP_PAYER_RESERVED_EXPOSURE_CKB) * CKB } : {}),
      },
      log,
    }),
  );
  await lsp.init();
  setInterval(() => void lsp.tick().catch((e) => log(`tick: ${(e as Error).message}`)), 3000);
  const port = Number(process.env.LSP_PORT ?? 18300);
  // Older fiber-claim-cell builds take no options and ignore them.
  // Behind a reverse proxy the socket address is the proxy's: TRUST_PROXY_HOPS makes the limit per client (clientaddr.ts).
  const serverOptions = { registrationsPerClientPerHour: Number(process.env.LSP_REGISTRATIONS_PER_HOUR ?? 30), clientAddress: (r: IncomingMessage) => clientAddress(r) };
  (createLspServer as (l: AsyncReceiveLsp, o?: typeof serverOptions) => ReturnType<typeof createLspServer>)(lsp, serverOptions).listen(port, () => log(`LSP API on :${port}`));
}
