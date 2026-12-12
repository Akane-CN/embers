//! The sponsor pool lock: one grant per address, paid straight to the player.
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script};
use ckb_testtool::ckb_types::prelude::*;
use ckb_testtool::context::Context;

const MAX_CYCLES: u64 = 100_000_000;
const SPONSOR_BIN: &str = "../embers-sponsor/target/riscv64imac-unknown-none-elf/release/embers-sponsor";
const CKB: u64 = 100_000_000;
const GRANT: u64 = 1_000 * CKB;
const POOL: u64 = 100_000 * CKB;
const FEE: u64 = 100_000;

struct Env {
    ctx: Context,
    pool_lock: Script,
    lock_op: OutPoint,
    sponsor: Script,
}

fn env() -> Env {
    let mut ctx = Context::default();
    let sponsor_bin: Bytes = std::fs::read(SPONSOR_BIN).expect("build ../embers-sponsor").into();
    let sponsor_op = ctx.deploy_cell(sponsor_bin);
    let lock_op = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
    let sponsor = ctx.build_script(&lock_op, vec![9].into()).unwrap();
    let mut args = sponsor.calc_script_hash().as_slice()[..20].to_vec();
    args.extend_from_slice(&GRANT.to_le_bytes());
    let pool_lock = ctx.build_script_with_hash_type(&sponsor_op, ScriptHashType::Data2, args.into()).unwrap();
    Env { ctx, pool_lock, lock_op, sponsor }
}

/// A player's lock: the first from `n` on whose hash falls in `partition` of `partitions`.
fn player(e: &mut Env, n: u32, partition: u8, partitions: u8) -> Script {
    for k in n.. {
        let s = e.ctx.build_script(&e.lock_op, k.to_le_bytes().to_vec().into()).unwrap();
        if s.calc_script_hash().as_slice()[0] % partitions == partition {
            return s;
        }
    }
    unreachable!()
}

fn prefix(s: &Script) -> Vec<u8> {
    s.calc_script_hash().as_slice()[..20].to_vec()
}

/// A pool cell with this head and these addresses already granted.
fn pool(e: &mut Env, partition: u8, partitions: u8, granted: &[Vec<u8>]) -> (OutPoint, Vec<u8>) {
    let mut data = vec![partition, partitions];
    for g in granted {
        data.extend_from_slice(g);
    }
    let out = CellOutput::new_builder().capacity(POOL).lock(e.pool_lock.clone()).build();
    (e.ctx.create_cell(out, data.clone().into()), data)
}

/// The honest grant: the pool back with the receiver appended, the grant to the receiver.
fn grant_tx(e: &Env, p: &OutPoint, data: &[u8], to: &Script) -> (TransactionView, Vec<u8>) {
    let mut next = data.to_vec();
    next.extend_from_slice(&prefix(to));
    let tx = TransactionBuilder::default()
        .input(CellInput::new(p.clone(), 0))
        .output(CellOutput::new_builder().capacity(POOL - GRANT - FEE).lock(e.pool_lock.clone()).build())
        .output_data(Bytes::from(next.clone()))
        .output(CellOutput::new_builder().capacity(GRANT).lock(to.clone()).build())
        .output_data(Bytes::new())
        .build();
    (tx, next)
}

fn code(r: Result<u64, ckb_testtool::ckb_error::Error>, want: i8) {
    let err = r.expect_err("expected failure").to_string();
    assert!(err.contains(&format!("error code {want} ")), "wanted {want}, got {err}");
}

#[test]
fn a_grant_pays_the_player_directly_and_lists_them() {
    let mut e = env();
    let (p, data) = pool(&mut e, 0, 1, &[]);
    let a = player(&mut e, 1, 0, 1);
    let (tx, next) = grant_tx(&e, &p, &data, &a);
    let tx = e.ctx.complete_tx(tx);
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("grant");
    println!("grant: {cycles} cycles");
    assert_eq!(next.len(), 2 + 20);

    // The next grant spends the pool cell as it was left, to someone else.
    let p2 = OutPoint::new(tx.hash(), 0);
    e.ctx.create_cell_with_out_point(p2.clone(), tx.outputs().get(0).unwrap(), next.clone().into());
    let b = player(&mut e, 2, 0, 1);
    let (tx2, _) = grant_tx(&e, &p2, &next, &b);
    let tx2 = e.ctx.complete_tx(tx2);
    e.ctx.verify_tx(&tx2, MAX_CYCLES).expect("a second player");
}

#[test]
fn the_same_address_gets_one_grant() {
    let mut e = env();
    let a = player(&mut e, 1, 0, 1);
    let (p, data) = pool(&mut e, 0, 1, &[prefix(&a)]);
    let (tx, _) = grant_tx(&e, &p, &data, &a);
    let tx = e.ctx.complete_tx(tx);
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 52);

    // Found in a long list too, past the first chunk the script reads.
    let others: Vec<Vec<u8>> = (100..220).map(|k| prefix(&player(&mut e, k, 0, 1))).collect();
    let mut granted = others.clone();
    granted.insert(110, prefix(&a));
    let (p, data) = pool(&mut e, 0, 1, &granted);
    let (tx, _) = grant_tx(&e, &p, &data, &a);
    let tx = e.ctx.complete_tx(tx);
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 52);

    // A new address on the same long list is fine.
    let (p, data) = pool(&mut e, 0, 1, &others);
    let c = player(&mut e, 300, 0, 1);
    let (tx, _) = grant_tx(&e, &p, &data, &c);
    let tx = e.ctx.complete_tx(tx);
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("a new address on a list of 120");
    println!("grant on a list of 120: {cycles} cycles");
}

#[test]
fn the_list_cannot_be_rewritten() {
    let mut e = env();
    let a = player(&mut e, 1, 0, 1);
    let b = player(&mut e, 2, 0, 1);
    let (p, data) = pool(&mut e, 0, 1, &[prefix(&a)]);
    let build = |out_data: Vec<u8>, to: &Script| {
        TransactionBuilder::default()
            .input(CellInput::new(p.clone(), 0))
            .output(CellOutput::new_builder().capacity(POOL - GRANT - FEE).lock(e.pool_lock.clone()).build())
            .output_data(Bytes::from(out_data))
            .output(CellOutput::new_builder().capacity(GRANT).lock(to.clone()).build())
            .output_data(Bytes::new())
            .build()
    };
    // Replacing a's entry to grant a again: the list must stay as it was.
    let mut replaced = vec![0u8, 1];
    replaced.extend_from_slice(&prefix(&b));
    replaced.extend_from_slice(&prefix(&a));
    let tx = e.ctx.complete_tx(build(replaced, &a));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 43);
    // Appending someone else than the receiver.
    let mut wrong = data.clone();
    wrong.extend_from_slice(&prefix(&a));
    let tx = e.ctx.complete_tx(build(wrong, &b));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 43);
    // Changing the head.
    let mut head = data.clone();
    head[1] = 2;
    head.extend_from_slice(&prefix(&b));
    let tx = e.ctx.complete_tx(build(head, &b));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 51);
}

#[test]
fn each_pool_cell_serves_its_share_of_addresses() {
    let mut e = env();
    let (p0, d0) = pool(&mut e, 0, 2, &[]);
    let (p1, d1) = pool(&mut e, 1, 2, &[]);
    let even = player(&mut e, 1, 0, 2);
    let odd = player(&mut e, 1, 1, 2);
    let (tx, _) = grant_tx(&e, &p0, &d0, &even);
    let tx = e.ctx.complete_tx(tx);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("partition 0");
    let (tx, _) = grant_tx(&e, &p1, &d1, &odd);
    let tx = e.ctx.complete_tx(tx);
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("partition 1");
    // The other share's pool cell would give a second grant: refused.
    let (tx, _) = grant_tx(&e, &p1, &d1, &even);
    let tx = e.ctx.complete_tx(tx);
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 53);
}

#[test]
fn grants_must_be_exactly_as_the_pool_says() {
    let mut e = env();
    let a = player(&mut e, 1, 0, 1);
    let (p, data) = pool(&mut e, 0, 1, &[]);
    let mut next = data.clone();
    next.extend_from_slice(&prefix(&a));
    let pool_lock = e.pool_lock.clone();
    let tx = |pool_cap: u64, grant: u64, to: &Script, extra_data: bool| {
        TransactionBuilder::default()
            .input(CellInput::new(p.clone(), 0))
            .output(CellOutput::new_builder().capacity(pool_cap).lock(pool_lock.clone()).build())
            .output_data(Bytes::from(next.clone()))
            .output(CellOutput::new_builder().capacity(grant).lock(to.clone()).build())
            .output_data(if extra_data { Bytes::from(vec![1u8]) } else { Bytes::new() })
            .build()
    };
    let cases = [
        (tx(POOL - 2 * GRANT, 2 * GRANT, &a, false), 46, "a bigger grant"),
        (tx(POOL - GRANT - 30 * FEE, GRANT, &a, false), 43, "the pool keeping too little"),
        (tx(POOL - GRANT - FEE, GRANT, &a, true), 49, "data on the grant cell"),
        (tx(POOL - GRANT - FEE, GRANT, &pool_lock, false), 42, "a grant to the pool itself"),
    ];
    for (t, want, what) in cases {
        let t = e.ctx.complete_tx(t);
        let r = e.ctx.verify_tx(&t, MAX_CYCLES);
        assert!(r.is_err(), "{what} must be refused");
        code(r, want);
    }

    // A third output, or a second input.
    let (t, _) = grant_tx(&e, &p, &data, &a);
    let three = t.as_advanced_builder().output(CellOutput::new_builder().capacity(61 * CKB).lock(a.clone()).build()).output_data(Bytes::new()).build();
    let three = e.ctx.complete_tx(three);
    code(e.ctx.verify_tx(&three, MAX_CYCLES), 42);
    let other = e.ctx.create_cell(CellOutput::new_builder().capacity(100 * CKB).lock(e.sponsor.clone()).build(), Bytes::new());
    let two_in = t.as_advanced_builder().input(CellInput::new(other, 0)).build();
    let two_in = e.ctx.complete_tx(two_in);
    code(e.ctx.verify_tx(&two_in, MAX_CYCLES), 41);
}

#[test]
fn the_pool_can_only_go_back_to_the_sponsor() {
    let mut e = env();
    let a = player(&mut e, 1, 0, 1);
    let (p, _) = pool(&mut e, 0, 1, &[prefix(&a)]);
    let back = |to: &Script| {
        TransactionBuilder::default()
            .input(CellInput::new(p.clone(), 0))
            .output(CellOutput::new_builder().capacity(POOL - FEE).lock(to.clone()).build())
            .output_data(Bytes::new())
            .build()
    };
    let sponsor = e.sponsor.clone();
    let tx = e.ctx.complete_tx(back(&sponsor));
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("return to sponsor");
    let tx = e.ctx.complete_tx(back(&a));
    code(e.ctx.verify_tx(&tx, MAX_CYCLES), 50);
}
