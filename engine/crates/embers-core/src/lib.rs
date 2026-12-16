//! Embers rules engine.
//!
//! `no_std` + `alloc`, integers only, no clock and no ambient randomness: the
//! same tape gives the same result in the browser (WebAssembly), the simulator
//! (native) and on chain (RISC-V in CKB-VM). See docs/RULES.md.

#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

pub mod blake2b;
pub mod cards;
pub mod cells;
pub mod content;
pub mod defs;
pub mod duel;
pub mod generated;
pub mod rng;
pub mod ruleset;
pub mod run;
pub mod tape;

pub use cards::{evaluate, Card, HandType};
pub use cells::{CellError, ResultCell, RunCell, TokenConfig};
pub use run::{Action, Error, Event, Item, Outcome, Pending, Phase, Run, RunConfig, RunResult, SlotState, Status};
pub use tape::{decode_action, replay, replay_any, ruleset_hash, ruleset_hash_of, Tape, TapeError};

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_v4;
#[cfg(test)]
mod tests_expansion;
