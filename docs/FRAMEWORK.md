English | [中文](FRAMEWORK.zh-CN.md)

# Making a game with the Embers framework

Embers is built so that another game of the same kind (poker hands against rising targets, a resource that is both
life and money, pages bought at an auction, nights ending in a Warden) can be made by writing **data**: numbers,
mechanics in a small vocabulary, texts in three languages, pictures and music. That data is a **game pack**, a
folder under `packs/`. The engine, the page, the bots and the tools read the pack; the code stays as it is.

The repository holds two packs: [`packs/embers`](../packs/embers), the game itself, and
[`packs/lantern`](../packs/lantern), *Lantern Fair*, a small example that extends it (section 8).

## 1. Quick start

```bash
cp -r packs/lantern packs/mygame          # start from the example, then edit pack.json ("name", "page")
```

```bash
node packs/build.mjs mygame --sim 200     # rules → engine, the bots at every Rate, then the page
```

The page is `packs/mygame/dist/output/<file>.html`, one file that plays offline. `--web` builds the hosted site
instead (`packs/mygame/dist/web/`). The build needs Rust with the `wasm32-unknown-unknown` target (only for a pack with
rules of its own) and Bun.

## 2. What a pack holds

| File | What it is |
| --- | --- |
| `pack.json` | `name`; `extends`: the pack it builds on (optional); `page`: the page's `title`, `short` name, `boot` line and output `file` |
| `rules/numbers.json` | The numbers every ruleset shares, the Seals and the Wardens (section 3.1) |
| `rules/v3.json` | The ruleset the chain checks (for Embers, rules v0.3, docs/RULES.md) |
| `rules/v4.json` | The ruleset of the Long Night and practice modes |
| `client/content.json` | What the cards and the run say (section 4.1) |
| `client/strings.json` | Interface texts by language: the Japanese, overrides, terms (section 4.2) |
| `client/cards.json` | The 52 playing cards: art file, Chinese and Japanese titles |
| `client/assets/` | Pictures (`.webp`) and sound effects (`.wav`) that replace files of the same name in `client/assets/` |
| `client/audio/` | Music that replaces `client/audio/` (`chapel`, `crown`, `vigil`, `march`, `pursuit`, `oath` `.mp3`) |

**Extending.** A pack with `"extends": "embers"` takes everything from Embers and gives only what differs: an object is
merged key by key; an object over a list (`{"7": …}`) replaces or merges those entries; `rules/numbers.json` is merged
key by key; in `v3.json` and `v4.json` every key replaces Embers', except `"pages"`, which may be an object of patches
by page key (`{"B1": {"price": 4}}`; a page's `clauses` list is replaced whole) and `"numbers"`, merged. Any file it
does not have is Embers'.

## 3. Rules: numbers and mechanics

`engine/crates/embers-pack` checks the rules (an unknown key, a misspelt name or an out-of-range number is an error
naming the file, the page and the field) and turns them into the engine's tables (Rust). Embers' tables are committed
as `engine/crates/embers-core/src/generated.rs` and CI checks they are what `packs/embers/rules` gives; another pack's
go to `packs/<name>/build/`, and `packs/build.mjs` builds its engine against them (the `EMBERS_RULES` variable).

### 3.1 Numbers (`numbers.json`, or `"numbers"` in a ruleset)

| Key | Embers | Meaning |
| --- | --- | --- |
| `start_embers` | 20 | The resource at the start of a run |
| `debt_limit` | 15 | The most debt (Cinder Marks) a payment may leave |
| `hands`, `discards` | 4, 3 | Per fight |
| `shortfall_steps` | 30 | A fight ended short costs ⌈short × this ÷ Due⌉ |
| `hand_table` | … | By hand type: base Chips, base Mult, Chips per level, Mult per level |
| `dues` | 300 … 8000 | The nine fights' Dues |
| `endless_growth` | [17, 10] | After the ninth: each Due is the last × 17 ÷ 10 |
| `clear_reward` | 3, 3, 5 | For clearing a Minor, Major, Warden fight |
| `afterglow` | 1 | For each hand left |
| `interest` | per 10, cap 3 | After a clear |
| `stoke` | cost 2, mult 3, per_play 3 | Stoke: first cost (+1 each further one), the Mult it adds, how many a play |
| `rake` | cost 3, per_fight 2 | Extra discard |
| `extra_hand` | cost 5 | Extra hand (one a fight) |
| `reroll` | cost 2 | The first reroll of an auction (+1 each further one) |
| `debt_dues` | [[5, 110], [10, 125]] | From this debt, every Due at this percentage |
| `pollute_debt` | 10 | From this debt, one opening card loses its base value |
| `auction` | common 70, soul 3 | Chance (%) a page is drawn from the commons; of a Soul Fragment |
| `arcana_prices`, `soul_price`, `pack_price` | … | Prices |
| `editions` | … | Gilt Chips, Holographic Mult, Illuminated ×, their prices and odds per thousand |
| `seals`, `wardens` | 5, 3 | What each Seal and each Warden does |

### 3.2 A ruleset (`v3.json`, `v4.json`)

`version` (3 or 4: the slot), `features` (`editions`, `packs`, `soul`, `last_stand`, `rival`, `endless`), `rates`
(difficulty levels: `due_percent`, `discards`, `interest_div`, `stoke_surcharge`), `decks` (starting ledgers: `suits`,
`min_rank`, `copies`, `sealed`, `due_percent`, `start_debt`, `start_embers`, `debt_limit`, `levels`, `fixed_levels`),
`ledger_due_percent`, and `pages`.

### 3.3 A page

```json
{
  "key": "B7", "name": "Firecracker String", "price": 8, "auction": "common",
  "clauses": [{"when": "Play", "if": {"CardsPlayed": 5}, "then": [{"Times": 150}]}]
}
```

Each **clause** says *when* it acts, *whether* (`if`, default `Always`), *what* (`then`, and `else` when the condition
fails), at most `limit` times a play.

| | Words |
| --- | --- |
| `when` | `ScoringCard` (each scoring card), `Play` (once a play), `Discard` (each discarded card), `FightCleared`, `FightStart`, `Held` (each card left in hand), `Reroll` |
| `if` | `Always`, `{"Suit": "Star"}`, `{"SuitIn": ["Star","Candle"]}`, `{"RankIn": ["Bishop","King", 7]}`, `Sealed`, `Unsealed`, `{"SuitSealed": s}`, `{"SuitUnsealed": s}`, `{"HandIn": ["TwoPair","FullHouse"]}`, `{"CardsPlayed": 5}`, `InDebt`, `FirstHand`, `LastHand`, `WardenFight` |
| `then` | `{"Chips": a}`, `{"Mult": a}`, `{"Times": 130}` (×1.3), `{"TimesAmount": a}`, `{"GainEmbers": a}`, `{"BankMult": a}` (next play), `{"SealCard": "Brass"}`, `LevelPlayedHand`, `GainDiscard`, `{"Grow": 1}` (the page's counter) |
| amount `a` | a number, or `{"base": 1, "per": "StokesTotal", "num": 1, "den": 3}`: base + per × num ÷ den. `per`: `StokesTotal`, `DiscardedThisFight`, `DiscardsLeft`, `EmbersHeld`, `Debt`, `SealedInDeck`, `PlayedHandLevel`, `DistinctCovenants`, `OtherCovenantPages`, `Counter`, `DiscardedThisRun` |

A page may also have: `retrigger` (`cards`, `times`), `upkeep`, `stoke_bonus`, `mods` (`rake_cost`, `rake_limit`,
`debt_limit`, `stoke_cost`, `page_slots`, `hand_levels`, `hands`), `covenant` and `resonance`, `special`
(`CopyRight`, `OverkillEmbers`, `Fragile`, `Savings`, `Sacrifice`, `RetriggerFirstHand`), `hand_rules` (`FourCards`,
`SuitPairs`, `AllScore`, `Gaps`), `counter_start` and `burns_out`; and for the auction `price`, `auction`
(`common`/`rare`), `legendary`, `curse` (what the rival's taking it does: `{"Mute": cond}`, `{"Halve": cond}`,
`{"DueUp": 10}`, `{"StokeTax": 1}`, `{"RakeTax": 2}`, `FewerHands`, `FewerDiscards`, `{"Drain": 3}`, `Echo`). The
words are those of `engine/crates/embers-core/src/defs.rs`, where each is explained.

## 4. What the page says and shows

### 4.1 `content.json`

`catalog`: one row per id, `[name zh, name en, text zh, text en]`: 0–40 the Long Night's pages (by their index in
`v4.json`), 41–47 the Arcana, 48–52 the starting ledgers, 53–55 the packs, 56 on the collectors, the rival, the
auction and the endless nights. `deployed`: `[text zh, text en]` of the pages under `v3.json`. `curses`: `[zh, en]` of
each Borrowed page's curse. A text's numbers must be its rule's: `cd client && PACK=../packs/x node qa/pack-check.mjs`
lists every number a text states that its page's rule does not have.

### 4.2 `strings.json`

- `ja`: the Japanese of every text, keyed by its English (`"English@Chinese"` for one place of its own).
- `zh`, `en`: your own Chinese or English for any text in the code, keyed the same way.
- `terms`: words replaced in every text the page shows, per language, in order:
  `{"zh": [["余火", "灯油"]], "en": [["fire", "oil"]]}`. The quickest way to rename a resource or a place.

Embers' every text, with ids, is in [docs/copy/embers-copy.txt](copy/embers-copy.txt); `qa/copy-export.mjs` and
`qa/copy-import.mjs` (with `PACK=`) export a pack's texts for a writer and bring them back.

### 4.3 Art and music

Drop files into `client/assets/` and `client/audio/` under the names they replace (`logo.webp`, `keeper.webp` the boot
picture, `hall.webp`, `deck0`–`deck51.webp` the card faces, …: see `client/assets/`). Card titles are in `cards.json`.

## 5. Tuning

```bash
node packs/build.mjs mygame --rules --sim 400      # clear rates of the builder bot at each Rate, under your rules
```

The engine's own tools take any pack's rules: build them with `node packs/build.mjs mygame --rules`, then
`EMBERS_RULES=$PWD/../packs/mygame/build/generated.rs` before `cargo run -p embers-sim`, `embers-audit` (every set of
pages, docs/design/v4-tuning.md) or `embers-fingerprint` (a hash of seeded runs under every setup: unchanged if and
only if no rule changed).

## 6. Publishing

`node packs/build.mjs mygame --web` gives a static site (`packs/mygame/dist/web/`) to host anywhere. The CKBFS
publisher (docs/CKBFS.md) is written for Embers' site: it reads `client/web` (`SITE_DIR` points it elsewhere) and
records what it published in `game/public/ckbfs/mirror.json`, Embers' record. Putting a pack's site on chain means
giving it a record of its own (a copy of the publisher and loader with their paths changed).

**On chain.** The `v4` slot plays in the browser and needs nothing on chain. The `v3` slot is what the deployed
scripts replay: a pack that changes it needs its own scripts, built against its rules
(`EMBERS_RULES=… cargo build` in `contracts/embers-run`) and deployed (DEPLOY.md, contracts/README.md), and its
rules version should be told apart from Embers'.

## 7. What needs code

The pack changes what the game's parts are and do, not how many there are or how they are laid out:

- **Fixed counts:** `v3` has 14 pages and `v4` 41 (6 Ledger cards, 30 Borrowed pages, 5 legendary), 6 Arcana, 5
  starting ledgers at most, 5 Seals, 3 Wardens; an 8-card hand, 5 Page slots, 9 fights of 3 a night, a 52-card deck of
  four suits. Redefine every page freely; adding pages needs the page's layout changed.
- **New words:** a condition, effect or timing the vocabulary lacks is a word in `defs.rs` and the place in `run.rs`
  that reads it, then in `embers-pack`. Arcana are code.
- **New screens** and the page's layout and effects are code (`client/src`).

## 8. The example: Lantern Fair

[`packs/lantern`](../packs/lantern) extends Embers with about 100 lines of JSON and three pictures:

| File | Change |
| --- | --- |
| `pack.json` | Title *LANTERN FAIR · 灯市夜话*, boot line 点亮灯笼 |
| `rules/v4.json` | The Long Night starts with 24 (not 20), each Stoke adds 4 Mult (not 3), interest up to 4; Star Lantern (L1) +4 Mult on straights and flushes; Lantern Oil (B1) a flat +4 Mult; Firecracker String (B7) ×1.5 for five cards, price 8 |
| `client/content.json` | Those three pages' names and texts |
| `client/strings.json` | Terms: 余火 → 灯油, fire → oil, 灰烬圣堂 → 灯市; the new texts' Japanese |
| `client/cards.json` | Three card titles |
| `client/assets/` | A new logo; the keeper and the hall at lantern hours |

Its rules make the Long Night easier, as the bots show (`--sim 200`, builder bot, no Ledger cards): Rate 2 clears 74.0%
(Embers 61.5%), Rate 3 57.5% (Embers 45.0%).
