// Names, texts and sprite keys for everything the engine refers to by number: the skin (src/skin/, names and art)
// combined with the engine's defs (src/generated/defs.json, what things do) and the rule text generated from them
// (src/ruletext.ts). To rename or redraw something, edit the skin, not this file (docs/RESKIN.md).

import { DEFS, type Rarity, type WardenDef } from "./defs";
import { pageRule, pageText, sealText, wardenRule } from "./ruletext";
import { SKIN, validateSkin, type Lang, type T } from "./skin";

export type { Lang, Rarity, T };

// While working on a skin (npm run dev), say what it is missing; tests/skin.test.ts fails on the same.
if (import.meta.env.DEV) {
  const errors = validateSkin(SKIN, DEFS, (code, lang) => pageRule(SKIN, DEFS.pages.find((p) => p.code === code)!, lang));
  if (errors.length) console.error(`skin "${import.meta.env.VITE_SKIN || "default"}":\n${errors.join("\n")}`);
}

/** Suit number → id ("star", "cog", …). */
export const SUITS = DEFS.suits;
export const SUIT_NAMES: T[] = SUITS.map((s) => SKIN.suits[s].name);
export const SUIT_COLOR: string[] = SUITS.map((s) => SKIN.suits[s].color);

export function rankKey(rank: number): string {
  return rank <= 10 ? String(rank) : SKIN.ranks[rank].art;
}
export function rankLabel(rank: number, lang: Lang): string {
  return rank <= 10 ? String(rank) : SKIN.ranks[rank].name[lang];
}
export const cardKey = (suit: number, rank: number) => SKIN.cardArt.replace("{suit}", SKIN.suits[SUITS[suit]].art).replace("{rank}", rankKey(rank));

/** By seal number (0 is no seal): the atlas key of the mark on a card, and of the 16 px icon. */
export const SEAL_SPRITES: string[] = ["", ...DEFS.seals.map((s) => SKIN.seals[s.code].sprite)];
export const SEAL_ICONS: string[] = ["", ...DEFS.seals.map((s) => SKIN.seals[s.code].icon)];
/** By seal number: "Ember Seal: +4 Mult when scored". */
export const SEALS: T[] = [{ en: "", zh: "" }, ...DEFS.seals.map((s) => sealText(SKIN, s))];

export const HAND_TYPES: Record<string, T> = Object.fromEntries(DEFS.hands.map((h) => [h, SKIN.hands[h]]));
export const HAND_ORDER: string[] = DEFS.hands;

export type PageInfo = { key: string; art: string; name: T; text: T; flavour?: T; rarity: Rarity; ledger: boolean; price: number };

// Ids 0–5 are Ledger cards (on-chain), 6–13 Borrowed pages.
export const PAGES: PageInfo[] = DEFS.pages.map((p) => {
  const s = SKIN.pages[p.code];
  return { key: s.sprite, art: s.art, name: s.name, text: pageText(SKIN, p), flavour: s.flavour, rarity: p.rarity, ledger: p.ledger, price: p.price };
});

export type ArcanaInfo = { key: string; name: T; text: T; price: number; target: "hand_type" | "cards_suit" | "cards2" | "card1" | "none"; inFightOnly: boolean };
/** What each arcana asks the player for, and whether it can be used outside a fight: rules, not skin. */
const ARCANA_USE: Pick<ArcanaInfo, "target" | "inFightOnly">[] = [
  { target: "hand_type", inFightOnly: false },
  { target: "cards_suit", inFightOnly: true },
  { target: "cards2", inFightOnly: true },
  { target: "card1", inFightOnly: true },
  { target: "card1", inFightOnly: true },
  { target: "none", inFightOnly: false },
];
export const ARCANA: ArcanaInfo[] = DEFS.arcana.map((a) => {
  const s = SKIN.arcana[a.code];
  return { key: s.sprite, name: s.name, text: s.text, price: a.price, ...ARCANA_USE[a.id] };
});

export type CollectorInfo = { key: string; name: T; rule: T };
const collectorInfo = (id: string, warden?: WardenDef): CollectorInfo => ({
  key: SKIN.collectors[id].sprite,
  name: SKIN.collectors[id].name,
  rule: { en: wardenRule(SKIN, warden, "en"), zh: wardenRule(SKIN, warden, "zh") },
});
export const COLLECTORS: Record<string, CollectorInfo> = {
  minor: collectorInfo("minor"),
  major: collectorInfo("major"),
  ...Object.fromEntries(DEFS.wardens.map((w) => [`warden${w.id}`, collectorInfo(`warden${w.id}`, w)])),
};
export const collectorId = (kind: string, warden: number) => (kind === "warden" ? `warden${warden}` : kind);

export const NIGHT_NAMES: T[] = SKIN.nights;

export const tr = (t: T, lang: Lang) => t[lang];
