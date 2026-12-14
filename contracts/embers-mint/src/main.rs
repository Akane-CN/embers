//! Embers mint lock.
//!
//! Token `t` (Ledger card 0–5, Ash shards 6) is an xUDT whose owner is this lock
//! with args `run code hash ‖ xUDT code hash ‖ xUDT hash type ‖ t`
//! (`embers_core::cells::mint_lock_args`). Spending a cell with this lock puts
//! xUDT in owner mode for that token, so this lock is what limits minting.
//!
//! Anyone may spend a mint cell, with no signature, if the transaction:
//!
//! 1. gives every mint cell back: as many outputs with this lock as inputs,
//!    no less capacity, no type script and no data (nobody can take the
//!    capacity or brick the mint);
//! 2. spends no existing token `t` cell (only fresh mints are counted);
//! 3. mints, for each player, exactly what the result cells burned in the same
//!    transaction pay that player in token `t` (`embers_core::cells::payout`),
//!    to outputs locked by that player's lock;
//! 4. burns at least one result that pays token `t`: a mint cell moves only to
//!    pay what is owed. Otherwise anyone could spend every mint cell back to
//!    itself, for the price of fees, and make every pending claim built on the
//!    old out points fail.
//!
//! Result cells only exist through the `embers-run` type script, which accepts
//! one only after replaying the run's whole tape; burning it (the run type
//! script allows that) makes sure each result is paid once.

#![no_std]
#![no_main]

use alloc::vec::Vec;
use ckb_std::ckb_constants::Source;
use ckb_std::error::SysError;
use ckb_std::high_level::{load_cell_capacity, load_cell_data, load_cell_lock_hash, load_cell_type_hash, load_script, load_script_hash};
use embers_core::cells::{payout, script_hash, udt_amount, ResultCell, TokenConfig, HASH_TYPE_DATA2, KIND_RESULT, TOKENS};

ckb_std::entry!(program_entry);
ckb_std::default_alloc!();

#[repr(i8)]
enum Error {
    Syscall = 1,
    BadArgs = 30,
    MintNotReturned = 31,
    SpendsToken = 32,
    BadTokenCell = 33,
    WrongRecipient = 34,
    WrongAmount = 35,
    BadResult = 36,
    NothingOwed = 37,
}

impl From<SysError> for Error {
    fn from(_: SysError) -> Self {
        Error::Syscall
    }
}

pub fn program_entry() -> i8 {
    match verify() {
        Ok(()) => 0,
        Err(e) => e as i8,
    }
}

/// Iterates `f(index)` over the cells of `source` until the index runs out.
fn each(source: Source, mut f: impl FnMut(usize) -> Result<(), Error>) -> Result<(), Error> {
    let mut i = 0;
    loop {
        match load_cell_capacity(i, source) {
            Ok(_) => f(i)?,
            Err(SysError::IndexOutOfBound) => return Ok(()),
            Err(e) => return Err(e.into()),
        }
        i += 1;
    }
}

fn verify() -> Result<(), Error> {
    let own_hash = load_script_hash()?;
    let script = load_script()?;
    let script = script.as_reader();
    let args = script.args().raw_data();
    if args.len() != 66 || args[65] >= TOKENS {
        return Err(Error::BadArgs);
    }
    let mut mint_code_hash = [0u8; 32];
    mint_code_hash.copy_from_slice(script.code_hash().raw_data());
    let mut run_code_hash = [0u8; 32];
    run_code_hash.copy_from_slice(&args[..32]);
    let mut xudt_code_hash = [0u8; 32];
    xudt_code_hash.copy_from_slice(&args[32..64]);
    let config = TokenConfig { mint_code_hash, xudt_code_hash, xudt_hash_type: args[64] };
    let token = args[65];
    let token_type_hash = script_hash(&config.xudt_code_hash, config.xudt_hash_type, &own_hash);
    let run_type_hash = script_hash(&run_code_hash, HASH_TYPE_DATA2, &config.run_args());

    // 1. Every mint cell comes back, unchanged in kind.
    let (mut n_in, mut cap_in, mut n_out, mut cap_out) = (0usize, 0u64, 0usize, 0u64);
    each(Source::Input, |i| {
        if load_cell_lock_hash(i, Source::Input)? == own_hash {
            n_in += 1;
            cap_in += load_cell_capacity(i, Source::Input)?;
        }
        Ok(())
    })?;
    each(Source::Output, |i| {
        if load_cell_lock_hash(i, Source::Output)? == own_hash {
            if load_cell_type_hash(i, Source::Output)?.is_some() || !load_cell_data(i, Source::Output)?.is_empty() {
                return Err(Error::MintNotReturned);
            }
            n_out += 1;
            cap_out += load_cell_capacity(i, Source::Output)?;
        }
        Ok(())
    })?;
    if n_out != n_in || cap_out < cap_in {
        return Err(Error::MintNotReturned);
    }

    // What the burned results pay in this token, per player.
    let mut owed: Vec<([u8; 32], u128)> = Vec::new();
    each(Source::Input, |i| {
        match load_cell_type_hash(i, Source::Input)? {
            Some(t) if t == token_type_hash => return Err(Error::SpendsToken), // 2.
            Some(t) if t == run_type_hash => {
                let data = load_cell_data(i, Source::Input)?;
                if data.first() == Some(&KIND_RESULT) {
                    let r = ResultCell::decode(&data).map_err(|_| Error::BadResult)?;
                    if let Some((t, amount)) = payout(&r) {
                        if t == token {
                            add(&mut owed, r.run.player_lock_hash, amount);
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(())
    })?;

    // 4. Something is owed: a mint cell does not move for nothing.
    if owed.is_empty() {
        return Err(Error::NothingOwed);
    }

    // 3. Exactly that is minted, to exactly those players.
    let mut minted: Vec<([u8; 32], u128)> = Vec::new();
    each(Source::Output, |i| {
        if load_cell_type_hash(i, Source::Output)? == Some(token_type_hash) {
            let amount = udt_amount(&load_cell_data(i, Source::Output)?).ok_or(Error::BadTokenCell)?;
            let to = load_cell_lock_hash(i, Source::Output)?;
            if !owed.iter().any(|(p, _)| *p == to) {
                return Err(Error::WrongRecipient);
            }
            add(&mut minted, to, amount);
        }
        Ok(())
    })?;
    for (player, amount) in &owed {
        let got = minted.iter().find(|(p, _)| p == player).map(|(_, a)| *a).unwrap_or(0);
        if got != *amount {
            return Err(Error::WrongAmount);
        }
    }
    Ok(())
}

fn add(list: &mut Vec<([u8; 32], u128)>, who: [u8; 32], amount: u128) {
    match list.iter_mut().find(|(p, _)| *p == who) {
        Some((_, a)) => *a = a.saturating_add(amount),
        None => list.push((who, amount)),
    }
}
