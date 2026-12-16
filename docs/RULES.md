English | [中文](RULES.zh-CN.md)

# Embers · Competition Edition Rules

- Version: v0.3 (draft rules; changes in Section 17)
- Date: 2026-12-10
- Maintainer: Akane / Akane-CN; this draft was written by Claude and is pending confirmation.
- Setting source: *Cinder Ledger* (余烬账本) GDD v0.1 (world, covenants, palette). The gameplay genre reference is deck-building with "poker hands + numeric scoring"; the names, cards, numbers and art are all original.
- Engine: a Rust rules core (`no_std` + `alloc`); the same code compiles to WebAssembly (browser, batch simulation) and RISC-V (on-chain verification).
- Every number in this document is an initial value and must be balanced through batch simulation (Section 15); bump the rules version number whenever a value changes.

## 0. Core concept

**Spend your own Fire to get through.** Fire (written E) is both life and currency: stoking makes you stronger immediately, buying cards at the Auction costs Fire, and when you cannot beat a Collector you can still use Fire to cover the shortfall. When your Fire run out, the run is extinguished.

The rules core only accepts actions and produces deterministic results; visuals and animations can never affect any settlement.

## 1. Glossary

| Term | Chinese | Meaning |
| --- | --- | --- |
| Fire (E) | 余火 | The only resource: both life and currency |
| Collector | 讨债人 | One fight; the general name for every opponent |
| Warden | 守窗人 | The last fight of each Night |
| Stoke | 添火 | Pay fire for +3 Mult on this play |
| Extra discard | 增弃 | Pay fire for +1 discard this fight (formerly Rake, 拨火) |
| Due | 账额 | Total Settlement required in this fight |
| Settlement | 清算值 | The score of one play = Chips × Mult |
| Chips / Mult | 筹码 / 倍率 | The two factors of Settlement |
| Night | 夜 | Three collections make one Night; the competition edition has three Nights |
| Ledger card | 账本卡 | A card held long-term on chain, each kind corresponding to one card token |
| Borrowed page | 借页 | A temporary card bought at the Auction during this run; gone after the run |
| Page slot | 页位 | Slots holding Ledger cards and Borrowed pages; 5 in total |
| Arcana | 秘术 | Single-use consumables |
| Seal | 印封 | An enhancement attached to a single playing card |
| Debt | 债务 | Fire owed from borrowing fire |
| Tape | 磁带 | The seed source plus every action; replays the whole run |

## 2. Structure of a run

1. **Start**: E = 20, Debt = 0. Choose up to 3 Ledger cards from your own on-chain Black Ledger and put them in Page slots (at most 1 of each kind). The deck is a standard 52 cards.
2. **Three Nights, three collections per Night**: Minor Collector → Major Collector → Warden, 9 fights in total (Section 8).
3. **After each fight** (except the 9th), enter the Midnight Auction (Section 11).
4. **End**:
   - Cleared: the 9th fight is finished;
   - Extinguished: you must pay Fire but cannot afford it and cannot borrow any more (Section 7.4);
   - Abandoned: the player ends the run voluntarily.

## 3. The deck

| Suit | Index | Covenant |
| --- | --- | --- |
| Star | 0 | Astral |
| Cog | 1 | Forge |
| Candle | 2 | Blood |
| Stone | 3 | Epitaph |

- Ranks 2–14: 2–10 are number cards, 11 Page, 12 Bishop, 13 King, 14 Origin.
- Chip value of each card: 2–10 equal their rank; Page, Bishop and King are 10; Origin is 11.
- Every card has a unique ID: the initial 52 cards are 0–51 (ordered by suit 0–3, then rank 2–14); cards added later are numbered sequentially after that.
- Each card carries at most one Seal (Section 10.3).

## 4. A fight

| Item | Base value |
| --- | --- |
| Hand size | 8 |
| Hands (plays) | 4 |
| Discards | 3 |
| Cards per play or discard | 1–5 |

1. Opening: shuffle every card of the deck that has not been removed into the draw pile (Section 12), then draw 8.
2. Each step the player does exactly one thing: play, discard, Stoke, Extra discard, Extra hand, or use an Arcana (Sections 7, 10).
3. After a play or discard, draw back up to 8 from the front of the shuffled draw pile; once the draw pile is empty, no more cards are drawn.
4. As soon as the accumulated Settlement ≥ Due, the fight ends immediately and counts as **passed**.
5. If all hands are used, or nothing is left to play (hand and draw pile both empty), and the fight is not passed: **Shortfall settlement**. With shortfall s = Due − accumulated Settlement, pay ⌈s × 30 / Due⌉ Fire (1 per 3⅓% short). If you can pay (including by borrowing fire), the fight counts as **Scraped through**: no fight reward and no Afterglow; if you cannot pay, you are Extinguished.
6. Hand positions are numbered 0–7 from left to right. Newly drawn cards go on the far right. When playing or discarding, the selected cards are processed in ascending position order.

## 5. Hand types

Only the cards that form the hand type are **scoring cards**; any other cards played with them do not score.

| Hand type | Condition | Scoring cards | Base Chips | Base Mult | Per level |
| --- | --- | --- | --- | --- | --- |
| High card | None of the hand types below | The 1 highest-ranked card (on a tie, the one further left) | 5 | 1 | +10 Chips, +1 Mult |
| Pair | 2 cards of the same rank | These 2 | 12 | 2 | +15, +1 |
| Two pair | Two pairs of different ranks | These 4 | 22 | 2 | +20, +1 |
| Three of a kind | 3 cards of the same rank | These 3 | 32 | 3 | +20, +2 |
| Straight | 5 cards of consecutive rank | All 5 | 36 | 4 | +30, +3 |
| Flush | 5 cards of the same suit | All 5 | 40 | 4 | +15, +2 |
| Full house | Three of a kind plus a pair | All 5 | 48 | 4 | +25, +2 |
| Four of a kind | 4 cards of the same rank | These 4 | 70 | 7 | +30, +3 |
| Straight flush | Both a Straight and a Flush | All 5 | 110 | 8 | +40, +4 |

- Take the highest hand type whose condition is met (the lower the row in the table, the higher the type).
- In a Straight, Origin can count as 1 (Origin-2-3-4-5) or as 14 (10-Page-Bishop-King-Origin), but straights cannot wrap around (King-Origin-2 does not count).
- Every hand type starts at level 1. At level L, Chips = base Chips + (L − 1) × Chips per level; Mult likewise.

## 6. Settlement order

Mult is stored internally as an integer in hundredths (Mult 4 is stored as 400). Chips, Mult and Settlement are all 64-bit unsigned integers that saturate at the maximum on overflow (saturating arithmetic). "+N Mult" means add N × 100; "×K Mult" means multiply by K (K stored in hundredths, e.g. ×1.5 is stored as 150), rounding the result down.

One play is computed in this order:

1. Determine the hand type T and the scoring cards.
2. Chips = Chips of T at its current level; Mult = Mult of T at its current level.
3. Stoke: +3 Mult for each Stoke made before this play.
4. For each scoring card, by position from left to right (a card that is "retriggered" runs this several times in a row):
   1. Chips + this card's chip value;
   2. this card's Seal takes effect;
   3. the cards in Page slots with timing "scoring card" take effect, from left to right.
5. The cards in Page slots with timing "play" take effect, from left to right.
6. Warden rules take effect at the timing they state.
7. Settlement = ⌊Chips × Mult / 100⌋, added to this fight's total.

## 7. Fire

### 7.1 Spending

| Action | When | Cost | Effect | Limit |
| --- | --- | --- | --- | --- |
| Stoke | Before a play | 2, 3, 4 E for the 1st, 2nd, 3rd Stoke of this play | +3 Mult for this play | 3 per play |
| Extra discard | During a fight | 3 E | +1 discard this fight | 2 per fight |
| Extra hand | During a fight | 5 E | +1 hand this fight | 1 per fight |
| Auction | At the Auction | See Section 11 | — | — |
| Shortfall settlement | Hands used up without passing | See Section 4 | — | — |

### 7.2 Income (only when passed; none when Scraped through)

| Source | Amount |
| --- | --- |
| Fight reward | Minor Collector 3, Major Collector 3, Warden 5 |
| Afterglow | +1 per remaining hand |
| Interest | After the two items above are settled, +1 per 10 E held, at most +3 |

### 7.3 Income from Seals

For Wax Seal cards see Section 10.3.

### 7.4 Borrowing fire and Debt

- Whenever a payment exceeds your current Fire, the difference is borrowed automatically: Fire becomes 0 and Debt increases by the difference. Debt after borrowing cannot exceed 15, otherwise the payment fails: if it was an action initiated by the player, that action is invalid; if it was a Shortfall settlement, you are Extinguished.
- At the start of each fight, if Debt > 0, Debt increases by ⌈Debt / 5⌉ (compound interest). Interest may take Debt above 15; any Debt of 10 or more uses the 10–15 row below.
- Effects of Debt (checked at the start of each fight):

| Debt | Effect |
| --- | --- |
| 1–4 | None |
| 5–9 | Due for this fight +10% |
| 10–15 | Due for this fight +25%; 1 random card of the opening hand is **Polluted** and has chip value 0 when scoring in this fight |

- At the Auction you can pay off 1 Debt for 1 E.
- If you clear the run while still in Debt, the reward drops one tier (Section 14).

## 8. Collectors and Due

| Night | Minor Collector | Major Collector | Warden |
| --- | --- | --- | --- |
| Night 1 | 300 | 500 | 700 · The Lighthouse Deacon |
| Night 2 | 1,200 | 1,800 | 2,400 · The Brass Councillor |
| Night 3 | 4,000 | 6,000 | 8,000 · The Midnight Inspector |

**Every power comes with a debt**: each Ledger card brought into the run raises every Due by 5% (applied before the Debt surcharge of Section 7.4; all percentages round down).

| Warden | Rule |
| --- | --- |
| The Lighthouse Deacon (灯塔执事) | Cards of the Stone suit have chip value 0 when scoring, but still count toward the hand type |
| The Brass Councillor (黄铜议员) | After each play and before drawing, the rightmost card in hand is discarded (does not use a discard and does not count as a discarded card for Ledger of the Dead) |
| The Midnight Inspector (午夜巡察官) | Every play must be exactly 5 cards (all cards in hand if fewer than 5); each Stoke costs 1 more |

## 9. Ledger cards (on-chain card tokens)

Each kind of Ledger card corresponds to one xUDT token; you can put it in a Page slot only if you hold at least 1 of that token at the start of the run (Section 14). The competition edition has 6 kinds:

| ID | Name | Covenant | Rarity | Timing | Effect |
| --- | --- | --- | --- | --- | --- |
| L1 | Star Chart Fragment (星图残页) | Astral | Common | Play | Straight, Flush or Straight flush: +12 Mult; any other hand: +1 Mult |
| L2 | Brass Gear (黄铜齿轮) | Forge | Common | Scoring card | Cog suit: +16 Chips |
| L3 | Vigil Candle (守夜血烛) | Blood | Common | Play | +1 Mult, plus +1 Mult per 3 Stokes so far this run |
| L4 | Ledger of the Dead (亡者账簿) | Epitaph | Rare | Play | +2 Chips per card discarded this fight |
| L5 | Mirrored Contract (镜中契约) | Mirror | Rare | Scoring card | The first scoring card is retriggered 1 extra time |
| L6 | The Nameless Leaf (空名之页) | Nameless | Legendary | Play | ×2 Mult; pay 2 E at the start of every fight (if it cannot be paid even by borrowing, the run is Extinguished) |

## 10. In-run cards

### 10.1 Borrowed pages (sold at the Auction, occupy a Page slot, gone after the run)

| ID | Name | Rarity | Price | Timing | Effect |
| --- | --- | --- | --- | --- | --- |
| B1 | Soot-Stained Folio (煤烟账页) | Common | 5 | Play | +3 Mult |
| B2 | Railway Timetable (列车时刻表) | Common | 5 | Play | Hand type is Two pair or Full house: +30 Chips |
| B3 | Pawn Ticket (典当票) | Common | 5 | Play | +2 Mult per discard remaining this fight |
| B4 | Fog City Star Chart (雾都星图) | Common | 6 | Scoring card | Star suit: +3 Mult |
| B5 | Candle Tears (烛泪) | Rare | 7 | Scoring card | Candle suit: ×1.15 Mult |
| B6 | Clockwork Eye (机械义眼) | Rare | 7 | Scoring card | Bishop or King: +15 Chips, +2 Mult |
| B7 | Graveyard Bell (墓园铃) | Rare | 7 | Play | When 5 cards are played: ×1.3 Mult |
| B8 | Midnight Deed (午夜契据) | Rare | 8 | Play | +1 Mult per 8 E currently held |

### 10.2 Arcana (single-use, at most 2 held at a time)

| ID | Name | Price | When usable | Effect |
| --- | --- | --- | --- | --- |
| A1 | Star Chart (星图) | 3 | Any time | Level up one chosen hand type by 1 |
| A2 | Turned Mark (改印) | 3 | During a fight | Change up to 2 cards in hand to a chosen suit |
| A3 | Pyre (焚页) | 3 | During a fight | Permanently remove up to 2 cards in hand from the deck; no cards are drawn to replace them |
| A4 | Echo (回响) | 4 | During a fight | Copy 1 card in hand (including its Seal) into the deck; the copy does not enter the draw pile this fight |
| A5 | Seal Forge (铸印) | 4 | During a fight | Give 1 card in hand a random Seal (replacing any existing one) |
| A6 | Writ of Discharge (清偿令) | 3 | Any time | Debt −3 (not below 0) |

### 10.3 Seals

| Seal | Effect |
| --- | --- |
| Ember Seal (余烬印) | +4 Mult when scoring |
| Copper Seal (铜铸印) | +30 Chips when scoring |
| Glass Seal (玻璃印) | ×1.5 Mult when scoring; after this Settlement, 1/4 chance to shatter and be removed from the deck |
| Wax Seal (蜡封) | Still in hand when the fight ends: +1 E per card (also paid on Scraped through) |

## 11. Midnight Auction

- Each visit generates 4 lots: 2 Borrowed pages and 2 Arcana. For each page, rarity is drawn as Common 70%, Rare 30%, then one of the four pages of that rarity uniformly; each Arcana is drawn uniformly from all six. Duplicates are allowed. All draws come from the "auction" random stream of Section 12, index = fight number (0–8) × 64 + rerolls so far in this visit.
- Reroll: 2 E; the price rises by 1 for each reroll within the same visit.
- Selling a Borrowed page refunds half its purchase price in Fire (rounded down). Ledger cards cannot be sold during a run.
- You can pay off Debt and reorder Page slots here.
- You cannot buy a Borrowed page when the Page slots are full, nor an Arcana when you already hold 2.

## 12. Randomness

- **Run seed** (32 bytes): the block hash of the block containing the run-opening transaction, concatenated with the out point of the run Cell, hashed with blake2b-256 (personalization `ckb-default-hash`).
- **Sub-streams**: seed = blake2b-256(run seed ‖ label ‖ index as 4 bytes little-endian). Labels: `shuffle` (index = fight number), `auction` (visit number, reroll number), `seal`, `glass`, `pollute`. Each sub-stream keeps its own counter and does not affect the others.
- **Generator**: xoshiro256**, with initial state the 32 bytes of the sub-stream seed split little-endian into 4 u64s.
- **Integer in [0, n)**: take x = next(), r = x mod n; if x − r > 2⁶⁴ − n, draw again, otherwise return r (rejection sampling, to avoid bias).
- **Shuffle**: Fisher–Yates, from the last position backward; position i is swapped with a random position in [0, i].
- **Probability checks**: a 1/4 chance means an integer drawn from [0, 4) equals 0.

## 13. Tape

Tape = header + action sequence, binary-encoded.

**Header**: rules version (1 byte), ruleset hash (32 bytes), run seed source (block hash 32 bytes + out point 36 bytes), starting Ledger cards (count 1 byte + a 1-byte ID each). For now the ruleset hash is BLAKE2b-256 of `embers-rules` followed by the version byte; it will become the hash of the content tables.

**Actions**:

| Code | Action | Parameters |
| --- | --- | --- |
| 0x01 | Play | Hand position mask (1 byte) |
| 0x02 | Discard | Hand position mask |
| 0x03 | Stoke | — |
| 0x04 | Extra discard | — |
| 0x05 | Extra hand | — |
| 0x06 | Use Arcana | Arcana slot, target mask, parameter (1 byte each) |
| 0x10 | Buy | Lot slot (1 byte) |
| 0x11 | Sell Borrowed page | Page slot (1 byte) |
| 0x12 | Reroll | — |
| 0x13 | Reorder Page slots | From, to (1 byte each) |
| 0x14 | Pay off Debt | Amount (1 byte) |
| 0x15 | Leave the Auction | — |
| 0x30 | Abandon | — |

- Any illegal action (wrong timing, cost not affordable and cannot borrow, parameter out of range) makes the whole tape **invalid**; it is not ignored.
- **Result**: status (Cleared, Extinguished, Abandoned), fights passed, remaining Fire, Debt, accumulated Settlement, final state hash (32 bytes). The same tape must produce exactly the same result in the browser, the simulator and on chain.

## 14. On-chain conventions (rules side)

- **Ledger card ownership**: for every Ledger card a run brings, the run-opening transaction must spend at least one of that card's tokens from the player's own lock (the tokens go back to the player in the same transaction).
- **The commission** is drawn from the run seed, not chosen: Common 70% (L1–L3), Rare 25% (L4–L5), Legendary 5% (L6). Nobody knows it before the block that commits the run Cell exists.
- **Reward tiers of the run commission** (paid by burning the result Cell; the mint lock mints exactly this):

| Result | Reward |
| --- | --- |
| Cleared with no Debt | The commission card |
| Cleared with Debt | One tier lower: Legendary → a Rare, Rare → a Common (picked by the first byte of the final state hash), Common → 3 Ash shards |
| Not cleared | 1 Ash shard per Night passed |

- **Same-seed duel** (`embers-duel`): A offers a stake (an amount of one Ledger card or of Ash shards), names the stake B must put up and the cards A brings; B accepts with the cards B brings. Both must hold the cards they bring. The seed is the block that commits the match and the match's out point, the same for both sides. Each player plays a whole run on it and commits `blake2b(lock hash ‖ salt ‖ tape)`; once both have committed (or the commit window is over and someone closes it), each reveals the salt and tape, and the script replays it. Ranking: whether the run was cleared, then accumulated Settlement, then remaining Fire. The winner takes both stakes; on a tie, or if nobody revealed, each stake is returned; if only one side revealed, that side wins. A duel has no commission.
- If the ruleset hash in the tape header does not match the one built into the verification script, verification fails immediately.
- **Cells**: the run cell and the result cell, their byte layouts and the checks of the `embers-run` type script are in [contracts/README.md](../contracts/README.md) and `engine/crates/embers-core/src/cells.rs`.

## 15. Balance and testing

**Simulation bots**: greedy (each step plays the hand with the highest Settlement, discards when it is weak); greedy with Stoke (Stokes when the gap is large); and the **competent bot**, greedy with Stoke that also buys Borrowed pages at the auction. The targets apply to the competent bot: a bot that ignores the auction uses only half of the game.

**Balance targets**:

| Metric | Target |
| --- | --- |
| Clear rate of the competent bot without Ledger cards | 40–60% |
| Clear-rate gain with 3 Ledger cards | +15–25 percentage points |
| Actions per run | 60–90 |
| Length of a run (human) | 15–20 minutes |

**Tests**:
- Golden tapes: the result of a fixed tape must stay byte-for-byte identical;
- Random action sequences: no crashes, and every illegal action makes the tape invalid;
- Three-way consistency: native, WebAssembly and RISC-V (CKB-VM) give exactly the same results on the same batch of tapes;
- On-chain cost: record the worst-case cycles.

**Results for v0.3** (`embers-sim`, 2,000 runs per row):

| Bot | Ledger cards | Clear rate |
| --- | --- | --- |
| competent | none | 52.0% |
| competent | L1 L2 L3 (commons) | 77.6% (+25.6) |
| competent | L4 L5 L6 (rare, legendary) | 79.8% (+27.8) |
| greedy | none | 0.0% |

One Ledger card alone adds +1 to +9 points for the competent bot. Limits of these numbers: the bots never use Arcana, never build around a suit or a hand type, and so undervalue cards such as Brass Gear and Mirrored Contract; in the last two fights more than half of the runs that get there scrape through by paying Fire. Human play testing has to confirm the curve.

**Not changed: the rules.** What follows measures v0.3 as it is. No rule was changed, so this document still describes the game as deployed.

**A build-aware bot.** `builder` ([engine README](../engine/README.md#the-builder-bot)) builds around its pages: it discards with care, levels hand types with Star Charts, uses every Arcana and plays the auction. It sees only what a player sees. At the rules' Dues it clears 99.1% of runs without Ledger cards; with three, 96.8% (L1 L2 L3) and 100.0% (L4 L5 L6), against the competent bot's 77.6% and 79.8%.

**Due sweep** (`DUE_PERCENT`: every Due at that percentage, a simulation-only knob):

| Due level | competent | builder |
| --- | --- | --- |
| 100% (the rules) | 52.9% | 99.1% |
| 150% | 2.2% | 79.0% |
| 175% | — | 46.3% |
| 200% | 0% | 19.6% |
| 250% | 0% | 0.9% |
| 300% | 0% | 0% |

**One Ledger card, builder, Dues at 175%:**

| Card | Clear rate | vs none (46.3%) |
| --- | --- | --- |
| L1 | 79.7% | +33.4 |
| L2 | 47.7% | +1.4 |
| L3 | 35.2% | −11.1 |
| L4 | 49.1% | +2.8 |
| L5 | 71.4% | +25.1 |
| L6 | 90.4% | +44.1 |

L4 L5 L6 together: 96.9%.

**Combination audits** (`embers-audit`, [engine/audits/README.md](../engine/audits/README.md)). Each set of Page cards is played with its pages fixed in the slots: the bot buys and sells no pages but may buy and use Arcana. A set is **broken** if the lower bound of its clear rate's 95% interval is above 95%, or if in Night 3 the median best play is over 10 Dues; a card is **dead** if it adds under 1 point of clear rate.

- **At the rules' Dues** (2,862 sets of 4 and 5 cards, both bots; [report](../reports/audit-current-pages.md)):
  - competent: no broken set; dead: B5. Value against an empty slot from L6 +58, B4 +34 and L1 +33 down to B3 +11 and B5 +0.1.
  - builder: 328 broken sets (most sets clear over 95%); dead: L3, B2, B8, B5.
- **At 175%** ([report](../reports/audit-current-pages-175.md)), builder, each card's value against an empty slot (a set with it versus the same set without it):

  | Card | Value |
  | --- | --- |
  | L6 | +49.4 |
  | L1 | +47.9 |
  | B4 | +19.7 |
  | B6 | +17.0 |
  | B3 | +15.0 |
  | B1 | +11.9 |
  | L5 | +11.0 |
  | B7 | +10.0 |
  | L2 | +8.6 |
  | L4 | +6.7 |
  | L3 | −0.6 |
  | B2 | −2.6 |
  | B8 | −4.5 |
  | B5 | −9.6 |

  - Dead: L3, B2, B8, B5. They do harm in a set: they take a slot and cost Fire for too little.
  - Best pairs: L5+B6 +13.9 and L5+B4 +12.6 (the retrigger multiplies the scoring-card pages, as designed), L1+B8 +11.0, L3+L6 +10.1, L1+L2 +9.9.
  - Worst pairs: L1+L6 −25.5, a ceiling effect rather than a conflict (either alone is already strong, and together they clear 94%); L2+L4 −11.3 (both add Chips).
  - Strongest sets: L1 L4 L6 B2 B7, L4 L5 L6 B6 B7 and L4 L6 B1 B6 B7 clear 100%. Weakest: B2 B5 B6 B7 B8 and similar clear 0%.
  - competent: everything is low; dead: B5.

**Conclusion.** At the rules' Dues a skilled player almost always clears. The targets above were set with the weak competent bot, and the gap between it and a skilled player is very large. A redesign of the mechanics (v4) is under review ([docs/design/v4.md](design/v4.md)); no rule has changed yet.

## 16. Not in the competition edition

From the GDD: the Clarity system, promotion and rituals, random events, chapters from Chapter 2 onward, and the dedicated mechanics of the remaining four covenants. Debt keeps only the basic version in Section 7.4.

## 17. Changes

**v0.2** (2026-12-10), from implementing the engine:
- A fight also ends, going to Shortfall settlement, when nothing is left to play (hand and draw pile both empty), so a run can never get stuck (Section 4).
- Cards are drawn from the front of the shuffled draw pile (Section 4).
- Debt interest may exceed 15 (Section 7.4).
- The Brass Councillor's forced discard does not count for Ledger of the Dead; the Midnight Inspector requires all cards in hand when fewer than 5 remain; failing to pay for The Nameless Leaf extinguishes the run; Pyre does not draw replacements (Sections 8, 9, 10).
- How the auction draws its lots and which random index it uses (Section 11).
- The Use Arcana action carries three parameter bytes; the interim ruleset hash (Section 13).

**On-chain conventions** (2026-12-11, no change to play): the commission is drawn from the run seed instead of being written by the player at opening; reward tiers spelled out; Ledger card ownership checked at opening (Section 14).

**Duels** (2026-12-12, no change to play): staked same-seed duels with commit and reveal, implemented on chain (Section 14).

**Terms** (2026-12-16, no change to play): the wording follows the game's glossary: the resource is Fire (formerly Embers), Rake is now Extra discard, and the last fight of a Night is the Warden. The tape still encodes 0x03 Stoke and 0x04 Extra discard as before.

**v0.3** (2026-12-10), balance from simulation:
- Start with 20 Fire (was 25); fight rewards 3 / 3 / 5 (was 3 / 4 / 6); Shortfall settlement costs ⌈s × 30 / Due⌉ (was × 20).
- Dues: 300 / 500 / 700, 1,200 / 1,800 / 2,400, 4,000 / 6,000 / 8,000.
- New: each Ledger card brought into a run raises every Due by 5% (Section 8).
- Ledger cards: Star Chart Fragment +12 Mult on Straight, Flush or Straight flush and +1 on any other hand; Brass Gear +16 Chips; Vigil Candle +1 Mult plus +1 per 3 Stokes; Ledger of the Dead +2 Chips per discarded card; The Nameless Leaf pays 2 E per fight instead of 1 E per play.
- Borrowed pages: prices +1; Soot-Stained Folio +3 Mult; Candle Tears ×1.15; Graveyard Bell ×1.3; Midnight Deed +1 Mult per 8 E.

