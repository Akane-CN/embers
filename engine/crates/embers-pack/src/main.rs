//! embers-pack: a game pack's rules as the engine's tables.
//!
//! A pack keeps its rules as data in `packs/<name>/rules/`:
//!
//! - `numbers.json`: the numbers every ruleset shares (economy, scoring, Dues, costs, editions), the Seals and the
//!   Wardens;
//! - `v3.json`: the ruleset the chain checks (rules v0.3 for Embers);
//! - `v4.json`: the ruleset of the Long Night and practice modes.
//!
//! A ruleset file lists its pages in the vocabulary of `embers-core/src/defs.rs` (when, whether, what), with each
//! page's price, auction rarity, curse and whether it is legendary; its Rates, starting ledgers and systems; and
//! may override any shared number under `"numbers"`, and the Seals and Wardens.
//!
//! Usage (in engine/):
//!   cargo run -p embers-pack                       packs/embers → crates/embers-core/src/generated.rs
//!   cargo run -p embers-pack -- ../packs/x         another pack, into the same file (what its builds use)
//!   cargo run -p embers-pack -- ../packs/x --out f write somewhere else
//!   cargo run -p embers-pack -- --check            fail if generated.rs is not what the pack gives
//!   ... --json f                                   also write the resolved rules as JSON (what the page reads)
//!
//! A pack whose pack.json says `"extends": "<other pack>"` takes that pack's rules and changes only what its own
//! rules/ files say: numbers.json is merged key by key; in v3.json and v4.json every key replaces the base's, except
//! `"pages"`, which may be an object of patches by page key (`{"B1": {"price": 4}}`, merged into that page; a
//! page's `clauses` list is replaced whole) instead of the whole list.

use serde_json::{Map, Value};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

type R<T> = Result<T, String>;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let tidy = |p: PathBuf| std::fs::canonicalize(&p).unwrap_or(p);
    let mut pack = tidy(here.join("../../../packs/embers"));
    let mut out = tidy(here.join("../embers-core/src/generated.rs"));
    let mut check = false;
    let mut json: Option<PathBuf> = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--check" => check = true,
            "--json" => {
                i += 1;
                json = Some(PathBuf::from(args.get(i).expect("--json needs a path")));
            }
            "--out" => {
                i += 1;
                out = PathBuf::from(args.get(i).expect("--out needs a path"));
            }
            a => pack = PathBuf::from(a),
        }
        i += 1;
    }
    let code = match generate(&pack, json.as_deref()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("embers-pack: {}: {e}", pack.display());
            std::process::exit(1);
        }
    };
    if check {
        let now = std::fs::read_to_string(&out).unwrap_or_default();
        if now != code {
            eprintln!("embers-pack: {} is not what {} gives: run `cargo run -p embers-pack`", out.display(), pack.display());
            std::process::exit(1);
        }
        println!("{} is up to date", out.display());
        return;
    }
    std::fs::write(&out, &code).expect("write the generated file");
    println!("{} ← {}", out.display(), pack.display());
}

// ------------------------------------------------------------------------------------------------ reading JSON

fn read(path: &Path) -> R<Value> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
}

fn obj<'a>(v: &'a Value, at: &str) -> R<&'a Map<String, Value>> {
    v.as_object().ok_or_else(|| format!("{at}: expected an object"))
}

fn arr<'a>(v: &'a Value, at: &str) -> R<&'a Vec<Value>> {
    v.as_array().ok_or_else(|| format!("{at}: expected a list"))
}

fn int(v: &Value, at: &str) -> R<i64> {
    v.as_i64().ok_or_else(|| format!("{at}: expected a whole number, found {v}"))
}

fn uint(v: &Value, at: &str, max: u64) -> R<u64> {
    let n = v.as_u64().ok_or_else(|| format!("{at}: expected a whole number ≥ 0, found {v}"))?;
    if n > max {
        return Err(format!("{at}: {n} is more than {max}"));
    }
    Ok(n)
}

fn field<'a>(o: &'a Map<String, Value>, k: &str, at: &str) -> R<&'a Value> {
    o.get(k).ok_or_else(|| format!("{at}: missing \"{k}\""))
}

/// Every key of an object must be one of these (a misspelt key is an error, not a silent default).
fn keys(o: &Map<String, Value>, allowed: &[&str], at: &str) -> R<()> {
    for k in o.keys() {
        if !allowed.contains(&k.as_str()) {
            return Err(format!("{at}: unknown key \"{k}\" (expected one of {})", allowed.join(", ")));
        }
    }
    Ok(())
}

/// A single-key object `{"Name": value}`, or a bare string `"Name"`.
fn tagged<'a>(v: &'a Value, at: &str) -> R<(&'a str, Option<&'a Value>)> {
    if let Some(s) = v.as_str() {
        return Ok((s, None));
    }
    let o = obj(v, at)?;
    if o.len() != 1 {
        return Err(format!("{at}: expected one key, like {{\"Mult\": 3}}"));
    }
    let (k, x) = o.iter().next().unwrap();
    Ok((k.as_str(), Some(x)))
}

fn arg<'a>(x: Option<&'a Value>, name: &str, at: &str) -> R<&'a Value> {
    x.ok_or_else(|| format!("{at}: \"{name}\" needs a value"))
}

const SUITS: [&str; 4] = ["Star", "Cog", "Candle", "Stone"];
const HANDS: [&str; 9] = ["HighCard", "Pair", "TwoPair", "Three", "Straight", "Flush", "FullHouse", "Four", "StraightFlush"];
const SEALS: [&str; 5] = ["None", "Ember", "Brass", "Glass", "Wax"];
const VARS: [&str; 11] = [
    "StokesTotal",
    "DiscardedThisFight",
    "DiscardsLeft",
    "EmbersHeld",
    "Debt",
    "SealedInDeck",
    "PlayedHandLevel",
    "DistinctCovenants",
    "OtherCovenantPages",
    "Counter",
    "DiscardedThisRun",
];
const TIMINGS: [&str; 7] = ["ScoringCard", "Play", "Discard", "FightCleared", "FightStart", "Held", "Reroll"];
const COVENANTS: [&str; 7] = ["None", "Astral", "Forge", "Blood", "Epitaph", "Mirror", "Nameless"];
const HAND_RULES: [(&str, u8); 4] = [("FourCards", 1), ("SuitPairs", 2), ("AllScore", 4), ("Gaps", 8)];
const FEATURES: [(&str, u16); 6] = [("editions", 1), ("packs", 2), ("soul", 4), ("last_stand", 8), ("rival", 16), ("endless", 32)];

fn one_of(v: &Value, names: &[&str], what: &str, at: &str) -> R<usize> {
    let s = v.as_str().ok_or_else(|| format!("{at}: expected a {what} name, found {v}"))?;
    names.iter().position(|n| *n == s).ok_or_else(|| format!("{at}: unknown {what} \"{s}\" (expected one of {})", names.join(", ")))
}

fn suit(v: &Value, at: &str) -> R<u8> {
    if let Some(n) = v.as_u64() {
        return if n < 4 { Ok(n as u8) } else { Err(format!("{at}: suit {n} is not 0–3")) };
    }
    Ok(one_of(v, &SUITS, "suit", at)? as u8)
}

fn suit_mask(v: &Value, at: &str) -> R<u8> {
    arr(v, at)?.iter().try_fold(0u8, |m, s| Ok(m | 1 << suit(s, at)?))
}

fn rank(v: &Value, at: &str) -> R<u8> {
    if let Some(n) = v.as_u64() {
        return if (2..=14).contains(&n) { Ok(n as u8) } else { Err(format!("{at}: rank {n} is not 2–14")) };
    }
    match v.as_str() {
        Some("Page") => Ok(11),
        Some("Bishop") => Ok(12),
        Some("King") => Ok(13),
        Some("Origin") => Ok(14),
        _ => Err(format!("{at}: expected a rank (2–14, Page, Bishop, King, Origin), found {v}")),
    }
}

fn hand_mask(v: &Value, at: &str) -> R<u16> {
    arr(v, at)?.iter().try_fold(0u16, |m, h| Ok(m | 1 << one_of(h, &HANDS, "hand type", at)?))
}

// ------------------------------------------------------------------------------------------------ writing Rust

fn amount(v: &Value, at: &str) -> R<String> {
    if v.is_number() {
        return Ok(format!("Amount {{ base: {}, per: None }}", uint(v, at, u64::MAX)?));
    }
    let o = obj(v, at)?;
    keys(o, &["base", "per", "num", "den"], at)?;
    let base = o.get("base").map(|b| uint(b, at, u64::MAX)).transpose()?.unwrap_or(0);
    let var = VARS[one_of(field(o, "per", at)?, &VARS, "variable", at)?];
    let num = o.get("num").map(|b| uint(b, at, u64::MAX)).transpose()?.unwrap_or(1);
    let den = o.get("den").map(|b| uint(b, at, u64::MAX)).transpose()?.unwrap_or(1);
    if den == 0 {
        return Err(format!("{at}: \"den\" is 0"));
    }
    Ok(format!("Amount {{ base: {base}, per: Some((Var::{var}, {num}, {den})) }}"))
}

fn cond(v: &Value, at: &str) -> R<String> {
    let (k, x) = tagged(v, at)?;
    Ok(match k {
        "Always" | "Unsealed" | "Sealed" | "InDebt" | "FirstHand" | "LastHand" | "WardenFight" => format!("Cond::{k}"),
        "Suit" | "SuitSealed" | "SuitUnsealed" => format!("Cond::{k}({})", suit(arg(x, k, at)?, at)?),
        "RankIn" => format!("Cond::RankIn({})", arr(arg(x, k, at)?, at)?.iter().try_fold(0u16, |m, r| Ok::<u16, String>(m | 1 << rank(r, at)?))?),
        "HandIn" => format!("Cond::HandIn({})", hand_mask(arg(x, k, at)?, at)?),
        "CardsPlayed" => format!("Cond::CardsPlayed({})", uint(arg(x, k, at)?, at, 5)?),
        "SuitIn" => format!("Cond::SuitIn({})", suit_mask(arg(x, k, at)?, at)?),
        _ => return Err(format!("{at}: unknown condition \"{k}\"")),
    })
}

fn effect(v: &Value, at: &str) -> R<String> {
    let (k, x) = tagged(v, at)?;
    Ok(match k {
        "Chips" | "Mult" | "GainEmbers" | "BankMult" | "TimesAmount" => format!("Effect::{k}({})", amount(arg(x, k, at)?, at)?),
        "Times" => format!("Effect::Times({})", uint(arg(x, k, at)?, at, u64::MAX)?),
        "SealCard" => format!("Effect::SealCard({})", one_of(arg(x, k, at)?, &SEALS, "seal", at)?),
        "LevelPlayedHand" | "GainDiscard" => format!("Effect::{k}"),
        "Grow" => format!("Effect::Grow({})", int(arg(x, k, at)?, at)?),
        _ => return Err(format!("{at}: unknown effect \"{k}\"")),
    })
}

fn effects(v: Option<&Value>, at: &str) -> R<String> {
    let Some(v) = v else { return Ok("&[]".into()) };
    let list: Vec<String> = arr(v, at)?.iter().enumerate().map(|(i, e)| effect(e, &format!("{at} effect {}", i + 1))).collect::<R<_>>()?;
    Ok(format!("&[{}]", list.join(", ")))
}

fn clause(v: &Value, at: &str) -> R<String> {
    let o = obj(v, at)?;
    keys(o, &["when", "if", "then", "else", "limit"], at)?;
    let timing = TIMINGS[one_of(field(o, "when", at)?, &TIMINGS, "timing", at)?];
    let c = match o.get("if") {
        Some(c) => cond(c, at)?,
        None => "Cond::Always".into(),
    };
    let limit = o.get("limit").map(|l| uint(l, at, 255)).transpose()?.unwrap_or(0);
    Ok(format!(
        "Clause {{ timing: Timing::{timing}, cond: {c}, then: {}, otherwise: {}, limit: {limit} }}",
        effects(Some(field(o, "then", at)?), &format!("{at} then"))?,
        effects(o.get("else"), &format!("{at} else"))?
    ))
}

fn curse(v: &Value, at: &str) -> R<String> {
    let (k, x) = tagged(v, at)?;
    Ok(match k {
        "Mute" | "Halve" => format!("Curse::{k}({})", cond(arg(x, k, at)?, at)?),
        "DueUp" => format!("Curse::DueUp({})", uint(arg(x, k, at)?, at, u64::MAX)?),
        "StokeTax" | "RakeTax" | "Drain" => format!("Curse::{k}({})", uint(arg(x, k, at)?, at, u32::MAX as u64)?),
        "FewerHands" | "FewerDiscards" | "Echo" => format!("Curse::{k}"),
        _ => return Err(format!("{at}: unknown curse \"{k}\"")),
    })
}

const PAGE_KEYS: [&str; 20] = [
    "key", "name", "clauses", "retrigger", "upkeep", "stoke_bonus", "mods", "covenant", "resonance", "special", "hand_rules",
    "counter_start", "burns_out", "price", "auction", "legendary", "curse", "about", "art", "text",
];

struct Page {
    def: String,
    price: u32,
    auction: Option<bool>,
    legendary: bool,
    curse: Option<String>,
}

fn page(v: &Value, at: &str) -> R<Page> {
    let o = obj(v, at)?;
    keys(o, &PAGE_KEYS, at)?;
    let mut p = Vec::new();
    let clauses: Vec<String> = match o.get("clauses") {
        Some(c) => arr(c, at)?.iter().enumerate().map(|(i, c)| clause(c, &format!("{at} clause {}", i + 1))).collect::<R<_>>()?,
        None => Vec::new(),
    };
    p.push(format!("clauses: &[{}]", clauses.join(", ")));
    match o.get("retrigger") {
        Some(r) => {
            let r = obj(r, at)?;
            keys(r, &["cards", "times"], &format!("{at} retrigger"))?;
            p.push(format!("retrigger_cards: {}", amount(field(r, "cards", at)?, at)?));
            p.push(format!("retrigger_times: {}", uint(field(r, "times", at)?, at, 255)?));
        }
        None => p.push("retrigger_cards: Amount { base: 0, per: None }, retrigger_times: 0".into()),
    }
    p.push(format!("upkeep: {}", o.get("upkeep").map(|x| uint(x, at, u32::MAX as u64)).transpose()?.unwrap_or(0)));
    p.push(format!("stoke_bonus: {}", o.get("stoke_bonus").map(|x| amount(x, at)).transpose()?.unwrap_or("Amount { base: 0, per: None }".into())));
    let mods = ["rake_cost", "rake_limit", "debt_limit", "stoke_cost", "page_slots", "hand_levels", "hands"];
    let mut m = [0i64; 7];
    if let Some(x) = o.get("mods") {
        let x = obj(x, at)?;
        keys(x, &mods, &format!("{at} mods"))?;
        for (i, k) in mods.iter().enumerate() {
            if let Some(n) = x.get(*k) {
                m[i] = int(n, &format!("{at} mods {k}"))?;
                let signed = i == 0 || i == 1 || i == 3;
                if (signed && !(-128..=127).contains(&m[i])) || (!signed && !(0..=255).contains(&m[i])) {
                    return Err(format!("{at} mods {k}: {} is out of range", m[i]));
                }
            }
        }
    }
    p.push(format!(
        "mods: RuleMods {{ rake_cost: {}, rake_limit: {}, debt_limit: {}, stoke_cost: {}, page_slots: {}, hand_levels: {}, hands: {} }}",
        m[0], m[1], m[2], m[3], m[4], m[5], m[6]
    ));
    let cov = match o.get("covenant") {
        Some(c) => COVENANTS[one_of(c, &COVENANTS, "covenant", at)?],
        None => "None",
    };
    p.push(format!("covenant: Covenant::{cov}"));
    p.push(format!("resonance: {}", o.get("resonance").map(|x| uint(x, at, u64::MAX)).transpose()?.unwrap_or(0)));
    let special = match o.get("special") {
        None => "Special::None".to_string(),
        Some(s) => {
            let (k, x) = tagged(s, at)?;
            let num = |name: &str| -> R<u64> { uint(field(obj(arg(x, k, at)?, at)?, name, at)?, at, u64::MAX) };
            match k {
                "CopyRight" | "RetriggerFirstHand" => format!("Special::{k}"),
                "OverkillEmbers" => format!("Special::OverkillEmbers {{ per_quarter: {}, cap: {} }}", num("per_quarter")?, num("cap")?),
                "Fragile" => format!("Special::Fragile {{ one_in: {} }}", num("one_in")?),
                "Savings" => format!("Special::Savings {{ per_fight: {} }}", num("per_fight")?),
                "Sacrifice" => format!("Special::Sacrifice {{ times: {} }}", num("times")?),
                _ => return Err(format!("{at}: unknown special \"{k}\"")),
            }
        }
    };
    p.push(format!("special: {special}"));
    let rules = match o.get("hand_rules") {
        Some(h) => arr(h, at)?.iter().try_fold(0u8, |m, r| {
            let s = r.as_str().unwrap_or("");
            HAND_RULES.iter().find(|(n, _)| *n == s).map(|(_, b)| m | b).ok_or_else(|| format!("{at}: unknown hand rule {r}"))
        })?,
        None => 0,
    };
    p.push(format!("hand_rules: {rules}"));
    p.push(format!("counter_start: {}", o.get("counter_start").map(|x| uint(x, at, u16::MAX as u64)).transpose()?.unwrap_or(0)));
    p.push(format!("burns_out: {}", o.get("burns_out").map(|b| b.as_bool().ok_or(format!("{at}: burns_out is true or false"))).transpose()?.unwrap_or(false)));
    let auction = match o.get("auction").and_then(|a| a.as_str()) {
        None => None,
        Some("common") => Some(true),
        Some("rare") => Some(false),
        Some(x) => return Err(format!("{at}: auction is \"common\" or \"rare\", not \"{x}\"")),
    };
    Ok(Page {
        def: format!("PageDef {{ {} }}", p.join(", ")),
        price: o.get("price").map(|x| uint(x, at, u32::MAX as u64)).transpose()?.unwrap_or(0) as u32,
        auction,
        legendary: o.get("legendary").and_then(|b| b.as_bool()).unwrap_or(false),
        curse: o.get("curse").map(|c| curse(c, &format!("{at} curse"))).transpose()?,
    })
}

/// Shared numbers, with a ruleset's overrides laid over them key by key (one level deep).
fn merged(base: &Map<String, Value>, over: Option<&Value>) -> R<Map<String, Value>> {
    let mut m = base.clone();
    if let Some(o) = over {
        for (k, v) in obj(o, "numbers")? {
            match (m.get_mut(k), v) {
                (Some(Value::Object(a)), Value::Object(b)) => {
                    for (k2, v2) in b {
                        a.insert(k2.clone(), v2.clone());
                    }
                }
                _ => {
                    m.insert(k.clone(), v.clone());
                }
            }
        }
    }
    Ok(m)
}

fn numbers(n: &Map<String, Value>, at: &str) -> R<String> {
    let u = |path: &[&str], max: u64| -> R<u64> {
        let mut v = n.get(path[0]).ok_or_else(|| format!("{at}: missing \"{}\"", path[0]))?;
        for k in &path[1..] {
            v = obj(v, at)?.get(*k).ok_or_else(|| format!("{at}: missing \"{}\"", path.join(".")))?;
        }
        uint(v, &format!("{at} {}", path.join(".")), max)
    };
    const U8: u64 = 255;
    const U32: u64 = u32::MAX as u64;
    const U64: u64 = u64::MAX;
    let table = obj(field(n, "hand_table", at)?, at)?;
    let mut rows = Vec::new();
    for h in HANDS {
        let r = arr(table.get(h).ok_or_else(|| format!("{at}: hand_table has no \"{h}\""))?, at)?;
        if r.len() != 4 {
            return Err(format!("{at}: hand_table {h} is [chips, mult, chips per level, mult per level]"));
        }
        let v: Vec<u64> = r.iter().map(|x| uint(x, at, U64)).collect::<R<_>>()?;
        rows.push(format!("({}, {}, {}, {})", v[0], v[1], v[2], v[3]));
    }
    let list = |k: &str, len: usize, max: u64| -> R<Vec<u64>> {
        let a = arr(field(n, k, at)?, at)?;
        if a.len() != len {
            return Err(format!("{at}: \"{k}\" has {} entries, expected {len}", a.len()));
        }
        a.iter().map(|x| uint(x, &format!("{at} {k}"), max)).collect()
    };
    let dues = list("dues", 9, U64)?;
    let growth = list("endless_growth", 2, U64)?;
    if growth[1] == 0 {
        return Err(format!("{at}: endless_growth [num, den] has den 0"));
    }
    let debt = arr(field(n, "debt_dues", at)?, at)?;
    if debt.len() != 2 {
        return Err(format!("{at}: debt_dues is two steps [[debt, percent], [debt, percent]]"));
    }
    let steps: Vec<String> = debt
        .iter()
        .map(|s| {
            let s = arr(s, at)?;
            Ok(format!("({}, {})", uint(&s[0], at, U32)?, uint(&s[1], at, U64)?))
        })
        .collect::<R<_>>()?;
    let arcana = list("arcana_prices", 6, U32)?;
    let ed = |k: &str| u(&["editions", "prices", k], U32);
    let odds = |k: &str| u(&["editions", "odds_per_mille", k], 1000);
    let o = [odds("gilt")?, odds("holo")?, odds("illuminated")?, odds("blank")?];
    if o.iter().sum::<u64>() > 1000 {
        return Err(format!("{at}: edition odds add up to more than 1000 per thousand"));
    }
    let interest_per = u(&["interest", "per"], U32)?;
    if interest_per == 0 {
        return Err(format!("{at}: interest.per is 0"));
    }
    Ok(format!(
        "Numbers {{\n    start_embers: {},\n    debt_limit: {},\n    hands: {},\n    discards: {},\n    shortfall_steps: {},\n    hand_table: [{}],\n    dues: {:?},\n    endless_growth: ({}, {}),\n    clear_reward: [{}, {}, {}],\n    afterglow: {},\n    interest_per: {interest_per},\n    interest_cap: {},\n    stoke_cost: {},\n    stoke_mult: {},\n    stokes_per_play: {},\n    rake_cost: {},\n    rakes_per_fight: {},\n    extra_hand_cost: {},\n    reroll_cost: {},\n    debt_dues: [{}],\n    pollute_debt: {},\n    common_percent: {},\n    soul_percent: {},\n    arcana_prices: {:?},\n    soul_price: {},\n    pack_price: {},\n    gilt_chips: {},\n    holo_mult: {},\n    illuminated_times: {},\n    edition_prices: [0, {}, {}, {}, {}],\n    edition_odds: {:?},\n}}",
        u(&["start_embers"], U32)?,
        u(&["debt_limit"], U32)?,
        u(&["hands"], U8)?,
        u(&["discards"], U8)?,
        u(&["shortfall_steps"], U64)?,
        rows.join(", "),
        dues,
        growth[0],
        growth[1],
        u(&["clear_reward", "minor"], U32)?,
        u(&["clear_reward", "major"], U32)?,
        u(&["clear_reward", "warden"], U32)?,
        u(&["afterglow"], U32)?,
        u(&["interest", "cap"], U32)?,
        u(&["stoke", "cost"], U32)?,
        u(&["stoke", "mult"], U64)?,
        u(&["stoke", "per_play"], U8)?,
        u(&["rake", "cost"], U32)?,
        u(&["rake", "per_fight"], U8)?,
        u(&["extra_hand", "cost"], U32)?,
        u(&["reroll", "cost"], U32)?,
        steps.join(", "),
        u(&["pollute_debt"], U32)?,
        u(&["auction", "common_percent"], 100)?,
        u(&["auction", "soul_percent"], 100)?,
        arcana,
        u(&["soul_price"], U32)?,
        u(&["pack_price"], U32)?,
        u(&["editions", "gilt_chips"], U64)?,
        u(&["editions", "holo_mult"], U64)?,
        u(&["editions", "illuminated_times"], U64)?,
        ed("gilt")?,
        ed("holo")?,
        ed("illuminated")?,
        ed("blank")?,
        o,
    ))
}

fn seals(v: &Value, at: &str) -> R<Vec<String>> {
    arr(v, at)?
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let at = format!("{at} seal {i}");
            let o = obj(s, &at)?;
            keys(o, &["key", "name", "on_score", "shatter_one_in", "held_at_fight_end"], &at)?;
            Ok(format!(
                "SealDef {{ on_score: {}, shatter_one_in: {}, held_at_fight_end: {} }}",
                effects(o.get("on_score"), &at)?,
                o.get("shatter_one_in").map(|x| uint(x, &at, u64::MAX)).transpose()?.unwrap_or(0),
                o.get("held_at_fight_end").map(|x| uint(x, &at, u32::MAX as u64)).transpose()?.unwrap_or(0)
            ))
        })
        .collect()
}

fn wardens(v: &Value, at: &str) -> R<Vec<String>> {
    arr(v, at)?
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let at = format!("{at} warden {i}");
            let o = obj(w, &at)?;
            keys(o, &["key", "name", "blank_suit", "discard_rightmost_after_play", "exact_play", "stoke_surcharge"], &at)?;
            let blank = match o.get("blank_suit") {
                None | Some(Value::Null) => "None".into(),
                Some(s) => format!("Some({})", suit(s, &at)?),
            };
            let exact = match o.get("exact_play") {
                None | Some(Value::Null) => "None".into(),
                Some(n) => format!("Some({})", uint(n, &at, 5)?),
            };
            Ok(format!(
                "WardenDef {{ blank_suit: {blank}, discard_rightmost_after_play: {}, exact_play: {exact}, stoke_surcharge: {} }}",
                o.get("discard_rightmost_after_play").and_then(|b| b.as_bool()).unwrap_or(false),
                o.get("stoke_surcharge").map(|x| uint(x, &at, u32::MAX as u64)).transpose()?.unwrap_or(0)
            ))
        })
        .collect()
}

fn decks(v: &Value, at: &str) -> R<Vec<String>> {
    let list = arr(v, at)?;
    if list.is_empty() {
        return Err(format!("{at}: a ruleset needs at least one starting ledger (the first is the standard one)"));
    }
    list.iter()
        .enumerate()
        .map(|(i, d)| {
            let at = format!("{at} deck {i}");
            let o = obj(d, &at)?;
            keys(o, &["key", "name", "suits", "min_rank", "copies", "sealed", "due_percent", "start_debt", "start_embers", "debt_limit", "levels", "fixed_levels", "about"], &at)?;
            let suits: Vec<u8> = match o.get("suits") {
                Some(s) => arr(s, &at)?.iter().map(|x| suit(x, &at)).collect::<R<_>>()?,
                None => vec![0, 1, 2, 3],
            };
            let sealed = match o.get("sealed") {
                None => "None".into(),
                Some(s) => {
                    let s = obj(s, &at)?;
                    format!("Some(({}, {}))", suit(field(s, "suit", &at)?, &at)?, one_of(field(s, "seal", &at)?, &SEALS, "seal", &at)?)
                }
            };
            let levels: Vec<String> = match o.get("levels") {
                Some(l) => {
                    let mut v = Vec::new();
                    for (k, n) in obj(l, &at)? {
                        let t = HANDS.iter().position(|h| h == k).ok_or_else(|| format!("{at}: unknown hand type \"{k}\""))?;
                        v.push((t, uint(n, &at, 255)?));
                    }
                    v.sort();
                    v.iter().map(|(t, n)| format!("({t}, {n})")).collect()
                }
                None => Vec::new(),
            };
            let fixed = match o.get("fixed_levels") {
                Some(f) => hand_mask(f, &at)?,
                None => 0,
            };
            let min_rank = o.get("min_rank").map(|r| rank(r, &at)).transpose()?.unwrap_or(2);
            let copies = o.get("copies").map(|c| uint(c, &at, 8)).transpose()?.unwrap_or(1);
            let cards = suits.len() as u64 * (15 - min_rank as u64) * copies;
            if cards == 0 || cards > 255 {
                return Err(format!("{at}: {cards} cards (a ledger holds 1–255)"));
            }
            Ok(format!(
                "DeckDef {{ suits: &{:?}, min_rank: {min_rank}, copies: {copies}, sealed: {sealed}, due_percent: {}, start_debt: {}, start_embers: {}, debt_limit: {}, levels: &[{}], fixed_levels: {fixed} }}",
                suits,
                o.get("due_percent").map(|x| uint(x, &at, u64::MAX)).transpose()?.unwrap_or(100),
                o.get("start_debt").map(|x| uint(x, &at, u32::MAX as u64)).transpose()?.unwrap_or(0),
                match o.get("start_embers") {
                    Some(x) => format!("Some({})", uint(x, &at, u32::MAX as u64)?),
                    None => "None".into(),
                },
                o.get("debt_limit").map(|x| uint(x, &at, u32::MAX as u64)).transpose()?.unwrap_or(0),
                levels.join(", ")
            ))
        })
        .collect()
}

fn ruleset(code: &mut String, slot: u8, file: &Value, shared: &Map<String, Value>) -> R<()> {
    let at = format!("rules/v{slot}.json");
    let o = obj(file, &at)?;
    keys(o, &["version", "about", "name", "numbers", "seals", "wardens", "ledger_due_percent", "features", "rates", "decks", "pages"], &at)?;
    if !o.get("pages").map(|p| p.is_array()).unwrap_or(false) {
        return Err(format!("{at}: \"pages\" must be the list of pages (patches by key need a pack to extend)"));
    }
    let version = uint(field(o, "version", &at)?, &at, 255)?;
    if version != slot as u64 {
        return Err(format!("{at}: \"version\" is {version}; this file is the v{slot} slot"));
    }
    let n = merged(shared, o.get("numbers"))?;
    let pages: Vec<Page> = arr(field(o, "pages", &at)?, &at)?
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let name = p.get("key").and_then(|k| k.as_str()).unwrap_or("?");
            page(p, &format!("{at} page {i} ({name})"))
        })
        .collect::<R<_>>()?;
    if pages.is_empty() || pages.len() > 64 {
        return Err(format!("{at}: {} pages (a ruleset has 1–64: page ids are bits of a u64)", pages.len()));
    }
    let ids = |f: &dyn Fn(&Page) -> bool| -> Vec<usize> { pages.iter().enumerate().filter(|(_, p)| f(p)).map(|(i, _)| i).collect() };
    let common = ids(&|p| p.auction == Some(true));
    let rare = ids(&|p| p.auction == Some(false));
    let legendary = ids(&|p| p.legendary);
    if common.is_empty() || rare.is_empty() {
        return Err(format!("{at}: the auction needs at least one \"common\" and one \"rare\" page"));
    }
    let features = match o.get("features") {
        Some(f) => arr(f, &at)?.iter().try_fold(0u16, |m, x| {
            let s = x.as_str().unwrap_or("");
            FEATURES.iter().find(|(n, _)| *n == s).map(|(_, b)| m | b).ok_or_else(|| format!("{at}: unknown feature {x} (expected one of editions, packs, soul, last_stand, rival, endless)"))
        })?,
        None => 0,
    };
    if features & 4 != 0 && legendary.len() < 2 {
        return Err(format!("{at}: the \"soul\" feature needs at least two legendary pages"));
    }
    let rates: Vec<String> = arr(field(o, "rates", &at)?, &at)?
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let at = format!("{at} rate {i}");
            let r = obj(r, &at)?;
            keys(r, &["due_percent", "discards", "interest_div", "stoke_surcharge", "name", "about"], &at)?;
            let div = uint(field(r, "interest_div", &at)?, &at, u32::MAX as u64)?;
            if div == 0 {
                return Err(format!("{at}: interest_div is 0"));
            }
            let d = int(field(r, "discards", &at)?, &at)?;
            if !(-128..=127).contains(&d) {
                return Err(format!("{at}: discards {d} is out of range"));
            }
            Ok(format!(
                "RateDef {{ due_percent: {}, discards: {d}, interest_div: {div}, stoke_surcharge: {} }}",
                uint(field(r, "due_percent", &at)?, &at, u64::MAX)?,
                uint(field(r, "stoke_surcharge", &at)?, &at, u32::MAX as u64)?
            ))
        })
        .collect::<R<_>>()?;
    if rates.is_empty() {
        return Err(format!("{at}: a ruleset needs at least one Rate"));
    }
    let seals = seals(o.get("seals").or(shared.get("seals")).ok_or(format!("{at}: no seals"))?, &at)?;
    if seals.len() != 5 {
        return Err(format!("{at}: 5 seals (none, Ember, Brass, Glass, Wax): cards store them as numbers"));
    }
    let wardens = wardens(o.get("wardens").or(shared.get("wardens")).ok_or(format!("{at}: no wardens"))?, &at)?;
    if wardens.len() != 3 {
        return Err(format!("{at}: 3 Wardens, one a night"));
    }
    let decks = decks(field(o, "decks", &at)?, &at)?;
    let has_curses = pages.iter().any(|p| p.curse.is_some());
    let curses: Vec<String> = if has_curses { pages.iter().map(|p| p.curse.clone().unwrap_or("Curse::None".into())).collect() } else { Vec::new() };
    let v = slot;
    let _ = writeln!(code, "\n// ---------------------------------------------------------------------------- rules v{v} ({at})\n");
    let _ = writeln!(code, "pub const NUMBERS_V{v}: Numbers = {};\n", numbers(&n, &at)?);
    let _ = writeln!(code, "pub const SEALS_V{v}: [SealDef; {}] = [\n    {},\n];\n", seals.len(), seals.join(",\n    "));
    let _ = writeln!(code, "pub const WARDENS_V{v}: [WardenDef; {}] = [\n    {},\n];\n", wardens.len(), wardens.join(",\n    "));
    let _ = writeln!(code, "pub const PAGES_V{v}: [PageDef; {}] = [", pages.len());
    for (i, p) in pages.iter().enumerate() {
        let key = arr(field(o, "pages", &at)?, &at)?[i].get("key").and_then(|k| k.as_str()).unwrap_or("");
        let _ = writeln!(code, "    // {i} {key}\n    {},", p.def);
    }
    let _ = writeln!(code, "];\n");
    let _ = writeln!(code, "pub const CURSES_V{v}: [Curse; {}] = [{}];\n", curses.len(), curses.join(", "));
    let _ = writeln!(code, "pub const DECKS_V{v}: [DeckDef; {}] = [\n    {},\n];\n", decks.len(), decks.join(",\n    "));
    let prices: Vec<u32> = pages.iter().map(|p| p.price).collect();
    let _ = writeln!(
        code,
        "pub static RULES_V{v}: Ruleset = Ruleset {{\n    version: {v},\n    n: &NUMBERS_V{v},\n    seals: &SEALS_V{v},\n    wardens: &WARDENS_V{v},\n    pages: &PAGES_V{v},\n    common: &{common:?},\n    rare: &{rare:?},\n    prices: &{prices:?},\n    rates: &[\n        {},\n    ],\n    ledger_due_percent: {},\n    features: {features},\n    curses: &CURSES_V{v},\n    legendary: &{legendary:?},\n    decks: &DECKS_V{v},\n}};",
        rates.join(",\n        "),
        o.get("ledger_due_percent").map(|x| uint(x, &at, u64::MAX)).transpose()?.unwrap_or(0)
    );
    Ok(())
}

/// Merges `top` into `base`: objects key by key, anything else replaced.
fn merge(base: &mut Value, top: &Value) {
    match (base, top) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, v) in b {
                match a.get_mut(k) {
                    Some(x) => merge(x, v),
                    None => {
                        a.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (a, b) => *a = b.clone(),
    }
}

/// A ruleset file laid over its base's (see the header): pages may be patched by key.
fn merge_ruleset(base: &mut Value, top: &Value, at: &str) -> R<()> {
    let top = obj(top, at)?;
    let base = base.as_object_mut().ok_or_else(|| format!("{at}: the base ruleset is not an object"))?;
    for (k, v) in top {
        if k == "pages" && v.is_object() {
            let pages = base.get_mut("pages").and_then(|p| p.as_array_mut()).ok_or_else(|| format!("{at}: the base has no pages to patch"))?;
            for (key, patch) in obj(v, at)? {
                let page = pages
                    .iter_mut()
                    .find(|p| p.get("key").and_then(|k| k.as_str()) == Some(key.as_str()))
                    .ok_or_else(|| format!("{at}: no page \"{key}\" in the base to patch"))?;
                // A clause list is replaced whole: merging clauses one by one would mix two cards.
                if let Some(c) = patch.get("clauses") {
                    page.as_object_mut().unwrap().insert("clauses".into(), c.clone());
                }
                let mut rest = patch.clone();
                if let Some(o) = rest.as_object_mut() {
                    o.remove("clauses");
                }
                merge(page, &rest);
            }
        } else if k == "numbers" {
            merge(base.entry(k.clone()).or_insert(Value::Object(Map::new())), v);
        } else {
            base.insert(k.clone(), v.clone());
        }
    }
    Ok(())
}

/// A pack's rules with what it extends resolved: (shared numbers, v3, v4).
fn resolve(pack: &Path, depth: u8) -> R<(Value, Value, Value)> {
    if depth > 8 {
        return Err("packs extend each other in a loop".into());
    }
    let manifest = pack.join("pack.json");
    let base = match std::fs::metadata(&manifest) {
        Ok(_) => match read(&manifest)?.get("extends").and_then(|e| e.as_str()) {
            Some(b) => Some(resolve(&pack.join("..").join(b), depth + 1)?),
            None => None,
        },
        Err(_) => None,
    };
    let dir = pack.join("rules");
    let file = |name: &str| -> R<Option<Value>> {
        let p = dir.join(name);
        if p.exists() {
            read(&p).map(Some)
        } else {
            Ok(None)
        }
    };
    let (mut numbers, mut v3, mut v4) = match base {
        Some(b) => b,
        None => (Value::Null, Value::Null, Value::Null),
    };
    match (file("numbers.json")?, numbers.is_null()) {
        (Some(n), true) => numbers = n,
        (Some(n), false) => merge(&mut numbers, &n),
        (None, true) => return Err(format!("{}: no rules/numbers.json, and the pack extends none", pack.display())),
        (None, false) => {}
    }
    for (slot, v) in [(3u8, &mut v3), (4u8, &mut v4)] {
        let name = format!("v{slot}.json");
        match (file(&name)?, v.is_null()) {
            (Some(f), true) => *v = f,
            (Some(f), false) => merge_ruleset(v, &f, &format!("rules/{name}"))?,
            (None, true) => return Err(format!("{}: no rules/{name}, and the pack extends none", pack.display())),
            (None, false) => {}
        }
    }
    Ok((numbers, v3, v4))
}

fn generate(pack: &Path, json: Option<&Path>) -> R<String> {
    let (numbers, v3, v4) = resolve(pack, 0)?;
    if let Some(j) = json {
        let all = serde_json::json!({ "numbers": numbers, "v3": v3, "v4": v4 });
        if let Some(d) = j.parent() {
            std::fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?;
        }
        std::fs::write(j, serde_json::to_string_pretty(&all).unwrap() + "\n").map_err(|e| format!("{}: {e}", j.display()))?;
    }
    let shared = obj(&numbers, "rules/numbers.json")?.clone();
    let mut code = String::new();
    let name = pack.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let _ = writeln!(
        code,
        "// @generated by embers-pack from packs/{name}/rules (numbers.json, v3.json, v4.json). Do not edit: edit the\n// JSON and run `cargo run -p embers-pack` in engine/ (docs/FRAMEWORK.md).\n\nuse crate::defs::{{Amount, Clause, Cond, Covenant, Curse, Effect, PageDef, RuleMods, SealDef, Special, Timing, Var, WardenDef}};\nuse crate::ruleset::{{DeckDef, Numbers, RateDef, Ruleset}};\n\n/// The pack these tables come from.\npub const PACK: &str = {name:?};"
    );
    for (slot, file) in [(3u8, &v3), (4u8, &v4)] {
        ruleset(&mut code, slot, file, &shared)?;
    }
    let _ = writeln!(
        code,
        "\n/// The ruleset a tape's version names.\npub fn ruleset(version: u8) -> Option<&'static Ruleset> {{\n    match version {{\n        3 => Some(&RULES_V3),\n        4 => Some(&RULES_V4),\n        _ => None,\n    }}\n}}"
    );
    Ok(code)
}
