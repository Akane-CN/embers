//! The offer lock: a card for sale on L1, taken by whoever pays the seller in the same transaction.
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script};
use ckb_testtool::ckb_types::prelude::*;
use ckb_testtool::context::Context;

const MAX_CYCLES: u64 = 100_000_000;
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const CKB: u64 = 100_000_000;
const EMB: u128 = 100_000_000;
const PRICE: u128 = 250 * EMB;
const OFFER_CAP: u64 = 300 * CKB;
const ALLOWANCE: u64 = 160 * CKB;

struct Env {
    ctx: Context,
    offer_op: OutPoint,
    lock_op: OutPoint,
    seller: Script,
    buyer: Script,
    coin: Script,
    card: Script,
}

fn env() -> Env {
    let mut ctx = Context::default();
    let offer_op = ctx.deploy_cell(std::fs::read(OFFER_BIN).expect("build ../embers-offer").into());
    let lock_op = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
    let seller = ctx.build_script(&lock_op, vec![1].into()).unwrap();
    let buyer = ctx.build_script(&lock_op, vec![2].into()).unwrap();
    // Token types: always-success scripts with distinct args stand in for the coin and the card xUDT.
    let coin = ctx.build_script(&lock_op, vec![0xc0; 32].into()).unwrap();
    let card = ctx.build_script(&lock_op, vec![0xca; 32].into()).unwrap();
    Env { ctx, offer_op, lock_op, seller, buyer, coin, card }
}

fn offer_lock(e: &mut Env, price: u128) -> Script {
    let mut a = e.seller.calc_script_hash().as_slice().to_vec();
    a.extend_from_slice(e.coin.calc_script_hash().as_slice());
    a.extend_from_slice(&price.to_le_bytes());
    a.extend_from_slice(&ALLOWANCE.to_le_bytes());
    e.ctx.build_script_with_hash_type(&e.offer_op, ScriptHashType::Data2, a.into()).unwrap()
}

fn amount(n: u128) -> Bytes {
    Bytes::from(n.to_le_bytes().to_vec())
}

/// A card listed at `price`, and a coin cell of the buyer's holding `coins`.
fn listed(e: &mut Env, price: u128, coins: u128) -> (OutPoint, OutPoint) {
    let lock = offer_lock(e, price);
    let offer = e.ctx.create_cell(CellOutput::new_builder().capacity(OFFER_CAP).lock(lock).type_(Some(e.card.clone()).pack()).build(), amount(1));
    let coin = e.ctx.create_cell(CellOutput::new_builder().capacity(200 * CKB).lock(e.buyer.clone()).type_(Some(e.coin.clone()).pack()).build(), amount(coins));
    (offer, coin)
}

fn cell(cap: u64, lock: &Script, ty: Option<&Script>) -> CellOutput {
    CellOutput::new_builder().capacity(cap).lock(lock.clone()).type_(ty.cloned().pack()).build()
}

/// The honest purchase: the price to the seller at the offer's own index (0), the
/// card to the buyer, the change back.
fn buy(e: &Env, offer: &OutPoint, coin: &OutPoint, pay: u128, coins: u128) -> TransactionView {
    TransactionBuilder::default()
        .input(CellInput::new(offer.clone(), 0))
        .input(CellInput::new(coin.clone(), 0))
        .output(cell(OFFER_CAP - 142 * CKB, &e.seller, Some(&e.coin)))
        .output_data(amount(pay))
        .output(cell(142 * CKB, &e.buyer, Some(&e.card)))
        .output_data(amount(1))
        .output(cell(199 * CKB, &e.buyer, Some(&e.coin)))
        .output_data(amount(coins - pay))
        .build()
}

fn code(r: Result<u64, ckb_testtool::ckb_error::Error>, want: i8) {
    let err = r.expect_err("expected failure").to_string();
    assert!(err.contains(&format!("error code {want} ")), "wanted {want}, got {err}");
}

#[test]
fn anyone_takes_the_card_by_paying_the_seller() {
    let mut e = env();
    let (offer, coin) = listed(&mut e, PRICE, 1000 * EMB);
    let tx = e.ctx.complete_tx(buy(&e, &offer, &coin, PRICE, 1000 * EMB));
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("a paid purchase");
    println!("buy: {cycles} cycles");
}

#[test]
fn the_seller_is_paid_in_full_in_cells_they_can_spend() {
    let mut e = env();
    let (offer, coin) = listed(&mut e, PRICE, 1000 * EMB);
    // Short by one unit.
    let tx = e.ctx.complete_tx(buy(&e, &offer, &coin, PRICE - 1, 1000 * EMB));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 92);

    // Paid in another token.
    let other = e.ctx.build_script(&e.lock_op, vec![0x0e; 32].into()).unwrap();
    let t = buy(&e, &offer, &coin, PRICE, 1000 * EMB);
    let outs: Vec<CellOutput> = t.outputs().into_iter().collect();
    let wrong = t.as_advanced_builder().set_outputs(vec![cell(OFFER_CAP - 142 * CKB, &e.seller, Some(&other)), outs[1].clone(), outs[2].clone()]).build();
    let wrong = e.ctx.complete_tx(wrong);
    code(e.ctx.verify_tx(&wrong, MAX_CYCLES), 92);

    // The CKB of the offer cell kept by the buyer beyond the allowance.
    let t = buy(&e, &offer, &coin, PRICE, 1000 * EMB);
    let outs: Vec<CellOutput> = t.outputs().into_iter().collect();
    let short = t.as_advanced_builder().set_outputs(vec![cell(100 * CKB, &e.seller, Some(&e.coin)), outs[1].clone(), outs[2].clone()]).build();
    let short = e.ctx.complete_tx(short);
    code(e.ctx.verify_tx(&short, MAX_CYCLES), 93);

    // Coin data that is not a plain 16-byte amount does not count.
    let t = buy(&e, &offer, &coin, PRICE, 1000 * EMB);
    let mut data: Vec<Bytes> = t.outputs_data().into_iter().map(|d| d.raw_data()).collect();
    let mut long = PRICE.to_le_bytes().to_vec();
    long.push(0);
    data[0] = Bytes::from(long);
    let odd = t.as_advanced_builder().set_outputs_data(data.into_iter().map(|d| d.pack()).collect::<Vec<_>>()).build();
    let odd = e.ctx.complete_tx(odd);
    code(e.ctx.verify_tx(&odd, MAX_CYCLES), 92);

    // Paid in full, but not at the offer's own index: it does not count.
    let t = buy(&e, &offer, &coin, PRICE, 1000 * EMB);
    let outs: Vec<CellOutput> = t.outputs().into_iter().collect();
    let data: Vec<Bytes> = t.outputs_data().into_iter().map(|d| d.raw_data()).collect();
    let moved = t
        .as_advanced_builder()
        .set_outputs(vec![outs[1].clone(), outs[0].clone(), outs[2].clone()])
        .set_outputs_data(vec![data[1].pack(), data[0].pack(), data[2].pack()])
        .build();
    let moved = e.ctx.complete_tx(moved);
    code(e.ctx.verify_tx(&moved, MAX_CYCLES), 92);
}

#[test]
fn the_coin_cannot_be_the_card_itself() {
    let mut e = env();
    // An offer priced in its own card type: handing the card back is no payment.
    let mut a = e.seller.calc_script_hash().as_slice().to_vec();
    a.extend_from_slice(e.card.calc_script_hash().as_slice());
    a.extend_from_slice(&1u128.to_le_bytes());
    a.extend_from_slice(&ALLOWANCE.to_le_bytes());
    let lock = e.ctx.build_script_with_hash_type(&e.offer_op, ScriptHashType::Data2, a.into()).unwrap();
    let offer = e.ctx.create_cell(cell(OFFER_CAP, &lock, Some(&e.card)), amount(1));
    let tx = TransactionBuilder::default()
        .input(CellInput::new(offer, 0))
        .output(cell(OFFER_CAP - ALLOWANCE, &e.seller, Some(&e.card)))
        .output_data(amount(1))
        .output(cell(ALLOWANCE, &e.buyer, None))
        .output_data(Bytes::new())
        .build();
    let tx = e.ctx.complete_tx(tx);
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 96);
}

#[test]
fn one_payment_takes_one_offer() {
    let mut e = env();
    let (a, coin) = listed(&mut e, PRICE, 1000 * EMB);
    let (b, _) = listed(&mut e, PRICE, 0);
    let t = buy(&e, &a, &coin, PRICE, 1000 * EMB);
    let two = t.as_advanced_builder().input(CellInput::new(b.clone(), 0)).output(cell(142 * CKB, &e.buyer, Some(&e.card))).output_data(amount(1)).build();
    let two = e.ctx.complete_tx(two);
    code(e.ctx.verify_tx(&two, MAX_CYCLES), 91);

    // The same code under another hash type is still this lock: still two offers.
    let mut args = e.seller.calc_script_hash().as_slice().to_vec();
    args.extend_from_slice(e.coin.calc_script_hash().as_slice());
    args.extend_from_slice(&PRICE.to_le_bytes());
    args.extend_from_slice(&ALLOWANCE.to_le_bytes());
    let data1 = e.ctx.build_script_with_hash_type(&e.offer_op, ScriptHashType::Data1, args.into()).unwrap();
    let c = e.ctx.create_cell(cell(OFFER_CAP, &data1, Some(&e.card)), amount(1));
    let t = buy(&e, &a, &coin, PRICE, 1000 * EMB);
    let two = t.as_advanced_builder().input(CellInput::new(c, 0)).output(cell(142 * CKB, &e.buyer, Some(&e.card))).output_data(amount(1)).build();
    let two = e.ctx.complete_tx(two);
    code(e.ctx.verify_tx(&two, MAX_CYCLES), 91);
}

#[test]
fn only_the_seller_takes_it_back_unpaid() {
    let mut e = env();
    let (offer, _) = listed(&mut e, PRICE, 0);
    let back = |e: &Env, extra: Option<OutPoint>| {
        let mut b = TransactionBuilder::default().input(CellInput::new(offer.clone(), 0));
        if let Some(x) = extra {
            b = b.input(CellInput::new(x, 0));
        }
        b.output(cell(OFFER_CAP, &e.buyer, Some(&e.card))).output_data(amount(1)).build()
    };
    // Anyone else, unpaid: refused.
    let tx = e.ctx.complete_tx(back(&e, None));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 92);
    // With an input of the seller's own lock (the seller's signature), anything goes:
    // withdrawing, or locking the card for a buyer who pays over Fiber.
    let mine = e.ctx.create_cell(cell(100 * CKB, &e.seller, None), Bytes::new());
    let tx = e.ctx.complete_tx(back(&e, Some(mine)));
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("the seller's own transaction");
}

#[test]
fn malformed_args_are_refused() {
    let mut e = env();
    let lock = e.ctx.build_script_with_hash_type(&e.offer_op, ScriptHashType::Data2, vec![0u8; 87].into()).unwrap();
    let offer = e.ctx.create_cell(cell(OFFER_CAP, &lock, Some(&e.card)), amount(1));
    let tx = TransactionBuilder::default().input(CellInput::new(offer, 0)).output(cell(OFFER_CAP, &e.buyer, Some(&e.card))).output_data(amount(1)).build();
    let tx = e.ctx.complete_tx(tx);
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 90);
}
