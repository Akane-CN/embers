// Pixel art as code: an indexed-colour canvas locked to the GDD palette, with
// pixel-exact primitives (no anti-aliasing), Bayer dithering, outlines and a
// hand-authored 5x7 font. Every sprite is reproducible from source.
import { readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const paletteJson = JSON.parse(readFileSync(join(HERE, "../palette.json"), "utf8")) as Record<string, { hex: string }>;

export type C = "k" | "g" | "w" | "p" | "r" | "t" | "b" | "v" | "m" | "o" | "s" | "h";
const KEYS = Object.keys(paletteJson).filter((k) => !k.startsWith("_")) as C[];
const RGB: Record<string, [number, number, number]> = {};
for (const k of KEYS) {
  const hex = paletteJson[k].hex.slice(1);
  RGB[k] = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export class Img {
  readonly px: (C | null)[];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Array(w * h).fill(null);
  }

  get(x: number, y: number): C | null {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.px[y * this.w + x];
  }

  set(x: number, y: number, c: C | null) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px[y * this.w + x] = c;
  }

  rect(x: number, y: number, w: number, h: number, c: C) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }

  frame(x: number, y: number, w: number, h: number, c: C) {
    for (let i = 0; i < w; i++) {
      this.set(x + i, y, c);
      this.set(x + i, y + h - 1, c);
    }
    for (let j = 0; j < h; j++) {
      this.set(x, y + j, c);
      this.set(x + w - 1, y + j, c);
    }
  }

  /** Ordered dither of c1 over c0: level 0..16 is the share of c1. */
  dither(x: number, y: number, w: number, h: number, c0: C | null, c1: C, level: number, mask?: (x: number, y: number) => boolean) {
    x = Math.round(x);
    y = Math.round(y);
    w = Math.ceil(w);
    h = Math.ceil(h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const X = x + i;
        const Y = y + j;
        if (mask && !mask(X, Y)) continue;
        const use1 = BAYER4[((Y % 4) + 4) % 4][((X % 4) + 4) % 4] < level;
        if (use1) this.set(X, Y, c1);
        else if (c0) this.set(X, Y, c0);
      }
  }

  line(x0: number, y0: number, x1: number, y1: number, c: C) {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, c: C) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
  }

  ring(cx: number, cy: number, r0: number, r1: number, c: C, from = 0, to = Math.PI * 2) {
    for (let y = Math.floor(cy - r1); y <= Math.ceil(cy + r1); y++)
      for (let x = Math.floor(cx - r1); x <= Math.ceil(cx + r1); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const d = Math.hypot(dx, dy);
        let a = Math.atan2(dy, dx);
        if (a < 0) a += Math.PI * 2;
        if (d >= r0 && d <= r1 && a >= from && a <= to) this.set(x, y, c);
      }
  }

  /** Even-odd polygon fill, sampled at pixel centres. */
  poly(points: [number, number][], c: C) {
    const ys = points.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      const yc = y + 0.5;
      const xs: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        if ((y0 <= yc && y1 > yc) || (y1 <= yc && y0 > yc)) xs.push(x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) this.set(x, y, c);
    }
  }

  /** Adds a 1px outline of colour c around every opaque pixel. */
  outline(c: C, diagonal = false) {
    const copy = [...this.px];
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= this.w || y >= this.h ? null : copy[y * this.w + x]);
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (at(x, y)) continue;
        const n = [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)];
        if (diagonal) n.push(at(x - 1, y - 1), at(x + 1, y - 1), at(x - 1, y + 1), at(x + 1, y + 1));
        if (n.some(Boolean)) this.set(x, y, c);
      }
  }

  /** Replaces colours: map from old to new. */
  recolor(map: Partial<Record<C, C>>) {
    for (let i = 0; i < this.px.length; i++) {
      const c = this.px[i];
      if (c && map[c]) this.px[i] = map[c]!;
    }
  }

  blit(src: Img, x: number, y: number, opts: { flip180?: boolean; scale?: number } = {}) {
    const s = opts.scale ?? 1;
    for (let j = 0; j < src.h; j++)
      for (let i = 0; i < src.w; i++) {
        const c = opts.flip180 ? src.get(src.w - 1 - i, src.h - 1 - j) : src.get(i, j);
        if (!c) continue;
        for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) this.set(x + i * s + a, y + j * s + b, c);
      }
  }

  clone(): Img {
    const n = new Img(this.w, this.h);
    for (let i = 0; i < this.px.length; i++) n.px[i] = this.px[i];
    return n;
  }

  /** Writes the image as an indexed-colour PNG (see indexedPng): pixel for pixel what an RGBA PNG would show. */
  savePng(path: string, scale = 1) {
    const w = this.w * scale;
    const h = this.h * scale;
    const index = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = this.get(Math.floor(x / scale), Math.floor(y / scale));
        index[y * w + x] = c ? KEYS.indexOf(c) + 1 : 0;
      }
    writeFileSync(path, indexedPng(w, h, index, [[0, 0, 0, 0], ...KEYS.map((k) => [...RGB[k], 255] as [number, number, number, number])]));
  }
}

/** Builds an image from rows of palette letters; "." is transparent. */
export function sprite(rows: string[]): Img {
  const img = new Img(Math.max(...rows.map((r) => r.length)), rows.length);
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch !== "." && img.set(x, y, ch as C)));
  return img;
}

/**
 * Like sprite(), but each character is looked up in a map first, so one grid
 * can be drawn in several colourways (e.g. "A" for a suit accent). Characters
 * missing from the map are used as palette letters; "." is transparent.
 */
export function spriteMap(rows: string[], map: Record<string, C | null>): Img {
  const img = new Img(Math.max(...rows.map((r) => r.length)), rows.length);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      const c = ch in map ? map[ch] : (ch as C);
      if (c) img.set(x, y, c);
    }),
  );
  return img;
}

/** Dithered radial glow: rings from outer (sparse) to inner (dense). */
export function glow(img: Img, cx: number, cy: number, radius: number, colors: C[], steps = 4, base = 3) {
  for (let k = 0; k < steps; k++) {
    const rad = radius * (1 - k / steps);
    const c = colors[Math.min(colors.length - 1, Math.floor((k * colors.length) / steps))];
    const level = Math.min(16, base + Math.round((k * (16 - base)) / steps));
    img.dither(Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(rad * 2) + 1, Math.ceil(rad * 2) + 1, null, c, level, (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < rad);
  }
}

/** Every palette letter used by an image (for palette checks). */
export function colorsUsed(img: Img): Set<C> {
  const s = new Set<C>();
  for (const c of img.px) if (c) s.add(c);
  return s;
}

/** Loads a PNG written by savePng back into an indexed image (exact palette match required). */
export function loadPng(path: string): Img {
  const png = PNG.sync.read(readFileSync(path));
  const img = new Img(png.width, png.height);
  const lookup = new Map<string, C>();
  for (const k of KEYS) lookup.set(RGB[k].join(","), k);
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const o = (y * png.width + x) * 4;
      if (png.data[o + 3] === 0) continue;
      const key = `${png.data[o]},${png.data[o + 1]},${png.data[o + 2]}`;
      const c = lookup.get(key);
      if (!c) throw new Error(`${path}: off-palette colour ${key} at ${x},${y}`);
      img.set(x, y, c);
    }
  return img;
}

// 5x7 font, hand-authored. "#" is ink.
const FONT: Record<string, string[]> = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  J: ["..###", "...#.", "...#.", "...#.", "#..#.", "#..#.", ".##.."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  "×": [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  ":": [".....", "..#..", "..#..", ".....", "..#..", "..#..", "....."],
  "·": [".....", ".....", ".....", "..#..", ".....", ".....", "....."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", "..##.", "..##."],
  ",": [".....", ".....", ".....", ".....", "..##.", "...#.", "..#.."],
  "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  "%": ["##...", "##..#", "...#.", "..#..", ".#...", "#..##", "...##"],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
  "<": ["....#", "...#.", "..#..", ".#...", "..#..", "...#.", "....#"],
  ">": ["#....", ".#...", "..#..", "...#.", "..#..", ".#...", "#...."],
  "#": [".#.#.", ".#.#.", "#####", ".#.#.", "#####", ".#.#.", ".#.#."],
  "*": [".....", "#.#.#", ".###.", "#####", ".###.", "#.#.#", "....."],
  "&": [".##..", "#..#.", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
};

export function textWidth(s: string, scale = 1) {
  return s.length * 6 * scale - scale;
}

export function text(img: Img, s: string, x: number, y: number, c: C, scale = 1, shadow?: C) {
  [...s].forEach((ch, k) => {
    const g = FONT[ch] ?? FONT[" "];
    g.forEach((row, j) =>
      [...row].forEach((v, i) => {
        if (v !== "#") return;
        for (let b = 0; b < scale; b++)
          for (let a = 0; a < scale; a++) {
            const X = x + (k * 6 + i) * scale + a;
            const Y = y + j * scale + b;
            if (shadow) img.set(X + scale, Y + scale, shadow);
            img.set(X, Y, c);
          }
      }),
    );
  });
}

/**
 * An indexed-colour PNG (colour type 3) at the smallest bit depth that holds the palette: index 0..n-1 per pixel,
 * the palette's alpha in tRNS. The art has 13 colours (12 and transparent), so 4 bits a pixel instead of 32: the
 * same image, a fraction of the bytes for the page to download.
 */
export function indexedPng(w: number, h: number, index: Uint8Array, palette: [number, number, number, number][]): Buffer {
  if (palette.length > 256) throw new Error("an indexed PNG holds at most 256 colours");
  const depth = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : palette.length <= 16 ? 4 : 8;
  const perByte = 8 / depth;
  const stride = Math.ceil(w / perByte);
  const raw = Buffer.alloc((stride + 1) * h); // filter type 0 (none) on each row: best for packed low-depth pixels
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = index[y * w + x];
      if (v >= palette.length) throw new Error(`pixel ${x},${y}: index ${v} outside the palette`);
      raw[y * (stride + 1) + 1 + Math.floor(x / perByte)] |= v << (8 - depth * (1 + (x % perByte)));
    }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = depth;
  ihdr[9] = 3; // indexed colour
  const plte = Buffer.from(palette.flatMap(([r, g, b]) => [r, g, b]));
  // tRNS lists alpha only up to the last entry that is not opaque.
  let last = palette.length - 1;
  while (last >= 0 && palette[last][3] === 255) last--;
  const trns = Buffer.from(palette.slice(0, last + 1).map((c) => c[3]));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    ...(trns.length ? [chunk("tRNS", trns)] : []),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Rewrites a PNG as an indexed-colour PNG with exactly its colours, and checks it decodes to the same RGBA, pixel
 * for pixel. Returns the sizes before and after; leaves a file with more than 256 colours as it is.
 */
export function reindexPng(path: string): { before: number; after: number } {
  const bytes = readFileSync(path);
  const png = PNG.sync.read(bytes);
  const colours = new Map<number, number>();
  const palette: [number, number, number, number][] = [];
  const index = new Uint8Array(png.width * png.height);
  for (let i = 0; i < index.length; i++) {
    const o = i * 4;
    // Fully transparent pixels are one colour whatever their RGB.
    const rgba = png.data[o + 3] === 0 ? [0, 0, 0, 0] : [png.data[o], png.data[o + 1], png.data[o + 2], png.data[o + 3]];
    const key = ((rgba[0] << 24) | (rgba[1] << 16) | (rgba[2] << 8) | rgba[3]) >>> 0;
    let k = colours.get(key);
    if (k === undefined) {
      if (palette.length === 256) return { before: bytes.length, after: bytes.length };
      k = palette.length;
      colours.set(key, k);
      palette.push(rgba as [number, number, number, number]);
    }
    index[i] = k;
  }
  // Transparent first, so tRNS stays one byte long.
  const order = palette.map((_, i) => i).sort((a, b) => palette[a][3] - palette[b][3]);
  const remap = new Uint8Array(palette.length);
  order.forEach((old, i) => (remap[old] = i));
  const out = indexedPng(png.width, png.height, index.map((v) => remap[v]), order.map((i) => palette[i]));
  const back = PNG.sync.read(out);
  for (let i = 0; i < index.length; i++) {
    const o = i * 4;
    const same = png.data[o + 3] === 0 ? back.data[o + 3] === 0 : png.data.subarray(o, o + 4).equals(back.data.subarray(o, o + 4));
    if (!same) throw new Error(`${path}: the indexed PNG differs at pixel ${i % png.width},${Math.floor(i / png.width)}`);
  }
  if (out.length < bytes.length) writeFileSync(path, out);
  return { before: bytes.length, after: Math.min(out.length, bytes.length) };
}
