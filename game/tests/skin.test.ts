// The reskin kit (docs/RESKIN.md): skins name and draw things, the engine's defs say what they do, and the rule
// text is generated from the defs. These check that every skin is complete, that the generated text states every
// number of the rules, that hand-worded rules in a skin still state the same numbers, and that the default skin
// says what the hand-written texts said before the kit.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ARCANA, COLLECTORS, HAND_TYPES, PAGES, SEALS, SUIT_COLOR, SUIT_NAMES, cardKey } from "../src/content";
import { DEFS, type Amount, type Defs, type PageDef, type SealDef, type WardenDef } from "../src/defs";
import { Engine } from "../src/engine";
import { numbersIn, pageRule, pageText, requiredNumbers, optionalNumbers, sealNumbers, sealRule, wardenNumbers, wardenRule } from "../src/ruletext";
import { SKIN, SKIN_NAMES, loadSkin, resolveSkin, validateSkin, type Lang, type Skin } from "../src/skin";

const LANGS: Lang[] = ["en", "zh"];
const wasm = readFileSync(new URL("../public/embers.wasm", import.meta.url));
const atlas = new Set(Object.keys((JSON.parse(readFileSync(new URL("../public/atlas.json", import.meta.url), "utf8")) as { frames: Record<string, unknown> }).frames));
const ruleOf = (skin: Skin) => (code: string, lang: Lang) => pageRule(skin, DEFS.pages.find((p) => p.code === code)!, lang);

/** The texts content.ts held before the kit, written by hand (game/src/content.ts at rules v0.3). */
const BEFORE = {
  pages: [
    { en: "Straight, Flush or Straight flush: +12 Mult; any other hand: +1 Mult", zh: "顺子、同印或同印顺：+12 倍率；其他牌型：+1 倍率" },
    { en: "Each scoring Cog card: +16 Chips", zh: "每张计分的「齿」牌：+16 筹码" },
    { en: "+1 Mult, plus +1 Mult per 3 Stokes so far this run", zh: "+1 倍率；本局每累计燃烧 3 次再 +1 倍率" },
    { en: "+2 Chips per card discarded this fight", zh: "本场每弃掉 1 张牌：+2 筹码" },
    { en: "The first scoring card scores twice", zh: "第一张计分牌额外触发 1 次" },
    { en: "×2 Mult; pay 2 Embers at the start of every fight", zh: "×2 倍率；每场讨债开始时支付 2 余烬" },
    { en: "+3 Mult", zh: "+3 倍率" },
    { en: "Two pair or Full house: +30 Chips", zh: "两对或葫芦：+30 筹码" },
    { en: "+2 Mult per discard left this fight", zh: "本场每剩 1 次弃牌：+2 倍率" },
    { en: "Each scoring Star card: +3 Mult", zh: "每张计分的「星」牌：+3 倍率" },
    { en: "Each scoring Candle card: ×1.15 Mult", zh: "每张计分的「烛」牌：×1.15 倍率" },
    { en: "Each scoring Bishop or King: +15 Chips, +2 Mult", zh: "每张计分的主教或君主：+15 筹码、+2 倍率" },
    { en: "When 5 cards are played: ×1.3 Mult", zh: "打出 5 张牌时：×1.3 倍率" },
    { en: "+1 Mult per 8 Embers you hold", zh: "当前每持有 8 余烬：+1 倍率" },
  ],
  names: ["Star Chart Fragment", "Brass Gear", "Vigil Candle", "Ledger of the Dead", "Mirrored Contract", "The Nameless Leaf", "Soot-Stained Folio", "Railway Timetable", "Pawn Ticket", "Fog City Star Chart", "Candle Tears", "Clockwork Eye", "Graveyard Bell", "Midnight Deed"],
  prices: [0, 0, 0, 0, 0, 0, 5, 5, 5, 6, 7, 7, 7, 8],
  rarities: ["common", "common", "common", "rare", "rare", "legendary", "common", "common", "common", "common", "rare", "rare", "rare", "rare"],
  seals: [
    { en: "Ember Seal: +4 Mult when scored", zh: "余烬印：计分时 +4 倍率" },
    { en: "Copper Seal: +30 Chips when scored", zh: "铜铸印：计分时 +30 筹码" },
    { en: "Glass Seal: ×1.5 Mult when scored; 1 in 4 shatters", zh: "玻璃印：计分时 ×1.5 倍率；1/4 概率碎裂" },
    { en: "Wax Seal: +1 Ember if still in hand when the fight ends", zh: "蜡封：本场结束时仍在手牌中 +1 余烬" },
  ],
  wardens: [
    { en: "Stone cards score 0 Chips", zh: "「碑」牌计分时筹码为 0" },
    { en: "After each play, your rightmost card is discarded", zh: "每次出牌后，最右边的手牌被弃掉" },
    { en: "Every play must be 5 cards; Stoke costs 1 more", zh: "每次必须打出 5 张；燃烧费用 +1" },
  ],
};

const sorted = (xs: string[]) => [...xs].sort();

describe("the engine's defs", () => {
  it("src/generated/defs.json has every page, seal and warden (the engine's test checks it is current: cargo test -p embers-wasm)", () => {
    expect(DEFS.pages).toHaveLength(14);
    expect(DEFS.seals.length).toBeGreaterThanOrEqual(4);
    expect(DEFS.wardens).toHaveLength(3);
    expect(DEFS.rules_version).toBe(Engine.fromBytes(wasm).content().rules_version);
  });

  it("has every page, seal, warden and arcana the game shows", () => {
    expect(DEFS.pages.map((p) => p.id)).toEqual([...Array(14).keys()]);
    expect(DEFS.seals.map((s) => s.id)).toEqual([1, 2, 3, 4]);
    expect(DEFS.wardens.map((w) => w.id)).toEqual([0, 1, 2]);
    expect(DEFS.arcana.map((a) => a.id)).toEqual([...Array(6).keys()]);
    expect(Engine.fromBytes(wasm).content().collectors.filter((c) => c.startsWith("warden"))).toEqual(["warden0", "warden1", "warden2"]);
  });
});

describe("skins", () => {
  it("are found: default and the example", () => {
    expect(SKIN_NAMES).toContain("default");
    expect(SKIN_NAMES).toContain("example-renamed");
  });

  for (const name of SKIN_NAMES) {
    describe(name, () => {
      const skin = loadSkin(name);

      it("validates: every page, seal, warden, suit, hand and arcana has a name in both languages", () => {
        expect(validateSkin(skin, DEFS, ruleOf(skin))).toEqual([]);
        for (const p of DEFS.pages) for (const l of LANGS) expect(skin.pages[p.code].name[l].trim()).not.toBe("");
        for (const s of DEFS.seals) for (const l of LANGS) expect(skin.seals[s.code].name[l].trim()).not.toBe("");
        for (const w of DEFS.wardens) for (const l of LANGS) expect(skin.collectors[`warden${w.id}`].name[l].trim()).not.toBe("");
      });

      it("points at art that is in the atlas and sounds that are in public/", () => {
        const keys = [
          ...Object.values(skin.pages).flatMap((p) => [p.sprite, p.art]),
          ...Object.values(skin.seals).flatMap((s) => [s.sprite, s.icon]),
          ...Object.values(skin.arcana).map((a) => a.sprite),
          ...Object.values(skin.collectors).map((c) => c.sprite),
          ...Object.values(skin.suits).flatMap((s) => [2, 10, 11, 12, 13, 14].map((r) => skin.cardArt.replace("{suit}", s.art).replace("{rank}", r <= 10 ? String(r) : skin.ranks[r].art))),
        ];
        expect(keys.filter((k) => !atlas.has(k))).toEqual([]);
        expect(Object.values(skin.sounds).filter((f) => !existsSync(new URL(`../public/${f}`, import.meta.url)))).toEqual([]);
      });

      it("has rule text for every page, seal and warden, stating each number of its def", () => {
        const check = (text: string, need: string[], may: string[], what: string) => {
          expect(text.trim(), what).not.toBe("");
          expect(text, what).not.toMatch(/undefined|NaN|\{|\}/);
          const said = numbersIn(text);
          expect(need.filter((n) => !said.includes(n)), `${what}: "${text}" leaves out`).toEqual([]);
          expect(said.filter((n) => !need.includes(n) && !may.includes(n)), `${what}: "${text}" adds`).toEqual([]);
        };
        for (const l of LANGS) {
          for (const p of DEFS.pages) {
            check(pageRule(skin, p, l), requiredNumbers(p), optionalNumbers(p), `${p.code} generated ${l}`);
            check(pageText(skin, p)[l], requiredNumbers(p), optionalNumbers(p), `${p.code} shown ${l}`);
          }
          for (const s of DEFS.seals) check(sealRule(skin, s, l), sealNumbers(s).need, sealNumbers(s).may, `seal ${s.code} ${l}`);
          for (const w of DEFS.wardens) check(wardenRule(skin, w, l), wardenNumbers(w).need, wardenNumbers(w).may, `warden${w.id} ${l}`);
        }
      });

      it("uses its own suit names in the rule text", () => {
        const cog = DEFS.pages.find((p) => p.cond.kind === "suit" && p.cond.suit === "cog")!;
        expect(pageRule(skin, cog, "en")).toContain(skin.suits.cog.name.en);
        expect(pageRule(skin, cog, "zh")).toContain(`「${skin.suits.cog.name.zh}」`);
        expect(wardenRule(skin, DEFS.wardens[0], "en")).toContain(skin.suits.stone.name.en);
      });
    });
  }

  it("a hand-worded rule that states other numbers than the defs is refused", () => {
    const wrong = resolveSkin({ extends: "default", pages: { L2: { rules: { en: "Each scoring Cog card: +18 Chips", zh: "每张计分的「齿」牌：+16 筹码" } } } });
    const errors = validateSkin(wrong, DEFS, ruleOf(wrong));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/pages\.L2\.rules\.en.*missing 16.*not in the defs: 18/);
    const missing = resolveSkin({ extends: "default", pages: { B6: { name: { en: "Clockwork Eye", zh: "" } } }, suits: { cog: { color: "gold" } } });
    expect(validateSkin(missing, DEFS, ruleOf(missing))).toEqual(["suits.cog.color: needs #RRGGBB", 'pages.B6.name: needs non-empty "en" and "zh"']);
  });

  it("a skin that extends an unknown skin, or itself, is refused", () => {
    expect(() => resolveSkin({ extends: "nope" })).toThrow(/unknown skin/);
    expect(() => resolveSkin({ extends: "loop" }, { loop: { extends: "loop" } })).toThrow(/loops/);
  });
});

describe("the default skin and the generated text", () => {
  it("is the skin the game uses (VITE_SKIN unset)", () => {
    expect(SKIN).toEqual(loadSkin("default"));
  });

  it("keeps today's names, prices and rarities", () => {
    expect(PAGES.map((p) => p.name.en)).toEqual(BEFORE.names);
    expect(PAGES.map((p) => p.price)).toEqual(BEFORE.prices);
    expect(PAGES.map((p) => p.rarity)).toEqual(BEFORE.rarities);
    expect(PAGES.map((p) => p.ledger)).toEqual([true, true, true, true, true, true, false, false, false, false, false, false, false, false]);
    expect(ARCANA.map((a) => a.price)).toEqual([3, 3, 3, 4, 4, 3]);
    expect(SUIT_NAMES.map((s) => s.zh)).toEqual(["星", "齿", "烛", "碑"]);
    expect(SUIT_COLOR).toEqual(["#78638F", "#BA9255", "#A83F42", "#568C7C"]);
    expect(HAND_TYPES.flush).toEqual({ en: "Flush", zh: "同印" });
    expect(cardKey(1, 12)).toBe("cards/cog-bishop.png");
    expect(cardKey(3, 7)).toBe("cards/stone-7.png");
  });

  it("says word for word what the hand-written texts said, where those were already clear", () => {
    for (const code of ["L1", "L2", "L3", "L6", "B1", "B2", "B4", "B5", "B6", "B7"]) {
      const i = DEFS.pages.findIndex((p) => p.code === code);
      expect(PAGES[i].text, code).toEqual(BEFORE.pages[i]);
    }
    for (const i of [3, 8, 13]) expect(PAGES[i].text.en).toBe(BEFORE.pages[i].en);
    expect(SEALS.slice(1).map((s) => s.zh).filter((_, i) => i !== 2)).toEqual(BEFORE.seals.map((s) => s.zh).filter((_, i) => i !== 2));
    expect(SEALS.slice(1).map((s) => s.en).filter((_, i) => i !== 2)).toEqual(BEFORE.seals.map((s) => s.en).filter((_, i) => i !== 2));
    expect(COLLECTORS.minor.rule).toEqual({ en: "No special rule", zh: "无特殊规则" });
    expect(COLLECTORS.warden1.rule).toEqual(BEFORE.wardens[1]);
  });

  it("states the same numbers as the hand-written texts everywhere else", () => {
    const same = (now: string, before: string) => expect(sorted(numbersIn(now).filter((n) => n !== "1")), `${now} vs ${before}`).toEqual(sorted(numbersIn(before).filter((n) => n !== "1")));
    PAGES.forEach((p, i) => LANGS.forEach((l) => same(p.text[l], BEFORE.pages[i][l])));
    SEALS.slice(1).forEach((s, i) => LANGS.forEach((l) => same(s[l], BEFORE.seals[i][l])));
    [0, 1, 2].forEach((w) => LANGS.forEach((l) => same(COLLECTORS[`warden${w}`].rule[l], BEFORE.wardens[w][l])));
    expect(PAGES[4].text).toEqual({ en: "The first scoring card scores 1 extra time", zh: "第一张计分牌额外触发 1 次" });
    expect(COLLECTORS.warden0.rule.en).toMatch(/^Stone cards score 0 Chips/);
    expect(COLLECTORS.warden2.rule.zh).toContain("每次必须打出 5 张");
  });
});

describe("the example skin", () => {
  const skin = loadSkin("example-renamed");
  const text = (code: string) => pageText(skin, DEFS.pages.find((p) => p.code === code)!);

  it("renames what it lists and keeps the rest from the default", () => {
    expect(skin.pages.L2.name.en).toBe("Servo Coupling");
    expect(skin.pages.L1.name).toEqual(SKIN.pages.L1.name);
    expect(skin.suits.cog).toEqual({ name: { en: "Servo", zh: "伺服" }, color: "#8FA3B8", art: "cog" });
    expect(skin.suits.star.color).toBe(SKIN.suits.star.color);
    expect(skin.pages.L2.flavour?.en).toMatch(/turns/);
  });

  it("generates rule text with its names, and uses its own wording where it has one", () => {
    expect(text("L2")).toEqual({ en: "Each scoring Servo card: +16 Chips", zh: "每张计分的「伺服」牌：+16 筹码" });
    expect(text("B5").en).toBe("Each scoring Plasma card: ×1.15 Mult");
    expect(text("L5")).toEqual(skin.pages.L5.rules);
    expect(wardenRule(skin, DEFS.wardens[0], "en")).toBe("Alloy cards score 0 Chips of their own");
  });
});

describe("rule text for every vocabulary word", () => {
  const mult = (base: number, per: Amount["per"] = null) => ({ kind: "mult" as const, amount: { base, per } });
  const page = (over: Partial<PageDef>): PageDef => ({ id: 99, code: "X1", ledger: false, rarity: "common", price: 1, timing: "play", cond: { kind: "always" }, then: [], otherwise: [], retrigger_first: 0, upkeep: 0, ...over });
  const vars = ["stokes_total", "discarded_this_fight", "discards_left", "embers_held"] as const;
  const conds: PageDef["cond"][] = [
    { kind: "always" },
    { kind: "suit", suit: "candle" },
    { kind: "rank_in", ranks: [2, 7, 14] },
    { kind: "hand_in", hands: ["pair"] },
    { kind: "cards_played", n: 4 },
  ];
  const synthetic: PageDef[] = [
    ...vars.flatMap((v) => [page({ then: [mult(0, { var: v, num: 3, den: 1 })] }), page({ then: [mult(2, { var: v, num: 3, den: 7 })] })]),
    ...conds.flatMap((cond) => (["play", "scoring_card"] as const).map((timing) => page({ timing, cond, then: [{ kind: "chips", amount: { base: 9, per: null } }], otherwise: [{ kind: "times", hundredths: 175 }] }))),
    page({ retrigger_first: 3, upkeep: 4 }),
    page({ upkeep: 1 }),
  ];

  for (const l of LANGS)
    it(`writes every condition, amount, retrigger and upkeep (${l})`, () => {
      for (const p of synthetic) {
        const s = pageRule(SKIN, p, l);
        expect(s, JSON.stringify(p)).not.toMatch(/undefined|NaN|^$/);
        // A card condition on a play-timed page never holds: only the otherwise-branch acts.
        if (p.timing === "play" && (p.cond.kind === "suit" || p.cond.kind === "rank_in")) expect(s).toBe(l === "en" ? "×1.75 Mult" : "×1.75 倍率");
        expect(numbersIn(s).filter((n) => !requiredNumbers(p).includes(n) && !optionalNumbers(p).includes(n)), s).toEqual([]);
        expect(requiredNumbers(p).filter((n) => !numbersIn(s).includes(n)), s).toEqual([]);
      }
      expect(pageRule(SKIN, synthetic[1], "en")).toBe("+2 Mult, plus +3 Mult per 7 Stokes so far this run");
      expect(pageRule(SKIN, synthetic[1], "zh")).toBe("+2 倍率；本局每累计燃烧 7 次再 +3 倍率");
      expect(pageRule(SKIN, page({ upkeep: 1 }), "en")).toBe("Pay 1 Ember at the start of every fight");
      expect(pageRule(SKIN, page({ retrigger_first: 3, upkeep: 4 }), "en")).toBe("The first scoring card scores 3 extra times; pay 4 Embers at the start of every fight");
    });

  it("says who a scoring-card page acts on, and the otherwise-branch", () => {
    const chips9 = [{ kind: "chips" as const, amount: { base: 9, per: null } }];
    const times = [{ kind: "times" as const, hundredths: 175 }];
    expect(pageRule(SKIN, page({ timing: "scoring_card", then: chips9 }), "en")).toBe("Each scoring card: +9 Chips");
    expect(pageRule(SKIN, page({ timing: "scoring_card", then: chips9 }), "zh")).toBe("每张计分牌：+9 筹码");
    const ranks = page({ timing: "scoring_card", cond: { kind: "rank_in", ranks: [2, 7, 14] }, then: chips9, otherwise: times });
    expect(pageRule(SKIN, ranks, "en")).toBe("Each scoring 2, 7 or Origin: +9 Chips; each other scoring card: ×1.75 Mult");
    expect(pageRule(SKIN, ranks, "zh")).toBe("每张计分的 2、7 或原火：+9 筹码；其他每张计分牌：×1.75 倍率");
    const played = page({ cond: { kind: "cards_played", n: 4 }, then: chips9, otherwise: times });
    expect(pageRule(SKIN, played, "en")).toBe("When 4 cards are played: +9 Chips; otherwise: ×1.75 Mult");
    expect(pageRule(SKIN, played, "zh")).toBe("打出 4 张牌时：+9 筹码；否则：×1.75 倍率");
  });

  it("writes seals and wardens with every field set", () => {
    const seal: SealDef = { id: 9, code: "x", on_score: [mult(2), { kind: "chips", amount: { base: 5, per: null } }], shatter_one_in: 6, held_at_fight_end: 3 };
    expect(sealRule(SKIN, seal, "en")).toBe("+2 Mult, +5 Chips when scored; 1 in 6 chance to shatter after the play; +3 Embers if still in hand when the fight ends");
    expect(sealRule(SKIN, seal, "zh")).toBe("计分时 +2 倍率、+5 筹码；出牌后有 1/6 概率碎裂；本场结束时仍在手牌中 +3 余烬");
    const warden: WardenDef = { id: 9, blank_suit: "star", discard_rightmost_after_play: true, exact_play: 3, stoke_surcharge: 2 };
    expect(wardenRule(SKIN, warden, "en")).toBe(
      "Star cards score 0 Chips of their own; after each play, your rightmost card is discarded; every play must be 3 cards; each Stoke costs 2 more Embers",
    );
    expect(wardenRule(SKIN, warden, "zh")).toBe("「星」牌本身的筹码记为 0；每次出牌后，最右边的手牌被弃掉；每次必须打出 3 张牌；每次燃烧多花 2 余烬");
  });

  it("covers every kind the defs use (a new word in defs.rs needs a template in ruletext.ts)", () => {
    const d: Defs = DEFS;
    const kinds = new Set([...d.pages.flatMap((p) => [p.cond.kind, ...p.then.map((e) => e.kind), ...p.otherwise.map((e) => e.kind)]), ...d.seals.flatMap((s) => s.on_score.map((e) => e.kind))]);
    for (const k of kinds) expect(["always", "suit", "rank_in", "hand_in", "cards_played", "chips", "mult", "times"]).toContain(k);
    const vs = new Set(d.pages.flatMap((p) => [...p.then, ...p.otherwise]).flatMap((e) => (e.kind !== "times" && e.amount.per ? [e.amount.per.var] : [])));
    for (const v of vs) expect(vars).toContain(v);
  });
});
