// Cosmetics: items that change how the table looks and nothing else. The operator issues each as
// a token of its own and sells it for EMB; the page applies what the wallet holds and the player
// equips. No cosmetic touches the rules, the tape or what a run earns.

export type CosmeticKind = "ember" | "table" | "frame" | "cards";

export type Cosmetic = {
  id: number;
  kind: CosmeticKind;
  name: { zh: string; en: string };
  /** The swatch; the table background is tinted with it; cards get a frame of it. */
  color: number;
  /** Ember effects: the hue rotation, in degrees, that turns the orange embers into this colour. */
  hue?: number;
  /** In whole EMB, the shop's price. */
  price: number;
  /** Card sets (the 4.6 page's card atelier, client/skins.js): which set the token unlocks. */
  skin?: number;
};

export const COSMETICS: Cosmetic[] = [
  { id: 0, kind: "ember", name: { zh: "冷焰", en: "Cold flame" }, color: 0x7fb8ff, hue: 175, price: 300 },
  { id: 1, kind: "ember", name: { zh: "幽绿磷火", en: "Wisp green" }, color: 0x8fe3a0, hue: 95, price: 300 },
  { id: 2, kind: "ember", name: { zh: "紫焰", en: "Violet flame" }, color: 0xc39bff, hue: 235, price: 300 },
  { id: 3, kind: "ember", name: { zh: "鎏金余烬", en: "Gilded embers" }, color: 0xffe08a, hue: 15, price: 500 },
  { id: 4, kind: "table", name: { zh: "霜夜", en: "Frost night" }, color: 0x9ec8ff, price: 400 },
  { id: 5, kind: "table", name: { zh: "血月", en: "Blood moon" }, color: 0xff9a8a, price: 400 },
  { id: 6, kind: "frame", name: { zh: "金边牌框", en: "Gilt card frame" }, color: 0xd9b45a, price: 200 },
  { id: 7, kind: "frame", name: { zh: "黑曜牌框", en: "Obsidian card frame" }, color: 0x6a5a8f, price: 200 },
  // The 4.6 page's card sets (its atelier); set 0, Ashen Cathedral, is everyone's.
  { id: 8, kind: "cards", skin: 1, name: { zh: "花庭绘卷", en: "Garden Court" }, color: 0xe9b87a, price: 480 },
  { id: 9, kind: "cards", skin: 2, name: { zh: "星轨仪", en: "Orrery" }, color: 0x7fa8ff, price: 420 },
  { id: 10, kind: "cards", skin: 3, name: { zh: "蚀夜绘卷", en: "Eclipse Ink" }, color: 0x2b2833, price: 580 },
  { id: 11, kind: "cards", skin: 4, name: { zh: "鎏金圣银", en: "Gilded Silver" }, color: 0xf3d598, price: 720 },
];

export const KIND_NAMES: Record<CosmeticKind, { zh: string; en: string }> = {
  ember: { zh: "余烬特效", en: "Ember effect" },
  table: { zh: "牌桌", en: "Table" },
  frame: { zh: "牌框", en: "Card frame" },
  cards: { zh: "卡面套装", en: "Card set" },
};

/** What is equipped, by kind: a cosmetic id, or nothing. */
export type Equipped = Partial<Record<CosmeticKind, number>>;

export const equippedOf = (e: Equipped | undefined, kind: CosmeticKind) => {
  const id = e?.[kind];
  return id === undefined ? undefined : COSMETICS.find((c) => c.id === id && c.kind === kind);
};
