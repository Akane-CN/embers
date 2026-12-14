//! Adversarial tests, fourth round: the third-party async-claim-lock (fiber-claim-cell, the binary
//! deployed on testnet, `deps/async_claim_lock`) holding an Embers card (a Fiber card trade) or EMB
//! (bounty path B): who can take the card, the coin or the CKB, who can block a claim or a refund,
//! `since` timing, witness and hash-flag tricks, and the claim lock next to Embers scripts in one
//! transaction. Then the sponsor pool's lifecycle, duel + run combinations, and capacity rounding
//! that can make an honest transaction impossible.
//!
//! A refused attack asserts the script's error. An attack that goes through is
//! `#[ignore = "VULN: ..."]` and asserts success (run with `cargo test --release -- --ignored`).
//! Tests named `note_...` show behaviour that verifies but takes nothing from anyone.
//!
//! `verify_tx` in ckb-testtool runs the scripts only: it checks neither `since` maturity nor
//! occupied capacity. Where capacity decides whether a transaction can exist, the tests compute
//! the occupied capacity themselves (`occupied`).
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{Capacity, HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::content::RULES_VERSION;
use embers_core::duel::{Duel, Side};
use embers_core::rng::blake2b256;
use embers_core::Tape;

use crate::tests::*;

const CKB: u64 = 100_000_000;
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";
const SPONSOR_BIN: &str = "../embers-sponsor/target/riscv64imac-unknown-none-elf/release/embers-sponsor";
/// fiber-claim-cell's async-claim-lock, byte for byte as deployed on testnet (deps/README.md).
const CLAIM_BIN: &str = "deps/async_claim_lock";

const ABS_TS: u64 = 0x4000_0000_0000_0000;
/// The claim lock's (and the other scripts') fee cap: 0.01 CKB.
const FEE_CAP: u64 = 1_000_000;
const CLAIM_CAP: u64 = 300 * CKB;
const RECV: u64 = 150 * CKB;
/// The claim lock's expiry, unix seconds.
const EXPIRY: u64 = 1_800_000_000;
const PREIMAGE: [u8; 32] = [0x42; 32];
const OFFER_CAP: u64 = 300 * CKB;
const ALLOWANCE: u64 = 160 * CKB;
const DUEL_CAP: u64 = 1_000 * CKB;
const GRANT: u64 = 1_000 * CKB;
const MINT_CAP: u64 = 150 * CKB;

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
    witnesses: Vec<Bytes>,
    header_deps: Vec<HeaderView>,
}

impl T {
    fn i(mut self, op: &OutPoint) -> Self {
        self.inputs.push((op.clone(), 0));
        self
    }
    fn is(mut self, op: &OutPoint, since: u64) -> Self {
        self.inputs.push((op.clone(), since));
        self
    }
    fn o(mut self, out: CellOutput, data: Vec<u8>) -> Self {
        self.outputs.push((out, data));
        self
    }
    fn w(mut self, w: Bytes) -> Self {
        self.witnesses.push(w);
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
    for w in &t.witnesses {
        b = b.witness(w.pack());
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

/// A witness whose `lock` is `lock` (the claim lock reads the preimage there).
fn lock_witness(lock: &[u8]) -> Bytes {
    WitnessArgs::new_builder().lock(Some(Bytes::from(lock.to_vec()))).build().as_bytes()
}

fn type_witness(t: &[u8]) -> Bytes {
    WitnessArgs::new_builder().input_type(Some(Bytes::from(t.to_vec()))).build().as_bytes()
}

// ================================================================== the claim lock

/// A Fiber card trade: the seller's card waits under the claim lock for the buyer.
struct C {
    e: Env,
    claim_op: OutPoint,
    seller: Script,
    buyer: Script,
    thief: Script,
    card: Script,
}

fn cworld() -> C {
    let mut e = env();
    let claim_op = e.ctx.deploy_cell(read(CLAIM_BIN));
    let (seller, buyer, thief) = (e.player(1), e.player(2), e.player(9));
    let card = e.token_type(3);
    C { e, claim_op, seller, buyer, thief, card }
}

/// The claim lock's 89-byte args.
fn claim_args(flags: u8, hash: &[u8; 32], receiver: &Script, refund: &Script, expiry: u64, recv: u64) -> Vec<u8> {
    let mut a = vec![flags];
    a.extend_from_slice(hash);
    a.extend_from_slice(&lh(receiver)[..20]);
    a.extend_from_slice(&lh(refund)[..20]);
    a.extend_from_slice(&(ABS_TS | expiry).to_le_bytes());
    a.extend_from_slice(&recv.to_le_bytes());
    a
}

fn ckb_hash(b: &[u8]) -> [u8; 32] {
    blake2b256(&[b])
}

impl C {
    fn lock_with(&mut self, flags: u8, hash: &[u8; 32]) -> Script {
        let args = claim_args(flags, hash, &self.buyer, &self.seller, EXPIRY, RECV);
        script(&mut self.e, &self.claim_op.clone(), ScriptHashType::Data2, args)
    }
    /// The page's lock: ckb_hash, the seller's hash, for the buyer, refunding the seller.
    fn lock(&mut self) -> Script {
        self.lock_with(0, &ckb_hash(&PREIMAGE))
    }
    fn locked(&mut self, lock: &Script, n: u128) -> OutPoint {
        let card = self.card.clone();
        self.e.create(CLAIM_CAP, lock, Some(&card), amount(n))
    }
    fn buyer_out(&self, cap: u64, n: u128) -> (CellOutput, Vec<u8>) {
        (cell_with(cap, &self.buyer, Some(self.card.clone())), amount(n))
    }
    fn change_out(&self) -> (CellOutput, Vec<u8>) {
        (cell_with(CLAIM_CAP - RECV - FEE_CAP, &self.seller, None), vec![])
    }
    /// The honest claim: the card to the buyer, the change to the seller, the preimage in the lock.
    fn claim(&self, op: &OutPoint, n: u128) -> T {
        let (b, c) = (self.buyer_out(RECV, n), self.change_out());
        T::default().i(op).o(b.0, b.1).o(c.0, c.1).w(lock_witness(&PREIMAGE))
    }
    /// The honest refund: everything but the fee back to the seller, after expiry.
    fn refund(&self, op: &OutPoint, since: u64, n: u128) -> T {
        T::default().is(op, since).o(cell_with(CLAIM_CAP - FEE_CAP, &self.seller, Some(self.card.clone())), amount(n)).w(Bytes::new())
    }
}

/// With the preimage, the card goes only to the buyer, whole, in a cell the buyer can spend, and
/// the change only to the seller as plain CKB. A third party who sees the preimage (in the
/// mempool, or once the seller settles) can only send the honest claim for the buyer.
#[test]
fn fiber_card_claim_goes_only_to_the_buyer() {
    let mut c = cworld();
    let lock = c.lock();
    let op = c.locked(&lock, 2);
    let t = c.claim(&op, 2);
    verify(&mut c.e, &t).expect("the honest claim");

    // To the thief instead of the buyer.
    let mut t = c.claim(&op, 2);
    t.outputs[0].0 = cell_with(RECV, &c.thief, Some(c.card.clone()));
    assert_one_of(verify(&mut c.e, &t), &[22]);
    // One of the two tokens to the buyer, the other to the thief.
    let mut t = c.claim(&op, 1);
    t = t.o(cell_with(FEE_CAP / 2, &c.thief, Some(c.card.clone())), amount(1));
    assert_one_of(verify(&mut c.e, &t), &[44]);
    // The change to the thief, or wrapped in a type, or carrying data.
    let mut t = c.claim(&op, 2);
    t.outputs[1].0 = cell_with(CLAIM_CAP - RECV - FEE_CAP, &c.thief, None);
    assert_one_of(verify(&mut c.e, &t), &[26]);
    let junk = c.e.other_lock(0x77);
    let mut t = c.claim(&op, 2);
    t.outputs[1].0 = cell_with(CLAIM_CAP - RECV - FEE_CAP, &c.seller, Some(junk));
    assert_one_of(verify(&mut c.e, &t), &[41]);
    let mut t = c.claim(&op, 2);
    t.outputs[1].1 = vec![1];
    assert_one_of(verify(&mut c.e, &t), &[42]);
    // The buyer's card cell padded with data, short of the promised capacity, or of another type.
    let mut t = c.claim(&op, 2);
    t.outputs[0].1.extend_from_slice(&[0; 16]);
    assert_one_of(verify(&mut c.e, &t), &[42]);
    let mut t = c.claim(&op, 2);
    t.outputs[0].0 = cell_with(RECV - 1, &c.buyer, Some(c.card.clone()));
    assert_one_of(verify(&mut c.e, &t), &[23]);
    let other = c.e.token_type(4);
    let mut t = c.claim(&op, 2);
    t.outputs[0].0 = cell_with(RECV, &c.buyer, Some(other));
    assert_one_of(verify(&mut c.e, &t), &[40]);
    // The change and the buyer's cell swapped.
    let mut t = c.claim(&op, 2);
    t.outputs.swap(0, 1);
    assert_one_of(verify(&mut c.e, &t), &[22]);
}

/// The claim path needs the preimage of the hash under the algorithm the args name, in the
/// witness of the claim cell's own input, in `lock`, 32 bytes. Anything else is either refused or
/// falls to the refund path (which then needs the expiry).
#[test]
fn fiber_card_claim_needs_the_preimage_under_the_named_algorithm() {
    let mut c = cworld();
    let lock = c.lock();
    let op = c.locked(&lock, 1);
    // A wrong preimage.
    let mut t = c.claim(&op, 1);
    t.witnesses[0] = lock_witness(&[0x43; 32]);
    assert_one_of(verify(&mut c.e, &t), &[20]);
    // The sha256 flag on a ckb_hash payment hash: the buyer's preimage opens nothing.
    let lock256 = c.lock_with(1, &ckb_hash(&PREIMAGE));
    let op256 = c.locked(&lock256, 1);
    let t = c.claim(&op256, 1);
    assert_one_of(verify(&mut c.e, &t), &[20]);
    // A preimage of 31 or 33 bytes (a prefix trick on the hash input).
    let mut t = c.claim(&op, 1);
    t.witnesses[0] = lock_witness(&[0x42; 33]);
    assert_one_of(verify(&mut c.e, &t), &[13]);
    let mut t = c.claim(&op, 1);
    t.witnesses[0] = lock_witness(&[0x42; 31]);
    assert_one_of(verify(&mut c.e, &t), &[13]);
    // The preimage in input_type, or in a second witness: no lock field, so the refund path,
    // which needs an absolute-timestamp since.
    let mut t = c.claim(&op, 1);
    t.witnesses[0] = type_witness(&PREIMAGE);
    assert_one_of(verify(&mut c.e, &t), &[31]);
    let mut t = c.claim(&op, 1);
    t.witnesses = vec![Bytes::new(), lock_witness(&PREIMAGE)];
    assert_one_of(verify(&mut c.e, &t), &[31]);
    // A witness that is not WitnessArgs at all.
    let mut t = c.claim(&op, 1);
    t.witnesses[0] = Bytes::from(vec![0xff; 40]);
    assert_one_of(verify(&mut c.e, &t), &[4]);
}

/// Reserved flag bits make the cell unspendable on both paths: the card is burned for good.
/// A seller could lock a sold card this way and still be paid, but the buyer's page decodes the
/// args with fiber-claim-cell's `decodeClaimArgs`, which refuses reserved bits, before paying
/// (and the board checks the hash algorithm), so this costs only the seller.
#[test]
fn note_fiber_claim_cell_with_reserved_flags_can_never_move() {
    let mut c = cworld();
    let lock = c.lock_with(0x02, &ckb_hash(&PREIMAGE));
    let op = c.locked(&lock, 1);
    let t = c.claim(&op, 1);
    assert_one_of(verify(&mut c.e, &t), &[11]);
    let t = c.refund(&op, ABS_TS | EXPIRY, 1);
    assert_one_of(verify(&mut c.e, &t), &[11]);
}

/// The refund needs an absolute-timestamp `since` at or after the expiry (relative, block-number
/// and epoch forms are refused), and pays only the seller, all of it but the fee cap.
#[test]
fn fiber_card_refund_only_after_expiry_and_only_to_the_seller() {
    let mut c = cworld();
    let lock = c.lock();
    let op = c.locked(&lock, 2);
    let t = c.refund(&op, ABS_TS | (EXPIRY - 1), 2);
    assert_one_of(verify(&mut c.e, &t), &[32]);
    for flags in [0u64, 0xc000_0000_0000_0000, 0x2000_0000_0000_0000, 0x8000_0000_0000_0000, 0x4100_0000_0000_0000] {
        let t = c.refund(&op, flags | EXPIRY, 2);
        assert_one_of(verify(&mut c.e, &t), &[31]);
    }
    let t = c.refund(&op, ABS_TS | EXPIRY, 2);
    verify(&mut c.e, &t).expect("the refund at expiry");
    // To the thief; short of capacity; short of tokens (the rest to the thief).
    let mut t = c.refund(&op, ABS_TS | EXPIRY, 2);
    t.outputs[0].0 = cell_with(CLAIM_CAP - FEE_CAP, &c.thief, Some(c.card.clone()));
    assert_one_of(verify(&mut c.e, &t), &[34]);
    let mut t = c.refund(&op, ABS_TS | EXPIRY, 2);
    t.outputs[0].0 = cell_with(CLAIM_CAP - FEE_CAP - 1, &c.seller, Some(c.card.clone()));
    assert_one_of(verify(&mut c.e, &t), &[35]);
    let mut t = c.refund(&op, ABS_TS | EXPIRY, 1);
    t = t.o(cell_with(1, &c.thief, Some(c.card.clone())), amount(1));
    assert_one_of(verify(&mut c.e, &t), &[44]);
    // An empty lock field (Some(0 bytes)) is the refund path too, with the same rules.
    let mut t = c.refund(&op, ABS_TS | (EXPIRY - 1), 2);
    t.witnesses[0] = lock_witness(&[]);
    assert_one_of(verify(&mut c.e, &t), &[32]);
}

/// After the expiry both paths are open: the claim has no deadline, the refund needs no
/// preimage. Whoever is mined first wins. The buyer's page limits its Fiber payment to expire 12
/// hours before the lock, so a buyer who paid has that long to claim; a buyer offline for the
/// whole margin loses the card and the payment. The same race, on the LSP's own claim cell, is
/// RFC 0001's: a receiver may still claim after its expiry until the LSP refunds.
#[test]
fn note_fiber_after_expiry_claim_and_refund_both_verify() {
    let mut c = cworld();
    let lock = c.lock();
    let op = c.locked(&lock, 1);
    let mut t = c.claim(&op, 1);
    t.inputs[0].1 = ABS_TS | (EXPIRY + 3600);
    verify(&mut c.e, &t).expect("the claim, an hour after expiry");
    let t = c.refund(&op, ABS_TS | EXPIRY, 1);
    verify(&mut c.e, &t).expect("the refund, by anyone, at expiry");
}

/// The claim lock wants to be the only input, so nothing else can share its outputs: an offer
/// cell, the seller's own cell (to pay a fee), a mint cell, a sponsor pool or a keyless result are
/// all refused in a claim or refund.
#[test]
fn fiber_claim_cell_with_any_other_input_is_refused() {
    let mut c = cworld();
    let lock = c.lock();
    let op = c.locked(&lock, 1);
    // An offer of the seller's, "paid" by the claim's change to the seller.
    let offer_op = c.e.ctx.deploy_cell(read(OFFER_BIN));
    let coin = c.e.other_lock(0xc0);
    let mut oargs = lh(&c.seller).to_vec();
    oargs.extend_from_slice(&lh(&coin));
    oargs.extend_from_slice(&0u128.to_le_bytes());
    oargs.extend_from_slice(&ALLOWANCE.to_le_bytes());
    let olock = script(&mut c.e, &offer_op, ScriptHashType::Data2, oargs);
    let other_card = c.e.token_type(5);
    let offer = c.e.create(OFFER_CAP, &olock, Some(&other_card), amount(1));
    // (The two also want different cells at the same output index, so the offer refuses too.)
    let t = c.claim(&op, 1).i(&offer).o(cell_with(OFFER_CAP, &c.thief, Some(other_card.clone())), amount(1));
    assert_one_of(verify(&mut c.e, &t), &[12, 92]);
    // The offer first, the claim cell second.
    let mut t = c.claim(&op, 1);
    t.inputs.insert(0, (offer.clone(), 0));
    t.witnesses.insert(0, Bytes::new());
    assert_one_of(verify(&mut c.e, &t), &[12, 92]);
    // The seller's own cell, so a refund before expiry is "signed".
    let own = c.e.create(100 * CKB, &c.seller.clone(), None, vec![]);
    let t = c.refund(&op, 0, 1).i(&own);
    assert_one_of(verify(&mut c.e, &t), &[12]);
    // A mint cell (owner mode for its token: here the card's own, so the mint lock refuses too).
    let ml = c.e.mint_lock(3);
    let mint = c.e.create(MINT_CAP, &ml, None, vec![]);
    let t = c.claim(&op, 1).i(&mint).o(cell_with(MINT_CAP, &ml, None), vec![]);
    assert_one_of(verify(&mut c.e, &t), &[12, 32]);
    // A mint cell of another token: the mint lock has nothing against it, the claim lock refuses.
    let ml = c.e.mint_lock(6);
    let mint = c.e.create(MINT_CAP, &ml, None, vec![]);
    let t = c.claim(&op, 1).i(&mint).o(cell_with(MINT_CAP, &ml, None), vec![]);
    assert_one_of(verify(&mut c.e, &t), &[12, 37]);
    // A sponsor pool.
    let sp = c.e.ctx.deploy_cell(read(SPONSOR_BIN));
    let owner = c.e.other_lock(0x50);
    let mut sargs = lh(&owner)[..20].to_vec();
    sargs.extend_from_slice(&GRANT.to_le_bytes());
    let pool_lock = script(&mut c.e, &sp, ScriptHashType::Data2, sargs);
    let pool = c.e.create(10 * GRANT, &pool_lock, None, vec![0, 1]);
    let t = c.claim(&op, 1).i(&pool).o(cell_with(10 * GRANT - FEE_CAP, &owner, None), vec![]);
    assert_one_of(verify(&mut c.e, &t), &[12, 41]);
}

/// Outputs after the change are not checked, but the cell funds them with at most the fee cap:
/// a claim cannot also create a cell (here a run cell) out of the seller's change.
#[test]
fn fiber_claim_cannot_fund_another_cell_from_the_change() {
    let mut c = cworld();
    let lock = c.lock();
    let card = c.card.clone();
    let big = RECV + 400 * CKB;
    let op = c.e.create(big, &lock, Some(&card), amount(1));
    let p = c.thief.clone();
    let ty = c.e.run_type.clone();
    let run = run_cell(&p, &[]).encode();
    let need = occupied(&cell_with(0, &p, Some(ty.clone())), &run);
    let honest = |c: &C| {
        let b = c.buyer_out(RECV, 1);
        T::default().i(&op).o(b.0, b.1).o(cell_with(big - RECV - FEE_CAP, &c.seller, None), vec![]).w(lock_witness(&PREIMAGE))
    };
    let t = honest(&c);
    verify(&mut c.e, &t).expect("the honest claim of a larger cell");
    let mut t = honest(&c);
    t.outputs[1].0 = cell_with(big - RECV - FEE_CAP - need, &c.seller, None);
    t = t.o(cell_with(need, &p, Some(ty)), run);
    assert_one_of(verify(&mut c.e, &t), &[27]);
    // With the change in full, what is left (the fee cap) cannot hold any cell.
    assert!(FEE_CAP < need);
}

/// Bounty path B: the LSP's claim cell holds EMB for the player. With the preimage anyone may
/// send the claim, but only to the player's lock, with every unit; the LSP can take it back only
/// after expiry. Front-running the player's claim (it shows the preimage) changes nothing: the
/// player is paid the same, the LSP's change loses at most the fee cap.
#[test]
fn fiber_bounty_emb_claim_pays_only_the_player() {
    let mut e = env();
    let claim_op = e.ctx.deploy_cell(read(CLAIM_BIN));
    let (player, lsp, thief, issuer) = (e.player(1), e.player(8), e.player(9), e.other_lock(0x1e));
    // EMB: an xUDT owned by the operator's issuer lock.
    let emb = e.token_type(0).as_builder().args(lh(&issuer).to_vec().pack()).build();
    let args = claim_args(0, &ckb_hash(&PREIMAGE), &player, &lsp, EXPIRY, RECV);
    let lock = script(&mut e, &claim_op, ScriptHashType::Data2, args);
    let op = e.create(CLAIM_CAP, &lock, Some(&emb), amount(500));
    let honest = |to: &Script| {
        T::default()
            .i(&op)
            .o(cell_with(RECV, to, Some(emb.clone())), amount(500))
            .o(cell_with(CLAIM_CAP - RECV - FEE_CAP, &lsp, None), vec![])
            .w(lock_witness(&PREIMAGE))
    };
    let t = honest(&player);
    verify(&mut e, &t).expect("anyone with the preimage claims for the player");
    let t = honest(&thief);
    assert_one_of(verify(&mut e, &t), &[22]);
    // Keep the EMB in the claim lock's own cell, or mint more in the claim: no owner input.
    let mut t = honest(&player);
    t.outputs[0].1 = amount(499);
    t = t.o(cell_with(1, &thief, Some(emb.clone())), amount(1));
    assert_one_of(verify(&mut e, &t), &[44]);
    let mut t = honest(&player);
    t.outputs[0].1 = amount(10_000);
    assert!(verify(&mut e, &t).is_err(), "xUDT refuses minting without the issuer");
    // The LSP refunds only after expiry, only to itself.
    let refund = |since: u64, to: &Script| T::default().is(&op, since).o(cell_with(CLAIM_CAP - FEE_CAP, to, Some(emb.clone())), amount(500)).w(Bytes::new());
    let t = refund(ABS_TS | (EXPIRY - 1), &lsp);
    assert_one_of(verify(&mut e, &t), &[32]);
    let t = refund(ABS_TS | EXPIRY, &thief);
    assert_one_of(verify(&mut e, &t), &[34]);
    let t = refund(ABS_TS | EXPIRY, &lsp);
    verify(&mut e, &t).expect("the LSP's refund after expiry");
}

/// The offer lock lets the card into a claim lock only with the seller's signature (the "Lock
/// for buyer" step): a stranger who moves an offer's card into a claim cell naming himself, with
/// no payment, is refused. (A buyer who pays the seller on L1 may of course lock the card for
/// anyone: it is his.)
#[test]
fn offer_card_moved_into_a_claim_lock_without_the_seller_is_refused() {
    let mut c = cworld();
    let offer_op = c.e.ctx.deploy_cell(read(OFFER_BIN));
    let coin = c.e.other_lock(0xc0);
    let mut oargs = lh(&c.seller).to_vec();
    oargs.extend_from_slice(&lh(&coin));
    oargs.extend_from_slice(&250u128.to_le_bytes());
    oargs.extend_from_slice(&ALLOWANCE.to_le_bytes());
    let olock = script(&mut c.e, &offer_op, ScriptHashType::Data2, oargs);
    let card = c.card.clone();
    let offer = c.e.create(OFFER_CAP, &olock, Some(&card), amount(1));
    // A claim lock for the thief, on a hash the thief knows, refunding the thief.
    let args = claim_args(0, &ckb_hash(&[1; 32]), &c.thief, &c.thief, EXPIRY, RECV);
    let tl = script(&mut c.e, &c.claim_op.clone(), ScriptHashType::Data2, args);
    let t = T::default().i(&offer).o(cell_with(OFFER_CAP, &tl, Some(card.clone())), amount(1));
    assert_one_of(verify(&mut c.e, &t), &[92]);
    // With the seller's own input it goes (the page's lock step).
    let own = c.e.create(100 * CKB, &c.seller.clone(), None, vec![]);
    let lock = c.lock();
    let t = T::default().i(&offer).i(&own).o(cell_with(CLAIM_CAP, &lock, Some(card)), amount(1)).o(cell_with(100 * CKB, &c.seller, None), vec![]);
    verify(&mut c.e, &t).expect("the seller's lock step");
}

// ================================================================== duel: capacity

struct D {
    e: Env,
    duel_op: OutPoint,
}

impl D {
    fn dtype(&mut self, first: &OutPoint) -> Script {
        let mut args = self.e.run_code_hash.to_vec();
        args.extend_from_slice(&self.e.config.run_args());
        args.extend_from_slice(first.as_slice());
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, args)
    }
    fn zero(&mut self) -> Script {
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, vec![0; 32])
    }
    fn slock(&mut self, owner: &[u8; 32], duel: &Script) -> Script {
        let mut args = owner.to_vec();
        args.extend_from_slice(&lh(duel));
        script(&mut self.e, &self.duel_op.clone(), ScriptHashType::Data2, args)
    }
    /// A stake cell holding exactly what it must occupy (what the page builds: CCC sizes it).
    fn stake_out(&mut self, owner: &[u8; 32], ty: &Script, token: u8) -> (CellOutput, Vec<u8>) {
        let l = self.slock(owner, ty);
        let tt = self.e.token_type(token);
        let out = cell_with(0, &l, Some(tt.clone()));
        let need = occupied(&out, &amount(1));
        (cell_with(need, &l, Some(tt)), amount(1))
    }
    /// A offers (stakes one L6), `b` accepts (stakes one L4); returns the match, its stakes and block.
    fn matched(&mut self, a: &Script, b: &Script) -> (OutPoint, Duel, [OutPoint; 2], HeaderView, Script) {
        let stake = self.e.token_cell(a, 5, 1);
        let ty = self.dtype(&stake);
        let offer = Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [Side { lock_hash: lh(a), token: 5, amount: 1, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
            ..Default::default()
        };
        let z = self.zero();
        let outs = vec![(cell_with(DUEL_CAP, &z, Some(ty.clone())), offer.encode()), self.stake_out(&lh(a), &ty, 5)];
        let t = T::default().i(&stake);
        let t = T { outputs: outs.clone(), ..t };
        verify(&mut self.e, &t).expect("offer");
        let ops = put(&mut self.e, &outs, &header(10));
        let m = offer.accepted_by(lh(b), vec![]);
        let bt = self.e.token_cell(b, 3, 1);
        let outs = vec![(cell_with(DUEL_CAP, &z, Some(ty.clone())), m.encode()), self.stake_out(&lh(b), &ty, 3)];
        let t = T { inputs: vec![(ops[0].clone(), 0), (bt, 0)], outputs: outs.clone(), ..Default::default() };
        verify(&mut self.e, &t).expect("accept");
        let h = header(20);
        let mops = put(&mut self.e, &outs, &h);
        (mops[0].clone(), m, [ops[1].clone(), mops[1].clone()], h, ty)
    }
}

fn dworld() -> D {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    D { e, duel_op }
}

/// VULN (low, capacity): the duel script never looks at the size of a side's lock. B accepts
/// under a lock with 100 bytes of args (any lock B can sign with) and a stake cell sized as the
/// page sizes it (its own occupied capacity, 186 CKB with a 64-byte stake lock). If nobody wins
/// (A fails to reveal by the deadline, or an exact tie), the resolve must give B its token back
/// in a cell under B's lock, which needs 222 CKB, out of nothing but B's 186: the only resolve the
/// script accepts holds an output below its occupied capacity, which consensus refuses, and
/// every other shape is refused by the script (WrongPayout, or BadShape for a funding input). A's
/// stake and deposit are then stuck for good instead of going back. The page checks the
/// offerer's lock before accepting (R2-G7), but the offerer cannot vet who accepts.
#[test]
fn duel_fat_accepter_lock_is_refused() {
    // Found in round 4, fixed: an accepter (or offerer) under a lock with more than 64 bytes of args
    // could make a no-winner resolve impossible (its stake cannot hold its own payout cell), so the
    // other side's stake and deposit would be stuck. Offer and accept now refuse such a lock (77).
    let mut d = dworld();
    let a = d.e.player(1);
    let fat = d.e.player(2).as_builder().args(vec![0xb0u8; 100].pack()).build();
    // Accept with the fat lock: refused.
    let stake = d.e.token_cell(&a, 5, 1);
    let ty = d.dtype(&stake);
    let offer = Duel {
        matched: false,
        rules_version: RULES_VERSION,
        commit_window: 3600,
        reveal_window: 3600,
        sides: [Side { lock_hash: lh(&a), token: 5, amount: 1, loadout: vec![] }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
        ..Default::default()
    };
    let z = d.zero();
    let outs = vec![(cell_with(DUEL_CAP, &z, Some(ty.clone())), offer.encode()), d.stake_out(&lh(&a), &ty, 5)];
    let t = T { outputs: outs.clone(), ..T::default().i(&stake) };
    verify(&mut d.e, &t).expect("offer");
    let ops = put(&mut d.e, &outs, &header(10));
    let m = offer.accepted_by(lh(&fat), vec![]);
    let bt = d.e.token_cell(&fat, 3, 1);
    let accept = vec![(cell_with(DUEL_CAP, &z, Some(ty.clone())), m.encode()), d.stake_out(&lh(&fat), &ty, 3)];
    let t = T { inputs: vec![(ops[0].clone(), 0), (bt, 0)], outputs: accept, ..Default::default() };
    assert_one_of(verify(&mut d.e, &t), &[77]);
    // Offer from the fat lock: refused too.
    let stake = d.e.token_cell(&fat, 5, 1);
    let ty2 = d.dtype(&stake);
    let mut o2 = offer.clone();
    o2.sides[0].lock_hash = lh(&fat);
    let outs = vec![(cell_with(DUEL_CAP, &z, Some(ty2.clone())), o2.encode()), d.stake_out(&lh(&fat), &ty2, 5)];
    let t = T { outputs: outs, ..T::default().i(&stake) };
    assert_one_of(verify(&mut d.e, &t), &[77]);
    // Control: 64 bytes of args is accepted on both sides.
    let ok = d.e.player(3).as_builder().args(vec![0xb1u8; 64].pack()).build();
    let _ = d.matched(&ok, &a);
}

/// A duel tape names the match's block and out point; a run's tape names the run cell's. One
/// tape cannot close a run and reveal a duel, so a duel's play earns no run reward.
#[test]
fn duel_tape_cannot_close_a_run() {
    let mut d = dworld();
    let (a, b) = (d.e.player(1), d.e.player(2));
    let (m_op, _, _, h, _) = d.matched(&a, &b);
    // The duel's seed source, as the first commit records it: the match block and cell.
    let tape = play(hash32(h.hash().as_slice()), bytes36(m_op.as_slice()), &[]);
    let run = run_cell(&a, &[]);
    let hr = header(30);
    let run_op = open(&mut d.e, &a, &run, &hr);
    let tape_bytes = Bytes::from(tape.encode());
    let result = expected_result(&run, &run_op, &tape);
    let tx = close_tx(&mut d.e, &a, &run_op, &hr, result, tape_bytes);
    assert_one_of(d.e.ctx.verify_tx(&tx, MAX_CYCLES), &[10, 11]);
    // The duel's own tape decodes and names the match block, not the run's.
    assert_ne!(Tape::decode(&tape.encode()).unwrap().block_hash, hash32(hr.hash().as_slice()));
}

// ================================================================== sponsor pool lifecycle

struct S {
    lock: Script,
    owner: Script,
}

fn sponsor(e: &mut Env) -> S {
    let op = e.ctx.deploy_cell(read(SPONSOR_BIN));
    let owner = e.other_lock(0x50);
    let mut args = lh(&owner)[..20].to_vec();
    args.extend_from_slice(&GRANT.to_le_bytes());
    let lock = script(e, &op, ScriptHashType::Data2, args);
    S { lock, owner }
}

fn grant(s: &S, pool: &OutPoint, pool_cap: u64, data: &[u8], to: &Script) -> (T, Vec<u8>) {
    let mut next = data.to_vec();
    next.extend_from_slice(&lh(to)[..20]);
    let t = T::default().i(pool).o(cell_with(pool_cap - GRANT - FEE_CAP, &s.lock, None), next.clone()).o(cell_with(GRANT, to, None), vec![]);
    (t, next)
}

/// Two grants race for one pool cell: both verify, consensus keeps one. The loser, rebuilt on
/// the new pool cell for the same address, is refused (listed); a grant built against the old
/// list but spending the new cell is refused (the list must come back unchanged plus one).
#[test]
fn sponsor_racing_grants_on_one_pool_cell() {
    let mut e = env();
    let s = sponsor(&mut e);
    let (x, y) = (e.player(1), e.player(2));
    let cap = 10 * GRANT;
    let data = vec![0u8, 1];
    let p0 = e.create(cap, &s.lock, None, data.clone());
    let (tx_x, next) = grant(&s, &p0, cap, &data, &x);
    let (tx_y, _) = grant(&s, &p0, cap, &data, &y);
    verify(&mut e, &tx_x).expect("x");
    verify(&mut e, &tx_y).expect("y (double-spends the same pool cell: one of the two is mined)");
    let cap1 = cap - GRANT - FEE_CAP;
    let p1 = put(&mut e, &tx_x.outputs[..1], &header(5))[0].clone();
    // x again on the new cell.
    let (t, _) = grant(&s, &p1, cap1, &next, &x);
    assert_one_of(verify(&mut e, &t), &[52]);
    // y with the stale list (x missing) on the new cell.
    let (mut t, _) = grant(&s, &p1, cap1, &data, &y);
    t.outputs[0].0 = cell_with(cap1 - GRANT - FEE_CAP, &s.lock, None);
    assert_one_of(verify(&mut e, &t), &[43]);
    // y rebuilt on the new list goes.
    let (t, _) = grant(&s, &p1, cap1, &next, &y);
    verify(&mut e, &t).expect("y rebuilt");
}

/// The pool's list grows by 20 bytes (20 CKB) per grant while its capacity falls by the grant.
/// When what is left cannot hold the longer list, the script would still accept the grant (it
/// checks only "all but grant and fee cap"), but consensus refuses the pool cell: grants end and
/// the rest can only be returned to the sponsor, which needs no list. No CKB is stranded.
#[test]
fn note_sponsor_pool_ends_when_it_cannot_hold_its_list() {
    let mut e = env();
    let s = sponsor(&mut e);
    let x = e.player(1);
    let list: Vec<u8> = (0..100u8).flat_map(|i| [i; 20]).collect();
    let mut data = vec![0u8, 1];
    data.extend_from_slice(&list);
    let probe = cell_with(0, &s.lock, None);
    let need_after = occupied(&probe, &[data.clone(), vec![0; 20]].concat());
    let cap = GRANT + need_after - 1 + FEE_CAP;
    let p = e.create(cap, &s.lock, None, data.clone());
    let (t, next) = grant(&s, &p, cap, &data, &x);
    verify(&mut e, &t).expect("the script's grant");
    assert!(occupied(&t.outputs[0].0, &next) > cap - GRANT - FEE_CAP, "the pool cell would hold less than it occupies");
    let owner = s.owner.clone();
    let t = T::default().i(&p).o(cell_with(cap - FEE_CAP, &owner, None), vec![]);
    verify(&mut e, &t).expect("the return to the sponsor");
}
