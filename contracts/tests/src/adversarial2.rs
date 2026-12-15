//! Adversarial tests, second round: hash types and script roles (a script's hash is the same as
//! a lock and as a type), cells made outside the scripts' own transactions, locks that anyone can
//! unlock, and transactions that combine several scripts.
//!
//! A refused attack asserts the script's error code. An attack that verifies is
//! `#[ignore = "VULN: ..."]` or, for a case handled outside the scripts, `#[ignore = "KNOWN: ..."]` (run with `cargo test --release -- --ignored`). Tests named `note_...`
//! show behaviour that verifies but takes nothing from anyone who did not cause it.
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::cells::{payout, ResultCell};
use embers_core::content::RULES_VERSION;
use embers_core::duel::{Duel, Side, ACT_COMMIT};
use embers_core::Status;

use crate::tests::*;

const CKB: u64 = 100_000_000;
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";
const ACP_BIN: &str = "deps/anyone_can_pay";

const RESULT_CAP: u64 = 500 * CKB;
const TOKEN_CAP: u64 = 200 * CKB;
const MINT_CAP: u64 = 150 * CKB;
const OFFER_CAP: u64 = 300 * CKB;
const ALLOWANCE: u64 = 160 * CKB;
const DUEL_CAP: u64 = 1_000 * CKB;
const STAKE_CAP: u64 = 200 * CKB;
const ABS_TS: u64 = 0x4000_0000_0000_0000;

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

impl T {
    fn i(mut self, op: &OutPoint) -> Self {
        self.inputs.push((op.clone(), 0));
        self
    }
    fn o(mut self, out: CellOutput, data: Vec<u8>) -> Self {
        self.outputs.push((out, data));
        self
    }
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

fn script(e: &mut Env, op: &OutPoint, ht: ScriptHashType, args: Vec<u8>) -> Script {
    e.ctx.build_script_with_hash_type(op, ht, args.into()).unwrap()
}

fn cell_with(cap: u64, lock: &Script, ty: Option<Script>) -> CellOutput {
    CellOutput::new_builder().capacity(cap).lock(lock.clone()).type_(ty).build()
}

#[track_caller]
fn assert_one_of(r: Result<u64, ckb_testtool::ckb_error::Error>, codes: &[i8]) {
    let err = r.expect_err("expected a script to fail").to_string();
    assert!(codes.iter().any(|c| err.contains(&format!("error code {c} "))), "wanted one of {codes:?}, got: {err}");
}

/// A result cell for `player`, under `lock` (data as the close would write it).
fn result_under(e: &mut Env, player: &[u8; 32], lock: &Script, status: Status, fights: u8, seed: [u8; 32]) -> (OutPoint, ResultCell) {
    let run = embers_core::RunCell { rules_version: RULES_VERSION, player_lock_hash: *player, loadout: vec![] };
    let r = embers_core::RunResult { status, fights_passed: fights, embers: 10, debt: 0, total_settlement: 1, state_hash: [7; 32], best_play: 0, best_hand: 0 };
    let data = run.result_data(&[9; 36], &seed, &r, &[1; 32]);
    let ty = e.run_type.clone();
    let op = e.create(RESULT_CAP, lock, Some(&ty), data.clone());
    (op, ResultCell::decode(&data).unwrap())
}

/// A paying result of `player` under its keyless result lock: (out point, token, amount).
fn keyless_result(e: &mut Env, player: &Script) -> (OutPoint, u8, u128) {
    let lock = e.result_lock(player);
    let (op, cell) = result_under(e, &lh(player), &lock, Status::Cleared, 9, seed_for(2));
    let (t, n) = payout(&cell).unwrap();
    (op, t, n)
}

/// The honest keyless claim: mint in and back, the token and the change to the player.
fn keyless_claim(e: &mut Env, player: &Script, result: &OutPoint, token: u8, n: u128) -> T {
    let mint_lock = e.mint_lock(token);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let ty = e.token_type(token);
    T::default()
        .i(&mint)
        .i(result)
        .o(e.cell(MINT_CAP, &mint_lock, None), vec![])
        .o(e.cell(TOKEN_CAP, player, Some(&ty)), amount(n))
        .o(e.cell(RESULT_CAP - TOKEN_CAP - 100_000, player, None), vec![])
}

// ================================================================== duel helpers

struct W {
    e: Env,
    duel_op: OutPoint,
    a: Script,
    b: Script,
    c: Script,
}

fn dworld() -> W {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    let (a, b, c) = (e.player(1), e.player(2), e.player(3));
    W { e, duel_op, a, b, c }
}

impl W {
    /// The duel type of the duel whose offer spent `first` first, under hash type `ht`.
    fn dtype(&mut self, first: &OutPoint, ht: ScriptHashType) -> Script {
        let mut args = self.e.run_code_hash.to_vec();
        args.extend_from_slice(&self.e.config.run_args());
        args.extend_from_slice(first.as_slice());
        script(&mut self.e, &self.duel_op.clone(), ht, args)
    }
    fn zero(&mut self) -> Script {
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, vec![0; 32])
    }
    fn slock(&mut self, owner: &[u8; 32], duel: &Script, ht: ScriptHashType) -> Script {
        let mut args = owner.to_vec();
        args.extend_from_slice(&lh(duel));
        script(&mut self.e, &self.duel_op.clone(), ht, args)
    }
    fn offer(&self, a: &[u8; 32]) -> Duel {
        Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [Side { lock_hash: *a, token: 5, amount: 1, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
            ..Default::default()
        }
    }
    fn duel_out(&mut self, ty: &Script, d: &Duel, cap: u64) -> (CellOutput, Vec<u8>) {
        let z = self.zero();
        (cell_with(cap, &z, Some(ty.clone())), d.encode())
    }
    fn stake_out(&mut self, owner: &[u8; 32], ty: &Script, token: u8, n: u128, ht: ScriptHashType) -> (CellOutput, Vec<u8>) {
        let l = self.slock(owner, ty, ht);
        let tt = self.e.token_type(token);
        (cell_with(STAKE_CAP, &l, Some(tt)), amount(n))
    }
    fn token_out(&mut self, owner: &Script, token: u8, n: u128, cap: u64) -> (CellOutput, Vec<u8>) {
        let tt = self.e.token_type(token);
        (cell_with(cap, owner, Some(tt)), amount(n))
    }
    fn put(&mut self, outs: &[(CellOutput, Vec<u8>)], h: &HeaderView) -> Vec<OutPoint> {
        self.e.ctx.insert_header(h.clone());
        outs.iter()
            .map(|(o, d)| {
                let op = self.e.ctx.create_cell(o.clone(), Bytes::from(d.clone()));
                self.e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
                op
            })
            .collect()
    }

    /// A's honest offer (verified), then B's honest accept (verified): the match, its type, both
    /// stakes, the match's block, and the since that passes its reveal deadline.
    fn matched(&mut self) -> (OutPoint, Script, Duel, [OutPoint; 2], HeaderView, u64) {
        let (a, b) = (self.a.clone(), self.b.clone());
        let tokens = self.e.token_cell(&a, 5, 1);
        let ty = self.dtype(&tokens, ScriptHashType::Data2);
        let offer = self.offer(&lh(&a));
        let outs = vec![self.duel_out(&ty, &offer, DUEL_CAP), self.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2)];
        let t = T { inputs: vec![(tokens, 0)], outputs: outs.clone(), ..Default::default() };
        verify(&mut self.e, &t).expect("offer");
        let ops = self.put(&outs, &header(10));

        let m = offer.accepted_by(lh(&b), vec![]);
        let bt = self.e.token_cell(&b, 3, 1);
        let outs = vec![self.duel_out(&ty, &m, DUEL_CAP), self.stake_out(&lh(&b), &ty, 3, 1, ScriptHashType::Data2)];
        let t = T { inputs: vec![(ops[0].clone(), 0), (bt, 0)], outputs: outs.clone(), ..Default::default() };
        verify(&mut self.e, &t).expect("accept");
        let h = header(20);
        let mops = self.put(&outs, &h);
        let deadline = h.timestamp() / 1000 + m.commit_window as u64 + m.reveal_window as u64;
        (mops[0].clone(), ty, m, [ops[1].clone(), mops[1].clone()], h, ABS_TS | deadline)
    }

    /// The honest refund of a match nobody played.
    fn refund(&mut self) -> Vec<(CellOutput, Vec<u8>)> {
        let (a, b) = (self.a.clone(), self.b.clone());
        vec![self.token_out(&a, 5, 1, STAKE_CAP), self.token_out(&b, 3, 1, STAKE_CAP), (cell_with(DUEL_CAP, &a, None), vec![])]
    }
}

fn commit_act(side: u8, hash: [u8; 32]) -> Vec<u8> {
    let mut v = vec![ACT_COMMIT, side];
    v.extend_from_slice(&hash);
    v
}

// ================================================================== duel: locks anyone can unlock

/// VULN (conditional on the player's lock, like the KNOWN offer case): `signed()` in embers-duel
/// trusts any input under a side's lock to mean that side signed. With A under the anyone-can-pay
/// lock, anyone puts one of A's ACP cells through the transaction and gives it back: A "cancels",
/// and the cancel path does not say where A's stake goes, so the thief takes it. The page's duel
/// builders have no `anyoneCanUnlock` check (only the offer listing has one).
#[test]
#[ignore = "KNOWN (conditional on the side's lock): a duel side under anyone-can-pay has its offer cancelled by anyone, who takes the stake and the deposit; the page refuses wallets whose lock anyone can unlock"]
fn duel_acp_offerer_is_cancelled_and_robbed_by_anyone() {
    let mut w = dworld();
    let acp_op = w.e.ctx.deploy_cell(read(ACP_BIN));
    let a = script(&mut w.e, &acp_op, ScriptHashType::Data1, vec![0x5a; 20]);
    let first = w.e.create(100 * CKB, &a, None, vec![]);
    let ty = w.dtype(&first, ScriptHashType::Data2);
    let offer = w.offer(&lh(&a));
    let outs = vec![w.duel_out(&ty, &offer, DUEL_CAP), w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2)];
    let ops = w.put(&outs, &header(10));
    let a_cell = w.e.create(100 * CKB, &a, None, vec![]);
    let thief = w.c.clone();
    let t = T::default()
        .i(&ops[0])
        .i(&ops[1])
        .i(&a_cell)
        .o(cell_with(STAKE_CAP, &thief, Some(w.e.token_type(5))), amount(1))
        .o(cell_with(DUEL_CAP, &thief, None), vec![])
        .o(cell_with(100 * CKB, &a, None), vec![]);
    verify(&mut w.e, &t).expect("A's offer cancelled and its stake and deposit taken, without A");
}

/// VULN (conditional on the player's lock): with A under anyone-can-pay, B commits a garbage hash
/// for A. A can then never reveal (no tape matches), so B takes both stakes once B reveals.
#[test]
#[ignore = "KNOWN (conditional on the side's lock): the opponent commits for a side under anyone-can-pay, which then can never reveal and loses its stake; the page refuses wallets whose lock anyone can unlock"]
fn duel_acp_side_has_its_commit_forged() {
    let mut w = dworld();
    let acp_op = w.e.ctx.deploy_cell(read(ACP_BIN));
    let a = script(&mut w.e, &acp_op, ScriptHashType::Data1, vec![0x5a; 20]);
    let b = w.b.clone();
    let first = w.e.create(100 * CKB, &a, None, vec![]);
    let ty = w.dtype(&first, ScriptHashType::Data2);
    let m = w.offer(&lh(&a)).accepted_by(lh(&b), vec![]);
    let h = header(20);
    let out = w.duel_out(&ty, &m, DUEL_CAP);
    let m_op = w.put(&[out], &h)[0].clone();
    let mut next = m.clone();
    next.origin_set = true;
    next.origin_block = hash32(h.hash().as_slice());
    next.origin_out_point = bytes36(m_op.as_slice());
    next.origin_ms = h.timestamp();
    next.entries[0].commit = [0x66; 32];
    let a_cell = w.e.create(100 * CKB, &a, None, vec![]);
    let t = T { witness0: Some(commit_act(0, [0x66; 32])), header_deps: vec![h], ..Default::default() }
        .i(&m_op)
        .i(&a_cell)
        .o(w.duel_out(&ty, &next, DUEL_CAP).0, next.encode())
        .o(cell_with(100 * CKB, &a, None), vec![]);
    verify(&mut w.e, &t).expect("B committed garbage in A's name");
}

// ================================================================== duel: hash types and roles

#[test]
fn duel_offer_staked_under_a_data1_stake_lock_is_not_counted() {
    let mut w = dworld();
    let a = w.a.clone();
    let tokens = w.e.token_cell(&a, 5, 1);
    let ty = w.dtype(&tokens, ScriptHashType::Data2);
    let offer = w.offer(&lh(&a));
    let t = T {
        inputs: vec![(tokens, 0)],
        outputs: vec![w.duel_out(&ty, &offer, DUEL_CAP), w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data1)],
        ..Default::default()
    };
    assert_code(verify(&mut w.e, &t), 66);
}

#[test]
fn duel_resolve_refuses_a_data1_locked_cell_naming_the_duel() {
    let mut w = dworld();
    let (m_op, ty, _, stakes, h, since) = w.matched();
    let a = w.a.clone();
    // Someone's cell under the data1 form of the stake lock: its own lock passes (the duel is
    // spent), but the resolve counts only data2 duel locks, so it is a foreign input.
    let l = w.slock(&lh(&a), &ty, ScriptHashType::Data1);
    let extra = w.e.create(300 * CKB, &l, None, vec![]);
    let mut outs = w.refund();
    outs.push((cell_with(300 * CKB, &w.c.clone(), None), vec![]));
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (extra, 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 61);
}

/// A script's hash is the same as a lock and as a type. A cell whose *lock* is the duel's type
/// script has a lock hash equal to the duel's type hash; it is neither the duel nor a stake.
#[test]
fn duel_type_script_used_as_a_lock_is_refused() {
    let mut w = dworld();
    let (m_op, ty, _, stakes, h, since) = w.matched();
    let x = w.e.create(300 * CKB, &ty, None, vec![]);
    let mut outs = w.refund();
    outs.push((cell_with(300 * CKB, &w.c.clone(), None), vec![]));
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (x.clone(), 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[61, 62, 65]);
    // Nor does such a cell stand in for the duel, to move a stake.
    let c = w.c.clone();
    let t = T::default().i(&x).i(&stakes[0]).o(cell_with(STAKE_CAP, &c, Some(w.e.token_type(5))), amount(1)).o(cell_with(300 * CKB, &c, None), vec![]);
    assert_one_of(verify(&mut w.e, &t), &[62, 65, 75]);
}

#[test]
fn duel_commit_signed_by_a_cell_whose_type_hash_is_the_sides_lock_hash_is_refused() {
    let mut w = dworld();
    let (m_op, ty, m, _, h, _) = w.matched();
    let (a, c) = (w.a.clone(), w.c.clone());
    let mut next = m.clone();
    next.origin_set = true;
    next.origin_block = hash32(h.hash().as_slice());
    next.origin_out_point = bytes36(m_op.as_slice());
    next.origin_ms = h.timestamp();
    next.entries[0].commit = [0x66; 32];
    // C's cell carries A's lock script as its *type*: same hash, but not an input under A's lock.
    let fake = w.e.create(100 * CKB, &c, Some(&a), vec![]);
    let t = T { witness0: Some(commit_act(0, [0x66; 32])), header_deps: vec![h], ..Default::default() }
        .i(&m_op)
        .i(&fake)
        .o(w.duel_out(&ty, &next, DUEL_CAP).0, next.encode())
        .o(cell_with(100 * CKB, &c, Some(a)), vec![]);
    assert_code(verify(&mut w.e, &t), 63);
}

/// A data1 duel type runs the same binary, but the stake and zero locks look only for a data2
/// duel cell: its cell can never move again. Only its creator's own CKB and stake are stuck; an
/// accept is refused, so no second player is drawn in.
#[test]
fn duel_of_hash_type_data1_cannot_be_accepted() {
    let mut w = dworld();
    let (a, b) = (w.a.clone(), w.b.clone());
    let tokens = w.e.token_cell(&a, 5, 1);
    let ty = w.dtype(&tokens, ScriptHashType::Data1);
    let offer = w.offer(&lh(&a));
    let outs = vec![w.duel_out(&ty, &offer, DUEL_CAP), w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2)];
    let t = T { inputs: vec![(tokens, 0)], outputs: outs.clone(), ..Default::default() };
    verify(&mut w.e, &t).expect("A's data1 offer is created");
    let ops = w.put(&outs, &header(10));
    let m = offer.accepted_by(lh(&b), vec![]);
    let bt = w.e.token_cell(&b, 3, 1);
    let t = T {
        inputs: vec![(ops[0].clone(), 0), (bt, 0)],
        outputs: vec![w.duel_out(&ty, &m, DUEL_CAP), w.stake_out(&lh(&b), &ty, 3, 1, ScriptHashType::Data2)],
        ..Default::default()
    };
    assert_code(verify(&mut w.e, &t), 75);
}

// ================================================================== duel: cells made outside the duel

#[test]
fn duel_resolve_cannot_create_new_stakes() {
    let mut w = dworld();
    let (m_op, ty, _, stakes, h, since) = w.matched();
    let a = w.a.clone();
    let mut outs = w.refund();
    // A's refund parked in a new "stake" of this duel, which nothing could ever move again.
    outs[0] = w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2);
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 66);
}

#[test]
fn duel_deadlines_need_an_absolute_timestamp_since() {
    let mut w = dworld();
    let (m_op, _, _, stakes, h, since) = w.matched();
    let value = since & 0x00ff_ffff_ffff_ffff;
    for flags in [0xc000_0000_0000_0000u64, 0x2000_0000_0000_0000, 0xa000_0000_0000_0000, 0x4100_0000_0000_0000] {
        let outs = w.refund();
        let t = T { inputs: vec![(m_op.clone(), flags | value), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h.clone()], ..Default::default() };
        assert_code(verify(&mut w.e, &t), 70);
    }
    let outs = w.refund();
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    verify(&mut w.e, &t).expect("the honest refund");
}

#[test]
fn duel_accept_cannot_take_the_deposit() {
    let mut w = dworld();
    let (a, b) = (w.a.clone(), w.b.clone());
    let tokens = w.e.token_cell(&a, 5, 1);
    let ty = w.dtype(&tokens, ScriptHashType::Data2);
    let offer = w.offer(&lh(&a));
    let outs = vec![w.duel_out(&ty, &offer, DUEL_CAP), w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2)];
    let ops = w.put(&outs, &header(10));
    let m = offer.accepted_by(lh(&b), vec![]);
    let bt = w.e.token_cell(&b, 3, 1);
    let t = T {
        inputs: vec![(ops[0].clone(), 0), (bt, 0)],
        outputs: vec![w.duel_out(&ty, &m, DUEL_CAP - 500 * CKB), w.stake_out(&lh(&b), &ty, 3, 1, ScriptHashType::Data2), (cell_with(500 * CKB, &b, None), vec![])],
        ..Default::default()
    };
    assert_code(verify(&mut w.e, &t), 76);
}

#[test]
fn duel_stake_cannot_be_minted_straight_from_a_reward() {
    // B's own result (under B's lock) pays one L4; B mints it straight into the stake of the accept.
    let mut w = dworld();
    let (a, b) = (w.a.clone(), w.b.clone());
    let tokens = w.e.token_cell(&a, 5, 1);
    let ty = w.dtype(&tokens, ScriptHashType::Data2);
    let offer = w.offer(&lh(&a));
    let outs = vec![w.duel_out(&ty, &offer, DUEL_CAP), w.stake_out(&lh(&b), &ty, 5, 1, ScriptHashType::Data2)];
    let ops = w.put(&outs, &header(10));
    let (r, cell) = result_under(&mut w.e, &lh(&b), &b, Status::Cleared, 9, seed_for(3));
    assert_eq!(payout(&cell), Some((3, 1)));
    let mint_lock = w.e.mint_lock(3);
    let mint = w.e.create(MINT_CAP, &mint_lock, None, vec![]);
    let m = offer.accepted_by(lh(&b), vec![]);
    let t = T {
        inputs: vec![(ops[0].clone(), 0), (r, 0), (mint, 0)],
        outputs: vec![w.duel_out(&ty, &m, DUEL_CAP), w.stake_out(&lh(&b), &ty, 3, 1, ScriptHashType::Data2), (cell_with(MINT_CAP, &mint_lock, None), vec![])],
        ..Default::default()
    };
    // The reward is owed to B's lock, not to a stake lock.
    assert_code(verify(&mut w.e, &t), 34);
}

/// Anyone can make a zero-amount "stake" of a live duel (xUDT accepts an amount of 0). A resolve
/// may include it: the stake sums do not change, and its capacity goes to the side it names (or
/// the winner). It only gives away its maker's own CKB.
#[test]
fn note_duel_zero_amount_stake_by_a_third_party_is_a_gift() {
    let mut w = dworld();
    let (m_op, ty, _, stakes, h, since) = w.matched();
    let (a, c) = (w.a.clone(), w.c.clone());
    let funds = w.e.create(400 * CKB, &c, None, vec![]);
    let junk = w.stake_out(&lh(&a), &ty, 5, 0, ScriptHashType::Data2);
    let t = T::default().i(&funds).o(junk.0.clone(), junk.1.clone());
    verify(&mut w.e, &t).expect("a zero stake made without the duel");
    let tt = w.e.token_type(5);
    let junk = w.e.create(STAKE_CAP, &junk.0.lock(), Some(&tt), amount(0));
    let base = vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (junk, 0)];
    // Its capacity is owed to A: a refund that keeps it is refused...
    let outs = w.refund();
    let t = T { inputs: base.clone(), outputs: outs, header_deps: vec![h.clone()], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 73);
    // ...and one that pays it to A verifies.
    let mut outs = w.refund();
    outs.push((cell_with(STAKE_CAP, &a, None), vec![]));
    let t = T { inputs: base, outputs: outs, header_deps: vec![h], ..Default::default() };
    verify(&mut w.e, &t).expect("the gift goes to A");
}

/// A third party who puts up the same amount of A's staked token in a stake cell of A's can
/// resolve with it instead of A's own stake. A (or the winner) gets equal tokens, but A's real
/// stake cell is stranded for good: its duel is gone. Griefing at the price of a whole stake.
#[test]
fn note_duel_substitute_stake_strands_the_real_one() {
    let mut w = dworld();
    let (m_op, ty, _, stakes, h, since) = w.matched();
    let (a, c) = (w.a.clone(), w.c.clone());
    let sub = w.stake_out(&lh(&a), &ty, 5, 1, ScriptHashType::Data2);
    let tt = w.e.token_type(5);
    let sub = w.e.create(STAKE_CAP, &sub.0.lock(), Some(&tt), amount(1));
    let outs = w.refund();
    let t = T { inputs: vec![(m_op, since), (sub, 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    verify(&mut w.e, &t).expect("resolved with C's stand-in");
    let t = T::default().i(&stakes[0]).o(cell_with(STAKE_CAP, &c, Some(w.e.token_type(5))), amount(1));
    assert_code(verify(&mut w.e, &t), 75);
}

// ================================================================== run type

#[test]
fn run_close_cannot_create_a_second_cell_of_its_type() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(500);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let result = expected_result(&run, &op, &tape);
    let honest = close_tx(&mut e, &p, &op, &h, result.clone(), tape.encode().into());
    e.ctx.verify_tx(&honest, MAX_CYCLES).expect("honest close");
    let ty = e.run_type.clone();
    // Plus a fresh run cell, or plus a copy of the result.
    for extra in [run.encode(), result.clone()] {
        let tx = honest.as_advanced_builder().output(e.cell(500 * CKB, &p, Some(&ty))).output_data(Bytes::from(extra).pack()).build();
        assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 5);
    }
}

#[test]
fn run_burn_and_open_in_one_group_is_refused() {
    let mut e = env();
    let p = e.player(1);
    let (r, _) = result_under(&mut e, &lh(&p), &p, Status::Cleared, 9, seed_for(2));
    let ty = e.run_type.clone();
    let t = T::default().i(&r).o(e.cell(500 * CKB, &p, Some(&ty)), run_cell(&p, &[]).encode());
    assert_code(verify(&mut e, &t), 5);
}

#[test]
fn run_close_into_a_run_type_of_other_args_is_refused() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(510);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let result = expected_result(&run, &op, &tape);
    let tx = close_tx(&mut e, &p, &op, &h, result, tape.encode().into());
    let mut args = e.config.run_args();
    args[64] = 1; // another xUDT hash type: another game whose results no mint pays
    let other = e.run_type.clone().as_builder().args(Bytes::from(args).pack()).build();
    let out = tx.outputs().get(0).unwrap().as_builder().type_(Some(other).pack()).build();
    let tx = tx.as_advanced_builder().set_outputs(vec![out]).build();
    assert_one_of(e.ctx.verify_tx(&tx, MAX_CYCLES), &[5, 6]);
}

/// Anyone can open a run that names another player (no Ledger cards: nothing to hold), play it
/// and close it: its reward is the named player's. A gift, not a theft.
#[test]
fn note_run_anyone_plays_a_run_for_someone_else() {
    let mut e = env();
    let (victim, stranger) = (e.player(1), e.player(9));
    let run = run_cell(&victim, &[]);
    let h = header(520);
    let op = open(&mut e, &stranger, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let result = expected_result(&run, &op, &tape);
    let tx = close_tx(&mut e, &stranger, &op, &h, result.clone(), tape.encode().into());
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("closed by the stranger");
    assert_eq!(ResultCell::decode(&result).unwrap().run.player_lock_hash, lh(&victim));
}

// ================================================================== mint

#[test]
fn mint_of_hash_type_data1_cannot_burn_a_keyless_result() {
    // A data1 mint lock counts the real results (same run type) but mints a look-alike token.
    let mut e = env();
    let p = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &p);
    let real = e.mint_lock(token);
    let fake = real.clone().as_builder().hash_type(ckb_testtool::ckb_types::packed::Byte::new(DATA1)).build();
    let fake_token = e.token_type(token).as_builder().args(Bytes::from(lh(&fake).to_vec()).pack()).build();
    let mint = e.create(MINT_CAP, &fake, None, vec![]);
    let t = T::default()
        .i(&mint)
        .i(&r)
        .o(cell_with(MINT_CAP, &fake, None), vec![])
        .o(cell_with(TOKEN_CAP, &p, Some(fake_token)), amount(n))
        .o(cell_with(RESULT_CAP - TOKEN_CAP - 100_000, &p, None), vec![]);
    assert_one_of(verify(&mut e, &t), &[81, 85]);
}

#[test]
fn mint_lock_used_as_a_type_gives_no_owner_mode() {
    // A cell whose *type* is the mint lock script has a type hash equal to the mint lock hash;
    // xUDT's owner mode looks at input locks, and the mint logic still finds nothing owed.
    let mut e = env();
    let thief = e.player(9);
    let m = e.mint_lock(5);
    let cell = e.create(MINT_CAP, &thief, Some(&m), vec![]);
    let ty = e.token_type(5);
    let t = T::default().i(&cell).o(cell_with(MINT_CAP, &thief, Some(m)), vec![]).o(cell_with(TOKEN_CAP, &thief, Some(ty)), amount(1));
    // xUDT itself refuses: more out than in (its error -52), so no owner mode; or the mint lock,
    // owed nothing, refuses first (37).
    assert_any(verify(&mut e, &t), &[-52, 37]);
}

#[test]
fn mint_cannot_pay_into_the_mint_lock_itself() {
    // A run that names the mint lock as its player: its reward could only go back to the mint lock.
    let mut e = env();
    let m = e.mint_lock(2);
    let other = e.player(1);
    let (r, cell) = result_under(&mut e, &lh(&m), &other, Status::Cleared, 9, seed_for(2));
    assert_eq!(payout(&cell), Some((2, 1)));
    let mint = e.create(MINT_CAP, &m, None, vec![]);
    let ty = e.token_type(2);
    let t = T::default().i(&mint).i(&r).o(cell_with(MINT_CAP, &m, None), vec![]).o(cell_with(TOKEN_CAP, &m, Some(ty)), amount(1));
    assert_code(verify(&mut e, &t), 31);
}

// ================================================================== result lock

#[test]
fn result_token_cell_with_extra_data_does_not_count_as_paid() {
    let mut e = env();
    let p = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &p);
    let mut t = keyless_claim(&mut e, &p, &r, token, n);
    let mut data = amount(n);
    data.push(0);
    t.outputs[1].1 = data;
    assert_code(verify(&mut e, &t), 82);
}

#[test]
fn result_claim_with_a_mint_code_cell_of_made_up_args() {
    // Rule 1 lets in any input under the mint code (data2), whatever its args. Such a cell is a
    // mint lock of another "game": it must come back whole, so it neither frees nor brings CKB.
    let mut e = env();
    let (p, thief) = (e.player(1), e.player(9));
    let (r, token, n) = keyless_result(&mut e, &p);
    let mut args = embers_core::cells::mint_lock_args(&[0x42; 32], &e.config.xudt_code_hash, DATA1, 0);
    args[0] = 0x42;
    let fake = e.mint_lock(0).as_builder().args(Bytes::from(args).pack()).build();
    let fake_cell = e.create(300 * CKB, &fake, None, vec![]);
    // Taking the made-up mint cell's CKB.
    // The made-up mint cell runs the mint code too, and is owed nothing (37); which refusal the
    // node reports first depends on the script groups' order.
    let t = keyless_claim(&mut e, &p, &r, token, n).i(&fake_cell).o(cell_with(300 * CKB, &thief, None), vec![]);
    assert_any(verify(&mut e, &t), &[31, 37]);
    // Giving it back, and shorting the player instead.
    let mut t = keyless_claim(&mut e, &p, &r, token, n).i(&fake_cell).o(cell_with(300 * CKB, &fake, None), vec![]);
    t.outputs[2].0 = cell_with(100 * CKB, &p, None);
    t = t.o(cell_with(RESULT_CAP - TOKEN_CAP - 100 * CKB - 100_000, &thief, None), vec![]);
    assert_any(verify(&mut e, &t), &[37, 82]);
}

#[test]
fn result_claim_with_eight_made_up_mint_cells_first_finds_no_mint() {
    // The result lock records at most 8 mint inputs; junk ones first hide the real one. This only
    // makes the sender's own claim fail.
    let mut e = env();
    let p = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &p);
    let honest = keyless_claim(&mut e, &p, &r, token, n);
    let mut t = T::default();
    for k in 0..8u8 {
        let args = embers_core::cells::mint_lock_args(&[k; 32], &e.config.xudt_code_hash, DATA1, 0);
        let fake = e.mint_lock(0).as_builder().args(Bytes::from(args).pack()).build();
        let c = e.create(MINT_CAP, &fake, None, vec![]);
        t = t.i(&c).o(cell_with(MINT_CAP, &fake, None), vec![]);
    }
    t.inputs.extend(honest.inputs);
    t.outputs.extend(honest.outputs);
    assert_any(verify(&mut e, &t), &[37, 85]);
}

/// A run cell (not a result) put under the result lock can never be closed: the lock refuses it.
/// Only a player who builds that by hand locks up their own run.
#[test]
fn note_result_lock_holding_a_run_cell_never_releases_it() {
    let mut e = env();
    let p = e.player(1);
    let lock = e.result_lock(&p);
    let run = run_cell(&p, &[]);
    let h = header(530);
    let ty = e.run_type.clone();
    let op = e.create(RESULT_CAP, &lock, Some(&ty), run.encode());
    e.ctx.insert_header(h.clone());
    e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let result = expected_result(&run, &op, &tape);
    let tx = close_tx_to(&mut e, &lock, &op, &h, result, tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 86);
}

/// Tokens sent to a player's result-lock address (no Embers flow does this) can be burned by
/// anyone: the lock checks only that the CKB goes back to the player.
#[test]
fn note_result_lock_tokens_sent_to_it_can_be_burned_by_anyone() {
    let mut e = env();
    let p = e.player(1);
    let lock = e.result_lock(&p);
    let ty = e.token_type(5);
    let stray = e.create(TOKEN_CAP, &lock, Some(&ty), amount(1));
    let t = T::default().i(&stray).o(cell_with(TOKEN_CAP - 100_000, &p, None), vec![]);
    verify(&mut e, &t).expect("the L6 is burned, the CKB released");
}

// ================================================================== offer lock

fn offer_args(seller: &[u8; 32], coin: &[u8; 32], price: u128, allowance: u64) -> Vec<u8> {
    let mut a = seller.to_vec();
    a.extend_from_slice(coin);
    a.extend_from_slice(&price.to_le_bytes());
    a.extend_from_slice(&allowance.to_le_bytes());
    a
}

#[test]
fn offer_seller_path_wants_the_sellers_lock_not_a_type_of_that_hash() {
    let mut e = env();
    let offer_op = e.ctx.deploy_cell(read(OFFER_BIN));
    let (seller, thief) = (e.player(1), e.player(9));
    let (coin, card) = (e.other_lock(0xc0), e.other_lock(0xca));
    let lock = script(&mut e, &offer_op, ScriptHashType::Data2, offer_args(&lh(&seller), &lh(&coin), 250, ALLOWANCE));
    let o = e.create(OFFER_CAP, &lock, Some(&card), amount(1));
    // The thief's cell carries the seller's lock script as its type: same hash, not the seller's input.
    let fake = e.create(100 * CKB, &thief, Some(&seller), vec![]);
    let t = T::default()
        .i(&o)
        .i(&fake)
        .o(cell_with(OFFER_CAP, &thief, Some(card)), amount(1))
        .o(cell_with(100 * CKB, &thief, Some(seller)), vec![]);
    assert_code(verify(&mut e, &t), 92);
}

#[test]
fn offer_counts_offers_behind_locks_longer_than_its_buffer() {
    let mut e = env();
    let offer_op = e.ctx.deploy_cell(read(OFFER_BIN));
    let (seller, buyer) = (e.player(1), e.player(2));
    let (coin, card) = (e.other_lock(0xc0), e.other_lock(0xca));
    let lock = script(&mut e, &offer_op, ScriptHashType::Data2, offer_args(&lh(&seller), &lh(&coin), 250, ALLOWANCE));
    let o = e.create(OFFER_CAP, &lock, Some(&card), amount(1));
    let coins = e.create(200 * CKB, &buyer, Some(&coin), amount(1000));
    let honest = T::default()
        .i(&o)
        .i(&coins)
        .o(cell_with(OFFER_CAP - ALLOWANCE, &seller, Some(coin.clone())), amount(250))
        .o(cell_with(200 * CKB, &buyer, Some(coin.clone())), amount(750))
        .o(cell_with(ALLOWANCE - 100_000, &buyer, Some(card.clone())), amount(1));
    verify(&mut e, &honest).expect("honest buy");
    // A cell under the offer code with 300 bytes of args (a lock past the 256-byte buffer) is still
    // counted as a second offer.
    let long = script(&mut e, &offer_op, ScriptHashType::Data2, vec![7; 300]);
    let lc = e.create(500 * CKB, &long, None, vec![]);
    let t = honest.clone().i(&lc).o(cell_with(500 * CKB, &buyer, None), vec![]);
    // Refused either way: by the second offer's own script (its 300-byte args do not fit the 256-byte
    // script buffer, code 1) or by the first one counting two offers (91), whichever runs first.
    assert_one_of(verify(&mut e, &t), &[1, 90, 91]);
    // A long lock of another code is not.
    let other = e.other_lock(0).as_builder().args(Bytes::from(vec![7u8; 300]).pack()).build();
    let oc = e.create(500 * CKB, &other, None, vec![]);
    let t = honest.i(&oc).o(cell_with(500 * CKB, &buyer, None), vec![]);
    verify(&mut e, &t).expect("a long foreign lock does not count as an offer");
}
