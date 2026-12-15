//! The duel script in CKB-VM: a whole duel, then each way to cheat it.
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::content::RULES_VERSION;
use embers_core::duel::{commitment, Duel, Side, ACT_CLOSE, ACT_COMMIT, ACT_REVEAL};
use embers_core::{replay, Action, Tape};

use crate::tests::{assert_code, bytes36, env, hash32, header, play, read, Env};

const MAX_CYCLES: u64 = 3_500_000_000;
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";
const CKB: u64 = 100_000_000;
const DUEL_CAP: u64 = 1_000 * CKB;
const STAKE_CAP: u64 = 200 * CKB;
const ABS_TS: u64 = 0x4000_0000_0000_0000;

struct W {
    e: Env,
    duel_op: OutPoint,
    base_args: Vec<u8>,
    duel_type: Script,
    a: Script,
    b: Script,
    c: Script,
}

fn lh(s: &Script) -> [u8; 32] {
    hash32(s.calc_script_hash().as_slice())
}

fn world() -> W {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    let mut args = e.run_code_hash.to_vec();
    args.extend_from_slice(&e.config.run_args());
    let base_args = args.clone();
    args.extend_from_slice(&[0u8; 36]);
    let duel_type = e.ctx.build_script_with_hash_type(&duel_op, ScriptHashType::Data2, args.into()).unwrap();
    let (a, b, c) = (e.player(1), e.player(2), e.player(3));
    W { e, duel_op, base_args, duel_type, a, b, c }
}

/// One transaction's worth of cells.
#[derive(Default, Clone)]
struct Tx {
    inputs: Vec<(OutPoint, u64)>,
    outputs: Vec<(CellOutput, Vec<u8>)>,
    witness0: Option<Vec<u8>>,
    header_deps: Vec<HeaderView>,
}

impl W {
    /// The duel lock: zero args on the duel cell; owner ‖ the duel's type hash on a stake.
    fn dlock(&mut self, owner: [u8; 32]) -> Script {
        let mut args = owner.to_vec();
        if owner != [0; 32] {
            args.extend_from_slice(&lh(&self.duel_type));
        }
        self.e.ctx.build_script_with_hash_type(&self.duel_op, ScriptHashType::Data2, args.into()).unwrap()
    }

    /// A new duel: its id is the out point of the offer transaction's first input.
    fn set_id(&mut self, first: &OutPoint) {
        let mut args = self.base_args.clone();
        args.extend_from_slice(first.as_slice());
        self.duel_type = self.e.ctx.build_script_with_hash_type(&self.duel_op, ScriptHashType::Data2, args.into()).unwrap();
    }

    /// The default offer: A stakes one L6 and brings L1; B must stake one L4.
    fn offer(&self, named: [u8; 32]) -> Duel {
        Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [
                Side { lock_hash: lh(&self.a), token: 5, amount: 1, loadout: vec![0] },
                Side { lock_hash: named, token: 3, amount: 1, loadout: vec![] },
            ],
            ..Default::default()
        }
    }

    fn duel_out(&mut self, d: &Duel) -> (CellOutput, Vec<u8>) {
        let lock = self.dlock([0; 32]);
        let ty = self.duel_type.clone();
        (self.e.cell(DUEL_CAP, &lock, Some(&ty)), d.encode())
    }

    fn stake_out(&mut self, owner: &Script, token: u8, amount: u128) -> (CellOutput, Vec<u8>) {
        let lock = self.dlock(lh(owner));
        let ty = self.e.token_type(token);
        (self.e.cell(STAKE_CAP, &lock, Some(&ty)), amount.to_le_bytes().to_vec())
    }

    fn token_out(&mut self, owner: &Script, token: u8, amount: u128, cap: u64) -> (CellOutput, Vec<u8>) {
        let ty = self.e.token_type(token);
        (self.e.cell(cap, owner, Some(&ty)), amount.to_le_bytes().to_vec())
    }

    fn plain(&mut self, owner: &Script, cap: u64) -> OutPoint {
        self.e.create(cap, owner, None, vec![])
    }

    fn build(&mut self, t: &Tx) -> TransactionView {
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
        self.e.ctx.complete_tx(b.build())
    }

    fn verify(&mut self, t: &Tx) -> Result<u64, ckb_testtool::ckb_error::Error> {
        let tx = self.build(t);
        self.e.ctx.verify_tx(&tx, MAX_CYCLES)
    }

    /// Verifies, then puts the outputs on chain in block `h`; returns their out points.
    fn commit(&mut self, t: &Tx, h: &HeaderView) -> Vec<OutPoint> {
        let cycles = self.verify(t).expect("valid transaction");
        self.e.ctx.insert_header(h.clone());
        let mut ops = vec![];
        for (o, d) in &t.outputs {
            let op = self.e.ctx.create_cell(o.clone(), Bytes::from(d.clone()));
            self.e.ctx.link_cell_with_block(op.clone(), h.hash(), 0);
            ops.push(op);
        }
        let _ = cycles;
        ops
    }

    /// The offer transaction: A's L6 into a stake cell, A's L1 shown and returned.
    fn offer_tx(&mut self, d: &Duel) -> Tx {
        let a = self.a.clone();
        let stake_in = self.e.token_cell(&a, 5, 1);
        let card_in = self.e.token_cell(&a, 0, 1);
        self.set_id(&stake_in);
        Tx {
            inputs: vec![(stake_in, 0), (card_in, 0)],
            outputs: vec![self.duel_out(d), self.stake_out(&a, 5, 1), self.token_out(&a, 0, 1, 200 * CKB)],
            ..Default::default()
        }
    }

    /// The accept transaction: offer in, match out, B's L4 staked and B's L2 shown.
    fn accept_tx(&mut self, offer_op: &OutPoint, offer: &Duel, who: &Script) -> (Tx, Duel) {
        let m = offer.accepted_by(lh(who), vec![1]);
        let stake_in = self.e.token_cell(who, 3, 1);
        let card_in = self.e.token_cell(who, 1, 1);
        let t = Tx {
            inputs: vec![(offer_op.clone(), 0), (stake_in, 0), (card_in, 0)],
            outputs: vec![self.duel_out(&m), self.stake_out(who, 3, 1), self.token_out(who, 1, 1, 200 * CKB)],
            ..Default::default()
        };
        (t, m)
    }

    /// A transition of the match: the match in (plus a cell of `signer`, if any), the next match out.
    fn step(&mut self, m_op: &OutPoint, since: u64, next: &Duel, act: Vec<u8>, signer: Option<&Script>, h: Option<&HeaderView>) -> Tx {
        let mut inputs = vec![(m_op.clone(), since)];
        if let Some(s) = signer {
            let s = s.clone();
            inputs.push((self.plain(&s, 100 * CKB), 0));
        }
        Tx {
            inputs,
            outputs: vec![self.duel_out(next)],
            witness0: Some(act),
            header_deps: h.into_iter().cloned().collect(),
        }
    }
}

fn commit_act(side: u8, hash: [u8; 32]) -> Vec<u8> {
    let mut v = vec![ACT_COMMIT, side];
    v.extend_from_slice(&hash);
    v
}

fn reveal_act(side: u8, salt: [u8; 32], tape: &[u8]) -> Vec<u8> {
    let mut v = vec![ACT_REVEAL, side];
    v.extend_from_slice(&salt);
    v.extend_from_slice(tape);
    v
}

fn concede(block: [u8; 32], op: [u8; 36], loadout: &[u8]) -> Tape {
    Tape {
        version: RULES_VERSION,
        ruleset: embers_core::ruleset_hash(),
        block_hash: block,
        out_point: op,
        loadout: loadout.to_vec(),
        rate: 0,
        deck: 0,
        locked: 0,
        actions: vec![Action::Concede],
    }
}

/// A duel up to an accepted match: (world, match out point, match, stake ops, accept header).
fn matched() -> (W, OutPoint, Duel, [OutPoint; 2], HeaderView) {
    let mut w = world();
    let offer = w.offer([0; 32]);
    let t = w.offer_tx(&offer);
    let ops = w.commit(&t, &header(10));
    let b = w.b.clone();
    let (t, m) = w.accept_tx(&ops[0], &offer, &b);
    let h = header(20);
    let mops = w.commit(&t, &h);
    (w, mops[0].clone(), m, [ops[1].clone(), mops[1].clone()], h)
}

/// The match with its seed source recorded, as the first commit or close writes it.
fn with_origin(m: &Duel, op: &OutPoint, h: &HeaderView) -> Duel {
    let mut m = m.clone();
    m.origin_set = true;
    m.origin_block = hash32(h.hash().as_slice());
    m.origin_out_point = bytes36(op.as_slice());
    m.origin_ms = h.timestamp();
    m
}

/// Both players commit (A plays the greedy bot, B concedes), then both reveal.
/// Returns the world, the fully revealed match and its out point.
fn revealed() -> (W, OutPoint, Duel, [OutPoint; 2]) {
    let (mut w, m_op, m, stakes, h) = matched();
    let m = with_origin(&m, &m_op, &h);
    let tape_a = play(m.origin_block, m.origin_out_point, &[0]).encode();
    let tape_b = concede(m.origin_block, m.origin_out_point, &[1]).encode();
    let (salt_a, salt_b) = ([7u8; 32], [8u8; 32]);
    let (a, b) = (w.a.clone(), w.b.clone());

    let mut m1 = m.clone();
    m1.entries[0].commit = commitment(&lh(&a), &salt_a, &tape_a);
    let t = w.step(&m_op, 0, &m1, commit_act(0, m1.entries[0].commit), Some(&a), Some(&h));
    let op1 = w.commit(&t, &header(21))[0].clone();

    let mut m2 = m1.clone();
    m2.entries[1].commit = commitment(&lh(&b), &salt_b, &tape_b);
    m2.phase = 1;
    let t = w.step(&op1, 0, &m2, commit_act(1, m2.entries[1].commit), Some(&b), None);
    let op2 = w.commit(&t, &header(22))[0].clone();

    let mut m3 = m2.clone();
    m3.entries[0].reveal(&replay(&Tape::decode(&tape_a).unwrap()).unwrap());
    let t = w.step(&op2, 0, &m3, reveal_act(0, salt_a, &tape_a), None, None);
    let cycles = w.verify(&t).unwrap();
    println!("reveal (greedy bot, {} bytes of tape): {cycles} cycles", tape_a.len());
    let op3 = w.commit(&t, &header(23))[0].clone();

    let mut m4 = m3.clone();
    m4.entries[1].reveal(&replay(&Tape::decode(&tape_b).unwrap()).unwrap());
    let t = w.step(&op3, 0, &m4, reveal_act(1, salt_b, &tape_b), None, None);
    let op4 = w.commit(&t, &header(24))[0].clone();
    (w, op4, m4, stakes)
}

/// The resolving transaction: match and both stakes in, `outs` out.
fn resolve_tx(m_op: &OutPoint, since: u64, stakes: &[OutPoint; 2], outs: Vec<(CellOutput, Vec<u8>)>, h: Option<&HeaderView>) -> Tx {
    Tx {
        inputs: vec![(m_op.clone(), since), (stakes[0].clone(), 0), (stakes[1].clone(), 0)],
        outputs: outs,
        header_deps: h.into_iter().cloned().collect(),
        ..Default::default()
    }
}

/// Both stakes to `who`; the duel cell's capacity back to A, who paid it with the offer.
fn pay_all(w: &mut W, who: &Script) -> Vec<(CellOutput, Vec<u8>)> {
    let a = w.a.clone();
    vec![
        w.token_out(who, 5, 1, STAKE_CAP),
        w.token_out(who, 3, 1, STAKE_CAP),
        (w.e.cell(DUEL_CAP, &a, None), vec![]),
    ]
}

// ------------------------------------------------------------------ a whole duel

#[test]
fn a_whole_duel_pays_the_winner() {
    let (mut w, m_op, m, stakes) = revealed();
    assert!(m.entries[0].settlement > 0 && m.entries[1].status == 2);
    let a = w.a.clone();
    let outs = pay_all(&mut w, &a);
    let cycles = w.verify(&resolve_tx(&m_op, 0, &stakes, outs, None)).expect("A takes both stakes");
    println!("resolve: {cycles} cycles");

    // The loser cannot take them, and A's deposit cannot go anywhere else.
    let b = w.b.clone();
    let outs = pay_all(&mut w, &b);
    assert_code(w.verify(&resolve_tx(&m_op, 0, &stakes, outs, None)), 73);
    let mut outs = pay_all(&mut w, &a);
    outs.pop();
    assert_code(w.verify(&resolve_tx(&m_op, 0, &stakes, outs, None)), 73);
    // Every stake must be in the resolution.
    let outs = vec![w.token_out(&a, 5, 1, STAKE_CAP), (w.e.cell(DUEL_CAP, &a, None), vec![])];
    let t = Tx { inputs: vec![(m_op.clone(), 0), (stakes[0].clone(), 0)], outputs: outs, ..Default::default() };
    assert_code(w.verify(&t), 66);
}

// ------------------------------------------------------------------ offer and cancel

#[test]
fn an_offer_needs_the_cards_and_the_exact_stake() {
    let mut w = world();
    let offer = w.offer([0; 32]);
    let t = w.offer_tx(&offer);
    w.verify(&t).expect("valid offer");

    // Staking less than offered.
    let mut bad = t.clone();
    let a = w.a.clone();
    bad.outputs[1] = w.stake_out(&a, 5, 2);
    let more = w.e.token_cell(&a, 5, 1);
    bad.inputs.push((more, 0));
    assert_code(w.verify(&bad), 66);

    // Bringing a card A does not hold (L2).
    let mut d = offer.clone();
    d.sides[0].loadout = vec![1];
    let mut bad = t.clone();
    bad.outputs[0] = w.duel_out(&d);
    assert_code(w.verify(&bad), 64);

    // An offer in someone else's name: A never signs.
    let mut d = offer.clone();
    d.sides[0].lock_hash = lh(&w.c);
    d.sides[0].loadout = vec![];
    let c_stake = w.stake_out(&a, 5, 1);
    let bad = Tx { inputs: vec![t.inputs[0].clone()], outputs: vec![w.duel_out(&d), c_stake], ..Default::default() };
    assert_code(w.verify(&bad), 63);

    // A duel cell must be locked by the duel itself.
    let mut bad = t.clone();
    bad.outputs[0].0 = bad.outputs[0].0.clone().as_builder().lock(a.clone()).build();
    assert_code(w.verify(&bad), 67);
}

#[test]
fn only_the_offerer_cancels() {
    let mut w = world();
    let offer = w.offer([0; 32]);
    let t = w.offer_tx(&offer);
    let ops = w.commit(&t, &header(10));
    let (a, c) = (w.a.clone(), w.c.clone());
    let back = w.token_out(&a, 5, 1, STAKE_CAP);
    let fee_a = w.plain(&a, 100 * CKB);
    let ok = Tx { inputs: vec![(ops[0].clone(), 0), (ops[1].clone(), 0), (fee_a, 0)], outputs: vec![back.clone()], ..Default::default() };
    w.verify(&ok).expect("A cancels");
    let fee_c = w.plain(&c, 100 * CKB);
    let stolen = w.token_out(&c, 5, 1, STAKE_CAP);
    let bad = Tx { inputs: vec![(ops[0].clone(), 0), (ops[1].clone(), 0), (fee_c, 0)], outputs: vec![stolen], ..Default::default() };
    assert_code(w.verify(&bad), 63);
}

#[test]
fn a_stake_moves_only_with_its_duel() {
    let mut w = world();
    let offer = w.offer([0; 32]);
    let t = w.offer_tx(&offer);
    let ops = w.commit(&t, &header(10));
    let c = w.c.clone();
    let stolen = w.token_out(&c, 5, 1, STAKE_CAP);
    let bad = Tx { inputs: vec![(ops[1].clone(), 0)], outputs: vec![stolen], ..Default::default() };
    assert_code(w.verify(&bad), 75);
}

// ------------------------------------------------------------------ accept

#[test]
fn accept_takes_the_named_player_and_the_asked_stake() {
    let mut w = world();
    let named = lh(&w.b);
    let offer = w.offer(named);
    let t = w.offer_tx(&offer);
    let ops = w.commit(&t, &header(10));
    let (b, c) = (w.b.clone(), w.c.clone());

    let (t, _) = w.accept_tx(&ops[0], &offer, &b);
    w.verify(&t).expect("B accepts");

    let (bad, _) = w.accept_tx(&ops[0], &offer, &c);
    assert_code(w.verify(&bad), 69);

    // B stakes an L3 instead of the L4 asked for.
    let mut bad = t.clone();
    bad.outputs[1] = w.stake_out(&b, 2, 1);
    let l3 = w.e.token_cell(&b, 2, 1);
    bad.inputs[1] = (l3, 0);
    assert_code(w.verify(&bad), 66);

    // The match must copy the offer: B cannot change A's stake.
    let mut m = offer.accepted_by(lh(&b), vec![1]);
    m.sides[0].amount = 0;
    let mut bad = t.clone();
    bad.outputs[0] = w.duel_out(&m);
    assert_code(w.verify(&bad), 62);
    let mut m = offer.accepted_by(lh(&b), vec![1]);
    m.commit_window = 61;
    let mut bad = t.clone();
    bad.outputs[0] = w.duel_out(&m);
    assert_code(w.verify(&bad), 69);
}

// ------------------------------------------------------------------ commit and reveal

#[test]
fn commits_are_signed_once_and_fix_the_seed() {
    let (mut w, m_op, m, _, h) = matched();
    let (a, b) = (w.a.clone(), w.b.clone());
    let mut m1 = with_origin(&m, &m_op, &h);
    m1.entries[0].commit = [5; 32];
    let t = w.step(&m_op, 0, &m1, commit_act(0, [5; 32]), Some(&a), Some(&h));
    w.verify(&t).expect("A commits");

    // B cannot commit for A.
    let t = w.step(&m_op, 0, &m1, commit_act(0, [5; 32]), Some(&b), Some(&h));
    assert_code(w.verify(&t), 63);
    // The seed source is the match's real block: without its header there is no commit.
    let t = w.step(&m_op, 0, &m1, commit_act(0, [5; 32]), Some(&a), None);
    assert_code(w.verify(&t), 74);
    // Nor can a commit write another origin.
    let mut fake = m1.clone();
    fake.origin_block = [1; 32];
    let t = w.step(&m_op, 0, &fake, commit_act(0, [5; 32]), Some(&a), Some(&h));
    assert_code(w.verify(&t), 69);

    // Once committed, A cannot change it.
    let t = w.step(&m_op, 0, &m1, commit_act(0, [5; 32]), Some(&a), Some(&h));
    let op1 = w.commit(&t, &header(21))[0].clone();
    let mut m2 = m1.clone();
    m2.entries[0].commit = [6; 32];
    let t = w.step(&op1, 0, &m2, commit_act(0, [6; 32]), Some(&a), None);
    assert_code(w.verify(&t), 69);
    // And nobody reveals before both committed or the window closed.
    let t = w.step(&op1, 0, &m1, reveal_act(0, [0; 32], &[1, 2, 3]), None, None);
    assert_code(w.verify(&t), 69);
}

#[test]
fn a_reveal_must_match_its_commit_and_its_seed() {
    let (mut w, m_op, m, _, h) = matched();
    let m = with_origin(&m, &m_op, &h);
    let (a, b) = (w.a.clone(), w.b.clone());
    let tape_a = play(m.origin_block, m.origin_out_point, &[0]).encode();
    // B plays a different seed: some other block.
    let tape_b = play([9; 32], m.origin_out_point, &[1]).encode();
    let mut m1 = m.clone();
    m1.entries[0].commit = commitment(&lh(&a), &[1; 32], &tape_a);
    let t = w.step(&m_op, 0, &m1, commit_act(0, m1.entries[0].commit), Some(&a), Some(&h));
    let op1 = w.commit(&t, &header(21))[0].clone();
    let mut m2 = m1.clone();
    m2.entries[1].commit = commitment(&lh(&b), &[2; 32], &tape_b);
    m2.phase = 1;
    let t = w.step(&op1, 0, &m2, commit_act(1, m2.entries[1].commit), Some(&b), None);
    let op2 = w.commit(&t, &header(22))[0].clone();

    // B copies A's tape after A reveals: B's commitment does not match it.
    let mut m3 = m2.clone();
    m3.entries[1].reveal(&replay(&Tape::decode(&tape_a).unwrap()).unwrap());
    let t = w.step(&op2, 0, &m3, reveal_act(1, [2; 32], &tape_a), None, None);
    assert_code(w.verify(&t), 71);
    // B's own tape is on the wrong seed.
    let mut m3 = m2.clone();
    m3.entries[1].reveal(&replay(&Tape::decode(&tape_b).unwrap()).unwrap());
    let t = w.step(&op2, 0, &m3, reveal_act(1, [2; 32], &tape_b), None, None);
    assert_code(w.verify(&t), 72);
    // A reveal must record exactly what the replay gives.
    let mut m3 = m2.clone();
    m3.entries[0].reveal(&replay(&Tape::decode(&tape_a).unwrap()).unwrap());
    m3.entries[0].settlement += 1;
    let t = w.step(&op2, 0, &m3, reveal_act(0, [1; 32], &tape_a), None, None);
    assert_code(w.verify(&t), 69);
}

// ------------------------------------------------------------------ deadlines

#[test]
fn deadlines_settle_a_duel_that_one_side_abandons() {
    let (mut w, m_op, m, stakes, h) = matched();
    let m = with_origin(&m, &m_op, &h);
    let b = w.b.clone();
    // Only B commits.
    let tape_b = concede(m.origin_block, m.origin_out_point, &[1]).encode();
    let mut m1 = m.clone();
    m1.entries[1].commit = commitment(&lh(&b), &[3; 32], &tape_b);
    let t = w.step(&m_op, 0, &m1, commit_act(1, m1.entries[1].commit), Some(&b), Some(&h));
    let op1 = w.commit(&t, &header(21))[0].clone();

    // Close before the commit window ends: refused; after: the reveal phase.
    let mut m2 = m1.clone();
    m2.phase = 1;
    let t = w.step(&op1, ABS_TS | (m.commit_deadline() - 1), &m2, vec![ACT_CLOSE], None, None);
    assert_code(w.verify(&t), 70);
    let t = w.step(&op1, m.commit_deadline(), &m2, vec![ACT_CLOSE], None, None);
    assert_code(w.verify(&t), 70); // a block number is not a time
    let t = w.step(&op1, ABS_TS | m.commit_deadline(), &m2, vec![ACT_CLOSE], None, None);
    let op2 = w.commit(&t, &header(22))[0].clone();

    let mut m3 = m2.clone();
    m3.entries[1].reveal(&replay(&Tape::decode(&tape_b).unwrap()).unwrap());
    let t = w.step(&op2, 0, &m3, reveal_act(1, [3; 32], &tape_b), None, None);
    let op3 = w.commit(&t, &header(23))[0].clone();

    // B, who played (even a concession), takes both stakes after the reveal window.
    let outs = pay_all(&mut w, &b);
    assert_code(w.verify(&resolve_tx(&op3, ABS_TS | (m.reveal_deadline() - 1), &stakes, outs.clone(), None)), 70);
    w.verify(&resolve_tx(&op3, ABS_TS | m.reveal_deadline(), &stakes, outs, None)).expect("B wins by default");
}

#[test]
fn nobody_playing_returns_each_stake() {
    let (mut w, m_op, m, stakes, h) = matched();
    let (a, b) = (w.a.clone(), w.b.clone());
    let deadline = with_origin(&m, &m_op, &h).reveal_deadline();
    let refund = vec![w.token_out(&a, 5, 1, STAKE_CAP), w.token_out(&b, 3, 1, STAKE_CAP), (w.e.cell(DUEL_CAP, &a, None), vec![])];
    // The match never changed: its own block gives the deadlines, so its header is needed.
    assert_code(w.verify(&resolve_tx(&m_op, ABS_TS | deadline, &stakes, refund.clone(), None)), 74);
    w.verify(&resolve_tx(&m_op, ABS_TS | deadline, &stakes, refund, Some(&h))).expect("refund");
    // On a tie nobody can take the other's stake.
    let outs = pay_all(&mut w, &a);
    assert_code(w.verify(&resolve_tx(&m_op, ABS_TS | deadline, &stakes, outs, Some(&h))), 73);
}
