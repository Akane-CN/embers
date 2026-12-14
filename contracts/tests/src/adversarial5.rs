//! Adversarial tests, fifth round: the round-4 change to `embers-duel` (a side's lock may have at
//! most 64 bytes of args, error 77, checked on offer and accept): what the check reads, locks that
//! pass it but can never be paid (the duel cell's own zero lock, under data2 and data1), locks of
//! the game's other scripts as a side, and what the honest page's capacities do to each side.
//!
//! A refused attack asserts the script's error. An attack that goes through is
//! `#[ignore = "VULN: ..."]` and asserts success (none left: both found here are fixed) (run with `cargo test --release -- --ignored`).
//! Tests named `note_...` show behaviour that verifies but takes nothing from an honest party.
//!
//! `verify_tx` in ckb-testtool runs the scripts only: it checks neither `since` maturity nor
//! occupied capacity. Where capacity matters the tests size cells with `occupied`.
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{Capacity, HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::cells::mint_lock_args;
use embers_core::content::RULES_VERSION;
use embers_core::duel::{Duel, Side, ACT_COMMIT, MATCH_LEN, OFFER_LEN};

use crate::tests::*;

const CKB: u64 = 100_000_000;
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const DUEL_CAP: u64 = 1_000 * CKB;
const ABS_TS: u64 = 0x4000_0000_0000_0000;
/// The page's resolve fee, out of A's deposit (duelTx.ts `RESOLVE_FEE`).
const RESOLVE_FEE: u64 = 100_000;

// ------------------------------------------------------------------ helpers

fn lh(s: &Script) -> [u8; 32] {
    hash32(s.calc_script_hash().as_slice())
}

fn amount(n: u128) -> Vec<u8> {
    n.to_le_bytes().to_vec()
}

#[derive(Default, Clone)]
struct T {
    inputs: Vec<(OutPoint, u64)>,
    outputs: Vec<(CellOutput, Vec<u8>)>,
    witness0: Option<Vec<u8>>,
    header_deps: Vec<HeaderView>,
}

fn build(e: &mut Env, t: &T) -> TransactionView {
    let mut b = TransactionBuilder::default();
    for (op, since) in &t.inputs {
        b = b.input(CellInput::new(op.clone(), *since));
    }
    for (o, d) in &t.outputs {
        b = b.output(o.clone()).output_data(Bytes::from(d.clone()));
    }
    for h in &t.header_deps {
        b = b.header_dep(h.hash());
    }
    if let Some(w) = &t.witness0 {
        b = b.witness(WitnessArgs::new_builder().input_type(Some(Bytes::from(w.clone()))).build().as_bytes());
    }
    e.ctx.complete_tx(b.build())
}

fn verify(e: &mut Env, t: &T) -> Result<u64, ckb_testtool::ckb_error::Error> {
    let tx = build(e, t);
    e.ctx.verify_tx(&tx, MAX_CYCLES)
}

#[track_caller]
fn assert_one_of(r: Result<u64, ckb_testtool::ckb_error::Error>, codes: &[i8]) {
    let err = r.expect_err("expected a script to fail").to_string();
    assert!(codes.iter().any(|c| err.contains(&format!("error code {c} "))), "wanted one of {codes:?}, got: {err}");
}

fn script(e: &mut Env, op: &OutPoint, ht: ScriptHashType, args: Vec<u8>) -> Script {
    e.ctx.build_script_with_hash_type(op, ht, args.into()).unwrap()
}

fn cell_with(cap: u64, lock: &Script, ty: Option<Script>) -> CellOutput {
    CellOutput::new_builder().capacity(cap).lock(lock.clone()).type_(ty).build()
}

/// The capacity a cell needs to exist (consensus refuses a cell holding less).
fn occupied(out: &CellOutput, data: &[u8]) -> u64 {
    out.occupied_capacity(Capacity::bytes(data.len()).unwrap()).unwrap().as_u64()
}

fn put(e: &mut Env, outs: &[(CellOutput, Vec<u8>)], h: &HeaderView) -> Vec<OutPoint> {
    e.ctx.insert_header(h.clone());
    outs.iter()
        .map(|(o, d)| {
            let op = e.ctx.create_cell(o.clone(), Bytes::from(d.clone()));
            e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
            op
        })
        .collect()
}

fn commit_act(side: u8, hash: [u8; 32]) -> Vec<u8> {
    let mut v = vec![ACT_COMMIT, side];
    v.extend_from_slice(&hash);
    v
}

// ------------------------------------------------------------------ the duel world

struct W {
    e: Env,
    duel_op: OutPoint,
}

fn world() -> W {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    W { e, duel_op }
}

/// An offer on chain: its cell, its stake, its data and its type.
struct Offer {
    op: OutPoint,
    stake: OutPoint,
    duel: Duel,
    ty: Script,
}

impl W {
    fn dtype(&mut self, first: &OutPoint) -> Script {
        let mut args = self.e.run_code_hash.to_vec();
        args.extend_from_slice(&self.e.config.run_args());
        args.extend_from_slice(first.as_slice());
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, args)
    }
    /// The duel cell's own lock: the duel code with 32 zero bytes of args, under `ht`.
    fn zero_as(&mut self, ht: ScriptHashType) -> Script {
        script(&mut self.e, &self.duel_op.clone(), ht, vec![0; 32])
    }
    fn zero(&mut self) -> Script {
        self.zero_as(ScriptHashType::Data2)
    }
    fn slock(&mut self, owner: &[u8; 32], duel: &Script) -> Script {
        let mut args = owner.to_vec();
        args.extend_from_slice(&lh(duel));
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, args)
    }
    /// A stake cell holding exactly what it occupies (what the page builds: CCC sizes it).
    fn stake_out(&mut self, owner: &[u8; 32], ty: &Script, token: u8) -> (CellOutput, Vec<u8>) {
        let l = self.slock(owner, ty);
        let tt = self.e.token_type(token);
        let need = occupied(&cell_with(0, &l, Some(tt.clone())), &amount(1));
        (cell_with(need, &l, Some(tt)), amount(1))
    }
    fn duel_out(&mut self, cap: u64, ty: &Script, d: &Duel) -> (CellOutput, Vec<u8>) {
        let z = self.zero();
        (cell_with(cap, &z, Some(ty.clone())), d.encode())
    }

    /// A (under `a`) offers to anyone: stakes one L6, asks for one L4. The duel cell holds `cap`.
    fn offer(&mut self, a: &Script, cap: u64) -> Offer {
        let stake = self.e.token_cell(a, 5, 1);
        let ty = self.dtype(&stake);
        let duel = Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [Side { lock_hash: lh(a), token: 5, amount: 1, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
            ..Default::default()
        };
        let outs = vec![self.duel_out(cap, &ty, &duel), self.stake_out(&lh(a), &ty, 5)];
        let t = T { inputs: vec![(stake, 0)], outputs: outs.clone(), ..Default::default() };
        verify(&mut self.e, &t).expect("offer");
        let ops = put(&mut self.e, &outs, &header(10));
        Offer { op: ops[0].clone(), stake: ops[1].clone(), duel, ty }
    }

    /// The accept transaction for side B = `b_hash`, with `inputs` after the offer cell.
    fn accept_tx(&mut self, o: &Offer, b_hash: [u8; 32], inputs: Vec<OutPoint>, cap: u64) -> (T, Duel) {
        let m = o.duel.accepted_by(b_hash, vec![]);
        let ty = o.ty.clone();
        let outs = vec![self.duel_out(cap, &ty, &m), self.stake_out(&b_hash, &ty, 3)];
        let mut ins = vec![(o.op.clone(), 0)];
        ins.extend(inputs.into_iter().map(|i| (i, 0)));
        (T { inputs: ins, outputs: outs, ..Default::default() }, m)
    }

    /// Puts an accepted match on chain in block 20; returns (match cell, B's stake, block, match
    /// data with its origin as the first step records it).
    fn put_match(&mut self, t: &T, m: &Duel) -> (OutPoint, OutPoint, HeaderView, Duel) {
        let h = header(20);
        let ops = put(&mut self.e, &t.outputs, &h);
        let mut m = m.clone();
        m.origin_set = true;
        m.origin_block = hash32(h.hash().as_slice());
        m.origin_out_point = bytes36(ops[0].as_slice());
        m.origin_ms = h.timestamp();
        (ops[0].clone(), ops[1].clone(), h, m)
    }

    /// One match → match step, with a plain cell of `signer` in it if given.
    fn step(&mut self, cap: u64, ty: &Script, m_op: &OutPoint, next: &Duel, act: Vec<u8>, signer: Option<&Script>, h: Option<&HeaderView>) -> T {
        let mut inputs = vec![(m_op.clone(), 0)];
        if let Some(s) = signer {
            let c = self.e.create(100 * CKB, s, None, vec![]);
            inputs.push((c, 0));
        }
        T { inputs, outputs: vec![self.duel_out(cap, ty, next)], witness0: Some(act), header_deps: h.into_iter().cloned().collect() }
    }
    fn go(&mut self, t: &T, n: u64) -> OutPoint {
        verify(&mut self.e, t).expect("step");
        put(&mut self.e, &t.outputs, &header(n))[0].clone()
    }
}

// ================================================================== the zero lock as a side

/// VULN (griefing, permanent lock): the lock-args limit of round 4 lets through the duel cell's own
/// zero lock (32 bytes of args). In an accept, the duel cell itself is an input under that lock,
/// so `signed_with_small_lock(zero lock hash)` finds it: a stranger accepts any open offer as
/// "side B = the duel's zero lock", with no signature, staking B's tokens from its own cells.
/// From then on:
/// - anyone can commit for B (the duel cell is B's "signature" in every step), so the stranger
///   plays B's side, having seen the seed;
/// - a resolve that owes B anything (B wins, a tie, nobody revealed) must pay a cell under the
///   zero lock, which `stakes(Output)` refuses (65: a zero-lock cell not of this duel), and
///   leaving it out is refused too (73). Only "A strictly wins" can ever resolve.
///
/// So A's stake and deposit are frozen for good unless A out-plays the stranger, who also sees
/// A's reveal before deciding to reveal B's tape (to freeze on a tie or a B win). The stranger's
/// own stake is frozen with it. The rule meant "a side can always be paid back"; the zero lock
/// cannot be paid at all.
#[test]
fn duel_zero_lock_accepter_is_refused() {
    // Found in round 5, fixed: the duel cell's own zero lock is an input of every accept, so as B it
    // "signed" with no key, and B could never be paid back (any other cell under that lock is
    // refused), freezing A's stake and deposit. A side whose lock runs the duel code is refused (78).
    let mut w = world();
    let a = w.e.player(1);
    let thief = w.e.other_lock(9);
    let z = w.zero();
    let o = w.offer(&a, DUEL_CAP);
    let bt = w.e.token_cell(&thief, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&z), vec![bt], DUEL_CAP);
    assert_one_of(verify(&mut w.e, &t), &[78]);
}

/// The zero lock under hash type data1 (same code, another VM) also passes the limit, as B: its
/// input unlocks in any transaction that spends a duel cell, and stake accounting reads only data2
/// cells, so it is not counted. Unlike the data2 zero lock it can be paid: a resolve paying it
/// verifies, and anyone can then sweep that payout next to any other duel's step. That only
/// hurts whoever chose it as their side (the same class as V5: a lock anyone can unlock); A's
/// resolve is never blocked.
#[test]
fn duel_data1_zero_lock_accepter_is_refused() {
    // The zero lock under hash type data1 (a lock anyone can unlock next to any duel step) is a lock
    // of the duel code too: refused as a side (78).
    let mut w = world();
    let a = w.e.player(1);
    let thief = w.e.other_lock(9);
    let z1 = w.zero_as(ScriptHashType::Data1);
    let o = w.offer(&a, DUEL_CAP);
    let mine = w.e.create(100 * CKB, &z1, None, vec![]);
    let bt = w.e.token_cell(&thief, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&z1), vec![mine, bt], DUEL_CAP);
    assert_one_of(verify(&mut w.e, &t), &[78]);
}

/// The zero lock cannot be the offerer: no duel cell is spent in an offer, so no input under the
/// zero lock can unlock (75), and the new duel's type refuses a zero-lock input that is not itself (65).
#[test]
fn duel_zero_lock_cannot_offer() {
    let mut w = world();
    let z = w.zero();
    let zc = w.e.create(600 * CKB, &z, None, vec![]);
    let p1 = w.e.player(1);
    let stake = w.e.token_cell(&p1, 5, 1);
    let ty = w.dtype(&stake);
    let d = Duel {
        matched: false,
        rules_version: RULES_VERSION,
        commit_window: 3600,
        reveal_window: 3600,
        sides: [Side { lock_hash: lh(&z), token: 5, amount: 1, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
        ..Default::default()
    };
    let outs = vec![w.duel_out(DUEL_CAP, &ty, &d), w.stake_out(&lh(&z), &ty, 5)];
    let t = T { inputs: vec![(stake, 0), (zc, 0)], outputs: outs, ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[65, 75]);
}

// ================================================================== the limit itself

/// What the limit reads, and locks of the game's own scripts as side B. All refused:
/// - 65 bytes of args (one over): 77; a 64-byte look-alike of the same code next to the fat lock
///   changes nothing (the check reads the input whose lock hash is B's; a hash fixes the args);
///   the look-alike without the fat lock: B has not signed (63);
/// - B = the mint lock of a card (66 bytes of args, keyless in owner mode): 77;
/// - B = a stake lock of this very duel (64 bytes, unlocks whenever the duel cell is spent): its
///   input is a stake, and an accept spends none (65/66).
#[test]
fn duel_lock_limit_has_no_side_door() {
    let mut w = world();
    let a = w.e.player(1);
    let o = w.offer(&a, DUEL_CAP);
    let fat = w.e.player(2).as_builder().args(vec![0xb0u8; 65].pack()).build();
    let thin = w.e.player(2).as_builder().args(vec![0xb0u8; 64].pack()).build();
    let thin_c = w.e.create(100 * CKB, &thin, None, vec![]);
    let bt = w.e.token_cell(&fat, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&fat), vec![thin_c.clone(), bt], DUEL_CAP);
    assert_one_of(verify(&mut w.e, &t), &[77]);
    let bt = w.e.token_cell(&thin, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&fat), vec![thin_c, bt], DUEL_CAP);
    assert_one_of(verify(&mut w.e, &t), &[63]);
    // The mint lock of card L1 as B (66 bytes of args; the mint cell is given back, so the mint
    // lock itself passes: nothing is owed and no L1 is spent).
    let mint = w.e.mint_lock(0);
    assert_eq!(mint_lock_args(&w.e.run_code_hash, &w.e.config.xudt_code_hash, DATA1, 0).len(), 66);
    let mc = w.e.create(150 * CKB, &mint, None, vec![]);
    let thief = w.e.other_lock(9);
    let bt = w.e.token_cell(&thief, 3, 1);
    let (mut t, _) = w.accept_tx(&o, lh(&mint), vec![mc, bt], DUEL_CAP);
    t.outputs.push((cell_with(150 * CKB, &mint, None), vec![]));
    assert_one_of(verify(&mut w.e, &t), &[37, 77]);
    // A stake lock of this duel as B.
    let ty = o.ty.clone();
    let other = w.e.other_lock(7);
    let sl = w.slock(&lh(&other), &ty);
    let tt = w.e.token_type(3);
    let sc = w.e.create(200 * CKB, &sl, Some(&tt), amount(0));
    let bt = w.e.token_cell(&thief, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&sl), vec![sc, bt], DUEL_CAP);
    // A stake lock of this duel runs the duel code: refused as a side (78), or by the stake rules.
    assert_one_of(verify(&mut w.e, &t), &[65, 66, 78]);
    // Control: the 64-byte lock accepts.
    let bt = w.e.token_cell(&thin, 3, 1);
    let (t, _) = w.accept_tx(&o, lh(&thin), vec![bt], DUEL_CAP);
    verify(&mut w.e, &t).expect("64 bytes of args");
}

/// The limit is checked only on offer and accept. A side under a 64-byte lock still cancels,
/// commits and is paid on a tie by a resolve whose cells hold exactly what they occupy, with the
/// page's fee taken from A's deposit: the 77 check breaks no honest step.
#[test]
fn duel_64_byte_sides_cancel_commit_and_get_paid_back() {
    let mut w = world();
    let a = w.e.player(1).as_builder().args(vec![0xa1u8; 64].pack()).build();
    let b = w.e.player(2).as_builder().args(vec![0xb1u8; 64].pack()).build();
    // Cancel.
    let o = w.offer(&a, DUEL_CAP);
    let own = w.e.create(100 * CKB, &a, None, vec![]);
    let tt = w.e.token_type(5);
    let t = T {
        inputs: vec![(o.op.clone(), 0), (o.stake.clone(), 0), (own, 0)],
        outputs: vec![(cell_with(200 * CKB, &a, Some(tt)), amount(1)), (cell_with(100 * CKB, &a, None), vec![])],
        ..Default::default()
    };
    verify(&mut w.e, &t).expect("cancel");
    // Accept, A commits, nobody reveals: each side gets its stake back in a cell of exactly its size.
    let o = w.offer(&a, DUEL_CAP);
    let ty = o.ty.clone();
    let bt = w.e.token_cell(&b, 3, 1);
    let (t, m) = w.accept_tx(&o, lh(&b), vec![bt], DUEL_CAP);
    verify(&mut w.e, &t).expect("accept");
    let b_stake_cap: u64 = t.outputs[1].0.capacity().unpack();
    let (m_op, b_stake, h, m) = w.put_match(&t, &m);
    let mut m1 = m.clone();
    m1.entries[0].commit = [5; 32];
    let t = w.step(DUEL_CAP, &ty, &m_op, &m1, commit_act(0, [5; 32]), Some(&a), Some(&h));
    let op1 = w.go(&t, 21);
    let late = ABS_TS | (m.reveal_deadline() + 1);
    let back = |w: &mut W, who: &Script, token: u8| {
        let tt = w.e.token_type(token);
        let need = occupied(&cell_with(0, who, Some(tt.clone())), &amount(1));
        (cell_with(need, who, Some(tt)), amount(1))
    };
    let (ba, bb) = (back(&mut w, &a, 5), back(&mut w, &b, 3));
    assert!(Unpack::<u64>::unpack(&bb.0.capacity()) <= b_stake_cap, "B's payout fits in B's stake");
    let outs = vec![ba, bb, (cell_with(DUEL_CAP - RESOLVE_FEE, &a, None), vec![])];
    let t = T { inputs: vec![(op1, late), (o.stake, 0), (b_stake, 0)], outputs: outs, ..Default::default() };
    verify(&mut w.e, &t).expect("a no-show tie pays both 64-byte sides back");
}

// ================================================================== capacity in the honest flow

/// VULN (economic, honest flow): the page sizes each duel cell with CCC's default, its occupied
/// capacity. The offer cell holds 116 bytes of data (355 CKB), the match 288 (527 CKB), and an
/// accept may only grow the cell (76 otherwise). So the accepter pays 172 CKB into the duel cell,
/// and the resolve gives the whole cell to A, "A's deposit", whoever wins. Every accepted duel moves
/// 172 CKB from B to A; the duel page tells the offerer it pays a deposit of about 490 CKB, and B
/// nothing of this. The script cannot tell who funded the cell.
#[test]
fn duel_accept_keeps_the_cells_capacity() {
    // Found in round 5, fixed: an offer cell sized for the offer data (355 CKB) grew to the match's
    // 527 CKB at accept, out of B's CKB, and the resolve paid it all to A. An accept must keep the
    // duel cell's capacity exactly (79): the offer is sized for the match (the page does so).
    let mut w = world();
    let (a, b) = (w.e.player(1), w.e.player(2));
    let z = w.zero();
    let probe_ty = w.dtype(&OutPoint::default());
    let probe = cell_with(0, &z, Some(probe_ty));
    let offer_cap = occupied(&probe, &[0; OFFER_LEN]);
    let match_cap = occupied(&probe, &[0; MATCH_LEN]);
    assert_eq!((offer_cap, match_cap), (355 * CKB, 527 * CKB));
    let small = w.offer(&a, offer_cap);
    let bt = w.e.token_cell(&b, 3, 1);
    let (t, _) = w.accept_tx(&small, lh(&b), vec![bt], match_cap);
    assert_one_of(verify(&mut w.e, &t), &[79]);
    // Control: an offer sized for the match is accepted at the same capacity.
    let a2 = w.e.player(3);
    let sized = w.offer(&a2, match_cap);
    let bt = w.e.token_cell(&b, 3, 1);
    let (t, _) = w.accept_tx(&sized, lh(&b), vec![bt], match_cap);
    verify(&mut w.e, &t).expect("accept keeping the match-sized cell");
}

// ================================================================== cross-script

/// A card bought from an offer cell in the accept transaction itself is not "held": the duel looks
/// for an input under B's own lock holding the card, and the offer cell is under the offer lock (64).
#[test]
fn duel_accept_cannot_bring_a_card_it_buys_in_the_same_transaction() {
    let mut w = world();
    let a = w.e.player(1);
    let b = w.e.player(2);
    let seller = w.e.player(5);
    let o = w.offer(&a, DUEL_CAP);
    // An offer cell selling L2 (token 1) for 1 coin, under embers-offer.
    let offer_op = w.e.ctx.deploy_cell(read(OFFER_BIN));
    let coin = w.e.token_type(6);
    let mut oargs = lh(&seller).to_vec();
    oargs.extend_from_slice(&lh(&coin));
    oargs.extend_from_slice(&1u128.to_le_bytes());
    oargs.extend_from_slice(&(150 * CKB).to_le_bytes());
    let olock = script(&mut w.e, &offer_op, ScriptHashType::Data2, oargs);
    let card = w.e.token_type(1);
    let listing = w.e.create(300 * CKB, &olock, Some(&card), amount(1));
    let bt = w.e.token_cell(&b, 3, 1);
    let shards = w.e.token_cell(&b, 6, 1);
    let m = o.duel.accepted_by(lh(&b), vec![1]);
    let ty = o.ty.clone();
    let mut t = T { inputs: vec![(o.op.clone(), 0), (listing, 0), (bt, 0), (shards, 0)], ..Default::default() };
    t.outputs = vec![w.duel_out(DUEL_CAP, &ty, &m), (cell_with(300 * CKB, &seller, Some(coin)), amount(1)), w.stake_out(&lh(&b), &ty, 3)];
    t.outputs.push((cell_with(200 * CKB, &b, Some(card)), amount(1)));
    assert_one_of(verify(&mut w.e, &t), &[64]);
}
