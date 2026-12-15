//! Playing many runs with a bot, and what they show.

use embers_core::content::*;
use embers_core::{Action, Event, Run, Status};
use rayon::prelude::*;

use crate::bot::{Bot, BotRng};

/// What a run starts with: the Ledger cards brought in (at most three, as in the game) and, for audits, Borrowed
/// pages the run is given, as `arrival` says. Slots are filled in this order: the Ledger cards, then the pages.
#[derive(Clone, Debug, Default)]
pub struct Setup {
    pub loadout: Vec<PageId>,
    pub borrowed: Vec<PageId>,
    /// If not empty: the slots in this order (the same cards as `loadout` and `borrowed`), as a player can arrange
    /// them at the auction. Kept as pages arrive (a page not there yet is skipped).
    pub order: Vec<PageId>,
    pub arrival: Arrival,
    /// The Page slots hold exactly this set: the bot buys and sells no pages (Arcana it may).
    pub fixed_pages: bool,
    /// Every Due at this percentage (0 or 100: as the rules say). A simulation-only knob for asking how hard the
    /// game would have to be; the engine and the chain know nothing of it.
    pub due_percent: u64,
    /// The rules version (0: the deployed one) and the Rate (rules v4).
    pub rules: u8,
    pub rate: u8,
}

/// When the audit's Borrowed pages reach the slots.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Arrival {
    /// All of them before the first fight: the set's ceiling.
    Start,
    /// One at each auction, in order, paid for at its price (as if the auction had offered it): the set built
    /// over the run, as a player would.
    #[default]
    Auction,
}

impl Setup {
    pub fn ledger(loadout: &[PageId]) -> Self {
        Self { loadout: loadout.to_vec(), ..Default::default() }
    }
}

/// Puts the pages in `order` (those present), the rest after them as they are.
fn arrange(run: &mut Run, order: &[PageId]) {
    if order.is_empty() {
        return;
    }
    run.arrange_pages(order);
}

/// One run's numbers.
#[derive(Clone, Debug, Default)]
pub struct RunStats {
    pub cleared: bool,
    pub fights: u8,
    pub actions: u64,
    pub embers_end: u32,
    pub in_debt: bool,
    /// Per fight: reached, passed cleanly, scraped through.
    pub reached: [bool; 9],
    pub clean: [bool; 9],
    pub scraped: [bool; 9],
    /// The largest single play, and the largest single play as a percentage of its fight's Due.
    pub best_play: u64,
    pub best_play_pct_of_due: u64,
    /// The same, in Night 3 only (fights 7–9, the largest Dues); None if the run never got there.
    pub late_play_pct_of_due: Option<u64>,
    pub total_settlement: u64,
}

/// Plays run number `i` of a batch (`base` picks the batch: 0 gives the simulator's historical seeds).
pub fn play_one(i: u32, base: u64, setup: &Setup, bot: &dyn Bot) -> RunStats {
    let mut st = RunStats::default();
    let mut seed = [0u8; 32];
    seed[..4].copy_from_slice(&i.to_le_bytes());
    seed[4] = 0xe5;
    seed[5..13].copy_from_slice(&base.to_le_bytes());
    let rules = embers_core::ruleset::ruleset(if setup.rules == 0 { RULES_VERSION } else { setup.rules }).expect("a known rules version");
    let mut run = Run::with_rules(seed, &setup.loadout, true, rules, setup.rate).expect("a valid loadout and Rate");
    assert!(setup.loadout.len() + setup.borrowed.len() <= MAX_PAGES, "more pages than Page slots");
    let mut waiting: Vec<PageId> = setup.borrowed.clone();
    if setup.arrival == Arrival::Start {
        run.pages.append(&mut waiting);
    }
    arrange(&mut run, &setup.order);
    let mut was_auction = false;
    let scale = |run: &mut Run| {
        if setup.due_percent != 0 && setup.due_percent != 100 {
            run.due = run.due * setup.due_percent / 100;
        }
    };
    scale(&mut run);
    let mut rng = BotRng::new(base.wrapping_mul(0x1000_0000_01b3) ^ i as u64);
    let mut n = 0u64;
    st.reached[0] = true;
    while run.status.is_none() && n < 5_000 {
        // An auction just opened: the next waiting page arrives, paid for (borrowing as the game would, up to the
        // debt limit; a page the run cannot pay for waits for the next auction).
        let at_auction = run.phase == embers_core::Phase::Auction;
        if at_auction && !was_auction && !waiting.is_empty() {
            let price = run.rules().price(waiting[0]);
            let short = price.saturating_sub(run.embers);
            if run.debt + short <= run.debt_limit() {
                run.embers = run.embers.saturating_sub(price);
                run.debt += short;
                run.pages.push(waiting.remove(0));
                arrange(&mut run, &setup.order);
            }
        }
        was_auction = at_auction;
        let mut a = bot.decide(&run, &mut rng);
        if setup.fixed_pages {
            let page_offer = |i: u8| matches!(run.offers.get(i as usize), Some(Some(Offer::Page(_))));
            if matches!(a, Action::Buy(i) if page_offer(i)) || matches!(a, Action::Sell(_)) {
                a = Action::LeaveAuction;
            }
            // Nor from a pack or a Soul Fragment.
            if let (Action::Pick(i), Some(embers_core::Pending::Choice { items, .. })) = (a, run.pending) {
                if matches!(items.get(i as usize), Some(Some(embers_core::Item::Page(..)))) {
                    a = Action::Pass;
                }
            }
        }
        let (due, before, fight) = (run.due, run.total_settlement, run.fight);
        if run.apply(a).is_ok() {
            n += 1;
            if let Action::Play(_) = a {
                let s = run.total_settlement - before;
                st.best_play = st.best_play.max(s);
                if due > 0 {
                    let pct = s.saturating_mul(100) / due;
                    st.best_play_pct_of_due = st.best_play_pct_of_due.max(pct);
                    if fight >= 6 {
                        st.late_play_pct_of_due = Some(st.late_play_pct_of_due.unwrap_or(0).max(pct));
                    }
                }
            }
        } else if run.apply(Action::LeaveAuction).is_err()
            && run.apply(Action::Play(1)).is_err()
            && run.apply(Action::Pass).is_err()
            && run.apply(Action::Settle).is_err()
            && run.apply(Action::GoOn).is_err()
        {
            run.apply(Action::Concede).unwrap();
        }
        let events = run.take_events();
        if events.iter().any(|e| matches!(e, Event::FightStarted { .. })) && run.phase == embers_core::Phase::Fight && run.settled == 0 {
            scale(&mut run);
        }
        for e in events {
            if let Event::FightEnded { fight, cleared, .. } = e {
                let f = fight as usize;
                // The endless nights (expansion) are counted in `fights`, not per fight.
                if f >= 9 {
                    continue;
                }
                if cleared {
                    st.clean[f] = true
                } else {
                    st.scraped[f] = true
                }
                if f + 1 < 9 {
                    st.reached[f + 1] = true
                }
            }
        }
    }
    let r = run.result().expect("run ended");
    st.cleared = r.status == Status::Cleared;
    st.in_debt = r.debt > 0;
    st.fights = r.fights_passed;
    st.actions = n;
    st.embers_end = r.embers;
    st.total_settlement = r.total_settlement;
    st
}

/// A batch's totals.
#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub runs: u32,
    pub cleared: u32,
    pub fights: u64,
    pub actions: u64,
    pub embers_end: u64,
    pub debt_runs: u32,
    pub reached: [u32; 9],
    pub clean: [u32; 9],
    pub scraped: [u32; 9],
    pub best_play: u64,
    pub best_play_pct_of_due: u64,
    /// Each run's best play as a percentage of its Due, for percentiles.
    pub play_pcts: Vec<u64>,
    /// The same in Night 3, for the runs that got there.
    pub late_pcts: Vec<u64>,
}

impl Stats {
    pub fn add_run(mut self, r: &RunStats) -> Stats {
        self.runs += 1;
        self.cleared += r.cleared as u32;
        self.fights += r.fights as u64;
        self.actions += r.actions;
        self.embers_end += r.embers_end as u64;
        self.debt_runs += r.in_debt as u32;
        for i in 0..9 {
            self.reached[i] += r.reached[i] as u32;
            self.clean[i] += r.clean[i] as u32;
            self.scraped[i] += r.scraped[i] as u32;
        }
        self.best_play = self.best_play.max(r.best_play);
        self.best_play_pct_of_due = self.best_play_pct_of_due.max(r.best_play_pct_of_due);
        self.play_pcts.push(r.best_play_pct_of_due);
        if let Some(p) = r.late_play_pct_of_due {
            self.late_pcts.push(p);
        }
        self
    }

    pub fn merge(mut self, o: Stats) -> Stats {
        self.runs += o.runs;
        self.cleared += o.cleared;
        self.fights += o.fights;
        self.actions += o.actions;
        self.embers_end += o.embers_end;
        self.debt_runs += o.debt_runs;
        for i in 0..9 {
            self.reached[i] += o.reached[i];
            self.clean[i] += o.clean[i];
            self.scraped[i] += o.scraped[i];
        }
        self.best_play = self.best_play.max(o.best_play);
        self.best_play_pct_of_due = self.best_play_pct_of_due.max(o.best_play_pct_of_due);
        self.play_pcts.extend(o.play_pcts);
        self.late_pcts.extend(o.late_pcts);
        self
    }

    /// Clear rate in percent.
    pub fn clear_pct(&self) -> f64 {
        if self.runs == 0 {
            0.0
        } else {
            100.0 * self.cleared as f64 / self.runs as f64
        }
    }

    /// 95% Wilson interval of the clear rate, in percent.
    pub fn clear_ci(&self) -> (f64, f64) {
        let n = self.runs as f64;
        if n == 0.0 {
            return (0.0, 100.0);
        }
        let p = self.cleared as f64 / n;
        let z = 1.96f64;
        let d = 1.0 + z * z / n;
        let c = (p + z * z / (2.0 * n)) / d;
        let h = z * ((p * (1.0 - p) / n + z * z / (4.0 * n * n)).sqrt()) / d;
        (100.0 * (c - h).max(0.0), 100.0 * (c + h).min(1.0))
    }

    /// A percentile (0–100) of the runs' best play as a percentage of Due.
    pub fn play_pct_percentile(&self, q: f64) -> u64 {
        percentile(&self.play_pcts, q)
    }

    /// A percentile (0–100) of the Night 3 best play as a percentage of Due, over the runs that got there.
    pub fn late_pct_percentile(&self, q: f64) -> u64 {
        percentile(&self.late_pcts, q)
    }
}

fn percentile(v: &[u64], q: f64) -> u64 {
    if v.is_empty() {
        return 0;
    }
    let mut v = v.to_vec();
    v.sort_unstable();
    v[((q / 100.0) * (v.len() - 1) as f64).round() as usize]
}

/// Plays runs `from..to` of batch `base` one after another (for callers that parallelize over something else).
pub fn simulate_seq(from: u32, to: u32, base: u64, setup: &Setup, bot: &dyn Bot) -> Stats {
    (from..to).fold(Stats::default(), |s, i| s.add_run(&play_one(i, base, setup, bot)))
}

/// Plays runs `from..to` of batch `base` in parallel.
pub fn simulate_range(from: u32, to: u32, base: u64, setup: &Setup, bot: &dyn Bot) -> Stats {
    (from..to)
        .into_par_iter()
        .map(|i| Stats::default().add_run(&play_one(i, base, setup, bot)))
        .reduce(Stats::default, Stats::merge)
}

/// Plays `runs` runs of batch 0 (the simulator's historical seeds).
pub fn simulate(runs: u32, setup: &Setup, bot: &dyn Bot) -> Stats {
    simulate_range(0, runs, 0, setup, bot)
}
