// Finds a v4 run (Copper-Bound, Rate 0, L4 L5 L6) the builder bot plays to the endless-night choice, and prints the
// client's tape for it (opening + actions), for client/qa/cases.json.
use embers_core::{ruleset::RULES_V4, Action, Pending, Run, RunConfig};
use embers_sim::{bot::{Bot, BotRng}, builder::Builder};
fn main() {
    let (deck, rate, loadout) = (2u8, 0u8, [3u8, 4, 5]);
    for i in 0u32..2000 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&i.to_le_bytes());
        let mut run = Run::start(seed, &loadout, false, &RULES_V4, RunConfig { rate, deck, locked: 0 }).unwrap();
        let mut rng = BotRng::new(i as u64 + 1);
        let mut tape: Vec<u8> = vec![0, rate, deck, 3, 0, 0, 0, 0, 0, 0, 0, 0];
        tape.extend(seed);
        tape.extend(loadout);
        let mut n = 0;
        while run.status.is_none() && n < 5000 {
            if run.pending == Some(Pending::Endless) {
                println!("{}", serde_json::to_string(&tape).unwrap());
                eprintln!("seed {} after {} actions", i, n);
                return;
            }
            let mut a = Builder.decide(&run, &mut rng);
            if run.clone().apply(a).is_err() {
                a = [Action::LeaveAuction, Action::Pass, Action::Settle, Action::GoOn].into_iter().find(|x| run.clone().apply(*x).is_ok()).unwrap_or(Action::Concede);
            }
            run.apply(a).unwrap();
            a.encode(&mut tape);
            n += 1;
        }
    }
    eprintln!("none found");
}
