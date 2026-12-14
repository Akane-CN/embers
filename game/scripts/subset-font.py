#!/usr/bin/env python3
"""Builds the game's own font: Fusion Pixel 12px cut down to the characters the game can show.

The page used to load Fusion Pixel's per-block subsets for every character in its texts: 25 files, about 560 KB.
This keeps one file with just those glyphs (family "Embers Pixel"), and the full block subsets stay behind it in the
CSS for anything else (an address, a server message): the browser fetches a block only if a character needs it.

Characters: every character in game/src (the UI strings, the codex, content names, error texts) plus printable
ASCII. Run after changing any text, and commit the outputs (game/tests/font.test.ts fails while a character the
source uses is missing from the font):

    pip install fonttools brotli
    python3 game/scripts/subset-font.py

Outputs public/fonts/embers-pixel/embers-pixel.woff2, embers-pixel.css (with its unicode-range), chars.txt (what it draws) and no-glyph.txt (characters the
source uses that Fusion Pixel has no glyph for; the fallback font draws them). Fusion Pixel is under
the SIL Open Font License 1.1 (public/fonts/fusion-pixel-12/OFL.txt), which allows subsetting; the subset is
renamed and carries the same license.
"""
import glob
import os
import sys

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
SRC = os.path.join(GAME, "src")
FUSION = os.path.join(GAME, "public/fonts/fusion-pixel-12")
OUT = os.path.join(GAME, "public/fonts/embers-pixel")
FAMILY = "Embers Pixel"


def wanted_chars() -> str:
    chars = {chr(c) for c in range(0x20, 0x7F)}
    for path in glob.glob(os.path.join(SRC, "**/*"), recursive=True):
        if os.path.splitext(path)[1] in (".ts", ".tsx", ".json", ".css"):
            with open(path, encoding="utf-8") as f:
                chars.update(ch for ch in f.read() if ord(ch) >= 0x20)
    return "".join(sorted(chars))


def ranges(points: list) -> str:
    """unicode-range for the code points: the browser then knows, before fetching anything, which characters this
    face draws, and never reaches for a fallback face for them."""
    out, start, prev = [], None, None
    for c in points + [None]:
        if start is not None and (c is None or c != prev + 1):
            out.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
            start = None
        if c is not None and start is None:
            start = c
        prev = c
    return ", ".join(out)


def write_css(points: list) -> None:
    css = f"""/* The game's own cut of Fusion Pixel 12px (scripts/subset-font.py; generated, do not edit): only the
   characters the game shows, in one small file. Any other character falls back to the full Fusion Pixel block
   subsets, which a browser fetches only for a character this face does not list. */
@font-face {{
  font-family: "{FAMILY}";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(embers-pixel.woff2) format("woff2");
  unicode-range: {ranges(points)};
}}
"""
    with open(os.path.join(OUT, "embers-pixel.css"), "w", encoding="utf-8") as f:
        f.write(css)


def main() -> int:
    chars = wanted_chars()
    codepoints = {ord(c) for c in chars}
    pieces = []
    covered = set()
    for path in sorted(glob.glob(os.path.join(FUSION, "*.woff2"))):
        font = TTFont(path)
        have = set(font.getBestCmap()) & codepoints
        if not have:
            continue
        opts = subset.Options()
        opts.flavor = None
        opts.layout_features = ["*"]
        opts.name_IDs = ["*"]
        opts.notdef_outline = True
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=have)
        sub.subset(font)
        tmp = os.path.join(OUT, f".piece-{len(pieces)}.ttf")
        os.makedirs(OUT, exist_ok=True)
        font.flavor = None
        font.save(tmp)
        pieces.append(tmp)
        covered |= have
    merged = Merger().merge(pieces)
    for p in pieces:
        os.remove(p)
    # Its own name, so it is never mistaken for the full font.
    for rec in merged["name"].names:
        if rec.nameID in (1, 16):
            rec.string = FAMILY
        elif rec.nameID in (4,):
            rec.string = f"{FAMILY} Regular"
        elif rec.nameID == 6:
            rec.string = "EmbersPixel-Regular"
    merged.flavor = "woff2"
    out = os.path.join(OUT, "embers-pixel.woff2")
    merged.save(out)
    present = "".join(sorted(chr(c) for c in covered))
    with open(os.path.join(OUT, "chars.txt"), "w", encoding="utf-8") as f:
        f.write(present)
    write_css(sorted(covered))
    missing = sorted(codepoints - covered)
    with open(os.path.join(OUT, "no-glyph.txt"), "w", encoding="utf-8") as f:
        f.write("".join(chr(c) for c in missing))
    print(f"{len(covered)} characters from {len(pieces)} block subsets → {out} ({os.path.getsize(out)} bytes)")
    if missing:
        # Code characters Fusion Pixel does not draw (rare symbols in comments): the fallback font draws them.
        print(f"{len(missing)} characters Fusion Pixel has no glyph for: {''.join(chr(c) for c in missing[:40])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
