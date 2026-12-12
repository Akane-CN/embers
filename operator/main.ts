/**
 * Runs the operator's API against an operator Fiber node and an LSP.
 *
 *   OPERATOR_FIBER_RPC  the operator node's RPC, e.g. http://127.0.0.1:8227
 *   LSP_URL             the LSP's API as this service reaches it
 *   LSP_PUBLIC_URL      the LSP's API as players' browsers reach it (default LSP_URL)
 *   CKB_RPC_URL         a CKB testnet RPC (default https://testnet.ckb.dev/)
 *   OPERATOR_PORT       default 18400
 *   OPERATOR_STATE      where paid bounties are recorded (default ./operator-state.json)
 *   EMBERS_COIN         the coin's JSON (scripts/fiber/coin.mts writes it): required
 *
 *   npx tsx operator/main.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { callLsp, ccc, FiberRpc, type Hex } from "fiber-claim-cell";
import { Market } from "./market.js";
import type { Coin } from "./bounty.js";
import { createOperatorServer, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";

const here = dirname(fileURLToPath(import.meta.url));

export function operatorDeps(params: {
  fiber: FiberRpc;
  lspUrl: string;
  lspPublicUrl?: string;
  client: ccc.Client;
  statePath: string;
  /** The operator's coin (see scripts/fiber/coin.mts): every bounty, price and stake is in it. */
  coin: Coin;
  log?: (m: string) => void;
}): OperatorDeps {
  const deployment = JSON.parse(readFileSync(join(here, "../contracts/deployments/testnet.json"), "utf8"));
  const requestInvoice: OperatorDeps["requestInvoice"] = (receiverId, amount, description, udt) =>
    callLsp(params.lspUrl, "lsp_async_request_invoice", {
      receiver_id: receiverId,
      amount: amount.toString(),
      description,
      udt: (({ codeHash, hashType, args }) => ({ codeHash, hashType, args }))(ccc.Script.from(udt)),
    });
  return {
    client: params.client,
    run: { codeHash: deployment.run.codeHash, hashType: "data2", args: deployment.run.args },
    store: new BountyStore(params.statePath),
    lspUrl: params.lspPublicUrl ?? params.lspUrl,
    coin: params.coin,
    requestInvoice,
    pay: async (invoice) => (await params.fiber.sendPayment({ invoice })).payment_hash,
    paymentStatus: async (hash) => (await params.fiber.getPayment(hash as Hex)).status,
    operatorNode: async () => (await params.fiber.nodeInfo()).pubkey,
    market: new Market(params.statePath.replace(/\.json$/, "") + "-market.json", params.client, params.coin.name),
    log: params.log,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`set ${name}`);
    return v;
  };
  const deps = operatorDeps({
    fiber: new FiberRpc(need("OPERATOR_FIBER_RPC")),
    lspUrl: need("LSP_URL"),
    lspPublicUrl: process.env.LSP_PUBLIC_URL,
    client: new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/" }),
    statePath: process.env.OPERATOR_STATE ?? "operator-state.json",
    coin: JSON.parse(readFileSync(need("EMBERS_COIN"), "utf8")),
    log: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
  });
  const port = Number(process.env.OPERATOR_PORT ?? 18400);
  createOperatorServer(deps).listen(port, () => console.log(`operator API on :${port}`));
}
