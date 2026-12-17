//! Plays a page opening with the builder bot under many bot random streams and prints the actions of the best run
//! (cleared first, then the most fights passed, then total Settlement) as the page's command bytes.
//!
//! Input: the opening as hex, as the page's ledger has it after its first byte:
//! `rate | rules flag, deck, n, locked (8, LE), seed (32), loadout (n)`. Bit 7 of the rate byte selects the deployed
//! rules (v0.3), as in embers-bridge.
//!
//!   embers-autoplay <opening hex> [tries]
use embers_core::ruleset::{Ruleset, RULES_V3, RULES_V4};
use embers_core::{Action, Run, RunConfig, Status};
use embers_sim::bot::{Bot, BotRng};
use embers_sim::builder::BUILDER;

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex"))
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let o = hex(args[1].trim_start_matches("0x"));
    let tries: u64 = args.get(2).map(|t| t.parse().unwrap()).unwrap_or(400);
    let rules: &'static Ruleset = if o[0] & 0x80 != 0 {
        &RULES_V3
    } else {
        &RULES_V4
    };
    let config = RunConfig {
        rate: o[0] & 0x7f,
        deck: o[1],
        locked: u64::from_le_bytes(o[3..11].try_into().unwrap()),
    };
    let n = o[2] as usize;
    let seed: [u8; 32] = o[11..43].try_into().unwrap();
    let loadout = &o[43..43 + n];
    let mut best: Option<((u8, u8, u64), u64, Vec<u8>)> = None;
    let mut cleared = 0;
    for t in 0..tries {
        let mut run = Run::start(seed, loadout, false, rules, config).expect("opening");
        let mut rng = BotRng::new(0x5eed_0000 ^ t);
        let mut bytes = Vec::new();
        let mut steps = 0;
        while run.status.is_none() && steps < 5000 {
            let a = BUILDER.decide(&run, &mut rng);
            if run.apply(a).is_err() {
                let _ = run.apply(Action::Concede);
                break;
            }
            a.encode(&mut bytes);
            steps += 1;
        }
        let won = matches!(run.status, Some(Status::Cleared)) as u8;
        cleared += won as u32;
        let key = (won, run.fights_passed, run.total_settlement);
        if best.as_ref().map_or(true, |b| key > b.0) {
            best = Some((key, t, bytes));
        }
    }
    let (key, t, bytes) = best.unwrap();
    println!(
        "{{\"cleared\":{},\"fights\":{},\"total\":{},\"stream\":{},\"clearedStreams\":{},\"tries\":{},\"actions\":{:?}}}",
        key.0 == 1,
        key.1,
        key.2,
        t,
        cleared,
        tries,
        bytes
    );
}
