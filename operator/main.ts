/**
 * Runs the operator's API against an operator Fiber node and an LSP.
 *
 *   OPERATOR_FIBER_RPC  the operator node's RPC, e.g. http://127.0.0.1:8227
 *   LSP_URL             the LSP's API as this service reaches it: the operator's own LSP or a third
 *                       party's. A bounty is paid only on an invoice for one of the payment hashes the
 *                       run's close committed to, whose preimages only the player holds (server.ts):
 *                       whoever answers there can make a payment fail, never take it. Use TLS all the
 *                       same: the payer key goes there as a bearer token, and whoever learns it can use
 *                       the room the LSP keeps for the operator's payments.
 *   LSP_PUBLIC_URL      the LSP's API as players' browsers reach it (default LSP_URL)
 *   CKB_RPC_URL         a CKB testnet RPC (default https://testnet.ckb.dev/); used alone, with no
 *                       fallback to other public nodes, so that one node's answers are not mixed
 *                       with another's (a lagging fallback "does not know" what CKB_RPC_URL has)
 *   OPERATOR_PORT       default 18400
 *   OPERATOR_STATE      where paid bounties are recorded (default ./operator-state.json)
 *   EMBERS_COIN         the coin's JSON (scripts/fiber/coin.mts writes it): required
 *   SHOP_KEY_FILE       an L1 key holding EMB and CKB: runs the card shop (buy-back and resale)
 *   EMBERS_COSMETICS    the cosmetics' JSON (scripts/fiber/cosmetics.mts writes it): the shop sells them
 *   EMBERS_LSP_PAYER_KEY       the operator's payer key at the LSP (sent as a bearer token on
 *                              lsp_async_request_invoice, so bounties are not held to the LSP's
 *                              anonymous invoice cap); or EMBERS_LSP_PAYER_KEY_FILE, a file holding it.
 *                              The LSP lists its sha256 in LSP_PAYER_KEY_HASHES (operator/lsp.ts).
 *   SHOP_MAX_OFFER_CKB  most CKB the shop keeps in offer cells at once (default 1500)
 *   SHOP_FIBER          "0": the shop sells on L1 only. Otherwise its offers can also be bought over Fiber (shopfiber.ts)
 *   SHOP_FIBER_ON_NODE  "0": the shop is paid on L1 (claim cells). Otherwise over the operator node's channel when it can
 *   SHOP_FIBER_STATE    the shop's Fiber sales (preimages: keep it private), default beside OPERATOR_STATE
 *   SHOP_FIBER_MAX_UNPAID  at most this many of the shop's Fiber sales unpaid at once (default 100); one per client
 *   TRUST_PROXY_HOPS    reverse proxies in front of the API whose X-Forwarded-For is trusted (default 0):
 *                       the board's take limit counts clients, not the proxy (clientaddr.ts)
 *   MARKET_TAKES_PER_CLIENT, MARKET_TAKE_WINDOW_MINUTES   takes one client address may make per
 *                       window (default 3 per 15 minutes)
 *
 *   npx tsx operator/main.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { callLsp, ccc, FiberRpc, KNOWN_DEPLOYMENTS, type Hex } from "fiber-claim-cell";
import { type InvoiceCheck, Market, type TakeLimits } from "./market.js";
import { Shop } from "./shop.js";
import { ShopReceiver } from "./shopfiber.js";
import type { Coin } from "./bounty.js";

/** The cosmetics issued as tokens: their types, and the cell deps to move them. */
export type Cosmetics = { items: { id: number; script: ccc.ScriptLike }[]; cellDeps: ccc.CellDepLike[] };
import { createOperatorServer, PaymentUnknown, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";

const here = dirname(fileURLToPath(import.meta.url));

export function operatorDeps(params: {
  fiber: FiberRpc;
  lspUrl: string;
  lspPublicUrl?: string;
  client: ccc.Client;
  statePath: string;
  /** The operator's coin (see scripts/fiber/coin.mts): every bounty and price is in it. */
  coin: Coin;
  /** The shop's L1 wallet: with it, the operator buys cards back and sells them again. */
  shopSigner?: ccc.Signer;
  /** The cosmetics' token types (scripts/fiber/cosmetics.mts writes them). */
  cosmetics?: Cosmetics;
  /** The operator's payer key at the LSP: lifts bounty invoices out of the LSP's anonymous cap. */
  lspPayerKey?: string;
  /** Most CKB (in shannons) the shop keeps in offer cells at once. */
  shopMaxOfferCapacity?: bigint;
  /** The shop sells over Fiber too (default true when it runs): paid over the operator node's channel (`onNode`, default) or on L1. */
  shopFiber?: { enabled?: boolean; onNode?: boolean; statePath?: string; maxUnpaid?: number };
  /** Limits on market takes (per client address and per buyer lock). */
  takeLimits?: Partial<TakeLimits>;
  log?: (m: string) => void;
}): OperatorDeps {
  const deployment = JSON.parse(readFileSync(join(here, "../contracts/deployments/testnet.json"), "utf8"));
  const tokenType = (t: number) => ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: deployment.xudt.hashType, args: deployment.tokens[t].mintLockHash });
  const requestInvoice: OperatorDeps["requestInvoice"] = (receiverId, amount, description, udt, paymentHash) =>
    callLsp(
      params.lspUrl,
      "lsp_async_request_invoice",
      {
        receiver_id: receiverId,
        amount: amount.toString(),
        description,
        udt: (({ codeHash, hashType, args }) => ({ codeHash, hashType, args }))(ccc.Script.from(udt)),
        // One of the hashes the run's close committed to: the LSP does not choose it (server.ts).
        payment_hash: paymentHash,
      },
      params.lspPayerKey,
    );
  // Invoices are read on the operator's own node; the LSP's node is named by the LSP (asked once).
  // Used for the bounties the operator pays and for the invoices of locked cards on the board.
  const invoices: InvoiceCheck = {
    parse: async (invoice) => {
      const r = await params.fiber.parseInvoice(invoice);
      const attr = (name: string) => r.invoice.data.attrs.find((a: Record<string, unknown>) => name in a)?.[name] as string | undefined;
      return {
        paymentHash: r.invoice.data.payment_hash,
        amount: r.invoice.amount ? BigInt(r.invoice.amount) : 0n,
        udt: attr("udt_script"),
        payee: attr("payee_public_key"),
        hashAlgorithm: attr("hash_algorithm"),
      };
    },
    lspNode: (() => {
      let node: Promise<string> | undefined;
      return () => (node ??= callLsp<{ nodePubkey: string }>(params.lspUrl, "lsp_async_get_info", {}).then((i) => i.nodePubkey).catch((e) => ((node = undefined), Promise.reject(e))));
    })(),
  };
  const market = new Market(params.statePath.replace(/\.json$/, "") + "-market.json", params.client, params.coin.name, {
    offerCodeHash: deployment.offer.codeHash,
    coinTypeHash: ccc.Script.from(params.coin.script).hash(),
    tokenTypeHash: (t) => tokenType(t).hash(),
    itemTypeHash: (id) => {
      const it = params.cosmetics?.items.find((x) => x.id === id);
      return it && ccc.Script.from(it.script).hash();
    },
    items: params.cosmetics ? Math.max(-1, ...params.cosmetics.items.map((x) => x.id)) + 1 : 0,
    claimLockCodeHash: KNOWN_DEPLOYMENTS.testnet!.codeHash,
  }, params.takeLimits, invoices);
  let shopLock: (() => Promise<ccc.Script>) | undefined;
  if (params.shopFiber?.maxUnpaid !== undefined && Number.isInteger(params.shopFiber.maxUnpaid) && params.shopFiber.maxUnpaid > 0) market.shopMaxUnpaid = params.shopFiber.maxUnpaid;
  const shopFiber =
    params.shopSigner && params.shopFiber?.enabled !== false
      ? new ShopReceiver({
          statePath: params.shopFiber?.statePath ?? params.statePath.replace(/\.json$/, "") + "-shop-fiber.json",
          lspUrl: params.lspUrl,
          client: params.client,
          coin: params.coin,
          lock: () => shopLock!(),
          node: params.fiber,
          receiveOnNode: params.shopFiber?.onNode !== false,
          log: params.log,
        })
      : undefined;
  const shop = params.shopSigner
    ? new Shop({
        client: params.client,
        signer: params.shopSigner,
        coin: params.coin,
        market,
        offer: { codeHash: deployment.offer.codeHash, cellDep: { outPoint: deployment.offer.cellDep, depType: "code" } },
        xudtCellDep: { outPoint: deployment.xudt.cellDep, depType: "code" },
        tokenType,
        cosmetics: params.cosmetics?.items,
        maxOfferCapacity: params.shopMaxOfferCapacity,
        fiber: shopFiber,
        log: params.log,
      })
    : undefined;
  if (shop) shopLock = () => shop.lockScript();
  if (shop) market.shopInfo = () => shop.info();
  return {
    client: params.client,
    cosmetics: params.cosmetics,
    run: { codeHash: deployment.run.codeHash, hashType: "data2", args: deployment.run.args },
    store: new BountyStore(params.statePath),
    lspUrl: params.lspPublicUrl ?? params.lspUrl,
    coin: params.coin,
    requestInvoice,
    pay: async (invoice) => (await params.fiber.sendPayment({ invoice })).payment_hash,
    // A bounty's invoice is read before it is paid: the LSP's node, the amount, the coin, ckb_hash, the hash.
    parseInvoice: invoices.parse,
    lspNode: invoices.lspNode,
    paymentStatus: async (hash) => {
      try {
        return (await params.fiber.getPayment(hash as Hex)).status;
      } catch (err) {
        // fnn's answer for a hash it has no payment for: the payment never started.
        if (/Payment session not found/i.test((err as Error).message)) throw new PaymentUnknown((err as Error).message);
        throw err;
      }
    },
    operatorNode: async () => (await params.fiber.nodeInfo()).pubkey,
    market,
    shop,
    log: params.log,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`set ${name}`);
    return v;
  };
  const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckb.dev/", fallbacks: [] });
  const deps = operatorDeps({
    fiber: new FiberRpc(need("OPERATOR_FIBER_RPC")),
    lspUrl: need("LSP_URL"),
    lspPublicUrl: process.env.LSP_PUBLIC_URL,
    client,
    statePath: process.env.OPERATOR_STATE ?? "operator-state.json",
    coin: JSON.parse(readFileSync(need("EMBERS_COIN"), "utf8")),
    cosmetics: process.env.EMBERS_COSMETICS ? JSON.parse(readFileSync(process.env.EMBERS_COSMETICS, "utf8")) : undefined,
    shopSigner: process.env.SHOP_KEY_FILE ? new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.SHOP_KEY_FILE, "utf8").trim()) : undefined,
    lspPayerKey: process.env.EMBERS_LSP_PAYER_KEY ?? (process.env.EMBERS_LSP_PAYER_KEY_FILE ? readFileSync(process.env.EMBERS_LSP_PAYER_KEY_FILE, "utf8").trim() : undefined),
    shopMaxOfferCapacity: process.env.SHOP_MAX_OFFER_CKB ? BigInt(process.env.SHOP_MAX_OFFER_CKB) * 100_000_000n : undefined,
    shopFiber: { enabled: process.env.SHOP_FIBER !== "0", onNode: process.env.SHOP_FIBER_ON_NODE !== "0", statePath: process.env.SHOP_FIBER_STATE, maxUnpaid: process.env.SHOP_FIBER_MAX_UNPAID ? Number(process.env.SHOP_FIBER_MAX_UNPAID) : undefined },
    takeLimits: {
      ...(process.env.MARKET_TAKES_PER_CLIENT ? { perClient: Number(process.env.MARKET_TAKES_PER_CLIENT) } : {}),
      ...(process.env.MARKET_TAKE_WINDOW_MINUTES ? { windowMs: Number(process.env.MARKET_TAKE_WINDOW_MINUTES) * 60_000 } : {}),
    },
    log: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
  });
  // The board knows the shop's lock (and whether it sells over Fiber) from the start.
  await deps.shop?.lockScript();
  const port = Number(process.env.OPERATOR_PORT ?? 18400);
  createOperatorServer(deps).listen(port, () => console.log(`operator API on :${port}`));
}
