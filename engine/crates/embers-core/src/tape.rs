//! Tapes (RULES §13): header + actions, binary, and replay.

use alloc::vec::Vec;

use crate::content::RULES_VERSION;
use crate::rng::{blake2b256, run_seed};
use crate::ruleset::{ruleset, Ruleset, RULES_V3 as DEPLOYED};
use crate::run::{Action, Error, Run, RunConfig, RunResult};

/// Identifies the rule set a tape was played under (the deployed one); the verifier refuses others.
/// For now the hash of the rules version tag; later the hash of the content tables.
pub fn ruleset_hash() -> [u8; 32] {
    ruleset_hash_of(RULES_VERSION)
}

/// The same for any rules version (v4 runs in the simulator and practice until it is deployed).
pub fn ruleset_hash_of(version: u8) -> [u8; 32] {
    blake2b256(&[b"embers-rules", &[version]])
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tape {
    pub version: u8,
    pub ruleset: [u8; 32],
    pub block_hash: [u8; 32],
    pub out_point: [u8; 36],
    pub loadout: Vec<u8>,
    /// The Rate (v4); written to the tape only from version 4, so v0.3 tapes are unchanged.
    pub rate: u8,
    /// The starting ledger and the locked pages (expansion; from version 4).
    pub deck: u8,
    pub locked: u64,
    pub actions: Vec<Action>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TapeError {
    Truncated,
    UnknownAction(u8),
    WrongVersion,
    WrongRuleset,
    /// The action at this index was illegal.
    Illegal(usize, Error),
    BadLoadout(Error),
    /// The tape ended while the run was still going.
    Unfinished,
    /// Actions remain after the run ended.
    TrailingActions,
}

impl Action {
    pub fn encode(&self, out: &mut Vec<u8>) {
        match *self {
            Action::Play(m) => out.extend_from_slice(&[0x01, m]),
            Action::Discard(m) => out.extend_from_slice(&[0x02, m]),
            Action::Stoke => out.push(0x03),
            Action::Rake => out.push(0x04),
            Action::ExtraHand => out.push(0x05),
            Action::UseArcana { slot, mask, param } => out.extend_from_slice(&[0x06, slot, mask, param]),
            Action::Buy(i) => out.extend_from_slice(&[0x10, i]),
            Action::Sell(i) => out.extend_from_slice(&[0x11, i]),
            Action::Reroll => out.push(0x12),
            Action::Reorder { from, to } => out.extend_from_slice(&[0x13, from, to]),
            Action::Repay(n) => out.extend_from_slice(&[0x14, n]),
            Action::LeaveAuction => out.push(0x15),
            Action::Concede => out.push(0x30),
            Action::Pick(i) => out.extend_from_slice(&[0x16, i]),
            Action::Pass => out.push(0x17),
            Action::GoOn => out.push(0x18),
            Action::CashOut => out.push(0x19),
            Action::Stand => out.push(0x07),
            Action::Settle => out.push(0x08),
        }
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], TapeError> {
        let end = self.pos.checked_add(n).ok_or(TapeError::Truncated)?;
        let s = self.bytes.get(self.pos..end).ok_or(TapeError::Truncated)?;
        self.pos = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8, TapeError> {
        Ok(self.take(1)?[0])
    }
}

/// Decodes one action from the start of `bytes`; returns it and the bytes used.
pub fn decode_action(bytes: &[u8]) -> Result<(Action, usize), TapeError> {
    let mut r = Reader { bytes, pos: 0 };
    let op = r.u8()?;
    let a = match op {
        0x01 => Action::Play(r.u8()?),
        0x02 => Action::Discard(r.u8()?),
        0x03 => Action::Stoke,
        0x04 => Action::Rake,
        0x05 => Action::ExtraHand,
        0x06 => Action::UseArcana { slot: r.u8()?, mask: r.u8()?, param: r.u8()? },
        0x10 => Action::Buy(r.u8()?),
        0x11 => Action::Sell(r.u8()?),
        0x12 => Action::Reroll,
        0x13 => Action::Reorder { from: r.u8()?, to: r.u8()? },
        0x14 => Action::Repay(r.u8()?),
        0x15 => Action::LeaveAuction,
        0x30 => Action::Concede,
        0x16 => Action::Pick(r.u8()?),
        0x17 => Action::Pass,
        0x18 => Action::GoOn,
        0x19 => Action::CashOut,
        0x07 => Action::Stand,
        0x08 => Action::Settle,
        other => return Err(TapeError::UnknownAction(other)),
    };
    Ok((a, r.pos))
}

impl Tape {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(110 + self.actions.len() * 2);
        out.push(self.version);
        out.extend_from_slice(&self.ruleset);
        out.extend_from_slice(&self.block_hash);
        out.extend_from_slice(&self.out_point);
        out.push(self.loadout.len() as u8);
        out.extend_from_slice(&self.loadout);
        if self.version >= 4 {
            out.push(self.rate);
            out.push(self.deck);
            out.extend_from_slice(&self.locked.to_le_bytes());
        }
        for a in &self.actions {
            a.encode(&mut out);
        }
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<Tape, TapeError> {
        let mut r = Reader { bytes, pos: 0 };
        let version = r.u8()?;
        let mut ruleset = [0u8; 32];
        ruleset.copy_from_slice(r.take(32)?);
        let mut block_hash = [0u8; 32];
        block_hash.copy_from_slice(r.take(32)?);
        let mut out_point = [0u8; 36];
        out_point.copy_from_slice(r.take(36)?);
        let n = r.u8()? as usize;
        let loadout = r.take(n)?.to_vec();
        let (rate, deck, locked) = if version >= 4 {
            let rate = r.u8()?;
            let deck = r.u8()?;
            let mut l = [0u8; 8];
            l.copy_from_slice(r.take(8)?);
            (rate, deck, u64::from_le_bytes(l))
        } else {
            (0, 0, 0)
        };
        let mut actions = Vec::new();
        while r.pos < bytes.len() {
            let (a, used) = decode_action(&bytes[r.pos..])?;
            r.pos += used;
            actions.push(a);
        }
        Ok(Tape { version, ruleset, block_hash, out_point, loadout, rate, deck, locked, actions })
    }

    pub fn seed(&self) -> [u8; 32] {
        run_seed(&self.block_hash, &self.out_point)
    }
}

/// Replays a whole tape. Every action must be legal and the run must end
/// exactly at the last action.
pub fn replay(tape: &Tape) -> Result<RunResult, TapeError> {
    if tape.version != RULES_VERSION {
        return Err(TapeError::WrongVersion);
    }
    // The deployed rules by name, so that a script links only their tables.
    replay_under(tape, &DEPLOYED)
}

/// Replays a tape of any rules version this engine knows (the deployed one, or v4 in the simulator and practice).
/// What is on chain uses `replay`, which accepts the deployed version only.
pub fn replay_any(tape: &Tape) -> Result<RunResult, TapeError> {
    replay_under(tape, ruleset(tape.version).ok_or(TapeError::WrongVersion)?)
}

fn replay_under(tape: &Tape, rules: &'static Ruleset) -> Result<RunResult, TapeError> {
    if tape.ruleset != ruleset_hash_of(tape.version) {
        return Err(TapeError::WrongRuleset);
    }
    let config = RunConfig { rate: tape.rate, deck: tape.deck, locked: tape.locked };
    let mut run = Run::start(tape.seed(), &tape.loadout, false, rules, config).map_err(TapeError::BadLoadout)?;
    for (i, a) in tape.actions.iter().enumerate() {
        if run.status.is_some() {
            return Err(TapeError::TrailingActions);
        }
        run.apply(*a).map_err(|e| TapeError::Illegal(i, e))?;
    }
    run.result().ok_or(TapeError::Unfinished)
}
