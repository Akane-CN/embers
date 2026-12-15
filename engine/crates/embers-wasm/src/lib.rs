//! WebAssembly interface to the Embers engine.
//!
//! A plain C ABI over linear memory, so no binding generator is needed: the
//! host allocates input buffers with `emb_alloc`, calls a function, and reads
//! output from the pointer it returns, `emb_out_len()` bytes long. Outputs are
//! JSON, except `emb_tape`, which returns the binary tape.
//!
//! Actions are passed in their tape encoding (RULES §13), so the game and the
//! tape share one format.

use std::cell::RefCell;
use std::fmt::Write;

use embers_core::content::{arcana_price, collector, hand_base, is_ledger, page_price, Collector, Offer, PageId, ARCANA_KINDS, COMMON_PAGES, LEDGER_CARDS};
use embers_core::defs::{Amount, Clause, Cond, Effect, Timing, Var, PAGES_V3 as PAGES, SEALS, WARDENS};
use embers_core::{decode_action, ruleset_hash, Error, Event, Phase, Run, Status, Tape, TapeError};

struct Game {
    run: Run,
    tape: Tape,
}

thread_local! {
    static GAMES: RefCell<Vec<Option<Game>>> = const { RefCell::new(Vec::new()) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn out(bytes: Vec<u8>) -> *const u8 {
    OUT.with(|o| {
        *o.borrow_mut() = bytes;
        o.borrow().as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn emb_out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

#[no_mangle]
pub extern "C" fn emb_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` must come from `emb_alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn emb_free(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len.max(1)));
}

unsafe fn slice<'a>(p: *const u8, len: usize) -> &'a [u8] {
    if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(p, len)
    }
}

fn with_game<R>(h: u32, f: impl FnOnce(&mut Game) -> R) -> Option<R> {
    GAMES.with(|g| g.borrow_mut().get_mut(h as usize).and_then(|x| x.as_mut()).map(f))
}

/// Starts a run. `block_hash` is 32 bytes, `out_point` 36 bytes (RULES §12).
/// Returns a handle, or -1 if the loadout is invalid.
///
/// # Safety
/// The pointers must be valid for the given lengths.
#[no_mangle]
pub unsafe extern "C" fn emb_new(block_hash: *const u8, out_point: *const u8, loadout: *const u8, n: usize) -> i32 {
    let mut bh = [0u8; 32];
    bh.copy_from_slice(slice(block_hash, 32));
    let mut op = [0u8; 36];
    op.copy_from_slice(slice(out_point, 36));
    let loadout = slice(loadout, n).to_vec();
    let tape = Tape {
        version: embers_core::content::RULES_VERSION,
        ruleset: ruleset_hash(),
        block_hash: bh,
        out_point: op,
        loadout: loadout.clone(),
        rate: 0,
        deck: 0,
        locked: 0,
        actions: Vec::new(),
    };
    match Run::new(tape.seed(), &loadout, true) {
        Ok(run) => GAMES.with(|g| {
            let mut g = g.borrow_mut();
            g.push(Some(Game { run, tape }));
            (g.len() - 1) as i32
        }),
        Err(_) => -1,
    }
}

#[no_mangle]
pub extern "C" fn emb_drop(h: u32) {
    GAMES.with(|g| {
        if let Some(slot) = g.borrow_mut().get_mut(h as usize) {
            *slot = None;
        }
    });
}

fn error_code(e: Error) -> i32 {
    match e {
        Error::RunEnded => 1,
        Error::WrongPhase => 2,
        Error::BadSelection => 3,
        Error::LimitReached => 4,
        Error::CannotAfford => 5,
        Error::BadSlot => 6,
        Error::BadParam => 7,
        Error::BadLoadout => 8,
    }
}

/// Applies one tape-encoded action. 0 on success, otherwise an error code
/// (1 run ended, 2 wrong phase, 3 bad selection, 4 limit reached, 5 cannot
/// afford, 6 bad slot, 7 bad parameter, 9 undecodable, 10 no such game).
///
/// # Safety
/// `p` must be valid for `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn emb_apply(h: u32, p: *const u8, len: usize) -> i32 {
    let bytes = slice(p, len);
    let Ok((action, used)) = decode_action(bytes) else { return 9 };
    if used != len {
        return 9;
    }
    with_game(h, |g| match g.run.apply(action) {
        Ok(()) => {
            g.tape.actions.push(action);
            0
        }
        Err(e) => error_code(e),
    })
    .unwrap_or(10)
}

fn hand_name(t: u8) -> &'static str {
    ["high_card", "pair", "two_pair", "three", "straight", "flush", "full_house", "four", "straight_flush"][t as usize]
}

fn offer_json(s: &mut String, o: &Option<Offer>) {
    match o {
        None => s.push_str("null"),
        Some(Offer::Page(p)) => write!(s, "{{\"kind\":\"page\",\"id\":{},\"price\":{}}}", p, o.unwrap().price()).unwrap(),
        Some(Offer::Arcana(a)) => write!(s, "{{\"kind\":\"arcana\",\"id\":{},\"price\":{}}}", a, o.unwrap().price()).unwrap(),
    }
}

fn list<T: std::fmt::Display>(s: &mut String, items: impl IntoIterator<Item = T>) {
    s.push('[');
    for (i, x) in items.into_iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        write!(s, "{x}").unwrap();
    }
    s.push(']');
}

fn status_name(st: Status) -> &'static str {
    match st {
        Status::Cleared => "cleared",
        Status::Extinguished => "extinguished",
        Status::Conceded => "conceded",
    }
}

fn state_json(run: &Run) -> String {
    let mut s = String::with_capacity(2048);
    let phase = match run.phase {
        Phase::Fight => "fight",
        Phase::Auction => "auction",
        Phase::Ended => "ended",
    };
    let (kind, warden) = match run.collector() {
        Collector::Minor => ("minor", -1),
        Collector::Major => ("major", -1),
        Collector::Warden(w) => ("warden", w as i32),
    };
    write!(
        s,
        "{{\"phase\":\"{phase}\",\"status\":{},\"fight\":{},\"collector\":\"{kind}\",\"warden\":{warden},\"embers\":{},\"debt\":{},\"due\":{},\"settled\":{},\"hands_left\":{},\"discards_left\":{},\"pending_stokes\":{},\"stoke_cost\":{},\"reroll_cost\":{},\"rakes_used\":{},\"extra_hand_used\":{},\"stokes_total\":{},\"total_settlement\":{},\"fights_passed\":{},\"draw_size\":{},\"deck_size\":{},\"polluted\":{},",
        run.status.map(|x| format!("\"{}\"", status_name(x))).unwrap_or_else(|| "null".into()),
        run.fight,
        run.embers,
        run.debt,
        run.due,
        run.settled,
        run.hands_left,
        run.discards_left,
        run.pending_stokes,
        run.stoke_cost(),
        run.reroll_cost(),
        run.rakes_used(),
        run.extra_hand_used(),
        run.stokes_total,
        run.total_settlement,
        run.fights_passed,
        run.draw_len(),
        run.deck.len(),
        run.polluted.map(|p| p.to_string()).unwrap_or_else(|| "null".into()),
    )
    .unwrap();
    s.push_str("\"hand\":[");
    for (i, id) in run.hand.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        let c = run.card(*id).unwrap();
        write!(s, "{{\"id\":{},\"suit\":{},\"rank\":{},\"seal\":{}}}", c.id, c.suit, c.rank, c.seal).unwrap();
    }
    s.push_str("],\"pages\":");
    list(&mut s, run.pages.iter());
    s.push_str(",\"arcana\":");
    list(&mut s, run.arcana.iter());
    s.push_str(",\"offers\":[");
    for (i, o) in run.offers.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        offer_json(&mut s, o);
    }
    s.push_str("],\"hand_levels\":");
    list(&mut s, run.hand_levels.iter());
    s.push_str(",\"hand_table\":[");
    for t in 0..9u8 {
        if t > 0 {
            s.push(',');
        }
        let (c, m) = hand_base(embers_core::HandType::from_u8(t).unwrap(), run.hand_levels[t as usize]);
        write!(s, "[{c},{m}]").unwrap();
    }
    s.push_str("],\"deck_counts\":[");
    for suit in 0..4u8 {
        if suit > 0 {
            s.push(',');
        }
        let n = run.deck.iter().filter(|c| c.suit == suit).count();
        write!(s, "{n}").unwrap();
    }
    s.push_str("]}");
    s
}

fn event_json(s: &mut String, e: &Event) {
    match e {
        Event::FightStarted { fight, due, debt, polluted } => write!(
            s,
            "{{\"type\":\"fight_started\",\"fight\":{fight},\"due\":{due},\"debt\":{debt},\"polluted\":{}}}",
            polluted.map(|p| p.to_string()).unwrap_or_else(|| "null".into())
        ),
        Event::Drawn { cards } => {
            s.push_str("{\"type\":\"drawn\",\"cards\":");
            list(s, cards.iter());
            s.push('}');
            Ok(())
        }
        Event::Stoked { count, cost } => write!(s, "{{\"type\":\"stoked\",\"count\":{count},\"cost\":{cost}}}"),
        Event::CardScored { card, chips, mult } => write!(s, "{{\"type\":\"card_scored\",\"card\":{card},\"chips\":{chips},\"mult\":{mult}}}"),
        Event::PageFired { slot, page, chips, mult } => write!(
            s,
            "{{\"type\":\"page_fired\",\"slot\":{slot},\"page\":{page},\"chips\":{chips},\"mult\":{mult}}}"
        ),
        Event::HandScored { hand, chips, mult, settlement, settled } => write!(
            s,
            "{{\"type\":\"hand_scored\",\"hand\":\"{}\",\"chips\":{chips},\"mult\":{mult},\"settlement\":{settlement},\"settled\":{settled}}}",
            hand_name(*hand as u8)
        ),
        Event::GlassShattered { card } => write!(s, "{{\"type\":\"glass_shattered\",\"card\":{card}}}"),
        Event::Discarded { cards } => {
            s.push_str("{\"type\":\"discarded\",\"cards\":");
            list(s, cards.iter());
            s.push('}');
            Ok(())
        }
        Event::EmbersChanged { embers, debt } => write!(s, "{{\"type\":\"embers_changed\",\"embers\":{embers},\"debt\":{debt}}}"),
        Event::FightEnded { fight, cleared, reward } => write!(
            s,
            "{{\"type\":\"fight_ended\",\"fight\":{fight},\"cleared\":{cleared},\"reward\":{reward}}}"
        ),
        Event::AuctionOpened { offers } => {
            s.push_str("{\"type\":\"auction_opened\",\"offers\":[");
            for (i, o) in offers.iter().enumerate() {
                if i > 0 {
                    s.push(',');
                }
                offer_json(s, o);
            }
            s.push_str("]}");
            Ok(())
        }
        Event::RunEnded { status } => write!(s, "{{\"type\":\"run_ended\",\"status\":\"{}\"}}", status_name(*status)),
        Event::CardSealed { card, seal } => write!(s, "{{\"type\":\"card_sealed\",\"card\":{card},\"seal\":{seal}}}"),
        Event::HandLeveled { hand, level } => write!(
            s,
            "{{\"type\":\"hand_leveled\",\"hand\":\"{}\",\"level\":{level}}}",
            hand_name(*hand as u8)
        ),
        Event::MultBanked { mult } => write!(s, "{{\"type\":\"mult_banked\",\"mult\":{mult}}}"),
        Event::DiscardGained { discards_left } => write!(s, "{{\"type\":\"discard_gained\",\"discards_left\":{discards_left}}}"),
        Event::AuctionExtras { editions, pack } => write!(
            s,
            "{{\"type\":\"auction_extras\",\"editions\":[{},{},{},{}],\"pack\":{}}}",
            editions[0],
            editions[1],
            editions[2],
            editions[3],
            pack.map(|p| p.to_string()).unwrap_or_else(|| "null".into())
        ),
        Event::ChoiceOpened { pending } => write!(s, "{{\"type\":\"choice_opened\",\"pending\":{}}}", pending_json(*pending)),
        Event::PageLost { slot, page } => write!(s, "{{\"type\":\"page_lost\",\"slot\":{slot},\"page\":{page}}}"),
        Event::CounterChanged { slot, counter } => write!(s, "{{\"type\":\"counter_changed\",\"slot\":{slot},\"counter\":{counter}}}"),
        Event::RivalTook { page } => write!(s, "{{\"type\":\"rival_took\",\"page\":{page}}}"),
    }
    .unwrap();
}

/// A pending choice (expansion), as JSON.
fn pending_json(p: embers_core::Pending) -> String {
    use embers_core::{Item, Pending};
    match p {
        Pending::Choice { items, picks } => {
            let mut s = format!("{{\"kind\":\"choice\",\"picks\":{picks},\"items\":[");
            for (i, it) in items.iter().enumerate() {
                if i > 0 {
                    s.push(',');
                }
                match it {
                    None => s.push_str("null"),
                    Some(Item::Page(p, e)) => write!(s, "{{\"kind\":\"page\",\"id\":{p},\"edition\":{e}}}").unwrap(),
                    Some(Item::Arcana(a)) => write!(s, "{{\"kind\":\"arcana\",\"id\":{a}}}").unwrap(),
                    Some(Item::Card(su, r, se)) => write!(s, "{{\"kind\":\"card\",\"suit\":{su},\"rank\":{r},\"seal\":{se}}}").unwrap(),
                }
            }
            s.push_str("]}");
            s
        }
        Pending::LastStand => "{\"kind\":\"last_stand\"}".into(),
        Pending::Endless => "{\"kind\":\"endless\"}".into(),
    }
}

fn events_json(events: &[Event]) -> String {
    let mut s = String::from("[");
    for (i, e) in events.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        event_json(&mut s, e);
    }
    s.push(']');
    s
}

#[no_mangle]
pub extern "C" fn emb_state(h: u32) -> *const u8 {
    let json = with_game(h, |g| state_json(&g.run)).unwrap_or_else(|| "null".into());
    out(json.into_bytes())
}

/// Events since the last call, as a JSON array.
#[no_mangle]
pub extern "C" fn emb_events(h: u32) -> *const u8 {
    let json = with_game(h, |g| events_json(&g.run.take_events())).unwrap_or_else(|| "[]".into());
    out(json.into_bytes())
}

/// What playing `mask` would score now, without playing it: a JSON object with
/// the hand type and the scoring cards, or null if the play is not legal.
#[no_mangle]
pub extern "C" fn emb_preview(h: u32, mask: u8) -> *const u8 {
    let json = with_game(h, |g| match g.run.preview_play(mask) {
        Ok((played, o)) => {
            let mut s = format!(
                "{{\"hand\":\"{}\",\"chips\":{},\"mult\":{},\"settlement\":{},\"scoring\":",
                hand_name(o.hand as u8),
                o.chips,
                o.mult,
                o.settlement
            );
            list(&mut s, o.scoring.iter().map(|&i| played[i].id));
            s.push('}');
            s
        }
        Err(_) => "null".into(),
    })
    .unwrap_or_else(|| "null".into());
    out(json.into_bytes())
}

/// The run's tape so far, binary.
#[no_mangle]
pub extern "C" fn emb_tape(h: u32) -> *const u8 {
    out(with_game(h, |g| g.tape.encode()).unwrap_or_default())
}

/// The run result as JSON, or null while the run goes on.
#[no_mangle]
pub extern "C" fn emb_result(h: u32) -> *const u8 {
    let json = with_game(h, |g| match g.run.result() {
        None => "null".to_string(),
        Some(r) => format!(
            "{{\"status\":\"{}\",\"fights_passed\":{},\"embers\":{},\"debt\":{},\"total_settlement\":{},\"state_hash\":\"{}\"}}",
            status_name(r.status),
            r.fights_passed,
            r.embers,
            r.debt,
            r.total_settlement,
            hex(&r.state_hash)
        ),
    })
    .unwrap_or_else(|| "null".into());
    out(json.into_bytes())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn tape_error(e: TapeError) -> String {
    format!("{e:?}")
}

/// Decodes a tape: header fields and each action's bytes, for step-by-step replay.
///
/// # Safety
/// `p` must be valid for `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn emb_decode_tape(p: *const u8, len: usize) -> *const u8 {
    let json = match Tape::decode(slice(p, len)) {
        Err(e) => format!("{{\"error\":\"{}\"}}", tape_error(e)),
        Ok(t) => {
            let mut s = format!(
                "{{\"version\":{},\"ruleset\":\"{}\",\"ruleset_ok\":{},\"block_hash\":\"{}\",\"out_point\":\"{}\",\"loadout\":",
                t.version,
                hex(&t.ruleset),
                t.ruleset == ruleset_hash(),
                hex(&t.block_hash),
                hex(&t.out_point)
            );
            list(&mut s, t.loadout.iter());
            s.push_str(",\"actions\":[");
            for (i, a) in t.actions.iter().enumerate() {
                if i > 0 {
                    s.push(',');
                }
                let mut b = Vec::new();
                a.encode(&mut b);
                list(&mut s, b.iter());
            }
            s.push_str("]}");
            s
        }
    };
    out(json.into_bytes())
}

/// Verifies a whole tape, as the chain would: JSON result or error.
///
/// # Safety
/// `p` must be valid for `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn emb_verify_tape(p: *const u8, len: usize) -> *const u8 {
    let json = match Tape::decode(slice(p, len)).and_then(|t| embers_core::replay(&t)) {
        Err(e) => format!("{{\"ok\":false,\"error\":\"{}\"}}", tape_error(e)),
        Ok(r) => format!(
            "{{\"ok\":true,\"status\":\"{}\",\"fights_passed\":{},\"embers\":{},\"debt\":{},\"total_settlement\":{},\"state_hash\":\"{}\"}}",
            status_name(r.status),
            r.fights_passed,
            r.embers,
            r.debt,
            r.total_settlement,
            hex(&r.state_hash)
        ),
    };
    out(json.into_bytes())
}

/// Static content for the UI: dues of every fight before modifiers, who collects each fight, the rules version.
/// What pages, seals and wardens do is in `defs_json` (game/src/generated/defs.json).
#[no_mangle]
pub extern "C" fn emb_content() -> *const u8 {
    let mut s = String::from("{\"dues\":");
    list(&mut s, embers_core::content::DUES.iter());
    s.push_str(",\"collectors\":[");
    for f in 0..9u8 {
        if f > 0 {
            s.push(',');
        }
        let name = match collector(f) {
            Collector::Minor => "\"minor\"".to_string(),
            Collector::Major => "\"major\"".to_string(),
            Collector::Warden(w) => format!("\"warden{w}\""),
        };
        s.push_str(&name);
    }
    write!(s, "],\"rules_version\":{}}}", embers_core::content::RULES_VERSION).unwrap();
    out(s.into_bytes())
}

const SUIT_IDS: [&str; 4] = ["star", "cog", "candle", "stone"];
const SEAL_IDS: [&str; 5] = ["none", "ember", "brass", "glass", "wax"];

fn num(s: &mut String, n: u64) {
    write!(s, "{n}").unwrap();
}

/// `"key":` then a string value in quotes.
fn str_field(s: &mut String, key: &str, v: &str) {
    s.push('"');
    s.push_str(key);
    s.push_str("\":\"");
    s.push_str(v);
    s.push('"');
}

fn num_field(s: &mut String, key: &str, n: u64) {
    s.push('"');
    s.push_str(key);
    s.push_str("\":");
    num(s, n);
}

fn amount_json(s: &mut String, a: &Amount) {
    s.push('{');
    num_field(s, "base", a.base);
    s.push_str(",\"per\":");
    match a.per {
        None => s.push_str("null"),
        Some((v, n, d)) => {
            s.push('{');
            let var = match v {
                Var::StokesTotal => "stokes_total",
                Var::DiscardedThisFight => "discarded_this_fight",
                Var::DiscardsLeft => "discards_left",
                Var::EmbersHeld => "embers_held",
                Var::Debt => "debt",
                Var::SealedInDeck => "sealed_in_deck",
                Var::PlayedHandLevel => "played_hand_level",
                Var::DistinctCovenants => "distinct_covenants",
                Var::OtherCovenantPages => "other_covenant_pages",
                Var::Counter => "counter",
                Var::DiscardedThisRun => "discarded_this_run",
            };
            str_field(s, "var", var);
            s.push(',');
            num_field(s, "num", n);
            s.push(',');
            num_field(s, "den", d);
            s.push('}');
        }
    }
    s.push('}');
}

fn effects_json(s: &mut String, effects: &[Effect]) {
    s.push('[');
    for (i, e) in effects.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push('{');
        match e {
            Effect::Chips(a) | Effect::Mult(a) => {
                str_field(s, "kind", if matches!(e, Effect::Chips(_)) { "chips" } else { "mult" });
                s.push_str(",\"amount\":");
                amount_json(s, a);
            }
            Effect::Times(h) => {
                str_field(s, "kind", "times");
                s.push(',');
                num_field(s, "hundredths", *h);
            }
            Effect::GainEmbers(a) | Effect::BankMult(a) => {
                str_field(s, "kind", if matches!(e, Effect::GainEmbers(_)) { "gain_embers" } else { "bank_mult" });
                s.push_str(",\"amount\":");
                amount_json(s, a);
            }
            Effect::SealCard(seal) => {
                str_field(s, "kind", "seal_card");
                s.push(',');
                str_field(s, "seal", SEAL_IDS[*seal as usize % 5]);
            }
            Effect::LevelPlayedHand => str_field(s, "kind", "level_played_hand"),
            Effect::GainDiscard => str_field(s, "kind", "gain_discard"),
            Effect::Grow(n) => {
                str_field(s, "kind", "grow");
                write!(s, ",\"by\":{n}").unwrap();
            }
            Effect::TimesAmount(a) => {
                str_field(s, "kind", "times_amount");
                s.push_str(",\"amount\":");
                amount_json(s, a);
            }
        }
        s.push('}');
    }
    s.push(']');
}

/// The set bits of a mask, as a JSON list of `name(bit)`.
fn bits(s: &mut String, mask: u16, name: impl Fn(&mut String, u8)) {
    s.push('[');
    let mut first = true;
    for b in 0..16u8 {
        if mask & (1 << b) != 0 {
            if !first {
                s.push(',');
            }
            first = false;
            name(s, b);
        }
    }
    s.push(']');
}

fn cond_json(s: &mut String, c: &Cond) {
    s.push('{');
    match *c {
        Cond::Always => str_field(s, "kind", "always"),
        Cond::Suit(x) => {
            str_field(s, "kind", "suit");
            s.push(',');
            str_field(s, "suit", SUIT_IDS[x as usize % 4]);
        }
        Cond::RankIn(m) => {
            str_field(s, "kind", "rank_in");
            s.push_str(",\"ranks\":");
            bits(s, m, |s, b| num(s, b as u64));
        }
        Cond::HandIn(m) => {
            str_field(s, "kind", "hand_in");
            s.push_str(",\"hands\":");
            bits(s, m, |s, b| {
                s.push('"');
                s.push_str(hand_name(b));
                s.push('"');
            });
        }
        Cond::CardsPlayed(n) => {
            str_field(s, "kind", "cards_played");
            s.push(',');
            num_field(s, "n", n as u64);
        }
        Cond::Unsealed => str_field(s, "kind", "unsealed"),
        Cond::FirstHand => str_field(s, "kind", "first_hand"),
        Cond::LastHand => str_field(s, "kind", "last_hand"),
        Cond::WardenFight => str_field(s, "kind", "warden_fight"),
        Cond::SuitIn(m) => {
            str_field(s, "kind", "suit_in");
            s.push_str(",\"suits\":");
            bits(s, m as u16, |s, b| {
                s.push('"');
                s.push_str(SUIT_IDS[b as usize % 4]);
                s.push('"');
            });
        }
        Cond::Sealed => str_field(s, "kind", "sealed"),
        Cond::InDebt => str_field(s, "kind", "in_debt"),
        Cond::SuitSealed(x) | Cond::SuitUnsealed(x) => {
            str_field(s, "kind", if matches!(*c, Cond::SuitSealed(_)) { "suit_sealed" } else { "suit_unsealed" });
            s.push(',');
            str_field(s, "suit", SUIT_IDS[x as usize % 4]);
        }
    }
    s.push('}');
}

/// A page's rarity. Ledger cards: as the commission draws them and the payout steps them down
/// (`cells::commission`, `cells::payout`: L1–L3 common, L4–L5 rare, L6 legendary); borrowed pages: as the auction
/// stocks them (`content::COMMON_PAGES`, `RARE_PAGES`).
fn page_rarity(p: PageId) -> &'static str {
    match p {
        0..=2 => "common",
        3 | 4 => "rare",
        5 => "legendary",
        _ if COMMON_PAGES.contains(&p) => "common",
        _ => "rare",
    }
}

/// A JSON list of names in quotes.
fn names(s: &mut String, n: &[&str]) {
    s.push('[');
    for (i, x) in n.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push('"');
        s.push_str(x);
        s.push('"');
    }
    s.push(']');
}

/// What every Page card, Seal and Warden does, as data (`embers_core::defs`), plus the numbers the UI shows next
/// to them (prices, rarities). The page generates its rule text from this; names and art come from its skin
/// (game/src/skin). `npm run sync` in game/ writes it to game/src/generated/defs.json.
///
/// Shape (stable: a new vocabulary word adds a new `kind` or field, never changes an old one):
///
/// ```text
/// { "rules_version": 3,
///   "suits": ["star","cog","candle","stone"],          // suit number → id
///   "hands": ["high_card", …, "straight_flush"],        // hand type number → id
///   "pages": [{ "id": 0, "code": "L1", "ledger": true, "rarity": "common"|"rare"|"legendary", "price": 0,
///               "timing": "scoring_card"|"play", "cond": Cond, "then": [Effect], "otherwise": [Effect],
///               "retrigger_first": 0, "upkeep": 0 }, …],                        // by page id, 14
///   "seals": [{ "id": 1, "code": "ember", "on_score": [Effect], "shatter_one_in": 0, "held_at_fight_end": 0 }, …],
///   "wardens": [{ "id": 0, "blank_suit": "stone"|null, "discard_rightmost_after_play": false,
///                 "exact_play": 5|null, "stoke_surcharge": 0 }, …],
///   "arcana": [{ "id": 0, "code": "A1", "price": 3 }, …] }       // what arcana do is code, not data (yet)
/// Cond:   {"kind":"always"} | {"kind":"suit","suit":"cog"} | {"kind":"rank_in","ranks":[12,13]}
///       | {"kind":"hand_in","hands":["two_pair","full_house"]} | {"kind":"cards_played","n":5}
/// Effect: {"kind":"chips"|"mult","amount":Amount} | {"kind":"times","hundredths":115}
/// Amount: {"base":2,"per":null}
///       | {"base":0,"per":{"var":"stokes_total"|"discarded_this_fight"|"discards_left"|"embers_held","num":1,"den":3}}
///         (base + var × num ÷ den, rounded down)
/// ```
///
/// Not exported to the page: the page needs it only when it is built, so `npm run sync` writes it to
/// game/src/generated/defs.json with the native tool `embers-defs` (src/bin), and the shipped engine stays small.
pub fn defs_json() -> String {
    let mut s = String::from("{");
    num_field(&mut s, "rules_version", embers_core::content::RULES_VERSION as u64);
    s.push_str(",\"suits\":");
    names(&mut s, &SUIT_IDS);
    s.push_str(",\"hands\":");
    names(&mut s, &(0..9).map(hand_name).collect::<Vec<_>>());
    s.push_str(",\"pages\":[");
    for (i, d) in PAGES.iter().enumerate() {
        let p = i as PageId;
        if i > 0 {
            s.push(',');
        }
        s.push('{');
        num_field(&mut s, "id", p as u64);
        let ledger = is_ledger(p);
        s.push_str(",\"code\":\"");
        s.push(if ledger { 'L' } else { 'B' });
        num(&mut s, if ledger { p + 1 } else { p + 1 - LEDGER_CARDS } as u64);
        s.push_str("\",\"ledger\":");
        s.push_str(if ledger { "true" } else { "false" });
        s.push(',');
        str_field(&mut s, "rarity", page_rarity(p));
        s.push(',');
        num_field(&mut s, "price", page_price(p) as u64);
        s.push(',');
        // Rules v3 in the shape the page reads: one clause or none, and "the first n cards score once more".
        assert!(d.clauses.len() <= 1 && d.retrigger_cards.per.is_none() && d.retrigger_times <= 1);
        let c = d.clauses.first().copied().unwrap_or(Clause { timing: Timing::ScoringCard, cond: Cond::Always, then: &[], otherwise: &[], limit: 0 });
        str_field(&mut s, "timing", if c.timing == Timing::Play { "play" } else { "scoring_card" });
        s.push_str(",\"cond\":");
        cond_json(&mut s, &c.cond);
        s.push_str(",\"then\":");
        effects_json(&mut s, c.then);
        s.push_str(",\"otherwise\":");
        effects_json(&mut s, c.otherwise);
        s.push(',');
        num_field(&mut s, "retrigger_first", if d.retrigger_times > 0 { d.retrigger_cards.base } else { 0 });
        s.push(',');
        num_field(&mut s, "upkeep", d.upkeep as u64);
        s.push('}');
    }
    s.push_str("],\"seals\":[");
    for (i, d) in SEALS.iter().enumerate().skip(1) {
        if i > 1 {
            s.push(',');
        }
        s.push('{');
        num_field(&mut s, "id", i as u64);
        s.push(',');
        str_field(&mut s, "code", SEAL_IDS[i]);
        s.push_str(",\"on_score\":");
        effects_json(&mut s, d.on_score);
        s.push(',');
        num_field(&mut s, "shatter_one_in", d.shatter_one_in);
        s.push(',');
        num_field(&mut s, "held_at_fight_end", d.held_at_fight_end as u64);
        s.push('}');
    }
    s.push_str("],\"wardens\":[");
    for (i, d) in WARDENS.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push('{');
        num_field(&mut s, "id", i as u64);
        s.push_str(",\"blank_suit\":");
        match d.blank_suit {
            Some(x) => {
                s.push('"');
                s.push_str(SUIT_IDS[x as usize % 4]);
                s.push('"');
            }
            None => s.push_str("null"),
        }
        s.push_str(",\"discard_rightmost_after_play\":");
        s.push_str(if d.discard_rightmost_after_play { "true" } else { "false" });
        s.push_str(",\"exact_play\":");
        match d.exact_play {
            Some(n) => num(&mut s, n as u64),
            None => s.push_str("null"),
        }
        s.push(',');
        num_field(&mut s, "stoke_surcharge", d.stoke_surcharge as u64);
        s.push('}');
    }
    s.push_str("],\"arcana\":[");
    for a in 0..ARCANA_KINDS {
        if a > 0 {
            s.push(',');
        }
        s.push('{');
        num_field(&mut s, "id", a as u64);
        s.push_str(",\"code\":\"A");
        num(&mut s, a as u64 + 1);
        s.push_str("\",");
        num_field(&mut s, "price", arcana_price(a) as u64);
        s.push('}');
    }
    s.push_str("]}");
    s
}

/// The result cell data a run cell and its tape must produce (RULES §14), as
/// hex: `{"data":"…"}`, or `{"error":"…"}`. `out_point` is 36 bytes.
///
/// # Safety
/// The pointers must be valid for the given lengths.
#[no_mangle]
pub unsafe extern "C" fn emb_result_cell(run: *const u8, run_len: usize, out_point: *const u8, tape: *const u8, tape_len: usize) -> *const u8 {
    let json = (|| {
        let cell = embers_core::RunCell::decode(slice(run, run_len)).map_err(|e| format!("run cell: {e:?}"))?;
        let mut op = [0u8; 36];
        op.copy_from_slice(slice(out_point, 36));
        let tape_bytes = slice(tape, tape_len);
        let t = Tape::decode(tape_bytes).map_err(tape_error)?;
        let r = embers_core::replay(&t).map_err(tape_error)?;
        let data = cell.result_data(&op, &t.seed(), &r, &embers_core::rng::blake2b256(&[tape_bytes]));
        Ok::<String, String>(format!("{{\"data\":\"{}\"}}", hex(&data)))
    })()
    .unwrap_or_else(|e| format!("{{\"error\":\"{e}\"}}"));
    out(json.into_bytes())
}

/// The run's commission: the Ledger card (0–5) drawn from its seed, or -1.
#[no_mangle]
pub extern "C" fn emb_commission(h: u32) -> i32 {
    with_game(h, |g| embers_core::cells::commission(&g.tape.seed()) as i32).unwrap_or(-1)
}

/// What a result cell pays (RULES §14), from its data:
/// `{"token":t,"amount":n}`, `null`, or `{"error":"…"}`.
///
/// # Safety
/// `p` must be valid for `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn emb_payout(p: *const u8, len: usize) -> *const u8 {
    let json = match embers_core::ResultCell::decode(slice(p, len)) {
        Err(e) => format!("{{\"error\":\"{e:?}\"}}"),
        Ok(r) => match embers_core::cells::payout(&r) {
            Some((t, n)) => format!("{{\"token\":{t},\"amount\":{n},\"commission\":{},\"status\":{},\"fights_passed\":{},\"debt\":{}}}", r.commission, r.status, r.fights_passed, r.debt),
            None => "null".to_string(),
        },
    };
    out(json.into_bytes())
}

#[cfg(test)]
mod defs_tests {
    /// The page's copy of the defs is what the engine says (whitespace aside: the file is pretty-printed).
    #[test]
    fn generated_defs_json_is_current() {
        let file = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../game/src/generated/defs.json")).expect("game/src/generated/defs.json");
        let squash = |t: &str| t.chars().filter(|c| !c.is_whitespace()).collect::<String>();
        assert_eq!(squash(&file), squash(&super::defs_json()), "run `npm run sync` in game/ (or `cargo run -p embers-wasm --bin embers-defs`)");
    }
}
