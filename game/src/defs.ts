// What every page, seal and warden does, as the engine defines it (engine/crates/embers-core/src/defs.rs).
// src/generated/defs.json is the engine's `emb_defs()` output, written by `npm run sync` from public/embers.wasm;
// do not edit it by hand. Rule text is generated from it (ruletext.ts); names and art come from the skin (skin/).

import data from "./generated/defs.json";

export type SuitId = string;
export type HandId = string;
export type VarId = "stokes_total" | "discarded_this_fight" | "discards_left" | "embers_held";

/** base + var × num ÷ den (rounded down), or just base. */
export type Amount = { base: number; per: { var: VarId; num: number; den: number } | null };

export type Effect = { kind: "chips"; amount: Amount } | { kind: "mult"; amount: Amount } | { kind: "times"; hundredths: number };

export type Cond =
  | { kind: "always" }
  | { kind: "suit"; suit: SuitId }
  | { kind: "rank_in"; ranks: number[] }
  | { kind: "hand_in"; hands: HandId[] }
  | { kind: "cards_played"; n: number };

export type Rarity = "common" | "rare" | "legendary";

export type PageDef = {
  id: number;
  /** L1–L6 (Ledger cards), B1–B8 (Borrowed pages): the key of the page in a skin. */
  code: string;
  ledger: boolean;
  rarity: Rarity;
  /** In Embers at the Midnight Auction; 0 for Ledger cards (never sold in a run). */
  price: number;
  timing: "scoring_card" | "play";
  cond: Cond;
  then: Effect[];
  otherwise: Effect[];
  retrigger_first: number;
  upkeep: number;
};

export type SealDef = { id: number; code: string; on_score: Effect[]; shatter_one_in: number; held_at_fight_end: number };

export type WardenDef = { id: number; blank_suit: SuitId | null; discard_rightmost_after_play: boolean; exact_play: number | null; stoke_surcharge: number };

export type ArcanaDef = { id: number; code: string; price: number };

export type Defs = {
  rules_version: number;
  /** Suit number → id. */
  suits: SuitId[];
  /** Hand type number → id. */
  hands: HandId[];
  /** By page id. */
  pages: PageDef[];
  /** Seals 1–4 (0 is no seal). */
  seals: SealDef[];
  /** By warden number (collector "warden0" is wardens[0]). */
  wardens: WardenDef[];
  arcana: ArcanaDef[];
};

export const DEFS = data as Defs;
