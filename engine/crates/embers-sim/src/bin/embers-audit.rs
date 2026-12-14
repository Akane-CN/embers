//! The combination audit (src/audit.rs): which sets of cards break the game, which cards add nothing, which work
//! together.
//!
//!   cargo run --release -p embers-sim --bin embers-audit -- audits/current-pages.toml
//!
//! Exits 1 when the report finds what the config's `output.fail_on` names (by default: broken combinations), so it
//! can gate a change in CI.
use embers_sim::audit;

fn main() {
    let path = match std::env::args().nth(1) {
        Some(p) if p != "--help" && p != "-h" => p,
        _ => {
            eprintln!("usage: embers-audit <config.toml>\n\nSee engine/audits/README.md for the config's fields.");
            std::process::exit(2);
        }
    };
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| fail(&format!("{path}: {e}")));
    let config: audit::Config = toml::from_str(&text).unwrap_or_else(|e| fail(&format!("{path}: {e}")));
    let report = audit::run(&config, &|m| eprintln!("{m}")).unwrap_or_else(|e| fail(&e));
    let md = audit::markdown(&report);
    // Paths in the config are relative to the config file.
    let dir = std::path::Path::new(&path).parent().map(|p| p.to_path_buf()).unwrap_or_default();
    if let Some(j) = &config.output.json {
        std::fs::write(dir.join(j), serde_json::to_string_pretty(&report).unwrap()).unwrap_or_else(|e| fail(&format!("{j}: {e}")));
    }
    match &config.output.markdown {
        Some(m) => std::fs::write(dir.join(m), &md).unwrap_or_else(|e| fail(&format!("{m}: {e}"))),
        None => print!("{md}"),
    }
    let found = |what: &str| report.bots.iter().any(|b| match what {
        "broken" => !b.broken.is_empty(),
        "dead" => !b.dead.is_empty(),
        _ => false,
    });
    let bad: Vec<&String> = config.output.fail_on.iter().filter(|w| found(w)).collect();
    for b in &report.bots {
        eprintln!("{}: {} broken, dead: [{}]", b.bot, b.broken.len(), b.dead.join(" "));
    }
    if !bad.is_empty() {
        eprintln!("found: {bad:?}");
        std::process::exit(1);
    }
}

fn fail(m: &str) -> ! {
    eprintln!("embers-audit: {m}");
    std::process::exit(2);
}
