[English](README.md) | [中文](README.zh-CN.md)

# Combination audits

`embers-audit` plays every combination of Page cards a config asks for, with one or more bots, and reports:

- **Broken sets.** Their clear rate is surely above a threshold. Or, in Night 3, the median run's best single play pays many times its fight's Due, so the last Night is no longer a contest.
- **Dead cards.** They add (almost) nothing to the sets they join.
- **Combinations.** Pairs that are worth more together than apart, pairs that get in each other's way, and triples that beat what their cards and pairs predict.

It is off chain: it plays the same rules engine the scripts and the page run (`engine/crates/embers-core`), and changes nothing in it. The design rule behind it: a new card is only good if it gives the cards already there new uses, and a card set must not break the game. This tool measures both.

```bash
cd engine
cargo run --release -p embers-sim --bin embers-audit -- audits/current-pages.toml
```

It exits 1 if the report finds what `output.fail_on` names, so it can gate a change in CI.

## The config

```toml
pool = ["L1", "L2", "L3", "L4", "L5", "L6", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"]
sizes = [4, 5]            # sets of 4 and of 5; playing the smaller sets measures each card against an empty slot
max_ledger = 3            # at most 3 Ledger cards in a set, as the game allows
must_include = []         # e.g. ["L5"]: only sets with Mirrored Contract
exclude = [["L2", "L4"]]  # leave out sets that hold all cards of a group
bots = ["competent", "builder"]
runs = 400                # runs for each set that matters
screen_runs = 100         # runs for every set in the first pass (0: all get `runs`)
seed_batch = 1            # another batch replays the audit on other runs
arrival = "auction"       # "auction": the set's Borrowed pages arrive one per auction, paid for; "start": all at once

[flags]
broken_clear_pct = 95.0           # broken if the clear rate's 95% interval is entirely above this
broken_late_play_pct_of_due = 1000  # broken if in Night 3 the median best play pays over 10 Dues
dead_marginal_pct = 1.0           # dead if a card adds under 1 point of clear rate
top_pairs = 15
top_triples = 10

[output]
json = "../../reports/audit-current-pages.json"   # relative to the config file
markdown = "../../reports/audit-current-pages.md"
fail_on = ["broken"]              # "broken", "dead"; [] never fails
```

Card names: `L1`–`L6` are the Ledger cards, `B1`–`B8` the Borrowed pages (RULES §9, §10.1).

**Rules v4.** `rules = 4` and `rate = 0`–`4` play the v4 rules ([docs/design/v4.md](../../docs/design/v4.md)) at a Rate; the default is the deployed rules (`rules = 3`). Under v4 the Borrowed pages run to `B17`: `B9` Orrery, `B10` Star Annotations, `B11` Bellows, `B12` Rivet Ledger, `B13` Ember Pump, `B14` Epitaph, `B15` Gravedigger, `B16` Echo Glass, `B17` Blank Deed (placeholder names). A size of 0 is the set with no page, so `sizes = [0, 1]` measures each card alone against nothing. The v4 configs:

- `v4-r3.toml`: every page against an empty slot in sets of 3 and 4 pages, and every pair and triple, at Rate 3 (gates G2–G5);
- `v4-r0-top5.toml`, `v4-r4-top5.toml`: every five-page set of the 16 strongest pages, all in the slots from the first fight, at Rates 0 and 4 (gate G2). At Rate 0 the builder clears almost every run with no page at all, so a set counts as broken there only by its Night 3 plays.

The clear rates with shopping (gates G1 and G6) come from the simulator: `RULES=4 RATE=3 BOTS=competent,builder cargo run --release -p embers-sim -- 2000`.

**The expansion.** With the expansion ([docs/design/v4-expansion.md](../../docs/design/v4-expansion.md)) the Borrowed pages run to `B30`, and `B31`–`B35` are the five legendary pages. `features_off = ["rival"]` plays without the rival collector: a fixed set cannot buy pages to keep them from it. The expansion's configs (gates G2–G5, G9 and G12, [tuning record](../../docs/design/v4-expansion-tuning.md)):

- `x-r3.toml`: every set of 3 and 4 of the 36 pages at Rate 3, at most three Ledger cards (about 75 minutes on 4 cores);
- `x-r0-top5.toml`, `x-r4-top5.toml`: every five-page set of the 16 strongest at Rates 0 and 4;
- `x-r3-legendary.toml`: the 16 strongest with the legendary pages, in sets of 3 and 4.

The gates that need whole runs with shopping (G1, G3 for two pages, G6–G11) are printed by one command: `cargo run --release -p embers-sim --bin embers-gates -- 1500`.

## How a set is played

- **The cards.** Ledger cards are brought in at the start, as in the game, at most three. Borrowed pages arrive as `arrival` says. With `auction`, one arrives at each auction, in id order, paid for at its price; a page the run cannot pay for (even by borrowing) waits for the next auction. With `start`, all are there before the first fight: the set's ceiling.
- **The slots.** They hold exactly the set: the bot buys and sells no pages, but may buy and use Arcana. The slots are arranged with the multiplying pages (L6, B5, B7) after the adding ones, as a careful player would.
- **The runs.** Seeds are fixed (`seed_batch`), so an audit is repeatable. Sets near a threshold, and the strongest and weakest, get `runs` runs. The rest keep their first-pass runs.

## Reading the numbers

- **Clear rate:** with its 95% (Wilson) interval.
- **A card's value against an empty slot.** The mean of (a set with it) − (the same set without it), over every such pair the audit played. It needs `sizes` to include the smaller size.
- **A card's value against other cards.** Sets of the same size with it, minus those without it. A negative number does not mean the card is useless, only that the average other card does more in its slot.
- **Pair interaction.** mean(both) − mean(first only) − mean(second only) + mean(neither). It is positive when the two are worth more together than apart.
- **Triple excess.** The mean of sets holding all three, minus the prediction from the three cards and their three pairs.
- **The bots** (engine/crates/embers-sim/src):
  - `greedy` plays the best hand now.
  - `greedy+stoke` also Stokes.
  - `competent` also buys pages, and is the bot of RULES §15.
  - `builder` plans around its pages and Arcana: suits, hand types, retriggers, Seals.

  A bot that does not build undervalues cards made for building. That is why an audit should include `builder`.

## Cost

About 650 runs a second on 4 cores (the competent bot). Every five-card set of the 14 cards, 400 runs each, takes about 20 minutes; with `screen_runs = 100` it takes a few minutes. A pool of 30 cards has 142,506 five-card sets: there, audit pairs and triples first (`sizes = [2, 3]`), then the five-card sets that hold the suspicious ones (`must_include`).
