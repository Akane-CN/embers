// Rewrites every PNG the game loads (art/out/atlas.png and the backgrounds) as an indexed-colour PNG with exactly
// its colours, checked pixel for pixel. Run after the art is built; `pack.ts` and the scenes already write indexed
// PNGs, so this only matters for files written before that.
//   npx tsx art/tools/reindex.ts
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reindexPng } from "./raster.ts";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../out");
const files = [join(OUT, "atlas.png"), ...readdirSync(join(OUT, "assets/backgrounds")).filter((f) => f.endsWith(".png")).map((f) => join(OUT, "assets/backgrounds", f))];
let before = 0;
let after = 0;
for (const f of files) {
  const r = reindexPng(f);
  before += r.before;
  after += r.after;
  console.log(`${f.slice(OUT.length + 1)}: ${r.before} → ${r.after} bytes`);
}
console.log(`total ${before} → ${after} bytes`);
