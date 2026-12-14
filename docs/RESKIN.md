English | [中文](RESKIN.zh-CN.md)

# Reskinning Embers

Embers keeps **what things are called and how they look** apart from **what they do**. A writer can rename every card, add flavour text and swap the art and sounds without touching a rule; a designer can change a rule without rewriting a line of rule text. This page is for both.

## What a skin is

A skin is one JSON file in [`game/src/skin/`](../game/src/skin/). It holds everything a reskin changes and nothing a rules change changes:

- the names of pages (Ledger cards and Borrowed pages), seals, arcana, collectors and wardens, in English and Chinese, and optional flavour text for pages;
- the labels of rarities, suits, face ranks (Page, Bishop, King, Origin) and hand types; the suits' colours;
- the words the rule text uses: Chips, Mult, Ember/Embers, Stoke/Stokes, fight;
- the nights' names;
- arcana texts (arcana are actions written in code, not data, so their text is still written by hand);
- the atlas key of every sprite (cards, card faces, seals, collectors) and the sound file for every sound event.

It holds no numbers of the rules: no Chips, Mult, price, rarity or condition. Those come from the engine.

## Where to change what

| To change | Edit |
| --- | --- |
| A card's, seal's, collector's, warden's or arcana's name; flavour text | the skin: `pages`, `seals`, `collectors`, `arcana` |
| Suit names and colours, rank labels, hand-type names, rarity labels, night names | the skin: `suits`, `ranks`, `hands`, `rarities`, `nights` |
| The words in the rule text (Chips, Mult, Embers…) | the skin: `terms` |
| Which sprite a card uses | the skin: `sprite` / `art` (atlas keys), `cardArt` (the card-face pattern) |
| The art itself | `art/` (drawn from code), then `cd game && npm run sync` ([art/README](../art/README.md)) |
| Which sound plays | the skin: `sounds` (files under `game/public/`) |
| Buttons, the HUD, menus, error messages | `game/src/i18n.ts` (the interface, not the skin) |
| Cosmetic names | `game/src/cosmetics.ts` (shared with the operator's shop) |
| A rule, a number, a price, a rarity, a new card | not the skin: see [What needs a rules change](#what-needs-a-rules-change) |

`game/src/content.ts` combines the skin with the generated rule text and keeps the names the rest of the interface reads (`PAGES`, `SEALS`, `SUIT_NAMES`, `HAND_TYPES`, `COLLECTORS`, …). There is nothing to edit in it.

## How rule text is generated

The engine describes every page, seal and warden as data in a small vocabulary ([`defs.rs`](../engine/crates/embers-core/src/defs.rs)): *when* it acts (each scoring card, or once per play), *whether* (a suit, a rank, a hand type, the number of cards played), and *what* it does (+Chips, +Mult, ×Mult), with amounts that may grow with the run (per Stoke, per card discarded, per discard left, per Ember held). `npm run sync` writes it as JSON to `game/src/generated/defs.json`, with the native tool `embers-defs` (`cargo run -p embers-wasm --bin embers-defs`; the shape is documented above `defs_json` in [`embers-wasm/src/lib.rs`](../engine/crates/embers-wasm/src/lib.rs)). The page's own WebAssembly does not carry it, so the engine players download stays small; `cargo test -p embers-wasm` fails while the file is out of date. Without a Rust toolchain, the committed file is used.

[`game/src/ruletext.ts`](../game/src/ruletext.ts) has one English and one Chinese template for each word of the vocabulary, and builds every rule from them with the skin's names:

| Def | English | Chinese |
| --- | --- | --- |
| each scoring card, suit Cog, +16 Chips | Each scoring Cog card: +16 Chips | 每张计分的「齿」牌：+16 筹码 |
| per play, +2 Chips per card discarded this fight | +2 Chips per card discarded this fight | 本场每弃 1 张牌 +2 筹码 |
| hand is a Straight, Flush or Straight flush: +12 Mult, otherwise +1 Mult | Straight, Flush or Straight flush: +12 Mult; any other hand: +1 Mult | 顺子、同印或同印顺：+12 倍率；其他牌型：+1 倍率 |
| ×2 Mult, upkeep 2 | ×2 Mult; pay 2 Embers at the start of every fight | ×2 倍率；每场讨债开始时支付 2 余烬 |
| Glass Seal: ×1.5 Mult, shatters 1 in 4 | Glass Seal: ×1.5 Mult when scored; 1 in 4 chance to shatter after the play | 玻璃印：计分时 ×1.5 倍率；出牌后有 1/4 概率碎裂 |
| warden: Stone scores no chips | Stone cards score 0 Chips of their own | 「碑」牌本身的筹码记为 0 |

**Why generated and not written by hand:** hand-written rule text drifts. When a designer changes Brass Gear from +16 to +18 Chips, every hand-written copy of "+16" (two languages, plus every skin) has to be found and fixed, and a missed one tells players a wrong rule. Generated text changes with the rule, in every language and every skin, the moment the engine is rebuilt. The game shows the same numbers the chain verifies.

**When the generated wording is not good enough** for one card, a skin may word that card itself with `rules`:

```json
"L5": { "name": { "en": "Echo Relay", "zh": "回声中继" },
        "rules": { "en": "The first scoring card fires 1 extra time", "zh": "第一张计分牌额外启动 1 次" } }
```

The skin's check (`validateSkin`, run by `game/tests/skin.test.ts` on every skin) then requires that each language states every number of the card's def and no other number. If the rule later changes, the test fails until the wording is updated.

## Adding a skin

1. Create `game/src/skin/<name>.json`. Start it with `"extends": "default"` and give only what changes: objects are merged key by key, and anything else (a string, a list such as `nights`) replaces the value it overrides.
2. Run it: `cd game && VITE_SKIN=<name> npm run dev` (or `VITE_SKIN=<name> npm run build`). Without `VITE_SKIN` the game uses `default`.
3. Check it: `npx vitest run tests/skin.test.ts` validates every skin in the folder (names in both languages, colours, atlas keys that exist, sound files that exist, hand-worded rules that state the right numbers).
4. If it adds characters the game has not shown before (new Chinese names, say), rebuild the font and commit its outputs: `python3 scripts/subset-font.py` (`pip install fonttools brotli`); `tests/font.test.ts` fails until you do.

A skin never touches a tape: a run played under one skin verifies under any other, and on chain.

### Worked example

[`game/src/skin/example-renamed.json`](../game/src/skin/example-renamed.json) turns the setting into a derelict spaceship in a few lines:

```json
{
  "extends": "default",
  "name": { "en": "Embers: Derelict (example)", "zh": "余烬：废船（示例）" },
  "suits": {
    "cog": { "name": { "en": "Servo", "zh": "伺服" }, "color": "#8FA3B8" },
    "candle": { "name": { "en": "Plasma", "zh": "等离子" } }
  },
  "pages": {
    "L2": { "name": { "en": "Servo Coupling", "zh": "伺服联轴器" },
            "flavour": { "en": "It still turns, long after the ship stopped.", "zh": "飞船停转多年，它仍在转。" } }
  },
  "collectors": { "warden0": { "name": { "en": "The Beacon Mind", "zh": "灯塔主脑" } } }
}
```

With `VITE_SKIN=example-renamed`, Brass Gear is now Servo Coupling and its rule reads "Each scoring Servo card: +16 Chips" / "每张计分的「伺服」牌：+16 筹码", with no rule text written: the suit's new name went into the generated text. The Lighthouse Deacon's rule says "Alloy cards score 0 Chips of their own". Everything not listed (the other cards, the hands, the art, the sounds) comes from `default`.

## What needs a rules change

Anything that changes what happens in a run is a rules change, made in the engine, not in a skin: a number (Chips, Mult, a price, an upkeep), a condition, a card's rarity, a new card, seal or warden. Pages, seals and wardens are data in [`engine/crates/embers-core/src/defs.rs`](../engine/crates/embers-core/src/defs.rs); its header explains the vocabulary, and [engine/README](../engine/README.md) how to test and simulate the change. Then:

```bash
cd engine && cargo test --release -p embers-core
cargo build -p embers-wasm --release --target wasm32-unknown-unknown
cd ../game && npm run sync      # copies the engine, rewrites src/generated/defs.json
npx vitest run                  # the rule text follows; skins with their own wording are checked
```

Commit `public/embers.wasm` and `src/generated/defs.json` together. A new card needs a name and sprites in the default skin, and in any skin that does not extend it (the skin test lists what is missing). A new word in the vocabulary (a new condition, effect or growing amount) also needs a template in `ruletext.ts`; the skin test fails on a kind it does not know.

The same engine replays runs on chain, so a rules change is a new rules version: tapes recorded under the old rules no longer verify under the new ones, and the on-chain scripts that embed the engine must be rebuilt and redeployed ([contracts/README](../contracts/README.md), [DEPLOY.md](../DEPLOY.md)). A skin change needs none of this.
