use alloc::vec;
use alloc::vec::Vec;

use crate::cards::*;
use crate::content::*;
use crate::rng::Rng;
use crate::run::*;
use crate::tape::*;

fn c(suit: u8, rank: u8) -> Card {
    Card { id: (suit as u16) * 13 + (rank as u16 - 2), suit, rank, seal: SEAL_NONE }
}

#[test]
fn rng_is_deterministic_and_streams_differ() {
    let seed = [7u8; 32];
    let a: Vec<u64> = (0..4).map({
        let mut r = Rng::stream(&seed, b"shuffle", 0);
        move |_| r.next_u64()
    }).collect();
    let b: Vec<u64> = (0..4).map({
        let mut r = Rng::stream(&seed, b"shuffle", 0);
        move |_| r.next_u64()
    }).collect();
    let mut other = Rng::stream(&seed, b"shuffle", 1);
    assert_eq!(a, b);
    assert_ne!(a[0], other.next_u64());
    let mut r = Rng::from_seed(&seed);
    for n in 1..50u64 {
        assert!(r.below(n) < n);
    }
}

#[test]
fn hand_types() {
    let cases: Vec<(Vec<Card>, HandType, Vec<usize>)> = vec![
        (vec![c(0, 9)], HandType::HighCard, vec![0]),
        (vec![c(0, 9), c(1, 14), c(2, 3)], HandType::HighCard, vec![1]),
        (vec![c(0, 7), c(1, 7), c(2, 3)], HandType::Pair, vec![0, 1]),
        (vec![c(0, 7), c(1, 7), c(2, 3), c(3, 3), c(0, 12)], HandType::TwoPair, vec![0, 1, 2, 3]),
        (vec![c(0, 7), c(1, 7), c(2, 7)], HandType::Three, vec![0, 1, 2]),
        (vec![c(0, 14), c(1, 2), c(2, 3), c(3, 4), c(0, 5)], HandType::Straight, vec![0, 1, 2, 3, 4]),
        (vec![c(0, 10), c(1, 11), c(2, 12), c(3, 13), c(0, 14)], HandType::Straight, vec![0, 1, 2, 3, 4]),
        (vec![c(0, 13), c(1, 14), c(2, 2), c(3, 3), c(0, 4)], HandType::HighCard, vec![1]),
        (vec![c(2, 2), c(2, 9), c(2, 4), c(2, 12), c(2, 6)], HandType::Flush, vec![0, 1, 2, 3, 4]),
        (vec![c(0, 9), c(1, 9), c(2, 9), c(3, 4), c(0, 4)], HandType::FullHouse, vec![0, 1, 2, 3, 4]),
        (vec![c(0, 9), c(1, 9), c(2, 9), c(3, 9), c(0, 4)], HandType::Four, vec![0, 1, 2, 3]),
        (vec![c(3, 5), c(3, 6), c(3, 7), c(3, 8), c(3, 9)], HandType::StraightFlush, vec![0, 1, 2, 3, 4]),
    ];
    for (cards, want, scoring) in cases {
        assert_eq!(evaluate(&cards), (want, scoring), "{cards:?}");
    }
}

/// A run whose hand is exactly `cards` (taken from the deck by suit and rank).
fn run_with_hand(loadout: &[u8], cards: &[(u8, u8)]) -> Run {
    let mut run = Run::new([1u8; 32], loadout, true).unwrap();
    run.hand = cards
        .iter()
        .map(|&(s, r)| run.deck.iter().find(|c| c.suit == s && c.rank == r).unwrap().id)
        .collect();
    run.take_events();
    run
}

fn last_score(run: &mut Run) -> (HandType, u64, u64, u64) {
    run.take_events()
        .into_iter()
        .rev()
        .find_map(|e| match e {
            Event::HandScored { hand, chips, mult, settlement, .. } => Some((hand, chips, mult, settlement)),
            _ => None,
        })
        .unwrap()
}

#[test]
fn scoring_a_pair() {
    // Pair of 7s: 12 + 7 + 7 = 26 chips, mult 2 → 52.
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7), (2, 3)]);
    run.apply(Action::Play(0b011)).unwrap();
    assert_eq!(last_score(&mut run), (HandType::Pair, 26, 200, 52));
}

#[test]
fn stoking_costs_embers_and_adds_mult() {
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7)]);
    run.apply(Action::Stoke).unwrap();
    run.apply(Action::Stoke).unwrap();
    assert_eq!(run.embers, START_EMBERS - 2 - 3);
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!(last_score(&mut run), (HandType::Pair, 26, 800, 208));
}

#[test]
fn pages_fire_left_to_right() {
    // Brass Cog (+20 chips per Cog card) then Nameless (x2 mult, pay 1 ember).
    let mut run = run_with_hand(&[L_BRASS_COG, L_NAMELESS], &[(COG, 9), (STAR, 9)]);
    run.apply(Action::Play(0b11)).unwrap();
    // Pair of 9s: 12 + 9 + 16 (cog) + 9 = 46 chips; mult 2 x2 = 4 → 184.
    assert_eq!(last_score(&mut run), (HandType::Pair, 46, 400, 184));
    // The Nameless Leaf took its toll when the fight started.
    assert_eq!(run.embers, START_EMBERS - NAMELESS_TOLL);
}

#[test]
fn clearing_a_fight_pays_rewards() {
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7)]);
    run.due = 10;
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!(run.phase, Phase::Auction);
    // 20 + 3 (minor) + 3 (hands left) = 26, interest +2 = 28.
    assert_eq!(run.embers, 28);
    assert_eq!(run.fights_passed, 1);
}

#[test]
fn shortfall_is_paid_in_embers() {
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7)]);
    run.hands_left = 1;
    // 52 of 300: short 248 → ceil(248 * 30 / 300) = 25 embers: 20 paid, 5 borrowed.
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!(run.phase, Phase::Auction);
    assert_eq!((run.embers, run.debt), (0, 5));
}

#[test]
fn borrowing_has_a_limit() {
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7)]);
    run.embers = 0;
    run.debt = 14;
    assert_eq!(run.apply(Action::Rake), Err(Error::CannotAfford));
    assert_eq!((run.embers, run.debt, run.discards_left), (0, 14, BASE_DISCARDS));
    run.debt = 12;
    run.apply(Action::Rake).unwrap();
    assert_eq!((run.embers, run.debt), (0, 15));
}

#[test]
fn illegal_actions_are_refused() {
    let mut run = Run::new([3u8; 32], &[], false).unwrap();
    assert_eq!(run.apply(Action::Play(0)), Err(Error::BadSelection));
    assert_eq!(run.apply(Action::Play(0b11_1111)), Err(Error::BadSelection));
    assert_eq!(run.apply(Action::Buy(0)), Err(Error::WrongPhase));
    assert_eq!(Run::new([0; 32], &[0, 0], false).err(), Some(Error::BadLoadout));
    assert_eq!(Run::new([0; 32], &[6], false).err(), Some(Error::BadLoadout));
}

/// Plays a run with a simple deterministic policy; returns the tape.
fn bot_tape(seed_byte: u8, loadout: &[u8]) -> Tape {
    let block_hash = [seed_byte; 32];
    let out_point = [seed_byte.wrapping_add(1); 36];
    let mut tape = Tape {
        version: RULES_VERSION,
        ruleset: ruleset_hash(),
        block_hash,
        out_point,
        loadout: loadout.to_vec(),
        rate: 0,
        deck: 0,
        locked: 0,
        actions: Vec::new(),
    };
    let mut run = Run::new(tape.seed(), loadout, false).unwrap();
    let mut rng = Rng::from_seed(&[seed_byte; 32]);
    let mut steps = 0;
    while run.status.is_none() && steps < 2_000 {
        steps += 1;
        let a = match run.phase {
            Phase::Fight => {
                // Play the best-scoring subset of up to five cards, by brute force.
                let n = run.hand.len();
                let mut best = (0u64, 1u8);
                let need = if run.fight == 8 { core::cmp::min(5, n) as u32 } else { 0 };
                for m in 1u16..(1 << n) {
                    if m.count_ones() > 5 || (need > 0 && m.count_ones() != need) {
                        continue;
                    }
                    let cards: Vec<Card> = (0..n).filter(|i| m & (1 << i) != 0).map(|i| *run.card(run.hand[i]).unwrap()).collect();
                    let (t, s) = evaluate(&cards);
                    let (bc, bm) = hand_base(t, run.hand_levels[t as usize]);
                    let chips: u64 = bc + s.iter().map(|&i| cards[i].chip_value()).sum::<u64>();
                    if chips * bm > best.0 {
                        best = (chips * bm, m as u8);
                    }
                }
                if rng.below(4) == 0 && run.embers > 6 {
                    Action::Stoke
                } else {
                    Action::Play(best.1)
                }
            }
            Phase::Auction => match rng.below(5) {
                0 => Action::Buy(rng.below(4) as u8),
                1 if !run.arcana.is_empty() => Action::UseArcana { slot: 0, mask: 0, param: 1 },
                _ => Action::LeaveAuction,
            },
            Phase::Ended => break,
        };
        if run.apply(a).is_ok() {
            tape.actions.push(a);
        }
    }
    assert!(run.status.is_some(), "bot did not finish");
    tape
}

#[test]
fn tapes_replay_to_the_same_result() {
    for s in 0..20u8 {
        let loadout: &[u8] = match s % 3 {
            0 => &[],
            1 => &[L_STAR_CHART, L_BRASS_COG],
            _ => &[L_MIRROR_WRIT, L_NAMELESS, L_VIGIL_CANDLE],
        };
        let tape = bot_tape(s, loadout);
        let bytes = tape.encode();
        let decoded = Tape::decode(&bytes).unwrap();
        assert_eq!(decoded, tape);
        let a = replay(&decoded).unwrap();
        let b = replay(&tape).unwrap();
        assert_eq!(a, b);
    }
}

#[test]
fn tampered_tapes_fail() {
    let tape = bot_tape(42, &[]);
    let mut extra = tape.clone();
    extra.actions.push(Action::Play(1));
    assert_eq!(replay(&extra), Err(TapeError::TrailingActions));
    let mut short = tape.clone();
    short.actions.pop();
    assert_eq!(replay(&short), Err(TapeError::Unfinished));
    let mut other_rules = tape.clone();
    other_rules.ruleset[0] ^= 1;
    assert_eq!(replay(&other_rules), Err(TapeError::WrongRuleset));
}

#[test]
fn random_actions_never_panic() {
    for s in 0..200u32 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&s.to_le_bytes());
        let mut run = Run::new(seed, &[(s % 6) as u8], false).unwrap();
        let mut rng = Rng::from_seed(&seed);
        for _ in 0..3_000 {
            if run.status.is_some() {
                break;
            }
            let a = match rng.below(13) {
                0 => Action::Play(rng.below(256) as u8),
                1 => Action::Discard(rng.below(256) as u8),
                2 => Action::Stoke,
                3 => Action::Rake,
                4 => Action::ExtraHand,
                5 => Action::UseArcana { slot: rng.below(3) as u8, mask: rng.below(256) as u8, param: rng.below(10) as u8 },
                6 => Action::Buy(rng.below(5) as u8),
                7 => Action::Sell(rng.below(6) as u8),
                8 => Action::Reroll,
                9 => Action::Reorder { from: rng.below(6) as u8, to: rng.below(6) as u8 },
                10 => Action::Repay(rng.below(20) as u8),
                11 => Action::LeaveAuction,
                _ => Action::Play(rng.below(256) as u8),
            };
            let _ = run.apply(a);
        }
    }
}

#[test]
fn an_empty_hand_and_pile_ends_the_fight() {
    let mut run = run_with_hand(&[], &[(0, 7), (1, 7)]);
    run.draw.clear();
    run.apply(Action::Play(0b11)).unwrap();
    // Nothing left to play: the fight goes to shortfall settlement at once.
    assert_eq!(run.phase, Phase::Auction);
    assert_eq!((run.embers, run.debt), (0, 5));
}

// ------------------------------------------------------------------ cells

use crate::cells::{commission, payout, ResultCell, RunCell, SHARD_TOKEN};

fn sample_result(status: Status, fights: u8, debt: u32, first_hash_byte: u8) -> (RunCell, Vec<u8>) {
    let run = RunCell { rules_version: RULES_VERSION, player_lock_hash: [3; 32], loadout: vec![1, 5] };
    let mut state_hash = [9u8; 32];
    state_hash[0] = first_hash_byte;
    let r = RunResult { status, fights_passed: fights, embers: 12, debt, total_settlement: 123_456, state_hash, best_play: 0, best_hand: 0 };
    let data = run.result_data(&[4; 36], &[8; 32], &r, &[5; 32]);
    (run, data)
}

#[test]
fn result_cells_round_trip() {
    let (run, data) = sample_result(Status::Cleared, 9, 0, 0);
    let r = ResultCell::decode(&data).unwrap();
    assert_eq!(r.run, run);
    assert_eq!((r.out_point, r.commission, r.status, r.fights_passed), ([4; 36], commission(&[8; 32]), 0, 9));
    assert_eq!((r.embers, r.debt, r.total_settlement, r.tape_hash), (12, 0, 123_456, [5; 32]));
    assert!(ResultCell::decode(&data[..data.len() - 1]).is_err());
    assert!(RunCell::decode(&run.encode()).is_ok());
    assert!(RunCell::decode(&data).is_err());
}

#[test]
fn payouts_follow_the_commission_tiers() {
    let pay = |status, fights, debt, commission_id: u8, b0| {
        let (_, data) = sample_result(status, fights, debt, b0);
        let mut r = ResultCell::decode(&data).unwrap();
        r.commission = commission_id;
        payout(&r)
    };
    assert_eq!(pay(Status::Cleared, 9, 0, 5, 0), Some((5, 1)));
    assert_eq!(pay(Status::Cleared, 9, 2, 5, 7), Some((4, 1)));
    assert_eq!(pay(Status::Cleared, 9, 2, 3, 7), Some((1, 1)));
    assert_eq!(pay(Status::Cleared, 9, 2, 0, 7), Some((SHARD_TOKEN, 3)));
    assert_eq!(pay(Status::Extinguished, 7, 0, 5, 0), Some((SHARD_TOKEN, 2)));
    assert_eq!(pay(Status::Conceded, 2, 0, 5, 0), None);
}

#[test]
fn commission_draw_is_roughly_70_25_5() {
    let mut tiers = [0u32; 3];
    for i in 0..20_000u32 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&i.to_le_bytes());
        match commission(&seed) {
            0..=2 => tiers[0] += 1,
            3 | 4 => tiers[1] += 1,
            _ => tiers[2] += 1,
        }
    }
    assert!((13_600..14_400).contains(&tiers[0]), "{tiers:?}");
    assert!((4_600..5_400).contains(&tiers[1]), "{tiers:?}");
    assert!((800..1_200).contains(&tiers[2]), "{tiers:?}");
}

use crate::duel::{self, Duel, Entry, Side};

fn sample_offer() -> Duel {
    Duel {
        matched: false,
        rules_version: RULES_VERSION,
        commit_window: 3600,
        reveal_window: 1800,
        sides: [
            Side { lock_hash: [1; 32], token: 5, amount: 1, loadout: vec![0, 4] },
            Side { lock_hash: [0; 32], token: 3, amount: 2, loadout: vec![] },
        ],
        ..Default::default()
    }
}

#[test]
fn duel_cells_round_trip() {
    let offer = sample_offer();
    let bytes = offer.encode();
    assert_eq!(bytes.len(), duel::OFFER_LEN);
    assert_eq!(Duel::decode(&bytes).unwrap(), offer);

    let mut m = offer.accepted_by([2; 32], vec![1]);
    m.origin_set = true;
    m.origin_block = [3; 32];
    m.origin_out_point = [4; 36];
    m.origin_ms = 1_797_000_000_123;
    m.phase = 1;
    m.entries[1] = Entry { commit: [9; 32], revealed: true, status: 0, fights: 9, embers: 7, settlement: 123_456 };
    let bytes = m.encode();
    assert_eq!(bytes.len(), duel::MATCH_LEN);
    assert_eq!(Duel::decode(&bytes).unwrap(), m);
    assert_eq!(m.commit_deadline(), 1_797_000_000 + 3600);
    assert_eq!(m.reveal_deadline(), 1_797_000_000 + 5400);
    assert_eq!(m.side_of(&[2; 32]), Some(1));

    // Bad fields are refused.
    let mut bad = offer.encode();
    bad[2..6].copy_from_slice(&10u32.to_le_bytes()); // commit window under a minute
    assert!(Duel::decode(&bad).is_err());
    let mut bad = offer.encode();
    bad[10 + 32] = 9; // no token 9
    assert!(Duel::decode(&bad).is_err());
    let mut same = sample_offer();
    same.sides[1].lock_hash = [1; 32]; // a duel against yourself
    assert!(Duel::decode(&same.encode()).is_err());
    let mut unnamed = offer.accepted_by([0; 32], vec![]); // a match needs side B
    unnamed.matched = true;
    assert!(Duel::decode(&unnamed.encode()).is_err());
}

#[test]
fn duel_ranking() {
    let e = |revealed, status, settlement, embers| Entry { revealed, status, settlement, embers, ..Default::default() };
    // Cleared beats a higher settlement that did not clear.
    assert_eq!(duel::winner(&[e(true, 0, 100, 0), e(true, 1, 9_000, 50)]), Some(0));
    // Both cleared: settlement, then Embers.
    assert_eq!(duel::winner(&[e(true, 0, 100, 0), e(true, 0, 200, 0)]), Some(1));
    assert_eq!(duel::winner(&[e(true, 0, 200, 9), e(true, 0, 200, 3)]), Some(0));
    // A full tie, or nobody revealed: each keeps their own stake.
    assert_eq!(duel::winner(&[e(true, 0, 200, 3), e(true, 0, 200, 3)]), None);
    assert_eq!(duel::winner(&[e(false, 0, 0, 0), e(false, 0, 0, 0)]), None);
    // Only one revealed: that one wins.
    assert_eq!(duel::winner(&[e(false, 0, 0, 0), e(true, 2, 0, 0)]), Some(1));
}

#[test]
fn duel_commitment_binds_player_and_tape() {
    let tape = bot_tape(7, &[]).encode();
    let c = duel::commitment(&[1; 32], &[2; 32], &tape);
    assert_ne!(c, duel::commitment(&[9; 32], &[2; 32], &tape));
    assert_ne!(c, duel::commitment(&[1; 32], &[3; 32], &tape));
    assert_eq!(c, duel::commitment(&[1; 32], &[2; 32], &tape));
}

/// The deployed rules' auction pools under their old names (the v0.3 web client reads them) are the pack's.
#[test]
fn old_names_read_the_pack() {
    use crate::ruleset::RULES_V3;
    assert_eq!(&COMMON_PAGES[..], RULES_V3.common);
    assert_eq!(&RARE_PAGES[..], RULES_V3.rare);
    assert_eq!(crate::generated::PACK, "embers");
}
