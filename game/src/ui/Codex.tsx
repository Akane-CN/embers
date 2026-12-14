import { useState } from "react";
import { ARCANA, COLLECTORS, HAND_ORDER, HAND_TYPES, PAGES, SEAL_ICONS, SEALS, SUIT_COLOR, SUIT_NAMES } from "../content";
import { t } from "../i18n";
import { useStore } from "../store";
import { Sprite } from "./Sprite";

const BASICS: { en: string; zh: string }[] = [
  {
    en: "Embers (E) are your life and your money. You start with 20. Spend them to get stronger; when you must pay and cannot, the run is extinguished.",
    zh: "余烬（E）既是生命也是货币。开局 20 点。花余烬让自己变强；当你必须付钱却付不起时，本局熄灭。",
  },
  {
    en: "Nine Collectors come over three Nights: Minor, Major, then a Warden with a special rule. Each has a Due: reach it with the Settlement of your plays.",
    zh: "三夜共九位讨债人：小讨债人、大讨债人、再是带特殊规则的守夜人。每位都有账额：用出牌的清算值凑够它。",
  },
  {
    en: "Each fight: 8 cards in hand, 4 plays, 3 discards. Play 1–5 cards; the best poker-style hand among them scores. Settlement = Chips × Mult.",
    zh: "每场：手牌 8 张，出牌 4 次，弃牌 3 次。每次打出 1–5 张，按其中最好的牌型计分。清算值 = 筹码 × 倍率。",
  },
  {
    en: "Stoke before a play: +3 Mult for 2/3/4 E (up to 3 times). Rake: +1 discard for 3 E. +Hand: +1 play for 5 E.",
    zh: "出牌前「燃烧」：+3 倍率，花 2/3/4 E（每次出牌最多 3 次）。「拨火」：3 E 加 1 次弃牌。「加手」：5 E 加 1 次出牌。",
  },
  {
    en: "Out of plays before the Due? You scrape through by paying ⌈shortfall × 30 / Due⌉ E: no reward. Clearing pays 3 (Warden 5) + 1 per play left + interest (1 per 10 E held, max 3).",
    zh: "出牌用完还没凑够？按 ⌈差额 × 30 / 账额⌉ 支付余烬勉强熬过，没有收入。还清则得 3（守夜人 5）+ 每剩 1 次出牌 1 + 利息（每持有 10 E 得 1，最多 3）。",
  },
  {
    en: "Can't pay? You borrow fire: Embers go to 0 and the rest becomes Debt (max 15). Debt grows by ⌈Debt/5⌉ every fight; 5+ raises the Due 10%, 10+ raises it 25% and pollutes a card.",
    zh: "付不起时会「借火」：余烬归零，差额记为债务（上限 15）。每场开始债务增长 ⌈债务/5⌉；5 以上账额 +10%，10 以上账额 +25% 并污染一张手牌。",
  },
  {
    en: "After each fight, the Midnight Auction sells Borrowed pages (passive effects, 5 slots, resolve left to right) and Arcana (single use). You can repay Debt there.",
    zh: "每场之后进入午夜拍卖：借页（被动效果，5 个页位，从左到右结算）和秘术（一次性）。也可以在这里还债。",
  },
  {
    en: "Ledger cards are yours for good (on chain: one token per kind). Bring up to 3; each raises every Due by 5%. Win them through the run commission.",
    zh: "账本卡永久属于你（上链后每种对应一种代币）。最多带 3 张；每带 1 张所有账额 +5%。通过本局委托赢得它们。",
  },
];

export const CODEX_ZH = BASICS.map((b) => b.zh).join("") + "基础牌型账本卡借页与秘术讨债人与印封等级筹码倍率";

const TABS = ["basics", "hands", "ledger", "pages", "collectors"] as const;
const TAB_NAMES = {
  basics: { en: "Basics", zh: "基础" },
  hands: { en: "Hands", zh: "牌型" },
  ledger: { en: "Ledger cards", zh: "账本卡" },
  pages: { en: "Pages & Arcana", zh: "借页与秘术" },
  collectors: { en: "Collectors & Seals", zh: "讨债人与印封" },
};
const BASE_HANDS = [
  [5, 1],
  [12, 2],
  [22, 2],
  [32, 3],
  [36, 4],
  [40, 4],
  [48, 4],
  [70, 7],
  [110, 8],
];

export function Codex() {
  const { profile, go, prev, state } = useStore();
  const lang = profile.lang;
  const [tab, setTab] = useState<(typeof TABS)[number]>("basics");
  const back = () => go(prev === "game" && state ? "game" : "title");
  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-2.png)", display: "flex", flexDirection: "column" }}>
      <div className="row">
        <h1>{t("codex", lang)}</h1>
        <span className="grow" />
        <button className="btn" onClick={back}>
          {t("back", lang)}
        </button>
      </div>
      <div className="row" style={{ margin: "6px 0" }}>
        {TABS.map((k) => (
          <button key={k} className={`btn ${tab === k ? "gold" : ""}`} onClick={() => setTab(k)}>
            {TAB_NAMES[k][lang]}
          </button>
        ))}
      </div>
      <div className="panel scroll grow" style={{ minHeight: 0 }}>
        {tab === "basics" && (
          <div className="col" style={{ gap: 6 }}>
            {BASICS.map((b, i) => (
              <p key={i}>
                <span className="orange">{i + 1}. </span>
                {b[lang]}
              </p>
            ))}
          </div>
        )}
        {tab === "hands" && (
          <table className="grid">
            <thead>
              <tr>
                <th>{lang === "zh" ? "牌型" : "Hand"}</th>
                <th>{t("chips", lang)}</th>
                <th>{t("mult", lang)}</th>
                <th className="muted">{lang === "zh" ? "说明" : "Note"}</th>
              </tr>
            </thead>
            <tbody>
              {HAND_ORDER.map((h, i) => (
                <tr key={h}>
                  <td>{HAND_TYPES[h][lang]}</td>
                  <td>{BASE_HANDS[i][0]}</td>
                  <td className="red">{BASE_HANDS[i][1]}</td>
                  <td className="muted">{HAND_NOTES[i][lang]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "hands" && (
          <p className="muted" style={{ marginTop: 6 }}>
            {lang === "zh"
              ? "只有组成牌型的牌计分（加上自己的筹码：2–10 按点数，侍从/主教/君主 10，原火 11）。四种印记："
              : "Only cards that form the hand score (adding their own chips: 2–10 by rank, Page/Bishop/King 10, Origin 11). Suits: "}
            {SUIT_NAMES.map((s, i) => (
              <span key={i} style={{ color: SUIT_COLOR[i] }}>
                {s[lang]}{" "}
              </span>
            ))}
          </p>
        )}
        {tab === "ledger" && (
          <div className="col" style={{ gap: 6 }}>
            {PAGES.slice(0, 6).map((p) => (
              <div key={p.key} className="row" style={{ alignItems: "flex-start" }}>
                <Sprite k={p.art} />
                <div className="col">
                  <span className="gold">
                    {p.name[lang]} · {t(p.rarity, lang)}
                  </span>
                  <span>{p.text[lang]}</span>
                  {p.flavour && <span className="muted">{p.flavour[lang]}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === "pages" && (
          <div className="col" style={{ gap: 4 }}>
            {PAGES.slice(6).map((p) => (
              <div key={p.key} className="row">
                <Sprite k={p.key} />
                <span className="gold" style={{ width: 110 }}>
                  {p.name[lang]}
                </span>
                <span className="grow">{p.text[lang]}</span>
                <span className="muted">{p.price} E</span>
              </div>
            ))}
            <h2 style={{ marginTop: 6 }}>{t("arcana", lang)}</h2>
            {ARCANA.map((a) => (
              <div key={a.key} className="row">
                <Sprite k={a.key} />
                <span className="purple" style={{ width: 110 }}>
                  {a.name[lang]}
                </span>
                <span className="grow">{a.text[lang]}</span>
                <span className="muted">{a.price} E</span>
              </div>
            ))}
          </div>
        )}
        {tab === "collectors" && (
          <div className="col" style={{ gap: 6 }}>
            {Object.entries(COLLECTORS).map(([k, c]) => (
              <div key={k} className="row">
                <Sprite k={c.key} style={{ transform: "scale(0.5)", transformOrigin: "0 0", marginRight: k.startsWith("warden") ? -64 : -48, marginBottom: k.startsWith("warden") ? -64 : -48 }} />
                <div className="col">
                  <span className="gold">{c.name[lang]}</span>
                  <span className="muted">{c.rule[lang]}</span>
                </div>
              </div>
            ))}
            <p className="muted">
              {lang === "zh" ? "账额：第一夜 300 / 500 / 700，第二夜 1,200 / 1,800 / 2,400，第三夜 4,000 / 6,000 / 8,000。" : "Dues: Night 1 300 / 500 / 700, Night 2 1,200 / 1,800 / 2,400, Night 3 4,000 / 6,000 / 8,000."}
            </p>
            <h2>{lang === "zh" ? "印封" : "Seals"}</h2>
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="row">
                <Sprite k={SEAL_ICONS[i]} />
                <span>{SEALS[i][lang]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const HAND_NOTES = [
  { en: "Highest card only", zh: "只有最大的一张" },
  { en: "Two of a rank", zh: "两张同点" },
  { en: "Two pairs", zh: "两个对子" },
  { en: "Three of a rank", zh: "三张同点" },
  { en: "Five in a row (Origin high or low)", zh: "五张连续（原火可大可小）" },
  { en: "Five of one suit", zh: "五张同印记" },
  { en: "Three + two", zh: "三条 + 一对" },
  { en: "Four of a rank", zh: "四张同点" },
  { en: "Straight in one suit", zh: "同印记的顺子" },
];
