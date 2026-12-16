// Packs the built game page (client/web, from `bun build.mjs --web`) into one gzip archive for CKBFS.
// Usage: npx tsx pack.mts [distDir] [out.bin]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const dist = process.argv[2] ?? join(here, "../../client/web");
const out = process.argv[3] ?? join(here, "site.bin");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
  ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8",
};

function walk(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// The loader itself is not part of the archive it loads.
const paths = walk(dist).map((p) => relative(dist, p).split("\\").join("/")).filter((p) => !p.startsWith("ckbfs/"));
const files: { path: string; type: string; offset: number; size: number }[] = [];
const blobs: Buffer[] = [];
let offset = 0;
for (const path of paths) {
  const bytes = readFileSync(join(dist, path));
  const type = TYPES[extname(path).toLowerCase()];
  if (!type) throw new Error(`no content type for ${path}`);
  files.push({ path, type, offset, size: bytes.length });
  blobs.push(bytes);
  offset += bytes.length;
}
let commit = "";
try { commit = execSync("git rev-parse HEAD", { cwd: here }).toString().trim(); } catch {}
const manifest = Buffer.from(JSON.stringify({ built: new Date().toISOString(), commit, files }));
const head = Buffer.alloc(12);
head.write("EMBSITE1", 0, "ascii");
head.writeUInt32LE(manifest.length, 8);
const raw = Buffer.concat([head, manifest, ...blobs]);
const gz = gzipSync(raw, { level: 9 });
writeFileSync(out, gz);
console.log(JSON.stringify({ files: files.length, raw: raw.length, gzip: gz.length, sha256: "0x" + createHash("sha256").update(gz).digest("hex"), commit, out }));
