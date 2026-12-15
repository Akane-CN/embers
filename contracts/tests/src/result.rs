//! The keyless result lock: a claim needs no signature, and the result cell's CKB
//! can only go back to its player.
use crate::tests::*;
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::cells::{payout, ResultCell};

const CKB: u64 = 1_0000_0000;
const RESULT_CAP: u64 = 500 * CKB;
const TOKEN_CAP: u64 = 200 * CKB;
const FEE: u64 = 100_000;

/// A result cell under the result lock, paying `status`/`fights` for a run of `player`.
fn result_under_lock(e: &mut Env, player: &Script, status: embers_core::Status, fights: u8, debt: u32, seed: [u8; 32]) -> (OutPoint, ResultCell) {
    let run = run_cell(player, &[]);
    let r = embers_core::RunResult { status, fights_passed: fights, embers: 10, debt, total_settlement: 1, state_hash: [7; 32], best_play: 0, best_hand: 0 };
    let data = run.result_data(&[9; 36], &seed, &r, &[1; 32]);
    let lock = e.result_lock(player);
    let ty = e.run_type.clone();
    let op = e.create(RESULT_CAP, &lock, Some(&ty), data.clone());
    (op, ResultCell::decode(&data).unwrap())
}

/// The keyless claim: mint cell and result cell in; mint back, the token and the change out.
fn keyless_claim(e: &mut Env, result: &OutPoint, cell: &ResultCell, change_to: &Script, change: u64, extra_input: Option<OutPoint>, junk_type: bool) -> TransactionView {
    let (token, amount) = payout(cell).expect("pays");
    let player = e.player(1);
    let mint_lock = e.mint_lock(token);
    let mint = e.create(150 * CKB, &mint_lock, None, vec![]);
    let ty = e.token_type(token);
    let mut b = TransactionBuilder::default().input(CellInput::new(mint, 0)).input(CellInput::new(result.clone(), 0));
    if let Some(x) = extra_input {
        b = b.input(CellInput::new(x, 0));
    }
    b = b
        .output(e.cell(150 * CKB, &mint_lock, None))
        .output_data(Bytes::new())
        .output(e.cell(TOKEN_CAP, &player, Some(&ty)))
        .output_data(Bytes::from(amount.to_le_bytes().to_vec()));
    let change_type = if junk_type { Some(e.other_lock(9)) } else { None };
    b = b.output(CellOutput::new_builder().capacity(change).lock(change_to.clone()).type_(change_type).build()).output_data(Bytes::new());
    e.ctx.complete_tx(b.build())
}

#[test]
fn a_claim_needs_no_signature_and_pays_the_player_back() {
    let mut e = env();
    let alice = e.player(1);
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let tx = keyless_claim(&mut e, &op, &cell, &alice, RESULT_CAP - TOKEN_CAP - FEE, None, false);
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("keyless claim");
    println!("keyless claim: {cycles} cycles");
}

#[test]
fn nobody_can_take_the_result_cells_ckb() {
    let mut e = env();
    let alice = e.player(1);
    let thief = e.other_lock(1);
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    // The change to someone else.
    let tx = keyless_claim(&mut e, &op, &cell, &thief, RESULT_CAP - TOKEN_CAP - FEE, None, false);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 82);
    // Too much kept as fee.
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let tx = keyless_claim(&mut e, &op, &cell, &alice, RESULT_CAP - TOKEN_CAP - 2_000_000, None, false);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 82);
}

#[test]
fn change_in_a_cell_the_player_might_not_spend_does_not_count() {
    let mut e = env();
    let alice = e.player(1);
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let tx = keyless_claim(&mut e, &op, &cell, &alice, RESULT_CAP - TOKEN_CAP - FEE, None, true);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 82);
}

#[test]
fn no_foreign_inputs() {
    let mut e = env();
    let alice = e.player(1);
    let other = e.other_lock(2);
    let extra = e.create(100 * CKB, &other, None, vec![]);
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let tx = keyless_claim(&mut e, &op, &cell, &alice, RESULT_CAP - TOKEN_CAP - FEE + 100 * CKB, Some(extra), false);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 81);
}

#[test]
fn a_result_that_pays_nothing_is_released_to_its_player() {
    let mut e = env();
    let alice = e.player(1);
    let (op, cell) = result_under_lock(&mut e, &alice, embers_core::Status::Conceded, 0, 0, seed_for(2));
    assert!(payout(&cell).is_none());
    let tx = TransactionBuilder::default()
        .input(CellInput::new(op, 0))
        .output(e.cell(RESULT_CAP - FEE, &alice, None))
        .output_data(Bytes::new())
        .build();
    let tx = e.ctx.complete_tx(tx);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("release");
}

#[test]
fn close_into_the_result_lock_then_claim_without_a_signature() {
    let mut e = env();
    let alice = e.player(1);
    for n in 2000..2200u64 {
        let run = run_cell(&alice, &[]);
        let h = header(n);
        let op = open(&mut e, &alice, &run, &h);
        let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
        let result = expected_result(&run, &op, &tape);
        let cell = ResultCell::decode(&result).unwrap();
        if payout(&cell).is_none() {
            continue;
        }
        let lock = e.result_lock(&alice);
        let tx = close_tx_to(&mut e, &lock, &op, &h, result, tape.encode().into());
        e.ctx.verify_tx(&tx, MAX_CYCLES).expect("close into the result lock");
        let res_op = OutPoint::new(tx.hash(), 0);
        e.ctx.create_cell_with_out_point(res_op.clone(), tx.outputs().get(0).unwrap(), tx.outputs_data().get(0).unwrap().raw_data());
        let claim = keyless_claim(&mut e, &res_op, &cell, &alice, RESULT_CAP - TOKEN_CAP - FEE, None, false);
        e.ctx.verify_tx(&claim, MAX_CYCLES).expect("keyless claim");
        return;
    }
    panic!("no paying run found");
}

#[test]
fn a_paying_result_cannot_be_burned_without_its_reward() {
    let mut e = env();
    let alice = e.player(1);
    // No mint at all: the CKB back to the player, the reward gone. Refused.
    let (op, _) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let tx = TransactionBuilder::default().input(CellInput::new(op, 0)).output(e.cell(RESULT_CAP - FEE, &alice, None)).output_data(Bytes::new()).build();
    let tx = e.ctx.complete_tx(tx);
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 85);
    // Another token's mint (shards for a result that pays card L3). Refused.
    let (op, _) = result_under_lock(&mut e, &alice, embers_core::Status::Cleared, 9, 0, seed_for(2));
    let shard_mint = e.mint_lock(6);
    let mint = e.create(150 * CKB, &shard_mint, None, vec![]);
    let tx = TransactionBuilder::default()
        .input(CellInput::new(mint, 0))
        .input(CellInput::new(op, 0))
        .output(e.cell(150 * CKB, &shard_mint, None))
        .output_data(Bytes::new())
        .output(e.cell(RESULT_CAP - FEE, &alice, None))
        .output_data(Bytes::new())
        .build();
    let tx = e.ctx.complete_tx(tx);
    crate::tests::assert_any(e.ctx.verify_tx(&tx, MAX_CYCLES), &[37, 85]); // the result lock (85), or the mint cell owed nothing (37)
}
