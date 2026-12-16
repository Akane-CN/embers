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
//! browser and in the simulator. The rulesets are tables of these, written as data in packs/<name>/rules/*.json and
//! turned into Rust by embers-pack (generated.rs, re-exported here).

use crate::cards::HandType;
pub use crate::generated::{CURSES_V4, NUMBERS_V3, PAGES_V3, PAGES_V4, SEALS_V3 as SEALS, WARDENS_V3 as WARDENS};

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

/// What the editions do under the deployed rules' numbers (each ruleset has its own: `Ruleset::n`): Gilt adds
/// Chips, Holographic adds Mult, Illuminated multiplies the Mult (hundredths).
pub const GILT_CHIPS: u64 = NUMBERS_V3.gilt_chips;
pub const HOLO_MULT: u64 = NUMBERS_V3.holo_mult;
pub const ILLUMINATED_TIMES: u64 = NUMBERS_V3.illuminated_times;

/// What an edition adds to a page's price at the auction (the deployed rules' numbers; see `Ruleset::edition_price`).
pub const fn edition_price(e: u8) -> u32 {
    if (e as usize) < NUMBERS_V3.edition_prices.len() {
        NUMBERS_V3.edition_prices[e as usize]
    } else {
        0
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

/// A Seal of the deployed rules (v0.3); see `Ruleset::seal`.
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

/// Warden `w` of the deployed rules (the endless nights cycle through the three); see `Ruleset::warden`.
pub fn warden_def(w: u8) -> &'static WardenDef {
    &WARDENS[w as usize % WARDENS.len()]
}

/// A page of the deployed rules (v0.3), for code that knows no ruleset; see `Ruleset::page`.
pub fn page_def(p: u8) -> &'static PageDef {
    &PAGES_V3[p as usize]
}
