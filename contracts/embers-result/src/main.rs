//! Embers result lock.
//!
//! A run's result cell holds the player's CKB until the result is claimed. Under
//! the player's own lock, claiming it needs the player's signature: a second one,
//! after the one that recorded the run. Under this lock it needs none, so the
//! page can send the claim by itself and recording a run takes one signature.
//!
//! Anyone may spend cells with this lock, but only so that their CKB goes back to
//! the player:
//!
//! 1. Every input of the transaction is either a cell of this lock with these
//!    very args, or a mint cell (lock code hash `mint_code_hash`, hash type
//!    data2). No other script that pays by counting outputs can share the
//!    transaction, so no output can be counted twice.
//! 2. The outputs to the player (lock hash `player_lock_hash`) that count are
//!    plain cells (no type, no data) and standard xUDT cells (type code hash
//!    `xudt_code_hash` and hash type `xudt_hash_type`, 32-byte args, so no
//!    extension script, and 16-byte data), which the player can always spend. Their capacity must add up to the capacity of
//!    this lock's inputs, less at most `FEE_CAP`.
//!
//! 3. A result that pays tokens is spent only together with the mint cell for
//!    exactly that token and this game (mint lock args: the result's run code
//!    hash ‖ xUDT code hash ‖ xUDT hash type ‖ token). The mint lock then mints
//!    exactly what the result pays, to its player. Without this rule anyone
//!    could burn a result with no mint, or with another token's mint, and the
//!    player would get the CKB back but lose the reward.
//!
//! A result cell here is one whose type script is the run type of this game:
//! hash type data2, args = mint lock code hash ‖ xUDT code hash ‖ xUDT hash type.
//! What it pays follows `embers_core::cells::payout`.
//!
//! args (97 bytes): player lock hash (32) ‖ xUDT code hash (32) ‖ xUDT hash type (1) ‖
//! mint lock code hash (32), the same xUDT and mint lock as the run's token config.

#![no_std]
#![no_main]

// Raw syscalls into fixed buffers: no allocator, which keeps the binary (and the
// CKB its code cell must hold) small.
use ckb_std::ckb_constants::{CellField, Source};
use ckb_std::error::SysError;
use ckb_std::syscalls;

ckb_std::entry!(program_entry);

/// Nothing here allocates; this satisfies the linker without carrying an allocator.
struct NoAlloc;
unsafe impl core::alloc::GlobalAlloc for NoAlloc {
    unsafe fn alloc(&self, _: core::alloc::Layout) -> *mut u8 {
        core::ptr::null_mut()
    }
    unsafe fn dealloc(&self, _: *mut u8, _: core::alloc::Layout) {}
}
#[global_allocator]
static ALLOC: NoAlloc = NoAlloc;

const ARGS_LEN: usize = 97;
/// What the transaction may keep as fee from these cells: 0.01 CKB.
const FEE_CAP: u64 = 1_000_000;
const HASH_TYPE_DATA2: u8 = 4;

#[repr(i8)]
enum Error {
    Syscall = 1,
    BadArgs = 80,
    ForeignInput = 81,
    Underpaid = 82,
    Overflow = 83,
    BadScript = 84,
    NoMint = 85,
    BadResult = 86,
}

const SHARD_TOKEN: u8 = 6;

/// The token a result pays (`embers_core::cells::payout`), or None.
fn payout_token(d: &[u8]) -> Result<Option<u8>, Error> {
    if d.first() != Some(&1) || d.len() < 35 {
        return Err(Error::BadResult);
    }
    let tail = 35 + d[34] as usize;
    if d.len() != tail + 119 {
        return Err(Error::BadResult);
    }
    let t = &d[tail..];
    let (commission, status, fights) = (t[36], t[37], t[38]);
    let debt = u32::from_le_bytes([t[43], t[44], t[45], t[46]]);
    let pick = t[55];
    Ok(if status == 0 {
        Some(if debt == 0 {
            commission
        } else {
            match commission {
                5 => 3 + pick % 2,
                3 | 4 => pick % 3,
                _ => SHARD_TOKEN,
            }
        })
    } else if fights / 3 > 0 {
        Some(SHARD_TOKEN)
    } else {
        None
    })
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

/// A molecule `Script` in `buf`: (code hash, hash type, args).
fn parse_script(buf: &[u8]) -> Result<(&[u8], u8, &[u8]), Error> {
    let u32_at = |i: usize| -> Result<usize, Error> {
        let b = buf.get(i..i + 4).ok_or(Error::BadScript)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    let (total, code, ht, args) = (u32_at(0)?, u32_at(4)?, u32_at(8)?, u32_at(12)?);
    if total > buf.len() || code + 32 > ht || ht + 1 > args || args + 4 > total {
        return Err(Error::BadScript);
    }
    let len = u32_at(args)?;
    let a = buf.get(args + 4..args + 4 + len).ok_or(Error::BadScript)?;
    Ok((&buf[code..code + 32], buf[ht], a))
}

fn capacity(i: usize, source: Source) -> Result<Option<u64>, Error> {
    let mut b = [0u8; 8];
    match syscalls::load_cell_by_field(&mut b, 0, i, source, CellField::Capacity) {
        Ok(_) => Ok(Some(u64::from_le_bytes(b))),
        Err(SysError::IndexOutOfBound) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn lock_hash(i: usize, source: Source) -> Result<[u8; 32], Error> {
    let mut b = [0u8; 32];
    syscalls::load_cell_by_field(&mut b, 0, i, source, CellField::LockHash)?;
    Ok(b)
}

/// Loads a script field (lock or type) into `buf`; None if the cell has no type.
fn script_field(buf: &mut [u8], i: usize, source: Source, field: CellField) -> Result<Option<usize>, Error> {
    match syscalls::load_cell_by_field(buf, 0, i, source, field) {
        Ok(n) => Ok(Some(n)),
        Err(SysError::ItemMissing) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn data_len(i: usize, source: Source) -> Result<usize, Error> {
    let mut b = [0u8; 0];
    match syscalls::load_cell_data(&mut b, 0, i, source) {
        Ok(n) => Ok(n),
        Err(SysError::LengthNotEnough(n)) => Ok(n),
        Err(e) => Err(e.into()),
    }
}

fn verify() -> Result<(), Error> {
    let mut own_hash = [0u8; 32];
    syscalls::load_script_hash(&mut own_hash, 0)?;
    let mut sbuf = [0u8; 512];
    let n = syscalls::load_script(&mut sbuf, 0)?;
    let (_, _, args) = parse_script(&sbuf[..n])?;
    if args.len() != ARGS_LEN {
        return Err(Error::BadArgs);
    }
    let mut a = [0u8; ARGS_LEN];
    a.copy_from_slice(args);
    let (player, xudt_code_hash, xudt_hash_type, mint_code_hash) = (&a[..32], &a[32..64], a[64], &a[65..97]);

    // The run type args of this game: mint lock code hash ‖ xUDT code hash ‖ xUDT hash type.
    let mut run_args = [0u8; 65];
    run_args[..32].copy_from_slice(mint_code_hash);
    run_args[32..64].copy_from_slice(xudt_code_hash);
    run_args[64] = xudt_hash_type;

    // 1. Only this lock's cells and mint cells; note which tokens our results pay
    //    and which mints are present, as mint lock args (run code hash ‖ xUDT ‖ token).
    let mut owed: u64 = 0;
    let mut needed: [([u8; 32], u8); 8] = [([0; 32], 0); 8];
    let mut n_needed = 0usize;
    let mut minting: [([u8; 32], u8); 8] = [([0; 32], 0); 8];
    let mut n_minting = 0usize;
    let mut i = 0;
    while let Some(cap) = capacity(i, Source::Input)? {
        if lock_hash(i, Source::Input)? == own_hash {
            owed = owed.checked_add(cap).ok_or(Error::Overflow)?;
            let mut tb = [0u8; 256];
            if let Ok(Some(n)) = script_field(&mut tb, i, Source::Input, CellField::Type) {
                let (code, ht, targs) = parse_script(tb.get(..n).ok_or(Error::BadScript)?)?;
                if ht == HASH_TYPE_DATA2 && targs == run_args {
                    let mut db = [0u8; 256];
                    let len = syscalls::load_cell_data(&mut db, 0, i, Source::Input)?;
                    if let Some(token) = payout_token(db.get(..len).ok_or(Error::BadResult)?)? {
                        if n_needed == needed.len() {
                            return Err(Error::Overflow);
                        }
                        needed[n_needed].0.copy_from_slice(code);
                        needed[n_needed].1 = token;
                        n_needed += 1;
                    }
                }
            }
        } else {
            let mut lb = [0u8; 512];
            let n = script_field(&mut lb, i, Source::Input, CellField::Lock)?.ok_or(Error::ForeignInput)?;
            let (code, ht, largs) = parse_script(lb.get(..n).ok_or(Error::ForeignInput)?)?;
            if code != mint_code_hash || ht != HASH_TYPE_DATA2 {
                return Err(Error::ForeignInput);
            }
            if largs.len() == 66 && &largs[32..64] == xudt_code_hash && largs[64] == xudt_hash_type && n_minting < minting.len() {
                minting[n_minting].0.copy_from_slice(&largs[..32]);
                minting[n_minting].1 = largs[65];
                n_minting += 1;
            }
        }
        i += 1;
    }
    // 3. Every reward is minted in this very transaction.
    for (run_code, token) in &needed[..n_needed] {
        if !minting[..n_minting].iter().any(|(r, t)| r == run_code && t == token) {
            return Err(Error::NoMint);
        }
    }

    // 2. That capacity goes to the player, in cells the player can always spend.
    let mut paid: u64 = 0;
    let mut i = 0;
    while let Some(cap) = capacity(i, Source::Output)? {
        if lock_hash(i, Source::Output)? == *player {
            let len = data_len(i, Source::Output)?;
            let mut tb = [0u8; 512];
            let counts = match script_field(&mut tb, i, Source::Output, CellField::Type) {
                Ok(None) => len == 0,
                Ok(Some(n)) if n <= tb.len() => {
                    let (code, ht, targs) = parse_script(&tb[..n])?;
                    code == xudt_code_hash && ht == xudt_hash_type && targs.len() == 32 && len == 16
                }
                // A type script too long for the buffer is not a standard xUDT: not counted.
                Ok(Some(_)) | Err(Error::Syscall) => false,
                Err(e) => return Err(e),
            };
            if counts {
                paid = paid.checked_add(cap).ok_or(Error::Overflow)?;
            }
        }
        i += 1;
    }
    if paid.checked_add(FEE_CAP).ok_or(Error::Overflow)? < owed {
        return Err(Error::Underpaid);
    }
    Ok(())
}
