//! Property and regression tests for the rules engine, through its public API
//! only. They are the safety net for refactors: a change that alters any
//! observable behaviour (legality of an action, a score, a state hash, a byte of
//! a tape or a result cell) should fail at least one of them.
//!
//! The runs are played by a small deterministic bot below. It has its own
//! pseudo-random generator (SplitMix64), independent of the engine's, so the bot
//! itself does not change when the engine is refactored; it reads only public
//! state that the rules define (hand, phase, offers, ...).

use std::collections::HashSet;
use std::sync::OnceLock;

use embers_core::cards::{evaluate, Card};
use embers_core::cells::{commission, payout, ResultCell, RunCell, LEDGER_KINDS, SHARD_TOKEN, TOKENS};
use embers_core::content::*;
use embers_core::duel::{self, Duel, Entry, Side};
use embers_core::rng::blake2b256;
use embers_core::{decode_action, replay, ruleset_hash, Action, Event, Phase, Run, RunResult, Status, Tape, TapeError};

// ------------------------------------------------------------------ the bot

/// SplitMix64: the bot's own randomness.
#[derive(Clone)]
struct Mix(u64);

impl Mix {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn byte(&mut self) -> u8 {
        self.next() as u8
    }
}

/// One run to play: what the chain would give (block hash, out point), the
/// player's choices (loadout) and the bot's own seed and temperament.
#[derive(Clone, Debug)]
struct Scenario {
    block_hash: [u8; 32],
    out_point: [u8; 36],
    loadout: Vec<u8>,
    player: [u8; 32],
    bot_seed: u64,
    /// Percent of decisions that are random (often illegal) actions.
    chaos: u64,
}

fn scenario(i: u32, chaos: u64) -> Scenario {
    let ib = i.to_le_bytes();
    let block_hash = blake2b256(&[b"prop-block", &ib]);
    let mut out_point = [0u8; 36];
    out_point[..32].copy_from_slice(&blake2b256(&[b"prop-tx", &ib]));
    out_point[32..].copy_from_slice(&(i % 4).to_le_bytes());
    let mut m = Mix(0x5eed_0000_0000_0000 ^ i as u64);
    let n = m.below(MAX_LOADOUT as u64 + 1) as usize;
    let mut loadout = Vec::new();
    while loadout.len() < n {
        let l = m.below(LEDGER_KINDS as u64) as u8;
        if !loadout.contains(&l) {
            loadout.push(l);
        }
    }
    Scenario { block_hash, out_point, loadout, player: blake2b256(&[b"prop-player", &ib]), bot_seed: m.next(), chaos }
}

fn cards_of(run: &Run, mask: u16) -> Vec<Card> {
    (0..run.hand.len()).filter(|i| mask & (1 << i) != 0).map(|i| *run.card(run.hand[i]).unwrap()).collect()
}

/// The play with the best base score (chips x mult, before pages), respecting
/// the Midnight Inspector's "exactly five cards" rule.
fn best_play(run: &Run) -> u8 {
    let n = run.hand.len();
    let need = if collector(run.fight) == Collector::Warden(2) { n.min(5) as u32 } else { 0 };
    let mut best = (0u64, 0u8);
    for m in 1u16..(1 << n) {
        let k = m.count_ones();
        if k > 5 || (need > 0 && k != need) {
            continue;
        }
        let cards = cards_of(run, m);
        let (t, scoring) = evaluate(&cards);
        let (bc, bm) = hand_base(t, run.hand_levels[t as usize]);
        let chips = bc + scoring.iter().map(|&i| cards[i].chip_value()).sum::<u64>();
        // Prefer fewer cards on ties: keeps cards for later hands.
        let score = (chips * bm) * 8 + (8 - k as u64);
        if score > best.0 {
            best = (score, m as u8);
        }
    }
    best.1
}

fn random_mask(m: &mut Mix, n: usize, max: u64) -> u8 {
    if n == 0 {
        return 1;
    }
    let k = 1 + m.below(max.min(n as u64));
    let mut mask = 0u8;
    while (mask.count_ones() as u64) < k {
        mask |= 1 << m.below(n as u64);
    }
    mask
}

fn any_action(m: &mut Mix) -> Action {
    match m.below(13) {
        0 => Action::Play(m.byte()),
        1 => Action::Discard(m.byte()),
        2 => Action::Stoke,
        3 => Action::Rake,
        4 => Action::ExtraHand,
        5 => Action::UseArcana { slot: m.below(3) as u8, mask: m.byte(), param: m.below(10) as u8 },
        6 => Action::Buy(m.below(5) as u8),
        7 => Action::Sell(m.below(6) as u8),
        8 => Action::Reroll,
        9 => Action::Reorder { from: m.below(6) as u8, to: m.below(6) as u8 },
        10 => Action::Repay(m.below(20) as u8),
        11 => Action::LeaveAuction,
        _ => Action::Concede,
    }
}

fn decide(run: &Run, m: &mut Mix, chaos: u64) -> Action {
    if m.below(100) < chaos {
        return any_action(m);
    }
    if m.below(600) == 0 {
        return Action::Concede;
    }
    let n = run.hand.len();
    let r = m.below(100);
    match run.phase {
        Phase::Fight => {
            let best = best_play(run);
            let behind = run.settled < run.due;
            match r {
                0..=7 if behind && run.embers >= 6 => Action::Stoke,
                8..=10 if behind => Action::Rake,
                11..=12 if behind => Action::ExtraHand,
                13..=24 if run.discards_left > 0 && n > 5 => {
                    // Discard up to five cards outside the best play.
                    let mut d = 0u8;
                    for i in 0..n {
                        if best & (1 << i) == 0 && d.count_ones() < 5 && m.below(3) != 0 {
                            d |= 1 << i;
                        }
                    }
                    Action::Discard(if d == 0 { random_mask(m, n, 5) } else { d })
                }
                25..=29 if !run.arcana.is_empty() => Action::UseArcana {
                    slot: m.below(run.arcana.len() as u64) as u8,
                    mask: random_mask(m, n, 2),
                    param: m.below(9) as u8,
                },
                30..=35 => Action::Play(random_mask(m, n, 5)),
                _ => Action::Play(best),
            }
        }
        Phase::Auction => match r {
            0..=24 => Action::Buy(m.below(4) as u8),
            25..=29 if !run.pages.is_empty() => Action::Sell(m.below(run.pages.len() as u64) as u8),
            30..=34 => Action::Reroll,
            35..=38 if !run.pages.is_empty() => Action::Reorder {
                from: m.below(run.pages.len() as u64) as u8,
                to: m.below(run.pages.len() as u64) as u8,
            },
            39..=48 if run.debt > 0 && run.embers > 0 => {
                Action::Repay(1 + m.below(run.debt.min(run.embers).min(255) as u64) as u8)
            }
            49..=55 if !run.arcana.is_empty() => Action::UseArcana {
                slot: m.below(run.arcana.len() as u64) as u8,
                mask: 0,
                param: m.below(9) as u8,
            },
            _ => Action::LeaveAuction,
        },
        Phase::Ended => Action::Concede,
    }
}

// ------------------------------------------------------------- invariants

#[derive(Clone, Copy)]
struct Snap {
    embers: u32,
    debt: u32,
    fight: u8,
    fights_passed: u8,
    total_settlement: u64,
}

fn snap(run: &Run) -> Snap {
    Snap {
        embers: run.embers,
        debt: run.debt,
        fight: run.fight,
        fights_passed: run.fights_passed,
        total_settlement: run.total_settlement,
    }
}

fn sorted(v: impl IntoIterator<Item = u8>) -> Vec<u8> {
    let mut v: Vec<u8> = v.into_iter().collect();
    v.sort();
    v
}

/// Everything that must hold after every legal action.
fn check_invariants(ctx: &str, before: Snap, a: Action, run: &Run, loadout: &[u8]) {
    let ended = run.phase == Phase::Ended;
    assert_eq!(ended, run.status.is_some(), "{ctx}: phase/status disagree");
    assert_eq!(ended, run.result().is_some(), "{ctx}: result() only when ended");
    assert!(run.fight < FIGHTS, "{ctx}: fight {}", run.fight);
    assert!(run.fights_passed <= FIGHTS, "{ctx}: fights_passed {}", run.fights_passed);

    // Progress only moves forward, one step at a time.
    assert!(run.fights_passed >= before.fights_passed && run.fights_passed <= before.fights_passed + 1, "{ctx}");
    assert!(run.fight >= before.fight && run.fight <= before.fight + 1, "{ctx}");
    if run.fight != before.fight {
        assert_eq!(a, Action::LeaveAuction, "{ctx}: only leaving the auction starts a fight");
    }
    assert!(run.total_settlement >= before.total_settlement, "{ctx}: settlement went down");
    assert!(run.total_settlement >= run.settled, "{ctx}");

    match run.phase {
        Phase::Fight => assert_eq!(run.fights_passed, run.fight, "{ctx}"),
        Phase::Auction => assert_eq!(run.fights_passed, run.fight + 1, "{ctx}"),
        Phase::Ended => match run.status.unwrap() {
            Status::Cleared => assert_eq!((run.fight, run.fights_passed), (FIGHTS - 1, FIGHTS), "{ctx}"),
            Status::Extinguished => assert_eq!(run.fights_passed, run.fight, "{ctx}"),
            Status::Conceded => {
                assert_eq!(a, Action::Concede, "{ctx}: only Concede abandons a run");
                assert!(run.fights_passed == run.fight || run.fights_passed == run.fight + 1, "{ctx}");
            }
        },
    }
    if run.status == Some(Status::Cleared) {
        assert_ne!(a, Action::Concede);
    }

    // Borrowing never takes Debt past the limit (interest at a fight start may).
    if run.debt > before.debt && a != Action::LeaveAuction {
        assert!(run.debt <= DEBT_LIMIT, "{ctx}: borrowed past the limit: {} -> {}", before.debt, run.debt);
    }
    if matches!(a, Action::Repay(_)) {
        assert!(run.debt < before.debt && run.embers < before.embers, "{ctx}");
        assert_eq!(before.debt - run.debt, before.embers - run.embers, "{ctx}: repay is one for one");
    }

    // Limits.
    assert!(run.hand.len() <= HAND_SIZE, "{ctx}");
    assert!(run.pending_stokes <= 3, "{ctx}");
    assert!(run.rakes_used() <= 2, "{ctx}");
    assert!(run.hands_left <= BASE_HANDS + 1, "{ctx}");
    assert!(run.discards_left <= BASE_DISCARDS + 2, "{ctx}");
    assert!(run.pages.len() <= MAX_PAGES, "{ctx}");
    assert!(run.arcana.len() <= MAX_ARCANA, "{ctx}");
    assert!(run.arcana.iter().all(|a| *a < ARCANA_KINDS), "{ctx}");
    assert!(run.pages.iter().all(|p| *p < PAGE_KINDS), "{ctx}");
    assert!(run.hand_levels.iter().all(|l| *l >= 1), "{ctx}");
    assert!(run.due > 0, "{ctx}");

    // The Ledger cards brought in stay for the whole run (they cannot be sold).
    assert_eq!(sorted(run.pages.iter().copied().filter(|p| is_ledger(*p))), sorted(loadout.iter().copied()), "{ctx}");

    // Cards: hand ids are distinct and exist; hand + draw pile fit in the deck,
    // and at the start of a fight they are the whole deck.
    let hand: HashSet<u16> = run.hand.iter().copied().collect();
    assert_eq!(hand.len(), run.hand.len(), "{ctx}: duplicate card in hand");
    assert!(run.hand.iter().all(|id| run.card(*id).is_some()), "{ctx}: card in hand not in deck");
    let ids: HashSet<u16> = run.deck.iter().map(|c| c.id).collect();
    assert_eq!(ids.len(), run.deck.len(), "{ctx}: duplicate card id in deck");
    assert!(run.hand.len() + run.draw_len() <= run.deck.len(), "{ctx}");
    if a == Action::LeaveAuction && run.phase == Phase::Fight {
        assert_eq!(run.hand.len() + run.draw_len(), run.deck.len(), "{ctx}: fresh fight must hold the whole deck");
        assert_eq!(run.hand.len(), HAND_SIZE.min(run.deck.len()), "{ctx}");
        assert_eq!(run.settled, 0, "{ctx}");
    }

    if let Some(r) = run.result() {
        assert_eq!(
            (r.status, r.fights_passed, r.embers, r.debt, r.total_settlement, r.state_hash),
            (run.status.unwrap(), run.fights_passed, run.embers, run.debt, run.total_settlement, run.state_hash()),
            "{ctx}"
        );
    }
}

// ----------------------------------------------------------------- playing

struct Played {
    sc: Scenario,
    tape: Tape,
    result: RunResult,
    /// State hash after every applied action.
    hashes: Vec<[u8; 32]>,
    rejected: usize,
}

fn new_tape(sc: &Scenario) -> Tape {
    Tape {
        version: RULES_VERSION,
        ruleset: ruleset_hash(),
        block_hash: sc.block_hash,
        out_point: sc.out_point,
        loadout: sc.loadout.clone(),
        rate: 0,
        deck: 0,
        locked: 0,
        actions: Vec::new(),
    }
}

/// Plays a scenario with the bot, checking every invariant along the way.
/// Illegal actions are refused and must leave the run exactly as it was.
fn play(sc: &Scenario) -> Played {
    let mut tape = new_tape(sc);
    let mut run = Run::new(tape.seed(), &sc.loadout, false).expect("valid loadout");
    assert_eq!(run.phase, Phase::Fight);
    assert_eq!((run.fight, run.fights_passed, run.debt), (0, 0, 0));
    assert_eq!(run.hand.len() + run.draw_len(), run.deck.len());
    let mut m = Mix(sc.bot_seed);
    let mut hashes = Vec::new();
    let mut rejected = 0;
    let mut decisions = 0;
    while run.status.is_none() {
        decisions += 1;
        let a = if decisions > 20_000 { Action::Concede } else { decide(&run, &mut m, sc.chaos) };
        let before = snap(&run);
        let dbg = format!("{run:?}");
        let h = run.state_hash();
        match run.apply(a) {
            Ok(()) => {
                let ctx = format!("{sc:?} action #{} {a:?}", tape.actions.len());
                check_invariants(&ctx, before, a, &run, &sc.loadout);
                tape.actions.push(a);
                hashes.push(run.state_hash());
            }
            Err(e) => {
                rejected += 1;
                assert_eq!(run.state_hash(), h, "{a:?} refused with {e:?} but changed the state hash");
                assert_eq!(format!("{run:?}"), dbg, "{a:?} refused with {e:?} but changed the run");
            }
        }
    }
    assert_eq!(run.apply(Action::Concede), Err(embers_core::Error::RunEnded));
    assert_eq!(run.apply(Action::Play(1)), Err(embers_core::Error::RunEnded));
    let result = run.result().unwrap();
    Played { sc: sc.clone(), tape, result, hashes, rejected }
}

/// The result cell the run script demands for this run (as the contract and
/// `emb_result_cell` build it: tape hash over the encoded tape bytes).
fn result_cell(sc: &Scenario, tape: &Tape, r: &RunResult) -> Vec<u8> {
    let cell = RunCell { rules_version: RULES_VERSION, player_lock_hash: sc.player, loadout: sc.loadout.clone() };
    cell.result_data(&tape.out_point, &tape.seed(), r, &blake2b256(&[&tape.encode()]))
}

const CORPUS: u32 = 200;

/// 200 runs played by the mostly-sensible bot (5% random actions).
fn corpus() -> &'static [Played] {
    static C: OnceLock<Vec<Played>> = OnceLock::new();
    C.get_or_init(|| (0..CORPUS).map(|i| play(&scenario(i, 5))).collect())
}

// ------------------------------------------------------------ determinism

/// Same seed + same actions: same state after every step, same result, same
/// result cell bytes; whether or not events are recorded, and when the run is
/// cloned midway (the simulator previews plays on clones).
#[test]
fn determinism_same_seed_same_actions() {
    for p in corpus() {
        // The bot is a pure function of the scenario and the engine.
        let again = play(&p.sc);
        assert_eq!(again.tape, p.tape, "{:?}", p.sc);
        assert_eq!(again.hashes, p.hashes);
        assert_eq!(again.result, p.result);

        // Replay the actions by hand, recording events this time.
        let mut run = Run::new(p.tape.seed(), &p.sc.loadout, true).unwrap();
        let mid = p.tape.actions.len() / 2;
        let mut fork = None;
        for (i, a) in p.tape.actions.iter().enumerate() {
            if i == mid {
                fork = Some(run.clone());
            }
            run.apply(*a).unwrap();
            assert_eq!(run.state_hash(), p.hashes[i], "{:?} step {i}", p.sc);
        }
        assert_eq!(run.result(), Some(p.result));

        let mut fork = fork.unwrap();
        for a in &p.tape.actions[mid..] {
            fork.apply(*a).unwrap();
        }
        assert_eq!(fork.result(), Some(p.result));

        // Verification gives the same result, and the cell is byte-identical.
        let r = replay(&p.tape).unwrap();
        assert_eq!(r, p.result);
        assert_eq!(result_cell(&p.sc, &p.tape, &r), result_cell(&p.sc, &again.tape, &again.result));
    }
}

/// Different seeds give different runs: the seed actually reaches the state.
#[test]
fn different_seeds_give_different_states() {
    let starts: HashSet<[u8; 32]> = corpus()
        .iter()
        .map(|p| Run::new(p.tape.seed(), &p.sc.loadout, false).unwrap().state_hash())
        .collect();
    assert_eq!(starts.len(), corpus().len());
    let ends: HashSet<[u8; 32]> = corpus().iter().map(|p| p.result.state_hash).collect();
    assert_eq!(ends.len(), corpus().len());
    // The seed is BLAKE2b(block hash || out point): both parts matter.
    let p = &corpus()[0];
    let mut t = p.tape.clone();
    t.block_hash[31] ^= 1;
    assert_ne!(t.seed(), p.tape.seed());
    let mut t = p.tape.clone();
    t.out_point[35] ^= 1;
    assert_ne!(t.seed(), p.tape.seed());
}

/// The event log is a faithful narration of the run (the UI animates it).
#[test]
fn events_tell_the_same_story() {
    for p in corpus().iter().take(60) {
        let mut run = Run::new(p.tape.seed(), &p.sc.loadout, true).unwrap();
        let mut started = 0u32;
        let mut ended_fights = 0u32;
        let mut run_ended = 0u32;
        let mut count = |evs: &[Event], run: &Run| {
            let mut last_money = None;
            for e in evs {
                match e {
                    Event::FightStarted { fight, due, debt, .. } => {
                        started += 1;
                        assert_eq!(*fight as u32 + 1, started);
                        assert_eq!(*due, run.due);
                        // Only The Nameless Leaf's toll can borrow after the fight starts.
                        assert!(*debt == run.debt || (run.pages.contains(&L_NAMELESS) && *debt < run.debt));
                    }
                    Event::FightEnded { .. } => ended_fights += 1,
                    Event::RunEnded { status } => {
                        run_ended += 1;
                        assert_eq!(Some(*status), run.status);
                    }
                    Event::EmbersChanged { embers, debt } => last_money = Some((*embers, *debt)),
                    _ => {}
                }
            }
            if let Some(m) = last_money {
                assert_eq!(m, (run.embers, run.debt), "last EmbersChanged must match the run");
            }
        };
        let evs = run.take_events();
        count(&evs, &run);
        for a in &p.tape.actions {
            run.apply(*a).unwrap();
            let evs = run.take_events();
            count(&evs, &run);
        }
        assert_eq!(started, run.fight as u32 + 1);
        assert_eq!(ended_fights, run.fights_passed as u32);
        assert_eq!(run_ended, 1);
        assert!(run.take_events().is_empty());
    }
}

// ------------------------------------------------------ replay and verify

/// Every played tape verifies (`replay`, as embers-run and emb_verify_tape use
/// it), and its encoding round-trips both ways.
#[test]
fn played_tapes_verify_and_round_trip() {
    for p in corpus() {
        let bytes = p.tape.encode();
        assert_eq!(bytes.len(), 1 + 32 + 32 + 36 + 1 + p.sc.loadout.len() + p.tape.actions.iter().map(action_len).sum::<usize>());
        let decoded = Tape::decode(&bytes).unwrap();
        assert_eq!(decoded, p.tape);
        assert_eq!(decoded.encode(), bytes);
        assert_eq!(replay(&decoded), Ok(p.result));
    }
}

fn action_len(a: &Action) -> usize {
    let mut v = Vec::new();
    a.encode(&mut v);
    v.len()
}

/// A tape cut short is unfinished; one with anything after the end has trailing actions.
#[test]
fn truncated_and_extended_tapes_fail() {
    let mut m = Mix(1);
    for p in corpus() {
        let n = p.tape.actions.len();
        let mut cuts = vec![0, n - 1];
        for _ in 0..8 {
            cuts.push(m.below(n as u64) as usize);
        }
        for cut in cuts {
            let mut t = p.tape.clone();
            t.actions.truncate(cut);
            assert_eq!(replay(&t), Err(TapeError::Unfinished), "{:?} cut at {cut}", p.sc);
            // Truncating the encoded bytes inside an action is a decoding error, never a panic.
            let bytes = t.encode();
            if let Some(last) = p.tape.actions.get(cut) {
                let mut longer = bytes.clone();
                last.encode(&mut longer);
                for k in bytes.len() + 1..longer.len() {
                    assert_eq!(Tape::decode(&longer[..k]), Err(TapeError::Truncated));
                }
            }
        }
        for extra in [Action::Concede, Action::Play(1), Action::LeaveAuction] {
            let mut t = p.tape.clone();
            t.actions.push(extra);
            assert_eq!(replay(&t), Err(TapeError::TrailingActions));
        }
        // Headers.
        let mut t = p.tape.clone();
        t.version ^= 0x40;
        assert_eq!(replay(&t), Err(TapeError::WrongVersion));
        let mut t = p.tape.clone();
        t.ruleset[m.below(32) as usize] ^= 1 << m.below(8);
        assert_eq!(replay(&t), Err(TapeError::WrongRuleset));
        let mut t = p.tape.clone();
        t.loadout = vec![0, 0];
        assert!(matches!(replay(&t), Err(TapeError::BadLoadout(_))));
        let full = p.tape.encode();
        for k in [0, 1, 33, 101, 102 + p.sc.loadout.len() - 1] {
            assert_eq!(Tape::decode(&full[..k]), Err(TapeError::Truncated));
        }
    }
}

/// Changing one action (removing it, replacing it, swapping two neighbours) or
/// one byte of the tape never yields the same result cell: either the tape no
/// longer verifies, or the cell differs (the tape hash is in it, so a different
/// tape can never be passed off as the original's claim).
#[test]
fn single_mutations_never_reproduce_the_claim() {
    let mut m = Mix(2);
    let (mut refused, mut accepted, mut decode_refused) = (0u32, 0u32, 0u32);
    for p in corpus().iter().take(80) {
        let claim = result_cell(&p.sc, &p.tape, &p.result);
        let n = p.tape.actions.len();
        let mut check = |t: Tape, what: &str| match replay(&t) {
            Err(_) => refused += 1,
            Ok(r) => {
                accepted += 1;
                assert_ne!(t, p.tape, "{what}: mutation produced the same tape");
                assert_ne!(result_cell(&p.sc, &t, &r), claim, "{:?}: {what} reproduced the claim", p.sc);
            }
        };
        for _ in 0..12 {
            let i = m.below(n as u64) as usize;
            let mut t = p.tape.clone();
            t.actions.remove(i);
            check(t, "remove");

            let mut t = p.tape.clone();
            let mut b = any_action(&mut m);
            while b == t.actions[i] {
                b = any_action(&mut m);
            }
            t.actions[i] = b;
            check(t, "replace");

            if i + 1 < n && p.tape.actions[i] != p.tape.actions[i + 1] {
                let mut t = p.tape.clone();
                t.actions.swap(i, i + 1);
                check(t, "swap");
            }

            // One flipped bit anywhere in the encoded tape.
            let mut bytes = p.tape.encode();
            let k = m.below(bytes.len() as u64) as usize;
            bytes[k] ^= 1 << m.below(8);
            if let Ok(t) = Tape::decode(&bytes) {
                assert_eq!(t.encode(), bytes, "decoding must be canonical");
                check(t, "bit flip");
            } else {
                decode_refused += 1;
            }
        }
        // A different seed with the same actions.
        let mut t = p.tape.clone();
        t.block_hash[m.below(32) as usize] ^= 1;
        check(t, "other block");
    }
    // Sanity: most mutations are caught by replay itself.
    let refused = refused + decode_refused;
    assert!(refused > accepted, "refused {refused}, accepted {accepted}");
}

/// Arbitrary bytes never panic the decoder, and whatever decodes re-encodes to
/// exactly the same bytes (one tape, one encoding: the tape hash is well defined).
#[test]
fn tape_decoding_is_total_and_canonical() {
    let mut m = Mix(3);
    let header = corpus()[0].tape.encode();
    let header = &header[..102 + corpus()[0].sc.loadout.len()];
    let mut ok = 0;
    for _ in 0..20_000 {
        let mut bytes = if m.below(2) == 0 { header.to_vec() } else { Vec::new() };
        let len = m.below(40) as usize;
        for _ in 0..len {
            // Bias towards valid opcodes so many inputs decode.
            let b = match m.below(4) {
                0 => [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x30][m.below(13) as usize],
                _ => m.byte(),
            };
            bytes.push(b);
        }
        if let Ok(t) = Tape::decode(&bytes) {
            ok += 1;
            assert_eq!(t.encode(), bytes);
            let _ = replay(&t); // must not panic
        }
    }
    assert!(ok > 100, "only {ok} random tapes decoded");
}

/// The action codec, exhaustively over the opcode and first operand byte.
#[test]
fn action_codec_is_canonical() {
    // 0x07, 0x08 and 0x16–0x19: the expansion's choices (Stand, Settle, Pick, Pass, GoOn, CashOut).
    let known = [0x01u8, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x30];
    for op in 0..=255u8 {
        for b1 in 0..=255u8 {
            let bytes = [op, b1, b1.wrapping_mul(7), b1 ^ 0x5a];
            match decode_action(&bytes) {
                Ok((a, used)) => {
                    assert!(known.contains(&op));
                    assert!((1..=4).contains(&used));
                    let mut enc = Vec::new();
                    a.encode(&mut enc);
                    assert_eq!(enc, bytes[..used]);
                    for k in 0..used {
                        assert_eq!(decode_action(&bytes[..k]), Err(TapeError::Truncated));
                    }
                }
                Err(e) => {
                    assert!(!known.contains(&op));
                    assert_eq!(e, TapeError::UnknownAction(op));
                }
            }
        }
    }
}

// --------------------------------------------------------- run invariants

/// Many more runs, with a chaotic bot (30% random actions), every invariant
/// checked after every action (see `check_invariants`), and every refused
/// action checked to change nothing.
#[test]
fn invariants_hold_on_random_runs() {
    let mut rejected = 0;
    let mut statuses = [0u32; 3];
    for i in 10_000..10_300u32 {
        let p = play(&scenario(i, 30));
        rejected += p.rejected;
        statuses[p.result.status as usize] += 1;
        assert_eq!(replay(&p.tape), Ok(p.result));
    }
    assert!(rejected > 1_000, "the chaotic bot should try many illegal actions");
    assert!(statuses.iter().all(|s| *s > 0), "{statuses:?}");
}

/// The corpus covers every ending and every phase of the game.
#[test]
fn corpus_reaches_every_ending() {
    let mut statuses = [0u32; 3];
    let mut fights = [0u32; 10];
    for p in corpus() {
        statuses[p.result.status as usize] += 1;
        fights[p.result.fights_passed as usize] += 1;
        let used: HashSet<u8> = p.tape.actions.iter().map(|a| { let mut v = Vec::new(); a.encode(&mut v); v[0] }).collect();
        assert!(used.contains(&0x01));
    }
    // Loose bounds on purpose: the bot must keep exercising each path, without
    // pinning today's balance.
    assert!(statuses.iter().all(|s| *s >= 1), "statuses {statuses:?}");
    assert!(fights[9] >= 1 && fights[..3].iter().sum::<u32>() >= 1, "fights {fights:?}");
}

// ---------------------------------------------------------- result cells

/// The result cell has the layout operator/bounty.ts `decodeResult` reads, and
/// round-trips through `ResultCell::decode`.
#[test]
fn result_cells_match_the_operator_layout() {
    for p in corpus() {
        let data = result_cell(&p.sc, &p.tape, &p.result);
        let n = p.sc.loadout.len();
        // decodeResult in operator/bounty.ts.
        assert_eq!(data[0], 1);
        assert_eq!(data[34] as usize, n);
        assert_eq!(data.len(), 35 + n + 119);
        let tail = 35 + n;
        let le32 = |i: usize| u32::from_le_bytes(data[i..i + 4].try_into().unwrap());
        assert_eq!(&data[2..34], &p.sc.player);
        let status = data[tail + 37];
        let name = ["cleared", "extinguished", "abandoned"][status as usize];
        let want = match p.result.status {
            Status::Cleared => "cleared",
            Status::Extinguished => "extinguished",
            Status::Conceded => "abandoned",
        };
        assert_eq!(name, want);
        assert_eq!(data[tail + 38], p.result.fights_passed);
        assert_eq!(le32(tail + 39), p.result.embers);
        assert_eq!(le32(tail + 43), p.result.debt);
        assert_eq!(u64::from_le_bytes(data[tail + 47..tail + 55].try_into().unwrap()), p.result.total_settlement);
        // The rest, as cells.rs documents it.
        assert_eq!(data[1], RULES_VERSION);
        assert_eq!(&data[35..35 + n], &p.sc.loadout[..]);
        assert_eq!(&data[tail..tail + 36], &p.tape.out_point);
        assert_eq!(data[tail + 36], commission(&p.tape.seed()));
        assert_eq!(&data[tail + 55..tail + 87], &p.result.state_hash);
        assert_eq!(&data[tail + 87..], &blake2b256(&[&p.tape.encode()]));

        // The crate's own decoder.
        let c = ResultCell::decode(&data).unwrap();
        let run = RunCell { rules_version: RULES_VERSION, player_lock_hash: p.sc.player, loadout: p.sc.loadout.clone() };
        assert_eq!(c.run, run);
        assert_eq!(RunCell::decode(&run.encode()), Ok(run.clone()));
        assert_eq!(run.encode()[1..], data[1..35 + n]);
        assert_eq!(
            (c.out_point, c.commission, c.status, c.fights_passed, c.embers, c.debt, c.total_settlement, c.state_hash),
            (p.tape.out_point, data[tail + 36], status, p.result.fights_passed, p.result.embers, p.result.debt, p.result.total_settlement, p.result.state_hash)
        );
        assert!(c.commission < LEDGER_KINDS);

        // Malformed cells are refused, never panicking.
        assert!(ResultCell::decode(&data[..data.len() - 1]).is_err());
        let mut longer = data.clone();
        longer.push(0);
        assert!(ResultCell::decode(&longer).is_err());
        let mut bad = data.clone();
        bad[tail + 37] = 3;
        assert!(ResultCell::decode(&bad).is_err());
        let mut bad = data.clone();
        bad[1] ^= 1;
        assert!(ResultCell::decode(&bad).is_err());
        let mut bad = data.clone();
        bad[0] = 0;
        assert!(ResultCell::decode(&bad).is_err());
        for k in 0..data.len() {
            let _ = ResultCell::decode(&data[..k]);
        }
    }
}

// ---------------------------------------------------------------- payouts

/// payout() over its whole input domain (RULES §14), not over today's numbers.
///
/// Note: "Not cleared" pays 1 Ash shard per Night passed for both Extinguished
/// and Abandoned (status 2) runs; that is what RULES §14 says and what the code
/// does, so an abandoned run that passed 3+ fights is paid shards.
#[test]
fn payout_rules_hold_everywhere() {
    let template = ResultCell::decode(&result_cell(&corpus()[0].sc, &corpus()[0].tape, &corpus()[0].result)).unwrap();
    let tier = |t: u8| match t {
        0..=2 => 0,
        3 | 4 => 1,
        5 => 2,
        _ => unreachable!(),
    };
    for status in 0..=2u8 {
        for commission_id in 0..LEDGER_KINDS {
            for debt in [0u32, 1, 7, 15, 40] {
                for first in [0u8, 1, 2, 3, 128, 255] {
                    let mut prev = 0u128;
                    for fights in 0..=FIGHTS {
                        let mut r = template.clone();
                        (r.status, r.commission, r.debt, r.fights_passed) = (status, commission_id, debt, fights);
                        r.state_hash[0] = first;
                        let got = payout(&r);
                        if let Some((t, amount)) = got {
                            assert!(t < TOKENS && amount > 0);
                        }
                        if status == 0 {
                            let (t, amount) = got.expect("a cleared run always pays");
                            if debt == 0 {
                                assert_eq!((t, amount), (commission_id, 1));
                            } else if commission_id <= 2 {
                                assert_eq!((t, amount), (SHARD_TOKEN, 3));
                            } else {
                                assert_eq!(amount, 1);
                                assert_eq!(tier(t) + 1, tier(commission_id), "debt costs exactly one tier");
                            }
                            // Never depends on fights passed or the Embers left.
                            let mut r2 = r.clone();
                            r2.fights_passed = 9 - fights;
                            r2.embers ^= 0xffff;
                            assert_eq!(payout(&r2), got);
                        } else {
                            // Not cleared: shards per Night, regardless of debt, commission, hash.
                            let nights = (fights / 3) as u128;
                            assert_eq!(got, (nights > 0).then_some((SHARD_TOKEN, nights)));
                            let amount = got.map(|g| g.1).unwrap_or(0);
                            assert!(amount >= prev, "payout must not fall as fights_passed grows");
                            prev = amount;
                            // Extinguished and abandoned are paid alike.
                            let mut other = r.clone();
                            other.status = 3 - status;
                            assert_eq!(payout(&other), got);
                        }
                    }
                }
            }
        }
    }
    // On real results, through the decoded cell.
    for p in corpus() {
        let c = ResultCell::decode(&result_cell(&p.sc, &p.tape, &p.result)).unwrap();
        let got = payout(&c);
        match p.result.status {
            Status::Cleared => assert!(got.is_some()),
            _ => assert_eq!(got.map(|g| g.1).unwrap_or(0), (p.result.fights_passed / 3) as u128),
        }
    }
}

/// The commission is always a Ledger card, fixed by the seed.
#[test]
fn commission_is_a_ledger_card() {
    let mut m = Mix(4);
    for _ in 0..5_000 {
        let mut seed = [0u8; 32];
        seed.iter_mut().for_each(|b| *b = m.byte());
        let c = commission(&seed);
        assert!(c < LEDGER_KINDS);
        assert_eq!(commission(&seed), c);
    }
}

// ----------------------------------------------------------------- duels

/// Revealing real results into a match cell round-trips, and ranking is antisymmetric.
#[test]
fn duel_ranking_on_real_results() {
    let ps = corpus();
    for i in 0..ps.len() {
        let (a, b) = (&ps[i], &ps[(i * 7 + 3) % ps.len()]);
        let mut e = [Entry { commit: [1; 32], ..Default::default() }, Entry { commit: [2; 32], ..Default::default() }];
        e[0].reveal(&a.result);
        e[1].reveal(&b.result);
        let w = duel::winner(&e);
        let swapped = [e[1].clone(), e[0].clone()];
        assert_eq!(duel::winner(&swapped), w.map(|x| 1 - x));
        if a.result.status == Status::Cleared && b.result.status != Status::Cleared {
            assert_eq!(w, Some(0));
        }
        if a.result == b.result {
            assert_eq!(w, None);
        }
        let offer = Duel {
            rules_version: RULES_VERSION,
            commit_window: 3600,
            reveal_window: 3600,
            sides: [
                Side { lock_hash: [1; 32], token: SHARD_TOKEN, amount: 1, loadout: a.sc.loadout.clone() },
                Side { lock_hash: [2; 32], token: SHARD_TOKEN, amount: 1, loadout: vec![] },
            ],
            ..Default::default()
        };
        let mut matched = offer.accepted_by([2; 32], b.sc.loadout.clone());
        matched.origin_set = true;
        matched.phase = 1;
        matched.entries = e;
        assert_eq!(Duel::decode(&matched.encode()), Ok(matched));
    }
}

// ----------------------------------------------------------------- golden

/// GOLDEN SNAPSHOTS. These pin today's exact rules: five fixed scenarios played
/// by the fixed bot above, and a digest over the whole 200-run corpus.
///
/// A pure refactor (performance, structure) must NOT change them. If one fails,
/// the refactor changed game behaviour (an action's legality, a score, a draw,
/// the state hash, a byte of the tape or result cell encoding). Only a
/// deliberate rules change may update these values, and it must also bump
/// RULES_VERSION (content.rs) and `rulesVersion` in
/// contracts/deployments/testnet.json (and redeploy), since tapes played under
/// the old rules would no longer verify.
#[test]
fn golden_snapshots() {
    // (scenario index, actions on the tape, status, fights passed, BLAKE2b of the
    // encoded tape, the full result cell in hex).
    const GOLDEN: [(u32, usize, Status, u8, &str, &str); 5] = [
        (0, 26, Status::Extinguished, 3, "ef4d790a030739f8bc1c70e78366487e689e0cc4bb646db945ad1576f77335cb", "0103b5624dfa52ebc980c0377a0d4385411f47088e8c4ee4d9c78a3ac8cee60fdb200104b71860c26f0f2fc997be4eab2208d2e59c6b67be57f241c689d9373c6aa194ea00000000040103000000000f0000004008000000000000ba20e952bc148fd0e242d96268a587b98cc4dafb40cf618b56df7c37f3a67385ef4d790a030739f8bc1c70e78366487e689e0cc4bb646db945ad1576f77335cb"),
        (3, 28, Status::Conceded, 4, "1b6ea9654f06b8e9b96293662807552f96f077a5d6d9a13bfb6924a8839578ed", "0103361ba85cb0d740e4edaac9902fb24f17c37b953f5b62edbcdd7509daa12fb153020204fb0e091e5db5c4cf954699599ec791afb64310101daa4d0a7ebf7389698170a5030000000102040a00000000000000d30c0000000000004f91eb04cae7629c9cccc2794d34e76ad0ae7148fa2b0176d69a4e99289b2b751b6ea9654f06b8e9b96293662807552f96f077a5d6d9a13bfb6924a8839578ed"),
        (5, 34, Status::Extinguished, 5, "936c7ccf234a038a434914d5c2389c41b4c7839aebb90f684ae3cb9ced4aee7a", "0103b5124c3e0f83c3c57fc0f08cbb1002f417fda3a703db0e3390849706b94be99003050001ce55b22432b6e1dc1946cec45035d56a03b30fd9eb1a2a793d0bed218d3095450100000002010500000000010000006c240000000000008b2cfe1b117d8e9ddaad770c422126e7ff55db8a14ef6b87353e62625f1e233e936c7ccf234a038a434914d5c2389c41b4c7839aebb90f684ae3cb9ced4aee7a"),
        (9, 45, Status::Cleared, 9, "83a2a5ea41302ab5d99b01855145f569d712f4737f263a38a39f39b91d205f22", "010372b5a968396f40b2cf997e04842ce810a4be068760cf0603a5ce9db25bc043dd0205023b846ede255744dba848fec1299ab20d8ffa2af5456cf2b46e3bb2e42ccd95a0010000000200090000000007000000d57f000000000000bb0b7e3e69d406b15f3c9ef98721a683d57057c0284ea3bca35d6d22a064035d83a2a5ea41302ab5d99b01855145f569d712f4737f263a38a39f39b91d205f22"),
        (49, 55, Status::Cleared, 9, "59ae2b9e2e959143ed1bfb90639e84c1fb85b43618bbe894f2d0291ded9b8918", "0103b7f8266639df51269cdcacfa4c6b3a95920d95d1d1a4b5cebbe5c83a43478a4c0301020065399319b1aae87095cf8d7ba22432525811a712a884650992c264c9036aaa5c010000000500090c000000000000000d74000000000000ad1a968a3c49227de5210a4b9be9bdeaeaad70ed001a629333b7f9ff14092f3b59ae2b9e2e959143ed1bfb90639e84c1fb85b43618bbe894f2d0291ded9b8918"),
    ];
    let mut report = String::new();
    let mut ok = true;
    for (i, n, status, fights, tape_hash, cell) in GOLDEN {
        let p = &corpus()[i as usize];
        let got_tape = hex(&blake2b256(&[&p.tape.encode()]));
        let got_cell = hex(&result_cell(&p.sc, &p.tape, &p.result));
        let got = (p.tape.actions.len(), p.result.status, p.result.fights_passed, got_tape.as_str(), got_cell.as_str());
        report.push_str(&format!(
            "        ({i}, {}, Status::{:?}, {}, \"{}\", \"{}\"),\n",
            got.0, got.1, got.2, got.3, got.4
        ));
        ok &= got == (n, status, fights, tape_hash, cell);
    }
    assert!(ok, "golden snapshots changed; got:\n{report}");
}

/// Digest of every result cell in the 200-run corpus (see `golden_snapshots`).
#[test]
fn golden_corpus_digest() {
    const DIGEST: &str = "8af6471da0011f83cf6b89d5ffe9166aa62da25df17a86939b5929fe8ab11c49";
    let cells: Vec<Vec<u8>> = corpus().iter().map(|p| result_cell(&p.sc, &p.tape, &p.result)).collect();
    let parts: Vec<&[u8]> = cells.iter().map(|c| c.as_slice()).collect();
    let got = hex(&blake2b256(&parts));
    assert_eq!(got, DIGEST, "corpus digest changed (see golden_snapshots for what that means)");
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}


/// Everything the page animates from: every event of the 200 corpus runs, in order. Pins the event stream as the
/// golden snapshots pin the results (a refactor such as the data-driven content of defs.rs must not change either).
#[test]
fn golden_event_digest() {
    const DIGEST: &str = "52acc70d893b8d71ffe5a27b391e38949418153a5759e2562f57dfbacf4bec18";
    let mut text = String::new();
    for p in corpus() {
        let mut run = Run::new(p.tape.seed(), &p.sc.loadout, true).unwrap();
        for e in run.take_events() {
            text.push_str(&format!("{e:?}\n"));
        }
        for a in &p.tape.actions {
            run.apply(*a).unwrap();
            for e in run.take_events() {
                text.push_str(&format!("{e:?}\n"));
            }
        }
    }
    let got = hex(&blake2b256(&[text.as_bytes()]));
    println!("event digest {got} over {} bytes", text.len());
    assert_eq!(got, DIGEST, "the event stream changed");
}
