//! Rules v4 (docs/design/v4.md): every new word of the defs vocabulary, the Rates, the tape's Rate byte, and the
//! scoring path the bots use (`Run::score_cards`) against what a play does.

use alloc::vec;
use alloc::vec::Vec;

use crate::cards::*;
use crate::content::*;
use crate::rng::Rng;
use crate::ruleset::{ruleset, RULES_V3, RULES_V4};
use crate::run::*;
use crate::tape::*;

// Page ids of rules v4.
const L1: u8 = 0;
const L2: u8 = 1;
const L3: u8 = 2;
const L5: u8 = 4;
const L6: u8 = 5;
const B1: u8 = 6;
const B2: u8 = 7;
const B4: u8 = 9;
const B5: u8 = 10;
const B6: u8 = 11;
const ORRERY: u8 = 14;
const ANNOTATIONS: u8 = 15;
const BELLOWS: u8 = 16;
const RIVETS: u8 = 17;
const PUMP: u8 = 18;
const EPITAPH: u8 = 19;
const GRAVEDIGGER: u8 = 20;
const ECHO: u8 = 21;
const DEED: u8 = 22;

const STAR: u8 = 0;
const COG: u8 = 1;
const CANDLE: u8 = 2;
const STONE: u8 = 3;

/// A v4 run at `rate` with these pages in its slots and exactly `cards` (suit, rank) in hand.
fn v4(rate: u8, pages: &[u8], cards: &[(u8, u8)]) -> Run {
    let mut run = Run::with_rules([1u8; 32], &[], true, &RULES_V4, rate).unwrap();
    run.pages = pages.to_vec();
    set_hand(&mut run, cards);
    run
}

fn set_hand(run: &mut Run, cards: &[(u8, u8)]) {
    run.hand = cards
        .iter()
        .map(|&(s, r)| run.deck.iter().find(|c| c.suit == s && c.rank == r).unwrap().id)
        .collect();
    run.take_events();
}

fn cards_of(run: &Run, mask: u8) -> Vec<Card> {
    (0..run.hand.len()).filter(|i| mask & (1 << i) != 0).map(|i| *run.card(run.hand[i]).unwrap()).collect()
}

/// What playing `mask` settles, by `score_cards`, and (checked equal) by playing it.
fn settle(run: &Run, mask: u8) -> u64 {
    let s = run.score_cards(&cards_of(run, mask)).settlement;
    let mut trial = run.clone();
    let before = trial.total_settlement;
    trial.apply(Action::Play(mask)).unwrap();
    assert_eq!(trial.total_settlement - before, s, "score_cards and play disagree");
    s
}

/// A pair of 7s (Star and Cog) and a Candle 3: 12 + 7 + 7 = 26 Chips × 2 Mult = 52.
const PAIR: [(u8, u8); 3] = [(STAR, 7), (COG, 7), (CANDLE, 3)];
const PAIR_MASK: u8 = 0b011;

#[test]
fn a_plain_pair_scores_as_in_v3() {
    assert_eq!(settle(&v4(0, &[], &PAIR), PAIR_MASK), 52);
}

#[test]
fn resonance_raises_a_ledger_card_by_a_quarter_per_covenant_page() {
    // Brass Gear: the Cog 7 +16 Chips → 42 × 2. With Rivet Ledger (Forge) beside it: +20.
    assert_eq!(settle(&v4(0, &[L2], &PAIR), PAIR_MASK), 84);
    // (Rivet Ledger adds its own +2 Mult.)
    assert_eq!(settle(&v4(0, &[L2, RIVETS], &PAIR), PAIR_MASK), (26 + 20) * 4);
    // A ×Mult: what it adds above ×1 grows. Nameless Leaf ×1.5 with Blank Deed (Nameless, no debt: +0) → ×1.62.
    assert_eq!(settle(&v4(0, &[L6], &PAIR), PAIR_MASK), 26 * 300 / 100);
    assert_eq!(settle(&v4(0, &[L6, DEED], &PAIR), PAIR_MASK), 26 * 324 / 100);
}

#[test]
fn vigil_candle_makes_each_stoke_worth_more() {
    let mut run = v4(0, &[L3], &PAIR);
    run.embers = 20;
    // Stokes cost 1 Ember less.
    assert_eq!(run.stoke_cost() + 1, v4(0, &[], &PAIR).stoke_cost());
    let hand = run.hand.clone();
    run.apply(Action::Stoke).unwrap();
    run.hand = hand;
    // 2 + (3 + 5) Mult.
    assert_eq!(settle(&run, PAIR_MASK), 26 * 10);
}

#[test]
fn mirrored_contract_retriggers_one_more_card_per_mirror_page() {
    // The first scoring card (Star 7) scores again: 33 × 2.
    assert_eq!(settle(&v4(0, &[L5], &PAIR), PAIR_MASK), 66);
    // One more card for every two other Mirror pages: Clockwork Eye alone (no courts here) adds none; with an Echo
    // Glass copying it, both 7s score again.
    assert_eq!(settle(&v4(0, &[L5, B6], &PAIR), PAIR_MASK), 66);
    assert_eq!(settle(&v4(0, &[L5, ECHO, B6], &PAIR), PAIR_MASK), 80);
}

#[test]
fn nameless_leaf_multiplies_more_in_debt() {
    let mut run = v4(0, &[L6], &PAIR);
    assert_eq!(settle(&run, PAIR_MASK), 26 * 300 / 100);
    run.debt = 1;
    assert_eq!(settle(&run, PAIR_MASK), 26 * 360 / 100);
}

#[test]
fn soot_folio_counts_covenants_and_bellows_seals_one_cog() {
    // No covenant: +0. Gravedigger (Epitaph) and Bellows (Forge): +4 Mult; Bellows +1 Mult more, Gravedigger +3 Chips.
    assert_eq!(settle(&v4(0, &[B1], &PAIR), PAIR_MASK), 52);
    let run = v4(0, &[B1, GRAVEDIGGER, BELLOWS], &PAIR);
    assert_eq!(settle(&run, PAIR_MASK), (26 + 3) * 7);
    // Bellows: the Cog 7 is sealed, from the next play on.
    let cog7 = run.hand[1];
    assert_eq!(run.score_cards(&cards_of(&run, PAIR_MASK)).seals, vec![(cog7, SEAL_BRASS)]);
    let mut after = run.clone();
    after.apply(Action::Play(PAIR_MASK)).unwrap();
    assert_eq!(after.card(cog7).unwrap().seal, SEAL_BRASS);
    assert!(after.take_events().contains(&Event::CardSealed { card: cog7, seal: SEAL_BRASS }));
    // At most one a play.
    let run = v4(0, &[BELLOWS], &[(COG, 7), (COG, 9), (COG, 4), (COG, 2), (COG, 13)]);
    let out = run.score_cards(&cards_of(&run, 0b11111));
    assert_eq!(out.seals.len(), 1);
}

#[test]
fn railway_timetable_gives_a_discard_for_two_pair() {
    let mut run = v4(0, &[B2], &[(STAR, 7), (COG, 7), (CANDLE, 3), (STONE, 3)]);
    let before = run.discards_left;
    run.apply(Action::Play(0b1111)).unwrap();
    assert_eq!(run.discards_left, before + 1);
    assert!(run.take_events().contains(&Event::DiscardGained { discards_left: before + 1 }));
    // Not for a pair.
    let mut run = v4(0, &[B2], &PAIR);
    run.apply(Action::Play(PAIR_MASK)).unwrap();
    assert_eq!(run.discards_left, before);
}

#[test]
fn candle_tears_gain_embers_at_most_twice_a_play() {
    let run = v4(0, &[B5], &[(CANDLE, 2), (CANDLE, 3), (CANDLE, 4), (CANDLE, 5), (CANDLE, 7)]);
    let out = run.score_cards(&cards_of(&run, 0b11111));
    assert_eq!(out.hand, HandType::Flush);
    assert_eq!(out.embers, 2);
    let mut after = run.clone();
    after.apply(Action::Play(0b11111)).unwrap();
    // A flush of (40 + 2+3+4+5+7) × 4 = 244 does not clear the Due (300 at 100%): only the two Embers.
    assert_eq!(after.embers, run.embers + 2);
}

#[test]
fn orrery_levels_a_flush_that_clears_the_fight() {
    let flush = [(STAR, 2), (STAR, 3), (STAR, 4), (STAR, 5), (STAR, 7)];
    let mut run = v4(0, &[ORRERY], &flush);
    run.due = 1;
    let level = run.hand_levels[HandType::Flush as usize];
    run.apply(Action::Play(0b11111)).unwrap();
    assert_eq!(run.hand_levels[HandType::Flush as usize], level + 1);
    assert!(run.take_events().contains(&Event::HandLeveled { hand: HandType::Flush, level: level + 1 }));
    // A pair that clears: no level.
    let mut run = v4(0, &[ORRERY], &PAIR);
    run.due = 1;
    run.apply(Action::Play(PAIR_MASK)).unwrap();
    assert_eq!(run.hand_levels[HandType::Pair as usize], 1);
    // A flush that does not clear (244 of 300): no level.
    let mut run = v4(0, &[ORRERY], &flush);
    run.apply(Action::Play(0b11111)).unwrap();
    assert_eq!(run.hand_levels[HandType::Flush as usize], level);
}

#[test]
fn star_annotations_and_rivet_ledger_count_the_run() {
    let mut run = v4(0, &[ANNOTATIONS], &PAIR);
    assert_eq!(settle(&run, PAIR_MASK), (26 + 15) * 2);
    run.hand_levels[HandType::Pair as usize] = 3;
    let (c, m) = hand_base(HandType::Pair, 3);
    assert_eq!(settle(&run, PAIR_MASK), (c + 14 + 45) * m);

    let mut run = v4(0, &[RIVETS], &PAIR);
    for c in run.deck.iter_mut().filter(|c| c.rank == 12) {
        c.seal = SEAL_WAX;
    }
    // 2 + 2 + 4 sealed Bishops ÷ 4.
    assert_eq!(settle(&run, PAIR_MASK), 26 * 5);
}

#[test]
fn ember_pump_turns_overkill_into_embers() {
    let embers_after = |pages: &[u8], due: u64| {
        let mut run = v4(0, pages, &PAIR);
        run.due = due;
        // Enough Embers that the fight's interest is at its cap either way.
        run.embers = 50;
        run.apply(Action::Play(PAIR_MASK)).unwrap();
        run.embers
    };
    // 52 against a Due of 40: 12 over, 1 quarter → 2 Embers. Against 10: capped at 8.
    assert_eq!(embers_after(&[PUMP], 40), embers_after(&[], 40) + 2);
    assert_eq!(embers_after(&[PUMP], 10), embers_after(&[], 10) + 8);
    assert_eq!(embers_after(&[PUMP], 52), embers_after(&[], 52));
}

#[test]
fn epitaph_banks_mult_for_the_next_play() {
    let mut run = v4(0, &[EPITAPH], &[(STONE, 4), (STONE, 6), (STAR, 7), (COG, 7), (CANDLE, 3)]);
    run.apply(Action::Discard(0b00011)).unwrap();
    assert_eq!(run.banked_mult, 6);
    assert!(run.take_events().contains(&Event::MultBanked { mult: 6 }));
    set_hand(&mut run, &PAIR);
    assert_eq!(settle(&run, PAIR_MASK), 26 * 8);
    run.apply(Action::Play(PAIR_MASK)).unwrap();
    assert_eq!(run.banked_mult, 0);
    // A Star discarded banks nothing.
    let mut run = v4(0, &[EPITAPH], &[(STAR, 4), (STAR, 7), (COG, 7)]);
    run.apply(Action::Discard(0b001)).unwrap();
    assert_eq!(run.banked_mult, 0);
}

#[test]
fn gravedigger_and_blank_deed_change_the_rules() {
    let run = v4(0, &[GRAVEDIGGER], &PAIR);
    assert_eq!((run.rake_cost(), run.rake_limit()), (1, 3));
    // Echo Glass copying it: four Rakes a fight, and a Rake still costs 1 Ember (never free).
    let run = v4(0, &[ECHO, GRAVEDIGGER], &PAIR);
    assert_eq!((run.rake_cost(), run.rake_limit()), (1, 4));
    let mut run = v4(0, &[GRAVEDIGGER], &PAIR);
    run.embers = 10;
    run.discards_left = 0;
    for _ in 0..3 {
        run.apply(Action::Rake).unwrap();
        run.discards_left = 0;
    }
    assert_eq!(run.embers, 7);
    assert_eq!(run.apply(Action::Rake), Err(Error::LimitReached));

    let mut run = v4(0, &[DEED], &PAIR);
    assert_eq!(run.debt_limit(), DEBT_LIMIT + 5);
    run.debt = 4;
    assert_eq!(settle(&run, PAIR_MASK), 26 * 6);
}

#[test]
fn echo_glass_acts_as_the_page_to_its_right() {
    // Fog City Star Chart: the Star 7 +3 Mult. Echo Glass before it: twice.
    assert_eq!(settle(&v4(0, &[B4], &PAIR), PAIR_MASK), 26 * 5);
    assert_eq!(settle(&v4(0, &[ECHO, B4], &PAIR), PAIR_MASK), 26 * 8);
    // Nothing to its right, or another Echo Glass: nothing.
    assert_eq!(settle(&v4(0, &[B4, ECHO], &PAIR), PAIR_MASK), 26 * 5);
    assert_eq!(settle(&v4(0, &[ECHO, ECHO, B4], &PAIR), PAIR_MASK), 26 * 8);
    // A copy counts for its covenant: Star Chart Fragment (Astral, +1 on a pair) with a copied Star Chart beside the
    // real one resonates with both.
    assert_eq!(settle(&v4(0, &[L1, ECHO, B4], &PAIR), PAIR_MASK), 26 * (2 + 6 + 1));
}

#[test]
fn rates_raise_the_due_and_cut_discards_interest_and_stokes() {
    let at = |rate: u8| Run::with_rules([5u8; 32], &[], false, &RULES_V4, rate).unwrap();
    let r0 = at(0);
    assert_eq!(r0.due, DUES[0]);
    assert_eq!(r0.discards_left, BASE_DISCARDS);
    assert_eq!(at(1).due, DUES[0] * 130 / 100);
    assert_eq!((at(2).due, at(2).discards_left), (DUES[0] * 150 / 100, BASE_DISCARDS - 1));
    assert_eq!(at(3).due, DUES[0] * 172 / 100);
    let r4 = at(4);
    assert_eq!(r4.due, DUES[0] * 225 / 100);
    assert_eq!(r4.stoke_cost(), r0.stoke_cost() + 1);
    assert_eq!(Run::with_rules([5u8; 32], &[], false, &RULES_V4, 5).err(), Some(Error::BadParam));
    assert_eq!(Run::with_rules([5u8; 32], &[], false, &RULES_V3, 1).err(), Some(Error::BadParam));
    // Interest: a third of the debt (rounded up) at Rate 3, a fifth at Rate 0.
    for (rate, want) in [(0u8, 10 + 2), (3, 10 + 4)] {
        let mut run = Run::with_rules([5u8; 32], &[], false, &RULES_V4, rate).unwrap();
        run.debt = 10;
        run.due = 1;
        let hand = run.hand.clone();
        run.apply(Action::Play(1)).unwrap();
        run.apply(Action::LeaveAuction).unwrap();
        assert_eq!(run.debt, want, "rate {rate}");
        let _ = hand;
    }
}

#[test]
fn v3_through_with_rules_is_v3() {
    let a = Run::new([9u8; 32], &[0, 5], false).unwrap();
    let b = Run::with_rules([9u8; 32], &[0, 5], false, &RULES_V3, 0).unwrap();
    assert_eq!(a.state_hash(), b.state_hash());
    assert_eq!(ruleset(3).unwrap().version, 3);
    assert_eq!(RULES_V3.version, RULES_VERSION, "replay names the deployed rules");
    assert_eq!(ruleset(4).unwrap().page_kinds(), 41);
    assert!(ruleset(2).is_none());
    assert_ne!(ruleset_hash_of(3), ruleset_hash_of(4));
}

/// Random v4 runs, pages, seals, debt and banked Mult: `score_cards` gives what the play settles, for every play.
#[test]
fn score_cards_equals_play() {
    let mut rng = Rng::from_seed(&[42u8; 32]);
    for i in 0..300u32 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&i.to_le_bytes());
        let rate = rng.below(5) as u8;
        let mut run = Run::with_rules(seed, &[], false, &RULES_V4, rate).unwrap();
        for _ in 0..rng.below(7) {
            run.pages.push(rng.below(41) as u8);
        }
        run.slots = (0..run.pages.len()).map(|_| SlotState { counter: rng.below(12) as u16, edition: rng.below(5) as u8, sell_bonus: 0 }).collect();
        for _ in 0..rng.below(3) {
            run.curses.push(crate::defs::CURSES_V4[rng.below(41) as usize]);
        }
        run.curses.retain(|c| !matches!(c, crate::defs::Curse::None | crate::defs::Curse::Echo));
        for c in run.deck.iter_mut() {
            if rng.below(5) == 0 {
                c.seal = 1 + rng.below(4) as u8;
            }
        }
        for l in run.hand_levels.iter_mut() {
            *l = 1 + rng.below(3) as u8;
        }
        run.embers = rng.below(40) as u32;
        run.debt = rng.below(12) as u32;
        run.banked_mult = rng.below(3) * 4;
        if rng.below(2) == 0 {
            let _ = run.apply(Action::Discard(0b111));
        }
        if rng.below(2) == 0 {
            let _ = run.apply(Action::Stoke);
        }
        if run.phase != Phase::Fight {
            continue;
        }
        let n = run.hand.len();
        for m in 1u16..(1 << n) {
            if m.count_ones() > 5 {
                continue;
            }
            let mut trial = run.clone();
            let before = trial.total_settlement;
            if trial.apply(Action::Play(m as u8)).is_err() {
                continue;
            }
            let want = trial.total_settlement - before;
            assert_eq!(run.score_cards(&cards_of(&run, m as u8)).settlement, want, "run {i} mask {m:#b} pages {:?}", run.pages);
        }
    }
}

/// Plays a v4 run at `rate` with a simple policy; returns its tape.
fn v4_tape(seed_byte: u8, rate: u8) -> Tape {
    let mut tape = Tape {
        version: 4,
        ruleset: ruleset_hash_of(4),
        block_hash: [seed_byte; 32],
        out_point: [seed_byte.wrapping_add(1); 36],
        loadout: vec![0, 5],
        rate,
        deck: 0,
        locked: 0,
        actions: Vec::new(),
    };
    let mut run = Run::with_rules(tape.seed(), &tape.loadout, false, &RULES_V4, rate).unwrap();
    let mut rng = Rng::from_seed(&[seed_byte; 32]);
    let mut tries = 0;
    while run.status.is_none() && tape.actions.len() < 2_000 && tries < 20_000 {
        tries += 1;
        let a = match (run.pending, run.phase) {
            (Some(Pending::Choice { .. }), _) => if rng.below(2) == 0 { Action::Pick(rng.below(4) as u8) } else { Action::Pass },
            (Some(Pending::LastStand), _) => if rng.below(2) == 0 { Action::Stand } else { Action::Settle },
            (Some(Pending::Endless), _) => if rng.below(3) == 0 { Action::CashOut } else { Action::GoOn },
            (None, Phase::Fight) => match rng.below(6) {
                0 => Action::Discard(0b11),
                1 => Action::Stoke,
                _ => Action::Play(0b11111),
            },
            (None, Phase::Auction) => match rng.below(5) {
                0 => Action::Buy(rng.below(5) as u8),
                1 => Action::Reroll,
                _ => Action::LeaveAuction,
            },
            (None, Phase::Ended) => break,
        };
        if run.apply(a).is_ok() {
            tape.actions.push(a);
        }
    }
    tape
}

#[test]
fn v4_tapes_carry_their_rate_and_replay() {
    for rate in 0..5u8 {
        let tape = v4_tape(7 + rate, rate);
        let bytes = tape.encode();
        let back = Tape::decode(&bytes).unwrap();
        assert_eq!(back, tape);
        let mut v3 = tape.clone();
        v3.version = 3;
        v3.rate = 0;
        // v0.3 tapes have none of v4's header: Rate, ledger, locked pages (1 + 1 + 8 bytes).
        assert_eq!(v3.encode().len() + 10, bytes.len());
        let result = replay_any(&back).unwrap();
        let mut run = Run::with_rules(tape.seed(), &tape.loadout, false, &RULES_V4, rate).unwrap();
        for a in &tape.actions {
            run.apply(*a).unwrap();
        }
        assert_eq!(result.state_hash, run.state_hash());
    }
    // The Rate is part of what a v4 run is: the same tape at another Rate is another run.
    let tape = v4_tape(3, 2);
    let mut other = tape.clone();
    other.rate = 1;
    assert_ne!(replay_any(&tape).map(|r| r.state_hash), replay_any(&other).map(|r| r.state_hash));
    // A v4 tape with a v3 ruleset hash, or a Rate the rules do not have, is refused.
    let mut wrong = tape.clone();
    wrong.ruleset = ruleset_hash_of(3);
    assert_eq!(replay_any(&wrong).err(), Some(TapeError::WrongRuleset));
    let mut bad_rate = tape;
    bad_rate.rate = 9;
    assert!(replay_any(&bad_rate).is_err());
    // The deployed rules (v0.3) do not accept v4 tapes.
    assert_eq!(replay(&v4_tape(4, 0)).err(), Some(TapeError::WrongVersion));
}

