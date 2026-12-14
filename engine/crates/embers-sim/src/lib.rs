//! Headless play of Embers runs: bots (bot.rs, and the build-aware bot in builder.rs), batches and their numbers (sim.rs), and the combination audit
//! (audit.rs, the `embers-audit` tool). Everything here is off chain: it reads the same rules engine the scripts
//! and the page run, and changes nothing in it.

pub mod audit;
pub mod bot;
pub mod builder;
pub mod sim;
