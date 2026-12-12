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
 *   SECOND_PLAYER=1       also run a second player node (RPC :18257) with an EMB channel, for duels
 *
 * Node keys, channels and LSP state live in FIBER_E2E_DIR (default /home/user/.fiber-e2e) and
 * are reused across runs.
 *
 * The game coin must be issued first (scripts/fiber/coin.mts): every node whitelists it, EMB
 * channels are opened operator → LSP → player node beside the CKB ones, and every bounty,
 * price and stake is in EMB.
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
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/**
 * A second player's node, for duels: a fresh key of its own in FIBER_E2E_DIR/player2, the
 * first player's config on the spare ports, an EMB channel from the LSP, and some EMB paid
 * to it over Fiber so that it can stake.
 */
async function startSecondPlayer(env: { client: ccc.Client; funder: ccc.Signer; nodes: Record<string, FiberNode> }, coin: Coin, waitFor: Parameters<typeof ensureCoinChannel>[4]) {
  const { connectPeers, startNode } = await import("fiber-claim-cell/testnet-env");
  const dir = join(WORK_DIR, "player2");
  if (!existsSync(join(dir, "config.yml"))) {
    mkdirSync(join(dir, "ckb"), { recursive: true });
    const key = ccc.hexFrom(randomBytes(32));
    // fnn encrypts this file in place on first start.
    writeFileSync(join(dir, "ckb", "key"), key.slice(2) + "\n", { mode: 0o600 });
    const lock = (await new ccc.SignerCkbPrivateKey(env.client, key).getRecommendedAddressObj()).script;
    const tx = ccc.Transaction.from({ outputs: [{ lock, capacity: 300n * 100_000_000n }] });
    await tx.completeInputsByCapacity(env.funder);
    await tx.completeFeeBy(env.funder, 1000n);
    const hash = await env.funder.sendTransaction(tx);
    log(`funding the second player's node wallet: ${hash}`);
    await env.client.waitTransaction(hash, 1, 600_000, 3000);
    const config = readFileSync(join(WORK_DIR, "receiver", "config.yml"), "utf8").replace("/tcp/18248", "/tcp/18258").replace("127.0.0.1:18247", "127.0.0.1:18257");
    writeFileSync(join(dir, "config.yml"), config);
  }
  // testnet-env knows four node names; the watchtower's ports are free in this setup.
  const node = await startNode("watchtower", dir);
  await connectPeers(env.nodes.lsp, node);
  await ensureCoinChannel(env.nodes.lsp, node, coin, 20_000n * EMB, waitFor);
  await topUpCoin(env.nodes.lsp, node, coin, waitFor);
  return node;
}

/**
 * Makes sure a player's node can stake: at least 2,000 EMB on its side of its EMB channel,
 * paid by the LSP over that channel itself (one hop, so no wait for the graph).
 */
async function topUpCoin(lsp: FiberNode, node: FiberNode, coin: Coin, waitFor: Parameters<typeof ensureCoinChannel>[4]) {
  const script = ccc.Script.from(coin.script);
  const local = async () =>
    (await node.rpc.call<{ channels: { local_balance: string; funding_udt_type_script?: { args: string } | null }[] }>("list_channels", {})).channels
      .filter((c) => c.funding_udt_type_script?.args === script.args)
      .reduce((n, c) => n + BigInt(c.local_balance), 0n);
  if ((await local()) >= 2_000n * EMB) return;
  const { invoice_address } = await node.rpc.call<{ invoice_address: string }>("new_invoice", {
    amount: "0x" + (5_000n * EMB).toString(16),
    currency: "Fibt",
    payment_preimage: ccc.hexFrom(randomBytes(32)),
    hash_algorithm: "ckb_hash",
    udt_type_script: { code_hash: script.codeHash, hash_type: script.hashType, args: script.args },
  });
  await waitFor(`a route to ${node.name}`, () => lsp.rpc.sendPayment({ invoice: invoice_address }).catch(() => undefined), 180_000, 5000);
  await waitFor(`${node.name}'s EMB`, async () => (await local()) >= 2_000n * EMB, 120_000, 2000);
  log(`${node.name} node holds ${(await local()) / EMB} EMB in its channel`);
}

export async function startFiberSide(opts: { claimExpirySeconds?: bigint; tWakeSeconds?: bigint; statePrefix?: string; secondPlayer?: boolean } = {}) {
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
  const player2 = opts.secondPlayer ? await startSecondPlayer({ client, funder, nodes }, coin, waitFor) : undefined;
  // For duels both players stake from their own node.
  if (player2) await topUpCoin(nodes.lsp, nodes.receiver, coin, waitFor);
  const lsp = new AsyncReceiveLsp(
    lspConfig({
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
    client,
    statePath: join(WORK_DIR, `${opts.statePrefix ?? "embers"}-operator-state.json`),
    coin,
    log: (m) => log(`operator: ${m}`),
  });
  const operator = createOperatorServer(deps);
  await new Promise<void>((r) => operator.listen(OPERATOR_PORT, "127.0.0.1", r));
  log(`LSP API ${lspUrl}; operator API http://127.0.0.1:${OPERATOR_PORT}; CKB RPC relay http://127.0.0.1:18114/`);
  return {
    env,
    lsp,
    nodes,
    client: client as ccc.Client,
    player2,
    urls: { lsp: lspUrl, operator: `http://127.0.0.1:${OPERATOR_PORT}`, rpc: "http://127.0.0.1:18114/", playerNode: "http://127.0.0.1:18247", ...(player2 ? { player2Node: "http://127.0.0.1:18257" } : {}) },
    stop: () => {
      player2?.process?.kill("SIGTERM");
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
    secondPlayer: process.env.SECOND_PLAYER === "1",
  });
  writeFileSync(join(WORK_DIR, "embers-env.json"), JSON.stringify({ ...side.urls, operatorNode: side.nodes.payer.pubkey, lspNode: side.nodes.lsp.pubkey, playerNode: side.nodes.receiver.pubkey, ...(side.player2 ? { player2Pubkey: side.player2.pubkey } : {}) }, null, 2));
  log("ready; Ctrl-C to stop");
  process.on("SIGINT", () => { side.stop(); process.exit(0); });
  process.on("SIGTERM", () => { side.stop(); process.exit(0); });
}
