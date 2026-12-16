// Reads the published site (site format 2) back from CKB with the loader's own reader
// (game/public/ckbfs/core.js): the index the mirror pins, then every file, each checked against
// its sha256. Compares each with the local build (client/web) and times the reads.
// Usage: npx tsx verify-site.mts            (VERIFY_ONLY=critical,hall to read some groups)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../../game/public/ckbfs/core.js";

const { Site, readIndex } = (globalThis as any).EmbersCKBFS;
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const web = join(root, "client/web");
const mirror = JSON.parse(readFileSync(join(root, "game/public/ckbfs/mirror.json"), "utf8"));
const t0 = Date.now();
const { index, sha256, block } = await readIndex(mirror.rpc, mirror.index);
const tIndex = Date.now() - t0;
const only = process.env.VERIFY_ONLY?.split(",");
const site = new Site({ rpc: mirror.rpc, index });
const groups: Record<string, { files: number; bytes: number; ms: number }> = {};
let same = 0, differ: string[] = [], missingLocally = 0;
for (const g of ["critical", "hall", "table", "rest"]) {
  if (only && !only.includes(g)) continue;
  const paths: string[] = site.group(g);
  const g0 = Date.now();
  const got = await Promise.all(paths.map(async (p) => ({ p, ...(await site.file(p)) })));
  groups[g] = { files: paths.length, bytes: got.reduce((n, f) => n + f.bytes.length, 0), ms: Date.now() - g0 };
  for (const f of got) {
    const local = join(web, f.p);
    if (!existsSync(local)) { missingLocally++; continue; }
    if (Buffer.compare(Buffer.from(f.bytes), readFileSync(local)) === 0) same++;
    else differ.push(f.p);
  }
}
const result = {
  checkedAt: new Date().toISOString(), index: mirror.index.tx, indexSha256: sha256, indexBlock: block, indexMs: tIndex,
  files: Object.keys(index.files).length, transactionsRead: site.read.txs, bytesRead: site.read.bytes, groups,
  sameAsLocalBuild: same, differFromLocalBuild: differ, notInLocalBuild: missingLocally,
};
console.log(JSON.stringify(result, null, 2));
const report = join(root, "reports/ckbfs-site.json");
if (existsSync(report) && !only) writeFileSync(report, JSON.stringify({ ...JSON.parse(readFileSync(report, "utf8")), verified: result }, null, 2) + "\n");
