English | [中文](v4-tuning.zh-CN.md)

# Rules v4: tuning record

The numbers of [rules v4](v4.md) as the audits settled them, and every change on the way. Section 2 of the design sets the gates; this file says how each number was reached. Names are placeholders.

The [expansion's tuning record](v4-expansion-tuning.md) continues this one and moved some of these numbers (the Rates, L6, several Borrowed pages); where the two differ, it is current.

How it was measured:
- **With shopping** (G1, G6): the simulator, `RULES=4 RATE=r BOTS=competent,builder cargo run --release -p embers-sim -- N`. The bots buy and sell pages as they play. "None", "L1 L2 L3" and "L4 L5 L6" are the Ledger cards brought in. A single card's value is from `SINGLE=1`.
- **Fixed sets** (G2–G5): the combination audit, [`engine/audits/v4-r3.toml`](../../engine/audits/v4-r3.toml) and the two `top5` configs. The set's pages arrive one per auction, paid for, and the bot buys no other page.
- Clear rates are percent of runs; "+n" is points of clear rate.
- 300–400 runs a row move a rate by about ±2.5 points, 2,000 runs by about ±1.

## The result

### The gates

| Gate | Target | Result |
|---|---|---|
| G1 | Rate 0, competent: 40–60% | 54.5% (2,000 runs) |
| G1 | Rate 3, builder, no Ledger card: 40–55% | 43.9% (2,000 runs) |
| G2 | No broken set at any Rate; Night 3 median best play ≤ 3 Dues | Rate 3 (every set of 3–4 pages): 0 broken. Rate 0 (every 5-page set of the 16 strongest pages, all in place from the first fight): 0 broken, highest Night 3 median 2.2 Dues. Rate 4 (the same sets, arriving one per auction): 0 broken, strongest 84.0%, highest Night 3 median 1.4 Dues |
| G3 | Rate 3, builder: every card +3 to +25 against an empty slot | +5.6 (B2) to +24.1 (L3) |
| G4 | A pair ≥ +5 in each covenant | Astral L1+B9 +19.3, Forge B11+B12 +14.9, Blood L3+B5 +18.5, Epitaph B14+B15 +15.3, Mirror L5+B6 +8.5, Nameless L6+B3 +11.3 |
| G5 | At least 4 cross-covenant pairs ≥ +3 | Many, e.g. B16+B17 +36.4, L5+B4 +21.5, L2+L3 +11.5, B3+B10 +9.4, L2+B14 +9.1 |
| G6 | Rate 3: 3 Ledger cards clear 20–35 points more than none | L1 L2 L3 +23.5, L4 L5 L6 +30.2 (2,000 runs) |

G6 as written ("3 Ledger cards of one covenant") cannot happen, since each covenant has one Ledger card. It is read here as 3 Ledger cards against none.

The reports: [Rate 3](../../reports/audit-v4-r3.md), [Rate 0](../../reports/audit-v4-r0-top5.md), [Rate 4](../../reports/audit-v4-r4-top5.md).

A stricter look at Rate 4: with all five pages in the slots from the first fight, free ([report](../../reports/audit-v4-r4-top5-ceiling.md)), 185 of the 4,312 sets clear more than 95% of runs. Midnight Deed and Star Annotations are in most of them. No player gets five chosen pages at the start of a run, so G2 is judged on the sets as they are built, one page per auction, paid for. The ceiling is kept as a warning: if playtests show strong sets coming together early, those two pages are the first to look at.

### The Rates

| Rate | Due | Also |
|---|---|---|
| 0 | 110% | — |
| 1 | 130% | — |
| 2 | 150% | one discard fewer each fight |
| 3 | 180% | one discard fewer; interest a third of the debt (not a fifth) |
| 4 | 210% | one discard fewer; interest a third; each Stoke costs 1 Ember more |

A Ledger card no longer raises the Due. v0.3 raises every Due 5% per Ledger card brought in; in v4 the Rates set the difficulty, and the tax only made Ledger cards worth less.

### The pages

Resonance: each other page of a Ledger card's covenant raises its numbers by 25% (for a ×Mult, what it adds above ×1). L5 has none: other Mirror pages already lengthen its retrigger.

| Page | Covenant | What it does | Price |
|---|---|---|---|
| L1 Star Chart Fragment | Astral | Straight, Flush or Straight flush +4 Mult; other hands +1 | — |
| L2 Brass Gear | Forge | Cog cards +15 Chips; sealed Cog cards +8 more | — |
| L3 Vigil Candle | Blood | Stokes cost 1 Ember less; each Stoke +4 Mult more (+7 in all) | — |
| L4 Ledger of the Dead | Epitaph | +1 Mult per 4 cards discarded this fight | — |
| L5 Mirrored Contract | Mirror | The first scoring card scores again; one card more for every 2 other Mirror pages | — |
| L6 The Nameless Leaf | Nameless | ×1.45 Mult, ×1.85 in debt; 2 Embers at the start of every fight | — |
| B1 Soot-Stained Folio | bridge | +2 Mult per covenant in the slots | 5 |
| B2 Railway Timetable | bridge | Two pair or Full house: +20 Chips and a discard | 5 |
| B3 Pawn Ticket | Nameless | +3 Mult per discard left this fight | 5 |
| B4 Fog City Star Chart | Astral | Star cards +3 Mult | 6 |
| B5 Candle Tears | Blood | Candle cards +1 Ember (at most 2 a play) | 5 |
| B6 Clockwork Eye | Mirror | Bishop or King +10 Chips, +2 Mult | 7 |
| B7 Graveyard Bell | bridge | 5 cards played: ×1.3 Mult | 7 |
| B8 Midnight Deed | Blood | +1 Mult per 5 Embers held | 7 |
| B9 Orrery | Astral | A Straight, Flush or Straight flush that clears the fight gains a level | 7 |
| B10 Star Annotations | Astral | + Chips = the hand type's level × 15 | 6 |
| B11 Bellows | Forge | The first unsealed Cog card to score in a play gets a Copper Seal | 5 |
| B12 Rivet Ledger | Forge | +3 Mult; +1 Mult per 3 sealed cards in the deck | 7 |
| B13 Ember Pump | Blood | Overkill: 2 Embers per 25% of the Due (at most 4 a fight); Stokes cost 1 less and give +3 Mult more | 7 |
| B14 Epitaph | Epitaph | Each Stone card discarded: +3 Mult on the next play | 7 |
| B15 Gravedigger | Epitaph | Rake costs 1 Ember, up to 3 a fight; +1 Chip per card discarded this fight | 5 |
| B16 Echo Glass | Mirror | Acts as the page to its right | 8 |
| B17 Blank Deed | Nameless | Debt limit +5; +1 Mult per point of debt | 8 |

A Stoke never costs less than 1 Ember.

## Every change

Each step gives the change, then what the next measurement showed.

0. **The design's numbers.**
   - Rate 0, competent: no Ledger card 30.5%, L1 L2 L3 54.0%, L4 L5 L6 99.5%.
   - Rate 3, builder: no Ledger card 26.0%, L1 L2 L3 50.5%, L4 L5 L6 99.5%.
   - Single cards at Rate 3: L1 +35.0, L2 +27.3, L3 −4.0, L4 +68.0, L5 +36.0, L6 +27.0.
1. **Rates 100/125/150/175/200 → 100/120/135/155/180**, to bring Rate 3 without Ledger cards near 45%.
   - Single cards: L1 +29.3, L2 +28.7, L3 −7.7, L4 +53.7, L5 +33.7, L6 +24.7.
2. **Ledger cards cut:**
   - L1 +9 → +6;
   - L2 16 + 16 → 12 + 12;
   - L3 each Stoke +2 → +4;
   - L4 per discard → per 2 discards;
   - L5 1 Ember upkeep;
   - L6 ×1.6/×2 → ×1.4/×1.8.

   Result: L1 +22.3, L2 +19.0, L3 −0.7, L4 +39.0, L5 +11.0, L6 +4.3.
3. **L3** +3 per Stoke, and +1 Mult per 2 Stokes this run; **L4** per 3 discards; **L6** ×1.5/×1.9.
   - L3 +2.3, L4 +25.7, L6 +18.3.
4. **A new rule word, `stoke_cost`.** L3: Stokes cost 1 Ember less, +3 per Stoke.
   - L3 +4.7. A probe at +6 per Stoke gave +20.3.
5. **L3 +4 per Stoke.**
   - L3 +11.0.
   - Rate 3, builder: L1 L2 L3 +22.7, L4 L5 L6 +27.3.
   - Rate 0, competent: no Ledger card 30.7%. The bridges pay less to a shopper without a plan.
6. **Rates → 85/105/130/155/180.**
   - First fixed-set audit (sets of 0–3 pages): 0 broken.
   - G4 and G5 met.
   - Dead (under +3): B10, B3, B12, L5, B2, B13.
   - Strongest set: L2 L3 B16 at 95%. Echo Glass copying Vigil Candle made Stokes free.
7. **Changes:**
   - A Stoke never costs under 1 Ember.
   - B2 +20 Chips and a discard.
   - B3 +3 per discard left.
   - B10 level × 15.
   - B12 +2 base.
   - B13 2 Embers per quarter, at most 4.
   - L5 without upkeep.

   Result: B13 still −2.9. One broken set, L2 B11 B12 at 98.5% (B11 + B12 interaction +64.5).
8. **B12** +1 per 2 sealed cards; **B6** courts +10 Chips (not 15); **B13** Stokes cost 1 less.
   - 0 broken.
   - Every card +3.4 to +22.1, except B13 −1.6.
9. **B13**: a Stoke bonus instead of the discount (+2 per Stoke).
   - B13 −1.3.
10. **B13**: both, the discount and +2 per Stoke.
    - B13 +1.6. L3 + B13 +12.1.
11. **B13 +3 per Stoke.**
    - Every card +3.5 to +22.1.
    - With shopping, though, the game was now too easy. Rate 0, competent: 77.0%. Rate 3, builder: 63.0% without Ledger cards, and only +6.8 with the commons.
12. **The Ledger tax becomes a ruleset number:** 5% in v0.3, 0 in v4.
13. **Rates → 105/125/145/175/200.**
    - Single cards at Rate 3: L1 +17.2, L2 +17.8, L3 +12.5, L4 +23.8, L5 +30.5, L6 +18.5.
14. **L5** upkeep back; **L4** per 4 discards.
    - Rate 0, competent: 53.8%.
    - Rate 3, builder: 46.0% without Ledger cards; L1 L2 L3 +22.8, L4 L5 L6 +21.5.
    - In the fixed audit at the harder Rate 3, sets of 0–3 pages clear little, so every margin shrinks: B11, B12, B15 and L5 fell under +3.
15. **Changes:**
    - L5 without upkeep, and one more card per 2 other Mirror pages (not per 1).
    - B11 seals up to 2 a play.
    - B12 base +3.
    - B15 +3 Chips per card discarded this fight.

    Result: far too easy (Rate 3 without Ledger cards 64.2%). Gravedigger is common and cheap.
16. **B15 +1 Chip per discard.**
    - Rate 3: 50.5% without Ledger cards; L1 L2 L3 +15.5, L4 L5 L6 +30.5.
    - Rate 0, competent: 64.0%.
17. **Rates → 110/130/150/180/210.**
    - Rate 0, competent: 57.5%.
    - Rate 3: 44.4% without Ledger cards; L1 L2 L3 +20.6, L4 L5 L6 +32.8.
    - From here the fixed audit plays sets of 3 and 4 pages (10,626 sets): clear rates there are mid-range, so margins are not squeezed against 0. Cards +6.9 to +34.4.
    - Over +25: L1, B14, L3.
    - Broken (7): L2 B11 B12 with any of six fourth pages; L4 B14 B15 B16.
18. **Changes:**
    - B11 one Seal a play again.
    - L2 sealed Cogs +8 (not 12).
    - B14 banks 3 (not 4).
    - L1 +5 (not 6).

    Result: L1 L2 L3 +18.6.
19. **L2 Cog cards +14 Chips.**
    - L1 L2 L3 +21.6.
    - Broken (2): L2 B11 B12 with L5 or B16.
    - L1 +27.6.
20. **B12** +1 per 3 sealed cards; **L1** +4.
    - L1 L2 L3 +19.7.
21. **L2 +15 Chips.**
    - At 2,000 runs: L1 L2 L3 +23.5, L4 L5 L6 +35.3.
22. **L6 ×1.45/×1.85.**
    - L4 L5 L6 +30.2. These are the numbers above.

## What the bot was taught

The builder bot plays and shops toward a plan read off its pages. For v4 it learned these:
- **Epitaph:** discarding Stone cards banks Mult, and its discard search counts that.
- **Debt:** with pages that pay in debt (L6, Blank Deed), it keeps 2 debt instead of repaying all of it.
- **Echo Glass:** it places Echo Glass just before its last page, and values it there.
- **Pages whose effect is not Settlement:** it gives a modest value to pages that make Embers, levels, Seals, discards or change a rule.

Its fast scorer is checked against the engine on every play of 300 random v4 runs.

What a bot cannot tell us is whether a combination is fun, or whether people find combinations it does not. That is the playtest.
