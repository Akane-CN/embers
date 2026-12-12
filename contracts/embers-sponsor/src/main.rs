//! Embers sponsor pool lock.
//!
//! A sponsor puts testnet CKB in pool cells with this lock, so that a new player
//! who holds no CKB at all can get enough to play on chain. Nobody signs: any
//! page can spend a pool cell, but only in one of two shapes, and the pool cell
//! must be the transaction's only input (so no other script can claim the same
//! outputs, and the fee can only come out of the pool):
//!
//! **Grant** — exactly two outputs:
//! - output 0: the pool cell back (same lock, no type), keeping all but the
//!   grant and at most `FEE_CAP` of fee. Its data is the input's data with the
//!   receiver's lock hash (first 20 bytes) appended;
//! - output 1: exactly `grant`, in a plain cell (no type, no data) under the
//!   receiver's lock, which is any lock but this one.
//!
//! A lock already listed in the pool cell's data is refused: **one grant per
//! address**. Anyone may start a grant for anyone, but the CKB goes straight to
//! that address, so starting one for someone else only gives them their grant.
//!
//! The list is global because each pool cell serves its own share of addresses:
//! pool data is `partition (1) ‖ partitions (1) ‖ lock hash prefixes (20 each)`,
//! and a pool cell grants only to locks whose hash's first byte, modulo
//! `partitions`, is `partition`. The sponsor funds one pool cell per partition.
//! Anyone can create other cells under this lock, but those spend only their
//! creator's own CKB.
//!
//! **Return** — exactly one output: everything back to the sponsor's lock,
//! less at most `FEE_CAP`.
//!
//! args (28 bytes): sponsor lock hash, first 20 bytes (20) ‖ grant in shannons (8, LE).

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

const ARGS_LEN: usize = 28;
/// What a grant or return may leave as transaction fee: 0.01 CKB.
const FEE_CAP: u64 = 1_000_000;
const HEAD: usize = 2;
const ENTRY: usize = 20;
/// Bytes of the list compared per read: 50 entries.
const CHUNK: usize = 50 * ENTRY;

#[repr(i8)]
enum Error {
    Syscall = 1,
    BadArgs = 40,
    NotOnlyInput = 41,
    BadShape = 42,
    PoolNotReturned = 43,
    WrongGrant = 46,
    ExtraContent = 49,
    ReturnNotToSponsor = 50,
    BadPoolData = 51,
    AlreadyGranted = 52,
    WrongPartition = 53,
    Overflow = 54,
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

/// The args of a molecule `Script` in `buf`.
fn script_args(buf: &[u8]) -> Result<&[u8], Error> {
    let u32_at = |i: usize| -> Result<usize, Error> {
        let b = buf.get(i..i + 4).ok_or(Error::BadArgs)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    let (total, args) = (u32_at(0)?, u32_at(12)?);
    if total > buf.len() || args + 4 > total {
        return Err(Error::BadArgs);
    }
    let len = u32_at(args)?;
    buf.get(args + 4..args + 4 + len).ok_or(Error::BadArgs)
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

fn has_type(i: usize, source: Source) -> Result<bool, Error> {
    let mut b = [0u8; 32];
    match syscalls::load_cell_by_field(&mut b, 0, i, source, CellField::TypeHash) {
        Ok(_) => Ok(true),
        Err(SysError::ItemMissing) => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// Fills `buf` with a cell's data from `offset`; returns the data's total length.
fn data_at(buf: &mut [u8], offset: usize, i: usize, source: Source) -> Result<usize, Error> {
    let n = match syscalls::load_cell_data(buf, offset, i, source) {
        Ok(n) => n,
        Err(SysError::LengthNotEnough(n)) => n,
        Err(e) => return Err(e.into()),
    };
    if n < buf.len() {
        return Err(Error::BadPoolData);
    }
    Ok(offset + n)
}

fn data_len(i: usize, source: Source) -> Result<usize, Error> {
    data_at(&mut [], 0, i, source)
}

fn verify() -> Result<(), Error> {
    let mut own = [0u8; 32];
    syscalls::load_script_hash(&mut own, 0)?;
    let mut sbuf = [0u8; 256];
    let n = syscalls::load_script(&mut sbuf, 0)?;
    let args = script_args(sbuf.get(..n).ok_or(Error::BadArgs)?)?;
    if args.len() != ARGS_LEN {
        return Err(Error::BadArgs);
    }
    let mut sponsor = [0u8; 20];
    sponsor.copy_from_slice(&args[..20]);
    let mut g = [0u8; 8];
    g.copy_from_slice(&args[20..28]);
    let grant = u64::from_le_bytes(g);

    // The pool cell is the transaction's only input.
    if capacity(1, Source::Input)?.is_some() {
        return Err(Error::NotOnlyInput);
    }
    let pool_in = capacity(0, Source::GroupInput)?.ok_or(Error::BadShape)?;

    match (capacity(1, Source::Output)?, capacity(2, Source::Output)?) {
        // Return: one output, to the sponsor.
        (None, _) => {
            if lock_hash(0, Source::Output)?[..20] != sponsor {
                return Err(Error::ReturnNotToSponsor);
            }
            if has_type(0, Source::Output)? || data_len(0, Source::Output)? != 0 {
                return Err(Error::ExtraContent);
            }
            if capacity(0, Source::Output)?.ok_or(Error::BadShape)? < pool_in.saturating_sub(FEE_CAP) {
                return Err(Error::ReturnNotToSponsor);
            }
            Ok(())
        }
        // Grant: the pool back with the receiver listed, then the grant to the receiver.
        (Some(paid), None) => {
            if paid != grant {
                return Err(Error::WrongGrant);
            }
            if has_type(1, Source::Output)? || data_len(1, Source::Output)? != 0 {
                return Err(Error::ExtraContent);
            }
            let receiver = lock_hash(1, Source::Output)?;
            if receiver == own {
                return Err(Error::BadShape);
            }
            if lock_hash(0, Source::Output)? != own || has_type(0, Source::Output)? {
                return Err(Error::PoolNotReturned);
            }
            let keep = pool_in.checked_sub(grant).ok_or(Error::Overflow)?.saturating_sub(FEE_CAP);
            if capacity(0, Source::Output)?.ok_or(Error::BadShape)? < keep {
                return Err(Error::PoolNotReturned);
            }

            // The pool's data: the same head and list, plus this receiver.
            let in_len = data_len(0, Source::GroupInput)?;
            if in_len < HEAD || (in_len - HEAD) % ENTRY != 0 {
                return Err(Error::BadPoolData);
            }
            if data_len(0, Source::Output)? != in_len + ENTRY {
                return Err(Error::PoolNotReturned);
            }
            let (mut hi, mut ho) = ([0u8; HEAD], [0u8; HEAD]);
            data_at(&mut hi, 0, 0, Source::GroupInput)?;
            data_at(&mut ho, 0, 0, Source::Output)?;
            let (partition, partitions) = (hi[0], hi[1]);
            if hi != ho || partitions == 0 || partition >= partitions {
                return Err(Error::BadPoolData);
            }
            if receiver[0] % partitions != partition {
                return Err(Error::WrongPartition);
            }
            let prefix = &receiver[..ENTRY];
            let (mut ci, mut co) = ([0u8; CHUNK], [0u8; CHUNK]);
            let mut at = HEAD;
            while at < in_len {
                let len = CHUNK.min(in_len - at);
                data_at(&mut ci[..len], at, 0, Source::GroupInput)?;
                data_at(&mut co[..len], at, 0, Source::Output)?;
                if ci[..len] != co[..len] {
                    return Err(Error::PoolNotReturned);
                }
                if ci[..len].chunks(ENTRY).any(|e| e == prefix) {
                    return Err(Error::AlreadyGranted);
                }
                at += len;
            }
            let mut last = [0u8; ENTRY];
            data_at(&mut last, in_len, 0, Source::Output)?;
            if last != *prefix {
                return Err(Error::PoolNotReturned);
            }
            Ok(())
        }
        _ => Err(Error::BadShape),
    }
}
