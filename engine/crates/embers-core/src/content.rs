//! Content tables: every number from RULES §5, §7, §8, §9, §10 lives here.

use crate::cards::HandType;

pub const RULES_VERSION: u8 = 3;
pub const START_EMBERS: u32 = 20;
pub const DEBT_LIMIT: u32 = 15;
pub const HAND_SIZE: usize = 8;
pub const BASE_HANDS: u8 = 4;
pub const BASE_DISCARDS: u8 = 3;
pub const MAX_PICK: u32 = 5;
pub const MAX_PAGES: usize = 5;
pub const MAX_ARCANA: usize = 2;
pub const MAX_LOADOUT: usize = 3;
pub const FIGHTS: u8 = 9;
/// Shortfall settlement costs ceil(short × SHORTFALL_STEPS / due) embers.
pub const SHORTFALL_STEPS: u64 = 30;
/// Embers The Nameless Leaf takes at the start of each fight.
pub const NAMELESS_TOLL: u32 = 2;
/// Every Ledger card brought into a run raises every Due by this many percent.
pub const LEDGER_DUE_PERCENT: u64 = 5;

/// (base chips, base mult, chips per level, mult per level), by hand type.
pub const HANDS: [(u64, u64, u64, u64); 9] = [
    (5, 1, 10, 1),
    (12, 2, 15, 1),
    (22, 2, 20, 1),
    (32, 3, 20, 2),
    (36, 4, 30, 3),
    (40, 4, 15, 2),
    (48, 4, 25, 2),
    (70, 7, 30, 3),
    (110, 8, 40, 4),
];

/// Chips and mult (whole numbers) of a hand type at a level (levels start at 1).
pub fn hand_base(t: HandType, level: u8) -> (u64, u64) {
    let (c, m, dc, dm) = HANDS[t as usize];
    let up = level.saturating_sub(1) as u64;
    (c + up * dc, m + up * dm)
}

/// Due of each fight before debt (RULES §8).
pub const DUES: [u64; 9] = [300, 500, 700, 1_200, 1_800, 2_400, 4_000, 6_000, 8_000];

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
    match collector(fight) {
        Collector::Minor => 3,
        Collector::Major => 3,
        Collector::Warden(_) => 5,
    }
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
    match p {
        B_SOOT | B_TIMETABLE | B_PAWN => 5,
        B_FOG_MAP => 6,
        B_CANDLE_WAX | B_CLOCK_EYE | B_BELL => 7,
        B_DEED => 8,
        _ => 0,
    }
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
pub const PACK_PRICE: u32 = 4;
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
    match a {
        A_ECHO | A_IMPRINT => 4,
        A_SOUL => 10,
        _ => 3,
    }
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
