//! One run: the state machine of RULES §2, §4, §6, §7, §11.
//!
//! `Run::apply` takes one action. An illegal action returns `Err` and leaves the
//! run unchanged in every way that matters for replay: a tape containing one is
//! invalid as a whole (RULES §13).

use alloc::vec::Vec;

use crate::cards::{evaluate_with, Card, HandType, RULE_V4, SEAL_NONE, STONE};
use crate::content::*;
use crate::defs::{page, Amount, Cond, Covenant, Curse, Effect, PageDef, Special, Timing, Var, WardenDef, EDITION_BLANK, EDITION_GILT, EDITION_HOLO, EDITION_ILLUMINATED};
use crate::ruleset::{DeckDef, RateDef, Ruleset, F_EDITIONS, F_ENDLESS, F_LAST_STAND, F_PACKS, F_RIVAL, F_SOUL, RULES_V3};
use crate::rng::{blake2b256, Rng};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Play(u8),
    Discard(u8),
    Stoke,
    Rake,
    ExtraHand,
    UseArcana { slot: u8, mask: u8, param: u8 },
    Buy(u8),
    Sell(u8),
    Reroll,
    Reorder { from: u8, to: u8 },
    Repay(u8),
    LeaveAuction,
    Concede,
    /// Expansion: take item i of the pending choice (a pack, a Soul Fragment).
    Pick(u8),
    /// Expansion: take nothing (more) from the pending choice.
    Pass,
    /// Expansion: take the Last Stand (one more hand and one more discard, for double or nothing).
    Stand,
    /// Expansion: decline the Last Stand and settle the Shortfall.
    Settle,
    /// Expansion: after the ninth fight, go on into the endless nights.
    GoOn,
    /// Expansion: after the ninth fight, end the run cleared.
    CashOut,
}

/// How a run is set up (v4): its Rate, its starting ledger, and the pages it may not see at the auction (bit p for
/// page p: pages not yet unlocked).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RunConfig {
    pub rate: u8,
    pub deck: u8,
    pub locked: u64,
}

/// A page in a slot (expansion): its counter, its edition, and what has been added to its sell value.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SlotState {
    pub counter: u16,
    pub edition: u8,
    pub sell_bonus: u32,
}

/// Something a pack or a Soul Fragment offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Item {
    /// A page, with its edition.
    Page(PageId, u8),
    Arcana(ArcanaId),
    /// A card for the deck: suit, rank, Seal.
    Card(u8, u8, u8),
}

/// What a run waits for before anything else (expansion).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pending {
    /// Choose from these, `picks` more at most (`Pick`, or `Pass` to stop).
    Choice { items: [Option<Item>; 4], picks: u8 },
    /// The fight is about to end short: `Stand` or `Settle`.
    LastStand,
    /// The ninth fight is over: `GoOn` or `CashOut`.
    Endless,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Fight,
    Auction,
    Ended,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Cleared,
    Extinguished,
    Conceded,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    RunEnded,
    WrongPhase,
    BadSelection,
    LimitReached,
    CannotAfford,
    BadSlot,
    BadParam,
    BadLoadout,
}

/// What happened, for the UI to animate. Recorded only when asked for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    FightStarted { fight: u8, due: u64, debt: u32, polluted: Option<u16> },
    Drawn { cards: Vec<u16> },
    Stoked { count: u8, cost: u32 },
    CardScored { card: u16, chips: u64, mult: u64 },
    PageFired { slot: u8, page: PageId, chips: u64, mult: u64 },
    HandScored { hand: HandType, chips: u64, mult: u64, settlement: u64, settled: u64 },
    GlassShattered { card: u16 },
    Discarded { cards: Vec<u16> },
    EmbersChanged { embers: u32, debt: u32 },
    FightEnded { fight: u8, cleared: bool, reward: u32 },
    AuctionOpened { offers: [Option<Offer>; 4] },
    RunEnded { status: Status },
    /// v4: a card gained a Seal (it keeps it in the deck).
    CardSealed { card: u16, seal: u8 },
    /// v4: a hand type gained a level.
    HandLeveled { hand: HandType, level: u8 },
    /// v4: Mult banked for the next play (the total now banked).
    MultBanked { mult: u64 },
    /// v4: a page gave a discard (the discards now left).
    DiscardGained { discards_left: u8 },
    /// Expansion: the auction's editions (by offer) and its pack.
    AuctionExtras { editions: [u8; 4], pack: Option<u8> },
    /// Expansion: a choice is waiting (a pack, a Soul Fragment, the Last Stand, the endless nights).
    ChoiceOpened { pending: Pending },
    /// Expansion: a page left its slot by itself (burnt out, gone out, sacrificed).
    PageLost { slot: u8, page: PageId },
    /// Expansion: a page's counter changed.
    CounterChanged { slot: u8, counter: u16 },
    /// Expansion: the rival collector took a page.
    RivalTook { page: PageId },
}

/// What a play scores, and what else it does (v4), as `Run::score_cards` works it out without changing the run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub hand: HandType,
    /// Positions (in the played cards) of the cards that score.
    pub scoring: Vec<usize>,
    pub chips: u64,
    /// In hundredths.
    pub mult: u64,
    pub settlement: u64,
    /// Embers gained while scoring.
    pub embers: u32,
    /// Cards that gain a Seal: (card id, seal).
    pub seals: Vec<(u16, u8)>,
    /// Mult banked for the next play (whole numbers).
    pub banked: u64,
    /// Discards gained.
    pub discards: u8,
    /// Expansion: what each slot's counter changes by.
    pub grow: [i32; SLOT_CAP],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RunResult {
    pub status: Status,
    pub fights_passed: u8,
    pub embers: u32,
    pub debt: u32,
    pub total_settlement: u64,
    pub state_hash: [u8; 32],
    /// Expansion: the run's best single play, and its hand type.
    pub best_play: u64,
    pub best_hand: u8,
}

#[derive(Clone, Debug)]
pub struct Run {
    seed: [u8; 32],
    pub embers: u32,
    pub debt: u32,
    pub deck: Vec<Card>,
    next_card_id: u16,
    pub pages: Vec<PageId>,
    pub arcana: Vec<ArcanaId>,
    pub hand_levels: [u8; 9],
    pub fight: u8,
    pub phase: Phase,
    // Current fight.
    pub due: u64,
    pub settled: u64,
    pub hands_left: u8,
    pub discards_left: u8,
    pub hand: Vec<u16>,
    pub(crate) draw: Vec<u16>,
    pub polluted: Option<u16>,
    pub pending_stokes: u8,
    rakes: u8,
    extra_hand: bool,
    discarded_cards: u32,
    pub stokes_total: u32,
    // Current auction.
    pub offers: [Option<Offer>; 4],
    rerolls: u32,
    glass_rolls: u32,
    seal_rolls: u32,
    pub total_settlement: u64,
    pub fights_passed: u8,
    pub status: Option<Status>,
    events: Option<Vec<Event>>,
    rules: &'static Ruleset,
    rate: u8,
    /// v4: Mult banked for the next play (whole numbers); this fight only.
    pub banked_mult: u64,
    /// v4: Embers overkill has given this fight.
    overkill_embers: u32,
    // Expansion (docs/design/v4-expansion.md).
    deck_kind: u8,
    locked: u64,
    /// By slot, alongside `pages` (a missing entry is a fresh page).
    pub slots: Vec<SlotState>,
    pub pending: Option<Pending>,
    pub offer_editions: [u8; 4],
    pub pack: Option<u8>,
    packs_opened: u32,
    /// Pages the rival collector took since the last Warden, and the curses of this fight.
    pub rival: Vec<PageId>,
    pub curses: Vec<Curse>,
    discarded_run: u32,
    pub best_play: u64,
    pub best_hand: u8,
    legendary_seen: u64,
    /// Plays made this fight; whether the Last Stand was taken this fight.
    hands_played: u8,
    stood: bool,
}

/// A page that does nothing (an Echo Glass with nothing to copy).
static NO_PAGE: PageDef = page(&[]);

/// The cards of a starting ledger (expansion; the standard deck is all four suits, ranks 2–14, one of each): by suit,
/// then rank, then copy, numbered in that order.
fn deck_of(d: &DeckDef) -> Vec<Card> {
    let mut deck = Vec::with_capacity(d.suits.len() * (15 - d.min_rank as usize) * d.copies as usize);
    for &suit in d.suits {
        for rank in d.min_rank..=14u8 {
            for _ in 0..d.copies {
                let seal = match d.sealed {
                    Some((s, seal)) if s == suit => seal,
                    _ => SEAL_NONE,
                };
                deck.push(Card { id: deck.len() as u16, suit, rank, seal });
            }
        }
    }
    deck
}

const fn mult(n: u64) -> u64 {
    n * 100
}

impl Run {
    /// Starts a run under the deployed rules (v0.3). `loadout` holds up to three distinct ledger cards (0–5).
    pub fn new(seed: [u8; 32], loadout: &[u8], record_events: bool) -> Result<Run, Error> {
        Run::with_rules(seed, loadout, record_events, &RULES_V3, 0)
    }

    /// Starts a run under `rules` at Rate `rate` (one the ruleset has).
    pub fn with_rules(seed: [u8; 32], loadout: &[u8], record_events: bool, rules: &'static Ruleset, rate: u8) -> Result<Run, Error> {
        Run::start(seed, loadout, record_events, rules, RunConfig { rate, ..RunConfig::default() })
    }

    /// Starts a run under `rules` as `config` sets it up.
    pub fn start(seed: [u8; 32], loadout: &[u8], record_events: bool, rules: &'static Ruleset, config: RunConfig) -> Result<Run, Error> {
        let rate = config.rate;
        if rules.rate(rate).is_none() || config.deck as usize >= rules.decks.len() {
            return Err(Error::BadParam);
        }
        if loadout.len() > MAX_LOADOUT {
            return Err(Error::BadLoadout);
        }
        for (i, l) in loadout.iter().enumerate() {
            if !is_ledger(*l) || loadout[..i].contains(l) {
                return Err(Error::BadLoadout);
            }
        }
        let deck = deck_of(rules.deck(config.deck));
        let mut run = Run {
            seed,
            embers: rules.n.start_embers,
            debt: 0,
            next_card_id: deck.len() as u16,
            deck,
            pages: loadout.to_vec(),
            arcana: Vec::new(),
            hand_levels: [1; 9],
            fight: 0,
            phase: Phase::Fight,
            due: 0,
            settled: 0,
            hands_left: 0,
            discards_left: 0,
            hand: Vec::new(),
            draw: Vec::new(),
            polluted: None,
            pending_stokes: 0,
            rakes: 0,
            extra_hand: false,
            discarded_cards: 0,
            stokes_total: 0,
            offers: [None; 4],
            rerolls: 0,
            glass_rolls: 0,
            seal_rolls: 0,
            total_settlement: 0,
            fights_passed: 0,
            status: None,
            events: if record_events { Some(Vec::new()) } else { None },
            rules,
            rate,
            banked_mult: 0,
            overkill_embers: 0,
            deck_kind: config.deck,
            locked: config.locked,
            slots: Vec::new(),
            pending: None,
            offer_editions: [0; 4],
            pack: None,
            packs_opened: 0,
            rival: Vec::new(),
            curses: Vec::new(),
            discarded_run: 0,
            best_play: 0,
            best_hand: 0,
            legendary_seen: 0,
            hands_played: 0,
            stood: false,
        };
        run.sync_slots();
        let ledger = rules.deck(config.deck);
        for &(t, level) in ledger.levels {
            run.hand_levels[t as usize] = level;
        }
        run.start_fight();
        // A ledger may start in debt (Red Ink); interest first falls due at the second fight.
        if ledger.start_debt > 0 {
            run.debt = ledger.start_debt;
        }
        if let Some(e) = ledger.start_embers {
            run.embers = e;
        }
        Ok(run)
    }

    // ------------------------------------------------------- slots (expansion)

    /// The state of a page entering a slot.
    fn fresh_slot(&self, p: PageId, edition: u8) -> SlotState {
        SlotState { counter: self.rules.page(p).counter_start, edition, sell_bonus: 0 }
    }

    /// Gives every page a slot state (pages put in the slots from outside, as tests and the simulator do, start
    /// fresh) and drops states of pages no longer there.
    fn sync_slots(&mut self) {
        while self.slots.len() < self.pages.len() {
            let p = self.pages[self.slots.len()];
            let st = self.fresh_slot(p, 0);
            self.slots.push(st);
        }
        self.slots.truncate(self.pages.len());
    }

    /// The state of the page in `slot`.
    pub fn slot_state(&self, slot: usize) -> SlotState {
        match self.slots.get(slot) {
            Some(st) => *st,
            None => self.fresh_slot(self.pages[slot], 0),
        }
    }

    /// Page slots now: 5, plus Full Folio, plus pages with the Blank edition.
    pub fn page_capacity(&self) -> usize {
        let extra: usize = (0..self.pages.len())
            .map(|s| self.slot_def(s).mods.page_slots as usize + (self.slot_state(s).edition == EDITION_BLANK) as usize)
            .sum();
        (MAX_PAGES + extra).min(SLOT_CAP)
    }

    fn add_page(&mut self, p: PageId, edition: u8) {
        self.sync_slots();
        let st = self.fresh_slot(p, edition);
        self.pages.push(p);
        self.slots.push(st);
    }

    fn remove_page(&mut self, slot: usize) -> PageId {
        self.sync_slots();
        self.slots.remove(slot);
        self.pages.remove(slot)
    }

    /// Puts the pages in `order` (those present, each once), the rest after them, keeping each page's state. For
    /// the simulator, which places the pages of a set.
    pub fn arrange_pages(&mut self, order: &[PageId]) {
        self.sync_slots();
        let mut idx: Vec<usize> = Vec::new();
        for p in order {
            if let Some(i) = (0..self.pages.len()).find(|i| self.pages[*i] == *p && !idx.contains(i)) {
                idx.push(i);
            }
        }
        let rest: Vec<usize> = (0..self.pages.len()).filter(|i| !idx.contains(i)).collect();
        idx.extend(rest);
        self.pages = idx.iter().map(|i| self.pages[*i]).collect();
        self.slots = idx.iter().map(|i| self.slots[*i]).collect();
    }

    /// What a page sells for: half its price (with its edition's), plus what it has saved.
    pub fn sell_value(&self, slot: usize) -> u32 {
        let st = self.slot_state(slot);
        (self.rules.price(self.pages[slot]) + self.rules.edition_price(st.edition)) / 2 + st.sell_bonus
    }

    /// The hand rules in force (`cards::RULE_*`): v4's own, and those the pages bring.
    pub fn hand_rules(&self) -> u8 {
        if self.rules.version < 4 {
            return 0;
        }
        (0..self.pages.len()).fold(RULE_V4, |r, s| r | self.slot_def(s).hand_rules)
    }

    /// The level hand type `t` counts as (expansion: pages may raise every level).
    pub fn level_of(&self, t: HandType) -> u8 {
        let bonus: u8 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.hand_levels).sum();
        self.hand_levels[t as usize].saturating_add(bonus)
    }

    /// Whether hand type `t` can gain levels (the Astrolabe ledger keeps Pair and High card at 1).
    fn can_level(&self, t: HandType) -> bool {
        self.rules.deck(self.deck_kind).fixed_levels & (1 << t as u16) == 0
    }

    fn curse_tax(&self, f: impl Fn(&Curse) -> u32) -> u32 {
        self.curses.iter().map(f).sum()
    }

    /// What the next Stoke would cost.
    pub fn stoke_cost(&self) -> u32 {
        let surcharge = self.warden_rule().map(|w| w.stoke_surcharge).unwrap_or(0)
            + self.rate_rule().stoke_surcharge
            + self.curse_tax(|c| if let Curse::StokeTax(n) = c { *n } else { 0 });
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.stoke_cost as i32).sum();
        // Never free: at least 1 Ember.
        (self.rules.n.stoke_cost as i32 + d).max(1) as u32 + self.pending_stokes as u32 + surcharge
    }

    /// The ruleset this run is played under, and its Rate.
    pub fn rules(&self) -> &'static Ruleset {
        self.rules
    }

    pub fn rate(&self) -> u8 {
        self.rate
    }

    fn rate_rule(&self) -> &'static RateDef {
        self.rules.rate(self.rate).expect("checked at the start")
    }

    /// What the page in `slot` acts as: itself, or for an Echo Glass the page to its right (nothing if there is
    /// none, or if that one copies too).
    pub fn slot_def(&self, slot: usize) -> &'static PageDef {
        let d = self.rules.page(self.pages[slot]);
        if d.special != Special::CopyRight {
            return d;
        }
        match self.pages.get(slot + 1).map(|p| self.rules.page(*p)) {
            Some(r) if r.special != Special::CopyRight => r,
            _ => &NO_PAGE,
        }
    }

    /// Other pages in the slots that act as pages of this covenant.
    fn others_of(&self, slot: usize, cov: Covenant) -> u64 {
        if cov == Covenant::None {
            return 0;
        }
        (0..self.pages.len()).filter(|j| *j != slot && self.slot_def(*j).covenant == cov).count() as u64
    }

    /// What a Rake costs now (at least 1 Ember, however many pages lower it), and how many a fight allows.
    pub fn rake_cost(&self) -> u32 {
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.rake_cost as i32).sum();
        (self.rules.n.rake_cost as i32 + d).max(1) as u32 + self.curse_tax(|c| if let Curse::RakeTax(n) = c { *n } else { 0 })
    }

    pub fn rake_limit(&self) -> u8 {
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.rake_limit as i32).sum();
        (self.rules.n.rakes_per_fight as i32 + d).max(0) as u8
    }

    /// The most Debt a payment may leave.
    pub fn debt_limit(&self) -> u32 {
        self.rules.n.debt_limit + self.rules.deck(self.deck_kind).debt_limit + (0..self.pages.len()).map(|s| self.slot_def(s).mods.debt_limit as u32).sum::<u32>()
    }

    /// What the next reroll at the auction would cost.
    pub fn reroll_cost(&self) -> u32 {
        self.rules.n.reroll_cost + self.rerolls
    }

    pub fn draw_len(&self) -> usize {
        self.draw.len()
    }

    pub fn rakes_used(&self) -> u8 {
        self.rakes
    }

    /// Cards discarded so far this run, and plays made this fight (expansion).
    pub fn discarded_run(&self) -> u32 {
        self.discarded_run
    }

    pub fn hands_played(&self) -> u8 {
        self.hands_played
    }

    /// The starting ledger.
    pub fn deck_kind(&self) -> u8 {
        self.deck_kind
    }

    pub fn extra_hand_used(&self) -> bool {
        self.extra_hand
    }

    pub fn collector(&self) -> Collector {
        collector(self.fight)
    }

    pub fn take_events(&mut self) -> Vec<Event> {
        match self.events.as_mut() {
            Some(e) => core::mem::take(e),
            None => Vec::new(),
        }
    }

    fn emit(&mut self, e: Event) {
        if let Some(events) = self.events.as_mut() {
            events.push(e);
        }
    }

    pub fn card(&self, id: u16) -> Option<&Card> {
        self.deck.iter().find(|c| c.id == id)
    }

    fn card_mut(&mut self, id: u16) -> Option<&mut Card> {
        self.deck.iter_mut().find(|c| c.id == id)
    }

    /// Pays `cost`, borrowing what is missing (RULES §7.4). Fails, changing
    /// nothing, if the debt would pass the limit.
    fn pay(&mut self, cost: u32) -> Result<(), Error> {
        if cost <= self.embers {
            self.embers -= cost;
        } else {
            let borrow = cost - self.embers;
            if self.debt + borrow > self.debt_limit() {
                return Err(Error::CannotAfford);
            }
            self.embers = 0;
            self.debt += borrow;
        }
        let (embers, debt) = (self.embers, self.debt);
        self.emit(Event::EmbersChanged { embers, debt });
        Ok(())
    }

    fn gain(&mut self, amount: u32) {
        if amount > 0 {
            self.embers = self.embers.saturating_add(amount);
            let (embers, debt) = (self.embers, self.debt);
            self.emit(Event::EmbersChanged { embers, debt });
        }
    }

    fn end_run(&mut self, status: Status) {
        // A run that fails in the endless nights has cleared the nine fights.
        let status = if status == Status::Extinguished && self.fights_passed >= FIGHTS { Status::Cleared } else { status };
        self.pending = None;
        self.status = Some(status);
        self.phase = Phase::Ended;
        self.emit(Event::RunEnded { status });
    }

    fn warden(&self) -> Option<u8> {
        match collector(self.fight) {
            Collector::Warden(w) => Some(w),
            _ => None,
        }
    }

    /// This fight's Warden rule, if a Warden collects (defs.rs).
    fn warden_rule(&self) -> Option<&'static WardenDef> {
        self.warden().map(|w| self.rules.warden(w))
    }

    /// An amount (defs.rs) in the run's current state, for the page acting in `cx`.
    fn amount(&self, a: Amount, cx: &Cx) -> u64 {
        let v = match a.per {
            None => return cx.scale(a.base),
            Some((var, num, den)) => {
                let v = match var {
                    Var::StokesTotal => self.stokes_total as u64,
                    Var::DiscardedThisFight => self.discarded_cards as u64,
                    Var::DiscardsLeft => self.discards_left as u64,
                    Var::EmbersHeld => self.embers as u64 + cx.embers_gained as u64,
                    Var::Debt => self.debt as u64,
                    Var::SealedInDeck => self.deck.iter().filter(|c| c.seal != SEAL_NONE).count() as u64,
                    Var::PlayedHandLevel => cx.hand.map(|h| self.level_of(h) as u64).unwrap_or(0),
                    Var::DistinctCovenants => {
                        let mut seen = [false; 7];
                        for s in 0..self.pages.len() {
                            let c = self.slot_def(s).covenant;
                            if c != Covenant::None {
                                seen[c as usize] = true;
                            }
                        }
                        seen.iter().filter(|x| **x).count() as u64
                    }
                    Var::OtherCovenantPages => cx.others,
                    Var::Counter => cx.counter,
                    Var::DiscardedThisRun => self.discarded_run as u64,
                };
                a.base + v * num / den
            }
        };
        cx.scale(v)
    }

    /// Applies effects (defs.rs) to a play's Chips and Mult, and what else they do to `out`.
    fn apply_effects(&self, effects: &[Effect], chips: &mut u64, mlt: &mut u64, cx: &mut Cx, card: Option<&Card>, out: &mut Effects) {
        for e in effects {
            match *e {
                Effect::Chips(a) => *chips = chips.saturating_add(self.amount(a, cx)),
                Effect::Mult(a) => *mlt = mlt.saturating_add(mult(self.amount(a, cx))),
                Effect::Times(k) => *mlt = mlt.saturating_mul(cx.scale_times(k)) / 100,
                Effect::GainEmbers(a) => {
                    let n = self.amount(a, cx) as u32;
                    cx.embers_gained += n;
                    out.embers += n;
                }
                Effect::SealCard(seal) => {
                    if let Some(c) = card {
                        if !out.seals.iter().any(|(id, _)| *id == c.id) {
                            out.seals.push((c.id, seal));
                        }
                    }
                }
                Effect::BankMult(a) => out.banked += self.amount(a, cx),
                Effect::GainDiscard => out.discards += 1,
                Effect::LevelPlayedHand => out.level_hand = true,
                Effect::Grow(n) => {
                    if let Some(slot) = cx.slot {
                        out.grow[slot] += n as i32;
                        cx.counter = (cx.counter as i64 + n as i64).max(0) as u64;
                    }
                }
                Effect::TimesAmount(a) => {
                    let k = self.amount(a, cx);
                    *mlt = mlt.saturating_mul(cx.scale_times(k)) / 100
                }
            }
        }
    }

    /// Whether a clause's condition holds for `card` (None: no card at this timing) in a play of `hand`. Suit
    /// conditions read the card's own suit: paired suits (Twin Ledger) count only in hands.
    fn holds(&self, cond: Cond, card: Option<&Card>, hand: Option<HandType>, played: usize, _rules: u8) -> bool {
        let same_suit = |c: &Card, s: u8| c.suit == s;
        match cond {
            Cond::Always => true,
            Cond::Suit(s) => card.map(|c| same_suit(c, s)).unwrap_or(false),
            Cond::RankIn(r) => card.map(|c| r & (1 << c.rank) != 0).unwrap_or(false),
            Cond::Unsealed => card.map(|c| c.seal == SEAL_NONE).unwrap_or(false),
            Cond::Sealed => card.map(|c| c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitSealed(s) => card.map(|c| same_suit(c, s) && c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitUnsealed(s) => card.map(|c| same_suit(c, s) && c.seal == SEAL_NONE).unwrap_or(false),
            Cond::HandIn(h) => hand.map(|t| h & (1 << t as u16) != 0).unwrap_or(false),
            Cond::CardsPlayed(n) => played == n as usize,
            Cond::InDebt => self.debt > 0,
            Cond::FirstHand => self.hands_played == 0,
            Cond::LastHand => self.hands_left == 1,
            Cond::WardenFight => self.warden().is_some(),
            Cond::SuitIn(m) => card.map(|c| m & (1 << c.suit) != 0).unwrap_or(false),
        }
    }

    /// The context a page acts in: its covenant's other pages (for resonance and OtherCovenantPages).
    fn cx_for(&self, slot: usize, hand: Option<HandType>, embers_gained: u32) -> Cx {
        let d = self.slot_def(slot);
        let others = self.others_of(slot, d.covenant);
        Cx { resonance: d.resonance * others, others, hand, embers_gained, slot: Some(slot), counter: self.slot_state(slot).counter as u64 }
    }

    fn start_fight(&mut self) {
        if self.debt > 0 {
            self.debt += self.debt.div_ceil(self.rate_rule().interest_div);
        }
        let ledger = self.pages.iter().filter(|p| is_ledger(**p)).count() as u64;
        let mut base = self.rules.base_due(self.fight) * (100 + self.rules.ledger_due_percent * ledger) / 100;
        let pct = self.rate_rule().due_percent;
        if pct != 100 {
            base = base * pct / 100;
        }
        // Expansion: a starting ledger's collectors price in what it makes easy.
        let ledger_due = self.rules.deck(self.deck_kind).due_percent;
        if ledger_due != 100 {
            base = base * ledger_due / 100;
        }
        // Expansion: the rival's curses on a Warden's fight.
        self.curses = self.rival_curses();
        let due_up: u64 = self.curses.iter().map(|c| if let Curse::DueUp(p) = c { *p } else { 0 }).sum();
        if due_up > 0 {
            base = base * (100 + due_up) / 100;
        }
        // Debt raises every Due: the highest step it has reached.
        let [(low, low_pct), (high, high_pct)] = self.rules.n.debt_dues;
        self.due = if self.debt >= high {
            base * high_pct / 100
        } else if self.debt >= low {
            base * low_pct / 100
        } else {
            base
        };
        self.settled = 0;
        let fewer = |k: Curse| self.curses.iter().filter(|c| **c == k).count() as i8;
        let more_hands: i8 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.hands as i8).sum();
        self.hands_left = (self.rules.n.hands as i8 + more_hands - fewer(Curse::FewerHands)).max(1) as u8;
        self.discards_left = (self.rules.n.discards as i8 + self.rate_rule().discards - fewer(Curse::FewerDiscards)).max(0) as u8;
        self.hands_played = 0;
        self.stood = false;
        self.banked_mult = 0;
        self.overkill_embers = 0;
        self.pending_stokes = 0;
        self.rakes = 0;
        self.extra_hand = false;
        self.discarded_cards = 0;
        self.draw = self.deck.iter().map(|c| c.id).collect();
        Rng::stream(&self.seed, b"shuffle", self.fight as u32).shuffle(&mut self.draw);
        self.hand.clear();
        self.refill();
        self.polluted = None;
        if self.debt >= self.rules.n.pollute_debt && !self.hand.is_empty() {
            let pos = Rng::stream(&self.seed, b"pollute", self.fight as u32).below(self.hand.len() as u64);
            self.polluted = Some(self.hand[pos as usize]);
        }
        let (fight, due, debt, polluted) = (self.fight, self.due, self.debt, self.polluted);
        self.emit(Event::FightStarted { fight, due, debt, polluted });
        let upkeep: u32 = (0..self.pages.len()).map(|s| self.slot_def(s).upkeep).sum();
        if upkeep > 0 && self.pay(upkeep).is_err() {
            self.end_run(Status::Extinguished);
            return;
        }
        let drain: u32 = self.curses.iter().map(|c| if let Curse::Drain(n) = c { *n } else { 0 }).sum();
        if drain > 0 && self.pay(drain).is_err() {
            self.end_run(Status::Extinguished);
            return;
        }
        self.fight_start_pages();
    }

    fn refill(&mut self) {
        let mut drawn = Vec::new();
        while self.hand.len() < HAND_SIZE && !self.draw.is_empty() {
            let id = self.draw.remove(0);
            self.hand.push(id);
            drawn.push(id);
        }
        if !drawn.is_empty() {
            self.emit(Event::Drawn { cards: drawn });
        }
    }

    /// Hand positions selected by `mask`, ascending; validates count and range.
    fn selection(&self, mask: u8, min: u32, max: u32) -> Result<Vec<usize>, Error> {
        let count = mask.count_ones();
        if count < min || count > max {
            return Err(Error::BadSelection);
        }
        let positions: Vec<usize> = (0..8).filter(|i| mask & (1 << i) != 0).collect();
        if positions.iter().any(|&p| p >= self.hand.len()) {
            return Err(Error::BadSelection);
        }
        Ok(positions)
    }

    fn remove_from_hand(&mut self, positions: &[usize]) -> Vec<u16> {
        let mut removed = Vec::with_capacity(positions.len());
        for &p in positions.iter().rev() {
            removed.push(self.hand.remove(p));
        }
        removed.reverse();
        removed
    }

    pub fn apply(&mut self, action: Action) -> Result<(), Error> {
        if self.phase == Phase::Ended {
            return Err(Error::RunEnded);
        }
        // Expansion: a pending choice comes first; its actions need it.
        let allowed = match (self.pending, action) {
            (_, Action::Concede) => true,
            (Some(Pending::Choice { .. }), Action::Pick(_) | Action::Pass) => true,
            (Some(Pending::LastStand), Action::Stand | Action::Settle) => true,
            (Some(Pending::Endless), Action::GoOn | Action::CashOut) => true,
            (Some(_), _) => false,
            (None, Action::Pick(_) | Action::Pass | Action::Stand | Action::Settle | Action::GoOn | Action::CashOut) => false,
            (None, _) => true,
        };
        if !allowed {
            return Err(Error::WrongPhase);
        }
        match action {
            Action::Pick(i) => self.pick(i),
            Action::Pass => {
                self.pending = None;
                Ok(())
            }
            Action::Stand => {
                self.pending = None;
                self.stood = true;
                self.hands_left += 1;
                self.discards_left += 1;
                Ok(())
            }
            Action::Settle => {
                self.pending = None;
                self.shortfall();
                Ok(())
            }
            Action::GoOn => {
                self.pending = None;
                self.stock_auction();
                Ok(())
            }
            Action::CashOut => {
                self.pending = None;
                self.end_run(Status::Cleared);
                Ok(())
            }
            Action::Play(mask) => self.play(mask),
            Action::Discard(mask) => self.discard(mask),
            Action::Stoke => self.stoke(),
            Action::Rake => self.rake(),
            Action::ExtraHand => self.extra_hand(),
            Action::UseArcana { slot, mask, param } => self.use_arcana(slot, mask, param),
            Action::Buy(i) => self.buy(i),
            Action::Sell(i) => self.sell(i),
            Action::Reroll => self.reroll(),
            Action::Reorder { from, to } => self.reorder(from, to),
            Action::Repay(n) => self.repay(n),
            Action::LeaveAuction => self.leave_auction(),
            Action::Concede => {
                self.end_run(Status::Conceded);
                Ok(())
            }
        }
    }

    fn in_fight(&self) -> Result<(), Error> {
        if self.phase == Phase::Fight {
            Ok(())
        } else {
            Err(Error::WrongPhase)
        }
    }

    fn in_auction(&self) -> Result<(), Error> {
        if self.phase == Phase::Auction {
            Ok(())
        } else {
            Err(Error::WrongPhase)
        }
    }

    // ------------------------------------------------------------- fight

    fn stoke(&mut self) -> Result<(), Error> {
        self.in_fight()?;
        if self.pending_stokes >= self.rules.n.stokes_per_play {
            return Err(Error::LimitReached);
        }
        let cost = self.stoke_cost();
        self.pay(cost)?;
        self.pending_stokes += 1;
        self.stokes_total += 1;
        let count = self.pending_stokes;
        self.emit(Event::Stoked { count, cost });
        Ok(())
    }

    fn rake(&mut self) -> Result<(), Error> {
        self.in_fight()?;
        if self.rakes >= self.rake_limit() {
            return Err(Error::LimitReached);
        }
        self.pay(self.rake_cost())?;
        self.rakes += 1;
        self.discards_left += 1;
        Ok(())
    }

    fn extra_hand(&mut self) -> Result<(), Error> {
        self.in_fight()?;
        if self.extra_hand {
            return Err(Error::LimitReached);
        }
        self.pay(self.rules.n.extra_hand_cost)?;
        self.extra_hand = true;
        self.hands_left += 1;
        Ok(())
    }

    fn discard(&mut self, mask: u8) -> Result<(), Error> {
        self.in_fight()?;
        if self.discards_left == 0 {
            return Err(Error::LimitReached);
        }
        let positions = self.selection(mask, 1, MAX_PICK)?;
        self.discards_left -= 1;
        let cards = self.remove_from_hand(&positions);
        self.discarded_cards += cards.len() as u32;
        self.discarded_run += cards.len() as u32;
        let discarded: Vec<Card> = cards.iter().filter_map(|id| self.card(*id).copied()).collect();
        self.emit(Event::Discarded { cards });
        // v4: pages that act on each discarded card.
        let rules = self.hand_rules();
        for card in &discarded {
            let mut out = Effects::default();
            for slot in 0..self.pages.len().min(SLOT_CAP) {
                let mut cx = self.cx_for(slot, None, 0);
                for cl in self.slot_def(slot).clauses.iter().filter(|c| c.timing == Timing::Discard) {
                    let holds = self.holds(cl.cond, Some(card), None, 0, rules);
                    let (mut c, mut m) = (0, 0);
                    self.apply_effects(if holds { cl.then } else { cl.otherwise }, &mut c, &mut m, &mut cx, Some(card), &mut out);
                }
            }
            self.apply_side_effects(&out);
        }
        self.refill();
        self.settle_if_done();
        Ok(())
    }

    /// The hand positions and cards a play of `mask` plays, if that play is legal now.
    fn play_selection(&self, mask: u8) -> Result<(Vec<usize>, Vec<Card>), Error> {
        if self.phase == Phase::Ended {
            return Err(Error::RunEnded);
        }
        self.in_fight()?;
        if self.hands_left == 0 {
            return Err(Error::LimitReached);
        }
        let positions = self.selection(mask, 1, MAX_PICK)?;
        if let Some(n) = self.warden_rule().and_then(|w| w.exact_play) {
            let need = core::cmp::min(n as usize, self.hand.len());
            if positions.len() != need {
                return Err(Error::BadSelection);
            }
        }
        let played = positions.iter().map(|&p| *self.card(self.hand[p]).unwrap()).collect();
        Ok((positions, played))
    }

    /// The cards `Action::Play(mask)` would play, and what that play would score and do, without playing it; the
    /// error the play would give if it is not legal.
    pub fn preview_play(&self, mask: u8) -> Result<(Vec<Card>, Outcome), Error> {
        let (_, played) = self.play_selection(mask)?;
        let out = self.score(&played, &mut None);
        Ok((played, out))
    }

    fn play(&mut self, mask: u8) -> Result<(), Error> {
        let (positions, played) = self.play_selection(mask)?;
        // The scoring trace goes straight into the event log (if events are recorded).
        let mut events = self.events.take();
        let out = self.score(&played, &mut events);
        self.events = events;
        let Outcome { hand: hand_type, scoring, chips, mult: mlt, settlement, embers, seals, banked, discards, grow } = out;
        let before = self.settled;
        self.settled = self.settled.saturating_add(settlement);
        self.total_settlement = self.total_settlement.saturating_add(settlement);
        if settlement > self.best_play {
            self.best_play = settlement;
            self.best_hand = hand_type as u8;
        }
        self.hands_left -= 1;
        self.hands_played = self.hands_played.saturating_add(1);
        self.pending_stokes = 0;
        let settled = self.settled;
        self.emit(Event::HandScored { hand: hand_type, chips, mult: mlt, settlement, settled });

        // v4: what the play did besides scoring, then what clearing the fight does.
        self.banked_mult = 0;
        let side = Effects { embers, seals, banked, discards, level_hand: false, grow };
        self.apply_side_effects(&side);
        if before < self.due && self.settled >= self.due {
            self.on_cleared(hand_type, self.settled - self.due);
        }

        // Played cards leave the hand; glass may shatter (RULES §10.3).
        self.remove_from_hand(&positions);
        for &i in &scoring {
            let card = played[i];
            let one_in = self.rules.seal(card.seal).shatter_one_in;
            if one_in > 0 {
                let roll = Rng::stream(&self.seed, b"glass", self.glass_rolls).below(one_in);
                self.glass_rolls += 1;
                if roll == 0 {
                    self.deck.retain(|c| c.id != card.id);
                    self.emit(Event::GlassShattered { card: card.id });
                }
            }
        }

        if self.warden_rule().map(|w| w.discard_rightmost_after_play).unwrap_or(false) && !self.hand.is_empty() {
            let last = self.hand.len() - 1;
            let cards = self.remove_from_hand(&[last]);
            self.emit(Event::Discarded { cards });
        }
        self.refill();
        self.settle_if_done();
        Ok(())
    }

    /// What `played` (cards in play order) would score now, and what else the play would do, without changing the
    /// run. The play itself (`Action::Play`) goes through this, so a bot that asks it gets exactly what playing
    /// would give.
    pub fn score_cards(&self, played: &[Card]) -> Outcome {
        self.score(played, &mut None)
    }

    fn score(&self, played: &[Card], trace: &mut Option<Vec<Event>>) -> Outcome {
        let mut emit = |e: Event| {
            if let Some(t) = trace.as_mut() {
                t.push(e)
            }
        };
        let rules = self.hand_rules();
        let (hand_type, scoring) = evaluate_with(played, rules);
        let (base_chips, base_mult) = self.rules.hand_base(hand_type, self.level_of(hand_type));
        let n = self.pages.len().min(SLOT_CAP);
        let mut fx = Effects::default();
        // What each slot acts as, its state, and its covenant's other pages: once per play.
        let mut defs: [&'static PageDef; SLOT_CAP] = [&NO_PAGE; SLOT_CAP];
        let mut states = [SlotState::default(); SLOT_CAP];
        let mut others = [0u64; SLOT_CAP];
        for s in 0..n {
            defs[s] = self.slot_def(s);
            states[s] = self.slot_state(s);
        }
        for s in 0..n {
            let cov = defs[s].covenant;
            if cov != Covenant::None {
                others[s] = (0..n).filter(|j| *j != s && defs[*j].covenant == cov).count() as u64;
            }
        }
        let slot_cx = |s: usize, fx: &Effects| Cx {
            resonance: defs[s].resonance * others[s],
            others: others[s],
            hand: Some(hand_type),
            embers_gained: fx.embers,
            slot: Some(s),
            counter: (states[s].counter as i64 + fx.grow[s] as i64).max(0) as u64,
        };
        // Each Stoke: the rules' Mult, and what the pages add (v4).
        let mut stoke = self.rules.n.stoke_mult;
        for s in 0..n {
            let d = defs[s];
            if d.stoke_bonus.base != 0 || d.stoke_bonus.per.is_some() {
                stoke += self.amount(d.stoke_bonus, &slot_cx(s, &fx));
            }
        }
        let mut chips = base_chips;
        let mut mlt = mult(base_mult) + mult(stoke) * self.pending_stokes as u64;
        if self.banked_mult > 0 {
            mlt = mlt.saturating_add(mult(self.banked_mult));
        }

        // Retriggers: (number of first scoring cards, extra times) for each page that has them; and pages that
        // retrigger every card of the fight's first play (expansion).
        let mut retrigger = [(0u64, 0u8); SLOT_CAP];
        let mut first_hand_extra = 0u8;
        for (s, r) in retrigger.iter_mut().enumerate().take(n) {
            let d = defs[s];
            if d.retrigger_times > 0 {
                *r = (self.amount(d.retrigger_cards, &slot_cx(s, &Effects::default())), d.retrigger_times);
            }
            if d.special == Special::RetriggerFirstHand && self.hands_played == 0 {
                first_hand_extra += 1;
            }
        }
        // How many times each clause has acted in this play (for `limit`).
        let mut uses = [[0u8; 4]; SLOT_CAP];
        let blank_suit = self.warden_rule().and_then(|w| w.blank_suit);
        let muted = |c: &Card| self.curses.iter().any(|k| matches!(*k, Curse::Mute(cond) if self.holds(cond, Some(c), Some(hand_type), played.len(), 0)));
        for (k, &i) in scoring.iter().enumerate() {
            let card = played[i];
            let extra: u8 = retrigger.iter().take(n).filter(|(cards, _)| (k as u64) < *cards).map(|(_, t)| *t).sum::<u8>() + first_hand_extra;
            for _ in 0..1 + extra {
                let polluted = self.polluted == Some(card.id);
                let blanked = blank_suit == Some(card.suit);
                if !polluted && !blanked && !(!self.curses.is_empty() && muted(&card)) {
                    chips = chips.saturating_add(card.chip_value());
                }
                let mut cx = Cx { resonance: 0, others: 0, hand: Some(hand_type), embers_gained: fx.embers, slot: None, counter: 0 };
                self.apply_effects(self.rules.seal(card.seal).on_score, &mut chips, &mut mlt, &mut cx, Some(&card), &mut fx);
                self.slot_clauses(Timing::ScoringCard, Some(&card), hand_type, played.len(), rules, n, &defs, &slot_cx, &mut uses, &mut chips, &mut mlt, &mut fx, &mut emit);
                emit(Event::CardScored { card: card.id, chips, mult: mlt });
            }
        }

        // Cards left in hand (expansion).
        if (0..n).any(|s| defs[s].clauses.iter().any(|c| c.timing == Timing::Held)) {
            for id in self.hand.iter().filter(|id| !played.iter().any(|c| c.id == **id)) {
                let card = *self.card(*id).unwrap();
                self.slot_clauses(Timing::Held, Some(&card), hand_type, played.len(), rules, n, &defs, &slot_cx, &mut uses, &mut chips, &mut mlt, &mut fx, &mut emit);
            }
        }

        for slot in 0..n {
            let def = defs[slot];
            let edition = states[slot].edition;
            if def.clauses.is_empty() && edition == 0 {
                continue;
            }
            let (c0, m0) = (chips, mlt);
            let mut cx = slot_cx(slot, &fx);
            for (ci, cl) in def.clauses.iter().enumerate() {
                if cl.timing != Timing::Play || (cl.limit > 0 && uses[slot][ci] >= cl.limit) {
                    continue;
                }
                // A card condition on a play-timed clause has no card to look at: it does not hold.
                let holds = self.holds(cl.cond, None, Some(hand_type), played.len(), rules);
                let effects = if holds { cl.then } else { cl.otherwise };
                if !effects.is_empty() {
                    uses[slot][ci] = uses[slot][ci].saturating_add(1);
                }
                self.apply_effects(effects, &mut chips, &mut mlt, &mut cx, None, &mut fx);
            }
            // The page's edition (expansion), after what it does.
            match edition {
                EDITION_GILT => chips = chips.saturating_add(self.rules.n.gilt_chips),
                EDITION_HOLO => mlt = mlt.saturating_add(mult(self.rules.n.holo_mult)),
                EDITION_ILLUMINATED => mlt = mlt.saturating_mul(self.rules.n.illuminated_times) / 100,
                _ => {}
            }
            if (chips, mlt) != (c0, m0) {
                emit(Event::PageFired { slot: slot as u8, page: self.pages[slot], chips, mult: mlt });
            }
        }

        let mut settlement = chips.saturating_mul(mlt) / 100;
        // The rival's curses that halve this play (expansion).
        for k in &self.curses {
            if let Curse::Halve(cond) = *k {
                if self.holds(cond, None, Some(hand_type), played.len(), 0) {
                    settlement /= 2;
                }
            }
        }
        Outcome {
            hand: hand_type,
            scoring,
            chips,
            mult: mlt,
            settlement,
            embers: fx.embers,
            seals: fx.seals,
            banked: fx.banked,
            discards: fx.discards,
            grow: fx.grow,
        }
    }

    /// Every slot's clauses of one card timing (scoring card, held card), as the settlement order runs them.
    #[allow(clippy::too_many_arguments)]
    fn slot_clauses(
        &self,
        timing: Timing,
        card: Option<&Card>,
        hand_type: HandType,
        played: usize,
        rules: u8,
        n: usize,
        defs: &[&'static PageDef; SLOT_CAP],
        slot_cx: &dyn Fn(usize, &Effects) -> Cx,
        uses: &mut [[u8; 4]; SLOT_CAP],
        chips: &mut u64,
        mlt: &mut u64,
        fx: &mut Effects,
        emit: &mut dyn FnMut(Event),
    ) {
        for slot in 0..n {
            let def = defs[slot];
            if def.clauses.is_empty() {
                continue;
            }
            let (c0, m0) = (*chips, *mlt);
            let mut cx = slot_cx(slot, fx);
            for (ci, cl) in def.clauses.iter().enumerate() {
                if cl.timing != timing || (cl.limit > 0 && uses[slot][ci] >= cl.limit) {
                    continue;
                }
                let holds = self.holds(cl.cond, card, Some(hand_type), played, rules);
                let effects = if holds { cl.then } else { cl.otherwise };
                if !effects.is_empty() {
                    uses[slot][ci] = uses[slot][ci].saturating_add(1);
                }
                self.apply_effects(effects, chips, mlt, &mut cx, card, fx);
            }
            if (*chips, *mlt) != (c0, m0) {
                emit(Event::PageFired { slot: slot as u8, page: self.pages[slot], chips: *chips, mult: *mlt });
            }
        }
    }

    /// v4: Embers gained, Seals added, Mult banked, discards gained, by a play or a discard.
    fn apply_side_effects(&mut self, fx: &Effects) {
        if fx.embers > 0 {
            self.gain(fx.embers);
        }
        for &(id, seal) in &fx.seals {
            if let Some(c) = self.card_mut(id) {
                c.seal = seal;
                self.emit(Event::CardSealed { card: id, seal });
            }
        }
        if fx.banked > 0 {
            self.banked_mult = self.banked_mult.saturating_add(fx.banked);
            let mult = self.banked_mult;
            self.emit(Event::MultBanked { mult });
        }
        if fx.discards > 0 {
            self.discards_left = self.discards_left.saturating_add(fx.discards);
            let discards_left = self.discards_left;
            self.emit(Event::DiscardGained { discards_left });
        }
        // Expansion: counters, and pages that burn out at 0.
        if fx.grow.iter().any(|g| *g != 0) {
            self.sync_slots();
            let mut lost = Vec::new();
            for s in 0..self.pages.len().min(SLOT_CAP) {
                if fx.grow[s] == 0 {
                    continue;
                }
                let st = &mut self.slots[s];
                st.counter = (st.counter as i32 + fx.grow[s]).clamp(0, u16::MAX as i32) as u16;
                let counter = st.counter;
                self.emit(Event::CounterChanged { slot: s as u8, counter });
                if counter == 0 && self.rules.page(self.pages[s]).burns_out {
                    lost.push(s);
                }
            }
            for s in lost.into_iter().rev() {
                let page = self.remove_page(s);
                self.emit(Event::PageLost { slot: s as u8, page });
            }
        }
    }

    /// v4: a play of `hand` met the Due, `overkill` beyond it: what pages do then.
    fn on_cleared(&mut self, hand: HandType, overkill: u64) {
        for slot in 0..self.pages.len() {
            let def = self.slot_def(slot);
            if let Special::OverkillEmbers { per_quarter, cap } = def.special {
                let quarters = (overkill.saturating_mul(4) / self.due.max(1)) as u32;
                let gain = quarters.saturating_mul(per_quarter).min(cap.saturating_sub(self.overkill_embers));
                if gain > 0 {
                    self.overkill_embers += gain;
                    self.gain(gain);
                }
            }
            let mut fx = Effects::default();
            let mut cx = self.cx_for(slot, Some(hand), 0);
            for cl in def.clauses.iter().filter(|c| c.timing == Timing::FightCleared) {
                let holds = self.holds(cl.cond, None, Some(hand), 0, 0);
                let (mut c, mut m) = (0, 0);
                self.apply_effects(if holds { cl.then } else { cl.otherwise }, &mut c, &mut m, &mut cx, None, &mut fx);
            }
            if fx.level_hand && self.can_level(hand) {
                let l = &mut self.hand_levels[hand as usize];
                *l = l.saturating_add(1);
                let level = *l;
                self.emit(Event::HandLeveled { hand, level });
            }
            self.apply_side_effects(&fx);
        }
    }

    /// Ends the fight when the due is met, or when no further play is possible:
    /// no hands left, or nothing left to play (hand and draw pile both empty).
    fn settle_if_done(&mut self) {
        if self.phase != Phase::Fight || self.pending.is_some() {
            return;
        }
        if self.settled >= self.due {
            self.end_fight(true);
        } else if self.hands_left == 0 || (self.hand.is_empty() && self.draw.is_empty()) {
            // Expansion: out of hands, with cards still to play, the player may take a Last Stand.
            let cards_left = !(self.hand.is_empty() && self.draw.is_empty());
            if self.rules.features & F_LAST_STAND != 0 && !self.stood && self.hands_left == 0 && cards_left {
                self.open(Pending::LastStand);
                return;
            }
            self.shortfall();
        }
    }

    /// Settles a fight that ended short (RULES §4.5); after a lost Last Stand, for twice the Embers.
    fn shortfall(&mut self) {
        let short = self.due - self.settled;
        let mut cost = (short * self.rules.n.shortfall_steps).div_ceil(self.due) as u32;
        if self.stood {
            cost = cost.saturating_mul(2);
        }
        if self.pay(cost).is_err() {
            self.end_run(Status::Extinguished);
        } else {
            self.end_fight(false);
        }
    }

    fn open(&mut self, pending: Pending) {
        self.pending = Some(pending);
        self.emit(Event::ChoiceOpened { pending });
    }

    fn end_fight(&mut self, cleared: bool) {
        let wax: u32 = self.hand.iter().filter_map(|id| self.card(*id)).map(|c| self.rules.seal(c.seal).held_at_fight_end).sum();
        self.gain(wax);
        let mut reward = wax;
        if cleared {
            let mut base = self.rules.clear_reward(self.fight) + self.hands_left as u32 * self.rules.n.afterglow;
            // A Last Stand won pays double.
            if self.stood {
                base = base.saturating_mul(2);
            }
            self.gain(base);
            let interest = core::cmp::min(self.rules.n.interest_cap, self.embers / self.rules.n.interest_per);
            self.gain(interest);
            reward += base + interest;
        }
        self.fights_passed += 1;
        let fight = self.fight;
        self.emit(Event::FightEnded { fight, cleared, reward });
        self.fight_end_pages();
        if self.warden().is_some() {
            // A new night: the rival collects for the next Warden.
            self.rival.clear();
        }
        self.curses.clear();
        let endless = self.rules.features & F_ENDLESS != 0;
        if (self.fight + 1 >= FIGHTS && !endless) || self.fight == u8::MAX - 1 {
            self.end_run(Status::Cleared);
        } else {
            self.phase = Phase::Auction;
            self.rerolls = 0;
            if endless && self.fight + 1 == FIGHTS {
                self.open(Pending::Endless);
            } else {
                self.stock_auction();
            }
        }
    }

    /// Expansion: pages that act when a fight starts (sacrifice, then clauses; a page may burn out).
    fn fight_start_pages(&mut self) {
        if self.rules.version < 4 || self.pages.is_empty() {
            return;
        }
        self.sync_slots();
        let mut s = 0;
        while s < self.pages.len() {
            if let Special::Sacrifice { times } = self.rules.page(self.pages[s]).special {
                if s + 1 < self.pages.len() && !is_ledger(self.pages[s + 1]) {
                    let v = self.sell_value(s + 1);
                    let page = self.remove_page(s + 1);
                    self.emit(Event::PageLost { slot: (s + 1) as u8, page });
                    let st = &mut self.slots[s];
                    st.counter = st.counter.saturating_add(times.saturating_mul(v).min(u16::MAX as u32) as u16);
                    let counter = st.counter;
                    self.emit(Event::CounterChanged { slot: s as u8, counter });
                }
            }
            s += 1;
        }
        self.slot_timing(Timing::FightStart);
    }

    /// Runs every slot's clauses of a timing with no card (fight start, reroll), then what they did.
    fn slot_timing(&mut self, timing: Timing) {
        let mut fx = Effects::default();
        for slot in 0..self.pages.len().min(SLOT_CAP) {
            let def = self.slot_def(slot);
            if !def.clauses.iter().any(|c| c.timing == timing) {
                continue;
            }
            let mut cx = self.cx_for(slot, None, 0);
            for cl in def.clauses.iter().filter(|c| c.timing == timing) {
                let holds = self.holds(cl.cond, None, None, 0, 0);
                let (mut c, mut m) = (0, 0);
                self.apply_effects(if holds { cl.then } else { cl.otherwise }, &mut c, &mut m, &mut cx, None, &mut fx);
            }
        }
        self.apply_side_effects(&fx);
    }

    /// Expansion: pages that act when a fight ends (fragile pages may go out; savings grow).
    fn fight_end_pages(&mut self) {
        if self.rules.version < 4 || self.pages.is_empty() {
            return;
        }
        self.sync_slots();
        let mut lost = Vec::new();
        for s in 0..self.pages.len() {
            match self.rules.page(self.pages[s]).special {
                Special::Fragile { one_in } => {
                    if Rng::stream(&self.seed, b"fragile", (self.fight as u32) * 16 + s as u32).below(one_in) == 0 {
                        lost.push(s);
                    }
                }
                Special::Savings { per_fight } => self.slots[s].sell_bonus += per_fight,
                _ => {}
            }
        }
        for s in lost.into_iter().rev() {
            let page = self.remove_page(s);
            self.emit(Event::PageLost { slot: s as u8, page });
        }
    }

    /// The curses of this fight: on a Warden's, those of every page the rival took since the last Warden.
    fn rival_curses(&self) -> Vec<Curse> {
        if self.rules.features & F_RIVAL == 0 || self.warden().is_none() {
            return Vec::new();
        }
        let raw: Vec<Curse> = self.rival.iter().map(|p| self.rules.curses.get(*p as usize).copied().unwrap_or(Curse::None)).collect();
        raw.iter()
            .enumerate()
            .map(|(i, c)| match c {
                Curse::Echo => raw
                    .iter()
                    .enumerate()
                    .find(|(j, k)| *j != i && !matches!(k, Curse::Echo | Curse::None))
                    .map(|(_, k)| *k)
                    .unwrap_or(Curse::DueUp(15)),
                c => *c,
            })
            .filter(|c| *c != Curse::None)
            .collect()
    }

    // ----------------------------------------------------------- arcana

    fn use_arcana(&mut self, slot: u8, mask: u8, param: u8) -> Result<(), Error> {
        let slot = slot as usize;
        let a = *self.arcana.get(slot).ok_or(Error::BadSlot)?;
        match a {
            A_STAR_MAP => {
                let t = HandType::from_u8(param).ok_or(Error::BadParam)?;
                if !self.can_level(t) {
                    return Err(Error::BadParam);
                }
                self.hand_levels[t as usize] = self.hand_levels[t as usize].saturating_add(1);
            }
            A_SOUL => {
                // Expansion: two legendary pages not yet seen in this run (nor in the slots); take one or none.
                self.in_auction()?;
                let mut cands: Vec<PageId> =
                    self.rules.legendary.iter().copied().filter(|p| self.legendary_seen & (1u64 << p) == 0 && !self.pages.contains(p)).collect();
                if cands.is_empty() {
                    return Err(Error::BadParam);
                }
                Rng::stream(&self.seed, b"soul", (self.fight as u32) * 64 + self.packs_opened).shuffle(&mut cands);
                self.packs_opened += 1;
                let mut items = [None; 4];
                for (k, p) in cands.iter().take(2).enumerate() {
                    items[k] = Some(Item::Page(*p, 0));
                    self.legendary_seen |= 1u64 << p;
                }
                self.arcana.remove(slot);
                self.open(Pending::Choice { items, picks: 1 });
                return Ok(());
            }
            A_WRIT => self.debt = self.debt.saturating_sub(3),
            _ => {
                self.in_fight()?;
                match a {
                    A_REINSCRIBE => {
                        if param > STONE {
                            return Err(Error::BadParam);
                        }
                        for p in self.selection(mask, 1, 2)? {
                            let id = self.hand[p];
                            self.card_mut(id).unwrap().suit = param;
                        }
                    }
                    A_BURN => {
                        let positions = self.selection(mask, 1, 2)?;
                        for id in self.remove_from_hand(&positions) {
                            self.deck.retain(|c| c.id != id);
                        }
                        self.arcana.remove(slot);
                        self.settle_if_done();
                        return Ok(());
                    }
                    A_ECHO => {
                        let p = self.selection(mask, 1, 1)?[0];
                        let mut copy = *self.card(self.hand[p]).unwrap();
                        copy.id = self.next_card_id;
                        self.next_card_id += 1;
                        self.deck.push(copy);
                    }
                    A_IMPRINT => {
                        let p = self.selection(mask, 1, 1)?[0];
                        let seal = 1 + Rng::stream(&self.seed, b"seal", self.seal_rolls).below(4) as u8;
                        self.seal_rolls += 1;
                        let id = self.hand[p];
                        self.card_mut(id).unwrap().seal = seal;
                    }
                    _ => return Err(Error::BadParam),
                }
            }
        }
        self.arcana.remove(slot);
        Ok(())
    }

    // ---------------------------------------------------------- auction

    fn stock_auction(&mut self) {
        let index = (self.fight as u32) * 64 + self.rerolls;
        let mut rng = Rng::stream(&self.seed, b"auction", index);
        let mut offers = [None; 4];
        for offer in offers.iter_mut().take(2) {
            let pool = self.page_pool(rng.below(100) < self.rules.n.common_percent);
            *offer = Some(Offer::Page(pool[rng.below(pool.len() as u64) as usize]));
        }
        for offer in offers.iter_mut().skip(2) {
            *offer = Some(Offer::Arcana(rng.below(ARCANA_KINDS as u64) as u8));
        }
        // Expansion: a Soul Fragment now and then, editions on pages, a pack.
        let f = self.rules.features;
        if f & F_SOUL != 0 {
            for (i, offer) in offers.iter_mut().enumerate().skip(2) {
                if Rng::stream(&self.seed, b"soul-offer", index * 4 + i as u32).below(100) < self.rules.n.soul_percent {
                    *offer = Some(Offer::Arcana(A_SOUL));
                }
            }
        }
        self.offers = offers;
        self.emit(Event::AuctionOpened { offers });
        self.offer_editions = [0; 4];
        if f & F_EDITIONS != 0 {
            for i in 0..2 {
                self.offer_editions[i] = roll_edition(&self.rules.n.edition_odds, &mut Rng::stream(&self.seed, b"edition", index * 4 + i as u32));
            }
        }
        self.pack = if f & F_PACKS != 0 { Some(Rng::stream(&self.seed, b"pack", index).below(3) as u8) } else { None };
        if f & (F_EDITIONS | F_PACKS) != 0 {
            let (editions, pack) = (self.offer_editions, self.pack);
            self.emit(Event::AuctionExtras { editions, pack });
        }
    }

    /// The Borrowed pages the auction may draw from (common or rare), without locked ones; with every page of that
    /// rarity locked, the other rarity's (and with every page locked, all of them).
    fn page_pool(&self, common: bool) -> Vec<PageId> {
        let open = |list: &[PageId]| -> Vec<PageId> { list.iter().copied().filter(|p| self.locked & (1u64 << p) == 0).collect() };
        let (this, other) = if common { (self.rules.common, self.rules.rare) } else { (self.rules.rare, self.rules.common) };
        let pool = open(this);
        if !pool.is_empty() {
            return pool;
        }
        let pool = open(other);
        if !pool.is_empty() {
            return pool;
        }
        this.to_vec()
    }

    fn buy(&mut self, i: u8) -> Result<(), Error> {
        self.in_auction()?;
        if i == 4 {
            return self.buy_pack();
        }
        let offer = self.offers.get(i as usize).copied().flatten().ok_or(Error::BadSlot)?;
        match offer {
            Offer::Page(_) if self.pages.len() >= self.page_capacity() => return Err(Error::LimitReached),
            Offer::Arcana(_) if self.arcana.len() >= MAX_ARCANA => return Err(Error::LimitReached),
            _ => {}
        }
        let edition = self.offer_editions[i as usize];
        self.pay(self.rules.offer_price(offer) + self.rules.edition_price(edition))?;
        match offer {
            Offer::Page(p) => self.add_page(p, edition),
            Offer::Arcana(a) => self.arcana.push(a),
        }
        self.offers[i as usize] = None;
        self.offer_editions[i as usize] = 0;
        Ok(())
    }

    /// Expansion: buys the auction's pack and opens it.
    fn buy_pack(&mut self) -> Result<(), Error> {
        let kind = self.pack.ok_or(Error::BadSlot)?;
        self.pay(self.rules.n.pack_price)?;
        self.pack = None;
        let index = (self.fight as u32) * 64 + self.packs_opened;
        self.packs_opened += 1;
        let mut rng = Rng::stream(&self.seed, b"pack-items", index);
        let mut items = [None; 4];
        let picks = match kind {
            PACK_PAGES => {
                for (k, item) in items.iter_mut().enumerate().take(3) {
                    let pool = self.page_pool(rng.below(100) < self.rules.n.common_percent);
                    let p = pool[rng.below(pool.len() as u64) as usize];
                    let e = if self.rules.features & F_EDITIONS != 0 { roll_edition(&self.rules.n.edition_odds, &mut Rng::stream(&self.seed, b"pack-edition", index * 4 + k as u32)) } else { 0 };
                    *item = Some(Item::Page(p, e));
                }
                1
            }
            PACK_ARCANA => {
                for item in items.iter_mut().take(3) {
                    *item = Some(Item::Arcana(rng.below(ARCANA_KINDS as u64) as u8));
                }
                1
            }
            _ => {
                for item in items.iter_mut() {
                    let suit = rng.below(4) as u8;
                    let rank = 2 + rng.below(13) as u8;
                    let seal = 1 + rng.below(4) as u8;
                    *item = Some(Item::Card(suit, rank, seal));
                }
                2
            }
        };
        self.open(Pending::Choice { items, picks });
        Ok(())
    }

    /// Expansion: takes item `i` of the pending choice.
    fn pick(&mut self, i: u8) -> Result<(), Error> {
        let Some(Pending::Choice { mut items, picks }) = self.pending else {
            return Err(Error::WrongPhase);
        };
        let item = items.get(i as usize).copied().flatten().ok_or(Error::BadSlot)?;
        match item {
            Item::Page(p, e) => {
                if self.pages.len() >= self.page_capacity() {
                    return Err(Error::LimitReached);
                }
                self.add_page(p, e);
            }
            Item::Arcana(a) => {
                if self.arcana.len() >= MAX_ARCANA {
                    return Err(Error::LimitReached);
                }
                self.arcana.push(a);
            }
            Item::Card(suit, rank, seal) => {
                let id = self.next_card_id;
                self.next_card_id += 1;
                self.deck.push(Card { id, suit, rank, seal });
            }
        }
        items[i as usize] = None;
        let picks = picks - 1;
        self.pending = if picks == 0 || items.iter().all(|x| x.is_none()) { None } else { Some(Pending::Choice { items, picks }) };
        Ok(())
    }

    fn sell(&mut self, slot: u8) -> Result<(), Error> {
        self.in_auction()?;
        let page = *self.pages.get(slot as usize).ok_or(Error::BadSlot)?;
        if is_ledger(page) {
            return Err(Error::BadSlot);
        }
        let value = self.sell_value(slot as usize);
        self.remove_page(slot as usize);
        self.gain(value);
        Ok(())
    }

    fn reroll(&mut self) -> Result<(), Error> {
        self.in_auction()?;
        self.pay(2 + self.rerolls)?;
        self.rerolls += 1;
        self.slot_timing(Timing::Reroll);
        self.stock_auction();
        Ok(())
    }

    fn reorder(&mut self, from: u8, to: u8) -> Result<(), Error> {
        self.in_auction()?;
        let (from, to) = (from as usize, to as usize);
        if from >= self.pages.len() || to >= self.pages.len() {
            return Err(Error::BadSlot);
        }
        self.sync_slots();
        let page = self.pages.remove(from);
        self.pages.insert(to, page);
        let st = self.slots.remove(from);
        self.slots.insert(to, st);
        Ok(())
    }

    fn repay(&mut self, n: u8) -> Result<(), Error> {
        self.in_auction()?;
        let n = n as u32;
        if n == 0 || n > self.debt || n > self.embers {
            return Err(Error::BadParam);
        }
        self.embers -= n;
        self.debt -= n;
        let (embers, debt) = (self.embers, self.debt);
        self.emit(Event::EmbersChanged { embers, debt });
        Ok(())
    }

    fn leave_auction(&mut self) -> Result<(), Error> {
        self.in_auction()?;
        // Expansion: the rival collector takes the dearest page left (the leftmost of equals).
        if self.rules.features & F_RIVAL != 0 {
            let mut best: Option<(u32, PageId)> = None;
            for i in 0..4 {
                if let Some(Offer::Page(p)) = self.offers[i] {
                    let price = self.rules.price(p) + self.rules.edition_price(self.offer_editions[i]);
                    if best.map(|(b, _)| price > b).unwrap_or(true) {
                        best = Some((price, p));
                    }
                }
            }
            if let Some((_, page)) = best {
                self.rival.push(page);
                self.emit(Event::RivalTook { page });
            }
        }
        self.offers = [None; 4];
        self.offer_editions = [0; 4];
        self.pack = None;
        self.fight += 1;
        self.phase = Phase::Fight;
        self.start_fight();
        Ok(())
    }

    // ----------------------------------------------------------- result

    /// A digest of everything that can affect the rest of the run.
    pub fn state_hash(&self) -> [u8; 32] {
        let mut b: Vec<u8> = Vec::with_capacity(512);
        b.extend_from_slice(&self.seed);
        b.extend_from_slice(&self.embers.to_le_bytes());
        b.extend_from_slice(&self.debt.to_le_bytes());
        b.push(self.fight);
        b.push(self.phase as u8);
        b.push(self.status.map(|s| s as u8 + 1).unwrap_or(0));
        b.extend_from_slice(&self.hand_levels);
        b.extend_from_slice(&self.total_settlement.to_le_bytes());
        b.extend_from_slice(&self.settled.to_le_bytes());
        b.extend_from_slice(&self.due.to_le_bytes());
        b.extend_from_slice(&[self.hands_left, self.discards_left, self.pending_stokes, self.fights_passed]);
        b.extend_from_slice(&self.stokes_total.to_le_bytes());
        for c in &self.deck {
            b.extend_from_slice(&c.id.to_le_bytes());
            b.extend_from_slice(&[c.suit, c.rank, c.seal]);
        }
        b.push(0xff);
        for id in self.hand.iter().chain(self.draw.iter()) {
            b.extend_from_slice(&id.to_le_bytes());
        }
        b.push(0xff);
        b.extend_from_slice(&self.pages);
        b.push(0xff);
        b.extend_from_slice(&self.arcana);
        if self.rules.version >= 4 {
            b.push(0xff);
            b.extend_from_slice(&[self.rules.version, self.rate]);
            b.extend_from_slice(&self.banked_mult.to_le_bytes());
            b.extend_from_slice(&self.overkill_embers.to_le_bytes());
            // Expansion.
            b.extend_from_slice(&[self.deck_kind, self.hands_played, self.stood as u8]);
            b.extend_from_slice(&self.locked.to_le_bytes());
            for s in 0..self.pages.len() {
                let st = self.slot_state(s);
                b.extend_from_slice(&st.counter.to_le_bytes());
                b.push(st.edition);
                b.extend_from_slice(&st.sell_bonus.to_le_bytes());
            }
            b.push(0xff);
            match self.pending {
                None => b.push(0),
                Some(Pending::Choice { items, picks }) => {
                    b.extend_from_slice(&[1, picks]);
                    for it in items {
                        match it {
                            None => b.push(0),
                            Some(Item::Page(p, e)) => b.extend_from_slice(&[1, p, e]),
                            Some(Item::Arcana(a)) => b.extend_from_slice(&[2, a]),
                            Some(Item::Card(su, r, se)) => b.extend_from_slice(&[3, su, r, se]),
                        }
                    }
                }
                Some(Pending::LastStand) => b.push(2),
                Some(Pending::Endless) => b.push(3),
            }
            b.extend_from_slice(&self.offer_editions);
            b.push(self.pack.map(|p| p + 1).unwrap_or(0));
            b.extend_from_slice(&self.packs_opened.to_le_bytes());
            b.extend_from_slice(&self.rival);
            b.push(0xff);
            b.extend_from_slice(&self.discarded_run.to_le_bytes());
            b.extend_from_slice(&self.best_play.to_le_bytes());
            b.push(self.best_hand);
            b.extend_from_slice(&self.legendary_seen.to_le_bytes());
        }
        blake2b256(&[&b])
    }

    pub fn result(&self) -> Option<RunResult> {
        self.status.map(|status| RunResult {
            status,
            fights_passed: self.fights_passed,
            embers: self.embers,
            debt: self.debt,
            total_settlement: self.total_settlement,
            state_hash: self.state_hash(),
            best_play: self.best_play,
            best_hand: self.best_hand,
        })
    }
}

/// An edition for a page at the auction (expansion): Blank 0.3%, Illuminated 0.6%, Holographic 2.8%, Gilt 4%.
/// An edition, by the odds per thousand of Gilt, Holographic, Illuminated and Blank (the rarest drawn first).
fn roll_edition(odds: &[u64; 4], rng: &mut Rng) -> u8 {
    let [gilt, holo, illuminated, blank] = *odds;
    let x = rng.below(1000);
    if x < blank {
        EDITION_BLANK
    } else if x < blank + illuminated {
        EDITION_ILLUMINATED
    } else if x < blank + illuminated + holo {
        EDITION_HOLO
    } else if x < blank + illuminated + holo + gilt {
        EDITION_GILT
    } else {
        0
    }
}

impl Default for Card {
    fn default() -> Self {
        Card { id: 0, suit: 0, rank: 2, seal: SEAL_NONE }
    }
}

/// What a page is acting in: its resonance (percent, all its covenant's other pages counted), the number of those
/// pages, the hand being played, and the Embers the play has gained so far.
struct Cx {
    resonance: u64,
    others: u64,
    hand: Option<HandType>,
    embers_gained: u32,
    /// The slot acting (None: a Seal), and its counter as this play has left it so far.
    slot: Option<usize>,
    counter: u64,
}

impl Cx {
    fn scale(&self, v: u64) -> u64 {
        if self.resonance == 0 {
            v
        } else {
            v.saturating_mul(100 + self.resonance) / 100
        }
    }

    /// A ×Mult (hundredths) with resonance: what it adds above ×1 grows.
    fn scale_times(&self, k: u64) -> u64 {
        if self.resonance == 0 || k <= 100 {
            k
        } else {
            100 + (k - 100) * (100 + self.resonance) / 100
        }
    }
}

/// Effects other than Chips and Mult, gathered while scoring.
#[derive(Default)]
struct Effects {
    embers: u32,
    seals: Vec<(u16, u8)>,
    banked: u64,
    discards: u8,
    level_hand: bool,
    /// What each slot's counter changes by.
    grow: [i32; SLOT_CAP],
}
