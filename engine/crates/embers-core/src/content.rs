//! The structure of a run (an 8-card hand, 5 Page slots, 2 Arcana, 9 fights of 3 a night, page and Arcana ids), and
//! the deployed rules' numbers under their old names. The numbers themselves are data (packs/<name>/rules/*.json,
//! generated into generated.rs); each ruleset has its own (`Ruleset::n`), and these names read v0.3's.

use crate::cards::HandType;
use crate::generated::{NUMBERS_V3, RULES_V3};

pub const RULES_VERSION: u8 = 3;
pub const START_EMBERS: u32 = NUMBERS_V3.start_embers;
pub const DEBT_LIMIT: u32 = NUMBERS_V3.debt_limit;
pub const HAND_SIZE: usize = 8;
pub const BASE_HANDS: u8 = NUMBERS_V3.hands;
pub const BASE_DISCARDS: u8 = NUMBERS_V3.discards;
pub const MAX_PICK: u32 = 5;
pub const MAX_PAGES: usize = 5;
pub const MAX_ARCANA: usize = 2;
pub const MAX_LOADOUT: usize = 3;
pub const FIGHTS: u8 = 9;
/// Shortfall settlement costs ceil(short × SHORTFALL_STEPS / due) embers.
pub const SHORTFALL_STEPS: u64 = NUMBERS_V3.shortfall_steps;
/// Embers The Nameless Leaf takes at the start of each fight.
pub const NAMELESS_TOLL: u32 = RULES_V3.pages[L_NAMELESS as usize].upkeep;
/// Every Ledger card brought into a run raises every Due by this many percent.
pub const LEDGER_DUE_PERCENT: u64 = RULES_V3.ledger_due_percent;

/// (base chips, base mult, chips per level, mult per level), by hand type.
pub const HANDS: [(u64, u64, u64, u64); 9] = NUMBERS_V3.hand_table;

/// Chips and mult (whole numbers) of a hand type at a level (levels start at 1).
pub fn hand_base(t: HandType, level: u8) -> (u64, u64) {
    RULES_V3.hand_base(t, level)
}

/// Due of each fight before debt (RULES §8).
pub const DUES: [u64; 9] = NUMBERS_V3.dues;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Collector {
    Minor,
    Major,
    /// 0 Lighthouse Deacon, 1 Brass Councillor, 2 Midnight Inspector
    Warden(u8),
}

pub fn collector(fight: u8) -> Collector {
    match fight % 3 {
        0 => Collector::Minor,
        1 => Collector::Major,
        _ => Collector::Warden(fight / 3),
    }
}

/// Embers for clearing a fight (RULES §7.2).
pub fn clear_reward(fight: u8) -> u32 {
    RULES_V3.clear_reward(fight)
}

/// Pages: 0–5 are ledger cards L1–L6 (on-chain), 6–13 borrowed pages B1–B8.
pub type PageId = u8;
pub const LEDGER_CARDS: u8 = 6;
pub const PAGE_KINDS: u8 = 14;

pub const L_STAR_CHART: PageId = 0;
pub const L_BRASS_COG: PageId = 1;
pub const L_VIGIL_CANDLE: PageId = 2;
pub const L_BOOK_OF_DEAD: PageId = 3;
pub const L_MIRROR_WRIT: PageId = 4;
pub const L_NAMELESS: PageId = 5;
pub const B_SOOT: PageId = 6;
pub const B_TIMETABLE: PageId = 7;
pub const B_PAWN: PageId = 8;
pub const B_FOG_MAP: PageId = 9;
pub const B_CANDLE_WAX: PageId = 10;
pub const B_CLOCK_EYE: PageId = 11;
pub const B_BELL: PageId = 12;
pub const B_DEED: PageId = 13;

pub fn is_ledger(p: PageId) -> bool {
    p < LEDGER_CARDS
}

/// Price of a borrowed page in embers; ledger cards are not sold in a run.
pub fn page_price(p: PageId) -> u32 {
    RULES_V3.price(p)
}

pub const COMMON_PAGES: [PageId; 4] = [B_SOOT, B_TIMETABLE, B_PAWN, B_FOG_MAP];
pub const RARE_PAGES: [PageId; 4] = [B_CANDLE_WAX, B_CLOCK_EYE, B_BELL, B_DEED];

/// Arcana A1–A6 as 0–5.
pub type ArcanaId = u8;
pub const ARCANA_KINDS: u8 = 6;
pub const A_STAR_MAP: ArcanaId = 0;
pub const A_REINSCRIBE: ArcanaId = 1;
pub const A_BURN: ArcanaId = 2;
pub const A_ECHO: ArcanaId = 3;
pub const A_IMPRINT: ArcanaId = 4;
pub const A_WRIT: ArcanaId = 5;
/// The Soul Fragment (expansion): offers two legendary pages. Not among the six an auction draws evenly.
pub const A_SOUL: ArcanaId = 6;
/// A pack at the auction (expansion).
pub const PACK_PRICE: u32 = NUMBERS_V3.pack_price;
/// Page slots can grow past MAX_PAGES (expansion: Blank editions, Full Folio), up to this.
pub const SLOT_CAP: usize = 8;
/// Packs (expansion).
pub const PACK_PAGES: u8 = 0;
pub const PACK_ARCANA: u8 = 1;
pub const PACK_CARDS: u8 = 2;
/// Starting ledgers (expansion).
pub const DECK_STANDARD: u8 = 0;
pub const DECK_TWO_INK: u8 = 1;
pub const DECK_COPPER: u8 = 2;
pub const DECK_RED_INK: u8 = 3;
pub const DECK_ASTROLABE: u8 = 4;

pub fn arcana_price(a: ArcanaId) -> u32 {
    RULES_V3.arcana_price(a)
}

/// What the auction can hold in one of its four places.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Offer {
    Page(PageId),
    Arcana(ArcanaId),
}

impl Offer {
    pub fn price(&self) -> u32 {
        match *self {
            Offer::Page(p) => page_price(p),
            Offer::Arcana(a) => arcana_price(a),
        }
    }
}
