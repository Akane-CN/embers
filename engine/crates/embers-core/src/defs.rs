//! Content as data: what each Page card, Seal and Warden does, written in a small vocabulary that the engine
//! interprets (run.rs). A new card is a new entry here, not new code, as long as the vocabulary has its parts; a
//! new mechanic is a new word in the vocabulary (and one place in run.rs that reads it).
//!
//! The vocabulary follows the settlement order of RULES §6:
//!
//! - `Timing`: when a page acts. `ScoringCard`: once for each scoring card (and again for each retrigger), after
//!   the card's chips and Seal. `Play`: once per play, after the scoring cards, slot by slot from the left.
//! - `Cond`: whether it acts (the card's suit or rank, the hand type, the number of cards played).
//! - `Effect`: what it does: add Chips, add Mult (whole numbers), or multiply the Mult (in hundredths, ×1.3 is 130).
//! - `Amount`: a number, or one that grows with the run's state (`Var`): base + var × num ÷ den, rounded down.
//! - A page may also retrigger the first scoring card, or cost Embers at the start of every fight (`upkeep`).
//!
//! Every number is an integer and the order is fixed, so the same tape gives the same result on chain, in the
//! browser and in the simulator.

use crate::cards::{HandType, BISHOP, CANDLE, COG, KING, STAR, STONE};
use crate::content::PageId;

/// When a page acts during a play.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Timing {
    ScoringCard,
    Play,
}

/// Run state an amount can grow with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Var {
    /// Stokes made so far this run.
    StokesTotal,
    /// Cards discarded so far this fight.
    DiscardedThisFight,
    /// Discards left this fight.
    DiscardsLeft,
    /// Embers held now.
    EmbersHeld,
}

/// base + var × num ÷ den (rounded down), or just base.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Amount {
    pub base: u64,
    pub per: Option<(Var, u64, u64)>,
}

impl Amount {
    pub const fn of(n: u64) -> Self {
        Self { base: n, per: None }
    }
    pub const fn per(base: u64, var: Var, num: u64, den: u64) -> Self {
        Self { base, per: Some((var, num, den)) }
    }
}

/// Whether a page acts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cond {
    Always,
    /// The scoring card is of this suit (ScoringCard timing).
    Suit(u8),
    /// The scoring card has one of these ranks (ScoringCard timing): bit r for rank r (`ranks`).
    RankIn(u16),
    /// The play's hand type is one of these: bit t for hand type t (`hands`).
    HandIn(u16),
    /// Exactly this many cards were played.
    CardsPlayed(u8),
}

/// What a page or a Seal does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    Chips(Amount),
    /// + Mult, in whole numbers.
    Mult(Amount),
    /// × Mult, in hundredths (rounded down).
    Times(u64),
}

/// A Page card (Ledger card or Borrowed page).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PageDef {
    pub timing: Timing,
    pub cond: Cond,
    /// When `cond` holds.
    pub then: &'static [Effect],
    /// When it does not.
    pub otherwise: &'static [Effect],
    /// Extra times the first scoring card is scored.
    pub retrigger_first: u8,
    /// Embers paid at the start of every fight (the run is Extinguished if they cannot be paid, even by borrowing).
    pub upkeep: u32,
}

const fn page(timing: Timing, cond: Cond, then: &'static [Effect]) -> PageDef {
    PageDef { timing, cond, then, otherwise: &[], retrigger_first: 0, upkeep: 0 }
}

/// A set of hand types, as Cond::HandIn takes it.
pub const fn hands(t: &[HandType]) -> u16 {
    let mut m = 0u16;
    let mut i = 0;
    while i < t.len() {
        m |= 1 << t[i] as u16;
        i += 1;
    }
    m
}

/// A set of ranks, as Cond::RankIn takes it.
pub const fn ranks(r: &[u8]) -> u16 {
    let mut m = 0u16;
    let mut i = 0;
    while i < r.len() {
        m |= 1 << r[i];
        i += 1;
    }
    m
}

const STRAIGHTS_AND_FLUSHES: u16 = hands(&[HandType::Straight, HandType::Flush, HandType::StraightFlush]);

/// The 14 Page cards of rules v0.3, by PageId (RULES §9, §10.1).
pub const PAGES: [PageDef; 14] = [
    // L1 Star Chart Fragment: Straight, Flush or Straight flush +12 Mult; any other hand +1 Mult.
    PageDef { otherwise: &[Effect::Mult(Amount::of(1))], ..page(Timing::Play, Cond::HandIn(STRAIGHTS_AND_FLUSHES), &[Effect::Mult(Amount::of(12))]) },
    // L2 Brass Gear: Cog suit +16 Chips.
    page(Timing::ScoringCard, Cond::Suit(COG), &[Effect::Chips(Amount::of(16))]),
    // L3 Vigil Candle: +1 Mult, plus +1 Mult per 3 Stokes so far this run.
    page(Timing::Play, Cond::Always, &[Effect::Mult(Amount::per(1, Var::StokesTotal, 1, 3))]),
    // L4 Ledger of the Dead: +2 Chips per card discarded this fight.
    page(Timing::Play, Cond::Always, &[Effect::Chips(Amount::per(0, Var::DiscardedThisFight, 2, 1))]),
    // L5 Mirrored Contract: the first scoring card is retriggered 1 extra time.
    PageDef { retrigger_first: 1, ..page(Timing::ScoringCard, Cond::Always, &[]) },
    // L6 The Nameless Leaf: ×2 Mult; 2 Embers at the start of every fight.
    PageDef { upkeep: 2, ..page(Timing::Play, Cond::Always, &[Effect::Times(200)]) },
    // B1 Soot-Stained Folio: +3 Mult.
    page(Timing::Play, Cond::Always, &[Effect::Mult(Amount::of(3))]),
    // B2 Railway Timetable: Two pair or Full house +30 Chips.
    page(Timing::Play, Cond::HandIn(hands(&[HandType::TwoPair, HandType::FullHouse])), &[Effect::Chips(Amount::of(30))]),
    // B3 Pawn Ticket: +2 Mult per discard remaining this fight.
    page(Timing::Play, Cond::Always, &[Effect::Mult(Amount::per(0, Var::DiscardsLeft, 2, 1))]),
    // B4 Fog City Star Chart: Star suit +3 Mult.
    page(Timing::ScoringCard, Cond::Suit(STAR), &[Effect::Mult(Amount::of(3))]),
    // B5 Candle Tears: Candle suit ×1.15 Mult.
    page(Timing::ScoringCard, Cond::Suit(CANDLE), &[Effect::Times(115)]),
    // B6 Clockwork Eye: Bishop or King +15 Chips, +2 Mult.
    page(Timing::ScoringCard, Cond::RankIn(ranks(&[BISHOP, KING])), &[Effect::Chips(Amount::of(15)), Effect::Mult(Amount::of(2))]),
    // B7 Graveyard Bell: when 5 cards are played ×1.3 Mult.
    page(Timing::Play, Cond::CardsPlayed(5), &[Effect::Times(130)]),
    // B8 Midnight Deed: +1 Mult per 8 Embers held.
    page(Timing::Play, Cond::Always, &[Effect::Mult(Amount::per(0, Var::EmbersHeld, 1, 8))]),
];

pub fn page_def(p: PageId) -> &'static PageDef {
    &PAGES[p as usize]
}

/// A Seal (RULES §10.3).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SealDef {
    /// When the card scores (before the scoring-card pages).
    pub on_score: &'static [Effect],
    /// After the play, a 1-in-n chance that the card shatters (is removed from the deck); 0 never.
    pub shatter_one_in: u64,
    /// Embers paid for each such card still in hand when the fight ends.
    pub held_at_fight_end: u32,
}

const fn seal(on_score: &'static [Effect]) -> SealDef {
    SealDef { on_score, shatter_one_in: 0, held_at_fight_end: 0 }
}

/// By seal number: none, Ember, Copper (Brass), Glass, Wax.
pub const SEALS: [SealDef; 5] = [
    seal(&[]),
    seal(&[Effect::Mult(Amount::of(4))]),
    seal(&[Effect::Chips(Amount::of(30))]),
    SealDef { shatter_one_in: 4, ..seal(&[Effect::Times(150)]) },
    SealDef { held_at_fight_end: 1, ..seal(&[]) },
];

pub fn seal_def(s: u8) -> &'static SealDef {
    SEALS.get(s as usize).unwrap_or(&SEALS[0])
}

/// A Warden's rule (RULES §8).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WardenDef {
    /// Cards of this suit score no chips (they still count toward the hand type).
    pub blank_suit: Option<u8>,
    /// After each play, before drawing, the rightmost card in hand is discarded (not a discard: it uses none and
    /// does not count as a discarded card).
    pub discard_rightmost_after_play: bool,
    /// Every play must be exactly this many cards (all cards in hand if fewer).
    pub exact_play: Option<u8>,
    /// Each Stoke costs this much more.
    pub stoke_surcharge: u32,
}

const NO_RULE: WardenDef = WardenDef { blank_suit: None, discard_rightmost_after_play: false, exact_play: None, stoke_surcharge: 0 };

/// The Lighthouse Deacon, the Brass Councillor, the Midnight Inspector.
pub const WARDENS: [WardenDef; 3] = [
    WardenDef { blank_suit: Some(STONE), ..NO_RULE },
    WardenDef { discard_rightmost_after_play: true, ..NO_RULE },
    WardenDef { exact_play: Some(5), stoke_surcharge: 1, ..NO_RULE },
];

pub fn warden_def(w: u8) -> &'static WardenDef {
    &WARDENS[w as usize]
}
