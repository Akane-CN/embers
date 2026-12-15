//! The v4 expansion (docs/design/v4-expansion.md): every new page, legendary page and edition, packs, the Soul
//! Fragment, Last Stand, the rival collector, endless nights, starting ledgers, locked pages and the tape header.

use alloc::vec;
use alloc::vec::Vec;

use crate::cards::*;
use crate::content::*;
use crate::defs::{Curse, Cond, EDITION_BLANK, EDITION_GILT, EDITION_HOLO, EDITION_ILLUMINATED};
use crate::ruleset::{RULES_V4, RULES_V3};
use crate::run::*;
use crate::tape::*;

const B1: u8 = 6;
const B4: u8 = 9;
const B7: u8 = 12;
const ATLAS: u8 = 23;
const TWIN: u8 = 24;
const EVERY_LINE: u8 = 25;
const SKIPPED: u8 = 26;
const COMPOUND: u8 = 27;
const STUB: u8 = 28;
const DEBTORS: u8 = 29;
const FLAME: u8 = 30;
const NOTE: u8 = 31;
const KNIFE: u8 = 32;
const HELD_BACK: u8 = 33;
const FINAL_NOTICE: u8 = 34;
const BROKER: u8 = 35;
const FOLIO: u8 = 36;
const ENDLESS_NIGHT: u8 = 37;
const BOOK_BURNING: u8 = 38;
const OLD_CREDITOR: u8 = 39;
const STARS_ALIGNED: u8 = 40;

fn run_with(config: RunConfig, pages: &[u8], cards: &[(u8, u8)]) -> Run {
    let mut run = Run::start([3u8; 32], &[], true, &RULES_V4, config).unwrap();
    run.pages = pages.to_vec();
    run.slots.clear();
    set_hand(&mut run, cards);
    run
}

fn v4(pages: &[u8], cards: &[(u8, u8)]) -> Run {
    run_with(RunConfig::default(), pages, cards)
}

fn set_hand(run: &mut Run, cards: &[(u8, u8)]) {
    let mut used: Vec<u16> = Vec::new();
    run.hand = cards
        .iter()
        .map(|&(s, r)| {
            let id = run.deck.iter().find(|c| c.suit == s && c.rank == r && !used.contains(&c.id)).unwrap().id;
            used.push(id);
            id
        })
        .collect();
    run.take_events();
}

fn cards_of(run: &Run, mask: u8) -> Vec<Card> {
    (0..run.hand.len()).filter(|i| mask & (1 << i) != 0).map(|i| *run.card(run.hand[i]).unwrap()).collect()
}

fn outcome(run: &Run, mask: u8) -> Outcome {
    run.score_cards(&cards_of(run, mask))
}

/// What playing `mask` settles (checked against the play itself).
fn settle(run: &Run, mask: u8) -> u64 {
    let s = outcome(run, mask).settlement;
    let mut trial = run.clone();
    let before = trial.total_settlement;
    trial.apply(Action::Play(mask)).unwrap();
    assert_eq!(trial.total_settlement - before, s);
    s
}

const PAIR: [(u8, u8); 3] = [(STAR, 7), (COG, 7), (CANDLE, 3)];

/// Clears the current fight at once (Due 1) and returns the run at the auction.
fn clear_fight(run: &mut Run) {
    run.due = 1;
    // Every card in hand, up to five (a Warden may ask for exactly five).
    let mask = ((1u16 << run.hand.len().min(5)) - 1) as u8;
    run.apply(Action::Play(mask)).unwrap();
    while let Some(p) = run.pending {
        match p {
            Pending::Endless => break,
            _ => run.apply(Action::Pass).unwrap(),
        }
    }
}

// ------------------------------------------------------------------------------------------------ A: hand rules

#[test]
fn torn_star_atlas_makes_four_card_flushes_and_straights() {
    let flush = [(STAR, 2), (STAR, 5), (STAR, 9), (STAR, 11), (COG, 3)];
    assert_eq!(outcome(&v4(&[], &flush), 0b11111).hand, HandType::HighCard);
    let o = outcome(&v4(&[ATLAS], &flush), 0b11111);
    assert_eq!((o.hand, o.scoring), (HandType::Flush, vec![0, 1, 2, 3]));
    let straight = [(STAR, 5), (COG, 6), (CANDLE, 7), (STONE, 8), (STAR, 13)];
    let o = outcome(&v4(&[ATLAS], &straight), 0b11111);
    assert_eq!((o.hand, o.scoring), (HandType::Straight, vec![0, 1, 2, 3]));
}

#[test]
fn twin_ledger_pairs_the_suits() {
    let mixed = [(STAR, 2), (CANDLE, 5), (STAR, 9), (CANDLE, 11), (STAR, 13)];
    assert_eq!(outcome(&v4(&[], &mixed), 0b11111).hand, HandType::HighCard);
    assert_eq!(outcome(&v4(&[TWIN], &mixed), 0b11111).hand, HandType::Flush);
    // Star and Candle cards +1 Mult. Other pages' suit conditions read the printed suit: Fog City Star Chart
    // (Star +3 Mult) does not count the Candle 7.
    let pair = [(CANDLE, 7), (COG, 7)];
    assert_eq!(settle(&v4(&[B4], &pair), 0b11), 52);
    assert_eq!(settle(&v4(&[TWIN], &pair), 0b11), 26 * 3);
    assert_eq!(settle(&v4(&[B4, TWIN], &pair), 0b11), 26 * 3);
    assert_eq!(settle(&v4(&[B4, TWIN], &[(STAR, 7), (COG, 7)]), 0b11), 26 * 6);
    // At most 2 a play: a Flush of five Stars and Candles gets +2.
    let flush = [(STAR, 2), (CANDLE, 5), (STAR, 9), (CANDLE, 11), (STAR, 13)];
    let base = settle(&v4(&[], &[(STAR, 2), (STAR, 5), (STAR, 9), (STAR, 11), (STAR, 13)]), 0b11111);
    assert_eq!(settle(&v4(&[TWIN], &flush), 0b11111), base / 4 * 6);
}

#[test]
fn every_line_counts_scores_the_kicker() {
    assert_eq!(settle(&v4(&[], &PAIR), 0b111), 52);
    // The kicker scores, and scoring cards +1 Mult, at most 2 a play.
    assert_eq!(settle(&v4(&[EVERY_LINE], &PAIR), 0b111), (26 + 3) * (2 + 2));
    // Five cards score, still +2.
    let five = [(STAR, 7), (COG, 7), (CANDLE, 3), (STONE, 4), (STAR, 9)];
    assert_eq!(outcome(&v4(&[EVERY_LINE], &five), 0b11111).scoring.len(), 5);
    assert_eq!(settle(&v4(&[EVERY_LINE], &five), 0b11111), (26 + 3 + 4 + 9) * (2 + 2));
}

#[test]
fn skipped_page_allows_gaps() {
    let gappy = [(STAR, 3), (COG, 4), (CANDLE, 6), (STONE, 7), (STAR, 8)];
    assert_eq!(outcome(&v4(&[], &gappy), 0b11111).hand, HandType::HighCard);
    assert_eq!(outcome(&v4(&[SKIPPED], &gappy), 0b11111).hand, HandType::Straight);
    // One skip only: 3 5 7 8 9 skips twice.
    let twice = [(STAR, 3), (COG, 5), (CANDLE, 7), (STONE, 8), (STAR, 9)];
    assert_eq!(outcome(&v4(&[SKIPPED], &twice), 0b11111).hand, HandType::HighCard);
}

#[test]
fn five_of_a_rank_is_four_of_a_kind_in_v4_only() {
    let sevens = [(STAR, 7), (COG, 7), (CANDLE, 7), (STONE, 7), (STAR, 7)];
    let with_copy = |mut run: Run| {
        let id = run.deck.len() as u16 + 100;
        run.deck.push(Card { id, suit: STAR, rank: 7, seal: SEAL_NONE });
        set_hand(&mut run, &sevens);
        run
    };
    let o = outcome(&with_copy(v4(&[], &[])), 0b11111);
    assert_eq!((o.hand, o.scoring.len()), (HandType::Four, 5));
    // v0.3 as deployed: High card.
    let v3 = with_copy(Run::new([3u8; 32], &[], false).unwrap());
    assert_eq!(outcome(&v3, 0b11111).hand, HandType::HighCard);
}

// ------------------------------------------------------------------------------------------------ B, C, D

#[test]
fn compound_book_grows_with_each_two_pair() {
    let two_pair = [(STAR, 7), (COG, 7), (CANDLE, 3), (STONE, 3), (STAR, 12)];
    let mut run = v4(&[COMPOUND], &two_pair);
    let base = settle(&v4(&[], &two_pair), 0b1111);
    let o = outcome(&run, 0b1111);
    assert_eq!(o.grow[0], 1);
    // The growth counts in the same play.
    assert!(o.settlement > base);
    run.apply(Action::Play(0b1111)).unwrap();
    assert_eq!(run.slot_state(0).counter, 1);
    assert!(run.take_events().contains(&Event::CounterChanged { slot: 0, counter: 1 }));
}

#[test]
fn candle_stub_burns_down_and_out() {
    let mut run = v4(&[STUB], &PAIR);
    assert_eq!(run.slot_state(0).counter, 9);
    clear_fight(&mut run);
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.slot_state(0).counter, 8);
    set_hand(&mut run, &PAIR);
    assert_eq!(settle(&run, 0b11), 26 * (2 + 8));
    run.slots[0].counter = 1;
    clear_fight(&mut run);
    run.apply(Action::LeaveAuction).unwrap();
    assert!(run.pages.is_empty());
    assert!(run.take_events().contains(&Event::PageLost { slot: 0, page: STUB }));
}

#[test]
fn debtors_list_counts_wardens_cleared() {
    let mut run = v4(&[DEBTORS], &PAIR);
    run.fight = 2; // a Warden's fight
    run.due = 1;
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!(run.slot_state(0).counter, 1);
    // A minor collector's fight does not count.
    let mut run = v4(&[DEBTORS], &PAIR);
    run.due = 1;
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!(run.slot_state(0).counter, 0);
    let mut run = v4(&[DEBTORS], &PAIR);
    run.slots = vec![SlotState { counter: 2, ..SlotState::default() }];
    assert_eq!(settle(&run, 0b11), 26 * (200 * 160 / 100) / 100);
}

#[test]
fn borrowed_flame_triples_and_sometimes_goes_out() {
    assert_eq!(settle(&v4(&[FLAME], &PAIR), 0b11), 26 * 4);
    let mut lost = 0;
    for seed in 0..120u8 {
        let mut run = Run::start([seed; 32], &[], false, &RULES_V4, RunConfig::default()).unwrap();
        run.pages = vec![FLAME];
        clear_fight(&mut run);
        if run.pages.is_empty() {
            lost += 1;
        }
    }
    // 1 in 6: about 20 of 120.
    assert!((8..=35).contains(&lost), "{lost}");
}

#[test]
fn promissory_note_saves() {
    let mut run = v4(&[NOTE], &PAIR);
    assert_eq!(run.sell_value(0), 2);
    clear_fight(&mut run);
    assert_eq!(run.sell_value(0), 4);
    run.apply(Action::Sell(0)).unwrap();
    assert!(run.pages.is_empty());
    // +2 Mult for every 3 fights held, rounded down (the count grows as each fight starts): +2 at three, +1 at two.
    let mut run = v4(&[NOTE], &PAIR);
    run.slots = vec![SlotState { counter: 3, ..run.slot_state(0) }];
    assert_eq!(settle(&run, 0b11), 26 * 4);
    run.slots = vec![SlotState { counter: 2, ..run.slot_state(0) }];
    assert_eq!(settle(&run, 0b11), 26 * 3);
}

#[test]
fn sacrificial_knife_eats_its_right_neighbour() {
    let mut run = v4(&[KNIFE, B1], &PAIR);
    clear_fight(&mut run);
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.pages, vec![KNIFE]);
    // Soot-Stained Folio sells for 2: three times that.
    assert_eq!(run.slot_state(0).counter, 6);
    // A Ledger card is not eaten.
    let mut run = v4(&[KNIFE, 0], &PAIR);
    clear_fight(&mut run);
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.pages, vec![KNIFE, 0]);
}

#[test]
fn held_back_counts_courts_in_hand() {
    // A King and a Bishop held.
    let hand = [(STAR, 7), (COG, 7), (STAR, 13), (COG, 12)];
    assert_eq!(settle(&v4(&[], &hand), 0b11), 52);
    assert_eq!(settle(&v4(&[HELD_BACK], &hand), 0b11), 26 * (200 * 130 / 100 * 130 / 100) / 100);
}

#[test]
fn final_notice_triples_the_last_hand() {
    let mut run = v4(&[FINAL_NOTICE], &PAIR);
    assert_eq!(settle(&run, 0b11), 52);
    run.hands_left = 1;
    assert_eq!(settle(&run, 0b11), 156);
}

#[test]
fn broker_grows_with_rerolls() {
    let mut run = v4(&[BROKER], &PAIR);
    clear_fight(&mut run);
    run.embers = 30;
    run.apply(Action::Reroll).unwrap();
    run.apply(Action::Reroll).unwrap();
    assert_eq!(run.slot_state(0).counter, 2);
}

// ------------------------------------------------------------------------------------------------ legendary

#[test]
fn legendary_pages() {
    assert_eq!(v4(&[FOLIO], &PAIR).page_capacity(), 6);
    // Full Folio also gives a hand each fight.
    let mut run = v4(&[FOLIO], &PAIR);
    clear_fight(&mut run);
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.hands_left, BASE_HANDS + 1);
    // Endless Night: the first play scores every card twice.
    let mut run = v4(&[ENDLESS_NIGHT], &PAIR);
    assert_eq!(settle(&run, 0b11), (12 + 28) * 2);
    run.apply(Action::Play(0b100)).unwrap();
    set_hand(&mut run, &PAIR);
    assert_eq!(settle(&run, 0b11), 52);
    // Book Burning: +1 Chip a scoring card for every 6 cards discarded this run.
    let mut run = v4(&[BOOK_BURNING], &PAIR);
    run.apply(Action::Discard(0b111)).unwrap();
    run.apply(Action::Discard(0b11111)).unwrap();
    run.apply(Action::Discard(0b11)).unwrap();
    set_hand(&mut run, &PAIR);
    assert_eq!(settle(&run, 0b11), (26 + 2) * 2);
    // Old Creditor: ×(1 + debt ÷ 5); the debt limit +5.
    let mut run = v4(&[OLD_CREDITOR], &PAIR);
    assert_eq!(run.debt_limit(), DEBT_LIMIT + 5);
    run.debt = 5;
    assert_eq!(settle(&run, 0b11), 104);
    // Stars Aligned: every hand type one level higher.
    let run = v4(&[STARS_ALIGNED], &PAIR);
    let (c, m) = hand_base(HandType::Pair, 2);
    assert_eq!(settle(&run, 0b11), (c + 14) * m);
}

#[test]
fn soul_fragment_offers_two_legendary_pages() {
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.arcana = vec![A_SOUL];
    run.apply(Action::UseArcana { slot: 0, mask: 0, param: 0 }).unwrap();
    let Some(Pending::Choice { items, picks: 1 }) = run.pending else { panic!("{:?}", run.pending) };
    let offered: Vec<u8> = items.iter().flatten().map(|i| if let Item::Page(p, _) = i { *p } else { 0 }).collect();
    assert_eq!(offered.len(), 2);
    assert!(offered.iter().all(|p| (FOLIO..=STARS_ALIGNED).contains(p)));
    assert_eq!(run.apply(Action::LeaveAuction), Err(Error::WrongPhase));
    run.apply(Action::Pick(0)).unwrap();
    assert_eq!(run.pages, vec![offered[0]]);
    assert!(run.pending.is_none());
    // A Soul Fragment cannot be used in a fight.
    let mut run = v4(&[], &PAIR);
    run.arcana = vec![A_SOUL];
    assert_eq!(run.apply(Action::UseArcana { slot: 0, mask: 0, param: 0 }), Err(Error::WrongPhase));
}

// ------------------------------------------------------------------------------------------------ E: editions

#[test]
fn editions_score_and_cost() {
    let with = |e: u8| {
        let mut run = v4(&[B7], &PAIR);
        run.slots = vec![SlotState { edition: e, ..SlotState::default() }];
        run
    };
    assert_eq!(settle(&with(0), 0b11), 52);
    assert_eq!(settle(&with(EDITION_GILT), 0b11), (26 + 5) * 2);
    assert_eq!(settle(&with(EDITION_HOLO), 0b11), 26 * 3);
    assert_eq!(settle(&with(EDITION_ILLUMINATED), 0b11), 26 * 220 / 100);
    assert_eq!(with(EDITION_BLANK).page_capacity(), 6);
    assert_eq!(with(EDITION_GILT).sell_value(0), (7 + 2) / 2);
    // At the auction: the edition's price on top.
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.offers[0] = Some(Offer::Page(B1));
    run.offer_editions[0] = EDITION_HOLO;
    run.embers = 20;
    run.apply(Action::Buy(0)).unwrap();
    assert_eq!(run.embers, 20 - 5 - 3);
    assert_eq!(run.slot_state(0).edition, EDITION_HOLO);
}

#[test]
fn the_auction_rolls_editions_and_packs() {
    let mut editions = 0;
    let mut packs = 0;
    for seed in 0..200u8 {
        let mut run = Run::start([seed; 32], &[], false, &RULES_V4, RunConfig::default()).unwrap();
        clear_fight(&mut run);
        editions += run.offer_editions.iter().filter(|e| **e != 0).count();
        packs += run.pack.is_some() as usize;
    }
    // About 7.7% of 400 pages; a pack every visit.
    assert!((10..=60).contains(&editions), "{editions}");
    assert_eq!(packs, 200);
    // v0.3 has neither.
    let mut run = Run::new([1u8; 32], &[], false).unwrap();
    clear_fight(&mut run);
    assert_eq!((run.offer_editions, run.pack), ([0; 4], None));
}

// ------------------------------------------------------------------------------------------------ packs

#[test]
fn packs_open_a_choice() {
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.embers = 30;
    run.pack = Some(PACK_PAGES);
    run.apply(Action::Buy(4)).unwrap();
    assert_eq!(run.embers, 30 - PACK_PRICE);
    let Some(Pending::Choice { items, picks: 1 }) = run.pending else { panic!() };
    assert_eq!(items.iter().flatten().count(), 3);
    assert_eq!(run.apply(Action::Reroll), Err(Error::WrongPhase));
    run.apply(Action::Pick(1)).unwrap();
    assert_eq!(run.pages.len(), 1);
    assert!(run.pending.is_none());
    assert_eq!(run.apply(Action::Buy(4)), Err(Error::BadSlot));
    // Cards: two picks.
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.pack = Some(PACK_CARDS);
    let deck = run.deck.len();
    run.apply(Action::Buy(4)).unwrap();
    run.apply(Action::Pick(0)).unwrap();
    assert!(run.pending.is_some());
    run.apply(Action::Pick(3)).unwrap();
    assert!(run.pending.is_none());
    assert_eq!(run.deck.len(), deck + 2);
    // Arcana, passed on.
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.pack = Some(PACK_ARCANA);
    run.apply(Action::Buy(4)).unwrap();
    run.apply(Action::Pass).unwrap();
    assert!(run.arcana.is_empty() && run.pending.is_none());
}

// ------------------------------------------------------------------------------------------------ Last Stand

#[test]
fn last_stand_is_double_or_nothing() {
    // Out of hands and short: the choice opens.
    let short = |run: &mut Run| {
        run.hands_left = 1;
        run.due = 10_000;
        run.apply(Action::Play(0b11)).unwrap();
        assert_eq!(run.pending, Some(Pending::LastStand));
        assert_eq!(run.phase, Phase::Fight);
    };
    // Settle: the normal Shortfall.
    let mut run = v4(&[], &PAIR);
    short(&mut run);
    let embers = run.embers;
    run.apply(Action::Settle).unwrap();
    let normal = embers - run.embers;
    assert_eq!(run.phase, Phase::Auction);
    // Stand and lose: twice the Shortfall.
    let mut run = v4(&[], &PAIR);
    short(&mut run);
    run.embers = 100;
    run.apply(Action::Stand).unwrap();
    assert_eq!((run.hands_left, run.discards_left), (1, BASE_DISCARDS + 1));
    run.apply(Action::Play(0b1)).unwrap();
    assert!(run.pending.is_none(), "one Last Stand a fight");
    let paid = 100 - run.embers;
    assert!(paid >= 2 * normal - 2, "{paid} vs {normal}");
    // Stand and win: twice the reward.
    let mut run = v4(&[], &PAIR);
    short(&mut run);
    run.apply(Action::Stand).unwrap();
    run.due = run.settled + 1;
    run.take_events();
    run.apply(Action::Play(0b1)).unwrap();
    let reward = run.take_events().into_iter().find_map(|e| if let Event::FightEnded { cleared: true, reward, .. } = e { Some(reward) } else { None });
    let interest = run.embers.min(30) / 10; // at most 3
    assert!(reward.unwrap() >= 2 * clear_reward(0), "{reward:?} {interest}");
    // v0.3 has none.
    let mut run = Run::new([3u8; 32], &[], false).unwrap();
    run.hands_left = 1;
    run.due = 10_000;
    run.apply(Action::Play(0b1)).unwrap();
    assert!(run.pending.is_none() && run.phase == Phase::Auction);
}

// ------------------------------------------------------------------------------------------------ the rival

#[test]
fn the_rival_takes_the_dearest_page_and_curses_the_warden() {
    let mut run = v4(&[], &PAIR);
    clear_fight(&mut run);
    run.offers = [Some(Offer::Page(B1)), Some(Offer::Page(B7)), Some(Offer::Arcana(0)), None];
    run.offer_editions = [0; 4];
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.rival, vec![B7]);
    // The next fight is a Warden's (fight 2): it gets the curses.
    run.rival = vec![B4, B1];
    clear_fight(&mut run);
    run.offers = [None; 4];
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.fight, 2);
    assert_eq!(run.curses, vec![Curse::Mute(Cond::Suit(STAR)), Curse::DueUp(10)]);
    let due = DUES[2] * 110 / 100;
    assert_eq!(run.due, due);
    // The Star 7 adds no Chips of its own.
    set_hand(&mut run, &PAIR);
    assert_eq!(settle(&run, 0b11), (12 + 7) * 2);
    // After the Warden, a new night.
    clear_fight(&mut run);
    assert!(run.rival.is_empty() && run.curses.is_empty());
}

#[test]
fn curses_tax_drain_and_shorten() {
    let mut run = v4(&[], &PAIR);
    run.fight = 1;
    run.rival = vec![30 + 4, 8, 20, 18, 13]; // Final Notice, Pawn Ticket, Gravedigger, Ember Pump, Midnight Deed
    clear_fight(&mut run);
    run.offers = [None; 4];
    run.embers = 30;
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.hands_left, BASE_HANDS - 1);
    assert_eq!(run.discards_left, BASE_DISCARDS - 1);
    assert_eq!(run.rake_cost(), 3 + 2);
    assert_eq!(run.stoke_cost(), 2 + 1);
    assert_eq!(run.embers, 30 - 3);
}

// ------------------------------------------------------------------------------------------------ endless

#[test]
fn endless_nights_after_the_ninth() {
    let ninth = || {
        let mut run = v4(&[], &PAIR);
        run.fight = 8;
        run.fights_passed = 8;
        clear_fight(&mut run);
        assert_eq!(run.pending, Some(Pending::Endless));
        run
    };
    let mut run = ninth();
    run.apply(Action::CashOut).unwrap();
    assert_eq!(run.status, Some(Status::Cleared));
    let mut run = ninth();
    run.apply(Action::GoOn).unwrap();
    assert!(run.offers.iter().any(|o| o.is_some()));
    run.apply(Action::LeaveAuction).unwrap();
    assert_eq!(run.fight, 9);
    assert_eq!(run.due, 8_000 * 17 / 10);
    // Failing in the endless nights still counts as cleared.
    run.embers = 0;
    run.debt = run.debt_limit();
    run.hands_left = 1;
    set_hand(&mut run, &PAIR);
    run.apply(Action::Play(0b1)).unwrap();
    run.apply(Action::Settle).unwrap();
    assert_eq!(run.status, Some(Status::Cleared));
    assert_eq!(run.result().unwrap().fights_passed, 9);
}

// ------------------------------------------------------------------------------------------------ ledgers

#[test]
fn starting_ledgers() {
    let at = |deck: u8| Run::start([4u8; 32], &[], false, &RULES_V4, RunConfig { deck, ..RunConfig::default() }).unwrap();
    let two_ink = at(DECK_TWO_INK);
    assert_eq!(two_ink.deck.len(), 52);
    assert!(two_ink.deck.iter().all(|c| c.suit == STAR || c.suit == COG));
    let copper = at(DECK_COPPER);
    assert_eq!(copper.deck.len(), 40);
    assert!(copper.deck.iter().all(|c| c.rank > 4 && (c.seal == SEAL_BRASS) == (c.suit == COG)));
    let red = at(DECK_RED_INK);
    assert_eq!((red.debt, red.embers, red.debt_limit()), (5, 22, DEBT_LIMIT + 10));
    // Ledgers that make hands easy have dearer Dues.
    assert_eq!(at(DECK_TWO_INK).due, DUES[0] * 170 / 100);
    assert_eq!(at(DECK_COPPER).due, DUES[0] * 175 / 100);
    assert_eq!(at(DECK_ASTROLABE).due, DUES[0] * 125 / 100);
    let mut astro = at(DECK_ASTROLABE);
    assert_eq!(astro.hand_levels[HandType::Flush as usize], 2);
    clear_fight(&mut astro);
    astro.arcana = vec![A_STAR_MAP, A_STAR_MAP];
    assert_eq!(astro.apply(Action::UseArcana { slot: 0, mask: 0, param: HandType::Pair as u8 }), Err(Error::BadParam));
    astro.apply(Action::UseArcana { slot: 0, mask: 0, param: HandType::Three as u8 }).unwrap();
    // Not a ledger the rules have; v0.3 has only the standard one.
    assert_eq!(Run::start([4u8; 32], &[], false, &RULES_V4, RunConfig { deck: 5, ..RunConfig::default() }).err(), Some(Error::BadParam));
    assert_eq!(Run::start([4u8; 32], &[], false, &RULES_V3, RunConfig { deck: 1, ..RunConfig::default() }).err(), Some(Error::BadParam));
}

#[test]
fn locked_pages_never_reach_the_auction() {
    // Everything but Soot-Stained Folio and Fog City Star Chart locked.
    let locked = !((1u64 << B1) | (1u64 << B4));
    let mut run = Run::start([5u8; 32], &[], false, &RULES_V4, RunConfig { locked, ..RunConfig::default() }).unwrap();
    clear_fight(&mut run);
    run.embers = 200;
    for _ in 0..12 {
        for o in run.offers.iter().flatten() {
            if let Offer::Page(p) = o {
                assert!(*p == B1 || *p == B4, "{p}");
            }
        }
        run.apply(Action::Reroll).unwrap();
    }
}

#[test]
fn the_best_play_is_kept() {
    let mut run = v4(&[], &PAIR);
    run.apply(Action::Play(0b11)).unwrap();
    assert_eq!((run.best_play, run.best_hand), (52, HandType::Pair as u8));
}

#[test]
fn expansion_tapes_carry_the_ledger_and_locks_and_replay() {
    let tape = Tape {
        version: 4,
        ruleset: ruleset_hash_of(4),
        block_hash: [9; 32],
        out_point: [8; 36],
        loadout: vec![1],
        rate: 2,
        deck: DECK_COPPER,
        locked: 1 << B1,
        actions: vec![Action::Concede],
    };
    let back = Tape::decode(&tape.encode()).unwrap();
    assert_eq!(back, tape);
    let result = replay_any(&back).unwrap();
    let mut run = Run::start(tape.seed(), &tape.loadout, false, &RULES_V4, RunConfig { rate: 2, deck: DECK_COPPER, locked: 1 << B1 }).unwrap();
    run.apply(Action::Concede).unwrap();
    assert_eq!(result.state_hash, run.state_hash());
    // Another ledger is another run.
    let mut other = tape.clone();
    other.deck = DECK_STANDARD;
    assert_ne!(replay_any(&other).unwrap().state_hash, result.state_hash);
}
