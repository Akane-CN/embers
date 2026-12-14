// Rule text, generated from the engine's defs (src/generated/defs.json) in English and Chinese.
//
// Every word of the defs vocabulary (engine/crates/embers-core/src/defs.rs) has a template here: a condition
// ("Each scoring Cog card" / "每张计分的「齿」牌"), an effect ("+16 Chips" / "+16 筹码"), an amount that grows with
// the run ("+2 Chips per card discarded this fight" / "本场每弃 1 张牌 +2 筹码"), the otherwise-branch, retriggers,
// upkeep, seals and warden rules. Names (suits, ranks, hand types) and the game's words (Chips, Mult, Embers, Stoke,
// fight) come from the skin, so a reskin renames them everywhere at once.
//
// The text is generated, not written by hand, so that it cannot drift from the rules: change a number in defs.rs,
// rebuild the engine, `npm run sync`, and every screen says the new number. A new vocabulary word needs a new
// template here (tests/skin.test.ts fails until it has one).

import type { Amount, Cond, Effect, PageDef, SealDef, VarId, WardenDef } from "./defs";
import type { Lang, Skin, T, TermKey } from "./skin";

type Ctx = { skin: Skin; lang: Lang };

const term = (c: Ctx, k: TermKey) => c.skin.terms[k][c.lang];
const embersWord = (c: Ctx, n: number) => term(c, n === 1 ? "ember" : "embers");
const zh = (c: Ctx) => c.lang === "zh";

/** ×Mult in hundredths as the player reads it: 115 → "1.15", 130 → "1.3", 200 → "2". */
export function hundredths(h: number): string {
  const whole = Math.floor(h / 100);
  const frac = h % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/** "A, B or C" / "A、B或C". */
function listOr(c: Ctx, items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  const head = items.slice(0, -1).join(zh(c) ? "、" : ", ");
  return `${head}${zh(c) ? "或" : " or "}${items[items.length - 1]}`;
}

const suitName = (c: Ctx, id: string) => c.skin.suits[id].name[c.lang];
const rankName = (c: Ctx, r: number) => (r <= 10 ? String(r) : c.skin.ranks[r].name[c.lang]);
const handName = (c: Ctx, id: string) => c.skin.hands[id][c.lang];

/** "per 3 Stokes so far this run" / "本局每累计燃烧 3 次". */
function per(c: Ctx, v: VarId, den: number): string {
  const one = den === 1;
  if (zh(c)) {
    switch (v) {
      case "stokes_total":
        return `本局每累计${term(c, "stoke")} ${den} 次`;
      case "discarded_this_fight":
        return `本场每弃 ${den} 张牌`;
      case "discards_left":
        return `本场每剩 ${den} 次弃牌`;
      case "embers_held":
        return `当前每持有 ${den} ${term(c, "embers")}`;
    }
  }
  const fight = term(c, "fight");
  switch (v) {
    case "stokes_total":
      return one ? `per ${term(c, "stoke")} so far this run` : `per ${den} ${term(c, "stokes")} so far this run`;
    case "discarded_this_fight":
      return one ? `per card discarded this ${fight}` : `per ${den} cards discarded this ${fight}`;
    case "discards_left":
      return one ? `per discard left this ${fight}` : `per ${den} discards left this ${fight}`;
    case "embers_held":
      return one ? `per ${term(c, "ember")} you hold` : `per ${den} ${term(c, "embers")} you hold`;
  }
}

/** "+16 Chips"; "+1 Mult, plus +1 Mult per 3 Stokes so far this run"; "本场每弃 1 张牌 +2 筹码". */
function amount(c: Ctx, a: Amount, unitKey: TermKey): string {
  const unit = term(c, unitKey);
  if (!a.per) return `+${a.base} ${unit}`;
  const step = `+${a.per.num} ${unit}`;
  const p = per(c, a.per.var, a.per.den);
  if (zh(c)) return a.base > 0 ? `+${a.base} ${unit}；${p}再 ${step}` : `${p} ${step}`;
  return a.base > 0 ? `+${a.base} ${unit}, plus ${step} ${p}` : `${step} ${p}`;
}

function effect(c: Ctx, e: Effect): string {
  switch (e.kind) {
    case "chips":
      return amount(c, e.amount, "chips");
    case "mult":
      return amount(c, e.amount, "mult");
    case "times":
      return `×${hundredths(e.hundredths)} ${term(c, "mult")}`;
  }
}

const effects = (c: Ctx, es: Effect[]) => es.map((e) => effect(c, e)).join(zh(c) ? "、" : ", ");

/** Who or when a page's condition picks: "Each scoring Cog card", "Two pair or Full house", "打出 5 张牌时". */
function condLead(c: Ctx, timing: PageDef["timing"], cond: Cond): string {
  const z = zh(c);
  if (timing === "scoring_card") {
    switch (cond.kind) {
      case "always":
        return z ? "每张计分牌" : "Each scoring card";
      case "suit":
        return z ? `每张计分的「${suitName(c, cond.suit)}」牌` : `Each scoring ${suitName(c, cond.suit)} card`;
      case "rank_in": {
        const r = listOr(c, cond.ranks.map((x) => rankName(c, x)));
        return z ? `每张计分的${r}` : `Each scoring ${r}`;
      }
      case "hand_in": {
        const h = listOr(c, cond.hands.map((x) => handName(c, x)));
        return z ? `${h}中的每张计分牌` : `Each scoring card in a ${h}`;
      }
      case "cards_played":
        return z ? `打出 ${cond.n} 张牌时，每张计分牌` : `Each scoring card, when ${cond.n} ${cond.n === 1 ? "card is" : "cards are"} played`;
    }
  }
  switch (cond.kind) {
    case "hand_in":
      return listOr(c, cond.hands.map((x) => handName(c, x)));
    case "cards_played":
      return z ? `打出 ${cond.n} 张牌时` : `When ${cond.n} ${cond.n === 1 ? "card is" : "cards are"} played`;
    default:
      return "";
  }
}

/** The otherwise-branch's lead: "any other hand" / "其他牌型". */
function otherLead(c: Ctx, timing: PageDef["timing"], cond: Cond): string {
  const z = zh(c);
  switch (cond.kind) {
    case "hand_in":
      if (timing === "scoring_card") return z ? "其他牌型中的每张计分牌" : "each scoring card in any other hand";
      return z ? "其他牌型" : "any other hand";
    case "suit":
    case "rank_in":
      return z ? "其他每张计分牌" : "each other scoring card";
    default:
      return z ? "否则" : "otherwise";
  }
}

/** Joins a rule's parts: capitalized in English; in Chinese, with a space between a number and a character. */
const join = (c: Ctx, parts: string[]) => {
  const s = parts.filter(Boolean).join(zh(c) ? "；" : "; ");
  return zh(c) ? s.replace(/([\u4e00-\u9fff])(\d)/g, "$1 $2").replace(/(\d)([\u4e00-\u9fff])/g, "$1 $2") : s.charAt(0).toUpperCase() + s.slice(1);
};
const colon = (c: Ctx) => (zh(c) ? "：" : ": ");
const none = (c: Ctx) => (zh(c) ? "无效果" : "No effect");

/** A page's rules, generated from its def. */
export function pageRule(skin: Skin, p: PageDef, lang: Lang): string {
  const c = { skin, lang };
  const parts: string[] = [];
  const then = effects(c, p.then);
  const other = effects(c, p.otherwise);
  const cardCond = p.cond.kind === "suit" || p.cond.kind === "rank_in";
  if (p.timing === "play" && cardCond) {
    // A card condition on a play-timed page has no card to look at: it never holds (run.rs).
    parts.push(other);
  } else if (p.cond.kind === "always") {
    parts.push(then && p.timing === "scoring_card" ? condLead(c, p.timing, p.cond) + colon(c) + then : then);
  } else if (then || other) {
    parts.push(condLead(c, p.timing, p.cond) + colon(c) + (then || none(c)));
    if (other) parts.push(otherLead(c, p.timing, p.cond) + colon(c) + other);
  }
  const n = p.retrigger_first;
  if (n > 0) parts.push(zh(c) ? `第一张计分牌额外触发 ${n} 次` : `the first scoring card scores ${n} extra ${n === 1 ? "time" : "times"}`);
  if (p.upkeep > 0)
    parts.push(zh(c) ? `每场${term(c, "fight")}开始时支付 ${p.upkeep} ${term(c, "embers")}` : `pay ${p.upkeep} ${embersWord(c, p.upkeep)} at the start of every ${term(c, "fight")}`);
  return parts.some(Boolean) ? join(c, parts) : none(c);
}

/** A page's rules as the game shows them: the skin's own wording if it has one, else generated. */
export function pageText(skin: Skin, p: PageDef): T {
  return skin.pages[p.code]?.rules ?? { en: pageRule(skin, p, "en"), zh: pageRule(skin, p, "zh") };
}

/** A seal's rules: "+4 Mult when scored" / "计分时 +4 倍率". */
export function sealRule(skin: Skin, s: SealDef, lang: Lang): string {
  const c = { skin, lang };
  const z = zh(c);
  const parts: string[] = [];
  if (s.on_score.length) parts.push(z ? `计分时 ${effects(c, s.on_score)}` : `${effects(c, s.on_score)} when scored`);
  if (s.shatter_one_in > 0) parts.push(z ? `出牌后有 1/${s.shatter_one_in} 概率碎裂` : `1 in ${s.shatter_one_in} chance to shatter after the play`);
  const h = s.held_at_fight_end;
  if (h > 0) parts.push(z ? `本场结束时仍在手牌中 +${h} ${term(c, "embers")}` : `+${h} ${embersWord(c, h)} if still in hand when the ${term(c, "fight")} ends`);
  return parts.length ? join(c, parts) : none(c);
}

/** A seal's name and rules in one line: "Ember Seal: +4 Mult when scored". */
export function sealText(skin: Skin, s: SealDef): T {
  const name = skin.seals[s.code].name;
  return { en: `${name.en}: ${sealRule(skin, s, "en")}`, zh: `${name.zh}：${sealRule(skin, s, "zh")}` };
}

// Warden rules are kept short: the board shows them in a narrow column beside the collector.

/** A warden's rule: "Stone cards score 0 Chips of their own" / "「碑」牌本身的筹码记为 0". */
export function wardenRule(skin: Skin, w: WardenDef | undefined, lang: Lang): string {
  const c = { skin, lang };
  const z = zh(c);
  const parts: string[] = [];
  if (w?.blank_suit)
    parts.push(
      z
        ? `「${suitName(c, w.blank_suit)}」牌本身的${term(c, "chips")}记为 0`
        : `${suitName(c, w.blank_suit)} cards score 0 ${term(c, "chips")} of their own`,
    );
  if (w?.discard_rightmost_after_play) parts.push(z ? "每次出牌后，最右边的手牌被弃掉" : "after each play, your rightmost card is discarded");
  if (w?.exact_play) parts.push(z ? `每次必须打出 ${w.exact_play} 张牌` : `every play must be ${w.exact_play} cards`);
  if (w?.stoke_surcharge)
    parts.push(z ? `每次${term(c, "stoke")}多花 ${w.stoke_surcharge} ${term(c, "embers")}` : `each ${term(c, "stoke")} costs ${w.stoke_surcharge} more ${embersWord(c, w.stoke_surcharge)}`);
  return parts.length ? join(c, parts) : z ? "无特殊规则" : "No special rule";
}

// The numbers a rule states, for checking hand-worded rules (and the generated text) against the defs.

/** Every number in a text: "×1.15 Mult; 1 in 4" → ["1.15", "1", "4"]. */
export function numbersIn(text: string): string[] {
  return [...new Set(text.match(/\d+(?:\.\d+)?/g) ?? [])];
}

function effectNumbers(es: Effect[], out: string[], may: string[]) {
  for (const e of es) {
    if (e.kind === "times") out.push(hundredths(e.hundredths));
    else if (!e.amount.per) out.push(String(e.amount.base));
    else {
      if (e.amount.base > 0) out.push(String(e.amount.base));
      out.push(String(e.amount.per.num));
      (e.amount.per.den === 1 ? may : out).push(String(e.amount.per.den));
    }
  }
}

type Nums = { need: string[]; may: string[] };
const uniq = (xs: string[]) => [...new Set(xs)];

function pageNumbers(p: PageDef): Nums {
  const need: string[] = [];
  const may: string[] = ["1"];
  // Only the branches that can act: an "always" page never takes its otherwise-branch, and a card condition on a
  // play-timed page never holds (run.rs).
  const never = p.timing === "play" && (p.cond.kind === "suit" || p.cond.kind === "rank_in");
  if (!never) effectNumbers(p.then, need, may);
  if (p.cond.kind !== "always") effectNumbers(p.otherwise, need, may);
  if (p.cond.kind === "cards_played") need.push(String(p.cond.n));
  if (p.cond.kind === "rank_in" && !never) for (const r of p.cond.ranks) if (r <= 10) need.push(String(r));
  if (p.retrigger_first > 0) need.push(String(p.retrigger_first));
  if (p.upkeep > 0) need.push(String(p.upkeep));
  return { need: uniq(need), may: uniq(may) };
}

/** The numbers a page's rules must state. */
export const requiredNumbers = (p: PageDef) => pageNumbers(p).need;
/** Numbers a page's rules may state besides those (a "1" in "per 1 card"). */
export const optionalNumbers = (p: PageDef) => pageNumbers(p).may;

export function sealNumbers(s: SealDef): Nums {
  const need: string[] = [];
  const may: string[] = ["1"];
  effectNumbers(s.on_score, need, may);
  if (s.shatter_one_in > 0) need.push(String(s.shatter_one_in));
  if (s.held_at_fight_end > 0) need.push(String(s.held_at_fight_end));
  return { need: uniq(need), may };
}

export function wardenNumbers(w: WardenDef): Nums {
  const need: string[] = [];
  if (w.exact_play) need.push(String(w.exact_play));
  if (w.stoke_surcharge) need.push(String(w.stoke_surcharge));
  return { need: uniq(need), may: w.blank_suit ? ["0"] : [] };
}
