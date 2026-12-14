// The PixiJS battle board: 640×360 logical pixels, scaled with nearest-neighbour.
// It renders State snapshots and animates the engine's events; it never decides
// anything about the rules.

import gsap from "gsap";
import { Application, Assets, ColorMatrixFilter, Container, Graphics, Sprite, Text, TextureStyle, type Spritesheet, type Texture } from "pixi.js";
import { sfx } from "../audio";
import { ARCANA, COLLECTORS, HAND_TYPES, PAGES, SEAL_SPRITES, SEALS, cardKey, collectorId, rankLabel, SUIT_NAMES, type Lang } from "../content";
import type { CardView as CardData, GameEvent, State } from "../engine";
import { act, discard, play, toggleSelect, type Board } from "../game";
import { t } from "../i18n";
import { equippedOf } from "../cosmetics";
import { useStore } from "../store";

export const W = 640;
export const H = 360;
export const FONT = '"Embers Pixel", "Fusion Pixel 12px Proportional Simplified Chinese", monospace';

export const C = {
  k: 0x121117,
  g: 0x272832,
  w: 0x48362e,
  p: 0xd5bf92,
  r: 0xa83f42,
  t: 0x568c7c,
  b: 0xba9255,
  v: 0x78638f,
  m: 0x3f5579,
  o: 0xe6a34e,
  s: 0xb5bdc9,
  h: 0xe5ddc8,
};
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

TextureStyle.defaultOptions.scaleMode = "nearest";

const HAND_Y = 214;
const SELECT_LIFT = 18;
const PLAY_Y = 70;
const HAND_X0 = 164;
const HAND_X1 = 540;

const fmt = (n: number) => n.toLocaleString("en-US");
export const fmtMult = (m100: number) => {
  const v = m100 / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(v < 10 ? 2 : 1).replace(/0+$/, "").replace(/\.$/, "");
};

function txt(s: string, size = 12, color = C.h, extra: Record<string, unknown> = {}) {
  return new Text({ text: s, style: { fontFamily: FONT, fontSize: size, fill: hex(color), ...extra } });
}

function dispose(c: Container) {
  gsap.killTweensOf(c);
  gsap.killTweensOf(c.scale);
  c.destroy({ children: true });
}

const wait = (ms: number) => new Promise<void>((r) => gsap.delayedCall(ms / 1000, r));
const tween = (target: object, vars: gsap.TweenVars) => new Promise<void>((r) => gsap.to(target, { ...vars, onComplete: () => r() }));

/** A flat pixel button drawn from the palette, so labels can be in any language. */
class Button extends Container {
  private bg = new Graphics();
  private caption: Text;
  enabled = true;
  constructor(
    private w: number,
    private h: number,
    private color: number,
    text: string,
    onTap: () => void,
  ) {
    super();
    this.caption = txt(text, 12, C.h);
    this.caption.anchor.set(0.5);
    this.addChild(this.bg, this.caption);
    this.eventMode = "static";
    this.cursor = "pointer";
    this.on("pointertap", () => this.enabled && onTap());
    this.on("pointerdown", () => this.enabled && this.draw(true));
    this.on("pointerup", () => this.draw(false));
    this.on("pointerupoutside", () => this.draw(false));
    this.draw(false);
  }
  setText(s: string) {
    this.caption.text = s;
  }
  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    this.cursor = on ? "pointer" : "default";
    this.draw(false);
  }
  private draw(pressed: boolean) {
    const { w, h } = this;
    const fill = this.enabled ? this.color : C.g;
    const dy = pressed ? 1 : 0;
    this.bg.clear();
    this.bg.rect(0, 0, w, h).fill(C.k);
    this.bg.rect(1, 1 + dy, w - 2, h - 3).fill(fill);
    if (!pressed) this.bg.rect(1, h - 2, w - 2, 1).fill(0x000000);
    this.bg.rect(2, 2 + dy, w - 4, 1).fill({ color: 0xffffff, alpha: this.enabled ? 0.25 : 0.06 });
    this.caption.position.set(w / 2, h / 2 - 1 + dy);
    this.caption.style.fill = hex(this.enabled ? C.h : 0x6b6a75);
  }
}

/** The equipped cosmetic's colour of a kind, if any (cosmetics.ts). */
const cosmeticColor = (kind: "ember" | "table" | "frame") => equippedOf(useStore.getState().profile.cosmetics, kind)?.color;

/** An ember cosmetic: a filter turning the orange embers to its colour, or none. */
function emberFilter() {
  const hue = equippedOf(useStore.getState().profile.cosmetics, "ember")?.hue;
  if (hue === undefined) return null;
  const f = new ColorMatrixFilter();
  f.hue(hue, false);
  f.saturate(0.25, true);
  return f;
}

class CardSprite extends Container {
  face: Sprite;
  seal: Sprite;
  shade = new Graphics();
  outline = new Graphics();
  frame = new Graphics();
  data!: CardData;
  constructor(
    private sheet: Spritesheet,
    data: CardData,
  ) {
    super();
    this.face = new Sprite();
    this.seal = new Sprite();
    this.outline.rect(-2, -2, 100, 148).stroke({ width: 2, color: C.o });
    this.outline.visible = false;
    // A card frame cosmetic: a thin border around the face.
    const frame = cosmeticColor("frame");
    if (frame !== undefined) this.frame.rect(-1, -1, 98, 146).stroke({ width: 2, color: frame, alignment: 0 });
    this.addChild(this.outline, this.face, this.seal, this.shade, this.frame);
    this.set(data);
    this.eventMode = "static";
    this.cursor = "pointer";
  }
  set(data: CardData) {
    this.data = data;
    this.face.texture = this.sheet.textures[cardKey(data.suit, data.rank)];
    this.seal.visible = data.seal > 0;
    if (data.seal > 0) this.seal.texture = this.sheet.textures[SEAL_SPRITES[data.seal]];
  }
  setPolluted(on: boolean) {
    this.shade.clear();
    if (on) {
      this.shade.rect(0, 0, 96, 144).fill({ color: 0x3a2a40, alpha: 0.45 });
      for (let y = 4; y < 140; y += 6) this.shade.rect(4 + ((y / 6) % 2) * 3, y, 88, 1).fill({ color: C.k, alpha: 0.35 });
    }
  }
}

type Popup = { text: string; x: number; y: number; color: number; size?: number };

export class BattleBoard implements Board {
  app = new Application();
  private sheet!: Spritesheet;
  private bgs = new Map<string, Texture>();
  private bg = new Sprite();
  private ambient = new Container();
  private board = new Container();
  private hand = new Container();
  private fx = new Container();
  private cards = new Map<number, CardSprite>();
  private unsub: (() => void) | null = null;
  private state: State | null = null;
  private animating = false;
  private hoverId = -1;

  // panel
  private dueText = txt("0", 24, C.p);
  private embersText = txt("0", 24, C.o);
  private debtText = txt("0", 24, C.r);
  private settledText = txt("0", 24, C.h);
  private settledOf = txt("", 12, C.s);
  private chipsText = txt("0", 24, C.h);
  private multText = txt("0", 24, C.h);
  private handLine = txt("", 12, C.p);
  private countsLine = txt("", 12, C.s);
  private stokeLine = txt("", 12, C.o);
  private labels: { node: Text; key: Parameters<typeof t>[0] }[] = [];
  private chipsBox = new Container();
  private multBox = new Container();

  private slots = new Container();
  private slotNodes: Container[] = [];
  private arcanaSlots = new Container();
  private pips = new Graphics();
  private deckText = txt("", 12, C.s);
  private collector = new Sprite();
  private collectorName = txt("", 12, C.p);
  private collectorRule = txt("", 12, C.s, { wordWrap: true, wordWrapWidth: 128, breakWords: true, lineHeight: 14 });
  private pageCount = txt("", 12, C.s);
  private hint = txt("", 12, C.s);

  private btnPlay!: Button;
  private btnDiscard!: Button;
  private btnStoke!: Button;
  private btnRake!: Button;
  private btnExtra!: Button;
  private btnInfo!: Button;
  private btnMenu!: Button;

  async init(parent: HTMLElement) {
    await this.app.init({ width: W, height: H, background: hex(C.k), antialias: false, roundPixels: true, resolution: 1 });
    parent.appendChild(this.app.canvas);
    this.app.canvas.style.imageRendering = "pixelated";
    this.sheet = await Assets.load<Spritesheet>("atlas.json");
    for (const name of ["night-1", "night-2", "night-3", "auction"]) this.bgs.set(name, await Assets.load<Texture>(`bg/${name}.png`));
    this.app.stage.addChild(this.bg, this.ambient, this.board, this.hand, this.fx);
    this.hand.sortableChildren = true;
    this.buildBoard();
    this.startAmbient();
    this.unsub = useStore.subscribe((s, prev) => {
      if (s.selected !== prev.selected || s.preview !== prev.preview) this.refreshSelection();
      if (s.profile.lang !== prev.profile.lang && this.state) this.sync(this.state);
      if (s.profile.speed !== prev.profile.speed) gsap.globalTimeline.timeScale(s.profile.speed);
    });
    gsap.globalTimeline.timeScale(useStore.getState().profile.speed);
  }

  /** Fits the canvas to the box: whole-number scale when it is 2 or more. */
  resize(scale: number) {
    const dpr = window.devicePixelRatio || 1;
    this.app.renderer.resize(W, H, scale * dpr);
    this.app.canvas.style.width = `${W * scale}px`;
    this.app.canvas.style.height = `${H * scale}px`;
  }

  destroy() {
    this.unsub?.();
    const kill = (n: Container) => {
      gsap.killTweensOf(n);
      gsap.killTweensOf(n.scale);
      n.children.forEach((c) => kill(c as Container));
    };
    kill(this.app.stage);
    this.app.destroy(true, { children: true });
  }

  private get lang(): Lang {
    return useStore.getState().profile.lang;
  }

  private label(key: Parameters<typeof t>[0], x: number, y: number, color = C.s, parent: Container = this.board) {
    const node = txt(t(key, this.lang), 12, color);
    node.position.set(x, y);
    parent.addChild(node);
    this.labels.push({ node, key });
    return node;
  }

  private tip(node: Container, get: () => { title: string; body?: string } | null) {
    node.eventMode = "static";
    node.on("pointerover", () => {
      const info = get();
      if (!info) return;
      const b = node.getBounds();
      const sc = 1; // bounds are in stage (logical) pixels
      useStore.getState().set({ tooltip: { x: b.x / sc + b.width / sc / 2, y: b.y / sc + b.height / sc, top: b.y / sc, ...info } });
    });
    node.on("pointerout", () => useStore.getState().set({ tooltip: null }));
  }

  private buildBoard() {
    const b = this.board;
    // Status panel
    const panel = new Sprite(this.sheet.textures["ui/panel-status.png"]);
    panel.position.set(8, 8);
    b.addChild(panel);
    this.label("due", 16, 14);
    this.dueText.position.set(16, 26);
    this.label("embers", 16, 58, C.o);
    this.embersText.position.set(16, 70);
    this.label("debt", 88, 58, C.r);
    this.debtText.position.set(88, 70);
    this.label("settled", 16, 100);
    this.settledText.position.set(16, 112);
    this.settledOf.position.set(96, 124);
    const box = (c: Container, x: number, color: number, key: Parameters<typeof t>[0], value: Text) => {
      const g = new Graphics();
      g.rect(0, 0, 60, 34).fill(C.k).rect(0, 0, 60, 34).stroke({ width: 1, color, alignment: 1 });
      c.addChild(g);
      this.label(key, 3, 1, color, c);
      value.anchor.set(1, 0);
      value.position.set(57, 10);
      c.addChild(value);
      c.position.set(x, 152);
      b.addChild(c);
    };
    box(this.chipsBox, 14, C.m, "chips", this.chipsText);
    box(this.multBox, 90, C.r, "mult", this.multText);
    const times = txt("×", 12, C.p);
    times.position.set(78, 162);
    b.addChild(times);
    this.handLine.position.set(16, 190);
    this.countsLine.position.set(16, 206);
    this.stokeLine.position.set(16, 222);
    b.addChild(this.dueText, this.embersText, this.debtText, this.settledText, this.settledOf, this.handLine, this.countsLine, this.stokeLine);
    this.tip(this.stokeLine, () => ({
      title: t("stoke_info", this.lang),
      body: this.lang === "zh" ? "出牌前燃烧余烬：每次 +3 倍率，本次出牌最多 3 次，费用 2/3/4。" : "Burn Embers before a play: +3 Mult each, up to 3 per play, costs 2/3/4.",
    }));

    // Arcana, progress, deck, menu (below the panel)
    this.label("arcana", 12, 246);
    this.arcanaSlots.position.set(12, 260);
    b.addChild(this.arcanaSlots);
    this.pips.position.set(96, 262);
    b.addChild(this.pips);
    this.deckText.position.set(96, 280);
    b.addChild(this.deckText);
    this.tip(this.deckText, () => ({ title: t("deck", this.lang), body: this.lang === "zh" ? "点「信息」查看牌组构成与牌型等级" : "Open Info for deck makeup and hand levels" }));
    this.btnInfo = new Button(70, 18, C.m, "Info", () => useStore.getState().set({ modal: { kind: "info" } }));
    this.btnInfo.position.set(8, 336);
    this.btnMenu = new Button(70, 18, C.w, "Menu", () => useStore.getState().set({ modal: { kind: "menu" } }));
    this.btnMenu.position.set(86, 336);
    b.addChild(this.btnInfo, this.btnMenu);

    // Page slots
    this.slots.position.set(168, 8);
    b.addChild(this.slots);
    this.pageCount.position.set(168, 56);
    b.addChild(this.pageCount);

    // Collector
    this.collector.anchor.set(0.5, 1);
    this.collector.position.set(572, 134);
    b.addChild(this.collector);
    this.collectorName.position.set(510, 136);
    this.collectorRule.position.set(510, 152);
    b.addChild(this.collectorName, this.collectorRule);
    this.tip(this.collector, () => {
      const s = this.state;
      if (!s) return null;
      const c = COLLECTORS[collectorId(s.collector, s.warden)];
      return { title: c.name[this.lang], body: c.rule[this.lang] };
    });

    this.hint.position.set(352, 196);
    this.hint.anchor.set(0.5, 0);
    b.addChild(this.hint);

    // Buttons
    this.btnPlay = new Button(84, 22, C.r, "", () => void play());
    this.btnDiscard = new Button(84, 22, C.m, "", () => void discard());
    this.btnStoke = new Button(84, 22, C.o, "", () => void act([0x03]));
    this.btnRake = new Button(41, 20, C.w, "", () => void act([0x04]));
    this.btnExtra = new Button(41, 20, C.w, "", () => void act([0x05]));
    this.btnPlay.position.set(548, 252);
    this.btnDiscard.position.set(548, 278);
    this.btnStoke.position.set(548, 304);
    this.btnRake.position.set(548, 332);
    this.btnExtra.position.set(591, 332);
    b.addChild(this.btnPlay, this.btnDiscard, this.btnStoke, this.btnRake, this.btnExtra);
    this.tip(this.btnRake, () => ({ title: t("rake", this.lang), body: this.lang === "zh" ? "3 余烬：本场弃牌 +1（每场 2 次）" : "3 Embers: +1 discard this fight (2 per fight)" }));
    this.tip(this.btnExtra, () => ({ title: t("extra", this.lang), body: this.lang === "zh" ? "5 余烬：本场出牌 +1（每场 1 次）" : "5 Embers: +1 hand this fight (once per fight)" }));
  }

  /** The equipped ember cosmetic's filter, shared by the ambient embers and ember bursts. */
  private emberFx: ColorMatrixFilter | null = null;

  private startAmbient() {
    this.emberFx = emberFilter();
    this.ambient.filters = this.emberFx ? [this.emberFx] : [];
    const frames = ["fx/ember-0.png", "fx/ember-1.png", "fx/ember-2.png", "fx/ember-3.png"].map((k) => this.sheet.textures[k]);
    const motes: { s: Sprite; vy: number; vx: number; life: number; age: number }[] = [];
    const spawn = () => {
      const s = new Sprite(frames[Math.floor(Math.random() * 4)]);
      s.anchor.set(0.5);
      s.position.set(Math.random() * W, H + 4);
      s.alpha = 0.5 + Math.random() * 0.4;
      this.ambient.addChild(s);
      motes.push({ s, vy: -(8 + Math.random() * 14), vx: (Math.random() - 0.5) * 6, life: 8 + Math.random() * 10, age: 0 });
    };
    let acc = 0;
    this.app.ticker.add((tk) => {
      const dt = tk.deltaMS / 1000;
      acc += dt;
      if (acc > 0.35 && motes.length < 26) {
        acc = 0;
        spawn();
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const m = motes[i];
        m.age += dt;
        m.s.y += m.vy * dt;
        m.s.x += m.vx * dt + Math.sin(m.age * 2) * 0.1;
        if (m.age > m.life * 0.7) m.s.alpha *= 0.98;
        if (m.age > m.life || m.s.y < -8) {
          m.s.destroy();
          motes.splice(i, 1);
        }
      }
    });
  }

  // ------------------------------------------------------------------ sync

  sync(state: State) {
    this.state = state;
    const lang = this.lang;
    for (const l of this.labels) l.node.text = t(l.key, lang);
    const auction = state.phase === "auction";
    this.bg.texture = this.bgs.get(auction ? "auction" : `night-${Math.min(3, Math.floor(state.fight / 3) + 1)}`)!;
    this.bg.tint = cosmeticColor("table") ?? 0xffffff;
    this.board.visible = !auction;
    this.hand.visible = !auction;

    this.dueText.text = fmt(state.due);
    this.embersText.text = String(state.embers);
    this.debtText.text = String(state.debt);
    this.settledText.text = fmt(state.settled);
    this.settledOf.text = `/ ${fmt(state.due)}`;
    this.countsLine.text = `${t("hands", lang)} ${state.hands_left}   ${t("discards", lang)} ${state.discards_left}`;
    this.btnInfo.setText(lang === "zh" ? "信息" : "Info");
    this.btnMenu.setText(t("menu", lang));

    // collector
    const cid = collectorId(state.collector, state.warden);
    const c = COLLECTORS[cid];
    this.collector.texture = this.sheet.textures[c.key];
    this.collectorName.text = c.name[lang];
    const night = Math.floor(state.fight / 3) + 1;
    const nightText = lang === "zh" ? `第 ${night} 夜 · ${state.fight + 1}/9` : `Night ${night} · ${state.fight + 1}/9`;
    this.collectorRule.text = state.collector === "warden" ? `${nightText}\n${c.rule[lang]}` : nightText;

    // pips: 9 fights
    this.pips.clear();
    for (let i = 0; i < 9; i++) {
      const x = i * 7 + Math.floor(i / 3) * 3;
      const color = i < state.fight ? C.o : i === state.fight ? C.h : C.g;
      this.pips.rect(x, 0, 5, i % 3 === 2 ? 9 : 7).fill(color);
    }
    this.deckText.text = `${t("deck", lang)} ${state.draw_size}/${state.deck_size}`;

    this.drawSlots(state);
    this.drawArcana(state);
    this.layoutHand(state, false);
    this.refreshButtons();
    this.refreshSelection();
  }

  private drawSlots(state: State) {
    this.slots.removeChildren().forEach((n) => dispose(n));
    this.slotNodes = [];
    for (let i = 0; i < 5; i++) {
      const node = new Container();
      node.position.set(i * 50, 0);
      const page = state.pages[i];
      const g = new Graphics();
      const info = page !== undefined ? PAGES[page] : null;
      const frame = info ? (info.ledger ? (info.rarity === "legendary" ? C.v : info.rarity === "rare" ? C.t : C.b) : C.w) : C.g;
      g.rect(0, 0, 46, 46).fill({ color: C.k, alpha: 0.85 }).rect(0, 0, 46, 46).stroke({ width: 2, color: frame, alignment: 1 });
      node.addChild(g);
      if (info) {
        const s = new Sprite(this.sheet.textures[info.art]);
        if (info.ledger) s.scale.set(0.5);
        s.position.set(7, 7);
        node.addChild(s);
        if (info.ledger) {
          const mark = new Graphics().rect(38, 2, 6, 6).fill(frame);
          node.addChild(mark);
        }
      } else {
        const plus = txt("+", 12, C.g);
        plus.anchor.set(0.5);
        plus.position.set(23, 22);
        node.addChild(plus);
      }
      this.tip(node, () => (info ? { title: info.name[this.lang], body: info.text[this.lang] + (info.flavour ? `\n${info.flavour[this.lang]}` : "") + (info.ledger ? (this.lang === "zh" ? "\n账本卡（链上）" : "\nLedger card (on chain)") : "") } : null));
      this.slots.addChild(node);
      this.slotNodes.push(node);
    }
    this.pageCount.text = `${t("pages", this.lang)} ${state.pages.length}/5`;
  }

  private drawArcana(state: State) {
    this.arcanaSlots.removeChildren().forEach((n) => dispose(n));
    for (let i = 0; i < 2; i++) {
      const node = new Container();
      node.position.set(i * 40, 0);
      const g = new Graphics().rect(0, 0, 36, 36).fill({ color: C.k, alpha: 0.85 }).rect(0, 0, 36, 36).stroke({ width: 1, color: C.v, alignment: 1 });
      node.addChild(g);
      const a = state.arcana[i];
      if (a !== undefined) {
        const s = new Sprite(this.sheet.textures[ARCANA[a].key]);
        s.position.set(2, 2);
        node.addChild(s);
        node.cursor = "pointer";
        node.on("pointertap", () => {
          const st = useStore.getState();
          if (!st.busy && st.run?.mode === "play") st.set({ modal: { kind: "arcana", slot: i } });
        });
      }
      this.tip(node, () => (a !== undefined ? { title: ARCANA[a].name[this.lang], body: ARCANA[a].text[this.lang] } : null));
      this.arcanaSlots.addChild(node);
    }
  }

  private handPositions(n: number) {
    if (n === 0) return [];
    const span = HAND_X1 - HAND_X0;
    const step = n > 1 ? Math.min(56, Math.floor((span - 96) / (n - 1))) : 0;
    const total = 96 + step * (n - 1);
    const x0 = HAND_X0 + Math.floor((span - total) / 2);
    return Array.from({ length: n }, (_, i) => x0 + i * step);
  }

  private cardFor(data: CardData) {
    let c = this.cards.get(data.id);
    if (!c) {
      c = new CardSprite(this.sheet, data);
      c.on("pointertap", () => {
        const s = this.state;
        if (!s || this.animating) return;
        const pos = s.hand.findIndex((h) => h.id === c!.data.id);
        if (pos >= 0) toggleSelect(pos);
      });
      c.on("pointerover", () => {
        this.hoverId = c!.data.id;
        this.refreshSelection();
        const d = c!.data;
        const lines: string[] = [];
        if (d.seal) lines.push(SEALS[d.seal][this.lang]);
        if (this.state?.polluted === d.id) lines.push(t("polluted", this.lang));
        const title = `${SUIT_NAMES[d.suit][this.lang]} ${rankLabel(d.rank, this.lang)}`;
        const b = c!.getBounds();
        const sc = 1; // bounds are in stage (logical) pixels
        if (lines.length) useStore.getState().set({ tooltip: { x: b.x / sc + 40, y: 999, top: b.y / sc, title, body: lines.join("\n") } });
      });
      c.on("pointerout", () => {
        if (this.hoverId === c!.data.id) this.hoverId = -1;
        this.refreshSelection();
        useStore.getState().set({ tooltip: null });
      });
      this.cards.set(data.id, c);
      this.hand.addChild(c);
    } else c.set(data);
    return c;
  }

  private layoutHand(state: State, animate: boolean, from?: { x: number; y: number }) {
    const xs = this.handPositions(state.hand.length);
    const keep = new Set(state.hand.map((c) => c.id));
    for (const [id, c] of this.cards) {
      if (!keep.has(id)) {
        dispose(c);
        this.cards.delete(id);
      }
    }
    const selected = useStore.getState().selected;
    const proms: Promise<void>[] = [];
    const order = displayOrder(state);
    order.forEach((i, slot) => {
      const d = state.hand[i];
      const fresh = !this.cards.has(d.id);
      const c = this.cardFor(d);
      c.zIndex = slot;
      c.setPolluted(state.polluted === d.id);
      c.alpha = 1;
      const y = HAND_Y - (selected.includes(i) ? SELECT_LIFT : 0);
      if (animate) {
        if (fresh && from) c.position.set(from.x, from.y);
        proms.push(tween(c, { x: xs[slot], y, duration: 0.28, delay: fresh ? slot * 0.04 : 0, ease: "power2.out" }));
      } else {
        gsap.killTweensOf(c);
        c.position.set(xs[slot], y);
      }
    });
    return Promise.all(proms);
  }

  private refreshSelection() {
    const s = useStore.getState();
    const state = this.state;
    if (!state || state.phase !== "fight") return;
    if (!this.animating) {
      state.hand.forEach((d, i) => {
        const c = this.cards.get(d.id);
        if (!c) return;
        const sel = s.selected.includes(i);
        c.outline.visible = sel;
        const y = HAND_Y - (sel ? SELECT_LIFT : 0) - (this.hoverId === d.id && !sel ? 4 : 0);
        gsap.to(c, { y, duration: 0.1, overwrite: "auto" });
      });
    }
    // Panel preview
    const p = s.preview;
    const lang = this.lang;
    const stokeBonus = state.pending_stokes * 3;
    if (p) {
      const idx = HAND_ORDER_INDEX[p.hand];
      const [bc, bm] = state.hand_table[idx];
      this.chipsText.text = fmt(bc);
      this.multText.text = String(bm + stokeBonus);
      this.handLine.text = `${HAND_TYPES[p.hand][lang]} · ${t("lv", lang)} ${state.hand_levels[idx]}  → ${fmt(p.settlement)}`;
    } else if (!this.animating) {
      this.chipsText.text = "0";
      this.multText.text = String(stokeBonus);
      const need5 = state.collector === "warden" && state.warden === 2 && s.selected.length > 0;
      this.handLine.text = need5 ? (lang === "zh" ? "必须打出 5 张" : "Must play 5 cards") : s.selected.length ? "" : t("select_cards", lang);
    }
    const cost = state.stoke_cost;
    this.stokeLine.text = `${t("stoke_info", lang)} ${state.pending_stokes}/3 · ${t("next", lang)} ${cost}E`;
    this.refreshButtons();
  }

  private refreshButtons() {
    const s = useStore.getState();
    const st = this.state;
    if (!st) return;
    const lang = this.lang;
    const can = !s.busy && !this.animating && s.run?.mode === "play" && st.phase === "fight";
    const n = s.selected.length;
    this.btnPlay.setText(t("play", lang));
    this.btnDiscard.setText(`${t("discard", lang)} ${st.discards_left}`);
    this.btnStoke.setText(`${t("stoke", lang)} ${st.stoke_cost}E`);
    this.btnRake.setText(`${t("rake", lang)}`);
    this.btnExtra.setText(`${t("extra", lang)}`);
    this.btnPlay.setEnabled(can && n > 0 && st.hands_left > 0);
    this.btnDiscard.setEnabled(can && n > 0 && st.discards_left > 0);
    this.btnStoke.setEnabled(can && st.pending_stokes < 3);
    this.btnRake.setEnabled(can && st.rakes_used < 2);
    this.btnExtra.setEnabled(can && !st.extra_hand_used);
  }

  // -------------------------------------------------------------- animation

  private popup({ text, x, y, color, size = 12 }: Popup) {
    const node = txt(text, size, color, { stroke: { color: hex(C.k), width: 3 } });
    node.anchor.set(0.5);
    node.position.set(x, y);
    this.fx.addChild(node);
    gsap.fromTo(node.scale, { x: 0.6, y: 0.6 }, { x: 1, y: 1, duration: 0.12 });
    gsap.to(node, { y: y - 14, alpha: 0, duration: 0.5, delay: 0.45, onComplete: () => node.destroy() });
  }

  private async banner(title: string, sub: string, color: number) {
    const c = new Container();
    const g = new Graphics().rect(0, 0, W, 46).fill({ color: C.k, alpha: 0.88 }).rect(0, 0, W, 1).fill(color).rect(0, 45, W, 1).fill(color);
    const a = txt(title, 24, color);
    a.anchor.set(0.5, 0);
    a.position.set(W / 2, 4);
    const b = txt(sub, 12, C.s);
    b.anchor.set(0.5, 0);
    b.position.set(W / 2, 30);
    c.addChild(g, a, b);
    c.position.set(0, 140);
    c.alpha = 0;
    this.fx.addChild(c);
    await tween(c, { alpha: 1, duration: 0.18 });
    await wait(850);
    await tween(c, { alpha: 0, duration: 0.25 });
    dispose(c);
  }

  private flash(node: Container) {
    gsap.fromTo(node.scale, { x: 1.15, y: 1.15 }, { x: 1, y: 1, duration: 0.18, ease: "back.out" });
  }

  private burst(x: number, y: number, n = 8, color = "ember") {
    const frames = (this.sheet.animations as Record<string, Texture[]>)[color] ?? [];
    for (let i = 0; i < n; i++) {
      const s = new Sprite(frames[i % frames.length]);
      s.anchor.set(0.5);
      if (color === "ember" && this.emberFx) s.filters = [this.emberFx];
      s.position.set(x, y);
      this.fx.addChild(s);
      const ang = Math.random() * Math.PI * 2;
      const d = 12 + Math.random() * 22;
      gsap.to(s, { x: x + Math.cos(ang) * d, y: y + Math.sin(ang) * d - 8, alpha: 0, duration: 0.5 + Math.random() * 0.3, onComplete: () => s.destroy() });
    }
  }

  async animate(events: GameEvent[], before: State, after: State, action: number[]) {
    this.animating = true;
    this.refreshButtons();
    try {
      await this.run(events, before, after, action);
    } finally {
      this.animating = false;
    }
  }

  private async run(events: GameEvent[], before: State, after: State, action: number[]) {
    const lang = this.lang;
    const kind = action[0];
    const byId = new Map<number, CardData>();
    for (const c of before.hand) byId.set(c.id, c);
    for (const c of after.hand) byId.set(c.id, c);
    let chips = 0;
    let mult = 0;
    let pitch = 1;
    let played: CardSprite[] = [];
    let handPlayed = false;
    let pending: Extract<GameEvent, { type: "page_fired" }>[] = [];

    if (kind === 0x01 || kind === 0x02) {
      const positions = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => action[1] & (1 << i));
      const sprites = positions.map((p) => this.cards.get(before.hand[p].id)!).filter(Boolean);
      sprites.forEach((s) => (s.outline.visible = false));
      if (kind === 0x01) {
        played = sprites;
        const step = 60;
        const x0 = 352 - (96 + step * (sprites.length - 1)) / 2;
        sprites.forEach((s, i) => {
          s.zIndex = 100 + i;
          gsap.to(s, { x: x0 + i * step, y: PLAY_Y, duration: 0.25, delay: i * 0.04, ease: "power2.out" });
        });
        sfx("deal");
        await wait(320);
        // dim the cards that do not score
        const hs = events.find((e) => e.type === "hand_scored");
        const scoring = new Set(events.filter((e) => e.type === "card_scored").map((e) => (e as { card: number }).card));
        sprites.forEach((s) => {
          if (!scoring.has(s.data.id)) s.alpha = 0.55;
        });
        if (hs && hs.type === "hand_scored") {
          const idx = HAND_ORDER_INDEX[hs.hand];
          [chips, mult] = before.hand_table[idx];
          mult = mult * 100 + before.pending_stokes * 300;
          this.handLine.text = `${HAND_TYPES[hs.hand][lang]} · ${t("lv", lang)} ${before.hand_levels[idx]}`;
          this.chipsText.text = fmt(chips);
          this.multText.text = fmtMult(mult);
          this.flash(this.chipsBox);
          this.flash(this.multBox);
          await wait(260);
        }
      }
    }

    for (const e of events) {
      switch (e.type) {
        case "stoked": {
          sfx("stoke", 1 + e.count * 0.08);
          this.burst(this.multBox.x + 30, this.multBox.y + 16, 10, "flame");
          this.multText.text = String(e.count * 3);
          this.flash(this.multBox);
          this.popup({ text: `+3 ${t("mult", lang)}`, x: 120, y: 146, color: C.r });
          await wait(200);
          break;
        }
        case "page_fired": {
          pending.push(e);
          break;
        }
        case "card_scored": {
          const s = this.cards.get(e.card);
          if (s) {
            const d = s.data;
            const blank = before.polluted === d.id || (before.collector === "warden" && before.warden === 0 && d.suit === 3);
            const own = blank ? 0 : d.rank <= 10 ? d.rank : d.rank === 14 ? 11 : 10;
            gsap.fromTo(s, { y: PLAY_Y - 8 }, { y: PLAY_Y, duration: 0.18 });
            this.popup({ text: `+${own}`, x: s.x + 30, y: PLAY_Y - 8, color: C.s });
            const seal = ["", "+4", "+30", "×1.5", ""][d.seal];
            if (seal) this.popup({ text: seal, x: s.x + 66, y: PLAY_Y - 8, color: d.seal === 2 ? C.s : C.r });
          }
          sfx("chip", pitch);
          pitch = Math.min(2, pitch + 0.06);
          await wait(200);
          await this.firePages(pending, chips, mult);
          pending = [];
          chips = e.chips;
          mult = e.mult;
          this.chipsText.text = fmt(chips);
          this.multText.text = fmtMult(mult);
          await wait(60);
          break;
        }
        case "hand_scored": {
          handPlayed = true;
          await this.firePages(pending, chips, mult);
          pending = [];
          this.chipsText.text = fmt(e.chips);
          this.multText.text = fmtMult(e.mult);
          const big = txt(fmt(e.settlement), 24, C.o, { stroke: { color: hex(C.k), width: 4 } });
          big.anchor.set(0.5);
          big.position.set(352, PLAY_Y + 72);
          this.fx.addChild(big);
          gsap.fromTo(big.scale, { x: 0.3, y: 0.3 }, { x: 1, y: 1, duration: 0.25, ease: "back.out" });
          sfx("settle");
          await wait(500);
          await tween(big, { x: 60, y: 124, alpha: 0.2, duration: 0.35, ease: "power2.in" });
          big.destroy();
          const counter = { v: e.settled - e.settlement };
          await tween(counter, {
            v: e.settled,
            duration: 0.35,
            onUpdate: () => (this.settledText.text = fmt(Math.round(counter.v))),
          });
          this.flash(this.settledText);
          this.burst(60, 124, 8);
          break;
        }
        case "glass_shattered": {
          const s = this.cards.get(e.card);
          if (s) {
            sfx("shatter");
            this.burst(s.x + 48, s.y + 72, 12, "smoke");
            await tween(s, { alpha: 0, duration: 0.2 });
          }
          break;
        }
        case "discarded": {
          const sprites = e.cards.map((id) => this.cards.get(id)).filter((s): s is CardSprite => !!s);
          sprites.forEach((s, i) => gsap.to(s, { x: 660, y: s.y - 40, rotation: 0.3, alpha: 0, duration: 0.3, delay: i * 0.04 }));
          if (sprites.length) sfx("deselect");
          await wait(260);
          sprites.forEach((s) => {
            this.cards.delete(s.data.id);
            dispose(s);
          });
          break;
        }
        case "drawn": {
          if (handPlayed || kind === 0x02 || kind === 0x15) {
            // clear played cards before dealing
            played.forEach((s, i) => gsap.to(s, { x: 660, y: 20, alpha: 0, duration: 0.25, delay: i * 0.03 }));
            if (played.length) await wait(240);
            played.forEach((s) => {
              this.cards.delete(s.data.id);
              dispose(s);
            });
            played = [];
          }
          const hand = after.phase === "fight" ? after.hand : before.hand;
          for (const id of e.cards) {
            const d = byId.get(id);
            if (d && !this.cards.has(id)) {
              const c = this.cardFor(d);
              c.position.set(660, HAND_Y);
            }
          }
          sfx("deal");
          this.stateForLayout(hand);
          await this.layoutHand({ ...after, hand: hand.filter((h) => this.cards.has(h.id)) }, true);
          break;
        }
        case "embers_changed": {
          const de = e.embers - Number(this.embersText.text);
          const dd = e.debt - Number(this.debtText.text);
          this.embersText.text = String(e.embers);
          this.debtText.text = String(e.debt);
          if (de) {
            this.popup({ text: de > 0 ? `+${de}` : `${de}`, x: 50, y: 66, color: de > 0 ? C.o : C.s });
            this.flash(this.embersText);
            if (de > 0) sfx("coin");
          }
          if (dd) {
            this.popup({ text: dd > 0 ? `+${dd}` : `${dd}`, x: 112, y: 66, color: C.r });
            this.flash(this.debtText);
          }
          await wait(120);
          break;
        }
        case "fight_ended": {
          played.forEach((s) => gsap.to(s, { alpha: 0, duration: 0.2 }));
          const sub = `${t("reward", lang)} +${e.reward} E`;
          sfx(e.cleared ? "clear" : "scrape");
          await this.banner(e.cleared ? t("paid", lang) : t("scraped", lang), sub, e.cleared ? C.o : C.s);
          break;
        }
        case "fight_started": {
          // The board shows the new fight before the banner.
          const shown = { ...after, hand: [] as CardData[] };
          for (const [id, c] of this.cards) {
            dispose(c);
            this.cards.delete(id);
          }
          this.sync(shown);
          this.dueText.text = fmt(e.due);
          const c = COLLECTORS[collectorId(after.collector, after.warden)];
          await this.banner(`${c.name[lang]}`, `${t("fight_start", lang)} · ${t("due", lang)} ${fmt(e.due)}${e.debt ? ` · ${t("debt", lang)} ${e.debt}` : ""}`, after.collector === "warden" ? C.r : C.p);
          break;
        }
        case "run_ended": {
          const ok = e.status === "cleared";
          await this.banner(t(ok ? "cleared" : e.status === "conceded" ? "conceded" : "extinguished", lang), "", ok ? C.o : C.r);
          break;
        }
        default:
          break;
      }
    }
    if (played.length) {
      played.forEach((s) => gsap.to(s, { x: 660, y: 20, alpha: 0, duration: 0.25 }));
      await wait(250);
    }
  }

  /** Shows page triggers; per-card pages have fixed effects, the others are read from the totals. */
  private async firePages(list: Extract<GameEvent, { type: "page_fired" }>[], chips: number, mult: number) {
    for (const e of list) {
      const node = this.slotNodes[e.slot];
      let text: string;
      let color = C.r;
      const perCard = PER_CARD_POP[e.page];
      if (perCard) {
        text = perCard;
        if (e.page === 1) color = C.s;
      } else if (MULTIPLY[e.page]) {
        text = MULTIPLY[e.page];
      } else if (e.chips !== chips) {
        text = `+${e.chips - chips}`;
        color = C.s;
      } else {
        text = `+${fmtMult(e.mult - mult)}`;
      }
      chips = e.chips;
      mult = e.mult;
      if (node) {
        gsap.fromTo(node, { y: 6 }, { y: 0, duration: 0.2 });
        this.popup({ text, x: this.slots.x + node.x + 23, y: 64, color });
      }
      this.chipsText.text = fmt(chips);
      this.multText.text = fmtMult(mult);
      this.flash(color === C.s ? this.chipsBox : this.multBox);
      sfx(color === C.s ? "chip" : "mult");
      await wait(240);
    }
  }

  // drawn cards may arrive while the state is between fights; keep the sprites in hand order
  private stateForLayout(hand: CardData[]) {
    hand.forEach((d, i) => {
      const c = this.cards.get(d.id);
      if (c) c.zIndex = i;
    });
  }
}

// Pages that fire per scoring card (fixed effect) and pages that multiply.
const PER_CARD_POP: Record<number, string> = { 1: "+16", 9: "+3", 10: "×1.15", 11: "+15 +2" };
const MULTIPLY: Record<number, string> = { 5: "×2", 12: "×1.3" };

/**
 * Hand positions in the order they are shown: by rank, high to low, then suit.
 * Under the Brass Councillor the rightmost card matters, so the drawn order is kept.
 */
export function displayOrder(state: State): number[] {
  const idx = state.hand.map((_, i) => i);
  if (state.collector === "warden" && state.warden === 1) return idx;
  return idx.sort((a, b) => state.hand[b].rank - state.hand[a].rank || state.hand[a].suit - state.hand[b].suit || a - b);
}

const HAND_ORDER_INDEX: Record<string, number> = {
  high_card: 0,
  pair: 1,
  two_pair: 2,
  three: 3,
  straight: 4,
  flush: 5,
  full_house: 6,
  four: 7,
  straight_flush: 8,
};
