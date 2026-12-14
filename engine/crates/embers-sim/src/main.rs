//! Batch simulation: plays many runs with simple bots and prints balance numbers.
//!
//! Usage: embers-sim [runs per row, default 2000]
//! (RULES=4 RATE=0..4: rules v4 at a Rate. BOTS=competent,builder: the bots to play, by name, default greedy, greedy+stoke, competent; SINGLE and PAIRS use
//! the last one. SINGLE=1: each Ledger card alone; PAIRS=1: every pair and its interaction. For combinations of any cards,
//! with thresholds and a report, use `embers-audit`.)

use embers_core::content::*;
use embers_sim::bot::{bot_by_name, Bot};
use embers_sim::sim::{simulate as sim_batch, Setup, Stats};

fn env_num<T: std::str::FromStr>(name: &str, default: T) -> T {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

/// DUE_PERCENT=150: every Due at 150% (a simulation-only knob: how hard would the game have to be?).
/// RULES=4 RATE=3: rules v4 at Rate 3 (default: the deployed rules).
fn simulate(runs: u32, loadout: &[u8], p: &dyn Bot) -> Stats {
    let due_percent = env_num("DUE_PERCENT", 100);
    let rules = env_num("RULES", 0u8);
    let rate = env_num("RATE", 0u8);
    sim_batch(runs, &Setup { due_percent, rules, rate, ..Setup::ledger(loadout) }, p)
}

fn main() {
    let runs: u32 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(2000);
    let names = std::env::var("BOTS").unwrap_or_else(|_| "greedy,greedy+stoke,competent".into());
    let policies: Vec<Box<dyn Bot>> =
        names.split(',').map(|n| bot_by_name(n.trim()).unwrap_or_else(|| panic!("unknown bot {n:?}"))).collect();
    let loadouts: [(&str, &[u8]); 3] = [
        ("no ledger cards", &[]),
        ("L1 L2 L3 (commons)", &[L_STAR_CHART, L_BRASS_COG, L_VIGIL_CANDLE]),
        ("L4 L5 L6 (rare+legendary)", &[L_BOOK_OF_DEAD, L_MIRROR_WRIT, L_NAMELESS]),
    ];
    // PAIRS=1: every pair of Ledger cards, and its interaction: clear(a+b) − clear(a) − clear(b) + clear(none).
    // Positive means the two cards are worth more together than apart (a combination), negative that they compete.
    if std::env::var("PAIRS").is_ok() {
        let p = policies.last().unwrap().as_ref();
        let pct = |l: &[u8]| 100.0 * simulate(runs, l, p).cleared as f64 / runs as f64;
        let base = pct(&[]);
        let single: Vec<f64> = (0..6u8).map(|l| pct(&[l])).collect();
        println!("{runs} runs per row, policy {}; none {base:.1}%", p.name());
        println!("| pair | clear | a alone | b alone | interaction |");
        println!("| --- | --- | --- | --- | --- |");
        for a in 0..6u8 {
            for b in a + 1..6u8 {
                let c = pct(&[a, b]);
                let i = c - single[a as usize] - single[b as usize] + base;
                println!("| L{} + L{} | {c:.1}% | {:.1}% | {:.1}% | {i:+.1} |", a + 1, b + 1, single[a as usize], single[b as usize]);
            }
        }
        return;
    }
    if std::env::var("SINGLE").is_ok() {
        let p = policies.last().unwrap().as_ref();
        let base = simulate(runs, &[], p);
        println!("{runs} runs per row, policy {}", p.name());
        println!("| ledger card | clear | vs none |");
        println!("| --- | --- | --- |");
        let b = 100.0 * base.cleared as f64 / runs as f64;
        println!("| none | {b:.1}% | |");
        for (l, name) in ["L1 Star Chart Fragment", "L2 Brass Gear", "L3 Vigil Candle", "L4 Ledger of the Dead", "L5 Mirrored Contract", "L6 The Nameless Leaf"].iter().enumerate() {
            let s = simulate(runs, &[l as u8], p);
            let c = 100.0 * s.cleared as f64 / runs as f64;
            println!("| {name} | {c:.1}% | {:+.1} |", c - b);
        }
        return;
    }
    println!("{runs} runs per row");
    println!("| policy | loadout | clear | avg fights | avg actions | embers at end | in debt | died at fight 1..9 (% of runs) | scraped at fight 1..9 (% of those reaching) |");
    println!("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for p in &policies {
        let p = p.as_ref();
        for (name, l) in loadouts {
            let t = std::time::Instant::now();
            let s = simulate(runs, l, p);
            eprintln!("{} / {name}: {:.1} s", p.name(), t.elapsed().as_secs_f64());
            let f = runs as f64;
            let died: Vec<String> = (0..9)
                .map(|i| format!("{:.0}", 100.0 * (s.reached[i] - s.clean[i] - s.scraped[i]) as f64 / f))
                .collect();
            let scraped: Vec<String> = (0..9)
                .map(|i| if s.reached[i] == 0 { "-".into() } else { format!("{:.0}", 100.0 * s.scraped[i] as f64 / s.reached[i] as f64) })
                .collect();
            println!(
                "| {} | {} | {:.1}% | {:.2} | {:.0} | {:.1} | {:.0}% | {} | {} |",
                p.name(),
                name,
                100.0 * s.cleared as f64 / f,
                s.fights as f64 / f,
                s.actions as f64 / f,
                s.embers_end as f64 / f,
                100.0 * s.debt_runs as f64 / f,
                died.join(" "),
                scraped.join(" ")
            );
        }
    }
}
