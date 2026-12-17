English | [中文](README.zh-CN.md)

# Embers rules engine

The rules of [docs/RULES.md](../docs/RULES.md) as a deterministic Rust library: `no_std` + `alloc`, integers only, no clock, no ambient randomness. The same tape gives the same result in the browser (WebAssembly), the simulator (native) and on chain (RISC-V in CKB-VM).

| Crate | What |
| --- | --- |
| `crates/embers-core` | The engine: cards and hand evaluation, the run state machine, RNG streams, tape encoding and replay; what each Page card, Seal and Warden does, as data ([`defs.rs`](#content-as-data)) |
| `crates/embers-sim` | A library of bots and batch simulation, for balancing: the `embers-sim` CLI, the combination audit `embers-audit` ([below](#simulator-and-bots)), and `embers-fingerprint`, a hash of seeded runs over every ruleset, Rate, starting ledger, loadout and two bots (unchanged unless a rule changed) |
| `crates/embers-pack` | Turns a game pack's rules (`packs/<name>/rules/*.json`) into the engine's tables, `embers-core/src/generated.rs` (`cargo run -p embers-pack`; CI runs it with `--check`). A build takes another pack's tables from `EMBERS_RULES`. See [docs/FRAMEWORK.md](../docs/FRAMEWORK.md) |
| `crates/embers-wasm` | The bindings for the game (WebAssembly), and `embers-defs`, the native tool that writes the page's copy of the defs |

The on-chain scripts built from the engine are in [contracts/](../contracts/README.md).

```bash
cargo test -p embers-core
```

```bash
cargo build -p embers-core --release --target riscv64imac-unknown-none-elf
```

```bash
cargo build -p embers-core --release --target wasm32-unknown-unknown
```

```bash
cargo run -p embers-sim --release -- 1000
```

```bash
cargo run -p embers-sim --release --bin embers-audit -- audits/current-pages.toml
```

## Content as data

`crates/embers-core/src/defs.rs` says what each Page card, Seal and Warden does, in a small vocabulary that `run.rs` interprets. All 14 pages, the 4 Seals and the 3 Wardens are data. Arcana are still code: they are actions with parameters.

The vocabulary:
- A page is a list of `Clause`s: when (`Timing`), whether (`Cond`), what (`then`, else `otherwise`), and at most `limit` times a play.
- `Timing`: `ScoringCard` (once for each scoring card, and again for each retrigger), `Play` (once per play, after the scoring cards); v4 adds `Discard` (each discarded card) and `FightCleared` (the play that meets the Due).
- `Cond`: `Always`, `Suit`, `RankIn` (a bitmask of ranks), `HandIn` (a bitmask of hand types), `CardsPlayed`; v4 adds `Sealed`, `Unsealed`, `SuitSealed`, `SuitUnsealed`, `InDebt`.
- `Effect`: `Chips(Amount)`, `Mult(Amount)`, `Times(hundredths)`, so ×1.3 Mult is `Times(130)`; v4 adds `GainEmbers`, `SealCard`, `LevelPlayedHand`, `BankMult` (Mult for the next play) and `GainDiscard`.
- `Amount`: base + `Var` × num ÷ den, where `Var` is `StokesTotal`, `DiscardedThisFight`, `DiscardsLeft` or `EmbersHeld`; v4 adds `Debt`, `SealedInDeck`, `PlayedHandLevel`, `DistinctCovenants`, `OtherCovenantPages`.
- Per page, also retriggers (`retrigger_cards` first scoring cards score `retrigger_times` more) and `upkeep` (Fire paid at the start of every fight); v4 adds `stoke_bonus`, rule changes (`mods`: Extra discard cost and limit, debt limit, Stoke cost), a `covenant` with its `resonance`, and two `special`s (`CopyRight`, `OverkillEmbers`).
- `SealDef`: `on_score`, `shatter_one_in`, `held_at_fight_end`.
- `WardenDef`: `blank_suit`, `discard_rightmost_after_play`, `exact_play`, `stoke_surcharge`.

**Adding a card.** A card the vocabulary can say is a new entry in a ruleset's pages (`packs/embers/rules/v4.json`, with its price and auction rarity), not new code; `cargo run -p embers-pack` regenerates the tables. A new mechanic needs code: a new word in the vocabulary, and the place in `run.rs` that reads it. So does a new Arcana. A new card is a rules change: see [the golden snapshots](#tests) for what that requires. Its names and rule text on the page come from the skin and the defs ([docs/RESKIN.md](../docs/RESKIN.md)).

**The results did not change.** Moving the content into data is a pure refactor:
- the golden snapshots and the 200-run corpus digest are unchanged;
- a new test, `golden_event_digest`, pins the whole event stream of the corpus (1.7 MB of events). Its digest was computed with the old code, and the new code gives the same;
- the simulator's output is identical, and the contract tests pass (134, and 5 ignored).

**Cost.** A general interpreter costs about 2.5 KB of RISC-V. Built from source, not deployed: `embers-run` 42,304 → 44,872 B, `embers-duel` 58,784 → 61,232 B, with about the same cycles. The page's WebAssembly engine went from 109,887 to 113,393 B. The scripts deployed on testnet are still those built from commit 8898c93; a redeploy waits for the v4 rules.

**The page's copy.** `game/src/generated/defs.json` is written from the engine by a native tool, `cargo run -p embers-wasm --bin embers-defs`, which `npm run sync` in `game/` calls. `cargo test -p embers-wasm` fails while the file is out of date. The shipped WebAssembly has no defs export, which saves about 12 KB.

## Rulesets and v4

`crates/embers-core/src/ruleset.rs` gathers what a version of the rules is: its page table, which pages the auction stocks as common and rare, their prices, and its Rates. `RULES_V3` is the deployed v0.3 (14 pages, one Rate). `RULES_V4` is the design in [docs/design/v4.md](../docs/design/v4.md): 23 pages and five Rates (R0–R4: Due ×1.1, ×1.3, ×1.5 with one discard fewer, ×1.8 with interest of a third, ×2.1 with Stoke costing 1 Fire more), and no Due raise for Ledger cards (`ledger_due_percent`: 5 in v0.3, 0 in v4). Its numbers, and how the audits settled them: [docs/design/v4-tuning.md](../docs/design/v4-tuning.md). `Run::with_rules(seed, loadout, events, rules, rate)` starts a run under either; `Run::new` is v0.3.

A v4 tape carries its Rate (one byte after the loadout); a v0.3 tape has none, so its bytes do not change. `replay_any` replays a tape under the rules its version names, after checking its ruleset hash. `replay`, which the scripts call, still accepts only the deployed version.

Scoring has one path: `Run::score_cards(cards)` returns the hand, the Settlement and what else the play does (Fire, Seals, banked Mult, discards), and `play` uses it. The builder bot keeps its own fast scorer for its searches, and two tests compare it with the engine on every play of 300 random runs, under v0.3 and under v4 at every Rate.

**The expansion** ([docs/design/v4-expansion.md](../docs/design/v4-expansion.md)) is in `RULES_V4` too:
- pages that change the hand rules (`cards::evaluate_with` and its `RULE_*` bits);
- pages that keep a counter (`Run::slots`: a counter, an edition and a sell bonus for each page in a slot);
- timings at the start of a fight, for cards held in hand and on a reroll;
- fragile, saving and sacrificing pages, and five legendary pages from the Soul Fragment Arcana;
- editions, packs, the Last Stand, the rival collector and its curses (`defs::CURSES_V4`), endless nights, five starting ledgers and locked pages (`RunConfig`).

The pending choices are actions of their own: `Pick`, `Pass`, `Stand`, `Settle`, `GoOn`, `CashOut`. Each system is a bit of `Ruleset::features`, so the simulator can switch one off to measure it. A v4 tape's header carries the ledger and the locked pages after the Rate.

**v0.3 did not change:** the golden snapshots, the corpus digest, `golden_event_digest`, the simulator's output, the page's `defs.json`, the builder's audit, and the contract tests (134, 5 ignored).

**Cost, not deployed.** The scripts link only the deployed rules (`replay` names them), so the growth is the interpreter of the new words (about 4.6 KB of RISC-V) and a wider page entry (112 bytes instead of 48): `embers-run` 44,872 → 52,352 B, `embers-duel` 61,232 → 68,712 B. Phase 5 moves a ruleset into a cell the scripts read, in a compact encoding, so a version becomes data on chain, not code. The page's WebAssembly, which carries both rulesets for practice: 113,393 → 129,766 B (the page within its budget).

**Faster bots.** `Run::preview_play(mask)` scores a play without playing it, on the same legality checks and the same scoring as `Action::Play`. The bots used to clone the run and play; they now ask this, and the page's preview does too. The simulator's output is the same and it takes about half the CPU time (300-run table: about 20 s → 10.7 s).

## BLAKE2b

`crates/embers-core/src/blake2b.rs` is BLAKE2b-256 with CKB's personalization, written for size: on chain, every byte of a script's code holds one CKB. Its compression is a loop over one G function, where the `blake2b-ref` crate unrolls it fully, so it compiles to 590 bytes of RISC-V instead of 5,124. `rng::blake2b256` uses it. `blake2b-ref` is now only a dev-dependency, kept to test against: a unit test compares the two on every input length from 0 to 300 and on block boundaries, each split at many cut points, and checks CKB's hash of the empty input. The golden snapshots did not change, so every hash is the same. The cost is cycles: the scripts take about 30–40% more, far below the per-transaction limit ([devlog, part 18](../docs/devlog/2026-12-14-f.md)).

## Tests

`cargo test -p embers-core` runs 82 tests in about two seconds. 18 of them (`src/tests_v4.rs`) cover rules v4: every new word, the Rates, the tape's Rate byte, and `score_cards` against the play. 27 (`src/tests_expansion.rs`) cover the expansion: every new page, legendary page and edition, packs, the Soul Fragment, the Last Stand, the rival, endless nights, ledgers, locked pages and the tape header. The 17 in `crates/embers-core/tests/properties.rs` are the safety net for refactors. They use the public API only, and their runs are played by a small deterministic bot with its own random generator, so the bot does not change when the engine does. They check:

- determinism over 200 seeded bot runs;
- tape replay and the encode round trip;
- that a tape with an action truncated, added, flipped, swapped or removed never reproduces the claimed result;
- the tape decoder on 20,000 random byte strings;
- invariants after every action over 300 chaotic runs;
- the result-cell layout against `decodeResult` in `operator/bounty.ts`, the payout rules over every input, and duel ranking.

Four deliberate mutations of the engine were each caught by these tests.

**Golden snapshots.** `golden_snapshots` pins five runs exactly (the number of actions, the ending, the fights passed, the tape's hash and the whole result cell), `golden_corpus_digest` pins a digest of the result cells of all 200 runs, and `golden_event_digest` pins a digest of every event of those runs, in order (what the page animates from). A pure refactor must not change them: if one fails, the change altered game behaviour. Only a deliberate rules change may update them, and it must bump `RULES_VERSION` (`crates/embers-core/src/content.rs`) and `rulesVersion` in [contracts/deployments/testnet.json](../contracts/deployments/testnet.json) in the same change, and the scripts must be redeployed: tapes played under the old rules would no longer verify.

## Simulator and bots

`crates/embers-sim` is a library:
- `bot.rs`: the `Bot` trait, `BotRng`, the bots `greedy`, `greedy+stoke` and `competent`, and `bot_by_name`;
- `sim.rs`: `Setup`, `play_one` and batch statistics;
- `builder.rs`: the build-aware bot `builder`;
- `audit.rs`: the combination audit.

The `embers-sim` CLI is kept, and its output is byte-identical before and after the split into a library. It reads:

| Variable | What |
| --- | --- |
| `BOTS=competent,builder` | The bots to play, by name |
| `SINGLE=1` | Each Ledger card alone, with the last bot |
| `PAIRS=1` | Every pair of Ledger cards and its interaction, with the last bot |
| `DUE_PERCENT=n` | Every Due at n%. A simulation-only knob, not a rule |

### The builder bot

`builder` builds around its pages and Arcana, and sees only what a player sees: its Monte Carlo draws from the deck minus the hand, never from the draw order, and it uses `preview` only to read back the discard count a player knows.
- **Plays.** A fast exact scorer, checked against the engine on every mask in 300 random runs; candidate plays that can win; Monte Carlo discards; Stoke, Extra discard and Extra hand weighed in Fire against the Shortfall cost.
- **Plan.** Inferred from its pages through `defs.rs`: suit, hand types, five-card pages, discards, Stoke and Fire.
- **Arcana.** It uses every one: A1 levels the best hand type, A2 converts suits, A3 burns off-plan low cards, A4 copies sealed or on-plan cards, A5 seals, A6 when in debt.
- **Auction.** It sells, reorders, rerolls, and keeps a reserve.

It is deterministic, and has 5 tests (`cargo test -p embers-sim`). Over 200 random seeds it never panicked and never took an illegal action. It plays about 180–260 runs a second per core.

### Audits

`embers-audit` plays every combination of Page cards a TOML config asks for, with one or more bots, and reports clear rates, each card's value, pair interactions and triple excess. It flags broken sets and dead cards, and exits 1 on what the config's `fail_on` names, so it can gate a change in CI. The config and how to read the numbers: [audits/README.md](audits/README.md). The reports for the current pages, at the rules' Dues and at 175%: [reports/audit-current-pages.md](../reports/audit-current-pages.md), [reports/audit-current-pages-175.md](../reports/audit-current-pages-175.md).

## Balance (rules v0.3, 2,000 runs per row)

The competent bot plays the best hand, discards weak hands, Stokes when short and buys Borrowed pages at the auction.

| Bot | Ledger cards | Clear rate |
| --- | --- | --- |
| competent | none | 52.0% |
| competent | L1 L2 L3 | 77.6% |
| competent | L4 L5 L6 | 79.8% |
| greedy (no Stoke, no auction) | none | 0.0% |

Targets (RULES §15): 40–60% without Ledger cards, +15–25 points with three. Per-card effect, the per-fight death and scrape rates, and the limits of these bots are in RULES §15; `SINGLE=1 cargo run -p embers-sim --release -- 2000` prints the per-card table.

**A skilled player clears almost every run.** The `builder` bot clears 99.1% at the rules' Dues with no Ledger cards, 96.8% with L1 L2 L3 and 100.0% with L4 L5 L6. The targets were set with the weak competent bot. The Due sweep, the audits and what follows are in [RULES §15](../docs/RULES.md#15-balance-and-testing); a redesign (v4) is under review, and the rules have not changed.

How it got here: rules v0.2 gave 1.3% for a greedy bot but about 99% as soon as a bot used the auction or carried Ledger cards. Seven rounds of changes followed; the list is in RULES §17.
