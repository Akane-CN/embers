//! The build-aware bot ("builder"): plays toward a plan read off its Page slots, uses Arcana, and shops for the plan.
//!
//! It sees what a player sees: the run's public fields (deck, hand, pages, levels, embers, ...) and the size of the
//! draw pile, never its order. Unseen cards are estimated as the deck minus the hand. Every choice is deterministic
//! given the run and the bot's random stream.
//!
//! - Plays: a fast scorer (the engine's settlement order, read from `defs.rs` like run.rs does) finds the best play
//!   by generating the plays that can be best (singles, rank groups, two pairs, full houses, flushes, straights,
//!   padded to five cards when a page or Warden wants five). A small Monte Carlo over redraws compares playing now
//!   with a few discards (keep the pairs, the best partial flush, the best partial straight, the best play). Stoke,
//!   Rake and Extra hand are bought when the fight is behind and they buy Settlement more cheaply than the
//!   Shortfall would cost. Junk is played as non-scoring kickers when that costs nothing.
//! - Plan: from the pages (suit pages, hand-type pages, five-card pages, discard / stoke / embers pages, retrigger).
//! - Arcana: Star Chart levels the hand type the plan scores best with, Turned Mark converts cards to the plan's suit
//!   (or completes a flush now), Pyre thins off-plan low cards, Echo copies sealed or on-plan cards, Seal Forge seals
//!   on-plan high cards, Writ clears debt.
//! - Auction: repays debt, buys Star Charts (and Writs when in debt); the other Arcana only when Embers are
//!   plentiful and a slot stays free for a Star Chart (simulation showed them costing more than they give
//!   otherwise); values pages by best plays over sampled hands with and without
//!   them, sells the weakest page for a clearly better one, puts multiplying pages last, rerolls when nothing fits.

use embers_core::cards::{evaluate_mask, suit_under, HandType, RULE_ALL_SCORE, RULE_FOUR_CARDS, RULE_GAPS, RULE_V4, SEAL_EMBER, SEAL_GLASS, SEAL_NONE, SEAL_WAX};
use embers_core::content::*;
use embers_core::defs::{page, seal_def, warden_def, Amount, Cond, Covenant, Curse, Effect, PageDef, Special, Timing, Var, EDITION_GILT, EDITION_HOLO, EDITION_ILLUMINATED, GILT_CHIPS, HOLO_MULT, ILLUMINATED_TIMES};
use embers_core::ruleset::Ruleset;
use embers_core::{Action, Item, Pending, Phase, Run};

use crate::bot::{preview, Bot, BotRng};

/// The build-aware bot.
#[derive(Clone, Copy, Debug, Default)]
pub struct Builder;

pub const BUILDER: Builder = Builder;

impl Bot for Builder {
    fn name(&self) -> &str {
        "builder"
    }

    fn decide(&self, run: &Run, rng: &mut BotRng) -> Action {
        if let Some(p) = run.pending {
            return pending(run, p);
        }
        match run.phase {
            Phase::Fight => fight(run, rng),
            Phase::Auction => auction(run, rng),
            Phase::Ended => Action::Concede,
        }
    }
}

// ------------------------------------------------------------------------------------------------ fast scoring

/// A card as the scorer needs it. `chips` is what it adds when scored (0 if polluted or blanked by a Warden).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct C {
    id: u16,
    rank: u8,
    suit: u8,
    seal: u8,
    chips: u8,
}

/// A page that does nothing: what an Echo Glass with nothing to copy acts as.
static NO_PAGE: PageDef = page(&[]);

/// What a play's Settlement depends on, besides the cards.
#[derive(Clone, Copy, Debug)]
struct Ctx {
    rules: &'static Ruleset,
    pages: [PageId; SLOT_CAP],
    np: usize,
    /// What each slot acts as (an Echo Glass: the page to its right).
    defs: [&'static PageDef; SLOT_CAP],
    /// Each slot's counter and edition (expansion).
    counters: [u16; SLOT_CAP],
    editions: [u8; SLOT_CAP],
    /// Other pages of each slot's covenant.
    others: [u64; SLOT_CAP],
    /// Different covenants in the slots.
    distinct: u64,
    levels: [u8; 9],
    /// Levels every hand type counts higher; the hand rules in force (expansion).
    level_bonus: u8,
    hand_rules: u8,
    stokes: u8,
    stokes_total: u32,
    discards_left: u8,
    discarded: u32,
    discarded_run: u32,
    embers: u32,
    debt: u32,
    /// Sealed cards in the deck.
    sealed: u32,
    banked: u64,
    /// Mult each Stoke adds (3 and the pages' bonuses).
    stoke_mult: u64,
    /// For each slot: (number of first scoring cards, extra times); and every card's extra times on the fight's
    /// first play.
    retrigger: [(u64, u8); SLOT_CAP],
    first_extra: u8,
    hands_played: u8,
    hands_left: u8,
    warden: bool,
    /// The rival's curses this fight (expansion).
    curses: [Curse; 4],
    ncurses: usize,
    exact_play: Option<u8>,
    blank_suit: Option<u8>,
    polluted: Option<u16>,
    /// Some page acts only when exactly five cards are played: pad plays to five.
    five: bool,
    /// Some page acts on cards held in hand (expansion).
    holds_matter: bool,
}

fn warden_of(fight: u8) -> Option<u8> {
    match collector(fight) {
        Collector::Warden(w) => Some(w),
        _ => None,
    }
}

impl Ctx {
    fn of(run: &Run) -> Ctx {
        let mut pages = [0u8; SLOT_CAP];
        let mut counters = [0u16; SLOT_CAP];
        let mut editions = [0u8; SLOT_CAP];
        let np = run.pages.len().min(SLOT_CAP);
        pages[..np].copy_from_slice(&run.pages[..np]);
        for s in 0..np {
            let st = run.slot_state(s);
            counters[s] = st.counter;
            editions[s] = st.edition;
        }
        let fight = run.phase == Phase::Fight;
        let w = if fight { warden_of(run.fight).map(warden_def) } else { None };
        let mut curses = [Curse::None; 4];
        let ncurses = if fight { run.curses.len().min(4) } else { 0 };
        curses[..ncurses].copy_from_slice(&run.curses[..ncurses]);
        let mut c = Ctx {
            rules: run.rules(),
            pages,
            np,
            defs: [&NO_PAGE; SLOT_CAP],
            counters,
            editions,
            others: [0; SLOT_CAP],
            distinct: 0,
            levels: run.hand_levels,
            level_bonus: 0,
            hand_rules: 0,
            stokes: run.pending_stokes,
            stokes_total: run.stokes_total,
            discards_left: run.discards_left,
            discarded: 0,
            discarded_run: run.discarded_run(),
            embers: run.embers,
            debt: run.debt,
            sealed: run.deck.iter().filter(|c| c.seal != SEAL_NONE).count() as u32,
            banked: run.banked_mult,
            stoke_mult: 3,
            retrigger: [(0, 0); SLOT_CAP],
            first_extra: 0,
            hands_played: if fight { run.hands_played() } else { 0 },
            hands_left: if fight { run.hands_left } else { BASE_HANDS },
            warden: fight && warden_of(run.fight).is_some(),
            curses,
            ncurses,
            exact_play: w.and_then(|w| w.exact_play),
            blank_suit: w.and_then(|w| w.blank_suit),
            polluted: if fight { run.polluted } else { None },
            five: false,
            holds_matter: false,
        };
        c.refresh();
        c
    }

    /// Recomputes what follows from the pages (as run.rs's `slot_def`, `others_of`, stoke, retrigger, hand rules).
    fn refresh(&mut self) {
        let n = self.np;
        for s in 0..n {
            let d = self.rules.page(self.pages[s]);
            self.defs[s] = if d.special != Special::CopyRight {
                d
            } else {
                match self.pages[..n].get(s + 1).map(|p| self.rules.page(*p)) {
                    Some(r) if r.special != Special::CopyRight => r,
                    _ => &NO_PAGE,
                }
            };
        }
        let mut seen = [false; 7];
        for s in 0..n {
            let cov = self.defs[s].covenant;
            self.others[s] = if cov == Covenant::None {
                0
            } else {
                (0..n).filter(|j| *j != s && self.defs[*j].covenant == cov).count() as u64
            };
            if cov != Covenant::None {
                seen[cov as usize] = true;
            }
        }
        self.distinct = seen.iter().filter(|x| **x).count() as u64;
        self.stoke_mult = 3;
        self.first_extra = 0;
        self.level_bonus = 0;
        self.hand_rules = if self.rules.version >= 4 { RULE_V4 } else { 0 };
        for s in 0..n {
            let d = self.defs[s];
            if d.stoke_bonus.base != 0 || d.stoke_bonus.per.is_some() {
                self.stoke_mult += self.amount(d.stoke_bonus, Some(s), None, 0, self.counters[s] as u64);
            }
            self.retrigger[s] = if d.retrigger_times > 0 {
                (self.amount(d.retrigger_cards, Some(s), None, 0, self.counters[s] as u64), d.retrigger_times)
            } else {
                (0, 0)
            };
            if d.special == Special::RetriggerFirstHand {
                self.first_extra += 1;
            }
            self.level_bonus = self.level_bonus.saturating_add(d.mods.hand_levels);
            if self.rules.version >= 4 {
                self.hand_rules |= d.hand_rules;
            }
        }
        // Pad plays to five when a page wants five cards, or when every played card scores (expansion).
        self.five = (0..n).any(|s| self.defs[s].clauses.iter().any(|c| c.cond == Cond::CardsPlayed(5))) || self.hand_rules & RULE_ALL_SCORE != 0;
        self.holds_matter = (0..n).any(|s| self.defs[s].clauses.iter().any(|c| c.timing == Timing::Held));
    }

    /// The same, with these pages in the slots (a page already there keeps its counter and edition; a new one is
    /// fresh).
    fn with_pages(&self, pages: &[PageId]) -> Ctx {
        let mut c = *self;
        c.np = pages.len().min(SLOT_CAP);
        let mut used = [false; SLOT_CAP];
        for (s, p) in pages.iter().take(c.np).enumerate() {
            c.pages[s] = *p;
            match (0..self.np).find(|j| self.pages[*j] == *p && !used[*j]) {
                Some(j) => {
                    used[j] = true;
                    c.counters[s] = self.counters[j];
                    c.editions[s] = self.editions[j];
                }
                None => {
                    c.counters[s] = self.rules.page(*p).counter_start;
                    c.editions[s] = 0;
                }
            }
        }
        c.refresh();
        c
    }

    fn card(&self, c: &embers_core::Card) -> C {
        let muted = self.curses[..self.ncurses].iter().any(|k| matches!(*k, Curse::Mute(cond) if self.holds_card(cond, c.suit, c.rank, c.seal)));
        let dead = self.polluted == Some(c.id) || self.blank_suit == Some(c.suit) || muted;
        C {
            id: c.id,
            rank: c.rank,
            suit: c.suit,
            seal: c.seal,
            chips: if dead { 0 } else { c.chip_value() as u8 },
        }
    }

    /// A card condition on raw suits (the rival's curses).
    fn holds_card(&self, cond: Cond, suit: u8, rank: u8, seal: u8) -> bool {
        match cond {
            Cond::Suit(s) => suit == s,
            Cond::SuitIn(m) => m & (1 << suit) != 0,
            Cond::RankIn(r) => r & (1 << rank) != 0,
            Cond::Sealed => seal != SEAL_NONE,
            Cond::Unsealed => seal == SEAL_NONE,
            Cond::SuitSealed(s) => suit == s && seal != SEAL_NONE,
            Cond::SuitUnsealed(s) => suit == s && seal == SEAL_NONE,
            _ => false,
        }
    }

    /// Resonance of the page in `slot` (percent).
    fn resonance(&self, slot: Option<usize>) -> u64 {
        slot.map(|s| self.defs[s].resonance * self.others[s]).unwrap_or(0)
    }

    /// An amount for the page in `slot` (None: a Seal), as run.rs's `amount`; `counter` is the slot's counter now.
    fn amount(&self, a: Amount, slot: Option<usize>, hand: Option<HandType>, gained: u32, counter: u64) -> u64 {
        let v = match a.per {
            None => a.base,
            Some((var, num, den)) => {
                let v = match var {
                    Var::StokesTotal => self.stokes_total as u64,
                    Var::DiscardedThisFight => self.discarded as u64,
                    Var::DiscardsLeft => self.discards_left as u64,
                    Var::EmbersHeld => self.embers as u64 + gained as u64,
                    Var::Debt => self.debt as u64,
                    Var::SealedInDeck => self.sealed as u64,
                    Var::PlayedHandLevel => hand.map(|h| self.levels[h as usize].saturating_add(self.level_bonus) as u64).unwrap_or(0),
                    Var::DistinctCovenants => self.distinct,
                    Var::OtherCovenantPages => slot.map(|s| self.others[s]).unwrap_or(0),
                    Var::Counter => counter,
                    Var::DiscardedThisRun => self.discarded_run as u64,
                };
                a.base + v * num / den
            }
        };
        let r = self.resonance(slot);
        if r == 0 {
            v
        } else {
            v.saturating_mul(100 + r) / 100
        }
    }

    fn times(&self, slot: Option<usize>, k: u64, mlt: &mut u64) {
        let r = self.resonance(slot);
        let k = if r == 0 || k <= 100 { k } else { 100 + (k - 100) * (100 + r) / 100 };
        *mlt = mlt.saturating_mul(k) / 100
    }

    /// Effects on Chips and Mult (and Embers gained, which later amounts can count; and the slot's counter).
    #[allow(clippy::too_many_arguments)]
    fn effects(&self, effects: &[Effect], slot: Option<usize>, hand: HandType, chips: &mut u64, mlt: &mut u64, gained: &mut u32, grow: &mut [i32; SLOT_CAP]) {
        for e in effects {
            let counter = slot.map(|s| (self.counters[s] as i64 + grow[s] as i64).max(0) as u64).unwrap_or(0);
            match *e {
                Effect::Chips(a) => *chips = chips.saturating_add(self.amount(a, slot, Some(hand), *gained, counter)),
                Effect::Mult(a) => *mlt = mlt.saturating_add(self.amount(a, slot, Some(hand), *gained, counter) * 100),
                Effect::Times(k) => self.times(slot, k, mlt),
                Effect::TimesAmount(a) => {
                    let k = self.amount(a, slot, Some(hand), *gained, counter);
                    self.times(slot, k, mlt)
                }
                Effect::GainEmbers(a) => *gained += self.amount(a, slot, Some(hand), *gained, counter) as u32,
                Effect::Grow(n) => {
                    if let Some(s) = slot {
                        grow[s] += n as i32;
                    }
                }
                Effect::SealCard(_) | Effect::BankMult(_) | Effect::GainDiscard | Effect::LevelPlayedHand => {}
            }
        }
    }

    fn holds(&self, cond: Cond, card: Option<&C>, hand: HandType, played: usize) -> bool {
        let same = |c: &C, s: u8| c.suit == s;
        match cond {
            Cond::Always => true,
            Cond::Suit(s) => card.map(|c| same(c, s)).unwrap_or(false),
            Cond::RankIn(r) => card.map(|c| r & (1 << c.rank) != 0).unwrap_or(false),
            Cond::Unsealed => card.map(|c| c.seal == SEAL_NONE).unwrap_or(false),
            Cond::Sealed => card.map(|c| c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitSealed(s) => card.map(|c| same(c, s) && c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitUnsealed(s) => card.map(|c| same(c, s) && c.seal == SEAL_NONE).unwrap_or(false),
            Cond::HandIn(h) => h & (1 << hand as u16) != 0,
            Cond::CardsPlayed(n) => played == n as usize,
            Cond::InDebt => self.debt > 0,
            Cond::FirstHand => self.hands_played == 0,
            Cond::LastHand => self.hands_left == 1,
            Cond::WardenFight => self.warden,
            Cond::SuitIn(m) => card.map(|c| m & (1 << c.suit) != 0).unwrap_or(false),
        }
    }

    /// One slot's clauses of one timing.
    #[allow(clippy::too_many_arguments)]
    fn clauses(&self, slot: usize, timing: Timing, card: Option<&C>, hand: HandType, played: usize, uses: &mut [u8; 4], chips: &mut u64, mlt: &mut u64, gained: &mut u32, grow: &mut [i32; SLOT_CAP]) {
        for (ci, cl) in self.defs[slot].clauses.iter().enumerate() {
            if cl.timing != timing || (cl.limit > 0 && uses[ci] >= cl.limit) {
                continue;
            }
            let effects = if self.holds(cl.cond, card, hand, played) { cl.then } else { cl.otherwise };
            if !effects.is_empty() {
                uses[ci] = uses[ci].saturating_add(1);
            }
            self.effects(effects, Some(slot), hand, chips, mlt, gained, grow);
        }
    }

    /// Hand type and scoring cards under the hand rules: the fast evaluator, or the engine's when a page changes
    /// the rules.
    fn evaluate(&self, cards: &[C]) -> (HandType, u8) {
        if self.hand_rules & !RULE_V4 == 0 {
            return eval(cards, self.hand_rules != 0);
        }
        let mut buf = [embers_core::Card::default(); 5];
        for (k, c) in cards.iter().enumerate() {
            buf[k] = embers_core::Card { id: c.id, suit: c.suit, rank: c.rank, seal: c.seal };
        }
        evaluate_mask(&buf[..cards.len()], self.hand_rules)
    }

    /// The Settlement of playing `cards` (in hand order), with `held` left in hand, as run.rs computes it.
    fn score(&self, cards: &[C], held: &[C]) -> u64 {
        let (t, sm) = self.evaluate(cards);
        let (bc, bm) = hand_base(t, self.levels[t as usize].saturating_add(self.level_bonus));
        let n = self.np;
        let mut chips = bc;
        let mut mlt = bm * 100 + self.stoke_mult * 100 * self.stokes as u64;
        if self.banked > 0 {
            mlt = mlt.saturating_add(self.banked * 100);
        }
        let mut uses = [[0u8; 4]; SLOT_CAP];
        let mut gained = 0u32;
        let mut grow = [0i32; SLOT_CAP];
        let first = if self.hands_played == 0 { self.first_extra } else { 0 };
        let mut k = 0u64;
        for (i, c) in cards.iter().enumerate() {
            if sm & (1 << i) == 0 {
                continue;
            }
            let extra: u8 = self.retrigger[..n].iter().filter(|(cards, _)| k < *cards).map(|(_, t)| *t).sum::<u8>() + first;
            k += 1;
            for _ in 0..1 + extra {
                chips = chips.saturating_add(c.chips as u64);
                self.effects(seal_def(c.seal).on_score, None, t, &mut chips, &mut mlt, &mut gained, &mut grow);
                for slot in 0..n {
                    self.clauses(slot, Timing::ScoringCard, Some(c), t, cards.len(), &mut uses[slot], &mut chips, &mut mlt, &mut gained, &mut grow);
                }
            }
        }
        if (0..n).any(|s| self.defs[s].clauses.iter().any(|c| c.timing == Timing::Held)) {
            for c in held {
                for slot in 0..n {
                    self.clauses(slot, Timing::Held, Some(c), t, cards.len(), &mut uses[slot], &mut chips, &mut mlt, &mut gained, &mut grow);
                }
            }
        }
        for slot in 0..n {
            self.clauses(slot, Timing::Play, None, t, cards.len(), &mut uses[slot], &mut chips, &mut mlt, &mut gained, &mut grow);
            match self.editions[slot] {
                EDITION_GILT => chips = chips.saturating_add(GILT_CHIPS),
                EDITION_HOLO => mlt = mlt.saturating_add(HOLO_MULT * 100),
                EDITION_ILLUMINATED => mlt = mlt.saturating_mul(ILLUMINATED_TIMES) / 100,
                _ => {}
            }
        }
        let mut settlement = chips.saturating_mul(mlt) / 100;
        for k in &self.curses[..self.ncurses] {
            if let Curse::Halve(cond) = *k {
                if self.holds(cond, None, t, cards.len()) {
                    settlement /= 2;
                }
            }
        }
        settlement
    }

    /// What discarding `cards` does through the pages (v4: Mult banked for the next play, Embers), as run.rs's
    /// discard.
    fn on_discard(&mut self, cards: impl Iterator<Item = C>) {
        for card in cards {
            for slot in 0..self.np {
                for cl in self.defs[slot].clauses.iter().filter(|c| c.timing == Timing::Discard) {
                    let holds = match cl.cond {
                        Cond::HandIn(_) | Cond::FirstHand | Cond::LastHand => false,
                        Cond::CardsPlayed(n) => n == 0,
                        c => self.holds(c, Some(&card), HandType::HighCard, 0),
                    };
                    for e in if holds { cl.then } else { cl.otherwise } {
                        match *e {
                            Effect::BankMult(a) => self.banked += self.amount(a, Some(slot), None, 0, self.counters[slot] as u64),
                            Effect::GainEmbers(a) => self.embers += self.amount(a, Some(slot), None, 0, self.counters[slot] as u64) as u32,
                            _ => {}
                        }
                    }
                }
            }
        }
    }

    fn score_mask(&self, hand: &[C], mask: u8) -> u64 {
        let mut buf = [C::default(); 5];
        let n = gather(hand, mask, &mut buf);
        let mut held = [C::default(); 8];
        let mut nh = 0;
        for (i, c) in hand.iter().enumerate() {
            if mask & (1 << i) == 0 && nh < 8 {
                held[nh] = *c;
                nh += 1;
            }
        }
        self.score(&buf[..n], &held[..nh])
    }
}

fn gather(hand: &[C], mask: u8, buf: &mut [C; 5]) -> usize {
    let mut n = 0;
    for (i, c) in hand.iter().enumerate() {
        if mask & (1 << i) != 0 && n < 5 {
            buf[n] = *c;
            n += 1;
        }
    }
    n
}

/// Hand type and scoring cards (a mask over `cards`) of 1–5 played cards; the same as `cards::evaluate`.
fn eval(cards: &[C], v4: bool) -> (HandType, u8) {
    let n = cards.len();
    let mut cnt = [0u8; 5];
    for i in 0..n {
        for j in 0..n {
            if cards[i].rank == cards[j].rank {
                cnt[i] += 1;
            }
        }
    }
    let cnt = &cnt[..n];
    let maxc = cnt.iter().copied().max().unwrap_or(0);
    let all = ((1u16 << n) - 1) as u8;
    let flush = n == 5 && cards.iter().all(|c| c.suit == cards[0].suit);
    let straight = n == 5 && maxc == 1 && {
        let lo = cards.iter().map(|c| c.rank).min().unwrap();
        let hi = cards.iter().map(|c| c.rank).max().unwrap();
        hi - lo == 4 || (hi == 14 && cards.iter().all(|c| c.rank == 14 || c.rank <= 5))
    };
    let mask_of = |k: u8| {
        cnt.iter()
            .enumerate()
            .filter(|(_, c)| **c == k)
            .fold(0u8, |m, (i, _)| m | 1 << i)
    };
    if straight && flush {
        return (HandType::StraightFlush, all);
    }
    if maxc == 4 || (v4 && maxc == 5) {
        return (HandType::Four, mask_of(maxc));
    }
    if maxc == 3 && cnt.contains(&2) {
        return (HandType::FullHouse, all);
    }
    if flush {
        return (HandType::Flush, all);
    }
    if straight {
        return (HandType::Straight, all);
    }
    if maxc == 3 {
        return (HandType::Three, mask_of(3));
    }
    let pairs = mask_of(2);
    if pairs.count_ones() == 4 {
        return (HandType::TwoPair, pairs);
    }
    if pairs.count_ones() == 2 {
        return (HandType::Pair, pairs);
    }
    let mut top = 0;
    for i in 1..n {
        if cards[i].rank > cards[top].rank {
            top = i;
        }
    }
    (HandType::HighCard, 1 << top)
}

/// Calls `f` with every submask of `m` with `k` bits.
fn submasks(m: u8, k: u32, f: &mut impl FnMut(u8)) {
    let mut s = m;
    while s != 0 {
        if s.count_ones() == k {
            f(s);
        }
        s = (s - 1) & m;
    }
}

/// Every play that can be the best one, as masks (scoring cards only; padding comes after).
/// The plays that can be best: singles, rank groups, two pairs, full houses, flushes and straights, under the hand
/// rules (expansion: paired suits, 4-card flushes and straights, straights with gaps).
fn candidates(hand: &[C], rules: u8, f: &mut impl FnMut(u8)) {
    let mut rm = [0u8; 15];
    let mut sm = [0u8; 4];
    for (i, c) in hand.iter().enumerate() {
        rm[c.rank as usize] |= 1 << i;
        sm[(suit_under(c.suit, rules) & 3) as usize] |= 1 << i;
    }
    for i in 0..hand.len() {
        f(1 << i);
    }
    for r in 2..15 {
        let m = rm[r];
        let n = m.count_ones();
        if n < 2 {
            continue;
        }
        for k in 2..=n.min(4) {
            submasks(m, k, f);
        }
        for (r2, &m2) in rm.iter().enumerate().skip(2) {
            if r2 == r || m2.count_ones() < 2 {
                continue;
            }
            if r2 > r {
                submasks(m, 2, &mut |p1| submasks(m2, 2, &mut |p2| f(p1 | p2)));
            }
            if n >= 3 {
                submasks(m, 3, &mut |t| submasks(m2, 2, &mut |p| f(t | p)));
            }
        }
    }
    let need: u32 = if rules & RULE_FOUR_CARDS != 0 { 4 } else { 5 };
    for &m in &sm {
        if m.count_ones() >= need {
            submasks(m, need, f);
            if need == 4 && m.count_ones() >= 5 {
                submasks(m, 5, f);
            }
        }
    }
    // Runs of ranks (the Origin also low), one card for each rank: steps of 1, and with gaps one step of 2. With no
    // rules this gives the five-card straights in the order the v0.3 generator gave them.
    let skip = (rules & RULE_GAPS != 0) as usize;
    let ranks: [u8; 15] = core::array::from_fn(|r| if r == 1 { rm[14] } else { rm[r] });
    for start in 1..=14usize {
        runs(&ranks, start, skip, need as usize, 1, 0, f);
    }
}

/// Every run of `need` ranks starting at rank `r` (`len` ranks so far, cards `acc` before choosing at `r`), each
/// next rank 1 above the last, or 2 while `skip` (skips left) allows, with each choice of one card per rank (lowest
/// card first).
fn runs(ranks: &[u8; 15], r: usize, skip: usize, need: usize, len: usize, acc: u8, f: &mut impl FnMut(u8)) {
    let mut b = ranks[r];
    while b != 0 {
        let bit = b & b.wrapping_neg();
        b &= b - 1;
        if len == need {
            f(acc | bit);
            continue;
        }
        for next in r + 1..=(r + 1 + skip).min(14) {
            if ranks[next] != 0 {
                runs(ranks, next, skip - (next - r - 1), need, len + 1, acc | bit, f);
                if skip == 0 {
                    break;
                }
            }
        }
    }
}



/// Hand positions from least to most worth keeping.
fn junk_order(hand: &[C], plan: &Plan) -> [u8; 8] {
    let mut rank_n = [0u8; 15];
    let mut suit_n = [0u8; 4];
    for c in hand {
        rank_n[c.rank as usize] += 1;
        suit_n[(c.suit & 3) as usize] += 1;
    }
    let mut v = [(0i32, 0u8); 8];
    for (i, c) in hand.iter().enumerate().take(8) {
        v[i] = (keep_value(c, plan, &rank_n, &suit_n), i as u8);
    }
    let n = hand.len().min(8);
    v[..n].sort_unstable();
    let mut out = [0u8; 8];
    for i in 0..n {
        out[i] = v[i].1;
    }
    out
}

fn keep_value(c: &C, plan: &Plan, rank_n: &[u8; 15], suit_n: &[u8; 4]) -> i32 {
    let mut v = c.rank as i32;
    if rank_n[c.rank as usize] >= 2 {
        v += 12;
    }
    let sn = suit_n[(c.suit & 3) as usize];
    if sn >= 4 || (plan.flush && sn >= 3) {
        v += 7;
    }
    if plan.suit == Some(c.suit) {
        v += 8 + 3 * plan.suit_strength as i32;
    }
    if plan.ranks & (1 << c.rank) != 0 {
        v += 8;
    }
    v += match c.seal {
        SEAL_NONE => 0,
        SEAL_WAX => 3,
        _ => 20,
    };
    v
}

/// Pads `m` with the least useful other cards up to `k` cards. It first avoids cards that would change what scores
/// (a rank already played, or, for a single card, a higher one), then takes any.
fn pad(hand: &[C], m: u8, k: usize, order: &[u8; 8]) -> u8 {
    let n = hand.len();
    let mut out = m;
    let mut ranks = 0u16;
    let mut top = 0u8;
    for (i, c) in hand.iter().enumerate() {
        if m & (1 << i) != 0 {
            ranks |= 1 << c.rank;
            top = top.max(c.rank);
        }
    }
    let single = m.count_ones() == 1;
    for pass in 0..3 {
        for &p in &order[..n] {
            if out.count_ones() as usize >= k {
                return out;
            }
            let bit = 1u8 << p;
            let c = &hand[p as usize];
            let r = 1u16 << c.rank;
            let clash = ranks & r != 0;
            if out & bit != 0
                || (pass == 0 && (clash || (single && c.rank >= top)))
                || (pass == 1 && clash)
            {
                continue;
            }
            out |= bit;
            ranks |= r;
        }
    }
    out
}

/// The best legal play in `hand` and its Settlement.
fn best_play(ctx: &Ctx, hand: &[C], order: &[u8; 8]) -> (u8, u64) {
    let n = hand.len();
    if n == 0 {
        return (0, 0);
    }
    let all = ((1u16 << n) - 1) as u8;
    let exact = ctx.exact_play.map(|e| (e as usize).min(n).min(5));
    if let Some(k) = exact {
        if k == n {
            return (all, ctx.score_mask(hand, all));
        }
    }
    let mut best = (0u8, 0u64);
    let mut consider = |m: u8| {
        let s = ctx.score_mask(hand, m);
        if s > best.1 || best.0 == 0 {
            best = (m, s);
        }
    };
    candidates(hand, ctx.hand_rules, &mut |m| {
        let pc = m.count_ones() as usize;
        match exact {
            Some(k) => {
                if pc <= k {
                    consider(pad(hand, m, k, order));
                }
            }
            None => {
                consider(m);
                if ctx.five && pc < 5 && n >= 5 {
                    consider(pad(hand, m, 5, order));
                }
            }
        }
    });
    best
}

// ------------------------------------------------------------------------------------------------ the plan

/// What the pages ask for.
#[derive(Clone, Copy, Debug, Default)]
struct Plan {
    /// The suit the pages favour, and how strongly (1 ≈ one suit page).
    suit: Option<u8>,
    suit_strength: u8,
    /// A suit to build flushes in, if flushes pay (the favoured suit, or the deck's commonest).
    flush_suit: Option<u8>,
    flush: bool,
    /// Hand types the pages pay for (bit per type).
    hands: u16,
    /// Ranks the pages pay for.
    ranks: u16,
    five: bool,
    discard_more: bool,
    keep_discards: bool,
    stoke_more: bool,
    hold_embers: bool,
    retrigger: bool,
    /// v4: a suit whose discards bank Mult (Epitaph).
    bank_suit: Option<u8>,
    /// v4: pages that pay while in debt (Nameless).
    likes_debt: bool,
}

fn effect_weight(effects: &[Effect]) -> f64 {
    effects
        .iter()
        .map(|e| match *e {
            Effect::Chips(a) => a.base as f64 / 16.0,
            Effect::Mult(a) => a.base as f64 / 2.0,
            Effect::Times(k) => (k as f64 - 100.0) / 7.5,
            _ => 0.0,
        })
        .sum()
}

impl Plan {
    fn of(run: &Run) -> Plan {
        let mut p = Plan::default();
        let mut sw = [0f64; 4];
        let mut deck_suits = [0i32; 4];
        for c in &run.deck {
            deck_suits[(c.suit & 3) as usize] += 1;
        }
        for slot in 0..run.pages.len() {
            let d = run.slot_def(slot);
            for cl in d.clauses {
                match cl.cond {
                    Cond::Suit(s) | Cond::SuitSealed(s) if cl.timing == Timing::ScoringCard => {
                        sw[(s & 3) as usize] += effect_weight(cl.then)
                    }
                    Cond::RankIn(r) => p.ranks |= r,
                    Cond::HandIn(h) if effect_weight(cl.then) > effect_weight(cl.otherwise) => {
                        p.hands |= h
                    }
                    Cond::CardsPlayed(5) => p.five = true,
                    _ => {}
                }
                if cl.timing == Timing::Discard && cl.then.iter().any(|e| matches!(e, Effect::BankMult(_))) {
                    if let Cond::Suit(s) = cl.cond {
                        p.bank_suit = Some(s);
                    }
                }
                p.likes_debt |= cl.cond == Cond::InDebt;
                for e in cl.then.iter().chain(cl.otherwise) {
                    if let Effect::Chips(a) | Effect::Mult(a) = e {
                        p.likes_debt |= matches!(a.per, Some((Var::Debt, _, _)));
                        match a.per.map(|x| x.0) {
                            Some(Var::DiscardedThisFight) => p.discard_more = true,
                            Some(Var::DiscardsLeft) => p.keep_discards = true,
                            Some(Var::StokesTotal) => p.stoke_more = true,
                            Some(Var::EmbersHeld) => p.hold_embers = true,
                            _ => {}
                        }
                    }
                }
            }
            p.stoke_more |= d.stoke_bonus.base > 0 || d.stoke_bonus.per.is_some();
            p.retrigger |= d.retrigger_times > 0;
        }
        let mut best = (0.0, 0u8);
        for s in 0..4 {
            if sw[s] > 0.0 {
                let v = sw[s] + 0.08 * (deck_suits[s] - 13) as f64;
                if v > best.0 || best.0 == 0.0 {
                    best = (v, s as u8);
                }
            }
        }
        if best.0 > 0.0 {
            p.suit = Some(best.1);
            p.suit_strength = sw[best.1 as usize].round().clamp(1.0, 5.0) as u8;
        }
        let flush_bits = (1 << HandType::Flush as u16) | (1 << HandType::StraightFlush as u16);
        p.flush = p.suit.is_some() || p.hands & flush_bits != 0;
        let commonest = (0..4u8)
            .max_by_key(|s| (deck_suits[*s as usize], 3 - *s))
            .unwrap_or(0);
        p.flush_suit = p.suit.or(if p.flush { Some(commonest) } else { None });
        p
    }

    fn wants(&self, t: HandType) -> bool {
        self.hands & (1 << t as u16) != 0 || (self.flush && t == HandType::Flush)
    }
}

// ------------------------------------------------------------------------------------------------ sampling

/// Moves `k` random cards of `pool` to its front.
fn sample_front(pool: &mut [C], k: usize, rng: &mut BotRng) {
    let n = pool.len();
    for i in 0..k.min(n) {
        let j = i + rng.below((n - i) as u64) as usize;
        pool.swap(i, j);
    }
}

/// Deck cards not in hand, as the scorer sees them.
fn unseen(run: &Run, ctx: &Ctx) -> Vec<C> {
    run.deck
        .iter()
        .filter(|c| !run.hand.contains(&c.id))
        .map(|c| ctx.card(c))
        .collect()
}

fn hand_cards(run: &Run, ctx: &Ctx) -> Vec<C> {
    run.hand
        .iter()
        .map(|id| run.card(*id).map(|c| ctx.card(c)).unwrap_or_default())
        .collect()
}

/// Mean best play over `n` fresh 8-card hands from the deck, and the mean gain of one Stoke on it.
fn fresh_hands(run: &Run, ctx: &Ctx, plan: &Plan, n: usize, rng: &mut BotRng) -> (f64, f64) {
    let mut pool: Vec<C> = run.deck.iter().map(|c| ctx.card(c)).collect();
    let k = HAND_SIZE.min(pool.len());
    let (mut sum, mut stoke) = (0.0, 0.0);
    let mut c1 = *ctx;
    c1.stokes = 0;
    let mut c2 = c1;
    c2.stokes = 1;
    c2.stokes_total += 1;
    for _ in 0..n {
        sample_front(&mut pool, k, rng);
        let h = &pool[..k];
        let order = junk_order(h, plan);
        let (m, s) = best_play(&c1, h, &order);
        sum += s as f64;
        stoke += c2.score_mask(h, m).saturating_sub(s) as f64;
    }
    (sum / n as f64, stoke / n as f64)
}

/// Settlement the run's decks score per play, by sampling hands (deterministic for one run state).
struct Sampler {
    hands: Vec<[C; 8]>,
    len: usize,
}

impl Sampler {
    fn new(run: &Run, ctx: &Ctx, n: usize, seed: u64) -> Sampler {
        let mut rng = BotRng::new(seed);
        let mut pool: Vec<C> = run.deck.iter().map(|c| ctx.card(c)).collect();
        let len = HAND_SIZE.min(pool.len());
        let mut hands = Vec::with_capacity(n);
        for _ in 0..n {
            sample_front(&mut pool, len, &mut rng);
            let mut h = [C::default(); 8];
            h[..len].copy_from_slice(&pool[..len]);
            hands.push(h);
        }
        Sampler { hands, len }
    }

    fn mean(&self, ctx: &Ctx, plan: &Plan) -> f64 {
        if self.hands.is_empty() {
            return 0.0;
        }
        let total: f64 = self
            .hands
            .iter()
            .map(|h| {
                let h = &h[..self.len];
                best_play(ctx, h, &junk_order(h, plan)).1 as f64
            })
            .sum();
        total / self.hands.len() as f64
    }
}

// ------------------------------------------------------------------------------------------------ fight

/// Cards discarded this fight, which a player knows (L4 counts them) but the run keeps private: read back from what
/// one play would score.
fn infer_discarded(run: &Run, ctx: &Ctx, hand: &[C]) -> u32 {
    let n = hand.len();
    if n == 0 {
        return 0;
    }
    let k = ctx.exact_play.map(|e| (e as usize).min(n)).unwrap_or(1);
    let mask = ((1u16 << k) - 1) as u8;
    let Some(actual) = preview(run, mask) else {
        return 0;
    };
    let (mut lo, mut hi) = (0u32, 1024u32);
    while lo < hi {
        let mid = (lo + hi) / 2;
        let mut c = *ctx;
        c.discarded = mid;
        if c.score_mask(hand, mask) >= actual {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    lo
}

/// Embers a Shortfall of `short` costs.
fn shortfall_cost(short: u64, due: u64) -> u64 {
    if due == 0 {
        0
    } else {
        (short * SHORTFALL_STEPS).div_ceil(due)
    }
}

/// Embers a payment of `cost` can take now (borrowing up to the limit).
fn can_pay(run: &Run, cost: u32) -> bool {
    cost <= run.embers || run.debt + (cost - run.embers) <= run.debt_limit()
}

fn fight(run: &Run, rng: &mut BotRng) -> Action {
    let plan = Plan::of(run);
    let mut ctx = Ctx::of(run);
    let mut hand = hand_cards(run, &ctx);
    if hand.is_empty() {
        return Action::Play(1);
    }
    let needs_discarded = (0..run.pages.len()).any(|slot| {
        run.slot_def(slot).clauses.iter().any(|cl| {
            cl.then
                .iter()
                .chain(cl.otherwise)
                .any(|e| matches!(e, Effect::Chips(a) | Effect::Mult(a) if matches!(a.per, Some((Var::DiscardedThisFight, _, _)))))
        })
    });
    if needs_discarded {
        ctx.discarded = infer_discarded(run, &ctx, &hand);
    }
    hand.truncate(8);
    let order = junk_order(&hand, &plan);
    let (bm, s0) = best_play(&ctx, &hand, &order);
    let need = run.due.saturating_sub(run.settled);

    if let Some(a) = fight_arcana(run, &plan, &ctx, &hand, bm, s0, need, rng) {
        return a;
    }
    if s0 >= need {
        return Action::Play(bm);
    }
    let h = run.hands_left as u64;
    let due = run.due.max(1);
    // Settlement worth one Ember: what a Shortfall charges.
    let per_ember = due as f64 / SHORTFALL_STEPS as f64;
    let reward = clear_reward(run.fight) as f64 + h.saturating_sub(1) as f64 + 1.0;

    // Discards: compare the next play after a few candidate discards with playing now.
    let draws = run.draw_len();
    let mut pool = unseen(run, &ctx);
    let mc_seed = rng.next_u64();
    let discard_eval = |ctx_after: &Ctx, pool: &[C], d: u8| -> f64 {
        let mut p = pool.to_vec();
        let mut r = BotRng::new(mc_seed);
        let kept: Vec<C> = hand
            .iter()
            .enumerate()
            .filter(|(i, _)| d & (1 << i) == 0)
            .map(|(_, c)| *c)
            .collect();
        let k = (d.count_ones() as usize).min(draws).min(p.len());
        let samples = 8;
        let mut c = *ctx_after;
        c.discarded += d.count_ones();
        c.on_discard(hand.iter().enumerate().filter(|(i, _)| d & (1 << i) != 0).map(|(_, c)| *c));
        let mut sum = 0.0;
        let mut nh = [C::default(); 8];
        for _ in 0..samples {
            sample_front(&mut p, k, &mut r);
            let n = (kept.len() + k).min(8);
            nh[..kept.len().min(8)].copy_from_slice(&kept[..kept.len().min(8)]);
            nh[kept.len().min(8)..n].copy_from_slice(&p[..n - kept.len().min(8)]);
            let o = junk_order(&nh[..n], &plan);
            sum += best_play(&c, &nh[..n], &o).1.min(need) as f64;
        }
        sum / samples as f64
    };
    let best_discard = |ctx_after: &Ctx, pool: &[C]| -> Option<(u8, f64)> {
        let mut best: Option<(u8, f64)> = None;
        for d in discard_candidates(&hand, &plan, bm, &order) {
            let e = discard_eval(ctx_after, pool, d);
            if best.map(|b| e > b.1).unwrap_or(true) {
                best = Some((d, e));
            }
        }
        best
    };
    let now = s0.min(need) as f64;
    let mut tried_discard = None;
    if run.discards_left > 0 && draws > 0 && hand.len() >= 2 {
        let mut ca = ctx;
        ca.discards_left -= 1;
        if let Some((d, e)) = best_discard(&ca, &pool) {
            let mut margin = 0.04;
            if plan.keep_discards {
                margin += 0.06 * h as f64;
            }
            if e > now * (1.0 + margin) + 1.0 {
                return Action::Discard(d);
            }
            tried_discard = Some(e);
        }
    }

    // How the rest of the fight looks: fresh hands from the deck as the estimate of each later play.
    let (fresh, stoke_gain) = fresh_hands(run, &ctx, &plan, 6, rng);
    let later = fresh * (1.0 + 0.08 * run.discards_left.min(3) as f64) * h.saturating_sub(1) as f64;
    let rem = (need - s0) as f64;
    let behind = rem > 0.85 * later;

    // Rake: one more discard, when behind and a discard would help enough.
    if behind && run.discards_left == 0 && run.rakes_used() < run.rake_limit() && draws > 0 && run.embers >= run.rake_cost() + 2
    {
        let mut ca = ctx;
        ca.discards_left = 0;
        let e = match tried_discard {
            Some(e) => e,
            None => best_discard(&ca, &pool).map(|x| x.1).unwrap_or(0.0),
        };
        let gain = e - now;
        let clears = e >= need as f64 * 0.95 && h == 1;
        if gain > 0.0 && (gain / per_ember * 1.3 > 3.0 || clears) {
            return Action::Rake;
        }
    }
    pool.clear();

    // Stoke prices for this play.
    let stoke_score = |k: u8, cost: u32| -> u64 {
        let mut c = ctx;
        c.stokes += k;
        c.stokes_total += k as u32;
        c.embers = c.embers.saturating_sub(cost);
        c.score_mask(&hand, bm)
    };
    let mut costs = [0u32; 4];
    let mut scores = [s0; 4];
    let room = 3u8.saturating_sub(run.pending_stokes);
    for k in 1..=room {
        costs[k as usize] = costs[k as usize - 1] + run.stoke_cost() + (k - 1) as u32;
        scores[k as usize] = stoke_score(k, costs[k as usize]);
    }
    let clearing_stokes = (1..=room).find(|k| scores[*k as usize] >= need);

    // Extra hand on the last hand, when stokes cannot close the fight and another play would matter.
    if h == 1
        && !run.extra_hand_used()
        && clearing_stokes
            .map(|k| costs[k as usize] > run.embers)
            .unwrap_or(true)
    {
        let gain = fresh.min(rem);
        let would_clear = s0 as f64 + fresh >= need as f64 * 0.9;
        let value = gain / per_ember + if would_clear { reward } else { 0.0 };
        if value > 5.5
            && (run.embers >= 5 || (would_clear && can_pay(run, 5) && run.debt + 5 <= 10))
        {
            return Action::ExtraHand;
        }
    }

    if room > 0 {
        let cost = run.stoke_cost();
        let affordable = cost <= run.embers;
        if h == 1 {
            // Last hand: the cheapest way through, counting the Shortfall and the lost reward.
            let outcome = |k: usize| -> f64 {
                let short = need.saturating_sub(scores[k]);
                let pay = if short == 0 {
                    -reward
                } else {
                    shortfall_cost(short, due) as f64
                };
                costs[k] as f64 + pay
            };
            let mut best_k = 0;
            for k in 1..=room as usize {
                let ok = costs[k] <= run.embers
                    || (scores[k] >= need
                        && can_pay(run, costs[k])
                        && run.debt + costs[k].saturating_sub(run.embers) <= 6);
                if ok && outcome(k) < outcome(best_k) - 0.01 {
                    best_k = k;
                }
            }
            if best_k > 0 && can_pay(run, cost) {
                return Action::Stoke;
            }
        } else if behind && affordable {
            let delta = scores[1].saturating_sub(s0) as f64;
            let eff_now = delta / cost as f64;
            let kappa = if plan.stoke_more { 0.35 } else { 0.6 };
            let base_cost = 2.0 + if ctx.exact_play.is_some() { 1.0 } else { 0.0 };
            let eff_later = stoke_gain / base_cost;
            let gap = rem - 0.85 * later;
            let cheap_later = stoke_gain * (h - 1) as f64;
            let worth = eff_now >= per_ember * kappa;
            let now_is_good = eff_now >= 0.9 * eff_later || gap > cheap_later;
            let clears_now = clearing_stokes.is_some() && later < rem * 1.2;
            if (worth && now_is_good)
                || (clears_now && costs[clearing_stokes.unwrap() as usize] <= run.embers)
            {
                return Action::Stoke;
            }
        }
    }
    let _ = order;
    Action::Play(dump_junk(&ctx, &hand, bm, s0, &plan, draws))
}

/// Pads the play with junk that does not lower its Settlement: a free discard.
fn dump_junk(ctx: &Ctx, hand: &[C], bm: u8, s0: u64, plan: &Plan, draws: usize) -> u8 {
    if ctx.exact_play.is_some() || plan.discard_more {
        return bm;
    }
    let mut rank_n = [0u8; 15];
    let mut suit_n = [0u8; 4];
    for c in hand {
        rank_n[c.rank as usize] += 1;
        suit_n[(c.suit & 3) as usize] += 1;
    }
    let mut m = bm;
    let mut dumped = 0;
    let order = junk_order(hand, plan);
    for &p in &order[..hand.len()] {
        if m.count_ones() >= 5 || dumped >= draws {
            break;
        }
        let c = &hand[p as usize];
        if m & (1 << p) != 0 || keep_value(c, plan, &rank_n, &suit_n) >= 10 {
            continue;
        }
        let m2 = m | (1 << p);
        if ctx.score_mask(hand, m2) >= s0 {
            m = m2;
            dumped += 1;
        }
    }
    m
}

/// A few discards worth comparing: keep the pairs, the best partial flush, the best partial straight, the best play.
fn discard_candidates(hand: &[C], plan: &Plan, bm: u8, order: &[u8; 8]) -> Vec<u8> {
    let n = hand.len();
    let all = ((1u16 << n) - 1) as u8;
    let mut out: Vec<u8> = Vec::with_capacity(6);
    // Discard up to five of the cards not kept, least useful first.
    let mut push = |keep: u8| {
        let mut d = 0u8;
        for &p in &order[..n] {
            if d.count_ones() >= 5 {
                break;
            }
            if keep & (1 << p) == 0 {
                d |= 1 << p;
            }
        }
        if d != 0 && d != all && !out.contains(&d) {
            out.push(d);
        }
    };
    let mut rm = [0u8; 15];
    let mut sm = [0u8; 4];
    for (i, c) in hand.iter().enumerate() {
        rm[c.rank as usize] |= 1 << i;
        sm[(c.suit & 3) as usize] |= 1 << i;
    }
    let sealed = hand
        .iter()
        .enumerate()
        .filter(|(_, c)| c.seal != SEAL_NONE && c.seal != SEAL_WAX)
        .fold(0u8, |m, (i, _)| m | 1 << i);
    // The best play.
    push(bm);
    // v4: everything but the suit whose discards bank Mult.
    if let Some(s) = plan.bank_suit {
        if sm[(s & 3) as usize] != 0 {
            push(all & !sm[(s & 3) as usize]);
        }
    }
    // Pairs and better, and the sealed cards.
    let groups = rm
        .iter()
        .filter(|m| m.count_ones() >= 2)
        .fold(0u8, |a, m| a | m);
    if groups != 0 {
        push(groups | sealed);
    }
    // The fullest suit (and the plan's suit).
    let mut suits: Vec<u8> = (0..4u8).collect();
    suits.sort_by_key(|s| {
        (
            core::cmp::Reverse(
                sm[*s as usize].count_ones() + if plan.flush_suit == Some(*s) { 1 } else { 0 },
            ),
            *s,
        )
    });
    for &s in suits.iter().take(if plan.flush { 2 } else { 1 }) {
        if sm[s as usize].count_ones() >= 3 {
            push(sm[s as usize]);
        }
    }
    // The fullest five-rank window, one card per rank.
    let mut best_w = (0u32, 0u8);
    for low in 1..=10u8 {
        let mut keep = 0u8;
        let mut hits = 0;
        for j in 0..5u8 {
            let r = if low + j == 1 { 14 } else { low + j };
            let m = rm[r as usize];
            if m != 0 {
                hits += 1;
                keep |= m & m.wrapping_neg();
            }
        }
        if hits > best_w.0 {
            best_w = (hits, keep);
        }
    }
    if best_w.0 >= 3 {
        push(best_w.1);
    }
    // High cards only.
    let mut high = 0u8;
    for &p in order[..n].iter().rev().take(2) {
        high |= 1 << p;
    }
    push(high | sealed);
    let _ = all;
    out
}

/// An Arcana worth using now, if any.
#[allow(clippy::too_many_arguments)]
fn fight_arcana(
    run: &Run,
    plan: &Plan,
    ctx: &Ctx,
    hand: &[C],
    bm: u8,
    s0: u64,
    need: u64,
    rng: &mut BotRng,
) -> Option<Action> {
    for (slot, &a) in run.arcana.iter().enumerate() {
        let slot = slot as u8;
        let use_it = |mask: u8, param: u8| Some(Action::UseArcana { slot, mask, param });
        match a {
            A_STAR_MAP => return use_it(0, choose_level(run, plan, rng)),
            A_WRIT if run.debt > 0 => return use_it(0, 0),
            A_REINSCRIBE => {
                if let Some((mask, suit)) = choose_reinscribe(plan, ctx, hand, s0, need) {
                    return use_it(mask, suit);
                }
            }
            A_BURN => {
                if run.deck.len() > 34 && hand.len() >= 6 {
                    let mut cands: Vec<(u8, usize)> = hand
                        .iter()
                        .enumerate()
                        .filter(|(i, c)| {
                            bm & (1 << i) == 0
                                && c.seal == SEAL_NONE
                                && match plan.suit {
                                    Some(s) => c.suit != s && c.rank <= 9,
                                    None => c.rank <= 5,
                                }
                                && plan.ranks & (1 << c.rank) == 0
                        })
                        .map(|(i, c)| (c.rank, i))
                        .collect();
                    cands.sort_unstable();
                    let mask = cands.iter().take(2).fold(0u8, |m, (_, i)| m | 1 << i);
                    if mask != 0 {
                        return use_it(mask, 0);
                    }
                }
            }
            A_ECHO => {
                let worth = |c: &C| -> i32 {
                    let seal = match c.seal {
                        SEAL_GLASS => 40,
                        SEAL_EMBER => 30,
                        SEAL_NONE => 0,
                        SEAL_WAX => 8,
                        _ => 25,
                    };
                    seal + c.rank as i32
                        + if plan.suit == Some(c.suit) { 12 } else { 0 }
                        + if plan.ranks & (1 << c.rank) != 0 {
                            12
                        } else {
                            0
                        }
                };
                if let Some(i) =
                    (0..hand.len()).max_by_key(|i| (worth(&hand[*i]), core::cmp::Reverse(*i)))
                {
                    return use_it(1 << i, 0);
                }
            }
            A_IMPRINT => {
                let worth = |i: usize, c: &C| -> i32 {
                    if c.seal != SEAL_NONE && c.seal != SEAL_WAX {
                        return -100;
                    }
                    c.rank as i32
                        + if plan.suit == Some(c.suit) { 12 } else { 0 }
                        + if plan.ranks & (1 << c.rank) != 0 {
                            12
                        } else {
                            0
                        }
                        + if bm & (1 << i) != 0 { 4 } else { 0 }
                        - if c.seal == SEAL_WAX { 10 } else { 0 }
                };
                if let Some(i) =
                    (0..hand.len()).max_by_key(|i| (worth(*i, &hand[*i]), core::cmp::Reverse(*i)))
                {
                    if worth(i, &hand[i]) > -100 {
                        return use_it(1 << i, 0);
                    }
                }
            }
            _ => {}
        }
    }
    None
}

/// Turned Mark: complete a flush now if that pays, else turn two off-suit cards to the plan's suit.
fn choose_reinscribe(plan: &Plan, ctx: &Ctx, hand: &[C], s0: u64, need: u64) -> Option<(u8, u8)> {
    let mut suit_n = [0u32; 4];
    for c in hand {
        suit_n[(c.suit & 3) as usize] += 1;
    }
    // Highest off-suit cards first.
    let off = |s: u8| -> Vec<usize> {
        let mut v: Vec<usize> = (0..hand.len()).filter(|i| hand[*i].suit != s).collect();
        v.sort_by_key(|i| {
            (
                core::cmp::Reverse(
                    hand[*i].chips + if hand[*i].seal != SEAL_NONE { 20 } else { 0 },
                ),
                *i,
            )
        });
        v
    };
    if s0 < need {
        let mut best: Option<(u64, u8, u8)> = None;
        for s in 0..4u8 {
            let n = suit_n[s as usize];
            if !(3..5).contains(&n) {
                continue;
            }
            let k = (5 - n) as usize;
            let picks = off(s);
            let mask = picks.iter().take(k).fold(0u8, |m, i| m | 1 << i);
            let mut h2 = hand.to_vec();
            for i in picks.iter().take(k) {
                h2[*i].suit = s;
            }
            let order = junk_order(&h2, plan);
            let (_, s2) = best_play(ctx, &h2, &order);
            let bonus = if plan.flush_suit == Some(s) { 1.1 } else { 1.0 };
            let v = (s2 as f64 * bonus) as u64;
            if s2 as f64 > s0 as f64 * 1.25 && best.map(|b| v > b.0).unwrap_or(true) {
                best = Some((v, mask, s));
            }
        }
        if let Some((_, mask, s)) = best {
            return Some((mask, s));
        }
    }
    let s = plan.flush_suit?;
    let picks = off(s);
    let mask = picks.iter().take(2).fold(0u8, |m, i| m | 1 << i);
    if mask == 0 {
        None
    } else {
        Some((mask, s))
    }
}

/// Star Chart: the hand type whose level-up adds most over sampled hands (the plan's types weigh more).
fn choose_level(run: &Run, plan: &Plan, rng: &mut BotRng) -> u8 {
    let mut ctx = Ctx::of(run);
    ctx.stokes = 0;
    ctx.discards_left = ctx.discards_left.max(1);
    ctx.exact_play = None;
    ctx.blank_suit = None;
    ctx.polluted = None;
    let sampler = Sampler::new(run, &ctx, 12, rng.next_u64());
    let base = sampler.mean(&ctx, plan);
    let mut best = (f64::MIN, HandType::Pair as u8);
    for t in HandType::ALL {
        let mut c = ctx;
        c.levels[t as usize] = c.levels[t as usize].saturating_add(1);
        let mut gain = sampler.mean(&c, plan) - base;
        if plan.wants(t) {
            gain = gain * 1.4 + base * 0.02;
        }
        if gain > best.0 {
            best = (gain, t as u8);
        }
    }
    best.1
}

// ------------------------------------------------------------------------------------------------ auction

/// Pages that multiply the Mult go after those that add to it.
fn multiplies(rules: &Ruleset, p: PageId) -> bool {
    rules.page(p).clauses.iter().any(|cl| cl.then.iter().chain(cl.otherwise).any(|e| matches!(e, Effect::Times(_))))
}

/// The slots as the builder wants them: adders, then multipliers (stable), a page that copies its right
/// neighbour (Echo Glass) just before the last page, and Sacrificial Knife at the end with what it eats.
fn ideal_order(rules: &Ruleset, pages: &[PageId], feed: bool) -> Vec<PageId> {
    let mut want: Vec<PageId> = pages.to_vec();
    want.sort_by_key(|p| multiplies(rules, *p));
    let copies = |p: &PageId| rules.page(*p).special == Special::CopyRight;
    let echoes: Vec<PageId> = want.iter().copied().filter(copies).collect();
    if !echoes.is_empty() {
        want.retain(|p| !copies(p));
        let at = want.len().saturating_sub(1);
        for (k, e) in echoes.into_iter().enumerate() {
            want.insert(at + k, e);
        }
    }
    // Sacrificial Knife: last, with nothing to eat; with every slot full, fed the cheapest common page (price at
    // most 5) at its right.
    let knives = |p: &PageId| matches!(rules.page(*p).special, Special::Sacrifice { .. });
    if want.iter().any(knives) {
        let ks: Vec<PageId> = want.iter().copied().filter(knives).collect();
        want.retain(|p| !knives(p));
        let food = want
            .iter()
            .enumerate()
            .filter(|(_, p)| feed && !is_ledger(**p) && rules.price(**p) <= 5)
            .min_by_key(|(_, p)| (rules.price(**p), **p))
            .map(|(i, _)| i);
        let food = food.map(|i| want.remove(i));
        want.extend(ks);
        want.extend(food);
    }
    want
}

/// What pages are worth besides the Settlement the sampler sees (v4: Embers, levels, Seals, discards, rules), as a
/// fraction of the hand's value. Rough, and a lower bound: the audits measure the rest.
fn side_value(rules: &Ruleset, pages: &[PageId]) -> f64 {
    let mut v = 0.0;
    for &p in pages {
        let d = rules.page(p);
        for cl in d.clauses {
            for e in cl.then.iter().chain(cl.otherwise) {
                v += match e {
                    Effect::GainEmbers(_) => 0.05,
                    Effect::LevelPlayedHand => 0.05,
                    Effect::SealCard(_) => 0.03,
                    Effect::GainDiscard => 0.03,
                    _ => 0.0,
                };
            }
        }
        if let Special::OverkillEmbers { .. } = d.special {
            v += 0.05;
        }
        if d.mods.rake_cost != 0 || d.mods.rake_limit != 0 {
            v += 0.02;
        }
    }
    v
}

/// Embers kept back at the auction for the fights ahead.
fn reserve(run: &Run, plan: &Plan) -> u32 {
    let upkeep: u32 = (0..run.pages.len()).map(|s| run.slot_def(s).upkeep).sum();
    let mut r = 4 + run.fight as u32 / 2 + 2 * upkeep;
    if plan.hold_embers {
        r += 6;
    }
    r
}

/// The interest a purchase gives up (+1 per 10 Embers held, up to 3), in Embers over the fights left.
fn interest_loss(run: &Run, price: u32) -> f64 {
    let before = (run.embers / 10).min(3);
    let after = (run.embers.saturating_sub(price) / 10).min(3);
    let fights_left = (FIGHTS - 1).saturating_sub(run.fight) as f64;
    (before - after) as f64 * fights_left.min(3.0) * 0.6
}

fn arcana_value(run: &Run, plan: &Plan, a: ArcanaId) -> f64 {
    let sealed = run
        .deck
        .iter()
        .filter(|c| c.seal != SEAL_NONE && c.seal != SEAL_WAX)
        .count();
    match a {
        A_STAR_MAP => {
            if plan.hands != 0 || plan.flush {
                0.30
            } else {
                0.25
            }
        }
        A_REINSCRIBE => {
            if plan.suit.is_some() {
                0.10 + 0.03 * plan.suit_strength as f64
            } else if plan.flush {
                0.10
            } else {
                0.0
            }
        }
        A_BURN => {
            if plan.suit.is_some() {
                0.08
            } else {
                0.04
            }
        }
        A_ECHO => {
            0.02 + 0.02 * sealed.min(3) as f64
                + if plan.suit.is_some() || plan.ranks != 0 {
                    0.03
                } else {
                    0.0
                }
        }
        A_IMPRINT => 0.05 + if plan.retrigger { 0.03 } else { 0.0 },
        A_WRIT => {
            if run.debt >= 5 {
                0.25
            } else if run.debt >= 3 {
                0.08
            } else {
                0.0
            }
        }
        A_SOUL => 0.4,
        _ => 0.0,
    }
}

/// What the pages `pages` are worth against the run's own, over sampled hands (as the auction values pages).
fn pages_value(run: &Run, plan: &Plan, pages: &[PageId]) -> f64 {
    let mut ctx = Ctx::of(run);
    ctx.stokes = 0;
    ctx.discards_left = 1;
    ctx.discarded = 6;
    let seed = run.total_settlement ^ ((run.fight as u64) << 48) ^ ((run.deck.len() as u64) << 40);
    let sampler = Sampler::new(run, &ctx, 14, seed);
    let base = sampler.mean(&ctx, plan).max(1.0);
    let ps = ideal_order(run.rules(), pages, false);
    sampler.mean(&ctx.with_pages(&ps), plan) / base - 1.0 + side_value(run.rules(), pages)
}

/// Expansion: a pack or a Soul Fragment's choice, the Last Stand, the endless nights.
fn pending(run: &Run, p: Pending) -> Action {
    match p {
        Pending::Choice { items, .. } => {
            let plan = Plan::of(run);
            let mut best: Option<(u8, f64)> = None;
            for (i, it) in items.iter().enumerate() {
                let v = match *it {
                    Some(Item::Page(page, edition)) if run.pages.len() < run.page_capacity() => {
                        let mut ps = run.pages.clone();
                        ps.push(page);
                        pages_value(run, &plan, &ps) + if edition != 0 { 0.05 } else { 0.0 }
                    }
                    Some(Item::Arcana(a)) if run.arcana.len() < MAX_ARCANA => arcana_value(run, &plan, a),
                    Some(Item::Card(suit, rank, _)) => {
                        0.01 + if plan.flush_suit == Some(suit) { 0.02 } else { 0.0 } + rank as f64 / 1400.0
                    }
                    _ => continue,
                };
                if v > 0.005 && best.map(|b| v > b.1).unwrap_or(true) {
                    best = Some((i as u8, v));
                }
            }
            match best {
                Some((i, _)) => Action::Pick(i),
                None => Action::Pass,
            }
        }
        Pending::LastStand => {
            let ctx = Ctx::of(run);
            let hand = hand_cards(run, &ctx);
            let plan = Plan::of(run);
            let (_, s0) = best_play(&ctx, &hand, &junk_order(&hand, &plan));
            let need = run.due.saturating_sub(run.settled);
            let cost = ((need * SHORTFALL_STEPS).div_ceil(run.due.max(1))) as u32;
            if s0 >= need || (s0 as f64 * 1.4 >= need as f64 && can_pay(run, cost.saturating_mul(2))) {
                Action::Stand
            } else {
                Action::Settle
            }
        }
        Pending::Endless => Action::GoOn,
    }
}

fn auction(run: &Run, rng: &mut BotRng) -> Action {
    let plan = Plan::of(run);
    // Arcana usable here.
    for (slot, &a) in run.arcana.iter().enumerate() {
        if a == A_STAR_MAP {
            return Action::UseArcana {
                slot: slot as u8,
                mask: 0,
                param: choose_level(run, &plan, rng),
            };
        }
        if a == A_WRIT && run.debt > 0 {
            return Action::UseArcana {
                slot: slot as u8,
                mask: 0,
                param: 0,
            };
        }
        if a == A_SOUL && run.pages.len() < run.page_capacity() {
            return Action::UseArcana { slot: slot as u8, mask: 0, param: 0 };
        }
    }
    // Debt compounds and raises the Due: pay it first (with pages that pay in debt, down to a little).
    let keep_debt = if plan.likes_debt { 2 } else { 0 };
    if run.debt > keep_debt && run.embers > 0 {
        let n = (run.debt - keep_debt).min(run.embers).min(255);
        return Action::Repay(n as u8);
    }
    // Multipliers last.
    let want = ideal_order(run.rules(), &run.pages, run.pages.len() >= run.page_capacity());
    if let Some(i) = (0..want.len()).find(|i| want[*i] != run.pages[*i]) {
        let j = (i + 1..run.pages.len())
            .find(|j| run.pages[*j] == want[i])
            .unwrap_or(i);
        if j != i {
            return Action::Reorder {
                from: j as u8,
                to: i as u8,
            };
        }
    }

    let reserve = reserve(run, &plan);
    let spare = |price: u32| run.embers >= price + reserve;
    // Sampled hands for page values: fixed for this visit (seeded by what does not change while it lasts).
    let mut ctx = Ctx::of(run);
    ctx.stokes = 0;
    ctx.discards_left = 1;
    ctx.discarded = 6;
    let seed = run.total_settlement ^ ((run.fight as u64) << 48) ^ ((run.deck.len() as u64) << 40);
    let sampler = Sampler::new(run, &ctx, 14, seed);
    let base = sampler.mean(&ctx, &plan).max(1.0);
    let value_with = |pages: &[PageId]| -> f64 {
        let ps = ideal_order(run.rules(), pages, false);
        sampler.mean(&ctx.with_pages(&ps), &plan) / base - 1.0 + side_value(run.rules(), pages)
    };
    let threshold = |price: f64| 0.012 * price;

    // (offer slot, value, price, is page)
    let mut buys: Vec<(u8, f64, u32, bool)> = Vec::new();
    let mut sell: Option<(u8, f64)> = None;
    for i in 0..4u8 {
        let Some(offer) = run.offers[i as usize] else {
            continue;
        };
        let price = run.rules().offer_price(offer);
        let eff = price as f64 + interest_loss(run, price);
        match offer {
            Offer::Page(p) => {
                if run.pages.len() < run.page_capacity() {
                    let mut ps = run.pages.clone();
                    ps.push(p);
                    let v = value_with(&ps);
                    if v >= threshold(eff) && spare(price) {
                        buys.push((i, v / eff, price, true));
                    }
                } else {
                    // Full: would swapping out the weakest Borrowed page for it pay?
                    for (slot, &w) in run.pages.iter().enumerate() {
                        if is_ledger(w) {
                            continue;
                        }
                        let mut ps = run.pages.clone();
                        ps[slot] = p;
                        let v = value_with(&ps);
                        let refund = run.rules().price(w) / 2;
                        let net = price.saturating_sub(refund) as f64 + 1.0;
                        if v >= threshold(net) + 0.06
                            && run.embers + refund >= price + reserve
                            && sell.map(|s| v > s.1).unwrap_or(true)
                        {
                            sell = Some((slot as u8, v));
                        }
                    }
                }
            }
            Offer::Arcana(a) => {
                if run.arcana.len() < MAX_ARCANA {
                    let v = arcana_value(run, &plan, a);
                    // Star Chart and Writ pay for themselves; the others are a luxury, and must leave a slot free for a Star Chart.
                    let luxury = a != A_STAR_MAP && a != A_WRIT;
                    let ok = if luxury {
                        run.arcana.is_empty() && spare(price + 10)
                    } else {
                        spare(price)
                    };
                    if v >= threshold(eff) && ok {
                        buys.push((i, v / eff, price, false));
                    }
                }
            }
        }
    }
    // Expansion: a pack, when Embers are spare and nothing better is on offer.
    if run.pack.is_some() && spare(PACK_PRICE + 6) && (run.pages.len() < run.page_capacity() || run.arcana.len() < MAX_ARCANA) {
        buys.push((4, 0.004, PACK_PRICE, false));
    }
    buys.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap().then(a.0.cmp(&b.0)));
    if let Some(&(i, _, price, page)) = buys.first() {
        // Take an Arcana first when both fit the budget (pages may be fixed, which ends the visit).
        if page {
            if let Some(&(j, _, p2, _)) = buys.iter().find(|b| !b.3) {
                if run.embers >= price + p2 + reserve {
                    return Action::Buy(j);
                }
            }
        }
        return Action::Buy(i);
    }
    if let Some((slot, _)) = sell {
        return Action::Sell(slot);
    }
    let cost = run.reroll_cost();
    // A page that grows on rerolls (Broker): reroll while it is cheap.
    let grows = run.pages.iter().any(|p| run.rules().page(*p).clauses.iter().any(|c| c.timing == Timing::Reroll));
    if grows && cost <= 3 && run.embers >= cost + reserve + 2 {
        return Action::Reroll;
    }
    // Nothing fits: look again if it is cheap and there is room.
    let room = run.pages.len() < run.page_capacity() || run.arcana.len() < MAX_ARCANA;
    if room && run.fight + 1 < FIGHTS - 1 && cost <= 3 && run.embers >= cost + reserve + 6 {
        return Action::Reroll;
    }
    Action::LeaveAuction
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bot::best_play as brute_best;
    use embers_core::cards::evaluate;

    fn seed(i: u32) -> [u8; 32] {
        let mut s = [7u8; 32];
        s[..4].copy_from_slice(&i.to_le_bytes());
        s
    }

    #[test]
    fn eval_matches_engine() {
        let mut rng = BotRng::new(1);
        for _ in 0..20_000 {
            let n = 1 + rng.below(5) as usize;
            let suits = if rng.below(3) == 0 { 1 } else { 4 };
            let cards: Vec<C> = (0..n)
                .map(|i| C {
                    id: i as u16,
                    rank: 2 + rng.below(13) as u8,
                    suit: rng.below(suits) as u8,
                    seal: 0,
                    chips: 0,
                })
                .collect();
            let real: Vec<embers_core::Card> = cards
                .iter()
                .map(|c| embers_core::Card {
                    id: c.id,
                    suit: c.suit,
                    rank: c.rank,
                    seal: 0,
                })
                .collect();
            let (t, s) = evaluate(&real);
            let (t2, m2) = eval(&cards, false);
            let m: u8 = s.iter().fold(0, |m, i| m | 1 << i);
            assert_eq!((t, m), (t2, m2), "{cards:?}");
        }
    }

    /// Random runs with random pages, seals and levels: the fast scorer equals the engine on every play, and the
    /// generated best play equals the brute-force best.
    #[test]
    fn scorer_matches_engine() {
        let mut rng = BotRng::new(2);
        for i in 0..300u32 {
            let mut run = Run::new(seed(i), &[], false).unwrap();
            let np = rng.below(6) as usize;
            for _ in 0..np {
                run.pages.push(rng.below(PAGE_KINDS as u64) as u8);
            }
            for c in run.deck.iter_mut() {
                if rng.below(5) == 0 {
                    c.seal = 1 + rng.below(4) as u8;
                }
            }
            for l in run.hand_levels.iter_mut() {
                *l = 1 + rng.below(3) as u8;
            }
            run.embers = rng.below(40) as u32;
            // Move into the fight a little: a discard, a Stoke, maybe a later fight's Warden.
            if rng.below(2) == 0 {
                let _ = run.apply(Action::Discard(0b111));
            }
            if rng.below(2) == 0 {
                let _ = run.apply(Action::Stoke);
            }
            let mut ctx = Ctx::of(&run);
            let hand = hand_cards(&run, &ctx);
            ctx.discarded = infer_discarded(&run, &ctx, &hand);
            for m in 1u16..256 {
                let m = m as u8;
                if m.count_ones() > 5 {
                    continue;
                }
                assert_eq!(
                    Some(ctx.score_mask(&hand, m)),
                    preview(&run, m),
                    "run {i} mask {m:#b} pages {:?}",
                    run.pages
                );
            }
            let plan = Plan::of(&run);
            let (_, fast) = best_play(&ctx, &hand, &junk_order(&hand, &plan));
            let (_, slow) = brute_best(&run);
            if ctx.five {
                assert!(
                    fast * 100 >= slow * 95,
                    "run {i}: {fast} vs {slow} hand {hand:?} pages {:?} best {:#b}",
                    run.pages,
                    brute_best(&run).0
                );
            } else {
                assert_eq!(fast, slow, "run {i} pages {:?}", run.pages);
            }
        }
    }

    /// The same with rules v4: every page, Rate, seals, debt and banked Mult.
    #[test]
    fn scorer_matches_engine_v4() {
        let mut rng = BotRng::new(4);
        for i in 0..300u32 {
            let rate = rng.below(5) as u8;
            let mut run = Run::with_rules(seed(i), &[], false, &embers_core::ruleset::RULES_V4, rate).unwrap();
            for _ in 0..rng.below(7) {
                run.pages.push(rng.below(41) as u8);
            }
            // Editions, counters, and the rival's curses (expansion).
            run.slots = (0..run.pages.len())
                .map(|_| embers_core::SlotState { counter: rng.below(12) as u16, edition: rng.below(5) as u8, sell_bonus: 0 })
                .collect();
            for _ in 0..rng.below(3) {
                run.curses.push(embers_core::defs::CURSES_V4[rng.below(41) as usize]);
            }
            run.curses.retain(|c| !matches!(c, Curse::None | Curse::Echo));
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
            let mut ctx = Ctx::of(&run);
            let hand = hand_cards(&run, &ctx);
            ctx.discarded = infer_discarded(&run, &ctx, &hand);
            for m in 1u16..256 {
                let m = m as u8;
                if m.count_ones() > 5 {
                    continue;
                }
                assert_eq!(Some(ctx.score_mask(&hand, m)), preview(&run, m), "run {i} mask {m:#b} pages {:?}", run.pages);
            }
        }
    }

    #[test]
    fn deterministic() {
        use crate::sim::{play_one, Setup};
        for i in 0..5 {
            let a = play_one(i, 3, &Setup::default(), &BUILDER);
            let b = play_one(i, 3, &Setup::default(), &BUILDER);
            assert_eq!(
                (
                    a.cleared,
                    a.fights,
                    a.actions,
                    a.total_settlement,
                    a.embers_end
                ),
                (
                    b.cleared,
                    b.fights,
                    b.actions,
                    b.total_settlement,
                    b.embers_end
                )
            );
        }
    }

    /// 200 random seeds and setups: never panics, every action is legal, Arcana get used.
    #[test]
    fn legal_and_uses_arcana() {
        let mut rng = BotRng::new(9);
        let mut used = [0u32; ARCANA_KINDS as usize];
        let mut illegal = 0;
        for i in 0..200u32 {
            let mut loadout: Vec<u8> = Vec::new();
            for _ in 0..rng.below(4) {
                let l = rng.below(LEDGER_CARDS as u64) as u8;
                if !loadout.contains(&l) {
                    loadout.push(l);
                }
            }
            let mut run = Run::new(seed(1000 + i), &loadout, false).unwrap();
            for _ in 0..rng.below(3) {
                if run.pages.len() < run.page_capacity() {
                    run.pages.push(B_SOOT + rng.below(8) as u8);
                }
            }
            let mut brng = BotRng::new(i as u64);
            let mut n = 0;
            while run.status.is_none() && n < 3000 {
                let a = BUILDER.decide(&run, &mut brng);
                if let Action::UseArcana { slot, .. } = a {
                    used[run.arcana[slot as usize] as usize] += 1;
                }
                if run.apply(a).is_err() {
                    illegal += 1;
                    if run.apply(Action::LeaveAuction).is_err()
                        && run.apply(Action::Play(1)).is_err()
                    {
                        run.apply(Action::Concede).unwrap();
                    }
                }
                n += 1;
            }
            assert!(run.status.is_some(), "run {i} did not end");
        }
        assert_eq!(illegal, 0, "illegal actions");
        assert!(used.iter().sum::<u32>() > 50, "arcana used: {used:?}");
        assert!(
            used.iter().filter(|u| **u > 0).count() >= 5,
            "arcana used: {used:?}"
        );
    }

    #[test]
    fn plan_reads_pages() {
        let mut run = Run::new(seed(1), &[L_BRASS_COG], false).unwrap();
        assert_eq!(Plan::of(&run).suit, Some(embers_core::cards::COG));
        run.pages.push(B_CANDLE_WAX);
        run.pages.push(B_TIMETABLE);
        let p = Plan::of(&run);
        assert_eq!(p.suit, Some(embers_core::cards::CANDLE));
        assert!(p.wants(HandType::TwoPair) && p.wants(HandType::FullHouse) && p.flush);
    }
}
