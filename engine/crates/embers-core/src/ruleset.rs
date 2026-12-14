//! A ruleset: everything about the cards and the difficulty that a rules version fixes, as data (defs.rs words).
//! v0.3 is what is deployed on chain; v4 (docs/design/v4.md) runs in the simulator and the page's practice mode
//! until it is settled. A run is played under one ruleset and one Rate; its tape names the version.

use crate::content::{arcana_price, Offer, PageId, LEDGER_DUE_PERCENT};
use crate::defs::{PageDef, PAGES_V3, PAGES_V4};

/// A difficulty level (v4 "Rates": the collectors' interest rate).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RateDef {
    /// Every Due at this percentage.
    pub due_percent: u64,
    /// Discards per fight, plus this.
    pub discards: i8,
    /// Debt interest at the start of a fight: ceil(Debt ÷ this).
    pub interest_div: u32,
    /// Each Stoke costs this much more.
    pub stoke_surcharge: u32,
}

const RATE_0: RateDef = RateDef { due_percent: 100, discards: 0, interest_div: 5, stoke_surcharge: 0 };

pub struct Ruleset {
    pub version: u8,
    pub pages: &'static [PageDef],
    /// What the auction draws Borrowed pages from (RULES §11): Common 70%, Rare 30%.
    pub common: &'static [PageId],
    pub rare: &'static [PageId],
    /// Price in Embers by page id (Ledger cards are not sold).
    pub prices: &'static [u32],
    /// The Rates a run may be played at (v0.3: one).
    pub rates: &'static [RateDef],
    /// Each Ledger card brought in raises every Due by this many percent (v0.3: 5; v4: 0, the Rates set the
    /// difficulty).
    pub ledger_due_percent: u64,
}

/// Printed by its version only: a run is printed often (tests compare runs by their Debug text).
impl core::fmt::Debug for Ruleset {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        write!(f, "Ruleset(v{})", self.version)
    }
}

impl Ruleset {
    pub fn page(&self, p: PageId) -> &'static PageDef {
        &self.pages[p as usize]
    }

    pub fn page_kinds(&self) -> u8 {
        self.pages.len() as u8
    }

    pub fn price(&self, p: PageId) -> u32 {
        self.prices.get(p as usize).copied().unwrap_or(0)
    }

    pub fn offer_price(&self, o: Offer) -> u32 {
        match o {
            Offer::Page(p) => self.price(p),
            Offer::Arcana(a) => arcana_price(a),
        }
    }

    pub fn rate(&self, r: u8) -> Option<&'static RateDef> {
        self.rates.get(r as usize)
    }
}

/// Rules v0.3: the deployed game. Every number here is the one RULES.md states.
pub static RULES_V3: Ruleset = Ruleset {
    version: 3,
    pages: &PAGES_V3,
    common: &[6, 7, 8, 9],
    rare: &[10, 11, 12, 13],
    prices: &[0, 0, 0, 0, 0, 0, 5, 5, 5, 6, 7, 7, 7, 8],
    rates: &[RATE_0],
    ledger_due_percent: LEDGER_DUE_PERCENT,
};

/// Rules v4 (docs/design/v4.md): 23 pages, six covenants, five Rates. Its numbers are the
/// audits' (docs/design/v4-tuning.md).
pub static RULES_V4: Ruleset = Ruleset {
    version: 4,
    pages: &PAGES_V4,
    // B1 B2 B3 B4 B5, Star Annotations, Bellows, Gravedigger.
    common: &[6, 7, 8, 9, 10, 15, 16, 20],
    // B6 B7 B8, Orrery, Rivet Ledger, Ember Pump, Epitaph, Echo Glass, Blank Deed.
    rare: &[11, 12, 13, 14, 17, 18, 19, 21, 22],
    //        L1–L6           B1 B2 B3 B4 B5 B6 B7 B8 Orr Ann Bel Riv Pmp Epi Grv Ech Blk
    prices: &[0, 0, 0, 0, 0, 0, 5, 5, 5, 6, 5, 7, 7, 7, 7, 6, 5, 7, 7, 7, 5, 8, 8],
    rates: &[
        RateDef { due_percent: 110, ..RATE_0 },
        RateDef { due_percent: 130, ..RATE_0 },
        RateDef { due_percent: 150, discards: -1, ..RATE_0 },
        RateDef { due_percent: 180, discards: -1, interest_div: 3, ..RATE_0 },
        RateDef { due_percent: 210, discards: -1, interest_div: 3, stoke_surcharge: 1 },
    ],
    ledger_due_percent: 0,
};

/// The ruleset a tape's version names.
pub fn ruleset(version: u8) -> Option<&'static Ruleset> {
    match version {
        3 => Some(&RULES_V3),
        4 => Some(&RULES_V4),
        _ => None,
    }
}
