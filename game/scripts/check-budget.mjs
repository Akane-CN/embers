// The first load's size budget, read from the build (dist/): what every visitor downloads before the title screen,
// gzip-compressed as a static host sends it. Fails (exit 1) when a part goes over its budget, so a change that
// brings back a heavy import or an unoptimized asset is caught before it ships. tests/e2e/perf.cjs measures the
// same in a real browser, with timings and the requests the page makes while idle.
//   npm run build && npm run budget
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "../dist");
const KB = 1024;
/** Budgets in KB (gzip for text, as stored for already-compressed files). */
const BUDGET = { js: 330, css: 32, font: 40, atlas: 96, background: 16, wasm: 64, total: 560 };

const html = readFileSync(join(DIST, "index.html"), "utf8");
const refs = [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((m) => m[1]);
const size = (rel) => {
  const data = readFileSync(join(DIST, rel));
  return /\.(png|woff2?|webp|jpe?g)$/.test(rel) ? data.length : gzipSync(data, { level: 9 }).length;
};
const parts = { js: 0, css: 0, font: 0 };
for (const r of refs) {
  if (r.endsWith(".js")) parts.js += size(r);
  else if (r.endsWith(".css")) parts.css += size(r);
  else if (r.endsWith(".woff2")) parts.font += size(r);
}
// Loaded at boot by the code: the atlas, the title background, the engine.
parts.atlas = statSync(join(DIST, "atlas.png")).size;
parts.background = statSync(join(DIST, "bg/title.png")).size;
parts.wasm = size("embers.wasm");
parts.total = Object.values(parts).reduce((a, b) => a + b, 0);

let over = 0;
for (const [k, v] of Object.entries(parts)) {
  const ok = v <= BUDGET[k] * KB;
  if (!ok) over++;
  console.log(`${ok ? "ok  " : "OVER"} ${k.padEnd(10)} ${(v / KB).toFixed(1).padStart(7)} KB  (budget ${BUDGET[k]} KB)`);
}
if (over) {
  console.error(`${over} part(s) over budget`);
  process.exit(1);
}
