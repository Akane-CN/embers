//! Adversarial tests, third round: the rules engine and tape replay, the result → mint path,
//! seeds, duel replay (ties, loadouts, late reveals), the liveness of shared cells, and more
//! combinations of scripts in one transaction.
//!
//! A refused attack asserts the script's (or the engine's) error. An attack that goes through is
//! `#[ignore = "KNOWN: ..."]` (found, documented, not fixed in the scripts) and asserts success (run with `cargo test --release -- --ignored`).
//! Tests named `note_...` show behaviour that verifies but takes nothing from anyone.
use ckb_testtool::ckb_types::bytes::Bytes;
use ckb_testtool::ckb_types::core::{HeaderView, ScriptHashType, TransactionBuilder, TransactionView};
use ckb_testtool::ckb_types::packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs};
use ckb_testtool::ckb_types::prelude::*;
use embers_core::cells::{commission, payout, ResultCell, SHARD_TOKEN};
use embers_core::content::{clear_reward, is_ledger, page_price, A_BURN, A_WRIT, RULES_VERSION};
use embers_core::duel::{commitment, Duel, Side, ACT_COMMIT, ACT_REVEAL};
use embers_core::rng::{run_seed, Rng};
use embers_core::{replay, Action, Error as RunError, Phase, Run, RunResult, Status, Tape, TapeError};

use crate::tests::*;

const CKB: u64 = 100_000_000;
const OFFER_BIN: &str = "../embers-offer/target/riscv64imac-unknown-none-elf/release/embers-offer";
const DUEL_BIN: &str = "../embers-duel/target/riscv64imac-unknown-none-elf/release/embers-duel";

const RUN_CAP: u64 = 500 * CKB;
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

/// Puts the outputs of `t` on chain in block `h` (after the caller verified `t`).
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

/// A result cell for `player` (lock hash), under `lock`, as the close would write it.
fn result_under(e: &mut Env, player: &[u8; 32], lock: &Script, status: Status, fights: u8, seed: [u8; 32]) -> (OutPoint, ResultCell) {
    let run = embers_core::RunCell { rules_version: RULES_VERSION, player_lock_hash: *player, loadout: vec![] };
    let r = RunResult { status, fights_passed: fights, embers: 10, debt: 0, total_settlement: 1, state_hash: [7; 32] };
    let data = run.result_data(&[9; 36], &seed, &r, &[1; 32]);
    let ty = e.run_type.clone();
    let op = e.create(RESULT_CAP, lock, Some(&ty), data.clone());
    (op, ResultCell::decode(&data).unwrap())
}

fn concede_tape(block: [u8; 32], op: [u8; 36], loadout: &[u8]) -> Tape {
    Tape {
        version: RULES_VERSION,
        ruleset: embers_core::ruleset_hash(),
        block_hash: block,
        out_point: op,
        loadout: loadout.to_vec(),
        actions: vec![Action::Concede],
    }
}

// ================================================================== seeds

/// VULN (design): the commission is "drawn from the seed, nobody knows it before the block", but
/// one transaction may open any number of run cells (the open path loops over every output), each
/// with its own seed. Once the block is in, the player reads every commission (and can replay
/// every whole run offline), plays only the run it likes, and concedes the rest: a conceded run
/// with no fight passed records a result that pays nothing, and burning it gives every shannon
/// back. The 70/25/5 split becomes the player's choice at the cost of fees. The README admits
/// searching the play of one seed, not choosing among many seeds.
#[test]
#[ignore = "KNOWN (R3-V1): many run cells opened in one transaction let the player pick a Legendary commission and abandon the rest for fees only; not fixed in the script: redeploying embers-run or embers-mint changes every card and Ash shard type on testnet (see SECURITY.md)"]
fn run_open_many_runs_and_keep_the_legendary_commission() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let ty = e.run_type.clone();
    let funding = e.create(100_000 * CKB, &p, None, vec![]);
    let mut t = T::default().i(&funding);
    for _ in 0..40 {
        t = t.o(e.cell(RUN_CAP, &p, Some(&ty)), run.encode());
    }
    verify(&mut e, &t).expect("40 runs opened in one transaction");

    // Whatever block the transaction lands in, some of its 40 runs are Legendary (5% each).
    let (mut legendary, mut tries) = (None, 0);
    for n in 7000..7100u64 {
        let h = header(n);
        let ops = put(&mut e, &t.outputs, &h);
        tries += 1;
        let pick = ops.iter().position(|op| commission(&run_seed(&hash32(h.hash().as_slice()), &bytes36(op.as_slice()))) == 5);
        if let Some(k) = pick {
            legendary = Some((h, ops, k));
            break;
        }
    }
    let (h, ops, k) = legendary.expect("a Legendary commission among 40 runs");
    println!("block tries: {tries}; run {k} of 40 is Legendary");

    // Abandon another run at no cost: concede, record, burn the result, all CKB back.
    let other = &ops[(k + 1) % ops.len()];
    let tape = concede_tape(hash32(h.hash().as_slice()), bytes36(other.as_slice()), &[]);
    let result = expected_result(&run, other, &tape);
    assert_eq!(payout(&ResultCell::decode(&result).unwrap()), None);
    let tx = close_tx(&mut e, &p, other, &h, result.clone(), tape.encode().into());
    e.ctx.verify_tx(&tx, MAX_CYCLES).expect("concede and record");
    let rop = e.create(RUN_CAP, &p, Some(&ty), result);
    let t = T::default().i(&rop).o(e.cell(RUN_CAP - 100_000, &p, None), vec![]);
    verify(&mut e, &t).expect("the abandoned run's CKB comes back whole");

    // The Legendary run can be replayed offline in full before the player decides to play it.
    let tape = play(hash32(h.hash().as_slice()), bytes36(ops[k].as_slice()), &[]);
    assert!(replay(&tape).is_ok());
}

// ================================================================== engine

/// The final state hash, whose first byte picks the card of a "Cleared with Debt" payout, is the
/// player's choice: reordering Page slots costs nothing and changes no score when the pages only
/// add (here Star Chart Fragment, Vigil Candle and Ledger of the Dead), but the order is hashed.
/// Six orders, the same status, fights, Embers, Debt and settlement, different picks.
#[test]
#[ignore = "KNOWN (R3-V3, low): the pick within a lower tier (Rare→which Common, Legendary→L4 or L5) is grindable by free, score-neutral actions; not fixed in the script: redeploying embers-run or embers-mint changes every card and Ash shard type on testnet (see SECURITY.md)"]
fn engine_payout_pick_is_chosen_by_the_player() {
    let loadout = [0u8, 2, 3];
    let mut found = None;
    for s in 0..100u8 {
        let tape = play([s; 32], [s.wrapping_add(1); 36], &loadout);
        if let Some(i) = tape.actions.iter().position(|a| *a == Action::LeaveAuction) {
            found = Some((tape, i));
            break;
        }
    }
    let (tape, at) = found.expect("a run that reaches an auction");
    let base = replay(&tape).unwrap();
    let perms: [[u8; 3]; 6] = [[0, 2, 3], [0, 3, 2], [2, 0, 3], [2, 3, 0], [3, 0, 2], [3, 2, 0]];
    let mut picks3 = vec![];
    let mut picks2 = vec![];
    for perm in perms {
        let mut cur = loadout.to_vec();
        let mut moves = vec![];
        for k in 0..3 {
            let j = cur.iter().position(|p| *p == perm[k]).unwrap();
            if j != k {
                let p = cur.remove(j);
                cur.insert(k, p);
                moves.push(Action::Reorder { from: j as u8, to: k as u8 });
            }
        }
        let mut t = tape.clone();
        for (n, m) in moves.into_iter().enumerate() {
            t.actions.insert(at + n, m);
        }
        let r = replay(&t).expect("a legal tape");
        assert_eq!((r.status, r.fights_passed, r.embers, r.debt, r.total_settlement), (base.status, base.fights_passed, base.embers, base.debt, base.total_settlement));
        picks3.push(r.state_hash[0] % 3);
        picks2.push(r.state_hash[0] % 2);
    }
    picks3.sort();
    picks3.dedup();
    picks2.sort();
    picks2.dedup();
    println!("Rare→Common picks reachable: {picks3:?}; Legendary→Rare picks reachable: {picks2:?}");
    assert!(picks3.len() >= 2 || picks2.len() >= 2, "the pick did not move");
}

fn worth(r: &Run) -> i64 {
    r.embers as i64 - r.debt as i64
}

/// The best single play of the hand (by settlement), as the greedy bot.
fn best_play(run: &Run) -> Action {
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
}

/// Fuzz: random and greedy actions over many seeds and loadouts. After every legal action, Embers
/// minus Debt moves exactly as the rules say (costs, prices, refunds, rewards, Writ), Debt falls
/// only by Repay or Writ, a fight ends with exactly one more fight passed, and a Cleared run has
/// passed all nine. No action sequence makes Embers or clears Debt beyond the rules.
#[test]
fn engine_embers_and_debt_follow_the_rules_under_odd_sequences() {
    let loadouts: [&[u8]; 6] = [&[], &[5], &[0, 2, 3], &[1, 4, 5], &[4], &[0, 1, 2]];
    let mut steps = 0u64;
    let mut cleared = 0;
    for s in 0..240u32 {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&s.to_le_bytes());
        seed[4] = 0xa5;
        let loadout = loadouts[s as usize % loadouts.len()];
        let mut run = Run::new(seed, loadout, false).unwrap();
        let mut rng = Rng::from_seed(&seed);
        for _ in 0..1_500 {
            if run.status.is_some() {
                break;
            }
            let a = match run.phase {
                Phase::Fight => match rng.below(14) {
                    0..=5 => best_play(&run),
                    6 => Action::Discard(rng.below(256) as u8),
                    7 => Action::Stoke,
                    8 => Action::Rake,
                    9 => Action::ExtraHand,
                    10 | 11 => Action::UseArcana { slot: rng.below(3) as u8, mask: rng.below(256) as u8, param: rng.below(10) as u8 },
                    12 => Action::Play(rng.below(256) as u8),
                    _ => Action::Repay(rng.below(4) as u8),
                },
                Phase::Auction => match rng.below(12) {
                    0..=2 => Action::Buy(rng.below(5) as u8),
                    3 => Action::Sell(rng.below(6) as u8),
                    4 => Action::Reroll,
                    5 => Action::Reorder { from: rng.below(6) as u8, to: rng.below(6) as u8 },
                    6 => Action::Repay(rng.below(20) as u8),
                    7 | 8 => Action::UseArcana { slot: rng.below(3) as u8, mask: rng.below(256) as u8, param: rng.below(10) as u8 },
                    _ => Action::LeaveAuction,
                },
                Phase::Ended => break,
            };
            let before = run.clone();
            if run.apply(a).is_err() {
                continue;
            }
            steps += 1;
            let d = worth(&run) - worth(&before);
            let fight_ended = before.phase == Phase::Fight && (run.phase != Phase::Fight || run.fight != before.fight);
            if fight_ended && run.status != Some(Status::Extinguished) {
                assert_eq!(run.fights_passed, before.fights_passed + 1, "{a:?}");
                let cap = clear_reward(before.fight) as i64 + 5 + 3 + before.hand.len() as i64;
                assert!(d <= cap && d >= -30, "{a:?}: worth moved by {d} at the end of fight {}", before.fight);
            } else if !fight_ended {
                assert_eq!(run.fights_passed, before.fights_passed, "{a:?}");
            }
            if run.debt < before.debt {
                let ok = matches!(a, Action::Repay(_))
                    || matches!(a, Action::UseArcana { slot, .. } if before.arcana[slot as usize] == A_WRIT);
                assert!(ok, "{a:?} lowered Debt {} -> {}", before.debt, run.debt);
            }
            match a {
                Action::Play(_) | Action::Discard(_) if !fight_ended => assert_eq!(d, 0, "{a:?}"),
                Action::Stoke => assert_eq!(d, -(before.stoke_cost() as i64)),
                Action::Rake => assert_eq!(d, -3),
                Action::ExtraHand => assert_eq!(d, -5),
                Action::Buy(i) => assert_eq!(d, -(before.offers[i as usize].unwrap().price() as i64)),
                Action::Sell(i) => {
                    let p = before.pages[i as usize];
                    assert!(!is_ledger(p));
                    assert_eq!(d, (page_price(p) / 2) as i64);
                }
                Action::Reroll => assert_eq!(d, -(before.reroll_cost() as i64)),
                Action::Reorder { .. } => assert_eq!(d, 0),
                Action::Repay(n) => {
                    assert_eq!(d, 0);
                    assert_eq!((before.embers - run.embers, before.debt - run.debt), (n as u32, n as u32));
                }
                Action::LeaveAuction => {
                    assert!(d <= 0, "LeaveAuction gained {d}");
                    assert_eq!(run.fight, before.fight + 1);
                }
                Action::UseArcana { slot, .. } => {
                    let id = before.arcana[slot as usize];
                    assert_eq!(run.arcana.len() + 1, before.arcana.len());
                    if id == A_WRIT {
                        assert!((0..=3).contains(&d), "Writ moved worth by {d}");
                    } else if !(id == A_BURN && fight_ended) {
                        assert_eq!(d, 0, "arcana {id} moved worth by {d}");
                    }
                }
                _ => {}
            }
            assert!(run.fights_passed <= 9);
        }
        if run.status == Some(Status::Cleared) {
            cleared += 1;
            assert_eq!((run.fights_passed, run.fight), (9, 8));
        }
    }
    println!("{steps} legal actions checked, {cleared} runs cleared");
}

/// Odd sequences the engine (and so the replay) must refuse, each as a whole tape.
#[test]
fn engine_refuses_odd_sequences() {
    let block = [0x42u8; 32];
    let op = [0x43u8; 36];
    let mk = |loadout: &[u8], actions: Vec<Action>| Tape {
        version: RULES_VERSION,
        ruleset: embers_core::ruleset_hash(),
        block_hash: block,
        out_point: op,
        loadout: loadout.to_vec(),
        actions,
    };
    // Anything after the end, even a Writ to clear Debt or a Star Chart.
    let t = mk(&[], vec![Action::Concede, Action::UseArcana { slot: 0, mask: 0, param: 0 }]);
    assert_eq!(replay(&t), Err(TapeError::TrailingActions));
    // Auction actions during a fight; fight actions at an auction.
    for a in [Action::Repay(1), Action::Reorder { from: 0, to: 0 }, Action::Sell(0), Action::Reroll, Action::LeaveAuction, Action::Buy(0)] {
        assert_eq!(replay(&mk(&[0], vec![a])), Err(TapeError::Illegal(0, RunError::WrongPhase)), "{a:?}");
    }
    // An arcana not held; a mask past the hand; six cards; Stoke a fourth time in one play.
    assert_eq!(replay(&mk(&[], vec![Action::UseArcana { slot: 0, mask: 1, param: 5 }])), Err(TapeError::Illegal(0, RunError::BadSlot)));
    assert_eq!(replay(&mk(&[], vec![Action::Play(0)])), Err(TapeError::Illegal(0, RunError::BadSelection)));
    assert_eq!(replay(&mk(&[], vec![Action::Play(0b11_1111)])), Err(TapeError::Illegal(0, RunError::BadSelection)));
    let t = mk(&[], vec![Action::Stoke, Action::Stoke, Action::Stoke, Action::Stoke]);
    assert_eq!(replay(&t), Err(TapeError::Illegal(3, RunError::LimitReached)));
    // A loadout of seven, of a borrowed page, or of the same card twice.
    assert!(matches!(replay(&mk(&[0, 1, 2, 3], vec![])), Err(TapeError::BadLoadout(_))));
    assert!(matches!(replay(&mk(&[6], vec![])), Err(TapeError::BadLoadout(_))));
    assert!(matches!(replay(&mk(&[5, 5], vec![])), Err(TapeError::BadLoadout(_))));
    // At the first auction: selling a Ledger card, reordering out of range, repaying what is not owed.
    let (base, at) = (0..100u8)
        .find_map(|s| {
            let t = play([s; 32], op, &[5]);
            t.actions.iter().position(|a| *a == Action::LeaveAuction).map(|at| (t, at))
        })
        .expect("an auction");
    for (a, err) in [
        (Action::Sell(0), RunError::BadSlot),
        (Action::Reorder { from: 0, to: 1 }, RunError::BadSlot),
        (Action::Repay(0), RunError::BadParam),
        (Action::Repay(200), RunError::BadParam),
        (Action::Buy(4), RunError::BadSlot),
    ] {
        let mut t = base.clone();
        t.actions.truncate(at);
        t.actions.push(a);
        assert_eq!(replay(&t), Err(TapeError::Illegal(at, err)), "{a:?}");
    }
    // Buying the same lot twice.
    let mut t = base.clone();
    t.actions.truncate(at);
    let mut r = Run::new(t.seed(), &[5], false).unwrap();
    for a in &t.actions {
        r.apply(*a).unwrap();
    }
    let lot = (0..4u8).find(|i| r.clone().apply(Action::Buy(*i)).is_ok());
    if let Some(i) = lot {
        t.actions.push(Action::Buy(i));
        t.actions.push(Action::Buy(i));
        assert_eq!(replay(&t), Err(TapeError::Illegal(at + 1, RunError::BadSlot)));
    }
}

// ================================================================== run type

#[test]
fn run_close_with_another_rules_version_or_card_order_is_refused() {
    let mut e = env();
    let p = e.player(1);
    let (l0, l2) = (e.token_cell(&p, 0, 1), e.token_cell(&p, 2, 1));
    let run = run_cell(&p, &[0, 2]);
    let ty = e.run_type.clone();
    let (t0, t2) = (e.token_type(0), e.token_type(2));
    let t = T::default()
        .i(&l0)
        .i(&l2)
        .o(e.cell(TOKEN_CAP, &p, Some(&t0)), amount(1))
        .o(e.cell(TOKEN_CAP, &p, Some(&t2)), amount(1))
        .o(e.cell(RUN_CAP, &p, Some(&ty)), run.encode());
    verify(&mut e, &t).expect("open with L1 and L3");
    let h = header(7200);
    let op = put(&mut e, &t.outputs[2..], &h)[0].clone();
    let (bh, o) = (hash32(h.hash().as_slice()), bytes36(op.as_slice()));

    // The same cards in another order (another page order, other scores).
    let tape = play(bh, o, &[2, 0]);
    let result = run.result_data(&o, &tape.seed(), &replay(&tape).unwrap(), &embers_core::rng::blake2b256(&[&tape.encode()]));
    let tx = close_tx(&mut e, &p, &op, &h, result, tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 12);

    // Another rules version in the tape header.
    let mut tape = play(bh, o, &[0, 2]);
    let honest = expected_result(&run, &op, &tape);
    tape.version = RULES_VERSION + 1;
    let tx = close_tx(&mut e, &p, &op, &h, honest.clone(), tape.encode().into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 12);

    // A header that claims more Ledger cards than it holds; an unknown action byte.
    let mut bytes = play(bh, o, &[0, 2]).encode();
    bytes[1 + 32 + 32 + 36] = 255;
    let tx = close_tx(&mut e, &p, &op, &h, honest.clone(), bytes.into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 9);
    let mut bytes = play(bh, o, &[0, 2]).encode();
    let last = bytes.len() - 2;
    bytes[last] = 0x99;
    let tx = close_tx(&mut e, &p, &op, &h, honest, bytes.into());
    assert_code(e.ctx.verify_tx(&tx, MAX_CYCLES), 9);
}

/// A result cannot pass through a claim (in and out again), which would let it be counted by the
/// mint and claimed again later.
#[test]
fn run_result_cannot_pass_through_a_claim() {
    let mut e = env();
    let alice = e.player(1);
    let (r, cell) = result_under(&mut e, &lh(&alice), &alice, Status::Cleared, 9, seed_for(4));
    let (token, n) = payout(&cell).unwrap();
    let data = e.ctx.get_cell(&r).unwrap().1.to_vec();
    let mint_lock = e.mint_lock(token);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let (ty, rt) = (e.token_type(token), e.run_type.clone());
    let t = T::default()
        .i(&mint)
        .i(&r)
        .o(e.cell(MINT_CAP, &mint_lock, None), vec![])
        .o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(n))
        .o(e.cell(RESULT_CAP, &alice, Some(&rt)), data);
    assert_code(verify(&mut e, &t), 5);
}

/// Closing one run and claiming another's result in the same transaction: one group, two inputs.
#[test]
fn run_close_and_claim_in_one_transaction_is_refused() {
    let mut e = env();
    let p = e.player(1);
    let run = run_cell(&p, &[]);
    let h = header(7300);
    let op = open(&mut e, &p, &run, &h);
    let tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[]);
    let tx = close_tx(&mut e, &p, &op, &h, expected_result(&run, &op, &tape), tape.encode().into());
    let (r, cell) = result_under(&mut e, &lh(&p), &p, Status::Cleared, 9, seed_for(1));
    let (token, n) = payout(&cell).unwrap();
    let mint_lock = e.mint_lock(token);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let ty = e.token_type(token);
    let both = tx
        .as_advanced_builder()
        .input(CellInput::new(r, 0))
        .input(CellInput::new(mint, 0))
        .output(e.cell(MINT_CAP, &mint_lock, None))
        .output_data(Bytes::new())
        .output(e.cell(TOKEN_CAP, &p, Some(&ty)))
        .output_data(Bytes::from(amount(n)))
        .build();
    let both = e.ctx.complete_tx(both);
    assert_code(e.ctx.verify_tx(&both, MAX_CYCLES), 5);
}

/// How long a legal tape can be: Reorder is free and unlimited at an auction. Replaying 20,000
/// of them costs the closer's own cycles only (no one else's transaction carries a tape).
#[test]
fn note_run_tape_padded_with_free_reorders() {
    let mut e = env();
    let p = e.player(1);
    let card = e.token_cell(&p, 0, 1);
    let run = run_cell(&p, &[0]);
    let (ty, t0) = (e.run_type.clone(), e.token_type(0));
    let t = T::default().i(&card).o(e.cell(TOKEN_CAP, &p, Some(&t0)), amount(1)).o(e.cell(RUN_CAP, &p, Some(&ty)), run.encode());
    verify(&mut e, &t).expect("open");
    let h = header(7400);
    let op = put(&mut e, &t.outputs[1..], &h)[0].clone();
    let mut tape = play(hash32(h.hash().as_slice()), bytes36(op.as_slice()), &[0]);
    let Some(at) = tape.actions.iter().position(|a| *a == Action::LeaveAuction) else { return };
    for _ in 0..20_000 {
        tape.actions.insert(at, Action::Reorder { from: 0, to: 0 });
    }
    let result = expected_result(&run, &op, &tape);
    let tx = close_tx(&mut e, &p, &op, &h, result, tape.encode().into());
    let cycles = e.ctx.verify_tx(&tx, MAX_CYCLES).expect("a padded tape is legal");
    println!("tape of {} bytes ({} actions): {cycles} cycles", tape.encode().len(), tape.actions.len());
}

// ================================================================== mint

/// VULN (griefing): a mint cell is one shared cell per token, and anyone may spend it with no
/// signature in a transaction that burns no result and mints nothing (the mint lock then has
/// nothing to check). One fee per block spends every mint cell of every token and gives each
/// back, so every claim built on the old out points is dead; with the tx pool's replace-by-fee,
/// a pending claim can be replaced too. No reward can be claimed while it goes on.
#[test]
#[ignore = "KNOWN (R3-V2): anyone can spend every mint cell with nothing owed, at fee cost, blocking claims; the page re-reads the mint cell and retries; not fixed in the script: redeploying embers-run or embers-mint changes every card and Ash shard type on testnet (see SECURITY.md)"]
fn mint_cells_cycled_by_anyone_with_nothing_owed() {
    let mut e = env();
    let griefer = e.player(9);
    let fee = e.create(1_000 * CKB, &griefer, None, vec![]);
    let mut t = T::default().i(&fee);
    for token in 0..7u8 {
        let lock = e.mint_lock(token);
        let m = e.create(MINT_CAP, &lock, None, vec![]);
        t = t.i(&m).o(e.cell(MINT_CAP, &lock, None), vec![]);
    }
    t = t.o(e.cell(1_000 * CKB - 100_000, &griefer, None), vec![]);
    verify(&mut e, &t).expect("all seven mint cells spent and returned, nothing claimed");
}

// ================================================================== offer with the mint

fn offer_args(seller: &[u8; 32], coin: &[u8; 32], price: u128, allowance: u64) -> Vec<u8> {
    let mut a = seller.to_vec();
    a.extend_from_slice(coin);
    a.extend_from_slice(&price.to_le_bytes());
    a.extend_from_slice(&allowance.to_le_bytes());
    a
}

/// An offer priced in Ash shards, "paid" with shards minted in the same transaction from the
/// buyer's own reward: the mint lets reward tokens go only to the player they are owed to.
#[test]
fn offer_paid_in_shards_minted_from_the_buyers_reward_is_refused() {
    let mut e = env();
    let offer_op = e.ctx.deploy_cell(read(OFFER_BIN));
    let (seller, buyer) = (e.player(1), e.player(2));
    let shard = e.token_type(SHARD_TOKEN);
    let card = e.other_lock(0xca);
    let lock = script(&mut e, &offer_op, ScriptHashType::Data2, offer_args(&lh(&seller), &lh(&shard), 3, ALLOWANCE));
    let o = e.create(OFFER_CAP, &lock, Some(&card), amount(1));
    let (r, cell) = result_under(&mut e, &lh(&buyer), &buyer, Status::Extinguished, 9, [1; 32]);
    assert_eq!(payout(&cell), Some((SHARD_TOKEN, 3)));
    let mint_lock = e.mint_lock(SHARD_TOKEN);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let t = T::default()
        .i(&o)
        .i(&mint)
        .i(&r)
        .o(cell_with(OFFER_CAP - ALLOWANCE, &seller, Some(shard.clone())), amount(3))
        .o(e.cell(MINT_CAP, &mint_lock, None), vec![])
        .o(cell_with(ALLOWANCE + RESULT_CAP - 100_000, &buyer, Some(card)), amount(1));
    assert_code(verify(&mut e, &t), 34);
}

/// The same with a run the buyer played *for the seller* (anyone may name any player): the
/// shards are owed to the seller, so they pay the offer. The buyer gave up a run's reward; the
/// seller got the price. A payment, not a theft.
#[test]
fn note_offer_paid_with_a_reward_owed_to_the_seller() {
    let mut e = env();
    let offer_op = e.ctx.deploy_cell(read(OFFER_BIN));
    let (seller, buyer) = (e.player(1), e.player(2));
    let shard = e.token_type(SHARD_TOKEN);
    let card = e.other_lock(0xca);
    let lock = script(&mut e, &offer_op, ScriptHashType::Data2, offer_args(&lh(&seller), &lh(&shard), 3, ALLOWANCE));
    let o = e.create(OFFER_CAP, &lock, Some(&card), amount(1));
    let (r, _) = result_under(&mut e, &lh(&seller), &buyer, Status::Extinguished, 9, [1; 32]);
    let mint_lock = e.mint_lock(SHARD_TOKEN);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let t = T::default()
        .i(&o)
        .i(&mint)
        .i(&r)
        .o(cell_with(OFFER_CAP - ALLOWANCE, &seller, Some(shard.clone())), amount(3))
        .o(e.cell(MINT_CAP, &mint_lock, None), vec![])
        .o(cell_with(ALLOWANCE + RESULT_CAP - 100_000, &buyer, Some(card)), amount(1));
    verify(&mut e, &t).expect("the seller's own reward pays the seller");
}

// ================================================================== duel

struct W {
    e: Env,
    duel_op: OutPoint,
    a: Script,
    b: Script,
}

fn dworld() -> W {
    let mut e = env();
    let duel_op = e.ctx.deploy_cell(read(DUEL_BIN));
    let (a, b) = (e.player(1), e.player(2));
    W { e, duel_op, a, b }
}

impl W {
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
    fn duel_out(&mut self, ty: &Script, d: &Duel) -> (CellOutput, Vec<u8>) {
        let z = self.zero();
        (cell_with(DUEL_CAP, &z, Some(ty.clone())), d.encode())
    }
    fn stake_out(&mut self, owner: &[u8; 32], ty: &Script, token: u8) -> (CellOutput, Vec<u8>) {
        let l = self.slock(owner, ty);
        let tt = self.e.token_type(token);
        (cell_with(STAKE_CAP, &l, Some(tt)), amount(1))
    }
    fn token_out(&mut self, owner: &Script, token: u8) -> (CellOutput, Vec<u8>) {
        let tt = self.e.token_type(token);
        (cell_with(STAKE_CAP, owner, Some(tt)), amount(1))
    }

    /// Offer (A stakes L6, brings `la`) and accept (B stakes L4, brings nothing); both verified.
    fn matched(&mut self, la: &[u8]) -> (OutPoint, Duel, [OutPoint; 2], HeaderView) {
        let (a, b) = (self.a.clone(), self.b.clone());
        let stake = self.e.token_cell(&a, 5, 1);
        let ty = self.dtype(&stake);
        let offer = Duel {
            matched: false,
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [Side { lock_hash: lh(&a), token: 5, amount: 1, loadout: la.to_vec() }, Side { lock_hash: [0; 32], token: 3, amount: 1, loadout: vec![] }],
            ..Default::default()
        };
        let mut t = T::default().i(&stake);
        let mut back = vec![];
        for c in la {
            let tc = self.e.token_cell(&a, *c, 1);
            t = t.i(&tc);
            back.push(self.token_out(&a, *c));
        }
        let mut outs = vec![self.duel_out(&ty, &offer), self.stake_out(&lh(&a), &ty, 5)];
        outs.extend(back);
        t.outputs = outs.clone();
        verify(&mut self.e, &t).expect("offer");
        let ops = put(&mut self.e, &outs, &header(10));

        let m = offer.accepted_by(lh(&b), vec![]);
        let bt = self.e.token_cell(&b, 3, 1);
        let outs = vec![self.duel_out(&ty, &m), self.stake_out(&lh(&b), &ty, 3)];
        let t = T { inputs: vec![(ops[0].clone(), 0), (bt, 0)], outputs: outs.clone(), ..Default::default() };
        verify(&mut self.e, &t).expect("accept");
        let h = header(20);
        let mops = put(&mut self.e, &outs, &h);
        let mut m = m;
        m.origin_set = true;
        m.origin_block = hash32(h.hash().as_slice());
        m.origin_out_point = bytes36(mops[0].as_slice());
        m.origin_ms = h.timestamp();
        (mops[0].clone(), m, [ops[1].clone(), mops[1].clone()], h)
    }

    /// One match → match step, with a cell of `signer` in it; verified and put on chain if `keep`.
    fn step(&mut self, ty: &Script, m_op: &OutPoint, since: u64, next: &Duel, act: Vec<u8>, signer: Option<&Script>, h: Option<&HeaderView>) -> T {
        let mut inputs = vec![(m_op.clone(), since)];
        if let Some(s) = signer {
            let c = self.e.create(100 * CKB, s, None, vec![]);
            inputs.push((c, 0));
        }
        T { inputs, outputs: vec![self.duel_out(ty, next)], witness0: Some(act), header_deps: h.into_iter().cloned().collect() }
    }
    fn go(&mut self, t: &T, n: u64) -> OutPoint {
        verify(&mut self.e, t).expect("step");
        put(&mut self.e, &t.outputs, &header(n))[0].clone()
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

fn duel_type_of(w: &mut W, m_op: &OutPoint) -> Script {
    w.e.ctx.get_cell(m_op).unwrap().0.type_().to_opt().unwrap()
}

/// Both sides commit and reveal the same play (each under its own lock): a tie. Each stake goes
/// back; neither side (nor anyone resolving) can take both.
#[test]
fn duel_tie_returns_each_stake_and_cannot_be_taken() {
    let mut w = dworld();
    let (m_op, m, stakes, h) = w.matched(&[]);
    let ty = duel_type_of(&mut w, &m_op);
    let (a, b) = (w.a.clone(), w.b.clone());
    let tape = play(m.origin_block, m.origin_out_point, &[]).encode();
    let (sa, sb) = ([1u8; 32], [2u8; 32]);

    let mut m1 = m.clone();
    m1.entries[0].commit = commitment(&lh(&a), &sa, &tape);
    let t = w.step(&ty, &m_op, 0, &m1, commit_act(0, m1.entries[0].commit), Some(&a), Some(&h));
    let op1 = w.go(&t, 21);
    let mut m2 = m1.clone();
    m2.entries[1].commit = commitment(&lh(&b), &sb, &tape);
    m2.phase = 1;
    let t = w.step(&ty, &op1, 0, &m2, commit_act(1, m2.entries[1].commit), Some(&b), None);
    let op2 = w.go(&t, 22);
    let r = replay(&Tape::decode(&tape).unwrap()).unwrap();
    let mut m3 = m2.clone();
    m3.entries[0].reveal(&r);
    let t = w.step(&ty, &op2, 0, &m3, reveal_act(0, sa, &tape), None, None);
    let op3 = w.go(&t, 23);
    let mut m4 = m3.clone();
    m4.entries[1].reveal(&r);
    let t = w.step(&ty, &op3, 0, &m4, reveal_act(1, sb, &tape), None, None);
    let op4 = w.go(&t, 24);

    let resolve = |outs: Vec<(CellOutput, Vec<u8>)>| T {
        inputs: vec![(op4.clone(), 0), (stakes[0].clone(), 0), (stakes[1].clone(), 0)],
        outputs: outs,
        ..Default::default()
    };
    for winner in [a.clone(), b.clone()] {
        let outs = vec![w.token_out(&winner, 5), w.token_out(&winner, 3), (cell_with(DUEL_CAP, &a, None), vec![])];
        assert_code(verify(&mut w.e, &resolve(outs)), 73);
    }
    let outs = vec![w.token_out(&a, 5), w.token_out(&b, 3), (cell_with(DUEL_CAP, &a, None), vec![])];
    verify(&mut w.e, &resolve(outs)).expect("a tie returns each stake");
}

/// A side reveals a tape played with Ledger cards it did not bring (on the right seed, committed
/// honestly): refused, so cards are only ever played by the side that showed them.
#[test]
fn duel_reveal_with_cards_the_side_did_not_bring_is_refused() {
    let mut w = dworld();
    let (m_op, m, _, h) = w.matched(&[]);
    let ty = duel_type_of(&mut w, &m_op);
    let a = w.a.clone();
    let tape = play(m.origin_block, m.origin_out_point, &[5, 4]).encode();
    let s = [9u8; 32];
    let mut m1 = m.clone();
    m1.entries[0].commit = commitment(&lh(&a), &s, &tape);
    let t = w.step(&ty, &m_op, 0, &m1, commit_act(0, m1.entries[0].commit), Some(&a), Some(&h));
    let op1 = w.go(&t, 21);
    let mut m2 = m1.clone();
    m2.phase = 1;
    let t = w.step(&ty, &op1, ABS_TS | m.commit_deadline(), &m2, vec![embers_core::duel::ACT_CLOSE], None, None);
    let op2 = w.go(&t, 22);
    let mut m3 = m2.clone();
    m3.entries[0].reveal(&replay(&Tape::decode(&tape).unwrap()).unwrap());
    let t = w.step(&ty, &op2, 0, &m3, reveal_act(0, s, &tape), None, None);
    assert_code(verify(&mut w.e, &t), 72);
}

/// The reveal window is enforced only by a resolve: after it ends, a side that has not revealed
/// can still reveal until someone resolves, and so turn "only A revealed, A wins" into B's win.
/// B's tape was committed before the window, so B gains no information; A must resolve promptly.
#[test]
fn note_duel_reveal_after_the_reveal_deadline_still_counts() {
    let mut w = dworld();
    let (m_op, m, stakes, h) = w.matched(&[]);
    let ty = duel_type_of(&mut w, &m_op);
    let (a, b) = (w.a.clone(), w.b.clone());
    let tape_a = concede_tape(m.origin_block, m.origin_out_point, &[]).encode();
    let tape_b = play(m.origin_block, m.origin_out_point, &[]).encode();
    let (sa, sb) = ([1u8; 32], [2u8; 32]);
    let mut m1 = m.clone();
    m1.entries[0].commit = commitment(&lh(&a), &sa, &tape_a);
    let t = w.step(&ty, &m_op, 0, &m1, commit_act(0, m1.entries[0].commit), Some(&a), Some(&h));
    let op1 = w.go(&t, 21);
    let mut m2 = m1.clone();
    m2.entries[1].commit = commitment(&lh(&b), &sb, &tape_b);
    m2.phase = 1;
    let t = w.step(&ty, &op1, 0, &m2, commit_act(1, m2.entries[1].commit), Some(&b), None);
    let op2 = w.go(&t, 22);
    let mut m3 = m2.clone();
    m3.entries[0].reveal(&replay(&Tape::decode(&tape_a).unwrap()).unwrap());
    let t = w.step(&ty, &op2, 0, &m3, reveal_act(0, sa, &tape_a), None, None);
    let op3 = w.go(&t, 23);
    // Past the reveal deadline A could resolve as the only side revealed ...
    let late = ABS_TS | (m.reveal_deadline() + 3600);
    let outs = vec![w.token_out(&a, 5), w.token_out(&a, 3), (cell_with(DUEL_CAP, &a, None), vec![])];
    let t = T { inputs: vec![(op3.clone(), late), (stakes[0].clone(), 0), (stakes[1].clone(), 0)], outputs: outs, ..Default::default() };
    verify(&mut w.e, &t).expect("A may take both stakes now");
    // ... but B's late reveal (an hour after the deadline) is still accepted first.
    let mut m4 = m3.clone();
    m4.entries[1].reveal(&replay(&Tape::decode(&tape_b).unwrap()).unwrap());
    let t = w.step(&ty, &op3, late, &m4, reveal_act(1, sb, &tape_b), None, None);
    verify(&mut w.e, &t).expect("a reveal after the deadline");
}

/// Minted amounts are summed per player. With wrapping addition, u128::MAX + 2 would read as 1
/// and an owed 1 would let a player mint 2^128 tokens; the sum saturates, so it is refused.
#[test]
fn mint_amounts_that_wrap_around_are_refused() {
    let mut e = env();
    let alice = e.player(1);
    let (r, cell) = result_under(&mut e, &lh(&alice), &alice, Status::Cleared, 9, seed_for(5));
    assert_eq!(payout(&cell), Some((5, 1)));
    let mint_lock = e.mint_lock(5);
    let mint = e.create(MINT_CAP, &mint_lock, None, vec![]);
    let ty = e.token_type(5);
    let t = T::default()
        .i(&mint)
        .i(&r)
        .o(e.cell(MINT_CAP, &mint_lock, None), vec![])
        .o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(u128::MAX))
        .o(e.cell(TOKEN_CAP, &alice, Some(&ty)), amount(2));
    assert_code(verify(&mut e, &t), 35);
}
