//! One run: the state machine of RULES §2, §4, §6, §7, §11.
//!
//! `Run::apply` takes one action. An illegal action returns `Err` and leaves the
//! run unchanged in every way that matters for replay: a tape containing one is
//! invalid as a whole (RULES §13).

use alloc::vec::Vec;

use crate::cards::{evaluate, standard_deck, Card, HandType, SEAL_NONE, STONE};
use crate::content::*;
use crate::defs::{page, seal_def, warden_def, Amount, Cond, Covenant, Effect, PageDef, Special, Timing, Var, WardenDef};
use crate::ruleset::{RateDef, Ruleset, RULES_V3};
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RunResult {
    pub status: Status,
    pub fights_passed: u8,
    pub embers: u32,
    pub debt: u32,
    pub total_settlement: u64,
    pub state_hash: [u8; 32],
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
}

/// A page that does nothing (an Echo Glass with nothing to copy).
static NO_PAGE: PageDef = page(&[]);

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
        if rules.rate(rate).is_none() {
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
        let deck = standard_deck();
        let mut run = Run {
            seed,
            embers: START_EMBERS,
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
        };
        run.start_fight();
        Ok(run)
    }

    /// What the next Stoke would cost.
    pub fn stoke_cost(&self) -> u32 {
        let surcharge = self.warden_rule().map(|w| w.stoke_surcharge).unwrap_or(0) + self.rate_rule().stoke_surcharge;
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.stoke_cost as i32).sum();
        // Never free: at least 1 Ember.
        (2 + d).max(1) as u32 + self.pending_stokes as u32 + surcharge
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

    /// What a Rake costs now, and how many a fight allows.
    pub fn rake_cost(&self) -> u32 {
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.rake_cost as i32).sum();
        (3 + d).max(0) as u32
    }

    pub fn rake_limit(&self) -> u8 {
        let d: i32 = (0..self.pages.len()).map(|s| self.slot_def(s).mods.rake_limit as i32).sum();
        (2 + d).max(0) as u8
    }

    /// The most Debt a payment may leave.
    pub fn debt_limit(&self) -> u32 {
        DEBT_LIMIT + (0..self.pages.len()).map(|s| self.slot_def(s).mods.debt_limit as u32).sum::<u32>()
    }

    /// What the next reroll at the auction would cost.
    pub fn reroll_cost(&self) -> u32 {
        2 + self.rerolls
    }

    pub fn draw_len(&self) -> usize {
        self.draw.len()
    }

    pub fn rakes_used(&self) -> u8 {
        self.rakes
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
        self.warden().map(warden_def)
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
                    Var::PlayedHandLevel => cx.hand.map(|h| self.hand_levels[h as usize] as u64).unwrap_or(0),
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
            }
        }
    }

    /// Whether a clause's condition holds for `card` (None: no card at this timing) in a play of `hand`.
    fn holds(&self, cond: Cond, card: Option<&Card>, hand: Option<HandType>, played: usize) -> bool {
        match cond {
            Cond::Always => true,
            Cond::Suit(s) => card.map(|c| c.suit == s).unwrap_or(false),
            Cond::RankIn(r) => card.map(|c| r & (1 << c.rank) != 0).unwrap_or(false),
            Cond::Unsealed => card.map(|c| c.seal == SEAL_NONE).unwrap_or(false),
            Cond::Sealed => card.map(|c| c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitSealed(s) => card.map(|c| c.suit == s && c.seal != SEAL_NONE).unwrap_or(false),
            Cond::SuitUnsealed(s) => card.map(|c| c.suit == s && c.seal == SEAL_NONE).unwrap_or(false),
            Cond::HandIn(h) => hand.map(|t| h & (1 << t as u16) != 0).unwrap_or(false),
            Cond::CardsPlayed(n) => played == n as usize,
            Cond::InDebt => self.debt > 0,
        }
    }

    /// The context a page acts in: its covenant's other pages (for resonance and OtherCovenantPages).
    fn cx_for(&self, slot: usize, hand: Option<HandType>, embers_gained: u32) -> Cx {
        let d = self.slot_def(slot);
        let others = self.others_of(slot, d.covenant);
        Cx { resonance: d.resonance * others, others, hand, embers_gained }
    }

    fn start_fight(&mut self) {
        if self.debt > 0 {
            self.debt += self.debt.div_ceil(self.rate_rule().interest_div);
        }
        let ledger = self.pages.iter().filter(|p| is_ledger(**p)).count() as u64;
        let mut base = DUES[self.fight as usize] * (100 + self.rules.ledger_due_percent * ledger) / 100;
        let pct = self.rate_rule().due_percent;
        if pct != 100 {
            base = base * pct / 100;
        }
        self.due = match self.debt {
            0..=4 => base,
            5..=9 => base * 110 / 100,
            _ => base * 125 / 100,
        };
        self.settled = 0;
        self.hands_left = BASE_HANDS;
        self.discards_left = (BASE_DISCARDS as i8 + self.rate_rule().discards).max(0) as u8;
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
        if self.debt >= 10 && !self.hand.is_empty() {
            let pos = Rng::stream(&self.seed, b"pollute", self.fight as u32).below(self.hand.len() as u64);
            self.polluted = Some(self.hand[pos as usize]);
        }
        let (fight, due, debt, polluted) = (self.fight, self.due, self.debt, self.polluted);
        self.emit(Event::FightStarted { fight, due, debt, polluted });
        let upkeep: u32 = (0..self.pages.len()).map(|s| self.slot_def(s).upkeep).sum();
        if upkeep > 0 && self.pay(upkeep).is_err() {
            self.end_run(Status::Extinguished);
        }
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
        match action {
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
        if self.pending_stokes >= 3 {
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
        self.pay(5)?;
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
        let discarded: Vec<Card> = cards.iter().filter_map(|id| self.card(*id).copied()).collect();
        self.emit(Event::Discarded { cards });
        // v4: pages that act on each discarded card.
        for card in &discarded {
            for slot in 0..self.pages.len() {
                let mut out = Effects::default();
                let mut cx = self.cx_for(slot, None, 0);
                for cl in self.slot_def(slot).clauses.iter().filter(|c| c.timing == Timing::Discard) {
                    let holds = self.holds(cl.cond, Some(card), None, 0);
                    let (mut c, mut m) = (0, 0);
                    self.apply_effects(if holds { cl.then } else { cl.otherwise }, &mut c, &mut m, &mut cx, Some(card), &mut out);
                }
                self.apply_side_effects(&out);
            }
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
        let Outcome { hand: hand_type, scoring, chips, mult: mlt, settlement, embers, seals, banked, discards } = out;
        let before = self.settled;
        self.settled = self.settled.saturating_add(settlement);
        self.total_settlement = self.total_settlement.saturating_add(settlement);
        self.hands_left -= 1;
        self.pending_stokes = 0;
        let settled = self.settled;
        self.emit(Event::HandScored { hand: hand_type, chips, mult: mlt, settlement, settled });

        // v4: what the play did besides scoring, then what clearing the fight does.
        self.banked_mult = 0;
        let side = Effects { embers, seals, banked, discards, level_hand: false };
        self.apply_side_effects(&side);
        if before < self.due && self.settled >= self.due {
            self.on_cleared(hand_type, self.settled - self.due);
        }

        // Played cards leave the hand; glass may shatter (RULES §10.3).
        self.remove_from_hand(&positions);
        for &i in &scoring {
            let card = played[i];
            let one_in = seal_def(card.seal).shatter_one_in;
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
        let (hand_type, scoring) = evaluate(played);
        let (base_chips, base_mult) = hand_base(hand_type, self.hand_levels[hand_type as usize]);
        let n = self.pages.len();
        let mut fx = Effects::default();
        // What each slot acts as, and its covenant's other pages: once per play.
        let mut defs: [&'static PageDef; MAX_PAGES] = [&NO_PAGE; MAX_PAGES];
        let mut others = [0u64; MAX_PAGES];
        for s in 0..n {
            defs[s] = self.slot_def(s);
        }
        for s in 0..n {
            let cov = defs[s].covenant;
            if cov != Covenant::None {
                others[s] = (0..n).filter(|j| *j != s && defs[*j].covenant == cov).count() as u64;
            }
        }
        let slot_cx = |s: usize, embers_gained: u32| Cx { resonance: defs[s].resonance * others[s], others: others[s], hand: Some(hand_type), embers_gained };
        // Each Stoke: +3 Mult, and what the pages add (v4).
        let mut stoke = 3u64;
        for s in 0..n {
            let d = defs[s];
            if d.stoke_bonus.base != 0 || d.stoke_bonus.per.is_some() {
                stoke += self.amount(d.stoke_bonus, &slot_cx(s, 0));
            }
        }
        let mut chips = base_chips;
        let mut mlt = mult(base_mult) + mult(stoke) * self.pending_stokes as u64;
        if self.banked_mult > 0 {
            mlt = mlt.saturating_add(mult(self.banked_mult));
        }

        // Retriggers: (number of first scoring cards, extra times) for each page that has them.
        let mut retrigger = [(0u64, 0u8); MAX_PAGES];
        for (s, r) in retrigger.iter_mut().enumerate().take(n) {
            let d = defs[s];
            if d.retrigger_times > 0 {
                *r = (self.amount(d.retrigger_cards, &slot_cx(s, 0)), d.retrigger_times);
            }
        }
        // How many times each clause has acted in this play (for `limit`).
        let mut uses = [[0u8; 4]; MAX_PAGES];
        let blank_suit = self.warden_rule().and_then(|w| w.blank_suit);
        for (k, &i) in scoring.iter().enumerate() {
            let card = played[i];
            let extra: u8 = retrigger.iter().take(n).filter(|(cards, _)| (k as u64) < *cards).map(|(_, t)| *t).sum();
            for _ in 0..1 + extra {
                let polluted = self.polluted == Some(card.id);
                let blanked = blank_suit == Some(card.suit);
                if !polluted && !blanked {
                    chips = chips.saturating_add(card.chip_value());
                }
                let mut cx = Cx { resonance: 0, others: 0, hand: Some(hand_type), embers_gained: fx.embers };
                self.apply_effects(seal_def(card.seal).on_score, &mut chips, &mut mlt, &mut cx, Some(&card), &mut fx);
                for slot in 0..n {
                    let def = defs[slot];
                    if def.clauses.is_empty() {
                        continue;
                    }
                    let (c0, m0) = (chips, mlt);
                    let mut cx = slot_cx(slot, fx.embers);
                    for (ci, cl) in def.clauses.iter().enumerate() {
                        if cl.timing != Timing::ScoringCard || (cl.limit > 0 && uses[slot][ci] >= cl.limit) {
                            continue;
                        }
                        let holds = self.holds(cl.cond, Some(&card), Some(hand_type), played.len());
                        let effects = if holds { cl.then } else { cl.otherwise };
                        if !effects.is_empty() {
                            uses[slot][ci] = uses[slot][ci].saturating_add(1);
                        }
                        self.apply_effects(effects, &mut chips, &mut mlt, &mut cx, Some(&card), &mut fx);
                    }
                    if (chips, mlt) != (c0, m0) {
                        emit(Event::PageFired { slot: slot as u8, page: self.pages[slot], chips, mult: mlt });
                    }
                }
                emit(Event::CardScored { card: card.id, chips, mult: mlt });
            }
        }

        for slot in 0..n {
            let def = defs[slot];
            if def.clauses.is_empty() {
                continue;
            }
            let (c0, m0) = (chips, mlt);
            let mut cx = slot_cx(slot, fx.embers);
            for (ci, cl) in def.clauses.iter().enumerate() {
                if cl.timing != Timing::Play || (cl.limit > 0 && uses[slot][ci] >= cl.limit) {
                    continue;
                }
                // A card condition on a play-timed clause has no card to look at: it does not hold.
                let holds = self.holds(cl.cond, None, Some(hand_type), played.len());
                let effects = if holds { cl.then } else { cl.otherwise };
                if !effects.is_empty() {
                    uses[slot][ci] = uses[slot][ci].saturating_add(1);
                }
                self.apply_effects(effects, &mut chips, &mut mlt, &mut cx, None, &mut fx);
            }
            if (chips, mlt) != (c0, m0) {
                emit(Event::PageFired { slot: slot as u8, page: self.pages[slot], chips, mult: mlt });
            }
        }

        let settlement = chips.saturating_mul(mlt) / 100;
        Outcome { hand: hand_type, scoring, chips, mult: mlt, settlement, embers: fx.embers, seals: fx.seals, banked: fx.banked, discards: fx.discards }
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
                let holds = self.holds(cl.cond, None, Some(hand), 0);
                let (mut c, mut m) = (0, 0);
                self.apply_effects(if holds { cl.then } else { cl.otherwise }, &mut c, &mut m, &mut cx, None, &mut fx);
            }
            if fx.level_hand {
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
        if self.phase != Phase::Fight {
            return;
        }
        if self.settled >= self.due {
            self.end_fight(true);
        } else if self.hands_left == 0 || (self.hand.is_empty() && self.draw.is_empty()) {
            let short = self.due - self.settled;
            let cost = (short * SHORTFALL_STEPS).div_ceil(self.due) as u32;
            if self.pay(cost).is_err() {
                self.end_run(Status::Extinguished);
            } else {
                self.end_fight(false);
            }
        }
    }

    fn end_fight(&mut self, cleared: bool) {
        let wax: u32 = self.hand.iter().filter_map(|id| self.card(*id)).map(|c| seal_def(c.seal).held_at_fight_end).sum();
        self.gain(wax);
        let mut reward = wax;
        if cleared {
            let base = clear_reward(self.fight) + self.hands_left as u32;
            self.gain(base);
            let interest = core::cmp::min(3, self.embers / 10);
            self.gain(interest);
            reward += base + interest;
        }
        self.fights_passed += 1;
        let fight = self.fight;
        self.emit(Event::FightEnded { fight, cleared, reward });
        if self.fight + 1 >= FIGHTS {
            self.end_run(Status::Cleared);
        } else {
            self.phase = Phase::Auction;
            self.rerolls = 0;
            self.stock_auction();
        }
    }

    // ----------------------------------------------------------- arcana

    fn use_arcana(&mut self, slot: u8, mask: u8, param: u8) -> Result<(), Error> {
        let slot = slot as usize;
        let a = *self.arcana.get(slot).ok_or(Error::BadSlot)?;
        match a {
            A_STAR_MAP => {
                let t = HandType::from_u8(param).ok_or(Error::BadParam)?;
                self.hand_levels[t as usize] = self.hand_levels[t as usize].saturating_add(1);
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
            let pool = if rng.below(100) < 70 { self.rules.common } else { self.rules.rare };
            *offer = Some(Offer::Page(pool[rng.below(pool.len() as u64) as usize]));
        }
        for offer in offers.iter_mut().skip(2) {
            *offer = Some(Offer::Arcana(rng.below(ARCANA_KINDS as u64) as u8));
        }
        self.offers = offers;
        self.emit(Event::AuctionOpened { offers });
    }

    fn buy(&mut self, i: u8) -> Result<(), Error> {
        self.in_auction()?;
        let offer = self.offers.get(i as usize).copied().flatten().ok_or(Error::BadSlot)?;
        match offer {
            Offer::Page(_) if self.pages.len() >= MAX_PAGES => return Err(Error::LimitReached),
            Offer::Arcana(_) if self.arcana.len() >= MAX_ARCANA => return Err(Error::LimitReached),
            _ => {}
        }
        self.pay(self.rules.offer_price(offer))?;
        match offer {
            Offer::Page(p) => self.pages.push(p),
            Offer::Arcana(a) => self.arcana.push(a),
        }
        self.offers[i as usize] = None;
        Ok(())
    }

    fn sell(&mut self, slot: u8) -> Result<(), Error> {
        self.in_auction()?;
        let page = *self.pages.get(slot as usize).ok_or(Error::BadSlot)?;
        if is_ledger(page) {
            return Err(Error::BadSlot);
        }
        self.pages.remove(slot as usize);
        self.gain(self.rules.price(page) / 2);
        Ok(())
    }

    fn reroll(&mut self) -> Result<(), Error> {
        self.in_auction()?;
        self.pay(2 + self.rerolls)?;
        self.rerolls += 1;
        self.stock_auction();
        Ok(())
    }

    fn reorder(&mut self, from: u8, to: u8) -> Result<(), Error> {
        self.in_auction()?;
        let (from, to) = (from as usize, to as usize);
        if from >= self.pages.len() || to >= self.pages.len() {
            return Err(Error::BadSlot);
        }
        let page = self.pages.remove(from);
        self.pages.insert(to, page);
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
        self.offers = [None; 4];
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
        })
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
}
