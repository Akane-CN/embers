use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_hash::blake2b_256;
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{HeaderBuilder, HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use ckb_testtool::context::Context;
use embers_core::cells::{mint_lock_args, payout, script_hash, ResultCell, TokenConfig, SHARD_TOKEN};
use embers_core::content::RULES_VERSION;
use embers_core::rng::blake2b256;
use embers_core::{replay, Action, Phase, Run, RunCell, Tape};

pub(crate) const MAX_CYCLES: u64 = 3_500_000_000;
const RUN_BIN: &str = "../embers-run/target/riscv64imac-unknown-none-elf/release/embers-run";
const MINT_BIN: &str = "../embers-mint/target/riscv64imac-unknown-none-elf/release/embers-mint";
const RESULT_BIN: &str = "../embers-result/target/riscv64imac-unknown-none-elf/release/embers-result";
/// xUDT (ckb-production-scripts xudt_rce), the binary deployed on testnet.
const XUDT_BIN: &str = "deps/xudt_rce";
pub(crate) const DATA1: u8 = 2;

pub(crate) struct Env {
    pub(crate) ctx: Context,
    pub(crate) run_type: Script,
    pub(crate) run_code_hash: [u8; 32],
    pub(crate) config: TokenConfig,
    mint_op: OutPoint,
    xudt_op: OutPoint,
    lock_op: OutPoint,
    result_op: OutPoint,
}

pub(crate) fn read(path: &str) -> Bytes {
    std::fs::read(path).unwrap_or_else(|_| panic!("missing {path}: build the scripts first")).into()
}

pub(crate) fn env() -> Env {
    let mut ctx = Context::default();
    let (run_bin, mint_bin, xudt_bin) = (read(RUN_BIN), read(MINT_BIN), read(XUDT_BIN));
    let config = TokenConfig { mint_code_hash: blake2b_256(&mint_bin), xudt_code_hash: blake2b_256(&xudt_bin), xudt_hash_type: DATA1 };
    let run_code_hash = blake2b_256(&run_bin);
    let run_op = ctx.deploy_cell(run_bin);
    let mint_op = ctx.deploy_cell(mint_bin);
    let xudt_op = ctx.deploy_cell(xudt_bin);
    let lock_op = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
    let result_op = ctx.deploy_cell(read(RESULT_BIN));
    let run_type = ctx.build_script_with_hash_type(&run_op, ScriptHashType::Data2, config.run_args().into()).unwrap();
    Env { ctx, run_type, run_code_hash, config, mint_op, xudt_op, lock_op, result_op }
}

impl Env {
    /// A player's lock: always-success, told apart by its args.
    pub(crate) fn player(&mut self, n: u8) -> Script {
        self.ctx.build_script(&self.lock_op, vec![n].into()).unwrap()
    }

    /// The keyless result lock for `player`: its CKB can only go back to that player.
    pub(crate) fn result_lock(&mut self, player: &Script) -> Script {
        let mut args = player.calc_script_hash().as_slice().to_vec();
        args.extend_from_slice(&self.config.xudt_code_hash);
        args.push(DATA1);
        args.extend_from_slice(&self.config.mint_code_hash);
        self.ctx.build_script_with_hash_type(&self.result_op, ScriptHashType::Data2, args.into()).unwrap()
    }

    /// Any lock that is not part of the game, for a third party's cells.
    pub(crate) fn other_lock(&mut self, n: u8) -> Script {
        self.ctx.build_script(&self.lock_op, vec![0xee, n].into()).unwrap()
    }

    pub(crate) fn mint_lock(&mut self, token: u8) -> Script {
        let args = mint_lock_args(&self.run_code_hash, &self.config.xudt_code_hash, DATA1, token);
        self.ctx.build_script_with_hash_type(&self.mint_op, ScriptHashType::Data2, args.into()).unwrap()
    }

    pub(crate) fn token_type(&mut self, token: u8) -> Script {
        let owner = self.mint_lock(token).calc_script_hash();
        self.ctx.build_script_with_hash_type(&self.xudt_op, ScriptHashType::Data1, owner.as_bytes()).unwrap()
    }

    pub(crate) fn cell(&self, cap: u64, lock: &Script, ty: Option<&Script>) -> CellOutput {
        CellOutput::new_builder().capacity(cap).lock(lock.clone()).type_(ty.cloned()).build()
    }

    pub(crate) fn create(&mut self, cap: u64, lock: &Script, ty: Option<&Script>, data: Vec<u8>) -> OutPoint {
        let out = self.cell(cap, lock, ty);
        self.ctx.create_cell(out, data.into())
    }

    pub(crate) fn token_cell(&mut self, owner: &Script, token: u8, amount: u128) -> OutPoint {
        let ty = self.token_type(token);
        self.create(200_0000_0000, owner, Some(&ty), amount.to_le_bytes().to_vec())
    }
}

pub(crate) fn hash32(b: &[u8]) -> [u8; 32] {
    b.try_into().unwrap()
}

pub(crate) fn bytes36(b: &[u8]) -> [u8; 36] {
    b.try_into().unwrap()
}

pub(crate) fn run_cell(player: &Script, loadout: &[u8]) -> RunCell {
    RunCell { rules_version: RULES_VERSION, player_lock_hash: hash32(player.calc_script_hash().as_slice()), loadout: loadout.to_vec() }
}

pub(crate) fn header(number: u64) -> HeaderView {
    HeaderBuilder::default().number(number).timestamp(1_700_000_000_000 + number).build()
}

/// Puts a run cell on chain in the block `h` and returns its out point.
pub(crate) fn open(e: &mut Env, player: &Script, run: &RunCell, h: &HeaderView) -> OutPoint {
    let ty = e.run_type.clone();
    let op = e.create(500_0000_0000, player, Some(&ty), run.encode());
    e.ctx.insert_header(h.clone());
    e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
    op
}

/// Plays a whole run with a greedy bot (best-scoring play, leave every auction).
pub(crate) fn play(block_hash: [u8; 32], out_point: [u8; 36], loadout: &[u8]) -> Tape {
    let mut tape = Tape {
        version: RULES_VERSION,
        ruleset: embers_core::ruleset_hash(),
        block_hash,
        out_point,
        loadout: loadout.to_vec(),
        rate: 0,
        deck: 0,
        locked: 0,
        actions: vec![],
    };
    let mut run = Run::new(tape.seed(), loadout, false).unwrap();
    while run.status.is_none() {
        let action = if run.phase == Phase::Auction {
            Action::LeaveAuction
        } else {
            let n = run.hand.len() as u32;
            let mut best = (Action::Play(1), 0u64);
            for m in 1u32..(1 << n) {
                if m.count_ones() > 5 {
                    continue;
                }
                let mut t = run.clone();
                if t.apply(Action::Play(m as u8)).is_ok() && t.total_settlement >= best.1 {
                    best = (Action::Play(m as u8), t.total_settlement);
                }
            }
            best.0
        };
        run.apply(action).unwrap();
        tape.actions.push(action);
    }
    tape
}

pub(crate) fn expected_result(run: &RunCell, op: &OutPoint, tape: &Tape) -> Vec<u8> {
    let tape_bytes = tape.encode();
    run.result_data(&bytes36(op.as_slice()), &tape.seed(), &replay(tape).unwrap(), &blake2b256(&[&tape_bytes]))
}

/// The closing transaction: run cell in, result cell out, tape in the witness.
pub(crate) fn close_tx(e: &mut Env, player: &Script, run_op: &OutPoint, h: &HeaderView, result: Vec<u8>, tape: Bytes) -> TransactionView {
    close_tx_to(e, player, run_op, h, result, tape)
}

/// The closing transaction, with the result cell under `result_lock`.
pub(crate) fn close_tx_to(e: &mut Env, result_lock: &Script, run_op: &OutPoint, h: &HeaderView, result: Vec<u8>, tape: Bytes) -> TransactionView {
    let out = e.cell(500_0000_0000, result_lock, Some(&e.run_type.clone()));
    let witness = WitnessArgs::new_builder().input_type(Some(tape)).build();
    let tx = TransactionBuilder::default()
        .input(CellInput::new(run_op.clone(), 0))
        .output(out)
        .output_data(Bytes::from(result))
        .header_dep(h.hash())
        .witness(witness.as_bytes())
        .build();
    e.ctx.complete_tx(tx)
}

/// The transaction failed with one of `codes` (which script runs first decides).
#[track_caller]
pub(crate) fn assert_any(r: Result<u64, ckb_testtool::ckb_error::Error>, codes: &[i8]) {
    let err = r.expect_err("expected the script to fail").to_string();
    assert!(codes.iter().any(|c| err.contains(&format!("error code {c} "))), "wanted one of {codes:?}, got: {err}");
}

#[track_caller]
pub(crate) fn assert_code(r: Result<u64, ckb_testtool::ckb_error::Error>, code: i8) {
    let err = r.expect_err("expected the script to fail").to_string();
    assert!(err.contains(&format!("error code {code} ")), "wanted code {code}, got: {err}");
}

// ------------------------------------------------------------------- shared code

#[test]
fn script_hashes_match_ckb() {
    let mut e = env();
    for t in 0..7 {
        let lock = e.mint_lock(t);
        let args = mint_lock_args(&e.run_code_hash, &e.config.xudt_code_hash, DATA1, t);
        assert_eq!(script_hash(&e.config.mint_code_hash, 4, &args), hash32(lock.calc_script_hash().as_slice()));
        let ty = e.token_type(t);
        assert_eq!(e.config.token_type_hash(&e.run_code_hash, t), hash32(ty.calc_script_hash().as_slice()));
    }
}

// ------------------------------------------------------------------- close

#[test]
fn closes_a_real_run_and_reports_cycles() {
    for (i, loadout) in [vec![], vec![0, 4], vec![1, 2, 5]].iter().enumerate() {
        let mut e = env();
        let p = e.player(1);
        let run = run_cell(&p, loadout);
        let h = header(100 + i as u64);
        let op = open(&mut e, &p, &run, &h);
        let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), loadout);
        let result = expected_result(&run, &op, &tape);
        let tx = close_tx(&mut e, &p, &op, &h, result.clone(), tape.encode().into());
        let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("valid close");
        let r = ResultCell::decode(&result).unwrap();
        println!(
            "loadout {loadout:?}: status {}, {} fights, {} actions, tape {} bytes, commission L{}, pays {:?}, {cycles} cycles",
            r.status,
            r.fights_passed,
            tape.actions.len(),
            tape.encode().len(),
            r.commission + 1,
            payout(&r)
        );
    }
}

#[test]
fn rejects_a_result_that_is_not_the_replay() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(200);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let mut result = expected_result(&run, &op, &tape);
    result[1 + 34 + 36] ^= 1; // the commission
    let tx = close_tx(&mut e, &p, &op, &h, result, tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 14);
}

#[test]
fn rejects_a_tampered_tape() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(300);
    let op = open(&mut e, &p, &run, &h);
    let mut tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let honest = expected_result(&run, &op, &tape);
    tape.actions.pop();
    let tx = close_tx(&mut e, &p, &op, &h, honest, tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 25);
}

#[test]
fn rejects_a_tape_from_another_block_or_run_cell() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(400);
    let op = open(&mut e, &p, &run, &h);
    let tape = play([1u8; 32], bytes36(op.as_slice()), &[]);
    let tx = close_tx(&mut e, &p, &op, &h, expected_result(&run, &op, &tape), tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 10);

    let other = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(other.as_slice()), &[]);
    let tx = close_tx(&mut e, &p, &op, &h, expected_result(&run, &other, &tape), tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 11);
}

#[test]
fn rejects_a_tape_with_other_ledger_cards() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[0]);
    let h = header(600);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[0, 5]);
    let tx = close_tx(&mut e, &p, &op, &h, expected_result(&run, &op, &tape), tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 12);
}

#[test]
fn needs_the_header_dep() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(700);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let tx = close_tx(&mut e, &p, &op, &h, expected_result(&run, &op, &tape), tape.encode().into());
    let tx = tx.as_advanced_builder().set_header_deps(vec![]).build();
    assert!(e.ctx.verify_tx(&tx, MAX_CYCLES).is_err());
}

// ------------------------------------------------------------------- open

fn open_tx(e: &mut Env, payer: &Script, inputs: Vec<OutPoint>, run_datas: Vec<Vec<u8>>, extra_outputs: Vec<(CellOutput, Vec<u8>)>) -> TransactionView {
    let funding = e.create(10_000_0000_0000, payer, None, vec![]);
    let mut b = TransactionBuilder::default().input(CellInput::new(funding, 0));
    for i in inputs {
        b = b.input(CellInput::new(i, 0));
    }
    let ty = e.run_type.clone();
    for d in run_datas {
        b = b.output(e.cell(500_0000_0000, payer, Some(&ty))).output_data(Bytes::from(d));
    }
    for (o, d) in extra_outputs {
        b = b.output(o).output_data(Bytes::from(d));
    }
    e.ctx.complete_tx(b.build())
}

#[test]
fn opening_needs_the_ledger_cards_in_hand() {
    let mut e = env();
    let (alice, bob) = (e.player(1), e.player(2));
    let tx = open_tx(&mut e, &alice, vec![], vec![run_cell(&alice, &[]).encode()], vec![]);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("no cards, no check");

    // Alice names card L4 (id 3) without holding it.
    let tx = open_tx(&mut e, &alice, vec![], vec![run_cell(&alice, &[3]).encode()], vec![]);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 16);

    // With her own L4 token passing through the transaction, it opens.
    let card = e.token_cell(&alice, 3, 1);
    let t3 = e.token_type(3);
    let back = (e.cell(200_0000_0000, &alice, Some(&t3)), 1u128.to_le_bytes().to_vec());
    let tx = open_tx(&mut e, &alice, vec![card], vec![run_cell(&alice, &[3]).encode()], vec![back.clone()]);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("holds the card");

    // Bob's L4 does not count for Alice.
    let bobs = e.token_cell(&bob, 3, 1);
    let to_bob = (e.cell(200_0000_0000, &bob, Some(&t3)), 1u128.to_le_bytes().to_vec());
    let tx = open_tx(&mut e, &alice, vec![bobs], vec![run_cell(&alice, &[3]).encode()], vec![to_bob]);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 16);

    // An L1 token does not count as L4.
    let l1 = e.token_cell(&alice, 0, 1);
    let t0 = e.token_type(0);
    let back_l1 = (e.cell(200_0000_0000, &alice, Some(&t0)), 1u128.to_le_bytes().to_vec());
    let tx = open_tx(&mut e, &alice, vec![l1], vec![run_cell(&alice, &[3]).encode()], vec![back_l1]);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 16);
}

#[test]
fn rejects_invalid_run_cells() {
    let mut e = env();
    let p = e.player(1);
    let mut bad = run_cell(&p, &[]).encode();
    bad[1] = RULES_VERSION + 1;
    let tx = open_tx(&mut e, &p, vec![], vec![bad], vec![]);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 6);
    // A result cell cannot be created without closing a run.
    let mut fake = run_cell(&p, &[]).encode();
    fake[0] = 1;
    let tx = open_tx(&mut e, &p, vec![], vec![fake], vec![]);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 6);
}

// ------------------------------------------------------------------- rewards

/// A result cell for `player` that pays what `status`, `fights`, `debt` and
/// the run seed say, created directly (the close path is tested above).
fn result_cell(e: &mut Env, player: &Script, status: embers_core::Status, fights: u8, debt: u32, seed: [u8; 32]) -> (OutPoint, ResultCell) {
    let run = run_cell(player, &[]);
    let r = embers_core::RunResult { status, fights_passed: fights, embers: 10, debt, total_settlement: 1, state_hash: [7; 32], best_play: 0, best_hand: 0 };
    let data = run.result_data(&[9; 36], &seed, &r, &[1; 32]);
    let ty = e.run_type.clone();
    let op = e.create(500_0000_0000, player, Some(&ty), data.clone());
    (op, ResultCell::decode(&data).unwrap())
}

/// Burns `results`, spends the mint for `token` and mints `mints` (to, amount).
fn claim_tx(e: &mut Env, results: &[OutPoint], token: u8, mints: &[(Script, u128)], return_mint: bool) -> TransactionView {
    let mint_lock = e.mint_lock(token);
    let mint = e.create(150_0000_0000, &mint_lock, None, vec![]);
    let mut b = TransactionBuilder::default().input(CellInput::new(mint, 0));
    for r in results {
        b = b.input(CellInput::new(r.clone(), 0));
    }
    if return_mint {
        b = b.output(e.cell(150_0000_0000, &mint_lock, None)).output_data(Bytes::new());
    }
    let ty = e.token_type(token);
    for (to, amount) in mints {
        b = b.output(e.cell(200_0000_0000, to, Some(&ty))).output_data(Bytes::from(amount.to_le_bytes().to_vec()));
    }
    e.ctx.complete_tx(b.build())
}

/// A seed whose commission is `card`.
pub(crate) fn seed_for(card: u8) -> [u8; 32] {
    (0u32..).map(|i| blake2b256(&[&i.to_le_bytes()])).find(|s| embers_core::cells::commission(s) == card).unwrap()
}

#[test]
fn a_clean_clear_mints_the_commission_card() {
    let mut e = env();
    let alice = e.player(1);
    let (r, cell) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(4));
    assert_eq!(payout(&cell), Some((4, 1)));
    let tx = claim_tx(&mut e, &[r], 4, &[(alice, 1)], true);
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("honest claim");
    println!("claim of one Ledger card: {cycles} cycles");
}

#[test]
fn claims_must_mint_exactly_what_is_owed_to_whom_it_is_owed() {
    let mut e = env();
    let (alice, bob) = (e.player(1), e.player(2));
    let seed = seed_for(4);

    let (r, _) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed);
    let tx = claim_tx(&mut e, &[r], 4, &[(alice.clone(), 2)], true);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 35);

    let (r, _) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed);
    let tx = claim_tx(&mut e, &[r], 4, &[(bob.clone(), 1)], true);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 34);

    let (r, _) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed);
    let tx = claim_tx(&mut e, &[r], 4, &[(alice.clone(), 1)], false);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 31);

    // Nothing burned, nothing owed: the mint cell does not move (37).
    let tx = claim_tx(&mut e, &[], 4, &[(alice.clone(), 1)], true);
    assert_any(e.ctx.verify_tx(&tx, MAX_CYCLES), &[34, 37]);

    // The result pays L5 (id 4), not L6 (id 5): the L6 mint cell is owed nothing (37), or the
    // L6 minted goes to someone owed none (34).
    let (r, _) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed);
    let tx = claim_tx(&mut e, &[r], 5, &[(alice.clone(), 1)], true);
    assert_any(e.ctx.verify_tx(&tx, MAX_CYCLES), &[34, 37]);

    // Owed but not minted.
    let (r, _) = result_cell(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed);
    let tx = claim_tx(&mut e, &[r], 4, &[], true);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 35);
}

#[test]
fn several_results_and_shards() {
    let mut e = env();
    let (alice, bob) = (e.player(1), e.player(2));
    // Alice: extinguished after 7 fights (2 Nights) and after 5 (1 Night); Bob: 6 fights (2 Nights).
    let (a1, _) = result_cell(&mut e, &alice, embers_core::Status::Extinguished, 7, 0, [1; 32]);
    let (a2, _) = result_cell(&mut e, &alice, embers_core::Status::Extinguished, 5, 0, [2; 32]);
    let (b1, _) = result_cell(&mut e, &bob, embers_core::Status::Conceded, 6, 0, [3; 32]);
    let tx = claim_tx(&mut e, &[a1, a2, b1], SHARD_TOKEN, &[(alice.clone(), 2), (alice.clone(), 1), (bob.clone(), 2)], true);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("3 shards to Alice, 2 to Bob");
}

#[test]
fn xudt_refuses_minting_without_the_mint_cell() {
    let mut e = env();
    let alice = e.player(1);
    let funding = e.create(1_000_0000_0000, &alice, None, vec![]);
    let ty = e.token_type(2);
    let tx = TransactionBuilder::default()
        .input(CellInput::new(funding, 0))
        .output(e.cell(200_0000_0000, &alice, Some(&ty)))
        .output_data(Bytes::from(1u128.to_le_bytes().to_vec()))
        .build();
    let tx = e.ctx.complete_tx(tx);
    assert!(e.ctx.verify_tx(&tx, MAX_CYCLES).is_err());
}

#[test]
fn whole_flow_close_then_claim() {
    let mut e = env();
    let alice = e.player(1);
    // The first block whose run pays anything (the greedy bot rarely clears).
    for n in 1000..1200u64 {
        let run = run_cell(&alice, &[]);
        let h = header(n);
        let op = open(&mut e, &alice, &run, &h);
        let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
        let result = expected_result(&run, &op, &tape);
        let cell = ResultCell::decode(&result).unwrap();
        let Some((token, amount)) = payout(&cell) else { continue };
        let tx = close_tx(&mut e, &alice, &op, &h, result, tape.encode().into());
        e.ctx.verify_tx(&tx, MAX_CYCLES).expect("close");
        let res_op = OutPoint::new(tx.hash(), 0);
        e.ctx.create_cell_with_out_point(res_op.clone(), tx.outputs().get(0).unwrap(), tx.outputs_data().get(0).unwrap().raw_data());
        let claim = claim_tx(&mut e, &[res_op], token, &[(alice.clone(), amount)], true);
        e.ctx.verify_tx(&claim, MAX_CYCLES).expect("claim");
        println!("block {n}: status {}, {} fights, minted {amount} of token {token}", cell.status, cell.fights_passed);
        return;
    }
    panic!("no paying run found");
}
