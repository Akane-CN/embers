import { useState } from "react";
import { FAUCET, MIN_CKB, ckbText, grantAmount, sponsor } from "../chain/chain";
import { PAGES } from "../content";
import { claimResultCell, craft, getGrant, newChainRun, newRun, payoutOf, playOpenRun } from "../game";
import { t } from "../i18n";
import { owned, useStore } from "../store";
import { Sprite } from "./Sprite";
import { WalletButton } from "./Wallet";

const RARITY_COLOR = { common: "var(--b)", rare: "var(--t)", legendary: "var(--v)" };
const TOKEN_NAME = (t: number, zh: boolean) => (t === 6 ? (zh ? "灰烬碎片" : "Ash shard") : PAGES[t].name[zh ? "zh" : "en"]);

export function LedgerScreen() {
  const { profile, go, notify, chainStatus, chainMode, wallet, set } = useStore();
  const lang = profile.lang;
  const zh = lang === "zh";
  const [picked, setPicked] = useState<number[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const info = PAGES[hover ?? picked[picked.length - 1] ?? 0];
  const onChain = chainStatus === "ready" && chainMode;
  // On chain the collection is the wallet's tokens; in practice, the local save.
  const count = (id: number) => (onChain ? Number(wallet?.tokens[id] ?? 0n) : owned(profile, id));
  const shards = onChain ? Number(wallet?.tokens[6] ?? 0n) : profile.shards;
  const lowFunds = onChain && wallet && wallet.ckb < MIN_CKB;

  const toggle = (id: number) => {
    if (count(id) <= 0) return;
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id].sort()));
  };
  const setMode = (on: boolean) => {
    set({ chainMode: on });
    setPicked([]);
  };

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-1.png)" }}>
      <div className="row">
        <h1>{t("ledger", lang)}</h1>
        {chainStatus === "ready" && (
          <div className="row" style={{ gap: 2, marginLeft: 8 }}>
            <button className={`btn ${onChain ? "gold" : ""}`} onClick={() => setMode(true)}>
              {zh ? "链上（测试网）" : "On chain (testnet)"}
            </button>
            <button className={`btn ${!onChain ? "gold" : ""}`} onClick={() => setMode(false)}>
              {zh ? "离线练习" : "Practice"}
            </button>
          </div>
        )}
        <span className="grow" />
        <span className="muted">
          {t("shards", lang)} {shards}
        </span>
        {!onChain && (
          <button
            className="btn"
            disabled={profile.shards < 5}
            onClick={async () => {
              const c = await craft();
              if (c !== undefined) notify(`${t("received", lang)}: ${PAGES[c].name[lang]}`, "good");
            }}
          >
            {t("craft", lang)}
          </button>
        )}
        <button className="btn" onClick={() => go("title")}>
          {t("back", lang)}
        </button>
      </div>
      <p className="muted" style={{ marginTop: 4 }}>
        {t("loadout_hint", lang)}
        {onChain
          ? zh
            ? " 链上模式：只能带钱包里持有的卡。"
            : " On chain: bring only cards your wallet holds."
          : profile.unlockAll && <span className="orange"> · {t("unlock_all", lang)}</span>}
      </p>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        {PAGES.slice(0, 6).map((p, id) => {
          const n = count(id);
          const on = picked.includes(id);
          return (
            <div
              key={id}
              className={`card-pick ${on ? "on" : ""} ${n <= 0 ? "off" : ""}`}
              onClick={() => toggle(id)}
              onPointerEnter={() => setHover(id)}
              onPointerLeave={() => setHover(null)}
            >
              <Sprite k={p.key} />
              <span className="badge">{n > 0 ? `×${n}` : t("not_owned", lang)}</span>
            </div>
          );
        })}
      </div>
      <div className="row" style={{ marginTop: 8, alignItems: "stretch", gap: 8 }}>
        <div className="panel plain" style={{ width: 300, height: 96 }}>
          <h2 style={{ color: RARITY_COLOR[info.rarity] }}>
            {info.name[lang]} · {t(info.rarity, lang)}
          </h2>
          <p>{info.text[lang]}</p>
          <p className="muted">
            {zh ? "携带" : "Bringing"} {picked.length}/3 · {zh ? "账额" : "Dues"} +{picked.length * 5}%
          </p>
        </div>
        <div className="panel scroll" style={{ flex: 1, height: 96 }}>
          {onChain && wallet && (wallet.results.length > 0 || wallet.openRuns.length > 0) ? (
            <>
              {wallet.openRuns.length > 0 && <h2>{zh ? "已开局、未结束" : "Opened, not finished"}</h2>}
              {wallet.openRuns.map((r) => (
                <div key={r.txHash + r.index} className="row" style={{ marginTop: 2 }}>
                  <span className="grow muted">{r.txHash.slice(0, 12)}…</span>
                  <button className="btn orange" onClick={() => void playOpenRun(r)}>
                    {zh ? "继续" : "Play"}
                  </button>
                </div>
              ))}
              {wallet.results.length > 0 && <h2>{zh ? "待领取的奖励" : "Rewards to claim"}</h2>}
              {wallet.results.map((r) => {
                const p = payoutOf(r.data);
                return (
                  <div key={r.txHash + r.index} className="row" style={{ marginTop: 2 }}>
                    <span className="grow">{p ? `${p.amount} × ${TOKEN_NAME(p.token, zh)}` : zh ? "无奖励（仅取回容量）" : "nothing (capacity only)"}</span>
                    {p && (
                      <button className="btn orange" onClick={() => void claimResultCell(r)}>
                        {zh ? "领取" : "Claim"}
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <h2>{t("commission", lang)}</h2>
              <p className="muted">
                {zh
                  ? "开局后由本局种子抽取（普通 70% / 稀有 25% / 传说 5%），谁都选不了。"
                  : "Drawn from the run seed when the run opens (Common 70% / Rare 25% / Legendary 5%); nobody can choose it."}
              </p>
              <div>
                {t("comm_full", lang)}: {zh ? "委托的那张卡" : "the commission card"}
              </div>
              <div className="muted">
                {t("comm_debt", lang)}: {zh ? "降一档（普通降为 3 片碎片）" : "one tier lower (a Common becomes 3 shards)"}
              </div>
              <div className="muted">
                {t("comm_night", lang)}: 1 {t("shard", lang)}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span className="muted grow">
          {!onChain && `${t("seed_source", lang)}: ${t("seed_sim", lang)}`}
          {onChain && !wallet && (zh ? "连接钱包后开局：种子来自开局交易所在的区块。" : "Connect a wallet to open a run: the seed comes from the block that commits it.")}
          {onChain && wallet && !lowFunds && (zh ? `开局签名一次，记录结果签名一次，领奖不用签名。余额 ${ckbText(wallet.ckb)} CKB。` : `One signature to open, one to record; claiming needs none. Balance ${ckbText(wallet.ckb)} CKB.`)}
          {lowFunds && (
            <span className="red">
              {zh ? "测试网 CKB 不足（约需 700）。" : "Not enough testnet CKB (about 700 needed). "}
              {sponsor && (
                <button className="btn gold" style={{ margin: "0 4px" }} onClick={() => void getGrant()}>
                  {zh ? `领取新手赞助 ${ckbText(grantAmount())} CKB` : `Get a starter grant of ${ckbText(grantAmount())} CKB`}
                </button>
              )}
              <a className="gold" href={`${FAUCET}/?address=${wallet!.address}`} target="_blank" rel="noreferrer">
                {zh ? "或去水龙头" : "or use the faucet"}
              </a>
            </span>
          )}
        </span>
        {onChain && !wallet ? (
          <WalletButton />
        ) : (
          <button
            className="btn orange"
            style={{ padding: "6px 18px" }}
            disabled={!!lowFunds}
            onClick={() => void (onChain ? newChainRun(picked) : newRun(picked))}
          >
            {onChain ? (zh ? "链上开局" : "Open on chain") : t("begin", lang)}
          </button>
        )}
      </div>
    </div>
  );
}
