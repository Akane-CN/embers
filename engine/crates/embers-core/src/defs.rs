//! Content as data: what each Page card, Seal and Warden does, written in a small vocabulary that the engine
//! interprets (run.rs). A new card is a new entry here, not new code, as long as the vocabulary has its parts; a
//! new mechanic is a new word in the vocabulary (and one place in run.rs that reads it).
//!
//! The vocabulary follows the settlement order of RULES §6:
//!
//! - A page has `clauses`. Each clause has a `Timing`, a `Cond` and the `Effect`s it has when the condition holds
//!   (`then`) or not (`otherwise`), at most `limit` times per play (0: no limit).
//! - `Timing`:
//!   - `ScoringCard`: for each scoring card (again for each retrigger), after the card's chips and Seal.
//!   - `Play`: once per play, after the scoring cards, slot by slot from the left.
//!   - `Discard`: for each card discarded (v4).
//!   - `FightCleared`: when a play clears the fight (v4).
//! - `Cond`: the card's suit, rank or Seal, the hand type, the number of cards played, being in debt.
//! - `Effect`: add Chips; add Mult (whole numbers); multiply the Mult (hundredths: ×1.3 is 130). And (v4): gain
//!   Embers, Seal the scoring card, level the played hand type, bank Mult for the next play, gain a discard.
//! - `Amount`: base + var × num ÷ den (rounded down), where `Var` is a piece of the run's state.
//! - A page may also retrigger the first scoring cards, cost Embers at the start of every fight (`upkeep`), add to
//!   what a Stoke gives, change a rule's number (`RuleMods`), and have a `Special` ability (copy the page to its
//!   right; turn overkill into Embers).
//! - Covenants (v4): a Ledger card with `resonance` is stronger for each other page of its covenant in the slots.
//!
//! Every number is an integer and the order is fixed, so the same tape gives the same result on chain, in the
//! browser and in the simulator. The rulesets (ruleset.rs) are tables of these.

use crate::cards::{HandType, BISHOP, CANDLE, COG, KING, RULE_ALL_SCORE, RULE_FOUR_CARDS, RULE_GAPS, RULE_SUIT_PAIRS, SEAL_BRASS, STAR, STONE};

/// When a clause acts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Timing {
    ScoringCard,
    Play,
    /// For each card discarded (a Discard action; not the Brass Councillor's discard).
    Discard,
    /// When a play meets the fight's Due.
    FightCleared,
    /// When a fight starts, after the Due is set and the hand drawn (expansion).
    FightStart,
    /// For each card left in hand when a play scores, after the scoring cards (expansion).
    Held,
    /// When the auction is rerolled (expansion).
    Reroll,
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
    /// Debt now.
    Debt,
    /// Cards in the deck that carry a Seal.
    SealedInDeck,
    /// The level of the hand type being played.
    PlayedHandLevel,
    /// Different covenants among the pages in the slots.
    DistinctCovenants,
    /// Other pages in the slots of this page's covenant.
    OtherCovenantPages,
    /// This page's own counter (expansion: pages that grow).
    Counter,
    /// Cards discarded so far this run (expansion).
    DiscardedThisRun,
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

/// Whether a clause acts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cond {
    Always,
    /// The card (scoring or discarded) is of this suit.
    Suit(u8),
    /// The card has one of these ranks: bit r for rank r (`ranks`).
    RankIn(u16),
    /// The card has no Seal.
    Unsealed,
    /// The card has a Seal.
    Sealed,
    /// The card is of this suit and has a Seal.
    SuitSealed(u8),
    /// The card is of this suit and has no Seal.
    SuitUnsealed(u8),
    /// The hand type played is one of these: bit t for hand type t (`hands`).
    HandIn(u16),
    /// Exactly this many cards were played.
    CardsPlayed(u8),
    /// The run is in debt.
    InDebt,
    /// This is the fight's first play (expansion).
    FirstHand,
    /// This is the fight's last play: no hand left after it (expansion).
    LastHand,
    /// The fight is a Warden's (expansion).
    WardenFight,
    /// The card's suit is one of these: bit s for suit s (expansion).
    SuitIn(u8),
}

/// What a clause or a Seal does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    Chips(Amount),
    /// + Mult, in whole numbers.
    Mult(Amount),
    /// × Mult, in hundredths (rounded down).
    Times(u64),
    /// + Embers, at once.
    GainEmbers(Amount),
    /// The scoring card gets this Seal (in the deck: it keeps it).
    SealCard(u8),
    /// The hand type played (or that cleared the fight) gains a level.
    LevelPlayedHand,
    /// + Mult on the next play (whole numbers; this fight only).
    BankMult(Amount),
    /// + one discard this fight.
    GainDiscard,
    /// Adds to this page's counter (expansion; it does not go below 0).
    Grow(i16),
    /// × Mult by an amount, in hundredths (expansion).
    TimesAmount(Amount),
}

/// One rule of a page: when, whether, what; at most `limit` times per play (0: no limit).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Clause {
    pub timing: Timing,
    pub cond: Cond,
    pub then: &'static [Effect],
    pub otherwise: &'static [Effect],
    pub limit: u8,
}

pub const fn clause(timing: Timing, cond: Cond, then: &'static [Effect]) -> Clause {
    Clause { timing, cond, then, otherwise: &[], limit: 0 }
}

/// The six covenants (v4); `None` for pages of no covenant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Covenant {
    None,
    Astral,
    Forge,
    Blood,
    Epitaph,
    Mirror,
    Nameless,
}

/// Changes a page makes to the rules while it is in a slot (added up over the slots).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RuleMods {
    /// Embers a Rake costs (the rules: 3), plus this (not below 0).
    pub rake_cost: i8,
    /// Rakes allowed per fight (the rules: 2), plus this.
    pub rake_limit: i8,
    /// The debt limit (the rules: 15), plus this.
    pub debt_limit: u8,
    /// Embers a Stoke costs before the fight's other Stokes and surcharges (the rules: 2), plus this (not below 1).
    pub stoke_cost: i8,
    /// Page slots (the rules: 5), plus this (expansion).
    pub page_slots: u8,
    /// Every hand type counts this many levels higher (expansion).
    pub hand_levels: u8,
    /// Hands per fight (the rules: 4), plus this (expansion).
    pub hands: u8,
}

pub const NO_MODS: RuleMods = RuleMods { rake_cost: 0, rake_limit: 0, debt_limit: 0, stoke_cost: 0, page_slots: 0, hand_levels: 0, hands: 0 };

/// What a page can do that no clause says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Special {
    None,
    /// Acts as the page in the slot to its right (if any, and not another copy).
    CopyRight,
    /// The part of a play above the fight's Due becomes Embers: `per_quarter` for each 25% of the Due, at most
    /// `cap` per fight.
    OverkillEmbers { per_quarter: u32, cap: u32 },
    /// At the end of each fight, 1 chance in `one_in` that the page is lost (expansion).
    Fragile { one_in: u64 },
    /// Its sell value rises by `per_fight` Embers at the end of each fight (expansion).
    Savings { per_fight: u32 },
    /// At the start of each fight, destroys the Borrowed page to its right; its counter gains `times` × that page's
    /// sell value (expansion).
    Sacrifice { times: u32 },
    /// The fight's first play scores every scoring card once more (expansion).
    RetriggerFirstHand,
}

/// What a fight suffers for each page the rival collector took (expansion, RULES v4 §rival): the Warden fight of
/// the night adds the curses of every page taken since the last Warden.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Curse {
    None,
    /// Matching scoring cards add no Chips of their own (a card condition).
    Mute(Cond),
    /// Matching plays settle for half (a hand or played-cards condition).
    Halve(Cond),
    /// The Due +n%.
    DueUp(u64),
    /// Each Stoke costs n Embers more.
    StokeTax(u32),
    /// Each Rake costs n Embers more.
    RakeTax(u32),
    /// One hand fewer.
    FewerHands,
    /// One discard fewer.
    FewerDiscards,
    /// Lose n Embers when the fight starts (borrowing if need be).
    Drain(u32),
    /// Repeats the night's first other curse; with none, the Due +15%.
    Echo,
}

/// Editions (expansion): one byte on a page in a slot.
pub const EDITION_NONE: u8 = 0;
/// + Chips (GILT_CHIPS).
pub const EDITION_GILT: u8 = 1;
/// + Mult (HOLO_MULT).
pub const EDITION_HOLO: u8 = 2;
/// × Mult (ILLUMINATED_TIMES).
pub const EDITION_ILLUMINATED: u8 = 3;
/// Takes no slot.
pub const EDITION_BLANK: u8 = 4;

/// What the editions do: Gilt adds Chips, Holographic adds Mult, Illuminated multiplies the Mult (hundredths).
pub const GILT_CHIPS: u64 = 5;
pub const HOLO_MULT: u64 = 1;
pub const ILLUMINATED_TIMES: u64 = 110;

/// What an edition adds to a page's price at the auction.
pub const fn edition_price(e: u8) -> u32 {
    match e {
        EDITION_GILT => 2,
        EDITION_HOLO => 3,
        EDITION_ILLUMINATED | EDITION_BLANK => 5,
        _ => 0,
    }
}

/// A Page card (Ledger card or Borrowed page).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PageDef {
    pub clauses: &'static [Clause],
    /// The first `retrigger_cards` scoring cards are scored `retrigger_times` extra times.
    pub retrigger_cards: Amount,
    pub retrigger_times: u8,
    /// Embers paid at the start of every fight (the run is Extinguished if they cannot be paid, even by borrowing).
    pub upkeep: u32,
    /// Mult each Stoke adds, on top of the rules' 3.
    pub stoke_bonus: Amount,
    pub mods: RuleMods,
    pub covenant: Covenant,
    /// Each other page of its covenant in the slots raises this page's numbers by this many percent (its amounts;
    /// for a ×Mult, what it adds above ×1).
    pub resonance: u64,
    pub special: Special,
    /// Hand rules it brings (`cards::RULE_*`; expansion).
    pub hand_rules: u8,
    /// Its counter when it enters a slot, and whether it is lost when the counter reaches 0 (expansion).
    pub counter_start: u16,
    pub burns_out: bool,
}

pub const fn page(clauses: &'static [Clause]) -> PageDef {
    PageDef {
        clauses,
        retrigger_cards: Amount::of(0),
        retrigger_times: 0,
        upkeep: 0,
        stoke_bonus: Amount::of(0),
        mods: NO_MODS,
        covenant: Covenant::None,
        resonance: 0,
        special: Special::None,
        hand_rules: 0,
        counter_start: 0,
        burns_out: false,
    }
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
const PAIRS_OF_PAIRS: u16 = hands(&[HandType::TwoPair, HandType::FullHouse]);
const COURTS: u16 = ranks(&[BISHOP, KING]);
const KINGS: u16 = ranks(&[KING]);
const TWO_PAIR: u16 = hands(&[HandType::TwoPair]);
const STRAIGHT: u16 = hands(&[HandType::Straight]);
const FLUSH_OR_STRAIGHT: u16 = hands(&[HandType::Flush, HandType::Straight]);

use Cond::*;
use Timing::*;

// ------------------------------------------------------------------------------------------------- rules v0.3

/// The 14 Page cards of rules v0.3, by PageId (RULES §9, §10.1). What is deployed on chain.
pub const PAGES_V3: [PageDef; 14] = [
    // L1 Star Chart Fragment: Straight, Flush or Straight flush +12 Mult; any other hand +1 Mult.
    page(&[Clause { otherwise: &[Effect::Mult(Amount::of(1))], ..clause(Play, HandIn(STRAIGHTS_AND_FLUSHES), &[Effect::Mult(Amount::of(12))]) }]),
    // L2 Brass Gear: Cog suit +16 Chips.
    page(&[clause(ScoringCard, Suit(COG), &[Effect::Chips(Amount::of(16))])]),
    // L3 Vigil Candle: +1 Mult, plus +1 Mult per 3 Stokes so far this run.
    page(&[clause(Play, Always, &[Effect::Mult(Amount::per(1, Var::StokesTotal, 1, 3))])]),
    // L4 Ledger of the Dead: +2 Chips per card discarded this fight.
    page(&[clause(Play, Always, &[Effect::Chips(Amount::per(0, Var::DiscardedThisFight, 2, 1))])]),
    // L5 Mirrored Contract: the first scoring card is retriggered 1 extra time.
    PageDef { retrigger_cards: Amount::of(1), retrigger_times: 1, ..page(&[]) },
    // L6 The Nameless Leaf: ×2 Mult; 2 Embers at the start of every fight.
    PageDef { upkeep: 2, ..page(&[clause(Play, Always, &[Effect::Times(200)])]) },
    // B1 Soot-Stained Folio: +3 Mult.
    page(&[clause(Play, Always, &[Effect::Mult(Amount::of(3))])]),
    // B2 Railway Timetable: Two pair or Full house +30 Chips.
    page(&[clause(Play, HandIn(PAIRS_OF_PAIRS), &[Effect::Chips(Amount::of(30))])]),
    // B3 Pawn Ticket: +2 Mult per discard remaining this fight.
    page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::DiscardsLeft, 2, 1))])]),
    // B4 Fog City Star Chart: Star suit +3 Mult.
    page(&[clause(ScoringCard, Suit(STAR), &[Effect::Mult(Amount::of(3))])]),
    // B5 Candle Tears: Candle suit ×1.15 Mult.
    page(&[clause(ScoringCard, Suit(CANDLE), &[Effect::Times(115)])]),
    // B6 Clockwork Eye: Bishop or King +15 Chips, +2 Mult.
    page(&[clause(ScoringCard, RankIn(COURTS), &[Effect::Chips(Amount::of(15)), Effect::Mult(Amount::of(2))])]),
    // B7 Graveyard Bell: when 5 cards are played ×1.3 Mult.
    page(&[clause(Play, CardsPlayed(5), &[Effect::Times(130)])]),
    // B8 Midnight Deed: +1 Mult per 8 Embers held.
    page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::EmbersHeld, 1, 8))])]),
];

// ------------------------------------------------------------------------------------------------- rules v4

/// Every Ledger card's resonance in v4: +25% for each other page of its covenant.
const RESONANCE: u64 = 25;

/// The 23 Page cards of rules v4 (docs/design/v4.md): ids 0–13 keep their v0.3 names, 14–22 are new. Their
/// numbers are the audits' (docs/design/v4-tuning.md).
pub const PAGES_V4: [PageDef; 41] = [
    // 0 L1 Star Chart Fragment (Astral core): Straight, Flush or Straight flush +3 Mult; other hands +1.
    PageDef {
        covenant: Covenant::Astral,
        resonance: RESONANCE,
        ..page(&[Clause { otherwise: &[Effect::Mult(Amount::of(1))], ..clause(Play, HandIn(STRAIGHTS_AND_FLUSHES), &[Effect::Mult(Amount::of(3))]) }])
    },
    // 1 L2 Brass Gear (Forge core): Cog cards +16 Chips; sealed Cog cards +8 more.
    PageDef {
        covenant: Covenant::Forge,
        resonance: RESONANCE,
        ..page(&[clause(ScoringCard, Suit(COG), &[Effect::Chips(Amount::of(16))]), clause(ScoringCard, SuitSealed(COG), &[Effect::Chips(Amount::of(8))])])
    },
    // 2 L3 Vigil Candle (Blood core): Stokes cost 1 Ember less; each Stoke gives +5 Mult more (+8 in all).
    PageDef { covenant: Covenant::Blood, resonance: RESONANCE, stoke_bonus: Amount::of(5), mods: RuleMods { stoke_cost: -1, ..NO_MODS }, ..page(&[]) },
    // 3 L4 Ledger of the Dead (Epitaph core): +1 Mult per 3 cards discarded this fight.
    PageDef { covenant: Covenant::Epitaph, resonance: RESONANCE, ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::DiscardedThisFight, 1, 3))])]) },
    // 4 L5 Mirrored Contract (Mirror core): the first scoring card scores again; one card more for every
    //   2 other Mirror pages.
    PageDef { covenant: Covenant::Mirror, retrigger_cards: Amount::per(1, Var::OtherCovenantPages, 1, 2), retrigger_times: 1, ..page(&[]) },
    // 5 L6 The Nameless Leaf (Nameless core): ×1.5 Mult, ×1.8 while in debt; 2 Embers at the start of every fight.
    PageDef {
        covenant: Covenant::Nameless,
        resonance: RESONANCE,
        upkeep: 2,
        ..page(&[Clause { otherwise: &[Effect::Times(150)], ..clause(Play, InDebt, &[Effect::Times(180)]) }])
    },
    // 6 B1 Soot-Stained Folio (bridge): +2 Mult for each different covenant in the slots.
    page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::DistinctCovenants, 2, 1))])]),
    // 7 B2 Railway Timetable (bridge): Two pair or a Full house: +30 Chips and a discard.
    page(&[clause(Play, HandIn(PAIRS_OF_PAIRS), &[Effect::Chips(Amount::of(30)), Effect::GainDiscard])]),
    // 8 B3 Pawn Ticket (Nameless): +3 Mult per discard left this fight.
    PageDef { covenant: Covenant::Nameless, ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::DiscardsLeft, 3, 1))])]) },
    // 9 B4 Fog City Star Chart (Astral): Star cards +3 Mult.
    PageDef { covenant: Covenant::Astral, ..page(&[clause(ScoringCard, Suit(STAR), &[Effect::Mult(Amount::of(3))])]) },
    // 10 B5 Candle Tears (Blood): Candle cards +1 Ember (at most 2 a play).
    PageDef { covenant: Covenant::Blood, ..page(&[Clause { limit: 2, ..clause(ScoringCard, Suit(CANDLE), &[Effect::GainEmbers(Amount::of(1))]) }]) },
    // 11 B6 Clockwork Eye (Mirror): Bishop or King +10 Chips, +2 Mult.
    PageDef { covenant: Covenant::Mirror, ..page(&[clause(ScoringCard, RankIn(COURTS), &[Effect::Chips(Amount::of(10)), Effect::Mult(Amount::of(2))])]) },
    // 12 B7 Graveyard Bell (bridge): exactly 5 cards played ×1.3 Mult.
    page(&[clause(Play, CardsPlayed(5), &[Effect::Times(130)])]),
    // 13 B8 Midnight Deed (Blood): +1 Mult per 4 Embers held.
    PageDef { covenant: Covenant::Blood, ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::EmbersHeld, 1, 4))])]) },
    // 14 Orrery (Astral): a Straight, Flush or Straight flush that clears the fight gains a level.
    PageDef { covenant: Covenant::Astral, ..page(&[clause(FightCleared, HandIn(STRAIGHTS_AND_FLUSHES), &[Effect::LevelPlayedHand])]) },
    // 15 Star Annotations (Astral): + Chips = the played hand type's level × 15.
    PageDef { covenant: Covenant::Astral, ..page(&[clause(Play, Always, &[Effect::Chips(Amount::per(0, Var::PlayedHandLevel, 15, 1))])]) },
    // 16 Bellows (Forge): +1 Mult; the first unsealed Cog card to score in a play gets a Copper Seal.
    PageDef {
        covenant: Covenant::Forge,
        ..page(&[clause(Play, Always, &[Effect::Mult(Amount::of(1))]), Clause { limit: 1, ..clause(ScoringCard, SuitUnsealed(COG), &[Effect::SealCard(SEAL_BRASS)]) }])
    },
    // 17 Rivet Ledger (Forge): +2 Mult, and +1 Mult for every 4 sealed cards in the deck.
    PageDef { covenant: Covenant::Forge, ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(2, Var::SealedInDeck, 1, 4))])]) },
    // 18 Ember Pump (Blood): overkill becomes Embers, 2 per 25% of the Due, at most 8 a fight; Stokes cost 1 Ember
    //   less and give +5 Mult more.
    PageDef {
        covenant: Covenant::Blood,
        special: Special::OverkillEmbers { per_quarter: 2, cap: 8 },
        stoke_bonus: Amount::of(5),
        mods: RuleMods { stoke_cost: -1, ..NO_MODS },
        ..page(&[])
    },
    // 19 Epitaph (Epitaph): each Stone card discarded: +3 Mult on the next play.
    PageDef { covenant: Covenant::Epitaph, ..page(&[clause(Discard, Suit(STONE), &[Effect::BankMult(Amount::of(3))])]) },
    // 20 Gravedigger (Epitaph): Rake costs 1 Ember (not 3), up to 3 a fight (not 2); +3 Chips, and +1 Chip per card
    //   discarded this fight.
    PageDef {
        covenant: Covenant::Epitaph,
        mods: RuleMods { rake_cost: -2, rake_limit: 1, ..NO_MODS },
        ..page(&[clause(Play, Always, &[Effect::Chips(Amount::per(3, Var::DiscardedThisFight, 1, 1))])])
    },
    // 21 Echo Glass (Mirror): acts as the page to its right.
    PageDef { covenant: Covenant::Mirror, special: Special::CopyRight, ..page(&[]) },
    // 22 Blank Deed (Nameless): debt limit +5; +1 Mult per point of debt.
    PageDef {
        covenant: Covenant::Nameless,
        mods: RuleMods { debt_limit: 5, ..NO_MODS },
        ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Debt, 1, 1))])])
    },
    // ---- expansion (docs/design/v4-expansion.md); placeholder names, starting numbers.
    // 23 B18 Torn Star Atlas (Astral): Flushes and Straights need only 4 cards.
    PageDef { covenant: Covenant::Astral, hand_rules: RULE_FOUR_CARDS, ..page(&[]) },
    // 24 B19 Twin Ledger (Mirror): Candle cards count as Star cards in hands (Flushes; not other pages' suit
    //   conditions); Star and Candle cards +1 Mult (at most 2 a play).
    PageDef { covenant: Covenant::Mirror, hand_rules: RULE_SUIT_PAIRS, ..page(&[Clause { limit: 2, ..clause(ScoringCard, SuitIn(1 << STAR | 1 << CANDLE), &[Effect::Mult(Amount::of(1))]) }]) },
    // 25 B20 Every Line Counts (Forge): every played card scores, and each scoring card +1 Mult (at most 2 a play).
    PageDef {
        covenant: Covenant::Forge,
        hand_rules: RULE_ALL_SCORE,
        ..page(&[Clause { limit: 2, ..clause(ScoringCard, Always, &[Effect::Mult(Amount::of(1))]) }])
    },
    // 26 B21 Skipped Page (bridge): a Straight may skip one rank, once.
    PageDef { hand_rules: RULE_GAPS, ..page(&[]) },
    // 27 B22 Compound Book (Nameless): each Two pair played: +1 Mult for the rest of the run.
    PageDef {
        covenant: Covenant::Nameless,
        ..page(&[clause(Play, HandIn(TWO_PAIR), &[Effect::Grow(1)]), clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Counter, 1, 1))])])
    },
    // 28 B23 Candle Stub (Blood): +8 Mult; −1 at the start of each fight; burns out at 0.
    PageDef {
        covenant: Covenant::Blood,
        counter_start: 9,
        burns_out: true,
        ..page(&[clause(FightStart, Always, &[Effect::Grow(-1)]), clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Counter, 1, 1))])])
    },
    // 29 B24 Debtors' List (Epitaph): ×1 Mult, and ×0.3 more for each Warden cleared while it is held.
    PageDef {
        covenant: Covenant::Epitaph,
        ..page(&[
            clause(FightCleared, WardenFight, &[Effect::Grow(1)]),
            clause(Play, Always, &[Effect::TimesAmount(Amount::per(100, Var::Counter, 30, 1))]),
        ])
    },
    // 30 B25 Borrowed Flame (Blood): ×2 Mult; at the end of each fight, 1 in 6 that it goes out.
    PageDef { covenant: Covenant::Blood, special: Special::Fragile { one_in: 6 }, ..page(&[clause(Play, Always, &[Effect::Times(200)])]) },
    // 31 B26 Promissory Note (Nameless): its sell value rises by 2 Embers each fight; +2 Mult for every 3 fights it has
    //   been held (rounded down).
    PageDef {
        covenant: Covenant::Nameless,
        special: Special::Savings { per_fight: 2 },
        ..page(&[clause(FightStart, Always, &[Effect::Grow(1)]), clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Counter, 2, 3))])])
    },
    // 32 B27 Sacrificial Knife (Epitaph): at the start of each fight, destroys the Borrowed page to its right and
    //   gains Mult equal to three times that page's sell value, for the rest of the run.
    PageDef {
        covenant: Covenant::Epitaph,
        special: Special::Sacrifice { times: 3 },
        ..page(&[clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Counter, 1, 1))])])
    },
    // 33 B28 Held Back (Mirror): each Bishop or King held in hand: ×1.3 Mult.
    PageDef { covenant: Covenant::Mirror, ..page(&[clause(Held, RankIn(COURTS), &[Effect::Times(130)])]) },
    // 34 B29 Final Notice (Nameless): the fight's last hand: ×3 Mult.
    PageDef { covenant: Covenant::Nameless, ..page(&[clause(Play, LastHand, &[Effect::Times(300)])]) },
    // 35 B30 Broker (bridge): +1.5 Mult for each auction reroll while it is held (rounded down).
    page(&[clause(Reroll, Always, &[Effect::Grow(1)]), clause(Play, Always, &[Effect::Mult(Amount::per(0, Var::Counter, 3, 2))])]),
    // ---- legendary pages (from the Soul Fragment Arcana; never at the auction).
    // 36 X1 Full Folio: +1 Page slot and +1 hand each fight.
    PageDef { mods: RuleMods { page_slots: 1, hands: 1, ..NO_MODS }, ..page(&[]) },
    // 37 X2 Endless Night: the fight's first play scores every scoring card once more.
    PageDef { special: Special::RetriggerFirstHand, ..page(&[]) },
    // 38 X3 Book Burning: every scoring card +1 Chip for each 6 cards discarded this run.
    page(&[clause(ScoringCard, Always, &[Effect::Chips(Amount::per(0, Var::DiscardedThisRun, 1, 6))])]),
    // 39 X4 Old Creditor: ×(1 + debt ÷ 5) Mult; debt limit +5.
    PageDef {
        mods: RuleMods { debt_limit: 5, ..NO_MODS },
        ..page(&[clause(Play, Always, &[Effect::TimesAmount(Amount::per(100, Var::Debt, 100, 5))])])
    },
    // 40 X5 Stars Aligned: every hand type counts 1 level higher; 1 Ember at the start of every fight.
    PageDef { upkeep: 1, mods: RuleMods { hand_levels: 1, ..NO_MODS }, ..page(&[]) },
];

/// The curse of each page of rules v4 (by id), for the rival collector (expansion). Ledger cards and legendary pages
/// are never at the auction, so they have none.
pub const CURSES_V4: [Curse; 41] = {
    use Curse::*;
    const NONE: Curse = Curse::None;
    [
        NONE, NONE, NONE, NONE, NONE, NONE,
        DueUp(10),                                // B1 Soot-Stained Folio
        Halve(HandIn(PAIRS_OF_PAIRS)),            // B2 Railway Timetable
        FewerDiscards,                            // B3 Pawn Ticket
        Mute(Suit(STAR)),                         // B4 Fog City Star Chart
        Mute(Suit(CANDLE)),                       // B5 Candle Tears
        Mute(RankIn(COURTS)),                     // B6 Clockwork Eye
        Halve(CardsPlayed(5)),                    // B7 Graveyard Bell
        Drain(3),                                 // B8 Midnight Deed
        Halve(HandIn(STRAIGHTS_AND_FLUSHES)),     // B9 Orrery
        DueUp(10),                                // B10 Star Annotations
        Mute(Suit(COG)),                          // B11 Bellows
        Mute(Sealed),                             // B12 Rivet Ledger
        StokeTax(1),                              // B13 Ember Pump
        Mute(Suit(STONE)),                        // B14 Epitaph
        RakeTax(2),                               // B15 Gravedigger
        Echo,                                     // B16 Echo Glass
        Drain(2),                                 // B17 Blank Deed
        Halve(HandIn(FLUSH_OR_STRAIGHT)),         // B18 Torn Star Atlas
        Mute(SuitIn((1 << STAR) | (1 << CANDLE))), // B19 Twin Ledger
        DueUp(15),                                // B20 Every Line Counts
        Halve(HandIn(STRAIGHT)),                  // B21 Skipped Page
        Halve(HandIn(TWO_PAIR)),                  // B22 Compound Book
        Drain(2),                                 // B23 Candle Stub
        DueUp(15),                                // B24 Debtors' List
        DueUp(20),                                // B25 Borrowed Flame
        Drain(4),                                 // B26 Promissory Note
        DueUp(15),                                // B27 Sacrificial Knife
        Mute(RankIn(KINGS)),                      // B28 Held Back
        FewerHands,                               // B29 Final Notice
        DueUp(10),                                // B30 Broker
        NONE, NONE, NONE, NONE, NONE,
    ]
};

// ------------------------------------------------------------------------------------------------ Seals, Wardens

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

/// Warden `w` (the endless nights cycle through the three).
pub fn warden_def(w: u8) -> &'static WardenDef {
    &WARDENS[w as usize % WARDENS.len()]
}

/// A page of the deployed rules (v0.3), for code that knows no ruleset; see `Ruleset::page`.
pub fn page_def(p: u8) -> &'static PageDef {
    &PAGES_V3[p as usize]
}
