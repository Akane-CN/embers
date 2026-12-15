//! The design gates of rules v4 that need whole runs with shopping (docs/design/v4.md §2, v4-expansion.md §8):
//! G1, G3 (the two pages fixed sets cannot measure), G6, G7, G8, G9, G10, G11, each with its measurement and
//! whether it passes. The gates on fixed sets (G2–G5, G12) come from `embers-audit` and audits/v4-*.toml.
//!
//! Usage: embers-gates [runs per row, default 1000]

use embers_core::content::{A_SOUL, DECK_ASTROLABE, DECK_COPPER, DECK_RED_INK, DECK_STANDARD, DECK_TWO_INK};
use embers_core::defs::{EDITION_BLANK, EDITION_GILT, EDITION_HOLO, EDITION_ILLUMINATED};
use embers_core::ruleset::{F_LAST_STAND, F_RIVAL};
use embers_sim::bot::{bot_by_name, Bot};
use embers_sim::sim::{simulate, Arrival, Setup, Stats};

fn v4(rate: u8, loadout: &[u8]) -> Setup {
    Setup { rules: 4, rate, loadout: loadout.to_vec(), ..Setup::default() }
}

/// Warden fights cleared, as a percentage of those reached.
fn warden_clean(s: &Stats) -> f64 {
    let (mut clean, mut reached) = (0u32, 0u32);
    for f in [2usize, 5, 8] {
        clean += s.clean[f];
        reached += s.reached[f];
    }
    100.0 * clean as f64 / reached.max(1) as f64
}

fn median(v: &[u8]) -> u8 {
    let mut v = v.to_vec();
    v.sort_unstable();
    v.get(v.len() / 2).copied().unwrap_or(0)
}

fn row(gate: &str, what: &str, value: String, target: &str, pass: bool) {
    println!("| {gate} | {what} | {value} | {target} | {} |", if pass { "pass" } else { "**FAIL**" });
}

fn main() {
    let runs: u32 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(1000);
    let competent = bot_by_name("competent").unwrap();
    let builder = bot_by_name("builder").unwrap();
    let sim = |setup: &Setup, bot: &dyn Bot| simulate(runs, setup, bot);
    let _ = A_SOUL;

    println!("{runs} runs per measurement; builder unless said otherwise.\n");
    println!("| gate | measurement | value | target | |");
    println!("| --- | --- | --- | --- | --- |");

    // G1
    let r0c = sim(&v4(0, &[]), competent.as_ref());
    row("G1", "Rate 0, competent, no Ledger card", format!("{:.1}%", r0c.clear_pct()), "40–60%", (40.0..=60.0).contains(&r0c.clear_pct()));
    let base = sim(&v4(3, &[]), builder.as_ref());
    row("G1", "Rate 3, no Ledger card", format!("{:.1}%", base.clear_pct()), "40–55%", (40.0..=55.0).contains(&base.clear_pct()));

    // G6
    for (name, l) in [("L1 L2 L3", [0u8, 1, 2]), ("L4 L5 L6", [3, 4, 5])] {
        let s = sim(&v4(3, &l), builder.as_ref());
        let d = s.clear_pct() - base.clear_pct();
        row("G6", &format!("Rate 3, {name} against none"), format!("{d:+.1} ({:.1}%)", s.clear_pct()), "+20 to +35", (20.0..=35.0).contains(&d));
    }

    // G7: Last Stand. The competent bot stands every time: the mechanic's own odds. The builder stands when it
    // judges it worth it (shown, not gated).
    let r3c = sim(&v4(3, &[]), competent.as_ref());
    let won = 100.0 * r3c.stands_won as f64 / r3c.stands.max(1) as f64;
    row("G7", "Rate 3, competent (always stands): Last Stands won", format!("{won:.1}% ({} of {})", r3c.stands_won, r3c.stands), "25–45%", (25.0..=45.0).contains(&won));
    let bw = 100.0 * base.stands_won as f64 / base.stands.max(1) as f64;
    row("G7", "Rate 3, builder (stands when it judges it worth it): won", format!("{bw:.1}% ({} of {})", base.stands_won, base.stands), "—", true);
    let no_ls = sim(&Setup { features_off: F_LAST_STAND, ..v4(3, &[]) }, builder.as_ref());
    let d = base.clear_pct() - no_ls.clear_pct();
    row("G7", "Rate 3 clears with Last Stand, against without", format!("{d:+.1}"), "at most +5", d <= 5.0);

    // G8: the rival.
    let no_rival = sim(&Setup { features_off: F_RIVAL, ..v4(3, &[]) }, builder.as_ref());
    let d = warden_clean(&no_rival) - warden_clean(&base);
    row("G8", "Warden fights cleared, without the rival minus with", format!("{d:+.1} ({:.1}% → {:.1}%)", warden_clean(&no_rival), warden_clean(&base)), "+5 to +15", (5.0..=15.0).contains(&d));
    let worst = (0..base.warden_seen.len())
        .filter(|p| base.warden_seen[*p] >= 30)
        .map(|p| (p, 100.0 * base.warden_clean[p] as f64 / base.warden_seen[p] as f64))
        .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
    if let Some((p, pct)) = worst {
        row("G8", "Worst single curse: its Warden fights cleared", format!("{pct:.1}% (page {p})"), "at least 30%", pct >= 30.0);
    }

    // G9: legendary pages and editions, each given at the start of a run.
    for x in 36u8..=40 {
        let s = sim(&Setup { borrowed: vec![x], arrival: Arrival::Start, ..v4(3, &[]) }, builder.as_ref());
        let d = s.clear_pct() - base.clear_pct();
        row("G9", &format!("Legendary page {} alone", x - 35), format!("{d:+.1}"), "+10 to +35", (10.0..=35.0).contains(&d));
    }
    // An edition on a page the bot keeps: the mean over four such pages (B4, B6, B8, B12).
    let hosts = [9u8, 11, 13, 17];
    let with = |e: u8| {
        hosts.iter().map(|h| sim(&Setup { borrowed: vec![*h], arrival: Arrival::Start, edition: e, ..v4(3, &[]) }, builder.as_ref()).clear_pct()).sum::<f64>()
            / hosts.len() as f64
    };
    let plain = with(0);
    for (name, e) in [("Gilt", EDITION_GILT), ("Holographic", EDITION_HOLO), ("Illuminated", EDITION_ILLUMINATED), ("Blank", EDITION_BLANK)] {
        let d = with(e) - plain;
        row("G9", &format!("{name} edition on a page (mean of B4 B6 B8 B12)"), format!("{d:+.1}"), "at most +8", d <= 8.0);
    }

    // G3 (the part fixed sets cannot measure): Sacrificial Knife eats pages bought beside it, and Broker grows on
    // rerolls; with the set's pages only, neither has anything to work on. Each is given at the start of a run,
    // with shopping as usual.
    for (name, p) in [("B27 Sacrificial Knife", 32u8), ("B30 Broker", 35)] {
        let s = sim(&Setup { borrowed: vec![p], arrival: Arrival::Start, ..v4(3, &[]) }, builder.as_ref());
        let d = s.clear_pct() - base.clear_pct();
        row("G3", &format!("{name} given at the start, shopping"), format!("{d:+.1}"), "+3 to +25", (3.0..=25.0).contains(&d));
    }

    // G10: endless nights.
    let r0 = sim(&v4(0, &[]), builder.as_ref());
    let med = median(&r0.fights_list);
    let max = r0.fights_list.iter().copied().max().unwrap_or(0);
    row("G10", "Rate 0: fights passed, median", format!("{med}"), "11–13", (11..=13).contains(&med));
    row("G10", "Rate 0: fights passed, most", format!("{max}"), "at most 20", max <= 20);

    // G11: starting ledgers.
    for (name, d) in [("Two-Ink", DECK_TWO_INK), ("Copper-Bound", DECK_COPPER), ("Red Ink", DECK_RED_INK), ("Astrolabe", DECK_ASTROLABE)] {
        let s = sim(&Setup { deck: d, ..v4(3, &[]) }, builder.as_ref());
        let diff = s.clear_pct() - base.clear_pct();
        row("G11", &format!("Rate 3, {name} against Standard"), format!("{diff:+.1} ({:.1}%)", s.clear_pct()), "within ±10", diff.abs() <= 10.0);
    }
    let _ = DECK_STANDARD;
}
