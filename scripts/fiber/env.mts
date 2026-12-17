/**
 * The Fiber side of Embers, run locally against CKB testnet, for a demo or a test:
 *
 *   operator node ──channel──▶ LSP node ──channel──▶ player node (optional, for path A)
 *
 * plus the LSP module (fiber-claim-cell) and the operator API (operator/). The game
 * itself stays a static page; point a test build at OPERATOR_URL below.
 *
 *   TESTNET_PRIVATE_KEY=0x… FNN_BIN=… FNN_CONFIG_TEMPLATE=… npx tsx scripts/fiber/env.mts
 *
 * Environment:
 *   CLAIM_EXPIRY_SECONDS  shorten the L1 claim window (to show a refund); default: real (hours)
 *   TWAKE_SECONDS         how long the LSP waits for a player's node before going on chain (default 20)
 *   SHOP=1                run the operator's card shop with its own L1 wallet (FIBER_E2E_DIR/shop.key),
 *                         funded from TESTNET_PRIVATE_KEY with CKB and EMB on first use
 *   SHOP_FIBER=0          its offers are bought on L1 only (otherwise over Fiber too)
 *   SHOP_FIBER_ON_NODE=0  it is paid on L1 with claim cells (otherwise over the operator node's channel)
 *
 * Node keys, channels and LSP state live in FIBER_E2E_DIR (default /home/user/.fiber-e2e) and
 * are reused across runs.
 *
 * The game coin must be issued first (scripts/fiber/coin.mts): every node whitelists it, EMB
 * channels are opened operator → LSP → player node beside the CKB ones, and every bounty and
 * price is in EMB.
 */
const WORK_DIR = process.env.FIBER_E2E_DIR ?? "/home/user/.fiber-e2e";
const COIN_PATH = join(WORK_DIR, "embers-coin.json");
const EMB = 100_000_000n;

/** A node config template that also whitelists the coin (Fiber only routes whitelisted UDTs). */
function templateWithCoin(coin: Coin & { script: { codeHash: string; hashType: string; args: string } }) {
  const base = process.env.FNN_CONFIG_TEMPLATE ?? "";
  const dep = coin.cellDeps[0] as { outPoint: { txHash: string; index: number } };
  const entry = [
    `    - name: ${coin.name}`,
    `      script:`,
    `        code_hash: ${coin.script.codeHash}`,
    `        hash_type: ${coin.script.hashType}`,
    `        args: ${coin.script.args}`,
    `      cell_deps:`,
    `        - cell_dep:`,
    `            out_point:`,
    `              tx_hash: ${dep.outPoint.txHash}`,
    `              index: 0x${dep.outPoint.index.toString(16)}`,
    `            dep_type: code`,
    `      auto_accept_amount: 1`,
  ].join("\n");
  const text = readFileSync(base, "utf8").replace(/^(\s*udt_whitelist:\n)/m, `$1${entry}\n`);
  const out = join(WORK_DIR, "config-with-coin.yml");
  writeFileSync(out, text);
  return out;
}

const isReady = (c: { state: { state_name: string } }) => /READY/i.test(c.state.state_name);

/** Opens a channel funded in the coin from `from` to `to`, unless one is open already. */
async function ensureCoinChannel(from: FiberNode, to: FiberNode, coin: Coin, amount: bigint, waitFor: (what: string, probe: () => Promise<unknown>, ms: number, every?: number) => Promise<unknown>) {
  const script = ccc.Script.from(coin.script);
  const json = { code_hash: script.codeHash, hash_type: script.hashType, args: script.args };
  const mine = async () =>
    (await from.rpc.call<{ channels: { state: { state_name: string }; funding_udt_type_script?: { args: string } | null }[] }>("list_channels", { pubkey: to.pubkey })).channels.filter(
      (c) => c.funding_udt_type_script?.args === script.args,
    );
  if ((await mine()).some(isReady)) return log(`${coin.name} channel ${from.name} → ${to.name} already open`);
  if ((await mine()).length === 0) {
    await from.rpc.call("open_channel", { pubkey: to.pubkey, funding_amount: "0x" + amount.toString(16), public: true, funding_udt_type_script: json });
    log(`opening ${coin.name} channel ${from.name} → ${to.name} with ${amount / EMB} ${coin.name}`);
  }
  await waitFor(`${coin.name} channel ${from.name} → ${to.name}`, async () => (await mine()).some(isReady), 15 * 60_000, 5000);
  log(`${coin.name} channel ${from.name} → ${to.name} ready`);
}
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AsyncReceiveLsp, ccc, createLspServer } from "fiber-claim-cell";
import type { FiberNode } from "fiber-claim-cell/testnet-env";
import type { Coin } from "../../operator/bounty.js";
import { lspConfig } from "../../operator/lsp.js";
import { operatorDeps } from "../../operator/main.js";
import { createOperatorServer } from "../../operator/server.js";

export const LSP_PORT = 18300;
export const OPERATOR_PORT = 18400;
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

/** The shop's L1 wallet: a key of its own, given 3,000 CKB and 20,000 EMB from the funder on first use. */
async function shopSigner(client: ccc.Client, funder: ccc.Signer, coin: Coin) {
  const path = join(WORK_DIR, "shop.key");
  if (!existsSync(path)) writeFileSync(path, ccc.hexFrom(randomBytes(32)) + "\n", { mode: 0o600 });
  const shop = new ccc.SignerCkbPrivateKey(client, readFileSync(path, "utf8").trim());
  if ((await shop.getBalance()) > 0n) return shop;
  const to = (await shop.getRecommendedAddressObj()).script;
  const from = (await funder.getRecommendedAddressObj()).script;
  const want = 20_000n * EMB;
  const coins: ccc.Cell[] = [];
  let have = 0n;
  for await (const c of client.findCellsOnChain({ script: from, scriptType: "lock", scriptSearchMode: "exact", filter: { script: coin.script } }, "asc", 50)) {
    coins.push(c);
    have += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
    if (have >= want) break;
  }
  if (have < want) throw new Error("the funder holds too little EMB to stock the shop");
  const tx = ccc.Transaction.from({
    inputs: coins.map((c) => ({ previousOutput: c.outPoint })),
    outputs: [{ lock: to, capacity: 3_000n * 100_000_000n }, { lock: to, type: coin.script }, { lock: from, type: coin.script }],
    outputsData: ["0x", ccc.hexFrom(ccc.numLeToBytes(want, 16)), ccc.hexFrom(ccc.numLeToBytes(have - want, 16))],
    cellDeps: coin.cellDeps,
  });
  await tx.completeInputsByCapacity(funder);
  await tx.completeFeeBy(funder, 1000);
  const hash = await funder.sendTransaction(tx);
  log(`funding the shop's wallet with 3,000 CKB and 20,000 EMB: ${hash}`);
  await client.waitTransaction(hash, 0, 600_000, 3000);
  return shop;
}

export async function startFiberSide(opts: { claimExpirySeconds?: bigint; tWakeSeconds?: bigint; statePrefix?: string; shop?: boolean } = {}) {
  if (!existsSync(COIN_PATH)) throw new Error(`issue the game coin first (scripts/fiber/coin.mts writes ${COIN_PATH})`);
  const coin: Coin & { script: { codeHash: string; hashType: string; args: string } } = JSON.parse(readFileSync(COIN_PATH, "utf8"));
  // testnet-env reads the template path when it is loaded, so set it first.
  process.env.FNN_CONFIG_TEMPLATE = templateWithCoin(coin);
  const { connectPeers, startNode, startTestEnv, stopNode, waitFor } = await import("fiber-claim-cell/testnet-env");
  const env = await startTestEnv(log);
  const { client, funder, nodes } = env;
  // The player's node stands for a player who runs Fiber: the game page talks to its
  // RPC for path A, so that RPC must allow the page's origin (CORS). A real player
  // would list only the game's origin.
  const playerConfig = join(WORK_DIR, "receiver", "config.yml");
  const config = readFileSync(playerConfig, "utf8");
  if (!/cors_enabled/.test(config)) {
    writeFileSync(playerConfig, config.replace(/^rpc:\n/m, "rpc:\n  cors_enabled: true\n"));
    await stopNode("receiver");
    nodes.receiver = await startNode("receiver");
    await connectPeers(nodes.lsp, nodes.receiver);
    log("player node restarted with CORS on its RPC");
  }
  await ensureCoinChannel(nodes.payer, nodes.lsp, coin, 200_000n * EMB, waitFor);
  await ensureCoinChannel(nodes.lsp, nodes.receiver, coin, 100_000n * EMB, waitFor);
  // The operator's payer key at the LSP: its bounty invoices are not held to the anonymous cap.
  const payerKey = randomBytes(32).toString("hex");
  const lsp = new AsyncReceiveLsp(
    lspConfig({
      payerKeyHashes: ["0x" + createHash("sha256").update(payerKey).digest("hex")],
      fiber: nodes.lsp.rpc,
      client,
      signer: funder,
      statePath: join(WORK_DIR, `${opts.statePrefix ?? "embers"}-lsp-state.json`),
      tWakeSeconds: opts.tWakeSeconds,
      testClaimExpirySeconds: opts.claimExpirySeconds,
      coin,
      log: (m: string) => log(`lsp: ${m}`),
    }),
  );
  await lsp.init();
  const lspServer = createLspServer(lsp);
  await new Promise<void>((r) => lspServer.listen(LSP_PORT, "127.0.0.1", r));
  const ticker = setInterval(() => void lsp.tick().catch((e) => log(`lsp tick: ${(e as Error).message}`)), 3000);

  const lspUrl = `http://127.0.0.1:${LSP_PORT}`;
  const deps = operatorDeps({
    fiber: nodes.payer.rpc,
    lspUrl,
    lspPayerKey: payerKey,
    client,
    statePath: join(WORK_DIR, `${opts.statePrefix ?? "embers"}-operator-state.json`),
    coin,
    shopSigner: opts.shop ? await shopSigner(client, funder, coin) : undefined,
    shopMaxOfferCapacity: process.env.SHOP_MAX_OFFER_CKB ? BigInt(process.env.SHOP_MAX_OFFER_CKB) * 100_000_000n : undefined,
    shopFiber: { enabled: process.env.SHOP_FIBER !== "0", onNode: process.env.SHOP_FIBER_ON_NODE !== "0" },
    cosmetics: existsSync(join(WORK_DIR, "embers-cosmetics.json")) ? JSON.parse(readFileSync(join(WORK_DIR, "embers-cosmetics.json"), "utf8")) : undefined,
    log: (m) => log(`operator: ${m}`),
  });
  await deps.shop?.lockScript();
  const operator = createOperatorServer(deps);
  await new Promise<void>((r) => operator.listen(OPERATOR_PORT, "127.0.0.1", r));
  log(`LSP API ${lspUrl}; operator API http://127.0.0.1:${OPERATOR_PORT}; CKB RPC relay http://127.0.0.1:18114/`);
  return {
    env,
    lsp,
    nodes,
    client: client as ccc.Client,
    urls: { lsp: lspUrl, operator: `http://127.0.0.1:${OPERATOR_PORT}`, rpc: "http://127.0.0.1:18114/", playerNode: "http://127.0.0.1:18247" },
    stop: () => {
      clearInterval(ticker);
      lspServer.close();
      operator.close();
      env.stop();
    },
  };
}

if (process.argv[1]?.endsWith("env.mts")) {
  const side = await startFiberSide({
    claimExpirySeconds: process.env.CLAIM_EXPIRY_SECONDS ? BigInt(process.env.CLAIM_EXPIRY_SECONDS) : undefined,
    tWakeSeconds: process.env.TWAKE_SECONDS ? BigInt(process.env.TWAKE_SECONDS) : undefined,
    shop: process.env.SHOP === "1",
  });
  writeFileSync(join(WORK_DIR, "embers-env.json"), JSON.stringify({ ...side.urls, operatorNode: side.nodes.payer.pubkey, lspNode: side.nodes.lsp.pubkey, playerNode: side.nodes.receiver.pubkey }, null, 2));
  log("ready; Ctrl-C to stop");
  process.on("SIGINT", () => { side.stop(); process.exit(0); });
  process.on("SIGTERM", () => { side.stop(); process.exit(0); });
}
