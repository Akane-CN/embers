English | [中文](README.zh-CN.md)

# Art: pixel art as code

Every sprite is drawn by code, locked to the 12-colour palette of the *Cinder Ledger* GDD ([palette.json](palette.json)): pixel-exact primitives with no anti-aliasing, 4×4 Bayer dithering for gradients, 1-pixel outlines and a hand-authored 5×7 font. Sprites can be regenerated, reviewed in git and changed one line at a time.

## Commands

```bash
npx tsx art/tools/build-assets.ts   # every asset as a 1x PNG under out/assets/<group>/
npx tsx art/tools/pack.ts           # out/atlas.png + out/atlas.json (PixiJS spritesheet), backgrounds excluded
npx tsx art/tools/contact-sheet.ts  # out/contact-sheet@2x.png, every group with labels, for review
npx tsx art/tools/style-sample.ts   # the approved style sample (out/scene-mock@3x.png, out/asset-sheet@2x.png)
npx tsx art/tools/reindex.ts        # rewrite out/atlas.png and the backgrounds as indexed-colour PNGs (files written before)
```

Run `build-assets.ts` before `pack.ts` and `contact-sheet.ts`; both read the PNGs back and fail on any colour outside the palette.

Every PNG is written as an indexed-colour PNG (`savePng`, through `indexedPng` in `tools/raster.ts`). The art has 13 colours, the 12 of the palette and transparent, so a pixel takes 4 bits instead of 32: the same image in a fraction of the bytes (the atlas went from about 1 MB to about 55 KB). `reindex.ts` converts PNGs written before that, and checks each one pixel for pixel.

## Source files

| File | What |
| --- | --- |
| `tools/raster.ts` | Indexed-colour canvas, primitives, `glow`, `spriteMap`, 5×7 font, PNG export (indexed colour: `indexedPng`, `reindexPng`) and import |
| `tools/assets.ts` | Suits, playing cards, card back, Ledger card frame and L1 art, the Lighthouse Deacon, the City of Soot, panel, button, slot |
| `tools/courts.ts` | Page, Bishop and King portraits (drawn once, coloured per suit) |
| `tools/ledger-art.ts` | 64×64 art for L2–L6, Mirror and Nameless covenant marks |
| `tools/icons.ts` | HUD icons, seals, Borrowed page and Arcana icons |
| `tools/figures.ts` | Minor and Major Collector, the Brass Councillor, the Midnight Inspector |
| `tools/scenes.ts` | Night 1–3, Midnight Auction and title backgrounds |
| `tools/ui.ts`, `tools/fx.ts`, `tools/logo.ts` | UI pieces, effect frames, logo |
| `tools/build-assets.ts`, `tools/pack.ts`, `tools/contact-sheet.ts` | Export, atlas, review sheet |
| `tools/reindex.ts` | Rewrites `out/atlas.png` and the backgrounds as indexed-colour PNGs, checked pixel for pixel; only needed for files written before `savePng` wrote indexed PNGs |

## Assets (`out/assets/`, 162 PNGs at 1x)

| Group | Count | Contents |
| --- | --- | --- |
| `cards/` | 57 | 52 faces 96×144 named `<suit>-<rank>` (suits `star cog candle stone`, ranks `2`–`10`, `page bishop king origin`); `back`; `seal-ember/copper/glass/wax`: transparent 96×144 overlays to draw on top of a face |
| `ledger/` | 12 | `l1`–`l6`: 64×64 art (`-art`) and the full 96×144 Ledger card |
| `pages/` | 8 | 32×32 icons `b1`–`b8` |
| `arcana/` | 6 | 32×32 icons `a1`–`a6` on a round medallion |
| `collectors/` | 2 | `minor-collector`, `major-collector`, 96×96 |
| `wardens/` | 3 | `lighthouse-deacon`, `brass-councillor`, `midnight-inspector`, 128×128 |
| `backgrounds/` | 5 | 640×360: `night-1` (dusk), `night-2` (rain), `night-3` (midnight), `auction`, `title` (left of the sky kept empty for the logo) |
| `ui/` | 23 | `panel-9slice` (24×24, 8px corners), panel examples, `button-<stoke/play/discard/blank>-<normal/pressed/disabled>` (84×20), `slot-empty`/`slot-filled` (70×70, art at 3,3), `box-chips`/`box-mult` (58×26), `tooltip-9slice` (16×16, 5px corners), `tooltip-pointer`, `tooltip-example` |
| `icons/` | 26 | `embers debt hands discards due settlement seal-*` at `-16` and `-13`; `suit-*-13`; `covenant-mirror-13`, `covenant-nameless-13` |
| `fx/` | 16 | `ember-0..3` (8×8), `smoke-0..3` (32×32), `glow-orange/gold-32/64`, `flame-0..3` (16×24) |
| `logo/` | 4 | `embers` (14px letters), `yu` 余, `jin` 烬 (24×24 glyphs, 28×28 with shadow), `yujin` |

The atlas keys are `<group>/<file>.png`; `atlas.json` also lists the animations `ember`, `smoke` and `flame`.

Not drawn here: running Chinese text, which will use an OFL-licensed pixel font in the game, and motion (glow, smoke, CRT, screen shake), which comes from PixiJS shaders and particles using the frames above.
