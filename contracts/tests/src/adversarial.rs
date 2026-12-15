//! Adversarial tests: attacks on each script alone and on several scripts in one transaction.
//!
//! A test that shows an attack refused asserts the refusal (with the script's error code).
//! A test that shows an attack that verifies is `#[ignore = "VULN: ..."]`; run them with
//! `cargo test --release -- --ignored` to see each one go through.
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::cells::{payout, ResultCell};
use embers_core::content::RULES_VERSION;
use embers_core::duel::{Duel, Side};
use embers_core::{Action, Status};

use crate::tests::*;

const CKB: u64 = 100_000_000;
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const SPONSOR_BIN: &str = "../embers-sponsor/target/riscv64imac-unknown-none-elf/release/embers-sponsor";
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";
/// The anyone-can-pay lock (ckb-production-scripts), as shipped in ckb-sdk's test data.
const ACP_BIN: &str = "deps/anyone_can_pay";

const OFFER_CAP: u64 = 300 * CKB;
const ALLOWANCE: u64 = 160 * CKB;
const PRICE: u128 = 250;
const RESULT_CAP: u64 = 500 * CKB;
const TOKEN_CAP: u64 = 200 * CKB;
const MINT_CAP: u64 = 150 * CKB;
const GRANT: u64 = 1_000 * CKB;
const POOL: u64 = 100_000 * CKB;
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

/// One transaction's worth of cells.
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

fn offer_args(seller: &[u8; 32], coin: &[u8; 32], price: u128, allowance: u64) -> Vec<u8> {
    let mut a = seller.to_vec();
    a.extend_from_slice(coin);
    a.extend_from_slice(&price.to_le_bytes());
    a.extend_from_slice(&allowance.to_le_bytes());
    a
}

/// A stand-in coin type (always-success, so the test can print any amount).
fn coin(e: &mut Env) -> Script {
    e.other_lock(0xc0)
}

/// A stand-in card type.
fn card(e: &mut Env) -> Script {
    e.other_lock(0xca)
}

/// A result cell for `player`, under `lock`, paying what `status`/`fights` and the seed say.
fn result_cell_under(e: &mut Env, player: &Script, lock: &Script, status: Status, fights: u8, seed: [u8; 32]) -> (OutPoint, ResultCell) {
    let run = run_cell(player, &[]);
    let r = embers_core::RunResult { status, fights_passed: fights, embers: 10, debt: 0, total_settlement: 1, state_hash: [7; 32], best_play: 0, best_hand: 0 };
    let data = run.result_data(&[9; 36], &seed, &r, &[1; 32]);
    let ty = e.run_type.clone();
    let op = e.create(RESULT_CAP, lock, Some(&ty), data.clone());
    (op, ResultCell::decode(&data).unwrap())
}

/// A paying result of `player` under the keyless result lock: (out point, token, amount).
fn keyless_result(e: &mut Env, player: &Script) -> (OutPoint, u8, u128) {
    let lock = e.result_lock(player);
    let (op, cell) = result_cell_under(e, player, &lock, Status::Cleared, 9, seed_for(2));
    let (t, n) = payout(&cell).unwrap();
    (op, t, n)
}

/// The honest keyless claim of `result` (mint in and back, token and change to the player).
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

// ================================================================== offer lock

struct Offer {
    op: OutPoint,
    lock: Script,
}

fn list(e: &mut Env, offer_op: &OutPoint, ht: ScriptHashType, seller: &Script, coin_hash: [u8; 32], price: u128, card_ty: &Script, cap: u64) -> Offer {
    let lock = script(e, offer_op, ht, offer_args(&lh(seller), &coin_hash, price, ALLOWANCE));
    let op = e.create(cap, &lock, Some(card_ty), amount(1));
    Offer { op, lock }
}

/// An offer world: (env, offer code cell, seller, buyer, coin, card).
fn offer_world() -> (Env, OutPoint, Script, Script, Script, Script) {
    let mut e = env();
    let offer_op = e.ctx.deploy_cell(read(OFFER_BIN));
    let (seller, buyer) = (e.player(1), e.player(2));
    let (c, k) = (coin(&mut e), card(&mut e));
    (e, offer_op, seller, buyer, c, k)
}

#[test]
fn offer_underpaid_in_lookalike_coins_is_refused() {
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let base = |e: &mut Env, pay_ty: Option<Script>, pay: Vec<u8>| {
        let buyer_coin = e.create(200 * CKB, &buyer, Some(&coin), amount(1000));
        T::default()
            .i(&o.op)
            .i(&buyer_coin)
            .o(cell_with(OFFER_CAP - 140 * CKB, &seller, pay_ty), pay)
            .o(cell_with(140 * CKB, &buyer, Some(card.clone())), amount(1))
    };
    // The coin's code with other args (an "extension" of the coin): another type hash.
    let lookalike = e.other_lock(0xc1);
    let t = base(&mut e, Some(lookalike.clone()), amount(PRICE));
    assert_code(verify(&mut e, &t), 92);
    // The coin with empty data.
    let t = base(&mut e, Some(coin.clone()), vec![]);
    assert_code(verify(&mut e, &t), 92);
    // The coin with 15 bytes of data.
    let t = base(&mut e, Some(coin.clone()), amount(PRICE)[..15].to_vec());
    assert_code(verify(&mut e, &t), 92);
    // The price split: part in the coin, part in a cell of another type.
    let t = base(&mut e, Some(coin.clone()), amount(PRICE - 1)).o(cell_with(100 * CKB, &seller, Some(lookalike.clone())), amount(1));
    assert_code(verify(&mut e, &t), 92);
}

#[test]
fn offer_capacity_in_cells_with_data_does_not_count() {
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let buyer_coin = e.create(200 * CKB, &buyer, Some(&coin), amount(1000));
    // The coin paid in a small cell, the rest of the CKB in a plain-lock cell that carries data.
    let t = T::default()
        .i(&o.op)
        .i(&buyer_coin)
        .o(e.cell(100 * CKB, &seller, Some(&coin)), amount(PRICE))
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(1))
        .o(e.cell(100 * CKB, &seller, None), vec![1]);
    assert_code(verify(&mut e, &t), 93);
    // Or in a plain cell: only the one cell at the offer's index counts now.
    let t = T::default()
        .i(&o.op)
        .o(e.cell(100 * CKB, &seller, Some(&coin)), amount(PRICE))
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(1))
        .o(e.cell(100 * CKB, &seller, None), vec![]);
    assert_code(verify(&mut e, &t), 93);
}

#[test]
fn offer_price_split_over_two_cells_is_refused() {
    // One cell at the offer's index pays: nothing is summed, so nothing can wrap.
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let t = T::default()
        .i(&o.op)
        .o(e.cell(OFFER_CAP - 140 * CKB, &seller, Some(&coin)), amount(PRICE - 1))
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(1))
        .o(e.cell(100 * CKB, &seller, Some(&coin)), amount(1));
    assert_code(verify(&mut e, &t), 92);
}

#[test]
fn offer_two_offers_of_two_sellers_each_paid_are_still_refused() {
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    let seller2 = e.player(3);
    let a = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let b = list(&mut e, &offer_op, ScriptHashType::Data2, &seller2, lh(&coin), PRICE, &card, OFFER_CAP);
    let t = T::default()
        .i(&a.op)
        .i(&b.op)
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(2))
        .o(e.cell(OFFER_CAP, &seller, Some(&coin)), amount(PRICE))
        .o(e.cell(OFFER_CAP, &seller2, Some(&coin)), amount(PRICE));
    assert_code(verify(&mut e, &t), 91);
}

/// Found by this review, fixed: two offers of one seller under the same code but different hash
/// types each counted only their own (code hash, hash type), so one payment took both. Offers are
/// now counted by code hash alone.
#[test]
fn offer_one_payment_two_offers_across_hash_types_is_refused() {
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    let x = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let y = list(&mut e, &offer_op, ScriptHashType::Data1, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    assert_ne!(x.lock.calc_script_hash(), y.lock.calc_script_hash());
    let buyer_coin = e.create(200 * CKB, &buyer, Some(&coin), amount(1000));
    let t = T::default()
        .i(&x.op)
        .i(&y.op)
        .i(&buyer_coin)
        .o(e.cell(OFFER_CAP - 140 * CKB, &seller, Some(&coin)), amount(PRICE))
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(2))
        .o(e.cell(OFFER_CAP, &buyer, Some(&coin)), amount(1000 - PRICE));
    assert_code(verify(&mut e, &t), 91);
}

/// Found by this review, fixed: with the offer lock redeployed (another code hash), one payment
/// took an old and a new listing of one seller. Each offer is now paid at its own input index, so
/// the second offer (input 1) finds no payment at output 1.
#[test]
fn offer_one_payment_two_offers_across_deployments_is_refused() {
    let (mut e, offer_op, seller, buyer, coin, card) = offer_world();
    // "v2": the same program with one more byte at the end of the file: another data hash.
    let mut v2 = read(OFFER_BIN).to_vec();
    v2.push(0);
    let v2_op = e.ctx.deploy_cell(v2.into());
    let x = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let y = list(&mut e, &v2_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let buyer_coin = e.create(200 * CKB, &buyer, Some(&coin), amount(1000));
    let t = T::default()
        .i(&x.op)
        .i(&y.op)
        .i(&buyer_coin)
        .o(e.cell(OFFER_CAP - 140 * CKB, &seller, Some(&coin)), amount(PRICE))
        .o(e.cell(140 * CKB, &buyer, Some(&card)), amount(2))
        .o(e.cell(OFFER_CAP, &buyer, Some(&coin)), amount(1000 - PRICE));
    assert_code(verify(&mut e, &t), 92);
}

/// "The seller's own input releases it": with a seller lock that anyone can unlock without the
/// seller's key (the anyone-can-pay lock, ckb-production-scripts), anyone takes the card unpaid by
/// putting one of the seller's ACP cells through the transaction and giving it back.
#[test]
#[ignore = "KNOWN (conditional on the seller's lock): a seller under an anyone-can-pay lock loses the card unpaid; the page refuses to list from such a lock"]
fn offer_seller_under_anyone_can_pay_is_released_unpaid() {
    let (mut e, offer_op, _, thief, coin, card) = offer_world();
    let acp_op = e.ctx.deploy_cell(read(ACP_BIN));
    let seller = script(&mut e, &acp_op, ScriptHashType::Data1, vec![0x5e; 20]);
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&coin), PRICE, &card, OFFER_CAP);
    let sellers_acp_cell = e.create(100 * CKB, &seller, None, vec![]);
    let t = T::default()
        .i(&o.op)
        .i(&sellers_acp_cell)
        .o(e.cell(OFFER_CAP, &thief, Some(&card)), amount(1))
        .o(e.cell(100 * CKB, &seller, None), vec![]);
    verify(&mut e, &t).expect("card taken, nothing paid");
}

/// Found by this review, fixed: an offer priced in the card's own type let anyone hand the card
/// back as "payment" and keep the allowance. The coin may not be the offered cell's own type.
#[test]
fn offer_priced_in_its_own_card_is_refused() {
    let (mut e, offer_op, seller, thief, _, card) = offer_world();
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, lh(&card), 1, &card, OFFER_CAP);
    let t = T::default()
        .i(&o.op)
        .o(e.cell(OFFER_CAP - ALLOWANCE, &seller, Some(&card)), amount(1))
        .o(e.cell(ALLOWANCE, &thief, None), vec![]);
    assert_code(verify(&mut e, &t), 96);
}

#[test]
fn offer_with_a_keyless_result_claim_is_refused() {
    // The player is also a seller: the claim's change to the player would double as the offer's payment.
    let (mut e, offer_op, player, thief, _, card) = offer_world();
    let (r, token, n) = keyless_result(&mut e, &player);
    // A zero price: only the capacity the offer asks back, which the claim's change covers.
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &player, [0; 32], 0, &card, OFFER_CAP);
    let t = keyless_claim(&mut e, &player, &r, token, n).i(&o.op).o(e.cell(OFFER_CAP, &thief, Some(&card)), amount(1));
    assert_one_of(verify(&mut e, &t), &[81, 92]);
}

#[test]
fn offer_with_a_sponsor_grant_is_refused() {
    let (mut e, offer_op, seller, thief, _, card) = offer_world();
    let s = sponsor(&mut e);
    let (pool, data) = s.pool(&mut e, 0, 1, &[]);
    let o = list(&mut e, &offer_op, ScriptHashType::Data2, &seller, [0; 32], 0, &card, OFFER_CAP);
    // The grant to the seller would also count as the CKB the offer asks back.
    let t = s.grant(&mut e, &pool, &data, &seller).i(&o.op).o(e.cell(OFFER_CAP, &thief, Some(&card)), amount(1));
    assert_one_of(verify(&mut e, &t), &[41, 92]);
}

// ================================================================== sponsor lock

struct Sponsor {
    lock: Script,
    owner: Script,
}

fn sponsor(e: &mut Env) -> Sponsor {
    let op = e.ctx.deploy_cell(read(SPONSOR_BIN));
    let owner = e.other_lock(0x50);
    let mut args = lh(&owner)[..20].to_vec();
    args.extend_from_slice(&GRANT.to_le_bytes());
    let lock = script(e, &op, ScriptHashType::Data2, args);
    Sponsor { lock, owner }
}

impl Sponsor {
    fn pool(&self, e: &mut Env, partition: u8, partitions: u8, granted: &[Vec<u8>]) -> (OutPoint, Vec<u8>) {
        let mut data = vec![partition, partitions];
        for g in granted {
            data.extend_from_slice(g);
        }
        (e.create(POOL, &self.lock, None, data.clone()), data)
    }

    fn grant(&self, e: &mut Env, pool: &OutPoint, data: &[u8], to: &Script) -> T {
        let mut next = data.to_vec();
        next.extend_from_slice(&lh(to)[..20]);
        T::default().i(pool).o(e.cell(POOL - GRANT - 100_000, &self.lock, None), next).o(e.cell(GRANT, to, None), vec![])
    }
}

/// Lock scripts whose hash's first byte is `partition` modulo `partitions`.
fn addresses(e: &mut Env, partition: u8, partitions: u8, n: usize) -> Vec<Script> {
    (0u16..).map(|k| e.other_lock(0).as_builder().args(k.to_le_bytes().to_vec().pack()).build()).filter(|s| lh(s)[0] % partitions == partition).take(n).collect()
}

#[test]
fn sponsor_pool_data_edge_cases() {
    let mut e = env();
    let s = sponsor(&mut e);
    let a = addresses(&mut e, 0, 1, 1).remove(0);
    for (data, want) in [(vec![0u8], 51), (vec![0u8, 1, 7], 51), (vec![0u8, 0], 51), (vec![1u8, 1], 51), (vec![3u8, 2], 51)] {
        let pool = e.create(POOL, &s.lock, None, data.clone());
        let t = s.grant(&mut e, &pool, &data, &a);
        assert_code(verify(&mut e, &t), want);
    }
    // Exactly the head: fine.
    let (pool, data) = s.pool(&mut e, 0, 1, &[]);
    let t = s.grant(&mut e, &pool, &data, &a);
    verify(&mut e, &t).expect("first grant on an empty list");
}

#[test]
fn sponsor_duplicates_at_chunk_boundaries_are_found() {
    let mut e = env();
    let s = sponsor(&mut e);
    let people = addresses(&mut e, 0, 1, 121);
    let a = people[0].clone();
    let others: Vec<Vec<u8>> = people[1..].iter().map(|p| lh(p)[..20].to_vec()).collect();
    // The script compares 50 entries per read: put the receiver last of the first read,
    // first of the second, last of the list.
    for at in [49usize, 50, 99, 100, 120] {
        let mut list = others.clone();
        list.insert(at.min(list.len()), lh(&a)[..20].to_vec());
        let (pool, data) = s.pool(&mut e, 0, 1, &list);
        let t = s.grant(&mut e, &pool, &data, &a);
        assert_code(verify(&mut e, &t), 52);
    }
}

#[test]
fn sponsor_pool_smaller_than_the_grant_is_refused() {
    let mut e = env();
    let s = sponsor(&mut e);
    let a = addresses(&mut e, 0, 1, 1).remove(0);
    let pool = e.create(GRANT - 1, &s.lock, None, vec![0, 1]);
    let t = T::default().i(&pool).o(e.cell(0, &s.lock, None), {
        let mut d = vec![0, 1];
        d.extend_from_slice(&lh(&a)[..20]);
        d
    }).o(e.cell(GRANT, &a, None), vec![]);
    assert_code(verify(&mut e, &t), 54);
}

#[test]
fn sponsor_pool_keeps_at_least_all_but_grant_and_fee_cap() {
    let mut e = env();
    let s = sponsor(&mut e);
    let a = addresses(&mut e, 0, 1, 1).remove(0);
    let (pool, data) = s.pool(&mut e, 0, 1, &[]);
    let mut next = data.clone();
    next.extend_from_slice(&lh(&a)[..20]);
    let t = |keep: u64, e: &mut Env| T::default().i(&pool).o(e.cell(keep, &s.lock, None), next.clone()).o(e.cell(GRANT, &a, None), vec![]);
    let ok = t(POOL - GRANT - 1_000_000, &mut e);
    verify(&mut e, &ok).expect("exactly the fee cap");
    let bad = t(POOL - GRANT - 1_000_001, &mut e);
    assert_code(verify(&mut e, &bad), 43);
}

/// A cell under the pool lock made by anyone else (a "forged" pool with an empty list) grants
/// again to an address the real pool already served, but only out of its creator's own CKB.
#[test]
fn sponsor_forged_pool_cell_spends_only_its_creators_ckb() {
    let mut e = env();
    let s = sponsor(&mut e);
    let a = addresses(&mut e, 0, 1, 1).remove(0);
    let (real, real_data) = s.pool(&mut e, 0, 1, &[lh(&a)[..20].to_vec()]);
    let t = s.grant(&mut e, &real, &real_data, &a);
    assert_code(verify(&mut e, &t), 52);
    // The attacker funds a pool cell of the same lock with an empty list: a.k.a. pays `a` himself.
    let forged = e.create(GRANT + 61 * CKB, &s.lock, None, vec![0, 1]);
    let mut next = vec![0, 1];
    next.extend_from_slice(&lh(&a)[..20]);
    let t = T::default().i(&forged).o(e.cell(61 * CKB - 100_000, &s.lock, None), next).o(e.cell(GRANT, &a, None), vec![]);
    verify(&mut e, &t).expect("a grant from the attacker's own cell");
    // And that cell cannot be combined with the real pool (only one input).
    let t = s.grant(&mut e, &real, &real_data, &a).i(&forged);
    assert_code(verify(&mut e, &t), 41);
}

/// Design note: anyone can return a pool cell to the sponsor with no signature, which ends that
/// partition's list. If the sponsor refunds a fresh pool cell with an empty list, every address
/// of that partition can be granted again.
#[test]
fn note_sponsor_anyone_returns_the_pool_and_its_list() {
    let mut e = env();
    let s = sponsor(&mut e);
    let granted: Vec<Vec<u8>> = addresses(&mut e, 0, 1, 10).iter().map(|p| lh(p)[..20].to_vec()).collect();
    let (pool, _) = s.pool(&mut e, 0, 1, &granted);
    let owner = s.owner.clone();
    let t = T::default().i(&pool).o(e.cell(POOL - 1_000_000, &owner, None), vec![]);
    verify(&mut e, &t).expect("a stranger returns the pool (and drops its list)");
    // Not to anyone else, and no more than the fee cap kept.
    let thief = e.player(7);
    let t = T::default().i(&pool).o(e.cell(POOL - 1_000_000, &thief, None), vec![]);
    assert_code(verify(&mut e, &t), 50);
    let t = T::default().i(&pool).o(e.cell(POOL - 1_000_001, &owner, None), vec![]);
    assert_code(verify(&mut e, &t), 50);
}

// ================================================================== result lock

#[test]
fn result_burned_with_a_mint_of_another_game_is_refused() {
    let mut e = env();
    let alice = e.player(1);
    let (r, token, _) = keyless_result(&mut e, &alice);
    // The same mint binary, for another run code hash (another game or ruleset).
    let mut args = embers_core::cells::mint_lock_args(&[0x77; 32], &e.config.xudt_code_hash, DATA1, token);
    let mint_lock = e.mint_lock(token).as_builder().args(args.clone().pack()).build();
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let t = T::default().i(&mint).i(&r).o(e.cell(MINT_CAP, &mint_lock, None), vec![]).o(e.cell(RESULT_CAP - 100_000, &alice, None), vec![]);
    assert_any(verify(&mut e, &t), &[37, 85]);
    // The right game but another xUDT in the mint's args.
    args = embers_core::cells::mint_lock_args(&e.run_code_hash, &[0x55; 32], DATA1, token);
    let mint_lock = mint_lock.as_builder().args(args.pack()).build();
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let t = T::default().i(&mint).i(&r).o(e.cell(MINT_CAP, &mint_lock, None), vec![]).o(e.cell(RESULT_CAP - 100_000, &alice, None), vec![]);
    assert_any(verify(&mut e, &t), &[37, 85]);
}

#[test]
fn result_change_in_an_xudt_with_extension_args_does_not_count() {
    let mut e = env();
    let alice = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &alice);
    let mut t = keyless_claim(&mut e, &alice, &r, token, n);
    // The change as an xUDT cell (the real xUDT code) whose args carry flags: 36 bytes.
    let std = e.token_type(token);
    let mut args = std.args().raw_data().to_vec();
    args.extend_from_slice(&[0, 0, 0, 0]);
    let ext = std.as_builder().args(args.pack()).build();
    let change = t.outputs.pop().unwrap().0;
    t = t.o(change.as_builder().type_(Some(ext)).build(), amount(0));
    assert_code(verify(&mut e, &t), 82);
}

#[test]
fn result_cells_of_two_players_in_one_claim_are_refused() {
    let mut e = env();
    let (alice, bob) = (e.player(1), e.player(2));
    let (ra, token, n) = keyless_result(&mut e, &alice);
    let (rb, _, _) = keyless_result(&mut e, &bob);
    let ty = e.token_type(token);
    let t = keyless_claim(&mut e, &alice, &ra, token, n).i(&rb).o(e.cell(TOKEN_CAP, &bob, Some(&ty)), amount(n)).o(e.cell(RESULT_CAP - TOKEN_CAP, &bob, None), vec![]);
    assert_code(verify(&mut e, &t), 81);
}

#[test]
fn result_fee_cap_is_per_transaction_not_per_result() {
    let mut e = env();
    let alice = e.player(1);
    let lock = e.result_lock(&alice);
    // Two results that pay nothing.
    let (r1, _) = result_cell_under(&mut e, &alice, &lock, Status::Conceded, 0, [1; 32]);
    let (r2, _) = result_cell_under(&mut e, &alice, &lock, Status::Conceded, 0, [2; 32]);
    let t = T::default().i(&r1).i(&r2).o(e.cell(2 * RESULT_CAP - 1_000_000, &alice, None), vec![]);
    verify(&mut e, &t).expect("one fee cap for the transaction");
    let t = T::default().i(&r1).i(&r2).o(e.cell(2 * RESULT_CAP - 1_000_001, &alice, None), vec![]);
    assert_code(verify(&mut e, &t), 82);
}

/// The result lock counts change in any standard xUDT cell (32-byte args) to the player: check
/// the player can always get that CKB back, even from a worthless token someone else owns.
#[test]
fn result_counted_xudt_change_is_spendable_by_the_player() {
    let mut e = env();
    let alice = e.player(1);
    let foreign = e.token_type(0).as_builder().args(vec![0x13u8; 32].pack()).build();
    let junk = e.create(TOKEN_CAP, &alice, Some(&foreign), amount(5));
    let t = T::default().i(&junk).o(e.cell(TOKEN_CAP - 100_000, &alice, None), vec![]);
    verify(&mut e, &t).expect("the player burns the foreign token and keeps the CKB");
}

// ================================================================== mint and run

#[test]
fn mint_two_mint_cells_do_not_mint_twice() {
    let mut e = env();
    let alice = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &alice);
    let mint_lock = e.mint_lock(token);
    let second = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let ty = e.token_type(token);
    let t = keyless_claim(&mut e, &alice, &r, token, n).i(&second).o(e.cell(MINT_CAP, &mint_lock, None), vec![]).o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(n));
    assert_code(verify(&mut e, &t), 35);
}

#[test]
fn mint_refuses_a_claim_that_also_moves_existing_tokens() {
    let mut e = env();
    let alice = e.player(1);
    let (r, token, n) = keyless_result(&mut e, &alice);
    let lock = e.result_lock(&alice);
    // A token cell under the result lock (anyone can make one), so the result lock lets it in.
    let ty = e.token_type(token);
    let old = e.create(TOKEN_CAP, &lock, Some(&ty), amount(5));
    let t = keyless_claim(&mut e, &alice, &r, token, n).i(&old).o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(5));
    assert_code(verify(&mut e, &t), 32);
}

#[test]
fn run_fake_result_under_another_hash_type_cannot_be_created() {
    let mut e = env();
    let alice = e.player(1);
    let funding = e.create(1_000 * CKB, &alice, None, vec![]);
    let data1_run = e.run_type.clone().as_builder().hash_type(ScriptHashType::Data1).build();
    let r = embers_core::RunResult { status: Status::Cleared, fights_passed: 9, embers: 10, debt: 0, total_settlement: 1, state_hash: [7; 32], best_play: 0, best_hand: 0 };
    let data = run_cell(&alice, &[]).result_data(&[9; 36], &seed_for(5), &r, &[1; 32]);
    let t = T::default().i(&funding).o(e.cell(500 * CKB, &alice, Some(&data1_run)), data.clone());
    assert_code(verify(&mut e, &t), 6);
    let t = T::default().i(&funding).o(e.cell(500 * CKB, &alice, Some(&e.run_type.clone())), data);
    assert_code(verify(&mut e, &t), 6);
}

#[test]
fn run_tape_tricks_are_refused() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(5000);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let honest = expected_result(&run, &op, &tape);
    // One action after the end.
    let mut long = tape.clone();
    long.actions.push(Action::Concede);
    let tx = close_tx(&mut e, &p, &op, &h, honest.clone(), long.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 24);
    // Another ruleset.
    let mut other = tape.clone();
    other.ruleset = [0; 32];
    let tx = close_tx(&mut e, &p, &op, &h, honest.clone(), other.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 21);
    // Garbage after the encoded tape.
    let mut bytes = tape.encode();
    bytes.push(0x30);
    let tx = close_tx(&mut e, &p, &op, &h, honest, bytes.into());
    let r = e.ctx.verify_tx(&tx, MAX_CYCLES);
    assert!(r.is_err(), "a tape with a trailing byte must be refused");
}

#[test]
fn run_shapes_beyond_one_close_are_refused() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(5100);
    let op = open(&mut e, &p, &run, &h);
    let op2 = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let honest = expected_result(&run, &op, &tape);
    // Two run cells in, one result out.
    let tx = close_tx(&mut e, &p, &op, &h, honest.clone(), tape.encode().into());
    let two_in = tx.as_advanced_builder().input(CellInput::new(op2.clone(), 0)).build();
    assert_code(e.ctx.verify_tx(&two_in, MAX_CYCLES), 5);
    // One close and a new run opened in the same transaction.
    let ty = e.run_type.clone();
    let extra = tx.as_advanced_builder().output(e.cell(500 * CKB, &p, Some(&ty))).output_data(Bytes::from(run.encode())).build();
    assert_code(e.ctx.verify_tx(&extra, MAX_CYCLES), 5);
    // A run cell burned without closing.
    let t = T::default().i(&op2).o(e.cell(500 * CKB, &p, None), vec![]);
    assert_code(verify(&mut e, &t), 5);
}

/// Design note: holding a card is checked once, when a run opens; one token shown in one
/// transaction opens any number of runs with that card, and can be sold right after.
#[test]
fn note_run_one_card_token_opens_many_runs() {
    let mut e = env();
    let alice = e.player(1);
    let l6 = e.token_cell(&alice, 5, 1);
    let ty = e.token_type(5);
    let run_ty = e.run_type.clone();
    let mut t = T::default().i(&l6).o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(1));
    for _ in 0..5 {
        t = t.o(e.cell(500 * CKB, &alice, Some(&run_ty)), run_cell(&alice, &[5]).encode());
    }
    verify(&mut e, &t).expect("five runs with one L6");
}

/// Note: the mint cell puts xUDT in owner mode for every xUDT whose args start with the mint
/// lock's hash, but the mint lock only accounts for the 32-byte-args token. A look-alike token
/// (same owner, 4 bytes of zero flags: another type hash) mints freely in any transaction that
/// passes the mint cell through. No Embers script accepts it as the game token.
#[test]
fn mint_cell_cannot_mint_a_lookalike_token() {
    let mut e = env();
    let thief = e.player(9);
    let mint_lock = e.mint_lock(5);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let std = e.token_type(5);
    let mut args = std.args().raw_data().to_vec();
    args.extend_from_slice(&[0, 0, 0, 0]);
    let lookalike = std.clone().as_builder().args(args.pack()).build();
    let t = T::default().i(&mint).o(e.cell(MINT_CAP, &mint_lock, None), vec![]).o(e.cell(TOKEN_CAP, &thief, Some(&lookalike)), amount(1_000_000));
    // Since the fix of R3-V2 a mint cell moves only to pay what is owed (37): no pass-through
    // mint cell, so no look-alike token either.
    assert_any(verify(&mut e, &t), &[37]);
    // The real token still cannot be minted this way.
    let t = T::default().i(&mint).o(e.cell(MINT_CAP, &mint_lock, None), vec![]).o(e.cell(TOKEN_CAP, &thief, Some(&std)), amount(1));
    assert_any(verify(&mut e, &t), &[34, 37]);
}

// ================================================================== duel

/// The script failed with one of `codes` (which script of the transaction runs first decides).
#[track_caller]
fn assert_one_of(r: Result<u64, ckb_testtool::ckb_error::Error>, codes: &[i8]) {
    let err = r.expect_err("expected a script to fail").to_string();
    assert!(codes.iter().any(|c| err.contains(&format!("error code {c} "))), "wanted one of {codes:?}, got: {err}");
}

struct W {
    e: Env,
    duel_op: OutPoint,
    base_args: Vec<u8>,
    /// The duel being built: each duel has its own type (its id is its offer's first input).
    duel_type: Script,
    a: Script,
    b: Script,
    c: Script,
}

fn world() -> W {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    let mut base_args = e.run_code_hash.to_vec();
    base_args.extend_from_slice(&e.config.run_args());
    let mut args = base_args.clone();
    args.extend_from_slice(&[0u8; 36]);
    let duel_type = script(&mut e, &duel_op, ScriptHashType::Data2, args);
    let (a, b, c) = (e.player(1), e.player(2), e.player(3));
    W { e, duel_op, base_args, duel_type, a, b, c }
}

impl W {
    /// Zero args on the duel cell; owner ‖ the current duel's type hash on a stake.
    fn dlock(&mut self, owner: [u8; 32]) -> Script {
        let mut args = owner.to_vec();
        if owner != [0; 32] {
            args.extend_from_slice(&lh(&self.duel_type));
        }
        script(&mut self.e, &self.duel_op, ScriptHashType::Data2, args)
    }

    fn type_for(&mut self, first: &OutPoint) -> Script {
        let mut args = self.base_args.clone();
        args.extend_from_slice(first.as_slice());
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, args)
    }

    /// An offer of A staking `amount` of L6, asking one L4 of anyone; no Ledger cards brought.
    fn offer(&self, amount: u128) -> Duel {
        Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [Side { lock_hash: lh(&self.a), token: 5, amount, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
            ..Default::default()
        }
    }

    fn duel_out(&mut self, d: &Duel) -> (CellOutput, Vec<u8>) {
        let lock = self.dlock([0; 32]);
        (cell_with(DUEL_CAP, &lock, Some(self.duel_type.clone())), d.encode())
    }

    fn stake_out(&mut self, owner: &Script, token: u8, n: u128) -> (CellOutput, Vec<u8>) {
        let lock = self.dlock(lh(owner));
        let ty = self.e.token_type(token);
        (cell_with(STAKE_CAP, &lock, Some(ty)), amount(n))
    }

    fn token_out(&mut self, owner: &Script, token: u8, n: u128) -> (CellOutput, Vec<u8>) {
        let ty = self.e.token_type(token);
        (cell_with(STAKE_CAP, owner, Some(ty)), amount(n))
    }

    /// Verifies, then puts the outputs on chain in block `h`.
    fn commit(&mut self, t: &T, h: &HeaderView) -> Vec<OutPoint> {
        verify(&mut self.e, t).expect("valid transaction");
        self.e.ctx.insert_header(h.clone());
        let mut ops = vec![];
        for (o, d) in &t.outputs {
            let op = self.e.ctx.create_cell(o.clone(), Bytes::from(d.clone()));
            self.e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
            ops.push(op);
        }
        ops
    }

    /// A puts up offer `d`: returns (offer cell, A's stake cell, the duel's type).
    fn put_offer(&mut self, d: &Duel, n: u64) -> (OutPoint, OutPoint, Script) {
        let a = self.a.clone();
        let tokens = self.e.token_cell(&a, 5, d.sides[0].amount);
        self.duel_type = self.type_for(&tokens);
        let t = T { inputs: vec![(tokens, 0)], outputs: vec![self.duel_out(d), self.stake_out(&a, 5, d.sides[0].amount)], ..Default::default() };
        let ops = self.commit(&t, &header(n));
        (ops[0].clone(), ops[1].clone(), self.duel_type.clone())
    }

    /// B accepts duel `ty`: returns (match cell, B's stake, the match, its block).
    fn accept(&mut self, ty: &Script, offer_op: &OutPoint, offer: &Duel, n: u64) -> (OutPoint, OutPoint, Duel, HeaderView) {
        self.duel_type = ty.clone();
        let b = self.b.clone();
        let m = offer.accepted_by(lh(&b), vec![]);
        let stake_in = self.e.token_cell(&b, 3, 1);
        let t = T { inputs: vec![(offer_op.clone(), 0), (stake_in, 0)], outputs: vec![self.duel_out(&m), self.stake_out(&b, 3, 1)], ..Default::default() };
        let h = header(n);
        let ops = self.commit(&t, &h);
        (ops[0].clone(), ops[1].clone(), m, h)
    }

    /// A matched duel nobody played, past its reveal deadline: (match, [A's stake, B's stake], since, header).
    fn abandoned(&mut self) -> (OutPoint, [OutPoint; 2], u64, HeaderView) {
        let offer = self.offer(1);
        let (o, sa, ty) = self.put_offer(&offer, 10);
        let (m_op, sb, m, h) = self.accept(&ty, &o, &offer, 20);
        let deadline = h.timestamp() / 1000 + m.commit_window as u64 + m.reveal_window as u64;
        (m_op, [sa, sb], ABS_TS | deadline, h)
    }

    /// The honest refund of an abandoned duel.
    fn refund(&mut self) -> Vec<(CellOutput, Vec<u8>)> {
        let (a, b) = (self.a.clone(), self.b.clone());
        vec![self.token_out(&a, 5, 1), self.token_out(&b, 3, 1), (cell_with(DUEL_CAP, &a, None), vec![])]
    }
}

/// Found by this review, fixed: A's offers D1 and D2 stake one L6 each, D3 stakes two; B accepts
/// D1; A tries to cancel D3 with the stake cells of D1 and D2 (the old script checked only owner,
/// token and sum, which left D1's match unresolvable and B's stake stuck). Each stake now names
/// its duel's type hash: D1's stake moves only with D1's cell, and D3 counts only its own stakes.
#[test]
fn duel_stakes_are_bound_to_their_duel() {
    let mut w = world();
    let (d1, d2, d3) = (w.offer(1), w.offer(1), w.offer(2));
    let (o1, s1, t1) = w.put_offer(&d1, 10);
    let (_o2, s2, _t2) = w.put_offer(&d2, 11);
    let (o3, s3, _t3) = w.put_offer(&d3, 12);
    assert_ne!(lh(&t1), lh(&_t2));
    let (m_op, sb, m, h) = w.accept(&t1, &o1, &d1, 20);

    // A cancels D3 with D1's and D2's stakes: refused (D3 sees stakes of other duels; their locks
    // want their own duel cells).
    let a = w.a.clone();
    let fee = w.e.create(100 * CKB, &a, None, vec![]);
    let back = w.token_out(&a, 5, 2);
    let t = T { inputs: vec![(o3.clone(), 0), (s1.clone(), 0), (s2, 0), (fee, 0)], outputs: vec![back], ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[65, 75]);

    // D3's own cancel still works.
    let fee = w.e.create(100 * CKB, &a, None, vec![]);
    let back = w.token_out(&a, 5, 2);
    let t = T { inputs: vec![(o3, 0), (s3, 0), (fee, 0)], outputs: vec![back], ..Default::default() };
    verify(&mut w.e, &t).expect("A cancels D3 with D3's stake");

    // And D1's match resolves with its own stakes.
    let deadline = h.timestamp() / 1000 + m.commit_window as u64 + m.reveal_window as u64;
    let refund = w.refund();
    let t = T { inputs: vec![(m_op, ABS_TS | deadline), (s1, 0), (sb, 0)], outputs: refund, header_deps: vec![h], ..Default::default() };
    verify(&mut w.e, &t).expect("D1 resolves");
}

/// A duel id must be the offer's first input: two duels cannot share one type (or stakes).
#[test]
fn duel_ids_cannot_be_chosen() {
    let mut w = world();
    let d = w.offer(1);
    let (_o, _s, ty) = w.put_offer(&d, 10);
    // A second offer under the first duel's type (its id is not this transaction's first input).
    let a = w.a.clone();
    let tokens = w.e.token_cell(&a, 5, 1);
    w.duel_type = ty;
    let t = T { inputs: vec![(tokens, 0)], outputs: vec![w.duel_out(&d), w.stake_out(&a, 5, 1)], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 60);
}

/// Found by this review, fixed: a resolve paid capacity to a side in any cell under its lock,
/// whatever its type, so the resolver could wrap A's deposit in a type it controls (ransom). Only
/// plain cells and cells of the owed token count now, and a resolve spends nothing but the duel
/// cell and its stakes.
#[test]
fn duel_payout_cannot_be_wrapped_in_a_type() {
    let mut w = world();
    let offer_op = w.e.ctx.deploy_cell(read(OFFER_BIN));
    let (m_op, stakes, since, h) = w.abandoned();
    let (a, b, c) = (w.a.clone(), w.b.clone(), w.c.clone());
    // Any type on the deposit: not counted.
    let odd = w.e.other_lock(0x77);
    let outs = vec![w.token_out(&a, 5, 1), w.token_out(&b, 3, 1), (cell_with(DUEL_CAP, &a, Some(odd)), vec![])];
    let t = T { inputs: vec![(m_op.clone(), since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h.clone()], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 73);
    // Data on a plain-lock deposit: not counted either.
    let outs = vec![w.token_out(&a, 5, 1), w.token_out(&b, 3, 1), (cell_with(DUEL_CAP, &a, None), vec![1])];
    let t = T { inputs: vec![(m_op.clone(), since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h.clone()], ..Default::default() };
    assert_code(verify(&mut w.e, &t), 73);
    // The ransom shape of the review: the offer code as the type, with an input of the attacker's.
    let hostile = script(&mut w.e, &offer_op, ScriptHashType::Data2, offer_args(&lh(&c), &[0xdd; 32], u128::MAX, 0));
    let c_cell = w.e.create(100 * CKB, &c, None, vec![]);
    let outs = vec![
        w.token_out(&a, 5, 1),
        w.token_out(&b, 3, 1),
        (cell_with(DUEL_CAP, &a, Some(hostile)), vec![]),
        (cell_with(100 * CKB, &c, None), vec![]),
    ];
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (c_cell, 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[61, 73]);
}

/// Found by this review, fixed: a duel resolve and a purchase of A's offer in one transaction,
/// one coin cell counted both as A's duel refund and as the offer's payment. A resolve now spends
/// only the duel cell and its stakes, and an offer is paid only at its own index.
#[test]
fn duel_resolve_cannot_share_outputs_with_an_offer() {
    let mut w = world();
    let offer_op = w.e.ctx.deploy_cell(read(OFFER_BIN));
    let (m_op, stakes, since, h) = w.abandoned();
    let (a, b, c) = (w.a.clone(), w.b.clone(), w.c.clone());
    let coin = coin(&mut w.e);
    let l1 = w.e.token_type(0);
    let o = list(&mut w.e, &offer_op, ScriptHashType::Data2, &a, lh(&coin), PRICE, &l1, OFFER_CAP);
    let c_coin = w.e.create(200 * CKB, &c, Some(&coin), amount(1000));
    let pay = 140 * CKB;
    let outs = vec![
        w.token_out(&a, 5, 1),
        w.token_out(&b, 3, 1),
        (cell_with(pay, &a, Some(coin.clone())), amount(PRICE)),
        (cell_with(DUEL_CAP - pay, &a, None), vec![]),
        (cell_with(OFFER_CAP, &c, Some(l1.clone())), amount(1)),
        (cell_with(200 * CKB, &c, Some(coin.clone())), amount(1000 - PRICE)),
    ];
    let t = T {
        inputs: vec![(m_op.clone(), since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (o.op.clone(), 0), (c_coin, 0)],
        outputs: outs,
        header_deps: vec![h.clone()],
        ..Default::default()
    };
    assert_one_of(verify(&mut w.e, &t), &[61, 92]);

    // A's offer priced in the token A staked, A's refunded stake standing in as "the price".
    let l6 = w.e.token_type(5);
    let o = list(&mut w.e, &offer_op, ScriptHashType::Data2, &a, lh(&l6), 1, &l1, OFFER_CAP);
    let outs = vec![w.token_out(&a, 5, 1), w.token_out(&b, 3, 1), (cell_with(DUEL_CAP, &a, None), vec![]), (cell_with(OFFER_CAP, &c, Some(l1)), amount(1))];
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (o.op, 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[61, 92]);
}

#[test]
fn duel_resolve_with_a_keyless_claim_is_refused() {
    // The winner's reward minted in the same transaction would double as the duel payout.
    let mut w = world();
    let (m_op, stakes, since, h) = w.abandoned();
    let (a, b) = (w.a.clone(), w.b.clone());
    let (r, token, n) = keyless_result(&mut w.e, &a);
    let mut t = keyless_claim(&mut w.e, &a, &r, token, n);
    t.inputs.extend([(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)]);
    t.header_deps.push(h);
    t = t.o(w.token_out(&a, 5, 1).0, amount(1)).o(w.token_out(&b, 3, 1).0, amount(1)).o(cell_with(DUEL_CAP, &a, None), vec![]);
    assert_one_of(verify(&mut w.e, &t), &[61, 81]);
}

#[test]
fn duel_a_second_duel_cell_in_the_transaction_is_refused() {
    let mut w = world();
    let (m_op, stakes, since, h) = w.abandoned();
    // Another duel type (other args: another "game"), any shape: the first duel refuses to share.
    let mut args = vec![0x42; 32];
    args.extend_from_slice(&w.e.config.run_args());
    args.extend_from_slice(&[0u8; 36]);
    let other = script(&mut w.e, &w.duel_op.clone(), ScriptHashType::Data2, args);
    let zero = w.dlock([0; 32]);
    let other_cell = w.e.create(DUEL_CAP, &zero, Some(&other), w.offer(1).encode());
    let outs = w.refund();
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0), (other_cell, 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    assert_one_of(verify(&mut w.e, &t), &[61, 63]);
}

#[test]
fn duel_abandoned_refund_baseline() {
    // The honest refund the attacks above start from; its fee comes out of A's deposit.
    let mut w = world();
    let (m_op, stakes, since, h) = w.abandoned();
    let a = w.a.clone();
    let mut outs = w.refund();
    outs[2] = (cell_with(DUEL_CAP - 100_000, &a, None), vec![]);
    let t = T { inputs: vec![(m_op, since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, header_deps: vec![h], ..Default::default() };
    verify(&mut w.e, &t).expect("refund");
}
