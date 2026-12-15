//! The combination audit: which sets of Page cards are too strong (they break the game), which cards add nothing
//! (dead weight), and which cards are worth more together than apart (the combinations the design is for).
//!
//! A developer describes the audit in a TOML file (see `embers-audit --help` and audits/*.toml): the card pool, the
//! number of slots, what to leave out, the bots, how many runs, and the thresholds. Every combination is played
//! with each bot; combinations near a threshold (or at either end) are played more, so the numbers that matter are
//! sharp and the rest cost little. The report is JSON (for tools and CI) and Markdown (for people).
//!
//! What a combination means here: its cards sit in the Page slots from the first fight. Ledger cards are brought
//! in as the game allows (at most three), Borrowed pages are placed directly (in the game they are bought at the
//! auction, so this is each set's ceiling, which is what a search for broken sets needs). The slots are arranged
//! with every multiplying page after the adding ones, as a careful player would.

use std::collections::BTreeMap;

use embers_core::content::*;
use embers_core::defs::{Effect, Special};
use embers_core::ruleset::{ruleset, Ruleset, RULES_V3};
use serde::{Deserialize, Serialize};

use crate::bot::{bot_by_name, Bot};
use std::sync::atomic::{AtomicUsize, Ordering};

use rayon::prelude::*;

use crate::sim::{simulate_seq, Arrival, Setup, Stats};

/// An audit, as written in its TOML file.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Card names: L1–L6 (Ledger cards), B1–B8 (Borrowed pages; rules v4: B1–B17).
    pub pool: Vec<String>,
    /// Combination sizes to play, e.g. [5] or [1, 2, 3, 4, 5].
    pub sizes: Vec<usize>,
    /// At most this many Ledger cards in one combination (the game allows 3).
    #[serde(default = "default_max_ledger")]
    pub max_ledger: usize,
    /// Only combinations holding all of these.
    #[serde(default)]
    pub must_include: Vec<String>,
    /// Combinations holding all cards of any one group are left out.
    #[serde(default)]
    pub exclude: Vec<Vec<String>>,
    /// Bots to play with: greedy, greedy+stoke, competent, builder.
    pub bots: Vec<String>,
    /// Runs for each combination that matters (near a threshold, or among the strongest or weakest).
    pub runs: u32,
    /// Runs for every combination in the first pass (0: every combination gets `runs`).
    #[serde(default)]
    pub screen_runs: u32,
    /// Which batch of seeds (changing it replays the audit on other runs).
    #[serde(default)]
    pub seed_batch: u64,
    /// When a set's Borrowed pages reach the slots: "auction" (one per auction, paid for: the set built over the
    /// run, the default) or "start" (all before the first fight: the set's ceiling).
    #[serde(default)]
    pub arrival: Arrival,
    /// Every Due at this percentage (default 100: the rules as they are). A simulation-only knob: audit a harder
    /// game, where cards decide more runs, or ask how hard the game would have to be.
    #[serde(default = "default_due_percent")]
    pub due_percent: u64,
    /// The rules version (3: the deployed v0.3, the default; 4: v4) and its Rate (v4: 0–4).
    #[serde(default = "default_rules")]
    pub rules: u8,
    #[serde(default)]
    pub rate: u8,
    /// Expansion systems to switch off for the audit: "editions", "packs", "soul", "last_stand", "rival",
    /// "endless". A fixed set cannot buy a page to deny the rival collector, so set audits play without it.
    #[serde(default)]
    pub features_off: Vec<String>,
    #[serde(default)]
    pub flags: Flags,
    #[serde(default)]
    pub output: Output,
}

fn default_due_percent() -> u64 {
    100
}

fn default_rules() -> u8 {
    3
}

impl Config {
    /// The systems switched off, as `ruleset::F_*` bits (unknown names are ignored).
    pub fn features_mask(&self) -> u16 {
        use embers_core::ruleset::*;
        self.features_off
            .iter()
            .map(|f| match f.as_str() {
                "editions" => F_EDITIONS,
                "packs" => F_PACKS,
                "soul" => F_SOUL,
                "last_stand" => F_LAST_STAND,
                "rival" => F_RIVAL,
                "endless" => F_ENDLESS,
                _ => 0,
            })
            .fold(0, |a, b| a | b)
    }

    /// The rules the audit plays.
    pub fn ruleset(&self) -> Result<&'static Ruleset, String> {
        let r = ruleset(self.rules).ok_or_else(|| format!("unknown rules version {} (3 or 4)", self.rules))?;
        if r.rate(self.rate).is_none() {
            return Err(format!("rules v{} have no Rate {}", self.rules, self.rate));
        }
        Ok(r)
    }
}

fn default_max_ledger() -> usize {
    MAX_LOADOUT
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, default)]
pub struct Flags {
    /// Broken: the lower end of the clear rate's 95% interval is above this (percent).
    pub broken_clear_pct: f64,
    /// Broken: in Night 3 (fights 7–9), the median run's best single play pays this many percent of its fight's Due
    /// (1000 = ten Dues in one play: the last Night is no longer a contest).
    pub broken_late_play_pct_of_due: u64,
    /// Dead: a card that adds less than this many points of clear rate to the combinations it joins. Measured
    /// against an empty slot when the config plays the smaller sets too (e.g. sizes = [4, 5]), otherwise against
    /// the other cards that could take its slot.
    pub dead_marginal_pct: f64,
    /// How many pairs and triples to list.
    pub top_pairs: usize,
    pub top_triples: usize,
}

impl Default for Flags {
    fn default() -> Self {
        Self { broken_clear_pct: 95.0, broken_late_play_pct_of_due: 1000, dead_marginal_pct: 1.0, top_pairs: 20, top_triples: 15 }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, default)]
pub struct Output {
    pub json: Option<String>,
    pub markdown: Option<String>,
    /// Exit with an error if any of these is found: "broken", "dead".
    pub fail_on: Vec<String>,
}

impl Default for Output {
    fn default() -> Self {
        Self { json: None, markdown: None, fail_on: vec!["broken".into()] }
    }
}

/// "L1"–"L6" → 0–5, "B1"–"B8" → 6–13 (rules v4: up to "B17" → 22).
pub fn card_id(name: &str) -> Result<PageId, String> {
    card_id_in(name, &RULES_V3)
}

/// The same, among the pages of `rules`.
pub fn card_id_in(name: &str, rules: &Ruleset) -> Result<PageId, String> {
    let n = name.trim();
    let borrowed = rules.page_kinds() - LEDGER_CARDS;
    let err = || format!("unknown card {n:?} (use L1–L6 or B1–B{borrowed})");
    if n.len() < 2 || !n.is_char_boundary(1) {
        return Err(err());
    }
    let (kind, num) = n.split_at(1);
    let i: u8 = num.parse().map_err(|_| err())?;
    match kind {
        "L" | "l" if (1..=LEDGER_CARDS).contains(&i) => Ok(i - 1),
        "B" | "b" if (1..=borrowed).contains(&i) => Ok(LEDGER_CARDS - 1 + i),
        _ => Err(err()),
    }
}

pub fn card_name(id: PageId) -> String {
    if is_ledger(id) {
        format!("L{}", id + 1)
    } else {
        format!("B{}", id - 5)
    }
}

/// Pages that multiply the Mult: they go after the ones that add, so that they multiply more.
fn multiplies(rules: &Ruleset, p: PageId) -> bool {
    rules.page(p).clauses.iter().any(|cl| cl.then.iter().chain(cl.otherwise).any(|e| matches!(e, Effect::Times(_))))
}

/// The Setup for a combination under the deployed rules.
pub fn setup_for(cards: &[PageId], arrival: Arrival, due_percent: u64) -> Setup {
    setup_in(cards, arrival, due_percent, &RULES_V3, 0)
}

/// The Setup for a combination: its Ledger cards brought in, its pages placed, all arranged adders first; a page
/// that copies its right neighbour (Echo Glass) goes just before the last page.
pub fn setup_in(cards: &[PageId], arrival: Arrival, due_percent: u64, rules: &'static Ruleset, rate: u8) -> Setup {
    let mut order: Vec<PageId> = cards.to_vec();
    order.sort_by_key(|p| (multiplies(rules, *p), *p));
    let copies = |p: &PageId| rules.page(*p).special == Special::CopyRight;
    let echoes: Vec<PageId> = order.iter().copied().filter(copies).collect();
    if !echoes.is_empty() {
        order.retain(|p| !copies(p));
        let at = order.len().saturating_sub(1);
        for (k, e) in echoes.into_iter().enumerate() {
            order.insert(at + k, e);
        }
    }
    Setup {
        rules: rules.version,
        rate,
        loadout: cards.iter().copied().filter(|p| is_ledger(*p)).collect(),
        borrowed: cards.iter().copied().filter(|p| !is_ledger(*p)).collect(),
        order,
        arrival,
        fixed_pages: true,
        due_percent,
        ..Setup::default()
    }
}

/// Every combination the config asks for, each sorted by card id.
pub fn combinations(c: &Config) -> Result<Vec<Vec<PageId>>, String> {
    let rules = c.ruleset()?;
    let card_id = |n: &str| card_id_in(n, rules);
    let mut pool: Vec<PageId> = c.pool.iter().map(|n| card_id(n)).collect::<Result<_, _>>()?;
    pool.sort_unstable();
    pool.dedup();
    let must: Vec<PageId> = c.must_include.iter().map(|n| card_id(n)).collect::<Result<_, _>>()?;
    let exclude: Vec<Vec<PageId>> = c.exclude.iter().map(|g| g.iter().map(|n| card_id(n)).collect()).collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for &k in &c.sizes {
        if k > MAX_PAGES {
            return Err(format!("size {k}: a combination has 0–{MAX_PAGES} cards (the Page slots; 0: no page)"));
        }
        let mut idx: Vec<usize> = (0..k).collect();
        if k > pool.len() {
            continue;
        }
        loop {
            let combo: Vec<PageId> = idx.iter().map(|&i| pool[i]).collect();
            let ledger = combo.iter().filter(|p| is_ledger(**p)).count();
            let ok = ledger <= c.max_ledger && must.iter().all(|m| combo.contains(m)) && !exclude.iter().any(|g| g.iter().all(|x| combo.contains(x)));
            if ok {
                out.push(combo);
            }
            // Next combination in lexicographic order.
            let mut i = k;
            while i > 0 && idx[i - 1] == pool.len() - k + i - 1 {
                i -= 1;
            }
            if i == 0 {
                break;
            }
            idx[i - 1] += 1;
            for j in i..k {
                idx[j] = idx[j - 1] + 1;
            }
        }
    }
    Ok(out)
}

#[derive(Clone, Debug, Serialize)]
pub struct ComboResult {
    pub cards: Vec<String>,
    pub runs: u32,
    pub clear_pct: f64,
    pub clear_ci: (f64, f64),
    pub avg_fights: f64,
    /// Best single play in Night 3 as a percentage of its fight's Due: median and 95th percentile of the runs that
    /// got there, and how many did.
    pub late_play_pct_p50: u64,
    pub late_play_pct_p95: u64,
    pub reached_night3: usize,
    /// The same over the whole run (the first fights' small Dues make it large; for reference).
    pub play_pct_of_due_max: u64,
    pub broken: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CardResult {
    pub card: String,
    /// Clear rate the card adds to a set, against an empty slot (if the config played the smaller sets), in points.
    pub vs_empty_slot: Option<f64>,
    /// Clear rate of sets with the card minus sets of the same size without it: against the other cards that could
    /// take its slot.
    pub vs_other_cards: f64,
    pub dead: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Interaction {
    pub cards: Vec<String>,
    /// Pairs: mean(both) − mean(first only) − mean(second only) + mean(neither), in points. Triples: how far the
    /// mean of combinations holding all three is above what the cards and their pairs predict.
    pub interaction: f64,
    pub mean_clear: f64,
    pub combos: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct BotReport {
    pub bot: String,
    pub combos_played: usize,
    pub runs_played: u64,
    pub broken: Vec<ComboResult>,
    pub strongest: Vec<ComboResult>,
    pub weakest: Vec<ComboResult>,
    pub cards: Vec<CardResult>,
    pub dead: Vec<String>,
    pub best_pairs: Vec<Interaction>,
    pub worst_pairs: Vec<Interaction>,
    pub best_triples: Vec<Interaction>,
    pub all: Vec<ComboResult>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub config: Config,
    pub combinations: usize,
    pub bots: Vec<BotReport>,
    pub seconds: f64,
}

fn result_of(cards: &[PageId], s: &Stats, flags: &Flags) -> ComboResult {
    let ci = s.clear_ci();
    let late = s.late_pct_percentile(50.0);
    ComboResult {
        cards: cards.iter().map(|p| card_name(*p)).collect(),
        runs: s.runs,
        clear_pct: s.clear_pct(),
        clear_ci: ci,
        avg_fights: if s.runs == 0 { 0.0 } else { s.fights as f64 / s.runs as f64 },
        late_play_pct_p50: late,
        late_play_pct_p95: s.late_pct_percentile(95.0),
        reached_night3: s.late_pcts.len(),
        play_pct_of_due_max: s.best_play_pct_of_due,
        broken: ci.0 > flags.broken_clear_pct || (s.late_pcts.len() >= 10 && late > flags.broken_late_play_pct_of_due),
    }
}

fn mean(v: &[f64]) -> Option<f64> {
    if v.is_empty() {
        None
    } else {
        Some(v.iter().sum::<f64>() / v.len() as f64)
    }
}

/// Runs the audit for one bot. `progress` is told how far it is.
pub fn audit_bot(c: &Config, combos: &[Vec<PageId>], bot: &dyn Bot, progress: &(dyn Fn(&str) + Sync)) -> BotReport {
    let screen = if c.screen_runs == 0 || c.screen_runs >= c.runs { c.runs } else { c.screen_runs };
    // First pass: every combination, the combinations spread over the cores.
    let done = AtomicUsize::new(0);
    let report_every = (combos.len() / 10).max(1);
    let mut stats: Vec<Stats> = combos
        .par_iter()
        .map(|combo| {
            let s = simulate_seq(0, screen, c.seed_batch, &Setup { features_off: c.features_mask(), ..setup_in(combo, c.arrival, c.due_percent, c.ruleset().expect("checked"), c.rate) }, bot);
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            if n % report_every == 0 {
                progress(&format!("{}: {}/{} combinations", bot.name(), n, combos.len()));
            }
            s
        })
        .collect();
    // Second pass: those that matter get the full number of runs (the same seeds continued).
    if screen < c.runs {
        let mut order: Vec<usize> = (0..combos.len()).collect();
        order.sort_by(|a, b| stats[*a].clear_pct().partial_cmp(&stats[*b].clear_pct()).unwrap());
        let ends = (combos.len() / 20).max(5);
        let mut more = vec![false; combos.len()];
        for &i in order.iter().take(ends).chain(order.iter().rev().take(ends)) {
            more[i] = true;
        }
        for (i, s) in stats.iter().enumerate() {
            let (lo, hi) = s.clear_ci();
            let near_clear = hi >= c.flags.broken_clear_pct && lo <= c.flags.broken_clear_pct + 2.0;
            let near_play = s.late_pct_percentile(50.0) * 10 >= c.flags.broken_late_play_pct_of_due * 7;
            if near_clear || near_play {
                more[i] = true;
            }
        }
        let n = more.iter().filter(|m| **m).count();
        progress(&format!("{}: {} combinations get {} runs", bot.name(), n, c.runs));
        let extra: Vec<(usize, Stats)> = more
            .par_iter()
            .enumerate()
            .filter(|(_, m)| **m)
            .map(|(i, _)| (i, simulate_seq(screen, c.runs, c.seed_batch, &Setup { features_off: c.features_mask(), ..setup_in(&combos[i], c.arrival, c.due_percent, c.ruleset().expect("checked"), c.rate) }, bot)))
            .collect();
        for (i, e) in extra {
            stats[i] = std::mem::take(&mut stats[i]).merge(e);
        }
    }
    let results: Vec<ComboResult> = combos.iter().zip(&stats).map(|(k, s)| result_of(k, s, &c.flags)).collect();
    let clear: Vec<f64> = stats.iter().map(|s| s.clear_pct()).collect();

    // Cards: mean of the combinations with the card minus those without it, size by size, weighted by count.
    let mut pool: Vec<PageId> = combos.iter().flatten().copied().collect();
    pool.sort_unstable();
    pool.dedup();
    let sizes: Vec<usize> = {
        let mut s: Vec<usize> = combos.iter().map(|k| k.len()).collect();
        s.sort_unstable();
        s.dedup();
        s
    };
    let effect = |has: &dyn Fn(&Vec<PageId>) -> bool| -> Option<f64> {
        let (mut num, mut den) = (0.0, 0.0);
        for &k in &sizes {
            let with: Vec<f64> = combos.iter().zip(&clear).filter(|(c, _)| c.len() == k && has(c)).map(|(_, v)| *v).collect();
            let without: Vec<f64> = combos.iter().zip(&clear).filter(|(c, _)| c.len() == k && !has(c)).map(|(_, v)| *v).collect();
            if let (Some(a), Some(b)) = (mean(&with), mean(&without)) {
                let w = with.len().min(without.len()) as f64;
                num += (a - b) * w;
                den += w;
            }
        }
        if den > 0.0 {
            Some(num / den)
        } else {
            None
        }
    };
    // Against an empty slot: each set with the card beside the same set without it, where both were played.
    let index: BTreeMap<&Vec<PageId>, f64> = combos.iter().zip(&clear).map(|(k, v)| (k, *v)).collect();
    let vs_empty = |p: PageId| -> Option<f64> {
        let d: Vec<f64> = combos
            .iter()
            .zip(&clear)
            .filter(|(k, _)| k.contains(&p))
            .filter_map(|(k, v)| {
                let smaller: Vec<PageId> = k.iter().copied().filter(|x| *x != p).collect();
                index.get(&smaller).map(|w| v - w)
            })
            .collect();
        mean(&d)
    };
    let mut cards: Vec<CardResult> = pool
        .iter()
        .filter_map(|&p| {
            effect(&|k: &Vec<PageId>| k.contains(&p)).map(|m| {
                let e = vs_empty(p);
                CardResult { card: card_name(p), vs_empty_slot: e, vs_other_cards: m, dead: e.unwrap_or(m) < c.flags.dead_marginal_pct }
            })
        })
        .collect();
    cards.sort_by(|a, b| b.vs_empty_slot.unwrap_or(b.vs_other_cards).partial_cmp(&a.vs_empty_slot.unwrap_or(a.vs_other_cards)).unwrap());
    let main: BTreeMap<PageId, f64> = pool.iter().map(|&p| (p, effect(&|k: &Vec<PageId>| k.contains(&p)).unwrap_or(0.0))).collect();

    // Pairs: the classic interaction, from combinations of the same size.
    let mean_where = |f: &dyn Fn(&Vec<PageId>) -> bool| -> (Option<f64>, usize) {
        let v: Vec<f64> = combos.iter().zip(&clear).filter(|(k, _)| f(k)).map(|(_, x)| *x).collect();
        (mean(&v), v.len())
    };
    let mut pairs = Vec::new();
    let mut pair_effect: BTreeMap<(PageId, PageId), f64> = BTreeMap::new();
    for (i, &a) in pool.iter().enumerate() {
        for &b in &pool[i + 1..] {
            let (both, n) = mean_where(&|k| k.contains(&a) && k.contains(&b));
            let (oa, _) = mean_where(&|k| k.contains(&a) && !k.contains(&b));
            let (ob, _) = mean_where(&|k| !k.contains(&a) && k.contains(&b));
            let (none, _) = mean_where(&|k| !k.contains(&a) && !k.contains(&b));
            if let (Some(both), Some(oa), Some(ob), Some(none)) = (both, oa, ob, none) {
                let x = both - oa - ob + none;
                pair_effect.insert((a, b), x);
                pairs.push(Interaction { cards: vec![card_name(a), card_name(b)], interaction: x, mean_clear: both, combos: n });
            }
        }
    }
    pairs.sort_by(|x, y| y.interaction.partial_cmp(&x.interaction).unwrap());
    let best_pairs: Vec<Interaction> = pairs.iter().take(c.flags.top_pairs).cloned().collect();
    let mut worst_pairs: Vec<Interaction> = pairs.iter().rev().take(c.flags.top_pairs).cloned().collect();
    worst_pairs.sort_by(|x, y| x.interaction.partial_cmp(&y.interaction).unwrap());

    // Triples: how much the combinations holding all three beat the prediction from the cards and their pairs.
    let base = mean(&clear).unwrap_or(0.0);
    let mut triples = Vec::new();
    for (i, &a) in pool.iter().enumerate() {
        for (j, &b) in pool.iter().enumerate().skip(i + 1) {
            for &t in &pool[j + 1..] {
                let (m, n) = mean_where(&|k| k.contains(&a) && k.contains(&b) && k.contains(&t));
                let Some(m) = m else { continue };
                if n < 3 {
                    continue;
                }
                let pe = |x: PageId, y: PageId| pair_effect.get(&(x.min(y), x.max(y))).copied().unwrap_or(0.0);
                let predicted = base + main[&a] + main[&b] + main[&t] + pe(a, b) + pe(a, t) + pe(b, t);
                triples.push(Interaction { cards: vec![card_name(a), card_name(b), card_name(t)], interaction: m - predicted, mean_clear: m, combos: n });
            }
        }
    }
    triples.sort_by(|x, y| y.interaction.partial_cmp(&x.interaction).unwrap());
    triples.truncate(c.flags.top_triples);

    let mut by_clear: Vec<&ComboResult> = results.iter().collect();
    by_clear.sort_by(|a, b| b.clear_pct.partial_cmp(&a.clear_pct).unwrap());
    BotReport {
        bot: bot.name().to_string(),
        combos_played: combos.len(),
        runs_played: stats.iter().map(|s| s.runs as u64).sum(),
        broken: results.iter().filter(|r| r.broken).cloned().collect(),
        strongest: by_clear.iter().take(10).map(|r| (*r).clone()).collect(),
        weakest: by_clear.iter().rev().take(10).map(|r| (*r).clone()).collect(),
        dead: cards.iter().filter(|c| c.dead).map(|c| c.card.clone()).collect(),
        cards,
        best_pairs,
        worst_pairs,
        best_triples: triples,
        all: results,
    }
}

/// Runs the whole audit.
pub fn run(c: &Config, progress: &(dyn Fn(&str) + Sync)) -> Result<Report, String> {
    let combos = combinations(c)?;
    if combos.is_empty() {
        return Err("no combination matches the config".into());
    }
    let start = std::time::Instant::now();
    let mut bots = Vec::new();
    for name in &c.bots {
        let bot = bot_by_name(name).ok_or_else(|| format!("unknown bot {name:?}"))?;
        progress(&format!("{}: {} combinations", name, combos.len()));
        bots.push(audit_bot(c, &combos, bot.as_ref(), progress));
    }
    Ok(Report { config: c.clone(), combinations: combos.len(), bots, seconds: start.elapsed().as_secs_f64() })
}

/// The report for people.
pub fn markdown(r: &Report) -> String {
    use std::fmt::Write;
    let mut s = String::new();
    let _ = writeln!(s, "# Combination audit\n");
    if r.config.rules != 3 || r.config.rate != 0 {
        let _ = writeln!(s, "Rules v{}, Rate {}.\n", r.config.rules, r.config.rate);
    }
    let _ = writeln!(
        s,
        "Dues at {}%. {} combinations of {:?} cards from {}; {} runs each where it matters ({} in the first pass); thresholds: broken if the clear rate is surely above {}% or, in Night 3, the median run's best play pays over {}% of a Due; dead if a card adds under {} points. {:.0} s.\n",
        r.config.due_percent,
        r.combinations,
        r.config.sizes,
        r.config.pool.join(" "),
        r.config.runs,
        if r.config.screen_runs == 0 { r.config.runs } else { r.config.screen_runs },
        r.config.flags.broken_clear_pct,
        r.config.flags.broken_late_play_pct_of_due,
        r.config.flags.dead_marginal_pct,
        r.seconds
    );
    let row = |c: &ComboResult| format!("| {} | {:.1}% ({:.1}–{:.1}) | {:.2} | {}% / {}% ({}) | {} |", c.cards.join(" "), c.clear_pct, c.clear_ci.0, c.clear_ci.1, c.avg_fights, c.late_play_pct_p50, c.late_play_pct_p95, c.reached_night3, c.runs);
    let head = "| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |\n| --- | --- | --- | --- | --- |";
    for b in &r.bots {
        let _ = writeln!(s, "## Bot: {}\n\n{} runs played.\n", b.bot, b.runs_played);
        let _ = writeln!(s, "### Broken ({})\n", b.broken.len());
        if b.broken.is_empty() {
            let _ = writeln!(s, "None.\n");
        } else {
            let _ = writeln!(s, "{head}");
            for c in b.broken.iter().take(30) {
                let _ = writeln!(s, "{}", row(c));
            }
            let _ = writeln!(s);
        }
        let _ = writeln!(s, "### Cards\n\nPoints of clear rate a card adds: against an empty slot (when the smaller sets were played), and against the other cards that could take its slot.\n\n| card | vs an empty slot | vs other cards | dead |\n| --- | --- | --- | --- |");
        for c in &b.cards {
            let e = c.vs_empty_slot.map(|v| format!("{v:+.1}")).unwrap_or_else(|| "—".into());
            let _ = writeln!(s, "| {} | {} | {:+.1} | {} |", c.card, e, c.vs_other_cards, if c.dead { "yes" } else { "" });
        }
        let _ = writeln!(s, "\n### Strongest\n\n{head}");
        for c in &b.strongest {
            let _ = writeln!(s, "{}", row(c));
        }
        let _ = writeln!(s, "\n### Weakest\n\n{head}");
        for c in &b.weakest {
            let _ = writeln!(s, "{}", row(c));
        }
        let pair_table = |s: &mut String, title: &str, v: &[Interaction]| {
            let _ = writeln!(s, "\n### {title}\n\n| cards | interaction | mean clear | combinations |\n| --- | --- | --- | --- |");
            for p in v {
                let _ = writeln!(s, "| {} | {:+.1} | {:.1}% | {} |", p.cards.join(" + "), p.interaction, p.mean_clear, p.combos);
            }
        };
        pair_table(&mut s, "Pairs that work together", &b.best_pairs);
        pair_table(&mut s, "Pairs that get in each other's way", &b.worst_pairs);
        pair_table(&mut s, "Triples beyond their pairs", &b.best_triples);
        let _ = writeln!(s);
    }
    s
}
