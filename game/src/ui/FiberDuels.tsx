import { useEffect, useState } from "react";
import * as fduel from "../chain/fiberDuel";
import { PAGES } from "../content";
import { acceptFiberDuel, cancelFiberDuel, connectFiber, duelSecret, offerFiberDuel, payFiberStake, playFiberDuel, refreshFiberDuels } from "../game";
import { useStore } from "../store";
import { Sprite } from "./Sprite";

const EMB = 100_000_000n;
const emb = (v: string | bigint) => (BigInt(v) / EMB).toString();
const cards = (l: number[], zh: boolean) => (l.length ? l.map((c) => `L${c + 1}`).join(" ") : zh ? "不带卡" : "no cards");
const COMMIT = [
  { secs: 900, zh: "15 分钟", en: "15 min" },
  { secs: 1800, zh: "30 分钟", en: "30 min" },
  { secs: 3600, zh: "1 小时", en: "1 hour" },
  { secs: 4 * 3600, zh: "4 小时", en: "4 hours" },
];
const REVEAL_SECS = 600;

const minutesLeft = (ms: number | undefined, zh: boolean) => {
  if (ms === undefined) return "";
  const m = Math.ceil((ms - Date.now()) / 60_000);
  return m <= 0 ? (zh ? "已到期" : "over") : `${m} min`;
};

/** EMB duels: the stakes are Fiber payments, the operator referees, nothing is signed. */
export function FiberDuels() {
  const { profile, wallet, fiber, fiberDuels, go } = useStore();
  const zh = profile.lang === "zh";
  const held = (t: number) => (wallet ? wallet.tokens[t] : 0n);
  const [stake, setStake] = useState(500);
  const [loadout, setLoadout] = useState<number[]>([]);
  const [win, setWin] = useState(1800);
  const [secrets, setSecrets] = useState<Record<string, boolean>>({});
  const [, tick] = useState(0);

  useEffect(() => {
    void refreshFiberDuels();
    const t = setInterval(() => {
      void refreshFiberDuels();
      tick((n) => n + 1);
    }, 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    void (async () => {
      const out: Record<string, boolean> = {};
      for (const d of fiberDuels.list) out[d.id] = !!(await duelSecret(d.id));
      setSecrets(out);
    })();
  }, [fiberDuels.list]);

  const me = wallet?.lockHash ?? "";
  // Active duels first; of the finished ones only the last few.
  const over = (d: fduel.FiberDuel) => ["done", "void", "cancelled"].includes(d.state);
  const mineAll = fiberDuels.list.filter((d) => fduel.sideOf(d, me) !== null);
  const mine = [...mineAll.filter((d) => !over(d)), ...mineAll.filter(over).slice(0, 2)];
  const open = fiberDuels.list.filter((d) => d.state === "open" && fduel.sideOf(d, me) === null);
  const min = Number(BigInt(fiberDuels.minStake ?? (200n * EMB).toString()) / EMB);
  const toggle = (c: number) => setLoadout((l) => (l.includes(c) ? l.filter((x) => x !== c) : l.length >= 3 || held(c) <= 0n ? l : [...l, c].sort()));
  const ready = fiber.state === "ready" && !!fiber.node;

  return (
    <div className="row" style={{ marginTop: 6, alignItems: "stretch", gap: 8 }}>
      <div className="panel" style={{ width: 318 }}>
        <h2>{zh ? "发起 EMB 对决" : "Offer an EMB duel"}</h2>
        {!ready && (
          <div className="row" style={{ marginTop: 4 }}>
            <span className="muted grow">
              {fiber.state === "ready"
                ? zh
                  ? "押注从你自己的 Fiber 节点付：先在 Fiber 页填上节点地址。"
                  : "Stakes are paid from your own Fiber node: add it on the Fiber screen."
                : zh
                  ? "先连接 Fiber（登记一次）。"
                  : "Connect Fiber first (one registration)."}
            </span>
            {fiber.state === "ready" ? (
              <button className="btn" onClick={() => go("fiber")}>
                Fiber
              </button>
            ) : (
              <button className="btn orange" id="fduel-connect" disabled={fiber.state === "connecting"} onClick={() => void connectFiber()}>
                {fiber.state === "connecting" ? "…" : zh ? "连接 Fiber" : "Connect Fiber"}
              </button>
            )}
          </div>
        )}
        <div className="row" style={{ marginTop: 4 }}>
          <span className="grow">{zh ? "每方押（EMB，经 Fiber）" : "Each side stakes (EMB, over Fiber)"}</span>
          <input id="fduel-stake" type="number" min={min} max={100000} value={stake} style={{ width: 80 }} onChange={(e) => setStake(Math.max(0, Number(e.target.value) || 0))} />
        </div>
        <div style={{ marginTop: 4 }}>{zh ? "我带的账本卡（接受时也用这里的选择）" : "Cards I bring (also used when accepting)"}</div>
        <div className="row" style={{ gap: 2, marginTop: 2 }}>
          {PAGES.slice(0, 6).map((p, id) => (
            <div key={id} className={`card-pick small ${loadout.includes(id) ? "on" : ""} ${held(id) <= 0n ? "off" : ""}`} onClick={() => toggle(id)} title={p.name[profile.lang]}>
              <Sprite k={p.key} scale={0.5} />
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 4 }}>
          <span className="grow">{zh ? "打完并提交的时限" : "Time to play and commit"}</span>
          <select value={win} onChange={(e) => setWin(Number(e.target.value))}>
            {COMMIT.map((w) => (
              <option key={w.secs} value={w.secs}>
                {zh ? w.zh : w.en}
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn orange"
          id="fduel-offer"
          style={{ marginTop: 6, width: "100%" }}
          disabled={!ready || stake < min}
          onClick={() => void offerFiberDuel({ stake: BigInt(stake) * EMB, loadout, commitWindowS: win, revealWindowS: REVEAL_SECS })}
        >
          {zh ? "发起（不用签名）" : "Offer (no signature)"}
        </button>
        <p className="muted" style={{ marginTop: 4 }}>
          {zh
            ? "不上 L1，不用 CKB。双方都从自己的节点付押注；页面先向 LSP 核实：你的押注只能用对手的原像结算。赢家经 Fiber 收到对方的押注，自己的押注退回；平局都退回。"
            : "Nothing on L1, no CKB. Both stake from their own node; the page first checks with the LSP that your stake settles only with your opponent's preimage. The winner gets the other stake over Fiber and their own back; a draw returns both."}
        </p>
      </div>

      <div className="panel scroll" style={{ flex: 1, maxHeight: 300 }}>
        <h2>{zh ? "我的 EMB 对决" : "My EMB duels"}</h2>
        {fiberDuels.error && <p className="red">{fiberDuels.error}</p>}
        {mine.length === 0 && <p className="muted">{zh ? "还没有。" : "None yet."}</p>}
        {mine.map((d) => (
          <FiberRow key={d.id} d={d} me={me} zh={zh} hasTape={!!secrets[d.id]} status={fiberDuels.status[d.id]} />
        ))}
        <h2 style={{ marginTop: 8 }}>{zh ? "可以接受的 EMB 对决" : "Open EMB duels"}</h2>
        {open.length === 0 && <p className="muted">{zh ? "暂时没有。" : "None right now."}</p>}
        {open.map((d) => (
          <div key={d.id} className="row fduel-open" data-id={d.id} style={{ marginTop: 3 }}>
            <span className="grow">
              {zh ? "各押" : "Each stakes"} <span className="orange">{emb(d.stake)} {d.unit}</span> · {zh ? "对方" : "they bring"} {cards(d.sides[0].loadout, zh)}
            </span>
            <button className="btn orange fduel-accept" disabled={!ready} onClick={() => void acceptFiberDuel(d, loadout)}>
              {zh ? `接受并付押注（带 ${cards(loadout, zh)}）` : `Accept and stake (${cards(loadout, zh)})`}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function FiberRow({ d, me, zh, hasTape, status }: { d: fduel.FiberDuel; me: string; zh: boolean; hasTape: boolean; status?: string }) {
  const side = fduel.sideOf(d, me)!;
  const mine = d.sides[side];
  const theirs = d.sides[1 - side];
  const result = (s?: fduel.FiberDuelSide) =>
    !s
      ? "—"
      : s.reveal
        ? `${s.reveal.status === "cleared" ? (zh ? "通关" : "cleared") : s.reveal.status === "extinguished" ? (zh ? "熄灭" : "extinguished") : zh ? "放弃" : "conceded"} · ${s.reveal.settlement} · ${s.reveal.embers}E`
        : s.commitment
          ? zh
            ? "已承诺"
            : "committed"
          : d.state === "staking"
            ? s.staked
              ? zh
                ? "已付押注"
                : "staked"
              : zh
                ? "未付押注"
                : "not staked"
            : zh
              ? "未承诺"
              : "not committed";
  let action: [string, () => void, string] | null = null;
  let line = "";
  switch (d.state) {
    case "open":
      line = zh ? "等对手接受" : "waiting for a taker";
      action = [zh ? "撤回" : "Withdraw", () => void cancelFiberDuel(d), "fduel-cancel"];
      break;
    case "staking":
      line = `${zh ? "付押注截止" : "stakes close"} ${minutesLeft(d.stakeDeadlineMs, zh)}`;
      if (!mine.staked) action = [zh ? `付押注 ${emb(d.stake)} ${d.unit}（Fiber）` : `Stake ${emb(d.stake)} ${d.unit} (Fiber)`, () => void payFiberStake(d), "fduel-pay"];
      else line = zh ? "等对手付押注" : "waiting for your opponent's stake";
      break;
    case "playing":
      if (!hasTape && !mine.commitment) action = [zh ? "开打" : "Play", () => void playFiberDuel(d), "fduel-play"];
      line = mine.reveal
        ? zh
          ? "已揭示，等对手或揭示期结束"
          : "revealed; waiting for the other reveal or the deadline"
        : fduel.revealOpen(d)
          ? `${zh ? "揭示截止" : "reveals close"} ${minutesLeft(d.revealDeadlineMs, zh)}`
          : `${zh ? "承诺截止" : "commits close"} ${minutesLeft(d.commitDeadlineMs, zh)}`;
      break;
    case "paying":
      line = d.winner === side ? (zh ? "你赢了：运营方正经 LSP 付给你" : "You won: the operator is paying you through the LSP") : zh ? "对手赢了：正在结算" : "Your opponent won: settling";
      break;
    case "done":
      line =
        d.winner === null
          ? zh
            ? "平局或没人揭示：押注都已退回"
            : "A draw, or nobody revealed: both stakes returned"
          : d.winner === side
            ? zh
              ? `你赢了 ${emb(d.stake)} ${d.unit}（见 Fiber 页）`
              : `You won ${emb(d.stake)} ${d.unit} (see the Fiber screen)`
            : zh
              ? "对手赢了：你的押注已结算给对手"
              : "Your opponent won: your stake settled to them";
      break;
    default:
      line = d.note ?? d.state;
  }
  return (
    <div className="fduel-mine" data-id={d.id} data-state={d.state} data-winner={d.winner ?? ""} style={{ marginTop: 4 }}>
      <div className="row">
        <span className="grow">
          <span className="orange">
            {emb(d.stake)} {d.unit}
          </span>
          <span className="muted"> · {zh ? (side === 0 ? "我发起" : "我接受") : side === 0 ? "mine" : "accepted"} · {line}</span>
        </span>
        {action && (
          <button className={`btn orange ${action[2]}`} onClick={action[1]}>
            {action[0]}
          </button>
        )}
      </div>
      <div className="muted">
        {zh ? "我" : "Me"}: {result(mine)} · {zh ? "对手" : "Rival"}: {result(theirs)}
        {status && !["done", "void", "cancelled"].includes(d.state) ? ` · ${status}` : ""}
      </div>
    </div>
  );
}
