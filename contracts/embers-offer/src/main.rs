//! Embers offer lock: a card for sale on L1.
//!
//! A seller lists a Ledger card by locking its token cell under this lock. Then:
//!
//! **Buy** — anyone, with no signature from the seller, in one transaction:
//! 1. This is the only input of the transaction under this lock code (any args),
//!    so one payment cannot be counted for two offers.
//! 2. The outputs to the seller (lock hash `seller`) that count are plain cells
//!    (no type, no data) and cells of the coin (type hash `coin`, 16-byte data),
//!    which the seller can always spend. Their coin amounts add up to at least
//!    `price`, and their capacity to at least the offer cell's capacity less
//!    `allowance` (what the buyer may keep with the card, for its token cell).
//!
//! The card itself may go anywhere: whoever pays the seller takes it. So the
//! sale is atomic on L1: the card leaves only in a transaction that pays.
//!
//! **Seller** — any transaction with an input under the seller's own lock, which
//! the seller's signature unlocks: to withdraw the offer, or to lock the card
//! for a buyer who pays over Fiber instead.
//!
//! args (88 bytes): seller lock hash (32) ‖ coin type hash (32) ‖ price (16, LE) ‖
//! allowance in shannons (8, LE).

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

const ARGS_LEN: usize = 88;

#[repr(i8)]
enum Error {
    Syscall = 1,
    BadArgs = 90,
    TwoOffers = 91,
    Underpaid = 92,
    CapacityNotReturned = 93,
    Overflow = 94,
    BadScript = 95,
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

fn hash_field(i: usize, source: Source, field: CellField) -> Result<Option<[u8; 32]>, Error> {
    let mut b = [0u8; 32];
    match syscalls::load_cell_by_field(&mut b, 0, i, source, field) {
        Ok(_) => Ok(Some(b)),
        Err(SysError::ItemMissing) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The (code hash, hash type) of a cell's lock.
fn lock_code(i: usize, source: Source) -> Result<([u8; 32], u8), Error> {
    let mut b = [0u8; 256];
    let n = match syscalls::load_cell_by_field(&mut b, 0, i, source, CellField::Lock) {
        Ok(n) => n,
        // A lock longer than the buffer: its code hash and hash type are still in the first bytes.
        Err(SysError::LengthNotEnough(_)) => b.len(),
        Err(e) => return Err(e.into()),
    };
    let u32_at = |k: usize| u32::from_le_bytes([b[k], b[k + 1], b[k + 2], b[k + 3]]) as usize;
    let (code, ht) = (u32_at(4), u32_at(8));
    if code + 32 > n || ht >= n {
        return Err(Error::BadScript);
    }
    let mut c = [0u8; 32];
    c.copy_from_slice(&b[code..code + 32]);
    Ok((c, b[ht]))
}

/// A cell's data: Some(16 bytes) if it is exactly 16 bytes long, None if empty, Err otherwise.
fn data16(i: usize, source: Source) -> Result<Option<Option<[u8; 16]>>, Error> {
    let mut b = [0u8; 16];
    match syscalls::load_cell_data(&mut b, 0, i, source) {
        Ok(0) => Ok(Some(None)),
        Ok(16) => Ok(Some(Some(b))),
        Ok(_) | Err(SysError::LengthNotEnough(_)) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn verify() -> Result<(), Error> {
    let mut sbuf = [0u8; 256];
    let n = syscalls::load_script(&mut sbuf, 0)?;
    let (own_code, own_ht, args) = parse_script(sbuf.get(..n).ok_or(Error::BadScript)?)?;
    if args.len() != ARGS_LEN {
        return Err(Error::BadArgs);
    }
    let mut a = [0u8; ARGS_LEN];
    a.copy_from_slice(args);
    let (seller, coin) = (&a[..32], &a[32..64]);
    let mut p = [0u8; 16];
    p.copy_from_slice(&a[64..80]);
    let price = u128::from_le_bytes(p);
    let mut w = [0u8; 8];
    w.copy_from_slice(&a[80..88]);
    let allowance = u64::from_le_bytes(w);
    let mut own_code_hash = [0u8; 32];
    own_code_hash.copy_from_slice(own_code);

    // The seller's own lock is among the inputs: the seller signed, anything goes.
    // Otherwise this must be the only offer the transaction takes.
    let mut offers = 0u32;
    let mut i = 0;
    while capacity(i, Source::Input)?.is_some() {
        if hash_field(i, Source::Input, CellField::LockHash)?.as_ref().map(|h| &h[..]) == Some(seller) {
            return Ok(());
        }
        if lock_code(i, Source::Input)? == (own_code_hash, own_ht) {
            offers += 1;
        }
        i += 1;
    }
    if offers != 1 {
        return Err(Error::TwoOffers);
    }
    let offer_cap = capacity(0, Source::GroupInput)?.ok_or(Error::BadScript)?;

    // Buy: what the seller gets, in cells the seller can always spend.
    let (mut paid, mut returned) = (0u128, 0u64);
    let mut i = 0;
    while let Some(cap) = capacity(i, Source::Output)? {
        if hash_field(i, Source::Output, CellField::LockHash)?.as_ref().map(|h| &h[..]) == Some(seller) {
            let ty = hash_field(i, Source::Output, CellField::TypeHash)?;
            match (ty, data16(i, Source::Output)?) {
                (None, Some(None)) => {
                    returned = returned.checked_add(cap).ok_or(Error::Overflow)?;
                }
                (Some(t), Some(Some(amount))) if t[..] == *coin => {
                    returned = returned.checked_add(cap).ok_or(Error::Overflow)?;
                    paid = paid.checked_add(u128::from_le_bytes(amount)).ok_or(Error::Overflow)?;
                }
                _ => {}
            }
        }
        i += 1;
    }
    if paid < price {
        return Err(Error::Underpaid);
    }
    if returned < offer_cap.saturating_sub(allowance) {
        return Err(Error::CapacityNotReturned);
    }
    Ok(())
}
