//! A fingerprint of the rules: plays seeded runs under every ruleset, Rate and starting ledger, with three
//! loadouts and two bots, and prints one hash per setup and one for all of them. A change that should not change
//! any rule (a refactor, a move of numbers into data) must leave every hash as it was; a change of a number changes
//! the hashes of the setups it reaches.
//!
//! Usage: embers-fingerprint [runs per setup, default 24]

use embers_core::content::*;
use embers_core::rng::blake2b256;
use embers_sim::bot::bot_by_name;
use embers_sim::sim::{play_one, Setup};

fn hex(h: &[u8]) -> String {
    h.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn main() {
    let runs: u32 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(24);
    let loadouts: [&[u8]; 3] = [&[], &[L_STAR_CHART, L_BRASS_COG, L_VIGIL_CANDLE], &[L_BOOK_OF_DEAD, L_MIRROR_WRIT, L_NAMELESS]];
    let bots = ["competent", "builder"];
    let mut setups: Vec<(String, Setup)> = Vec::new();
    for (li, l) in loadouts.iter().enumerate() {
        setups.push((format!("v0.3 loadout {li}"), Setup::ledger(l)));
        for rate in 0..5u8 {
            for deck in 0..5u8 {
                setups.push((format!("v4 rate {rate} deck {deck} loadout {li}"), Setup { rules: 4, rate, deck, ..Setup::ledger(l) }));
            }
        }
    }
    let mut all = Vec::new();
    for (name, setup) in &setups {
        let mut text = String::new();
        for b in bots {
            let bot = bot_by_name(b).expect("a known bot");
            for i in 0..runs {
                text.push_str(&format!("{:?}\n", play_one(i, 0, setup, bot.as_ref())));
            }
        }
        let h = blake2b256(&[text.as_bytes()]);
        println!("{} {name}", hex(&h));
        all.extend_from_slice(&h);
    }
    println!("{} all {} setups × {} runs × {} bots", hex(&blake2b256(&[&all])), setups.len(), runs, bots.len());
}
