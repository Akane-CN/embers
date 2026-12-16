//! A ruleset: everything about the cards, the numbers and the difficulty that a rules version fixes, as data
//! (defs.rs words). The tables are written in packs/<name>/rules/*.json and generated into generated.rs by
//! embers-pack. v0.3 is what is deployed on chain; v4 (docs/design/v4.md) runs in the simulator and the page's
//! Long Night and practice modes. A run is played under one ruleset and one Rate; its tape names the version.

use crate::cards::HandType;
use crate::content::{Offer, PageId, A_SOUL, FIGHTS};
use crate::defs::{Curse, PageDef, SealDef, WardenDef};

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

/// Systems of the expansion (docs/design/v4-expansion.md) a ruleset has, as bits.
/// Borrowed pages at the auction may carry an edition.
pub const F_EDITIONS: u16 = 1;
/// The auction offers a pack.
pub const F_PACKS: u16 = 2;
/// The Soul Fragment Arcana (legendary pages) can be offered.
pub const F_SOUL: u16 = 4;
/// Last Stand.
pub const F_LAST_STAND: u16 = 8;
/// The rival collector.
pub const F_RIVAL: u16 = 16;
/// Endless nights after the ninth fight.
pub const F_ENDLESS: u16 = 32;
pub const F_ALL: u16 = F_EDITIONS | F_PACKS | F_SOUL | F_LAST_STAND | F_RIVAL | F_ENDLESS;

/// The numbers of a ruleset's economy and scoring (packs/*/rules/numbers.json). The structure the client's layout
/// and the tape format rely on (an 8-card hand, 5 Page slots, 2 Arcana, 9 fights of 3 a night, a 52-card deck)
/// stays in content.rs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Numbers {
    /// Embers at the start of a run.
    pub start_embers: u32,
    /// The most Debt a payment may leave (before pages and starting ledgers raise it).
    pub debt_limit: u32,
    /// Hands and discards per fight.
    pub hands: u8,
    pub discards: u8,
    /// A fight ended short costs ceil(short × this ÷ Due) Embers.
    pub shortfall_steps: u64,
    /// By hand type: base Chips, base Mult, Chips per level, Mult per level.
    pub hand_table: [(u64, u64, u64, u64); 9],
    /// The Due of each of the nine fights; after the ninth each Due is the last × num ÷ den.
    pub dues: [u64; 9],
    pub endless_growth: (u64, u64),
    /// Embers for clearing a fight: Minor, Major, Warden; and for each hand left.
    pub clear_reward: [u32; 3],
    pub afterglow: u32,
    /// Interest after a cleared fight: 1 Ember for each `interest_per` held, at most `interest_cap`.
    pub interest_per: u32,
    pub interest_cap: u32,
    /// A Stoke: its first cost (each further Stoke of the play costs 1 more), the Mult it adds, how many a play.
    pub stoke_cost: u32,
    pub stoke_mult: u64,
    pub stokes_per_play: u8,
    /// A Rake (Extra discard): its cost and how many a fight.
    pub rake_cost: u32,
    pub rakes_per_fight: u8,
    /// An Extra hand: its cost (one a fight).
    pub extra_hand_cost: u32,
    /// The first reroll at an auction (each further one costs 1 more).
    pub reroll_cost: u32,
    /// From this much Debt, every Due is at this percentage (the highest step that applies).
    pub debt_dues: [(u32, u64); 2],
    /// From this much Debt, one card of the opening hand is polluted.
    pub pollute_debt: u32,
    /// The auction: the chance (percent) that a Borrowed page is drawn from the commons; the chance (percent) that
    /// an Arcana place holds a Soul Fragment (expansion).
    pub common_percent: u64,
    pub soul_percent: u64,
    /// Arcana prices A1–A6, the Soul Fragment's, a pack's.
    pub arcana_prices: [u32; 6],
    pub soul_price: u32,
    pub pack_price: u32,
    /// Editions (expansion): Gilt + Chips, Holographic + Mult, Illuminated × Mult (hundredths); what each adds to a
    /// price (none, Gilt, Holographic, Illuminated, Blank); their odds per thousand (Gilt, Holographic,
    /// Illuminated, Blank).
    pub gilt_chips: u64,
    pub holo_mult: u64,
    pub illuminated_times: u64,
    pub edition_prices: [u32; 5],
    pub edition_odds: [u64; 4],
}

/// A starting ledger (expansion): the deck a run starts with, and what its collectors charge for it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DeckDef {
    /// The suits it holds, ranks from `min_rank` to 14, `copies` of each card (in that order: suit, rank, copy).
    pub suits: &'static [u8],
    pub min_rank: u8,
    pub copies: u8,
    /// Cards of this suit start with this Seal.
    pub sealed: Option<(u8, u8)>,
    /// Every Due at this percentage.
    pub due_percent: u64,
    /// After the first fight is set up: this Debt and these Embers (a ledger that starts in debt).
    pub start_debt: u32,
    pub start_embers: Option<u32>,
    /// The debt limit, plus this.
    pub debt_limit: u32,
    /// Hand types that start at a level (hand type, level), and hand types that never gain a level (bits).
    pub levels: &'static [(u8, u8)],
    pub fixed_levels: u16,
}

#[derive(Clone, Copy)]
pub struct Ruleset {
    /// Economy and scoring numbers, Seals and Wardens.
    pub n: &'static Numbers,
    pub seals: &'static [SealDef],
    pub wardens: &'static [WardenDef],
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
    /// The expansion's systems (`F_*`); none in v0.3.
    pub features: u16,
    /// Each page's curse, by id, for the rival collector (empty: no curses).
    pub curses: &'static [Curse],
    /// Legendary pages (the Soul Fragment offers two of them).
    pub legendary: &'static [PageId],
    /// Starting ledgers a run may choose from: 0 is the standard deck.
    pub decks: &'static [DeckDef],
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
            Offer::Arcana(a) => self.arcana_price(a),
        }
    }

    /// An Arcana's price (the Soul Fragment's is its own).
    pub fn arcana_price(&self, a: u8) -> u32 {
        if a == A_SOUL {
            self.n.soul_price
        } else {
            self.n.arcana_prices.get(a as usize).copied().unwrap_or(0)
        }
    }

    /// What an edition adds to a page's price.
    pub fn edition_price(&self, e: u8) -> u32 {
        self.n.edition_prices.get(e as usize).copied().unwrap_or(0)
    }

    /// Chips and Mult (whole numbers) of a hand type at a level (levels start at 1).
    pub fn hand_base(&self, t: HandType, level: u8) -> (u64, u64) {
        let (c, m, dc, dm) = self.n.hand_table[t as usize];
        let up = level.saturating_sub(1) as u64;
        (c + up * dc, m + up * dm)
    }

    /// The Due of fight `f` before debt and Rates: the table for the nine fights, then growing a fight at a time
    /// in the endless nights.
    pub fn base_due(&self, f: u8) -> u64 {
        let (num, den) = self.n.endless_growth;
        match self.n.dues.get(f as usize) {
            Some(d) => *d,
            None => (FIGHTS as usize..=f as usize).fold(self.n.dues[self.n.dues.len() - 1], |d, _| d.saturating_mul(num) / den),
        }
    }

    /// Embers for clearing fight `f` (before what each hand left adds).
    pub fn clear_reward(&self, f: u8) -> u32 {
        self.n.clear_reward[match f % 3 {
            0 => 0,
            1 => 1,
            _ => 2,
        }]
    }

    pub fn seal(&self, s: u8) -> &'static SealDef {
        self.seals.get(s as usize).unwrap_or(&self.seals[0])
    }

    /// Warden `w` (the endless nights cycle through them).
    pub fn warden(&self, w: u8) -> &'static WardenDef {
        &self.wardens[w as usize % self.wardens.len()]
    }

    /// Starting ledger `d` (0 if there is none such: the standard one).
    pub fn deck(&self, d: u8) -> &'static DeckDef {
        self.decks.get(d as usize).unwrap_or(&self.decks[0])
    }

    pub fn rate(&self, r: u8) -> Option<&'static RateDef> {
        self.rates.get(r as usize)
    }
}

pub use crate::generated::{ruleset, RULES_V3, RULES_V4};
