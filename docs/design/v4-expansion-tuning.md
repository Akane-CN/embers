English | [中文](v4-expansion-tuning.zh-CN.md)

# Rules v4, expansion: tuning record

The numbers of the [expansion](v4-expansion.md) as the measurements settled them, and every change on the way. It continues the [v4 tuning record](v4-tuning.md): the expansion moved some v4 numbers too (the Rates, L6, a few Borrowed pages), and where they differ this file is current. Names are placeholders.

How it was measured:
- **With shopping** (G1, G3 for two pages, G6–G11): `embers-gates N` ([source](../../engine/crates/embers-sim/src/bin/embers-gates.rs)) prints every gate that needs whole runs. The builder plays unless a row says otherwise.
- **Fixed sets** (G2–G5, G12, and G9's "no broken set with a legendary page"): the combination audit.
  - [`engine/audits/x-r3.toml`](../../engine/audits/x-r3.toml): every set of 3–4 of the 36 pages, Rate 3.
  - `x-r0-top5.toml` and `x-r4-top5.toml`: every 5-page set of the 16 strongest pages, at Rates 0 and 4.
  - `x-r3-legendary.toml`: each legendary page with the strongest pages.

  The set's pages arrive one per auction, paid for, and the bot buys no other page.
- Clear rates are percent of runs; "+n" is points of clear rate. 1,000 runs a row move a rate by about ±1.5 points, 1,500 by about ±1.3.

## The result

### The gates

Gates with shopping at 1,500 runs (`embers-gates 1500`); fixed sets from the audits.

| Gate | Asks | Result |
|---|---|---|
| G1 | Rate 0, competent: 40–60%. Rate 3, builder, no Ledger card: 40–55% | 48.8%; 41.8% |
| G2 | No broken set at any Rate; Night 3 median best play ≤ 3 Dues | Rate 0: 0 broken, highest median 2.36 Dues. Rate 3: 0, 2.05. Rate 4: 0, 0.90 |
| G3 | Every page +3 to +25 against an empty slot | +3.6 (Rivet Ledger) to +23.4 (L3); Knife +19.1 and Broker +13.8 with shopping |
| G4 | A pair ≥ +5 in each covenant | Astral B9+B18 +20.4, Forge L2+B11 +18.5, Blood L3+B13 +18.6, Epitaph L4+B15 +20.9, Mirror L5+B6 +11.8, Nameless L6+B22 +14.1 |
| G5 | At least 4 cross-covenant pairs ≥ +3 | 63; the strongest B16+B17 +25.8, B19+B4 +19.7, B4+L5 +15.5 |
| G6 | Rate 3: three Ledger cards +20 to +35 against none | L1 L2 L3 +22.8; L4 L5 L6 +26.0 |
| G7 | Last Stand won 25–45%; Rate 3 clears at most +5 with it | competent 29.6% (1,122 of 3,792); +2.0 |
| G8 | Rival: Warden fights 5–15 points harder; the worst single curse leaves ≥ 30% of its fights cleared | +9.6 (83.2% → 73.6%); 58.9% (Candle Stub's curse) |
| G9 | An edition at most +8; a legendary page alone +10 to +35; no broken set with a legendary page at Rate 3 | Gilt +5.0, Holographic +7.0, Illuminated +5.9, Blank +4.6; Full Folio +22.8, Endless Night +27.9, Book Burning +25.5, Old Creditor +11.7, Stars Aligned +27.7; 0 broken sets |
| G10 | Rate 0: median fight reached 11–13; most ≤ 20 | 11; 15 |
| G11 | Each ledger within ±10 of Standard at Rate 3 | Two-Ink +9.3, Copper-Bound −1.5, Red Ink −2.7, Astrolabe −0.3 |
| G12 | G3–G5 hold over all 36 pages | Yes: G3–G5 above are over all 36 |

The reports: [Rate 3](../../reports/audit-x-r3.md), [Rate 0](../../reports/audit-x-r0-top5.md), [Rate 4](../../reports/audit-x-r4-top5.md), [legendary pages](../../reports/audit-x-r3-legendary.md).

### The Rates

| Rate | Due | Also |
|---|---|---|
| 0 | 100% | — |
| 1 | 130% | — |
| 2 | 150% | one discard fewer each fight |
| 3 | 172% | one discard fewer; interest a third of the debt |
| 4 | 225% | one discard fewer; interest a third; each Stoke costs 1 Fire more |

Rate 0 was 110% in v4; with the expansion the competent bot cleared 44.8% there, near the bottom of G1. Rate 3 is below v4's 180% because the auction now draws from 30 Borrowed pages, and a shopping player meets the best ones less often (step 11). Rate 4 is above v4's 210% because the expansion's best sets, once built, are much stronger than v4's (steps 11 and 13).

### The pages

Resonance stays 25%. Prices are in Fire; a page sells for half.

Changed from v4:

| Page | Was (v4) | Now |
|---|---|---|
| L1 Star Chart Fragment | Straight, Flush or Straight flush +4 Mult | +3 |
| L2 Brass Gear | Cog cards +15 Chips | +16 |
| L3 Vigil Candle | each Stoke +4 Mult more | +5 (+8 in all) |
| L4 Ledger of the Dead | +1 Mult per 4 discards | per 3 |
| L6 The Nameless Leaf | ×1.45, ×1.85 in debt | ×1.5, ×1.8 |
| B2 Railway Timetable | +20 Chips and a discard | +30 Chips |
| B8 Midnight Deed | +1 Mult per 5 Fire held | per 4 |
| B11 Bellows | a Copper Seal | also +1 Mult |
| B12 Rivet Ledger | +3 Mult, and +1 per 3 sealed cards | +2, and per 4 |
| B13 Fire Pump | at most 4 Fire a fight; Stokes +3 Mult more | at most 8; +5 |
| B15 Gravedigger | +1 Chip per card discarded | also +3 Chips |

The expansion's pages:

| Page | Covenant | What it does | Price |
|---|---|---|---|
| B18 Torn Star Atlas | Astral | Flushes and Straights need only 4 cards | 7 |
| B19 Twin Ledger | Mirror | Candles count as Stars in hands; Star and Candle cards +1 Mult (at most 2 a play) | 7 |
| B20 Every Line Counts | Forge | Every played card scores; each scoring card +1 Mult (at most 2 a play) | 8 |
| B21 Skipped Page | bridge | A Straight may skip one rank, once | 6 |
| B22 Compound Book | Nameless | Each Two pair played: +1 Mult for the rest of the run | 6 |
| B23 Candle Stub | Blood | +8 Mult; −1 at the start of each fight; burns out at 0 | 5 |
| B24 Debtors' List | Epitaph | ×1 Mult, ×0.3 more for each Warden cleared while held | 8 |
| B25 Borrowed Flame | Blood | ×2 Mult; 1 in 6 that it goes out after each fight | 7 |
| B26 Promissory Note | Nameless | Sell value +2 Fire each fight; +2 Mult for every 3 fights held | 4 |
| B27 Sacrificial Knife | Epitaph | Each fight, destroys the Borrowed page to its right and gains Mult equal to 3× its sell value | 8 |
| B28 Held Back | Mirror | Each Bishop or King held in hand: ×1.3 Mult | 7 |
| B29 Final Notice | Nameless | The fight's last hand: ×3 Mult | 6 |
| B30 Broker | bridge | +1.5 Mult for each auction reroll while held | 5 |

Legendary pages (from the Soul Fragment, price 10):

| Page | What it does |
|---|---|
| X1 Full Folio | +1 Page slot and +1 hand each fight |
| X2 Endless Night | The fight's first play scores every scoring card once more |
| X3 Book Burning | Every scoring card +1 Chip for each 6 cards discarded this run |
| X4 Old Creditor | ×(1 + debt ÷ 5) Mult; debt limit +5 |
| X5 Stars Aligned | Every hand type counts 1 level higher; 1 Fire at the start of every fight |

### Ledgers, editions, the rest

| Ledger | Starts with | Dues |
|---|---|---|
| Standard | 52 cards | 100% |
| Two-Ink | Star and Cog only, every rank twice in each | 170% |
| Copper-Bound | 40 cards (no 2–4), every Cog with a Copper Seal | 175% |
| Red Ink | 5 debt and 22 Fire; debt limit +10 | 100% |
| Astrolabe | Straight and Flush at level 2; Pair and High card cannot level | 125% |

- **Editions:** Gilt +5 Chips, Holographic +1 Mult, Illuminated ×1.1 Mult, Blank +1 Page slot. They add 2, 3, 5 and 5 Fire to a page's price.
- **Endless nights:** each Due ×1.7 the last.
- **Debt limit** 15, as in v4.
- **A Extra discard** costs at least 1 Fire, however many pages lower it (new: step 17).

## Reading the gates

Three gates are read more narrowly than written. The text of [section 8](v4-expansion.md#8-new-gates) is unchanged.

- **G7, Last Stand: "when the builder takes it, it succeeds 25–45%".** The builder stands when its best play in hand already meets the Due, or comes within about 70% of it and it can pay a doubled Shortfall, so it wins about 97% of the stands it takes. That says nothing about the mechanic. The gate is read on the competent bot, which stands every time it may: that is the mechanic's own odds. The builder's figure is shown but not gated.
- **G9, editions: "at most 8 points".** Measured first on Soot-Stained Folio, an edition looked worth 20 points. It was not the edition: the Folio is a weak page the bot would sell, and the edition made it keep the page. Now the edition rides on four pages the bot keeps anyway (B4, B6, B8, B12), and the gate reads the mean.
- **The rival in the fixed-set audit.** A fixed set cannot buy pages to keep them from the rival, so every Warden fight carried three curses. That pulled down every page that only works late. The audit now plays without the rival (`features_off = ["rival"]`); the rival is gated with shopping, in G8.
- **Sacrificial Knife and Broker in G3.** In a fixed set, the Knife has only the set's own pages to eat, and Broker grows only when the bot rerolls for nothing it may buy. Both are measured with shopping instead: given at the start of a run, against none.

## Every change

Each step gives the change, then what the next measurement showed. Gate runs were 400 a row until E5, then 1,000–1,500.

0. **The design's numbers.**
   - G1: Rate 0, competent 44.8%; Rate 3, builder 56.2%.
   - G6: L1 L2 L3 +22.5, L4 L5 L6 +19.5.
   - G7: the builder won 93% of the stands it took.
   - G8: Warden fights 8.4 points harder with the rival; the worst curse left 66% of its fights cleared.
   - G9: legendary pages +2.5 (Full Folio), +19, +19, +8, +39 (Stars Aligned). Editions on a page: Gilt +20, Holographic +20, Illuminated +17.
   - G10: median 12 fights, most 21.
   - G11: Two-Ink +38, Copper-Bound +43, Red Ink −25, Astrolabe +16.
1. **Changes:**
   - editions Gilt +15 Chips, Holographic +3 Mult, Illuminated ×1.2;
   - Full Folio +2 slots; Old Creditor's debt ÷ 3; Stars Aligned +1 level;
   - endless Dues ×1.7 a fight; Rate 3 186%;
   - Copper-Bound seals only Cogs; Red Ink 4 debt and 25 Fire; Astrolabe raises only Straight and Flush; Two-Ink's Dues 130%.

   G7 was re-read here (see above): the competent bot, standing every time, won 28.9%.
2. **Changes:**
   - Rate 0 104%;
   - editions +8 Chips, +2 Mult, ×1.15;
   - Full Folio +1 slot and +1 hand (a new rule word, `hands`);
   - a ledger raises the Dues by its own table: Two-Ink 155%, Copper-Bound 150%, Astrolabe 120%.
3. **Editions** +5 Chips, +1 Mult, ×1.1; **Two-Ink and Copper-Bound** 175%; **Rate 0** 100%.
4. **Changes:**
   - Stars Aligned with 2 Fire upkeep: +7.1, too weak, so 1 Fire;
   - Two-Ink 185%;
   - the edition gate re-read (see above).

   Every gate with shopping passed.
5. **The first fixed-set audit** of the 36 pages (Rate 3, with the rival, 56 minutes):
   - 5 broken sets, all with Candle Stub. Candle Stub +35.9, Borrowed Flame +19.8.
   - Many pages near 0: the bot did not yet play the new hand shapes.

   **The bot** learned them (see below). **Changes:**
   - Candle Stub +10 Mult, −1 a fight;
   - Borrowed Flame ×2;
   - Promissory Note also +1 Mult for each fight held;
   - Final Notice ×3; Broker +2 a reroll;
   - Midnight Deed per 4 Fire; Ember Pump +4 per Stoke; Debtors' List ×0.5 per Warden.
6. **L6** ×1.5, ×1.9 in debt; **Two-Ink** 170%; **Astrolabe** 125%; **Red Ink** 5 debt and 22 Fire.
   - At 1,500 runs every gate with shopping passed.
   - The second audit (with the rival, 58 minutes): 3 broken sets, each with Twin Ledger and Astral flushes. Skipped Page +17.0, Twin Ledger +16.6, Candle Stub +16.1. Fifteen pages under +3.
7. **Changes:**
   - the audit without the rival (see above);
   - Twin Ledger pairs only Candle with Star;
   - Sacrificial Knife gains three times the sell value;
   - Held Back ×1.5.

   The third audit (without the rival, 64 minutes):
   - 14 broken sets: Skipped Page with Orrery and L1 (6); Twin Ledger with Fog City Star Chart (5); Debtors' List with L6 and Soot-Stained Folio (2); one with Candle Stub.
   - Skipped Page +28.5 and Candle Stub +25.8, over the top.
   - Under +3: Every Line Counts −4.7, Broker −1.5, Sacrificial Knife +1.0, Bellows +1.5, Ember Pump +1.8, Railway Timetable +1.9, Held Back +2.2, Gravedigger +2.7.
8. **Changes:**
   - **Skipped Page:** a Straight may skip one rank, once (it skipped any number).
   - **Twin Ledger:** Candles count as Stars in hands only; other pages' suit conditions read the printed suit. It gets its own +1 Mult for each Star or Candle card scored.
   - **Candle Stub** +9 Mult; **Debtors' List** ×0.4 per Warden.
   - **Every Line Counts:** each scoring card also +1 Mult.
   - **Held Back:** each Bishop or King held ×1.4.
   - **Railway Timetable** +30 Chips; **Bellows** seals up to 2 a play; **Ember Pump** at most 6 Fire a fight; **Gravedigger** +2 Chips per card discarded.
   - **The bot** rerolls while it holds Broker and a reroll is cheap.

   The fourth audit (76 minutes):
   - Skipped Page fell to +14.3 and its broken sets went. Every page but three is now over +3.
   - 24 broken sets. Every Line Counts is in 17 of them and is now the strongest page, +29.8: +1 Mult for each of five scoring cards was too much.
   - The other broken sets came back from v4's own tuning: L2 B11 B12 B16 and L4 B14 B15 B16. Those were removed in v4 by limiting Bellows to one Seal a play (v4 step 18) and Gravedigger to +1 Chip per discard (step 16). The two buffs above undid exactly that.
   - Under +3: Ember Pump +2.6, Broker +2.2, Sacrificial Knife +0.6 (the last two are measured with shopping).
9. **Changes:**
   - **Every Line Counts:** +1 Mult per scoring card, at most 3 a play.
   - **Bellows** back to one Seal a play, and +2 Mult; **Gravedigger** back to +1 Chip per discard, and +15 Chips. A flat number feeds no combination.
   - **Ember Pump** at most 8 Fire a fight.

   The fifth audit (72 minutes):
   - 9 broken sets, down from 24. Every Line Counts fell to +13.2.
   - The flat buffs went too far the other way. Bellows rose from +1.5 to +17.5 and is in 5 of the 9 (L2 + Bellows and Bellows + Rivet Ledger each +20.6 together). Gravedigger rose from +2.7 to +16.2, and L4 B14 B15 B16 came back through Echo Glass copying it.
   - Held Back is in 3 (L2 B16 B20 B28, L3 B15 B16 B28, L5 B4 B19 B28): with Echo Glass it is ×1.96 for each court held.
   - Candle Stub +25.5, just over the +25 cap.
   - Under +3: Broker +2.1, Sacrificial Knife +1.1 (both judged with shopping, in G3). Ember Pump +3.3.
10. **Changes:**
   - **Bellows** +1 Mult; **Gravedigger** +10 Chips.
   - **Held Back** ×1.3 for each court held.
   - **Candle Stub** +8 Mult.

   The sixth audit (72 minutes):
   - 2 broken sets, both v4's old Forge engine: L2 B11 B12 with Echo Glass (98.5%) or Every Line Counts (100%). Night 3 median best plays are low (68–73% of a Due); the sets are broken on clear rate alone.
   - Every page is between +4.2 and +22.7, except Ember Pump +2.7 (and Broker +1.8, Sacrificial Knife +1.2, judged with shopping).
11. **Changes:**
   - **Rivet Ledger** +1 Mult for every 4 sealed cards (not 3). It is the multiplier of the seal engine; alone it stays about the same.
   - **Ember Pump:** each Stoke +5 Mult more (not +4).

   The seventh audit (78 minutes): **0 broken sets.** Every page adds +4.4 (Held Back) to +22.9 (Twin Ledger) against an empty slot; Ember Pump rose to +6.3. The strongest set, L1 B9 B18 B19, clears 98.0% (95.0–99.2): on the line, not over it.

   The other measurements, on the same numbers:
   - **Rate 0** (every 5-page set of the 16 strongest pages, in place from the first fight): 0 broken, highest Night 3 median 2.4 Dues.
   - **Rate 4** (the same sets, one per auction): 25 broken, all of them with L6, 17 with Promissory Note. The expansion's best pages are much stronger than v4's, and Rate 4's Due (210%) was only 13% above Rate 3's.
   - **Legendary pages:** 112 broken sets. 108 hold Old Creditor: a fixed set pays for its pages and runs in debt, and ×(1 + debt ÷ 3) on a debt limit of 25 is ×9. It added +64.3 to a set. The other 4 hold Book Burning, all near the line (98.5–100%).
   - **Gates, 1,500 runs:** Rate 3 with no Ledger card fell to 36.1% (G1 wants 40–55): the shopping bot now meets weaker pages than at step 7. Ledger cards add +17.9 and +18.8 (G6 wants +20). Sacrificial Knife, given at the start, adds +59.4.
12. **Changes:**
   - **Rates** 100/130/150/**172**/**225**%: Rate 3 down for G1, Rate 4 up for its broken sets.
   - **Old Creditor** ×(1 + debt ÷ 5), debt limit +5; **Book Burning** +1 Chip per 6 discards.
   - **Sacrificial Knife** at ×1 its prey's sell value.

   Gates: G1 46.9%. The Knife fell to −25.0, and back at ×3, to −38.7: the bot was the problem, not the number. It never kept its pages from the Knife's right, so the Knife ate whatever the bot had bought, good pages first.
13. **The bot** keeps the Knife last, with nothing to eat, and feeds it only once every slot is full: then the cheapest common page (price at most 5) goes to its right. The Knife is back at ×3: **+17.1**.
   - **Broker** +1.5 Mult per reroll (not +2): it was +25.7, just over the cap; now +16.1.
   - G6 stayed at +18.5 for both trios. A higher resonance (35%) moved it by under 2 points. The cause is the slots: three Ledger cards leave two, and the pages they push out are now stronger. So the Ledger cards themselves went up: **L2** Cog cards +18 Chips (not +15), **L3** each Stoke +5 Mult more (not +4), **L4** +1 Mult per 3 discards (not 4). G6: +27.5 and +25.1.

   Every gate with shopping now passes (table above).

   The fixed-set audits on these numbers:
   - **Rate 3** (74 minutes): 30 broken sets. Rate 3's Due went down 7.5% and three Ledger cards went up, and the strongest sets crossed the line. L2 is in 14, L6 in 10; Debtors' List, L4, Gravedigger and Promissory Note in 9 each. Four pages were over the +25 cap against an empty slot: Twin Ledger +29.6, L2 +27.5, L6 +27.0, L3 +26.1.
   - **Legendary pages:** 18 broken sets, 4 of them with no legendary page (sets the Rate 3 audit found too). Of the 14 with one: Book Burning 8, each with Promissory Note or Twin Ledger; Endless Night 4, each with Twin Ledger and Fog City Star Chart; Old Creditor 1 (it was in 108); Stars Aligned 1.
   - **Rate 4:** 26 broken sets. L6 is in 25, Gravedigger in 14, Promissory Note in 12.
14. **Changes**, each aimed at the pages in the most broken sets:
   - **L2** Cog cards +16 Chips (not +18);
   - **L6** ×1.8 in debt (not ×1.9). ×1.4 out of debt was tried: it cost the L4 L5 L6 trio 9 points of G6 (+14.4). Mirrored Contract scoring two cards again, to make up for it, overshot (+36.1). So L6 stays ×1.5 out of debt;
   - **Twin Ledger** its +1 Mult at most 2 a play;
   - **Promissory Note** +2 Mult for every 3 fights held (not +1 for each);
   - **Gravedigger** +5 Chips (not +10);
   - **Debtors' List** ×0.35 for each Warden (not ×0.4).

   Gates at 1,500 runs: every one passes. G1 44.7%; G6 +24.3 and +23.6.

   The fixed-set audits on these numbers:
   - **Rate 3** (75 minutes): 7 broken sets, down from 30. Three are Astral: L1, Orrery and Torn Star Atlas with Fog City Star Chart, Star Annotations or Twin Ledger. Two hold Debtors' List (L2 L3 B1 B24, L3 L4 B15 B24). Two are v4's old engines: L2 B11 B12 with Every Line Counts, and L4 B14 B15 B16 (Echo Glass copying Gravedigger). Every one clears 98.5–99.5%, on the line, and no Night 3 median best play reaches 1.2 Dues. Every page is now under +25.
   - **Legendary pages:** 0 broken sets.
   - **Rate 4:** 0 broken sets.
15. **Changes**, one small cut for each group:
   - **L1** Straight, Flush or Straight flush +3 Mult (not +4);
   - **Debtors' List** ×0.3 for each Warden (not ×0.35);
   - **Every Line Counts** its +1 Mult at most 2 a play (not 3);
   - **Gravedigger** +3 Chips (not +5).

   Gates at 1,500 runs: every one passes. G1 42.9%; G6 +21.7 and +25.1.

   The fixed-set audits on these numbers:
   - **Rate 3** (72 minutes): 2 broken sets, v4's two old engines: L2 B11 B12 B20 (99.0%) and L4 B14 B15 B16 (99.5%). The other five of step 14 fell under the line.
   - **Legendary pages:** 0 broken sets. **Rate 4:** 0.
16. **Changes**, one for each engine:
   - **Rivet Ledger** +2 Mult (not +3), still +1 for every 4 sealed cards;
   - **Epitaph** each Stone card discarded banks +2 Mult (not +3).

   A check over the 13 pages of step 15's strongest sets (1,001 sets, about a minute): L2 B11 B12 B20 fell to 97.0%. L4 B14 B15 B16 stayed at 99.0% (96.4–99.7). It was not Epitaph.
17. **A rule:** an Extra discard costs at least 1 Fire. Echo Glass copying Gravedigger lowers the Extra discard's cost twice, from 3 to 0, and allows four a fight: four free Extra discards a fight was the engine. With one Gravedigger nothing changes (it costs 1). The same check: 0 broken sets, and L4 B14 B15 B16 is no longer among the ten strongest.

   Gates at 1,500 runs: every one passes. G1 41.8%; G6 +22.7 and +26.0.

   The Rate 3 audit on these numbers (91 minutes): 0 broken sets. But Epitaph fell to +2.3 against an empty slot, under G3's +3, and the check had shown that its cut did nothing.
18. **Epitaph** back to +3 Mult a Stone. The same check: still 0 broken sets.

   Gates at 1,500 runs: every one passes (table above). G1 41.8%; G6 +22.8 and +26.0.

   The fixed-set audits on the final numbers (the reports linked above):
   - **Rate 3** (70 minutes): 0 broken sets; the highest Night 3 median best play is 2.05 Dues. Every page is +3.6 (Rivet Ledger) to +23.4 (L3) against an empty slot, except the Knife and Broker, measured with shopping (G3). Each covenant has a pair of at least +11.8, and 63 cross-covenant pairs are +3 or more.
   - **Rate 0**, every set of five of the 16 strongest pages (63 minutes): 0 broken sets; the highest Night 3 median 2.36 Dues.
   - **Rate 4**, the same sets: 0 broken; at most 0.90 Dues.
   - **Legendary pages** with the 16 strongest: 0 broken; at most 1.10 Dues.

   None of the 16 strongest pages changed in steps 16–18, but a set's runs still moved by up to half a point: a set plays against the whole page list through the auction. So all four audits were run again on the final numbers.

## What the bot was taught

For the expansion, the builder learned:
- **The new hands.** Its list of plays worth trying follows the hand rules in the slots: 4-card Flushes and Straights, Candles as Stars, Straights with a skip, and five cards when every played card scores. It scores them with the engine's own evaluator (`evaluate_mask`), which allocates nothing; a gate run of 600 games went from 8 minutes to 1.
- **Counters and editions.** Its scorer reads each slot's counter and edition, the held cards, the first play's retrigger and the extra levels, as the engine does.
- **Choices.** It takes packs, picks from them, uses the Soul Fragment, and takes a Last Stand when its best play in hand meets the Due, or comes close and it can afford a doubled Shortfall.
- **Broker.** It rerolls while it holds Broker and a reroll costs at most 3 Fire.
- **Sacrificial Knife.** It keeps the Knife in the last slot with nothing at its right. Once every slot is full, it puts the cheapest common page (price at most 5) there to be eaten. Before it learned this, the Knife ate whatever page the bot had bought last.

Its scorer is still checked against the engine on every play of 300 random runs.
