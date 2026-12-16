/**
 * One container of the Embers operator stack: a Fiber node and the process that drives it.
 *
 *   tsx deploy/run.mts operator   operator node + operator API (operator/main.ts), port 18400
 *   tsx deploy/run.mts lsp        LSP node + LSP module (operator/lsp.ts), port 18300
 *
 * The node's RPC stays on 127.0.0.1 inside the container (fnn refuses any other address
 * without RPC auth), so each node shares a container with its only client. If either
 * process stops, the other is stopped too and the container exits; Docker restarts it.
 *
 * Paths inside the container (see deploy/compose.yml):
 *   /data          this role's directory: node/ (fnn), its keys, state/
 *   /shared        embers-coin.json, embers-cosmetics.json, lsp-payer.key; and run/, where
 *                  the LSP container writes its node's peer id for the operator node
 *
 * Environment: FIBER_SECRET_KEY_PASSWORD (required), FIBER_ANNOUNCED_ADDR (lsp: its public
 * P2P address, e.g. /ip4/203.0.113.7/tcp/8228), LSP_PUBLIC_URL (operator), CKB_RPC_URL, and
 * every optional variable of operator/main.ts and operator/lsp.ts, passed through.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Role = "operator" | "lsp";
const role = process.argv[2] as Role;
if (role !== "operator" && role !== "lsp") throw new Error("usage: run.mts operator|lsp");

const DATA = process.env.EMBERS_DATA_DIR ?? "/data";
const SHARED = process.env.EMBERS_SHARED_DIR ?? "/shared";
const NODE_DIR = join(DATA, "node");
const TEMPLATE = process.env.FNN_CONFIG_TEMPLATE ?? "/opt/fiber/config/testnet/config.yml";
const RPC = "http://127.0.0.1:8227";
const log = (m: string) => console.log(`[${new Date().toISOString()}] ${role}: ${m}`);

function fail(message: string): never {
  log(`cannot start: ${message}`);
  process.exit(2);
}

function need(path: string, what: string) {
  if (!existsSync(path)) fail(`${path} is missing (${what}). See deploy/README.md.`);
  return path;
}

const coinPath = need(join(SHARED, "embers-coin.json"), "the game coin, from the operator bundle");
const coin = JSON.parse(readFileSync(coinPath, "utf8"));
need(join(NODE_DIR, "ckb", "key"), "the node's L1 key: restore the operator bundle (deploy/restore.sh)");
if (!process.env.FIBER_SECRET_KEY_PASSWORD) fail("set FIBER_SECRET_KEY_PASSWORD (the password the node's keys are encrypted with)");
need(join(SHARED, "lsp-payer.key"), "the operator's payer key at the LSP");
if (role === "operator") need(join(SHARED, "embers-cosmetics.json"), "the cosmetics catalog");
if (role === "lsp") need(join(DATA, "lsp.key"), "the LSP module's L1 key");

/** The node's config: Fiber's testnet config with EMB whitelisted, the RPC on localhost and the store synced. */
function writeConfig() {
  const dep = coin.cellDeps[0];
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
    `              index: 0x${Number(dep.outPoint.index).toString(16)}`,
    `            dep_type: code`,
    `      auto_accept_amount: 1`,
  ].join("\n");
  let text = readFileSync(TEMPLATE, "utf8");
  const edit = (from: RegExp, to: string) => {
    if (!from.test(text)) fail(`the Fiber config template changed: ${from} not found`);
    text = text.replace(from, to);
  };
  edit(/^(\s*udt_whitelist:\n)/m, `$1${entry}\n`);
  edit(/^(\s*)# store_sync_writes: false/m, "$1store_sync_writes: true");
  edit(/^(\s*)# announced_node_name: .*$/m, `$1announced_node_name: "embers-${role}"`);
  if (role === "lsp" && process.env.FIBER_ANNOUNCED_ADDR) {
    edit(/^(\s*announced_addrs:\n)/m, `$1    - "${process.env.FIBER_ANNOUNCED_ADDR}"\n`);
  }
  if (process.env.FNN_CKB_RPC_URL) edit(/^(\s*rpc_url: )"[^"]*"/m, `$1"${process.env.FNN_CKB_RPC_URL}"`);
  if (!/^\s*listening_addr: "127\.0\.0\.1:8227"/m.test(text)) fail("the template's RPC does not listen on 127.0.0.1:8227");
  writeFileSync(join(NODE_DIR, "config.yml"), text);
}

async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

const children: ChildProcess[] = [];
let stopping = false;

function start(name: string, cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(cmd, args, { env, stdio: "inherit" });
  children.push(child);
  child.on("exit", (code, signal) => {
    if (stopping) return;
    log(`${name} exited (${signal ?? code}); stopping the container`);
    void stop(1);
  });
  return child;
}

async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  log("stopping");
  // The service first, then the node, which closes its store cleanly on SIGTERM.
  for (const child of [...children].reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill("SIGTERM");
    await new Promise<void>((done) => {
      const timer = setTimeout(() => (child.kill("SIGKILL"), done()), 25_000);
      child.on("exit", () => (clearTimeout(timer), done()));
    });
  }
  log("stopped");
  process.exit(code);
}
process.on("SIGTERM", () => void stop(0));
process.on("SIGINT", () => void stop(0));

mkdirSync(join(DATA, "state"), { recursive: true });
writeConfig();
start("fnn", "fnn", ["-c", join(NODE_DIR, "config.yml"), "-d", NODE_DIR], { ...process.env, RUST_LOG: process.env.RUST_LOG ?? "info" });

/** A Fiber node's peer id: base58 of the sha256 multihash of its compressed public key. */
function peerIdOf(pubkey: string) {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = Buffer.concat([Buffer.from([0x12, 0x20]), createHash("sha256").update(Buffer.from(pubkey.replace(/^0x/, ""), "hex")).digest()]);
  let n = BigInt("0x" + bytes.toString("hex"));
  let out = "";
  while (n > 0n) (out = digits[Number(n % 58n)] + out), (n /= 58n);
  return out;
}

type NodeInfo = { pubkey: string };
let info: NodeInfo | undefined;
for (let i = 0; i < 180 && !info; i++) {
  info = await rpc<NodeInfo>("node_info").catch(() => undefined);
  if (!info) await new Promise((r) => setTimeout(r, 1000));
}
if (!info) {
  log("the node's RPC did not answer within 3 minutes");
  await stop(1);
}
log(`node ${info!.pubkey} is up`);

const peerFile = join(SHARED, "run", "lsp-node.json");
if (role === "lsp") {
  // The operator node dials this node by the container's address and its peer id.
  const peerId = peerIdOf(info!.pubkey);
  mkdirSync(join(SHARED, "run"), { recursive: true });
  writeFileSync(peerFile, JSON.stringify({ pubkey: info!.pubkey, peerId }) + "\n");
} else {
  // Keep the operator node connected to the LSP node: its channels run there.
  const host = process.env.LSP_NODE_HOST ?? "lsp";
  const keepConnected = async () => {
    if (!existsSync(peerFile)) return log(`waiting for ${peerFile} (the LSP container writes it)`);
    const lsp = JSON.parse(readFileSync(peerFile, "utf8")) as { pubkey: string; peerId: string };
    const peers = await rpc<{ peers: { pubkey: string }[] }>("list_peers");
    if (peers.peers.some((p) => p.pubkey === lsp.pubkey)) return;
    const { address } = await lookup(host, { family: 4 });
    const multiaddr = `/ip4/${address}/tcp/8228/p2p/${lsp.peerId}`;
    await rpc("connect_peer", [{ address: multiaddr, save: true }]);
    log(`connecting to the LSP node at ${multiaddr}`);
  };
  const tick = () => keepConnected().catch((e) => log(`LSP peer: ${(e as Error).message}`));
  await tick();
  setInterval(tick, 30_000);
}

const env: NodeJS.ProcessEnv = { ...process.env, EMBERS_COIN: coinPath };
if (role === "operator") {
  Object.assign(env, {
    OPERATOR_FIBER_RPC: RPC,
    LSP_URL: process.env.LSP_URL ?? "http://lsp:18300",
    OPERATOR_STATE: join(DATA, "state", "operator-state.json"),
    EMBERS_COSMETICS: join(SHARED, "embers-cosmetics.json"),
    EMBERS_LSP_PAYER_KEY_FILE: join(SHARED, "lsp-payer.key"),
    OPERATOR_PORT: "18400",
  });
  if (existsSync(join(DATA, "shop.key"))) env.SHOP_KEY_FILE = join(DATA, "shop.key");
  else log("no shop.key: running without the shop");
  start("operator API", "node", ["--import", "tsx", "operator/main.ts"], env);
} else {
  Object.assign(env, {
    LSP_FIBER_RPC: RPC,
    LSP_KEY_FILE: join(DATA, "lsp.key"),
    LSP_STATE: join(DATA, "state", "lsp-state.json"),
    LSP_PAYER_KEY_FILE: join(SHARED, "lsp-payer.key"),
    LSP_PORT: "18300",
  });
  start("LSP module", "node", ["--import", "tsx", "operator/lsp.ts"], env);
}
