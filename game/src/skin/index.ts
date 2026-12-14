// The skin: everything a reskin changes and nothing a rules change changes. Names (EN and zh), optional flavour
// text, rarity labels, suit names and colours, rank labels, hand-type names, collector, warden and night names,
// arcana names and texts, the words the rule text uses (Chips, Mult, Embers…), sprite keys and sound files.
//
// What a page, seal or warden does is not here: it comes from the engine (src/generated/defs.json) and its rule
// text is generated (src/ruletext.ts). A skin may still word one page's rules itself (`rules`), but it must state
// the same numbers as the defs (validateSkin checks it; tests/skin.test.ts runs it on every skin).
//
// Skins are the JSON files in this folder. A skin may `extend` another and give only what it changes: objects are
// merged key by key, anything else (a string, a list such as `nights`) replaces the whole value. The game uses
// the skin named by VITE_SKIN at build time (default: "default"). See docs/RESKIN.md.

import type { Defs, Rarity } from "../defs";
import { requiredNumbers, numbersIn, optionalNumbers } from "../ruletext";

export type Lang = "en" | "zh";
export type T = { en: string; zh: string };

/** The game's sound events; a skin maps each to a file under public/. */
export const SOUND_EVENTS = ["select", "deselect", "deal", "chip", "mult", "settle", "stoke", "coin", "error", "clear", "scrape", "extinguish", "shatter", "page"] as const;
export type SoundEvent = (typeof SOUND_EVENTS)[number];

/** Words the generated rule text uses. EN has singular and plural where it needs them. */
export const TERM_KEYS = ["chips", "mult", "ember", "embers", "stoke", "stokes", "fight"] as const;
export type TermKey = (typeof TERM_KEYS)[number];

export type PageSkin = {
  name: T;
  /** Optional flavour text, shown under the rules. */
  flavour?: T;
  /** Optional hand-worded rules, in place of the generated text; must state the same numbers as the defs. */
  rules?: T;
  /** Atlas key of the small card (auction, codex). */
  sprite: string;
  /** Atlas key of the art (page slots, Ledger screen). */
  art: string;
};

export type Skin = {
  name: T;
  terms: Record<TermKey, T>;
  rarities: Record<Rarity, T>;
  /** By suit id (defs.suits): name, colour (#RRGGBB) and the {suit} part of card art keys. */
  suits: Record<string, { name: T; color: string; art: string }>;
  /** Face ranks 11–14 by number: label and the {rank} part of card art keys (2–10 are their number). */
  ranks: Record<string, { name: T; art: string }>;
  /** Atlas key of a card face, with {suit} and {rank} filled in from `suits[…].art` and `ranks[…].art`. */
  cardArt: string;
  /** By hand id (defs.hands). */
  hands: Record<string, T>;
  /** By page code (L1–L6, B1–B8). */
  pages: Record<string, PageSkin>;
  /** By seal code (defs.seals). */
  seals: Record<string, { name: T; sprite: string; icon: string }>;
  /** By arcana code (A1–A6). Arcana are actions, not defs, so their text is written here by hand. */
  arcana: Record<string, { name: T; text: T; sprite: string }>;
  /** By collector id: minor, major, warden0–warden2. A warden's rule text is generated from its def. */
  collectors: Record<string, { name: T; sprite: string }>;
  /** Night 1–3. */
  nights: T[];
  /** Sound file (under public/) by sound event. */
  sounds: Record<SoundEvent, string>;
};

/** A skin file: a whole skin, or the changes to the one it extends. */
export type SkinFile = { extends?: string } & DeepPartial<Skin>;
type DeepPartial<X> = X extends string | number | boolean | unknown[] ? X : { [K in keyof X]?: DeepPartial<X[K]> };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function merge(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = merge(base[k], v);
  return out;
}

const FILES = import.meta.glob<SkinFile>("./*.json", { eager: true, import: "default" });

/** The names of the skins in this folder. */
export const SKIN_NAMES = Object.keys(FILES).map((f) => f.replace(/^\.\/(.*)\.json$/, "$1"));

/** Resolves a skin file and what it extends into a whole skin. */
export function resolveSkin(file: SkinFile, files: Record<string, SkinFile> = byName(), seen: string[] = []): Skin {
  const { extends: parent, ...own } = file;
  if (!parent) return own as Skin;
  if (seen.includes(parent)) throw new Error(`skin: extends loops through "${parent}"`);
  const base = files[parent];
  if (!base) throw new Error(`skin: extends unknown skin "${parent}"`);
  return merge(resolveSkin(base, files, [...seen, parent]), own) as Skin;
}

function byName(): Record<string, SkinFile> {
  return Object.fromEntries(Object.entries(FILES).map(([f, s]) => [f.replace(/^\.\/(.*)\.json$/, "$1"), s]));
}

/** A skin from this folder, by name. */
export function loadSkin(name: string): Skin {
  const file = byName()[name];
  if (!file) throw new Error(`skin: no skin "${name}" (have: ${SKIN_NAMES.join(", ")})`);
  return resolveSkin(file);
}

/**
 * Everything wrong with a skin for these defs: a missing name or key, a bad colour, or a hand-worded rule that
 * does not state the defs' numbers. Empty when the skin is complete.
 */
export function validateSkin(skin: Skin, defs: Defs, ruleText: (code: string, lang: Lang) => string): string[] {
  const errors: string[] = [];
  const t = (x: unknown, where: string) => {
    if (!isObject(x) || typeof x.en !== "string" || typeof x.zh !== "string" || !x.en.trim() || !x.zh.trim()) errors.push(`${where}: needs non-empty "en" and "zh"`);
  };
  const key = (x: unknown, where: string) => {
    if (typeof x !== "string" || !x) errors.push(`${where}: needs a key`);
  };
  t(skin.name, "name");
  for (const k of TERM_KEYS) t(skin.terms?.[k], `terms.${k}`);
  for (const r of ["common", "rare", "legendary"] as const) t(skin.rarities?.[r], `rarities.${r}`);
  for (const s of defs.suits) {
    const x = skin.suits?.[s];
    t(x?.name, `suits.${s}.name`);
    if (!/^#[0-9a-fA-F]{6}$/.test(x?.color ?? "")) errors.push(`suits.${s}.color: needs #RRGGBB`);
    key(x?.art, `suits.${s}.art`);
  }
  for (const r of [11, 12, 13, 14]) {
    t(skin.ranks?.[r]?.name, `ranks.${r}.name`);
    key(skin.ranks?.[r]?.art, `ranks.${r}.art`);
  }
  if (!skin.cardArt?.includes("{suit}") || !skin.cardArt.includes("{rank}")) errors.push("cardArt: needs {suit} and {rank}");
  for (const h of defs.hands) t(skin.hands?.[h], `hands.${h}`);
  for (const p of defs.pages) {
    const x = skin.pages?.[p.code];
    t(x?.name, `pages.${p.code}.name`);
    key(x?.sprite, `pages.${p.code}.sprite`);
    key(x?.art, `pages.${p.code}.art`);
    if (x?.flavour !== undefined) t(x.flavour, `pages.${p.code}.flavour`);
    if (x?.rules !== undefined) {
      t(x.rules, `pages.${p.code}.rules`);
      const need = requiredNumbers(p);
      const may = new Set([...need, ...optionalNumbers(p)]);
      for (const lang of ["en", "zh"] as const) {
        const said = numbersIn(x.rules?.[lang] ?? "");
        const missing = need.filter((n) => !said.includes(n));
        const extra = said.filter((n) => !may.has(n));
        if (missing.length || extra.length)
          errors.push(`pages.${p.code}.rules.${lang}: must state the numbers of the defs (${need.join(", ")})${missing.length ? `; missing ${missing.join(", ")}` : ""}${extra.length ? `; not in the defs: ${extra.join(", ")}` : ""} — generated: "${ruleText(p.code, lang)}"`);
      }
    }
  }
  for (const s of defs.seals) {
    const x = skin.seals?.[s.code];
    t(x?.name, `seals.${s.code}.name`);
    key(x?.sprite, `seals.${s.code}.sprite`);
    key(x?.icon, `seals.${s.code}.icon`);
  }
  for (const a of defs.arcana) {
    const x = skin.arcana?.[a.code];
    t(x?.name, `arcana.${a.code}.name`);
    t(x?.text, `arcana.${a.code}.text`);
    key(x?.sprite, `arcana.${a.code}.sprite`);
  }
  for (const c of ["minor", "major", ...defs.wardens.map((w) => `warden${w.id}`)]) {
    t(skin.collectors?.[c]?.name, `collectors.${c}.name`);
    key(skin.collectors?.[c]?.sprite, `collectors.${c}.sprite`);
  }
  if (!Array.isArray(skin.nights) || skin.nights.length !== 3) errors.push("nights: needs 3 entries");
  else skin.nights.forEach((n, i) => t(n, `nights.${i}`));
  for (const s of SOUND_EVENTS) key(skin.sounds?.[s], `sounds.${s}`);
  return errors;
}

/** The skin this build uses (VITE_SKIN, default "default"). */
export const SKIN: Skin = loadSkin(import.meta.env.VITE_SKIN || "default");
