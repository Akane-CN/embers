// Publishes the built game page (client/web) to CKB testnet as one CKBFS v3 file, site format 2
// (game/public/ckbfs/core.js reads it):
//
//   content = the site's files end to end, in the order players need them (order.json): the hall's
//             critical files, then the rest of the hall, then the table, then everything else.
//             Code and sound effects are stored gzipped; pictures and music as they are.
//   each publish appends only files whose bytes are not on chain yet, then one transaction that
//   holds only the new index (which transaction carries which bytes, every file's range and sha256).
//
// Usage: cd client && bun build.mjs --web && cd ../scripts/ckbfs && npm ci
//        TESTNET_KEY_FILE=… npx tsx publish-site.mts          (DRY=1 to plan without sending)
// Writes game/public/ckbfs/mirror.json (the loader pins the index through it) and reports/ckbfs-site.json.
import { CKBFSData, NetworkType, ProtocolVersion, createAppendV3Transaction, createPublishV3Transaction, getCKBFSScriptConfig } from "@ckbfs/api";
import { ccc } from "@ckb-ccc/core";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import "../../game/public/ckbfs/core.js";

const { readIndex, MAGIC } = (globalThis as any).EmbersCKBFS;
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const web = process.env.SITE_DIR ?? join(root, "client/web");
const MIRROR = join(root, "game/public/ckbfs/mirror.json");
const REPORT = join(root, "reports/ckbfs-site.json");
const STATE = join(here, ".site-state.json");
const SLICE = 200_000; // the CKBFS v3 type script refused 250 KB in one transaction on testnet
const CHUNK = 30 * 1024; // bigger witnesses fail the default lock
const FEE_RATE = 1200; // the SDK sizes the fee before the signature is in witness 0
const RPC = "https://testnet.ckb.dev/";
const FILENAME = "embers-site-v2";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8",
};
const sha = (b: Uint8Array) => "0x" + createHash("sha256").update(b).digest("hex");

// ---- the files, their groups and their order ----
function walk(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}
const paths = walk(web).map((p) => relative(web, p).split("\\").join("/")).filter((p) => !p.startsWith("ckbfs/"));
const pattern = (p: string) => p.replace(/\.[0-9a-f]{10}(\.\w+)$/, ".*$1");
const order: { path: string; stage: string }[] = JSON.parse(readFileSync(join(here, "order.json"), "utf8"));
const firstSfx = order.findIndex((o) => o.path.startsWith("sfx/"));
const groupOf = new Map<string, { g: string; rank: number }>();
order.forEach((o, rank) => {
  const g = o.stage === "table" ? "table" : rank < firstSfx && !o.path.startsWith("audio/") ? "critical" : "hall";
  groupOf.set(o.path, { g, rank });
});
const restRank = (p: string) => [/\.(html|js|wasm)$/, /^art\//, /^audio\//, /^sfx\//].findIndex((r) => r.test(p)) + 1;
const groups = ["critical", "hall", "table", "rest"];
type File = { path: string; t: string; g: string; stored: Buffer; e?: "gzip"; h: string; raw: number };
const files: File[] = paths.map((path) => {
  const t = TYPES[extname(path).toLowerCase()];
  if (!t) throw new Error(`no content type for ${path}`);
  const raw = readFileSync(join(web, path));
  const gz = /\.(html|js|css|json|wasm|wav|svg|txt)$/.test(path) ? gzipSync(raw, { level: 9 }) : null;
  const useGz = gz && gz.length < raw.length * 0.9;
  const stored = useGz ? gz : raw;
  const known = groupOf.get(pattern(path));
  return { path, t, g: known?.g ?? "rest", stored, ...(useGz ? { e: "gzip" as const } : {}), h: sha(stored), raw: raw.length, rank: known?.rank ?? 1e6 + restRank(path) * 1e4 } as File & { rank: number };
}).sort((a: any, b: any) => groups.indexOf(a.g) - groups.indexOf(b.g) || a.rank - b.rank || (a.path < b.path ? -1 : 1));

// ---- what is on chain already ----
type Tx = { h: string; w: number; s: number; n: number };
type Index = { v: 2; typeId: string; lanes?: string[]; length: number; txs: Tx[]; files: Record<string, { t: string; o: number; n: number; h: string; e?: string; g: string }> };
const mirror = existsSync(MIRROR) ? JSON.parse(readFileSync(MIRROR, "utf8")) : null;
let prev: Index | null = null;
if (mirror?.v === 2 && !process.env.FRESH) prev = (await readIndex(mirror.rpc, mirror.index)).index;
const onChain = new Map<string, { o: number; n: number }>();
for (const f of Object.values(prev?.files ?? {})) onChain.set(f.h, { o: f.o, n: f.n });

let length = prev?.length ?? 0;
const tail: Buffer[] = [];
const entries: Index["files"] = {};
let reused = 0;
for (const f of files) {
  let at = onChain.get(f.h);
  if (at) reused++;
  else {
    at = { o: length, n: f.stored.length };
    onChain.set(f.h, at);
    tail.push(f.stored);
    length += f.stored.length;
  }
  entries[f.path] = { t: f.t, o: at.o, n: at.n, h: f.h, ...(f.e ? { e: f.e } : {}), g: f.g };
}
const fresh = Buffer.concat(tail);
const slices: Buffer[] = [];
for (let i = 0; i < fresh.length; i += SLICE) slices.push(fresh.subarray(i, i + SLICE));
const sizeOf = (g: string) => files.filter((f) => f.g === g).reduce((n, f) => n + f.stored.length, 0);
console.log(`${files.length} files (${reused} already on chain), ${(fresh.length / 1e6).toFixed(2)} MB new in ${slices.length} transactions + 1 for the index`);
console.log(groups.map((g) => `${g} ${(sizeOf(g) / 1e6).toFixed(2)} MB`).join(", "));
if (process.env.DRY) process.exit(0);

// ---- sending ----
// One CKBFS cell takes one transaction at a time (each append spends the cell the last one made),
// and a transaction needs a couple of blocks to commit. So the content goes out over LANES
// CKBFS files at once; the index names each slice's transaction, whatever file it is in. All
// lanes sign with the same key; each holds the inputs it spends so that no two pick the same.
const LANES = Number(process.env.LANES ?? 8);
const keyFile = process.env.TESTNET_KEY_FILE;
if (!keyFile) throw new Error("set TESTNET_KEY_FILE to a file holding a testnet private key (0x…)");
const key = readFileSync(keyFile, "utf8").trim();
const client = new ccc.ClientPublicTestnet({ url: RPC });
const held = new Set<string>();
const point = (o: { txHash: string; index: number | bigint }) => `${o.txHash}:${Number(o.index)}`;
class LaneSigner extends ccc.SignerCkbPrivateKey {
  async *findCells(...args: Parameters<ccc.SignerCkbPrivateKey["findCells"]>) {
    for await (const c of super.findCells(...args)) if (!held.has(point(c.outPoint))) yield c;
  }
}
const signer = new LaneSigner(client, key);
const config = getCKBFSScriptConfig(NetworkType.Testnet, ProtocolVersion.V3);
const lock = (await signer.getRecommendedAddressObj()).script;

type Cell = { outPoint: { txHash: string; index: number }; data: any; type: ccc.Script; lock: ccc.Script; capacity: bigint };
type Lane = { typeId: string | null; cell: { txHash: string; index: number } | null };
type State = { plan: string; lanes: Lane[]; slices: Record<number, { h: string; w: number }>; fees: string };
const plan = sha(Buffer.concat([Buffer.from(prev ? JSON.stringify(prev.txs.at(-1)) : "fresh"), Buffer.from(sha(fresh))]));
let state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { plan, lanes: [], slices: {}, fees: "0" };
if ((state as any).txs) {
  // A single-lane run that stopped: its slices become lane 0's.
  const old = state as any;
  state = { plan: old.plan, lanes: [{ typeId: old.typeId, cell: null }], slices: Object.fromEntries(old.txs.map((t: Tx, k: number) => [k, { h: t.h, w: t.w }])), fees: old.fees };
}
if (state.plan !== plan) state = { plan, lanes: [], slices: {}, fees: "0" };
// Lanes of earlier publishes carry on.
for (const l of (prev as any)?.lanes ?? []) if (!state.lanes.some((x) => x.typeId === l)) state.lanes.push({ typeId: l, cell: null });
while (state.lanes.length < LANES) state.lanes.push({ typeId: null, cell: null });
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

async function committed(txHash: string) {
  for (let i = 0; i < 300; i++) {
    const got = await client.getTransaction(txHash);
    if (got?.status === "committed") return;
    if (got?.status === "rejected") throw new Error(`${txHash} rejected: ${got.reason ?? ""}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${txHash} not committed in 10 minutes`);
}
function cellIn(tx: ccc.Transaction, txHash: string): Cell & { w: number } {
  const i = tx.outputs.findIndex((o) => o.type?.codeHash === config.codeHash);
  if (i < 0) throw new Error(`no CKBFS cell in ${txHash}`);
  const data = CKBFSData.unpack(ccc.bytesFrom(tx.outputsData[i]), ProtocolVersion.V3);
  return { outPoint: { txHash, index: i }, data, type: tx.outputs[i].type!, lock: tx.outputs[i].lock, capacity: tx.outputs[i].capacity, w: data.index ?? 0 };
}
async function cellOf(txHash: string) {
  return cellIn((await client.getTransaction(txHash))!.transaction!, txHash);
}
/** A lane's live cell on chain; slices it carries that the state missed (a run stopped mid-send) are recorded. */
async function liveCell(lane: Lane): Promise<Cell> {
  const found = await client.findSingletonCellByType({ codeHash: config.codeHash, hashType: config.hashType, args: lane.typeId! } as ccc.ScriptLike, true);
  if (!found) throw new Error(`no live CKBFS cell for lane ${lane.typeId}`);
  const known = new Set(Object.values(state.slices).map((s) => s.h));
  let h = found.outPoint.txHash;
  while (!known.has(h)) {
    const got = (await client.getTransaction(h))!.transaction!;
    const c = cellIn(got, h);
    const { bytes, prevTx } = (globalThis as any).EmbersCKBFS.txContent(got.witnesses, c.w);
    const k = slices.findIndex((s) => s.equals(Buffer.from(bytes)));
    if (k < 0) break; // content from elsewhere (an earlier index): nothing to record
    state.slices[k] = { h, w: c.w };
    console.log(`recovered slice ${k + 1} in ${h}`);
    if (/^0x0+$/.test(prevTx)) break;
    h = prevTx;
  }
  save();
  return cellOf(found.outPoint.txHash);
}

const chunksOf = (content: Buffer) => {
  const out: Uint8Array[] = [];
  for (let i = 0; i < content.length; i += CHUNK) out.push(content.subarray(i, i + CHUNK));
  return out;
};
/** Sends one piece of content on a lane; returns its transaction and head witness. */
async function send(lane: Lane, content: Buffer): Promise<{ h: string; w: number }> {
  for (let attempt = 0; ; attempt++) {
    let tx: ccc.Transaction;
    try {
      if (!lane.typeId) {
        tx = (await createPublishV3Transaction(signer as any, { contentChunks: chunksOf(content), contentType: "application/octet-stream", filename: FILENAME, lock: lock as any, feeRate: FEE_RATE, network: NetworkType.Testnet, version: ProtocolVersion.V3 })) as any;
      } else {
        const cell = lane.cell ? await cellOf(lane.cell.txHash) : await liveCell(lane);
        // witnessStartIndex must be given: without it SDK 2.0.19 records index 0 while content starts at witness 1.
        tx = (await createAppendV3Transaction(signer as any, {
          ckbfsCell: cell, contentChunks: chunksOf(content), feeRate: FEE_RATE, network: NetworkType.Testnet, version: ProtocolVersion.V3,
          previousTxHash: cell.outPoint.txHash, previousWitnessIndex: cell.data.index, previousChecksum: cell.data.checksum, witnessStartIndex: 1,
        } as any)) as any;
      }
      const mine = tx.inputs.map((i) => point(i.previousOutput));
      mine.forEach((p) => held.add(p));
      try {
        const signed = await signer.signTransaction(tx);
        const h = await client.sendTransaction(signed);
        await committed(h);
        const c = cellIn(signed, h);
        if (!lane.typeId) lane.typeId = c.type.args;
        lane.cell = { txHash: h, index: c.outPoint.index };
        const fee = (await signed.getInputsCapacity(client)) - signed.getOutputsCapacity();
        state.fees = String(BigInt(state.fees) + fee);
        return { h, w: c.w };
      } finally {
        setTimeout(() => mine.forEach((p) => held.delete(p)), 30_000);
      }
    } catch (e) {
      if (attempt >= 5) throw e;
      console.log(`lane ${state.lanes.indexOf(lane)}: ${(e as Error).message.slice(0, 160)}; retrying`);
      lane.cell = null;
      await new Promise((r) => setTimeout(r, 6000 * (attempt + 1)));
    }
  }
}

const base = prev?.length ?? 0;
const todo = slices.map((_, k) => k).filter((k) => !state.slices[k]);
let done = slices.length - todo.length;
// Each lane pays its fees from a cell of its own: split one if the key holds too few.
{
  let free = 0;
  for await (const c of signer.findCells({ scriptLenRange: [0, 1], outputDataLenRange: [0, 1] }, false)) if (c.cellOutput.capacity >= 300n * 100_000_000n && ++free >= LANES + 2) break;
  if (free < LANES + 2) {
    const tx = ccc.Transaction.from({ outputs: Array.from({ length: LANES + 2 }, () => ({ lock, capacity: 500n * 100_000_000n })) });
    await tx.completeInputsByCapacity(signer);
    await tx.completeFeeBy(signer, 1000);
    const h = await signer.sendTransaction(tx);
    console.log(`split ${LANES + 2} fee cells of 500 CKB for the lanes (to the same key): ${h}`);
    await committed(h);
    await new Promise((r) => setTimeout(r, 8000));
  }
}
await Promise.all(state.lanes.slice(0, LANES).map(async (lane, li) => {
  await new Promise((r) => setTimeout(r, li * 1500));
  for (let k = todo.shift(); k !== undefined; k = todo.shift()) {
    state.slices[k] = await send(lane, slices[k]);
    save();
    console.log(`content ${++done}/${slices.length} lane ${li} ${state.slices[k].h}`);
  }
}));
const newTxs: Tx[] = slices.map((s, k) => ({ ...state.slices[k], s: base + k * SLICE, n: s.length }));

let commit = "";
try { commit = execSync("git rev-parse HEAD", { cwd: root }).toString().trim(); } catch {}
const lanes = state.lanes.map((l) => l.typeId).filter(Boolean) as string[];
const index: Index & Record<string, unknown> = {
  v: 2, site: "embers", entry: "index.html", built: new Date().toISOString(), commit,
  typeId: lanes[0], lanes, length, txs: [...(prev?.txs ?? []), ...newTxs], files: entries,
};
const body = Buffer.concat([Buffer.from(MAGIC, "latin1"), gzipSync(Buffer.from(JSON.stringify(index)), { level: 9 })]);
if (body.length > SLICE) throw new Error(`the index is ${body.length} bytes, more than one transaction holds`);
// The index goes on lane 0, alone in its transaction; nothing points into its bytes.
const it = await send(state.lanes[0], body);
const indexTx = { tx: it.h, witness: it.w, sha256: sha(body), size: body.length };

const next = {
  v: 2, network: "testnet", rpc: RPC, typeId: lanes[0], lanes,
  ckbfs: { codeHash: config.codeHash, hashType: config.hashType, depGroup: config.depTxHash },
  index: indexTx, files: files.length, bytes: length, commit, publishedAt: index.built,
};
writeFileSync(MIRROR, JSON.stringify(next, null, 2) + "\n");
const old = existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, "utf8")) : null;
const fees = ccc.fixedPointToString(BigInt(state.fees));
writeFileSync(REPORT, JSON.stringify({
  ...next, capacityPerLane: "193", groups: Object.fromEntries(groups.map((g) => [g, { files: files.filter((f) => f.g === g).length, bytes: sizeOf(g) }])),
  publishes: [...(old?.publishes ?? []), { at: index.built, commit, index: indexTx.tx, newBytes: fresh.length, transactions: slices.length + 1, reusedFiles: reused, feesCkb: fees }],
}, null, 2) + "\n");
state = { plan: "done", lanes: state.lanes, slices: {}, fees: "0" };
save();
console.log(JSON.stringify(next, null, 2));
process.exit(0);
