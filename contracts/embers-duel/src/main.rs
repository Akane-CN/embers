//! Embers duel script: one binary, two roles (layouts in `embers_core::duel`).
//!
//! **Type script** (args: run type code hash ‖ run type args ‖ duel id, 133
//! bytes), on the duel cell. The duel id is the out point of the offer
//! transaction's first input (as a type id), so every duel has its own type
//! hash and its stakes name it. Shapes, by the duel cells this group spends and
//! creates:
//!
//! - **Offer** (none → offer): A signs (with a lock of at most 64 bytes of args, not
//!   a lock of this duel code),
//!   holds every Ledger card the offer brings, and stakes exactly the offered
//!   amount in one stake cell.
//! - **Cancel** (offer → none): A signs and gets the stake back.
//! - **Accept** (offer → match): B (the named player, or anyone if none is
//!   named) signs (with a lock of at most 64 bytes of args, not a lock of this duel
//!   code), holds the cards B brings and stakes exactly what the offer asked. A's
//!   stake stays where it is, and the duel cell keeps exactly its capacity (the
//!   offer is sized for the match: B pays nothing into A's deposit).
//! - **Commit**, **Close**, **Reveal** (match → match, action in the witness's
//!   `input_type`): commit a hash, end the commit window once it is over, reveal
//!   salt and tape (replayed here, on the match's own seed).
//! - **Resolve** (match → none): both revealed, or the reveal window is over.
//!   Every stake goes to the winner, or back to its owner on a tie. The duel
//!   cell's capacity is A's deposit (paid with the offer) and goes back to A.
//!   The transaction spends only the duel cell and its stakes (the fee comes
//!   out of what is paid back, within `FEE_CAP`), and only plain cells and
//!   cells of the owed token count as paid: no output can count twice, for
//!   the duel and for another script, and none can be wrapped in a type the
//!   side cannot spend.
//!
//! The match's seed is the block that committed it and its out point, recorded
//! by the first commit or close (from `header_deps`, so nobody can choose it).
//! Deadlines are checked with `since` on the duel cell: an absolute timestamp.
//!
//! **Lock**, two forms. On the duel cell: 32 zero bytes; it moves only in a
//! transaction that spends a duel cell (its type script then rules). On stake
//! cells: owner lock hash ‖ the duel's type hash, 64 bytes; the stake moves only
//! in a transaction that spends that very duel, whose type script accounts for
//! every stake of it. A stake cannot be counted for another duel.
//!
//! A transaction holds at most one duel cell in its inputs and one in its outputs.

#![no_std]
#![no_main]

use alloc::vec::Vec;
use ckb_std::ckb_constants::Source;
use ckb_std::ckb_types::packed::WitnessArgsReader;
use ckb_std::ckb_types::prelude::*;
use ckb_std::error::SysError;
use ckb_std::high_level::{
    load_cell_capacity, load_cell_data, load_cell_lock, load_cell_lock_hash, load_cell_type, load_cell_type_hash, load_header,
    load_input_out_point, load_input_since, load_script, load_script_hash, load_witness, QueryIter,
};
use embers_core::cells::{script_hash, udt_amount, TokenConfig, HASH_TYPE_DATA2};
use embers_core::duel::{commitment, winner, Duel, ACT_CLOSE, ACT_COMMIT, ACT_REVEAL};
use embers_core::rng::blake2b256;
use embers_core::{replay, Tape};

ckb_std::entry!(program_entry);
ckb_std::default_alloc!();

/// Fee each party may lose from what comes back to them, in shannons (0.01 CKB).
const FEE_CAP: u64 = 1_000_000;
const SINCE_FLAGS: u64 = 0xff00_0000_0000_0000;
const SINCE_ABSOLUTE_TIMESTAMP: u64 = 0x4000_0000_0000_0000;
const SINCE_VALUE: u64 = 0x00ff_ffff_ffff_ffff;

#[repr(i8)]
enum Error {
    Syscall = 1,
    BadArgs = 60,
    BadShape = 61,
    BadDuel = 62,
    NotSigned = 63,
    CardNotHeld = 64,
    BadStake = 65,
    WrongStakes = 66,
    BadDuelLock = 67,
    BadAction = 68,
    WrongTransition = 69,
    TooEarly = 70,
    BadReveal = 71,
    BadTape = 72,
    WrongPayout = 73,
    NoHeader = 74,
    NoDuel = 75,
    CapacityTaken = 76,
    LockTooLong = 77,
    SideIsDuelLock = 78,
    CapacityChanged = 79,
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

/// Whether the cell's type (`lock == false`) or lock runs this binary.
fn runs_here(i: usize, source: Source, code_hash: &[u8; 32], lock: bool) -> Result<bool, Error> {
    let script = if lock { Some(load_cell_lock(i, source)?) } else { load_cell_type(i, source)? };
    Ok(match script {
        Some(s) => {
            let s = s.as_reader();
            s.code_hash().raw_data() == code_hash && s.hash_type().as_slice()[0] == HASH_TYPE_DATA2
        }
        None => false,
    })
}

fn verify() -> Result<(), Error> {
    let script = load_script()?;
    let script = script.as_reader();
    let mut code_hash = [0u8; 32];
    code_hash.copy_from_slice(script.code_hash().raw_data());
    let args = script.args().raw_data();
    match args.len() {
        32 if args.iter().all(|b| *b == 0) => verify_lock(&code_hash, None),
        64 => verify_lock(&code_hash, Some(&args[32..])),
        TYPE_ARGS_LEN => verify_type(&code_hash, args),
        _ => Err(Error::BadArgs),
    }
}

const TYPE_ARGS_LEN: usize = 133;

/// The lock: some input of the transaction is a duel cell of this code, and for
/// a stake, that duel is the one the stake names (by type hash).
fn verify_lock(code_hash: &[u8; 32], duel: Option<&[u8]>) -> Result<(), Error> {
    let mut found = false;
    each(Source::Input, |i| {
        if runs_here(i, Source::Input, code_hash, false)? {
            found |= match duel {
                None => true,
                Some(d) => load_cell_type_hash(i, Source::Input)?.map_or(false, |h| h[..] == *d),
            };
        }
        Ok(())
    })?;
    if found {
        Ok(())
    } else {
        Err(Error::NoDuel)
    }
}

struct Ctx {
    own_hash: [u8; 32],
    duel_lock_hash: [u8; 32],
    code_hash: [u8; 32],
    run_code_hash: [u8; 32],
    config: TokenConfig,
}

/// A stake: owner lock hash, token type hash, amount, capacity.
type Stake = ([u8; 32], [u8; 32], u128, u64);

impl Ctx {
    fn token(&self, token: u8) -> [u8; 32] {
        self.config.token_type_hash(&self.run_code_hash, token)
    }

    /// The stake cells in `source`: cells this binary locks with an owner and this
    /// duel's type hash. The zero lock is only allowed on the duel cell itself; a
    /// stake of another duel cannot be here (its lock needs that duel's cell).
    fn stakes(&self, source: Source) -> Result<Vec<Stake>, Error> {
        let mut out = Vec::new();
        each(source, |i| {
            if !runs_here(i, source, &self.code_hash, true)? {
                return Ok(());
            }
            let lock = load_cell_lock(i, source)?;
            let lock = lock.as_reader();
            let a = lock.args().raw_data();
            let ty = load_cell_type_hash(i, source)?;
            if a.len() == 32 && a.iter().all(|b| *b == 0) {
                return if ty == Some(self.own_hash) { Ok(()) } else { Err(Error::BadStake) };
            }
            if a.len() != 64 || a[32..] != self.own_hash || a[..32].iter().all(|b| *b == 0) {
                return Err(Error::BadStake);
            }
            let a = &a[..32];
            let ty = ty.ok_or(Error::BadStake)?;
            let data = load_cell_data(i, source)?;
            if data.len() != 16 {
                return Err(Error::BadStake);
            }
            let mut owner = [0u8; 32];
            owner.copy_from_slice(a);
            out.push((owner, ty, udt_amount(&data).ok_or(Error::BadStake)?, load_cell_capacity(i, source)?));
            Ok(())
        })?;
        Ok(out)
    }

    /// The stakes are exactly `want` (owner, token type, amount), summed per owner and type.
    fn exact(stakes: &[Stake], want: &[([u8; 32], [u8; 32], u128)]) -> Result<(), Error> {
        for s in stakes {
            if !want.iter().any(|w| w.0 == s.0 && w.1 == s.1) {
                return Err(Error::WrongStakes);
            }
        }
        for w in want {
            let sum: u128 = stakes.iter().filter(|s| s.0 == w.0 && s.1 == w.1).map(|s| s.2).sum();
            if sum != w.2 {
                return Err(Error::WrongStakes);
            }
        }
        Ok(())
    }
}

fn signed(lock_hash: &[u8; 32]) -> Result<(), Error> {
    let mut ok = false;
    each(Source::Input, |i| {
        ok |= &load_cell_lock_hash(i, Source::Input)? == lock_hash;
        Ok(())
    })?;
    if ok {
        Ok(())
    } else {
        Err(Error::NotSigned)
    }
}

/// Most lock args a side may have. A resolve pays each side only out of the duel cell and its stakes,
/// so a side whose lock needs more CKB than its stake cell holds could never be paid back on a tie
/// or a no-show, and the other side's stake would be stuck with it. 64 bytes covers every usual lock.
const MAX_LOCK_ARGS: usize = 64;

/// `signed`, and the side's lock (read from that input) has at most MAX_LOCK_ARGS bytes of args
/// and is not a lock of this duel code (under any hash type). The duel cell's own zero lock is an
/// input of every accept: taken as a side's lock, it would "sign" with no key, and a side under it
/// could never be paid back (the type script refuses any other cell under that lock).
fn signed_with_small_lock(lock_hash: &[u8; 32], code_hash: &[u8; 32]) -> Result<(), Error> {
    let mut found: Option<usize> = None;
    each(Source::Input, |i| {
        if found.is_none() && &load_cell_lock_hash(i, Source::Input)? == lock_hash {
            found = Some(i);
        }
        Ok(())
    })?;
    let i = found.ok_or(Error::NotSigned)?;
    let lock = load_cell_lock(i, Source::Input)?;
    let lock = lock.as_reader();
    if lock.code_hash().raw_data() == code_hash {
        return Err(Error::SideIsDuelLock);
    }
    if lock.args().raw_data().len() > MAX_LOCK_ARGS {
        return Err(Error::LockTooLong);
    }
    Ok(())
}

/// The transaction spends at least one token of `token_type_hash` from `player`'s lock.
fn holds(player: &[u8; 32], token_type_hash: &[u8; 32]) -> Result<(), Error> {
    let mut ok = false;
    each(Source::Input, |i| {
        if load_cell_type_hash(i, Source::Input)?.as_ref() == Some(token_type_hash)
            && &load_cell_lock_hash(i, Source::Input)? == player
            && udt_amount(&load_cell_data(i, Source::Input)?).unwrap_or(0) > 0
        {
            ok = true;
        }
        Ok(())
    })?;
    if ok {
        Ok(())
    } else {
        Err(Error::CardNotHeld)
    }
}

/// The duel cell's `since` is an absolute timestamp at least `deadline` (seconds).
fn after(deadline: u64) -> Result<(), Error> {
    let since = load_input_since(0, Source::GroupInput)?;
    if since & SINCE_FLAGS != SINCE_ABSOLUTE_TIMESTAMP || since & SINCE_VALUE < deadline {
        return Err(Error::TooEarly);
    }
    Ok(())
}

/// What the outputs give to `lock_hash`, counting only cells its owner can always
/// spend: plain cells (no type, no data) and cells of one of `types` with exactly
/// 16 bytes of data. Returns the amount of each of `types`, and the capacity.
fn paid_to(lock_hash: &[u8; 32], types: &[[u8; 32]]) -> Result<(Vec<u128>, u64), Error> {
    let mut tokens = alloc::vec![0u128; types.len()];
    let mut cap = 0u64;
    each(Source::Output, |i| {
        if &load_cell_lock_hash(i, Source::Output)? != lock_hash {
            return Ok(());
        }
        let data = load_cell_data(i, Source::Output)?;
        let counted = match load_cell_type_hash(i, Source::Output)? {
            None => data.is_empty(),
            Some(t) => match types.iter().position(|u| *u == t) {
                Some(k) if data.len() == 16 => {
                    tokens[k] = tokens[k].checked_add(udt_amount(&data).ok_or(Error::WrongPayout)?).ok_or(Error::WrongPayout)?;
                    true
                }
                _ => false,
            },
        };
        if counted {
            cap = cap.checked_add(load_cell_capacity(i, Source::Output)?).ok_or(Error::WrongPayout)?;
        }
        Ok(())
    })?;
    Ok((tokens, cap))
}

fn verify_type(code_hash: &[u8; 32], args: &[u8]) -> Result<(), Error> {
    let mut run_code_hash = [0u8; 32];
    run_code_hash.copy_from_slice(&args[..32]);
    let config = TokenConfig::from_run_args(&args[32..97]).ok_or(Error::BadArgs)?;
    let duel_id = &args[97..TYPE_ARGS_LEN];
    let c = Ctx {
        own_hash: load_script_hash()?,
        duel_lock_hash: script_hash(code_hash, HASH_TYPE_DATA2, &[0u8; 32]),
        code_hash: *code_hash,
        run_code_hash,
        config,
    };

    // Every duel cell in the transaction is in this group, and there is at most one each way.
    for source in [Source::Input, Source::Output] {
        each(source, |i| {
            if runs_here(i, source, code_hash, false)? && load_cell_type_hash(i, source)? != Some(c.own_hash) {
                return Err(Error::BadShape);
            }
            Ok(())
        })?;
    }
    let ins: Vec<Vec<u8>> = QueryIter::new(load_cell_data, Source::GroupInput).collect();
    let outs: Vec<Vec<u8>> = QueryIter::new(load_cell_data, Source::GroupOutput).collect();
    if ins.len() > 1 || outs.len() > 1 {
        return Err(Error::BadShape);
    }
    let stakes_in = c.stakes(Source::Input)?;
    let stakes_out = c.stakes(Source::Output)?;
    if !outs.is_empty() && load_cell_lock_hash(0, Source::GroupOutput)? != c.duel_lock_hash {
        return Err(Error::BadDuelLock);
    }

    match (ins.first(), outs.first()) {
        (None, Some(out)) => {
            // Offer.
            let d = Duel::decode(out).map_err(|_| Error::BadDuel)?;
            if d.matched {
                return Err(Error::BadShape);
            }
            // A new duel's id is the out point of the transaction's first input:
            // spent once, so no two duels share a type hash (or their stakes).
            if load_input_out_point(0, Source::Input)?.as_slice() != duel_id {
                return Err(Error::BadArgs);
            }
            let a = &d.sides[0];
            signed_with_small_lock(&a.lock_hash, &c.code_hash)?;
            for card in &a.loadout {
                holds(&a.lock_hash, &c.token(*card))?;
            }
            Ctx::exact(&stakes_in, &[])?;
            Ctx::exact(&stakes_out, &[(a.lock_hash, c.token(a.token), a.amount)])
        }
        (Some(inp), None) => {
            let d = Duel::decode(inp).map_err(|_| Error::BadDuel)?;
            Ctx::exact(&stakes_out, &[])?;
            if !d.matched {
                // Cancel.
                let a = &d.sides[0];
                signed(&a.lock_hash)?;
                return Ctx::exact(&stakes_in, &[(a.lock_hash, c.token(a.token), a.amount)]);
            }
            // Resolve: nothing but the duel cell and its stakes, so no output
            // counted here can also pay another script's input.
            let mut extra = false;
            each(Source::Input, |i| {
                let duel = load_cell_type_hash(i, Source::Input)? == Some(c.own_hash);
                let stake = runs_here(i, Source::Input, code_hash, true)?;
                extra |= !(duel || stake);
                Ok(())
            })?;
            if extra {
                return Err(Error::BadShape);
            }
            resolve(&c, d, &stakes_in)
        }
        (Some(inp), Some(out)) => {
            let d = Duel::decode(inp).map_err(|_| Error::BadDuel)?;
            if load_cell_capacity(0, Source::GroupOutput)? < load_cell_capacity(0, Source::GroupInput)? {
                return Err(Error::CapacityTaken);
            }
            if !d.matched {
                // Accept. The duel cell keeps exactly its capacity: it is A's deposit, all of which goes
                // back to A, so B adds none of its own CKB to it (the offer is sized for the match).
                if load_cell_capacity(0, Source::GroupOutput)? != load_cell_capacity(0, Source::GroupInput)? {
                    return Err(Error::CapacityChanged);
                }
                let m = Duel::decode(out).map_err(|_| Error::BadDuel)?;
                let b = &m.sides[1];
                let named = d.sides[1].lock_hash;
                if named != [0u8; 32] && named != b.lock_hash {
                    return Err(Error::WrongTransition);
                }
                if d.accepted_by(b.lock_hash, b.loadout.clone()).encode() != *out {
                    return Err(Error::WrongTransition);
                }
                signed_with_small_lock(&b.lock_hash, &c.code_hash)?;
                for card in &b.loadout {
                    holds(&b.lock_hash, &c.token(*card))?;
                }
                Ctx::exact(&stakes_in, &[])?;
                return Ctx::exact(&stakes_out, &[(b.lock_hash, c.token(b.token), b.amount)]);
            }
            Ctx::exact(&stakes_in, &[])?;
            Ctx::exact(&stakes_out, &[])?;
            let next = transition(d)?;
            if next.encode() != *out {
                return Err(Error::WrongTransition);
            }
            Ok(())
        }
        (None, None) => Err(Error::BadShape),
    }
}

/// Records the match's seed source the first time it changes: the block that
/// committed it (its header must be in `header_deps`) and its out point.
fn set_origin(d: &mut Duel) -> Result<(), Error> {
    if d.origin_set {
        return Ok(());
    }
    let header = load_header(0, Source::GroupInput).map_err(|_| Error::NoHeader)?;
    d.origin_block = blake2b256(&[header.as_slice()]);
    d.origin_ms = header.as_reader().raw().timestamp().unpack();
    d.origin_out_point.copy_from_slice(load_input_out_point(0, Source::GroupInput)?.as_slice());
    d.origin_set = true;
    Ok(())
}

/// The match a Commit, Close or Reveal action must produce.
fn transition(mut d: Duel) -> Result<Duel, Error> {
    let witness = load_witness(0, Source::GroupInput)?;
    let witness = WitnessArgsReader::from_slice(&witness).map_err(|_| Error::BadAction)?;
    let act = witness.input_type().to_opt().ok_or(Error::BadAction)?.raw_data();
    set_origin(&mut d)?;
    match act.first() {
        Some(&ACT_COMMIT) if act.len() == 34 && act[1] < 2 => {
            let side = act[1] as usize;
            if d.phase != 0 || d.entries[side].committed() || act[2..].iter().all(|b| *b == 0) {
                return Err(Error::WrongTransition);
            }
            signed(&d.sides[side].lock_hash)?;
            d.entries[side].commit.copy_from_slice(&act[2..]);
            if d.entries[0].committed() && d.entries[1].committed() {
                d.phase = 1;
            }
        }
        Some(&ACT_CLOSE) if act.len() == 1 => {
            if d.phase != 0 {
                return Err(Error::WrongTransition);
            }
            after(d.commit_deadline())?;
            d.phase = 1;
        }
        Some(&ACT_REVEAL) if act.len() > 34 && act[1] < 2 => {
            let side = act[1] as usize;
            let e = &d.entries[side];
            if d.phase != 1 || !e.committed() || e.revealed {
                return Err(Error::WrongTransition);
            }
            let mut salt = [0u8; 32];
            salt.copy_from_slice(&act[2..34]);
            let tape_bytes = &act[34..];
            if commitment(&d.sides[side].lock_hash, &salt, tape_bytes) != e.commit {
                return Err(Error::BadReveal);
            }
            let tape = Tape::decode(tape_bytes).map_err(|_| Error::BadTape)?;
            if tape.version != d.rules_version
                || tape.block_hash != d.origin_block
                || tape.out_point != d.origin_out_point
                || tape.loadout != d.sides[side].loadout
            {
                return Err(Error::BadTape);
            }
            let r = replay(&tape).map_err(|_| Error::BadTape)?;
            d.entries[side].reveal(&r);
        }
        _ => return Err(Error::BadAction),
    }
    Ok(d)
}

/// Resolve: pays every stake to the winner, or back to its owner.
fn resolve(c: &Ctx, mut d: Duel, stakes_in: &[Stake]) -> Result<(), Error> {
    set_origin(&mut d)?;
    if !(d.entries[0].revealed && d.entries[1].revealed) {
        after(d.reveal_deadline())?;
    }
    let (a, b) = (&d.sides[0], &d.sides[1]);
    let (ta, tb) = (c.token(a.token), c.token(b.token));
    Ctx::exact(stakes_in, &[(a.lock_hash, ta, a.amount), (b.lock_hash, tb, b.amount)])?;
    let duel_cap = load_cell_capacity(0, Source::GroupInput)?;
    let cap_of = |owner: &[u8; 32]| stakes_in.iter().filter(|s| &s.0 == owner).map(|s| s.3).sum::<u64>();
    let (cap_a, cap_b) = (cap_of(&a.lock_hash), cap_of(&b.lock_hash));

    // What each side must get back: tokens of a type, and capacity. The duel
    // cell's capacity is A's deposit (A paid it with the offer; accepting turns
    // the offer cell into the match): it always goes back to A.
    let mut owed: [Vec<([u8; 32], u128)>; 2] = [Vec::new(), Vec::new()];
    let mut owed_cap = [duel_cap, 0u64];
    match winner(&d.entries) {
        Some(w) => {
            owed[w].push((ta, a.amount));
            owed[w].push((tb, b.amount));
            owed_cap[w] += cap_a + cap_b;
        }
        None => {
            owed[0].push((ta, a.amount));
            owed[1].push((tb, b.amount));
            owed_cap[0] += cap_a;
            owed_cap[1] += cap_b;
        }
    }
    for side in 0..2 {
        let to = d.sides[side].lock_hash;
        // Same token twice (both staked the same card): one sum.
        let mut types: Vec<[u8; 32]> = Vec::new();
        for (t, _) in &owed[side] {
            if !types.contains(t) {
                types.push(*t);
            }
        }
        let (got, cap) = paid_to(&to, &types)?;
        for (k, t) in types.iter().enumerate() {
            let want: u128 = owed[side].iter().filter(|(u, _)| u == t).map(|(_, n)| *n).sum();
            if got[k] < want {
                return Err(Error::WrongPayout);
            }
        }
        if cap < owed_cap[side].saturating_sub(FEE_CAP) {
            return Err(Error::WrongPayout);
        }
    }
    Ok(())
}
