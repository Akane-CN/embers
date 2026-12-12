/**
 * Runs the fiber-claim-cell LSP module (RFC 0001: async receive) next to an LSP Fiber node.
 * The operator may run this itself, or players' bounties may go through a third party's LSP.
 *
 *   LSP_FIBER_RPC   the LSP node's RPC, e.g. http://127.0.0.1:8237
 *   LSP_KEY_FILE    a file holding the L1 key that funds claim cells (path B) and receives refunds
 *   LSP_PORT        default 18300 (players' browsers call it: put it behind HTTPS)
 *   LSP_STATE       default ./lsp-state.json
 *   CKB_RPC_URL     default https://testnet.ckb.dev/
 *
 *   npx tsx operator/lsp.ts
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AsyncReceiveLsp, ccc, createLspServer, type Deployment, FiberRpc, type LspConfig } from "fiber-claim-cell";
import type { Coin } from "./bounty.js";
import deploymentJson from "fiber-claim-cell/deployments/testnet.json" with { type: "json" };

const CKB = 100_000_000n;
const HOUR = 3_600_000n;
const MINUTE = 60_000n;

/** The LSP's parameters. Timings follow RFC 0001; see fiber-claim-cell for what each one bounds. */
export function lspConfig(p: {
  fiber: FiberRpc;
  client: ccc.Client;
  signer: ccc.Signer;
  statePath: string;
  tWakeSeconds?: bigint;
  /** TEST ONLY: shortens the claim window to show a refund in minutes. */
  testClaimExpirySeconds?: bigint;
  /** The operator's coin: accepted at 1 coin per CKB for fronting coin cells on path B. */
  coin: Coin;
  log?: (m: string) => void;
}): LspConfig {
  return {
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
    // A duel's winnings invoice is paid when the duel ends: up to 10 min + 4 h + 1 h after it is issued.
    invoiceExpirySeconds: 6n * 3600n,
    testClaimExpirySeconds: p.testClaimExpirySeconds,
    udts: [{ name: p.coin.name, script: p.coin.script, cellDeps: p.coin.cellDeps, unitsPerCkb: 100_000_000n }],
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
  const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" });
  const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);
  const lsp = new AsyncReceiveLsp(
    lspConfig({
      fiber: new FiberRpc(need("LSP_FIBER_RPC")),
      client,
      signer: new ccc.SignerCkbPrivateKey(client, readFileSync(need("LSP_KEY_FILE"), "utf8").trim()),
      statePath: process.env.LSP_STATE ?? "lsp-state.json",
      coin: JSON.parse(readFileSync(need("EMBERS_COIN"), "utf8")),
      log,
    }),
  );
  await lsp.init();
  setInterval(() => void lsp.tick().catch((e) => log(`tick: ${(e as Error).message}`)), 3000);
  const port = Number(process.env.LSP_PORT ?? 18300);
  createLspServer(lsp).listen(port, () => log(`LSP API on :${port}`));
}
