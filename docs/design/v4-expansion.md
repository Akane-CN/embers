English | [中文](v4-expansion.zh-CN.md)

# Rules v4, expansion: rule-breaking pages, editions, packs, the rival collector, and more

Status: **design, agreed in outline; details for review.** It extends [rules v4](v4.md) before v4 goes on chain, so the testnet cards are reset only once. Every name and text here is a placeholder. Every number is a starting number that the audits will settle, as in [v4-tuning.md](v4-tuning.md).

## 1. What is in, what is out

In:

| # | Part | Section |
|---|---|---|
| A | Pages that change the rules (what counts as a flush, a straight, a scoring card) | 3.1 |
| B | Pages that grow (or shrink) during a run | 3.2 |
| C | Pages with risk or a lifetime | 3.3 |
| D | New moments a page can act at (cards held in hand, last hand, the auction) | 3.4 |
| E | Editions, for Borrowed pages and, on chain, for Ledger cards | 4 |
| 2 | Packs at the auction | 5.1 |
| 3 | The night's Warden shown in advance | 5.2 |
| 5 | The Daily Ledger: one seed a day, a chain-verified leaderboard | 7.1 |
| 6 | Endless nights after the ninth fight | 5.5 |
| 7 | Sharing a run as a replay link | 7.2 |
| 8 | Collection and unlocks | 7.3 |
| 9 | Starting ledgers (decks) | 5.6 |
| 10 | Legendary pages | 3.5 |
| ② | Last Stand: stake the fight on one more hand | 5.3 |
| ③ | The rival collector: pages you leave are bought by the collector and turn against you | 5.4 |
| ⑧ | Bounty hands: a public target, paid to the first verified run | 7.4 |

Out, by your choice:
- skipping fights for tags;
- the Heat meter;
- secret hand types;
- triple-merge upgrades;
- the Lucky seal.

Visual effects are not part of this work.

## 2. Principles

- **Every rule stays deterministic.** Randomness comes from the run's seeded streams, as now, so every run replays from its tape and can be verified on chain.
- **A new word in the engine is cheap only once.** Each new word costs a few hundred bytes of RISC-V in the scripts, so words are shared: one per-slot counter serves every growing page; one curse vocabulary serves every page the rival takes.
- **The audits decide the numbers.** New gates are in section 8.

## 3. New pages

The pool grows from 23 to 36 pages, plus 5 legendary pages. Ids and codes continue after B17. Prices and rarities are first guesses. The tables in sections 3–5 give the starting numbers; the tuned ones are in the [tuning record](v4-expansion-tuning.md).

### 3.1 A: pages that change the rules

The hand evaluator (`cards::evaluate`, shared by the scripts and the page) reads a set of rule switches from the pages in the slots.

| Code | Name (placeholder) | Covenant | Effect | Rarity, price |
|---|---|---|---|---|
| B18 | Torn Star Atlas | Astral | Flushes and Straights need only 4 cards | rare, 7 |
| B19 | Twin Ledger | Mirror | Star and Candle count as one suit, Cog and Stone as another (for flushes and suit conditions) | rare, 7 |
| B20 | Every Line Counts | Forge | Every played card scores, not only those in the hand type | rare, 8 |
| B21 | Skipped Page | bridge | A Straight may skip one rank once (3-4-6-7-8) | common, 6 |

Torn Star Atlas with Skipped Page makes Straights very easy, and with Twin Ledger flushes nearly free. The audit will find what that does.

### 3.2 B: pages that grow

New engine state: every slot keeps a counter, which moves with its page and is part of the state hash. New words:
- `Grow(n)`: an effect that adds to the counter;
- `Var::Counter`: an amount that reads the counter;
- `TimesAmount`: a ×Mult whose size is an amount, not a fixed number;
- a starting value for the counter;
- "removed when the counter reaches 0".

| Code | Name | Covenant | Effect | Rarity, price |
|---|---|---|---|---|
| B22 | Compound Book | Nameless | Each Two pair played: +1 Mult for the rest of the run | common, 6 |
| B23 | Candle Stub | Blood | +20 Mult; −2 at the start of each fight; burns out at 0 | common, 5 |
| B24 | Debtors' List | Epitaph | ×1 Mult, plus ×0.25 for each Warden cleared while it is held | rare, 8 |

### 3.3 C: risk and a lifetime

| Code | Name | Covenant | Effect | Rarity, price |
|---|---|---|---|---|
| B25 | Borrowed Flame | Blood | ×3 Mult; at the end of each fight, 1 in 6 chance it goes out (removed) | rare, 7 |
| B26 | Promissory Note | Nameless | Does nothing; its sell value rises by 2 Fire each fight | common, 4 |
| B27 | Sacrificial Knife | Epitaph | At the start of each fight, destroys the page to its right and gains Mult equal to twice that page's sell value, for the rest of the run | rare, 8 |

### 3.4 D: new moments

New timings and conditions:
- `Held`: once for each card left in hand when a play scores;
- `FirstHand` and `LastHand` conditions;
- `Reroll`: when the auction is rerolled.

| Code | Name | Covenant | Effect | Rarity, price |
|---|---|---|---|---|
| B28 | Held Back | Mirror | Each King held in hand: ×1.3 Mult | rare, 7 |
| B29 | Final Notice | Nameless | The last hand of a fight: ×2 Mult | common, 6 |
| B30 | Broker | bridge | +1 Mult for each auction reroll this run | common, 5 |

### 3.5 Legendary pages

A new Arcana, **Soul Fragment** (rare at the auction, 10 Fire), offers 2 of the 5 legendary pages: take one or neither. A run sees each legendary page at most once.

| Code | Name | Effect |
|---|---|---|
| X1 | Full Folio | +1 Page slot |
| X2 | Endless Night | The first hand of each fight scores twice (every scoring card again) |
| X3 | Book Burning | Every scoring card +1 Chip for each 5 cards discarded this run |
| X4 | Old Creditor | ×Mult of 1 + debt ÷ 5; debt limit +10 |
| X5 | Stars Aligned | Every hand type counts 2 levels higher |

## 4. E: editions

An edition is one byte on a page in a slot.

| Edition | Effect | Chance on a Borrowed page offer | Price |
|---|---|---|---|
| Gilt | +50 Chips | 4% | +2 |
| Holographic | +10 Mult | 2.8% | +3 |
| Illuminated | ×1.5 Mult | 0.6% | +5 |
| Blank | Takes no slot (one more slot while held) | 0.3% | +5 |

- **Borrowed pages:** the auction rolls an edition for each page it offers, from the run's seed.
- **Ledger cards, on chain:** a card cell gets an edition byte. The commission draws it when the card is minted, at about a third of the auction's chances (Gilt 1.5%, Holographic 1%, Illuminated 0.2%, Blank 0.1%), from the same entropy that picks the card. A Ledger card brought into a run keeps its edition in its slot. An "Illuminated Mirrored Contract" is then a provably rare object anyone can check.
- **Cost:** the mint and commission scripts change, so the card types change and the testnet cards are reset. That was accepted for v4 already.

## 5. The run

### 5.1 Packs

The auction gets a fifth slot, a pack. Buying one opens a choice before anything else can be done.

| Pack | Price | Contents |
|---|---|---|
| Page pack | 4 | 3 Borrowed pages (editions possible): take 1 or none |
| Arcana pack | 4 | 3 Arcana: take 1 or none |
| Card pack | 4 | 4 cards with Seals: add 2 to the deck |

New engine state: a pending choice. New actions: `Pick(i)`, and `Pass`.

### 5.2 The Warden in advance

From the start of each night, the board shows the Warden's base rule and every curse the rival has added so far (5.4). It is only information; the rules do not change. With the rival, it is what makes passing on a page a visible risk.

### 5.3 Last Stand (②)

When a fight would end with the Due unmet (no hands left), the player may take a Last Stand, once a fight:
- one more hand and one more discard (the hand is already full, so new cards come by the discard);
- if the Due is met, the fight is cleared and its reward doubled;
- if not, the Shortfall is doubled (paid in Fire, borrowing up to the limit, or the run is Extinguished, as now).

Declining pays the normal Shortfall. Engine: a pending choice, actions `Stand` and `Settle`.

### 5.4 The rival collector (③)

The collector who holds your debt also collects pages.
- **The rule:** when you leave an auction, the collector takes the most expensive page still on offer (ties: the leftmost).
- **The curse:** each page carries a curse. The night's Warden fight adds the curses of every page the collector took since the previous Warden (up to 3, one per auction).
- **Buying to deny:** every page you pass on may come back. Buying one only to keep it from the collector is now a real choice.

Curse vocabulary (6 words):

| Curse | Meaning |
|---|---|
| `Mute(cond)` | Matching cards score no Chips of their own |
| `Halve(cond)` | Matching plays score half their Settlement |
| `DueUp(p)` | The Warden's Due +p% |
| `Tax(what, n)` | Stoke, Extra discard or reroll costs n Fire more |
| `Fewer(what)` | One hand or one discard fewer |
| `Drain(n)` | Lose n Fire when the fight starts |

Curses follow what the page gives (first proposals):

| Page | Curse |
|---|---|
| B1 Soot-Stained Folio | DueUp 10% |
| B2 Railway Timetable | Halve(Two pair, Full house) |
| B3 Pawn Ticket | Fewer(discards) |
| B4 Fog City Star Chart | Mute(Star) |
| B5 Candle Tears | Mute(Candle) |
| B6 Clockwork Eye | Mute(Bishop, King) |
| B7 Graveyard Bell | Halve(5 cards played) |
| B8 Midnight Deed | Drain 3 |
| B9 Orrery | Halve(Straight, Flush, Straight flush) |
| B10 Star Annotations | DueUp 10% |
| B11 Bellows | Mute(Cog) |
| B12 Rivet Ledger | Mute(sealed cards) |
| B13 Fire Pump | Tax(Stoke, 1) |
| B14 Epitaph | Mute(Stone) |
| B15 Gravedigger | Tax(Extra discard, 2) |
| B16 Echo Glass | Repeats the night's strongest other curse (else DueUp 15%) |
| B17 Blank Deed | Drain 2 |
| B18 Torn Star Atlas | Halve(Flush, Straight) |
| B19 Twin Ledger | Mute(Star, Candle) |
| B20 Every Line Counts | DueUp 15% |
| B21 Skipped Page | Halve(Straight) |
| B22 Compound Book | Halve(Two pair) |
| B23 Candle Stub | Drain 2 |
| B24 Debtors' List | DueUp 15% |
| B25 Borrowed Flame | DueUp 20% |
| B26 Promissory Note | Drain 4 |
| B27 Sacrificial Knife | DueUp 15% |
| B28 Held Back | Mute(King) |
| B29 Final Notice | Fewer(hands) |
| B30 Broker | DueUp 10% (a reroll tax would never apply: curses act in the Warden's fight, where nothing is rerolled) |

The three base Wardens keep their rules; the curses add to them.

### 5.5 Endless nights (6)

After clearing the ninth fight, the player chooses: **cash out** (the run ends cleared, as now) or **go on**. Endless fights follow the same night pattern (minor, major, Warden with the rival's curses). The Due of fight n beyond the ninth is the ninth's Due × 1.6^(n − 9). A run that fails in the endless nights still counts as cleared. Its record is how far it got and its best single play.

### 5.6 Starting ledgers (9)

A run starts with a chosen deck, as it does with a Rate. The deck is one byte on the tape and in the run cell.

| Ledger | Deck |
|---|---|
| Standard | As now |
| Two-Ink | Only Star and Cog: 52 cards, every rank twice in each |
| Copper-Bound | 40 cards (no 2–4), every card with a Copper Seal |
| Red Ink | Starts with 10 debt and 20 Fire; debt limit +10 |
| Astrolabe | Straight, Flush and Straight flush start at level 2; Pair and High card cannot level |

## 6. Engine summary

New state:
- per slot: a counter and an edition;
- run: a pending choice (pack, Soul Fragment, Last Stand, endless), the rival's pages this night, and the best single play.

New actions: `Pick(i)`, `Pass`, `Stand`, `Settle`, `GoOn`, `CashOut`.

New words:
- rule switches (4-card flushes and straights, suit pairs, all cards score, gap straights);
- `Grow`, `Var::Counter`, `TimesAmount`;
- specials: burn out at 0, fragile, savings, sacrifice;
- timings: `Held`, `Reroll`; conditions: `FirstHand`, `LastHand`;
- the edition effects;
- the six curses.

The tape gets the deck byte (v4 only). As in v4, `score_cards` stays the single scoring path, and the builder's scorer is checked against it on every play.

## 7. On chain and around it

### 7.1 Daily Ledger (5)

One seed a day: the hash of the first block of the day (UTC), proven with a header dep. The rules are fixed for the day (Rate 2, the Standard ledger, every page unlocked), so everyone plays the same run. The result cell is tagged with the day. The leaderboard (fights reached, then best play) is read from result cells, so nobody can fake a place.

### 7.2 Replay links (7)

A link to a run, by its result transaction or with the tape in the link itself, opens the page in replay mode. It plays the run back step by step, from the same engine, and anyone can verify it. Page work only.

### 7.3 Collection and unlocks (8)

- **What starts locked:** v4's 23 pages are open from the start. The 13 new pages, the legendary pages and the four non-standard ledgers unlock by achievements.
- **Achievement examples:** clear at Rate 2; reach fight 12; play a hand worth 10 Dues; clear holding three pages of one covenant; clear with each ledger.
- **On chain:** a per-wallet unlock cell. Its bits are set by presenting a result cell that proves the achievement. A run cell carries the pool it was played with, and the run script checks it against the unlock cell (a cell dep).
- **The collection screen** shows every page, with locked ones as question marks, and each page's best edition and highest Rate cleared.

### 7.4 Bounty hands (⑧)

The operator posts a target, for example "a Straight flush worth at least 1,000,000 at Rate 2 or above", with an EMB prize.
- **Proof:** the result cell records the run's best play (hand type, Settlement), its Rate and its deck, so a script can check a claim without replaying.
- **Payment:** the first valid claim on chain takes the prize; the bounty cell is spent once.
- **No entry fee:** the prize comes from the operator, so this is a reward for skill, not a wager.
- It reuses the existing bounty and claim machinery.

### 7.5 Layout changes

| Cell or record | Change |
|---|---|
| Card cell | + edition |
| Run cell | + Rate, deck, pool, daily tag |
| Result cell | + best play, its hand type, Rate, deck, fights reached beyond 9 |
| New cells | Unlock cell, bounty-hand cell, ruleset cell (phase 5) |

All of this is phase 5, with one redeploy and one testnet card reset.

## 8. New gates

On top of G1–G6, re-checked with everything in:

| # | Gate |
|---|---|
| G7 | Last Stand: when the builder takes it, it succeeds 25–45% of the time; having it raises Rate 3 clears by at most 5 points |
| G8 | The rival: Warden fights clear 5–15 points less than without it; no single curse makes a Warden fight unwinnable (builder clear of that fight ≥ 30%) |
| G9 | Editions and legendary pages: an edition adds at most 8 points to a set; a legendary page alone adds 10–35; no broken set with a legendary page at Rate 3 |
| G10 | Endless: at Rate 0 the builder's median run reaches fight 11–13; no run passes fight 20 in 2,000 |
| G11 | Ledgers: each ledger's Rate 3 builder clear rate within 10 points of Standard |
| G12 | New pages: G3–G5 hold for all 36 pages |

## 9. Order of work

1. **Engine:**
   - per-slot state, pages A–D, legendary pages, editions, packs;
   - Last Stand, the rival, endless nights, ledgers, best play.
2. **Builder bot and audits:** the bot learns each system; tuning recorded as before.
3. **Practice on the page** for your playtest: Rate and ledger picker, packs, the rival's curses, endless, replay links (placeholders, no new visual effects).
4. **Chain (phase 5):**
   - the ruleset cell;
   - the new layouts, editions on Ledger cards, the unlock cell;
   - the daily seed;
   - bounty hands;
   - one redeploy and card reset.

## Implemented in the engine (2026-12-15)

All of sections 3–6 run in the engine and the simulator; v0.3 is unchanged (golden snapshots, event digest, simulator, builder, the committed audit, contract tests). Where the code differs from the text above:
- **Last Stand** gives one more hand and one more discard (5.3).
- **Broker's curse** is DueUp 10% (5.4).
- **Candle Stub** counts down at the start of every fight, the first included.
- **Red Ink** adds its 10 debt after the first fight starts, so interest first falls due at the second fight.
- **Locked pages:** when every page of one rarity is locked, the auction draws from the other rarity.
- **The Soul Fragment** is used at the auction only.
- A **Sacrificial Knife** never destroys a Ledger card.
- **Tuned** to section 8's gates since: the numbers, and how each gate was read, are in the [tuning record](v4-expansion-tuning.md). The tuning changed some rules as well:
  - Twin Ledger pairs only Candle with Star, and only in hands (Flushes); other pages' suit conditions read the printed suit.
  - Skipped Page allows one skip a Straight.
  - Full Folio gives a hand as well as a slot (a new rule word, `hands`).
  - Each ledger raises the Dues by its own amount.
  - The Rates moved: 100/130/150/172/225%.
  - An Extra discard costs at least 1 Fire, however many pages lower its cost.
  - Ledger cards L2, L3 and L4 are stronger, L6 weaker, so that three Ledger cards are still worth their slots next to the stronger expansion pages.

Cost so far, not deployed: the expansion's interpreter is compiled into the v0.3 scripts too (`embers-run` 52,352 → 67,904 B, `embers-duel` 68,712 → 84,080 B). Phase 5 either ships it with v4, which needs it, or builds v0.3 without it. The page's WebAssembly is 168,236 B (55.9 KB compressed, within its 64 KB budget).

## 10. Questions

All four were confirmed as written (2026-12-15).

1. Last Stand as in 5.3 (win: double reward; lose: double Shortfall)?
2. The rival as in 5.4: takes the most expensive page left; curses only on the Warden fight?
3. Unlocks gate the page pool in normal runs, verified on chain; the Daily Ledger always uses the full pool?
4. Bounty hands paid by the operator, first verified claim wins, no entry fee?
