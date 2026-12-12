import { useEffect, useState } from "react";
import * as duel from "../chain/duel";
import * as fiber from "../chain/fiber";
import { PAGES } from "../content";
import { acceptDuel, cancelDuel, closeDuel, commitDuel, duelSecret, offerDuel, playDuel, refreshDuels, resolveDuel, revealDuel } from "../game";
import { useStore } from "../store";
import { FiberDuels } from "./FiberDuels";
import { Sprite } from "./Sprite";
import { WalletButton } from "./Wallet";

const D = duel.D;
const tokenName = (t: number, zh: boolean) => (t === 6 ? (zh ? "灰烬碎片" : "Ash shard") : PAGES[t].name[zh ? "zh" : "en"]);
const stakeText = (t: number, n: bigint, zh: boolean) => `${n} × ${tokenName(t, zh)}`;
const cards = (l: number[], zh: boolean) => (l.length ? l.map((c) => `L${c + 1}`).join(" ") : zh ? "不带卡" : "no cards");
const MEDIAN_LAG = 300;
const WINDOWS = [
  { secs: 900, zh: "15 分钟", en: "15 min" },
  { secs: 3600, zh: "1 小时", en: "1 hour" },
  { secs: 86400, zh: "1 天", en: "1 day" },
];

function useNow() {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const left = (secs: number, zh: boolean) => {
  if (secs <= 0) return zh ? "已到期" : "over";
  const m = Math.ceil(secs / 60);
  return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
};

export function DuelScreen() {
  const { profile, go, wallet, duels, duelsLoading, chainStatus } = useStore();
  const zh = profile.lang === "zh";
  const held = (t: number) => (wallet ? wallet.tokens[t] : 0n);
  const [stake, setStake] = useState({ token: 6, amount: 1 });
  const [ask, setAsk] = useState({ token: 6, amount: 1 });
  const [loadout, setLoadout] = useState<number[]>([]);
  const [opponent, setOpponent] = useState("");
  const [win, setWin] = useState(900);
  const [secrets, setSecrets] = useState<Record<string, boolean>>({});
  // EMB stakes over Fiber first: high-frequency play stays off L1. Cards are staked on L1.
  const [mode, setMode] = useState<"fiber" | "cards">(fiber.enabled() ? "fiber" : "cards");
  const now = useNow();

  useEffect(() => {
    void refreshDuels();
  }, [wallet?.lockHash]);
  useEffect(() => {
    void (async () => {
      const out: Record<string, boolean> = {};
      for (const dc of duels ?? []) out[duel.duelId(dc)] = !!(await duelSecret(duel.duelId(dc)));
      setSecrets(out);
    })();
  }, [duels]);

  const me = wallet?.lockHash ?? "";
  // Mine: matches I play, and offers I made. An offer that names me is a challenge to accept.
  const mine = (duels ?? []).filter((dc) => (dc.duel.matched ? duel.sideOf(dc.duel, me) !== null : dc.duel.sides[0].lockHash === me));
  const open = (duels ?? []).filter(
    (dc) => !dc.duel.matched && dc.duel.sides[0].lockHash !== me && (dc.duel.sides[1].lockHash === "0x" + "00".repeat(32) || dc.duel.sides[1].lockHash === me),
  );
  const toggle = (c: number) => setLoadout((l) => (l.includes(c) ? l.filter((x) => x !== c) : l.length >= 3 || held(c) <= 0n ? l : [...l, c].sort()));
  const canOffer = !!wallet && held(stake.token) >= BigInt(stake.amount) && stake.amount > 0 && ask.amount > 0;

  const submitOffer = async () => {
    let opp: string | undefined;
    if (opponent.trim()) {
      try {
        opp = await duel.lockHashOf(opponent);
      } catch {
        useStore.getState().notify(zh ? "对手地址无效" : "Not a valid address", "error");
        return;
      }
    }
    await offerDuel({ stake: { token: stake.token, amount: BigInt(stake.amount) }, loadout, ask: { token: ask.token, amount: BigInt(ask.amount) }, opponent: opp, commitWindow: win, revealWindow: win });
  };

  const tokenSelect = (v: { token: number; amount: number }, set: (v: { token: number; amount: number }) => void, limit: boolean) => (
    <span className="row" style={{ gap: 4 }}>
      <select value={v.token} onChange={(e) => set({ ...v, token: Number(e.target.value) })}>
        {[0, 1, 2, 3, 4, 5, 6].map((t) => (
          <option key={t} value={t}>
            {tokenName(t, zh)}
            {limit ? ` (×${held(t)})` : ""}
          </option>
        ))}
      </select>
      <input type="number" min={1} max={99} value={v.amount} style={{ width: 44 }} onChange={(e) => set({ ...v, amount: Math.max(1, Number(e.target.value) || 1) })} />
    </span>
  );

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-2.png)" }}>
      <div className="row">
        <h1>{zh ? "对决" : "Duels"}</h1>
        <span className="muted" style={{ marginLeft: 8 }}>
          {zh ? "同一个种子，各打一局；比通关、再比清算值、再比余烬。赢家拿走双方押注。" : "One seed, one run each: cleared first, then settlement, then Embers. The winner takes both stakes."}
        </span>
        <span className="grow" />
        {fiber.enabled() && (
          <>
            <button className={`btn ${mode === "fiber" ? "orange" : ""}`} id="duel-mode-fiber" onClick={() => setMode("fiber")}>
              {zh ? "押 EMB（Fiber）" : "EMB stakes (Fiber)"}
            </button>
            <button className={`btn ${mode === "cards" ? "orange" : ""}`} id="duel-mode-cards" onClick={() => setMode("cards")}>
              {zh ? "押卡（L1）" : "Card stakes (L1)"}
            </button>
          </>
        )}
        {mode === "cards" && (
          <button className="btn" disabled={duelsLoading} onClick={() => void refreshDuels()}>
            {duelsLoading ? "…" : zh ? "刷新" : "Refresh"}
          </button>
        )}
        <button className="btn" onClick={() => go("title")}>
          {zh ? "返回" : "Back"}
        </button>
      </div>
      {mode === "fiber" ? (
        !wallet ? (
          <div className="row" style={{ marginTop: 8 }}>
            <span className="muted grow">{zh ? "连接钱包后可以发起或接受对决。" : "Connect a wallet to offer or accept a duel."}</span>
            <WalletButton />
          </div>
        ) : (
          <FiberDuels />
        )
      ) : !duel.DUELS || chainStatus !== "ready" ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {zh ? "对决只在链上进行：需要能连到测试网。" : "Duels happen on chain: this page needs to reach the testnet."}
        </p>
      ) : !wallet ? (
        <div className="row" style={{ marginTop: 8 }}>
          <span className="muted grow">{zh ? "连接钱包后可以发起或接受对决。" : "Connect a wallet to offer or accept a duel."}</span>
          <WalletButton />
        </div>
      ) : (
        <div className="row" style={{ marginTop: 6, alignItems: "stretch", gap: 8 }}>
          <div className="panel" style={{ width: 318 }}>
            <h2>{zh ? "发起对决" : "Offer a duel"}</h2>
            <div className="row" style={{ marginTop: 4 }}>
              <span className="grow">{zh ? "我押" : "I stake"}</span>
              {tokenSelect(stake, setStake, true)}
            </div>
            <div className="row" style={{ marginTop: 4 }}>
              <span className="grow">{zh ? "对方押" : "They stake"}</span>
              {tokenSelect(ask, setAsk, false)}
            </div>
            <div style={{ marginTop: 4 }}>{zh ? "我带的账本卡（接受对决时也用这里的选择）" : "Cards I bring (also used when accepting)"}</div>
            <div className="row" style={{ gap: 2, marginTop: 2 }}>
              {PAGES.slice(0, 6).map((p, id) => (
                <div key={id} className={`card-pick small ${loadout.includes(id) ? "on" : ""} ${held(id) <= 0n ? "off" : ""}`} onClick={() => toggle(id)} title={p.name[profile.lang]}>
                  <Sprite k={p.key} scale={0.5} />
                </div>
              ))}
            </div>
            <div className="row" style={{ marginTop: 4 }}>
              <span className="grow">{zh ? "时限（承诺、揭示各）" : "Time (commit, reveal each)"}</span>
              <select value={win} onChange={(e) => setWin(Number(e.target.value))}>
                {WINDOWS.map((w) => (
                  <option key={w.secs} value={w.secs}>
                    {zh ? w.zh : w.en}
                  </option>
                ))}
              </select>
            </div>
            <input
              style={{ width: "100%", marginTop: 4 }}
              placeholder={zh ? "指定对手地址（留空 = 任何人）" : "Opponent's address (empty = anyone)"}
              value={opponent}
              onChange={(e) => setOpponent(e.target.value)}
            />
            <button className="btn orange" style={{ marginTop: 6, width: "100%" }} disabled={!canOffer} onClick={() => void submitOffer()}>
              {zh ? "发起（签名一次）" : "Offer (one signature)"}
            </button>
            <p className="muted" style={{ marginTop: 4 }}>
              {zh
                ? "每份押注是一个约 170 CKB 的 Cell，连同代币归赢家；发起方另付约 490 CKB 押金，结算后退回。"
                : "Each stake is a cell of about 170 CKB that goes to the winner with its tokens; the offerer also pays a deposit of about 490 CKB, returned at the end."}
            </p>
          </div>

          <div className="panel scroll" style={{ flex: 1, maxHeight: 300 }}>
            <h2>{zh ? "我的对决" : "My duels"}</h2>
            {mine.length === 0 && <p className="muted">{zh ? "还没有。" : "None yet."}</p>}
            {mine.map((dc) => (
              <MatchRow key={dc.cell.outPoint.txHash} dc={dc} me={me} zh={zh} now={now} hasTape={!!secrets[duel.duelId(dc)]} />
            ))}
            <h2 style={{ marginTop: 8 }}>{zh ? "可以接受的挑战" : "Open challenges"}</h2>
            {open.length === 0 && <p className="muted">{zh ? "暂时没有。" : "None right now."}</p>}
            {open.map((dc) => {
              const [a, b] = dc.duel.sides;
              const enough = held(b.token) >= b.amount;
              return (
                <div key={dc.cell.outPoint.txHash} className="row" style={{ marginTop: 3 }}>
                  <span className="grow">
                    {zh ? "对方押" : "They stake"} <span className="orange">{stakeText(a.token, a.amount, zh)}</span> · {cards(a.loadout, zh)} · {zh ? "要你押" : "you stake"}{" "}
                    <span className="orange">{stakeText(b.token, b.amount, zh)}</span>
                  </span>
                  <button className="btn orange" disabled={!enough} onClick={() => void acceptDuel(dc, loadout)}>
                    {enough ? (zh ? `接受并开打（带 ${cards(loadout, zh)}）` : `Accept and play (${cards(loadout, zh)})`) : zh ? "代币不足" : "Not enough"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function MatchRow({ dc, me, zh, now, hasTape }: { dc: duel.DuelCell; me: string; zh: boolean; now: number; hasTape: boolean }) {
  const d = dc.duel;
  const id = duel.duelId(dc);
  const side = duel.sideOf(d, me)!;
  const other = 1 - side;
  const [a, b] = d.sides;
  const head = (
    <span className="grow">
      <span className="orange">{stakeText(a.token, a.amount, zh)}</span> vs <span className="orange">{stakeText(b.token, b.amount, zh)}</span>
      <span className="muted"> · {zh ? (side === 0 ? "我发起" : "我接受") : side === 0 ? "mine" : "accepted"}</span>
    </span>
  );
  if (!d.matched) {
    return (
      <div className="row" style={{ marginTop: 3 }}>
        {head}
        <span className="muted">{zh ? "等对手接受" : "waiting for a taker"}</span>
        <button className="btn" onClick={() => void cancelDuel(dc)}>
          {zh ? "撤回" : "Withdraw"}
        </button>
      </div>
    );
  }
  const mineE = d.entries[side];
  const theirs = d.entries[other];
  // CKB judges a `since` time by the median of the last 37 blocks, a few minutes
  // behind the clock: offer Close and Settle only once that has passed too.
  const commitLeft = d.originSet ? D.commitDeadline(d) + MEDIAN_LAG - now : null;
  const revealLeft = d.originSet ? D.revealDeadline(d) + MEDIAN_LAG - now : null;
  const entryText = (e: duel.D.Entry) =>
    e.revealed
      ? `${e.status === 0 ? (zh ? "通关" : "cleared") : e.status === 1 ? (zh ? "熄灭" : "extinguished") : zh ? "放弃" : "conceded"} · ${e.settlement} · ${e.embers}E`
      : D.committed(e)
        ? zh
          ? "已承诺"
          : "committed"
        : zh
          ? "未承诺"
          : "not committed";
  let action: [string, () => void] | null = null;
  const bothRevealed = d.entries[0].revealed && d.entries[1].revealed;
  if (bothRevealed || (revealLeft !== null && revealLeft <= 0 && d.phase === 1)) {
    const w = D.winner(d);
    action = [w === null ? (zh ? "平局：各自取回" : "Tie: take back") : w === side ? (zh ? "我赢了：领取" : "I won: collect") : zh ? "结算（对方赢）" : "Settle (they won)", () => void resolveDuel(id)];
  } else if (d.phase === 0 && !D.committed(mineE)) {
    action = hasTape ? [zh ? "提交承诺" : "Commit", () => void commitDuel(id)] : [zh ? "开打" : "Play", () => void playDuel(id)];
  } else if (d.phase === 0 && commitLeft !== null && commitLeft <= 0) {
    action = [zh ? "结束承诺期" : "Close commits", () => void closeDuel(id)];
  } else if (d.phase === 1 && D.committed(mineE) && !mineE.revealed && hasTape) {
    action = [zh ? "揭示" : "Reveal", () => void revealDuel(id)];
  }
  const clock =
    d.phase === 0
      ? commitLeft !== null && `${zh ? "承诺截止" : "commits close"} ${left(commitLeft, zh)}`
      : revealLeft !== null && !bothRevealed && `${zh ? "揭示截止" : "reveals close"} ${left(revealLeft, zh)}`;
  return (
    <div style={{ marginTop: 4 }}>
      <div className="row">
        {head}
        {action && (
          <button className="btn orange" onClick={action[1]}>
            {action[0]}
          </button>
        )}
      </div>
      <div className="muted">
        {zh ? "我" : "Me"}: {entryText(mineE)} · {zh ? "对手" : "Rival"}: {entryText(theirs)}
        {clock ? ` · ${clock}` : ""}
      </div>
    </div>
  );
}
