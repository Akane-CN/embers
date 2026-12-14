// The game's own font (public/fonts/embers-pixel, built by scripts/subset-font.py) must draw every character the
// source can show: a text added without rebuilding the font would fall back to fetching Fusion Pixel's block
// subsets (more downloads) or to another font on the canvas.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const GAME = join(__dirname, "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

describe("the game's font", () => {
  it("draws every character in game/src (or Fusion Pixel has no glyph for it)", () => {
    const drawn = new Set(readFileSync(join(GAME, "public/fonts/embers-pixel/chars.txt"), "utf8"));
    const none = new Set(readFileSync(join(GAME, "public/fonts/embers-pixel/no-glyph.txt"), "utf8"));
    const used = new Set<string>();
    for (const f of files(join(GAME, "src"))) if (/\.(ts|tsx|json|css)$/.test(f)) for (const ch of readFileSync(f, "utf8")) if (ch.codePointAt(0)! >= 0x20) used.add(ch);
    const missing = [...used].filter((ch) => !drawn.has(ch) && !none.has(ch));
    expect(missing, `run: python3 game/scripts/subset-font.py (missing: ${missing.join("")})`).toEqual([]);
  });

  it("stays small", () => {
    expect(statSync(join(GAME, "public/fonts/embers-pixel/embers-pixel.woff2")).size).toBeLessThan(64 * 1024);
  });
});
