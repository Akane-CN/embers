import { useState } from "react";
import { PAGES } from "../content";
import { commitDuel, startReplay, submitRecord, verifyHex } from "../game";
import { BountyLine } from "./FiberScreen";
import { KEYLESS_CLAIM, txLink } from "../chain/chain";
import type { TapeRecord } from "../store";
import { t } from "../i18n";
import { useStore, type Payout } from "../store";
import { Sprite } from "./Sprite";

export function payoutText(p: Payout | null, lang: "en" | "zh") {
  if (!p || p.kind === "none") return t("nothing", lang);
  if (p.kind === "shards") return `${p.n} ${t("shard", lang)}`;
  return `${PAGES[p.card].name[lang]}${p.tier === "lower" ? (lang === "zh" ? "（降一档）" : " (one tier lower)") : ""}`;
}

export function download(name: string, hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Result() {
  const { result, profile, go } = useStore();
  const lang = profile.lang;
  const [check, setCheck] = useState<string | null>(null);
  if (!result) return null;
  const ok = result.status === "cleared";
  const decoded = verifyHex(result.hex).decoded;
  const actions = "actions" in decoded ? decoded.actions.length : 0;
  return (
    <div className="screen dim" style={{ backgroundImage: `url(bg/${ok ? "title" : "night-3"}.png)` }}>
      <h1 className={ok ? "orange" : "red"} style={{ fontSize: 24 }}>
        {t(result.status as "cleared", lang)}
      </h1>
      <div className="row" style={{ marginTop: 10, alignItems: "flex-start", gap: 12 }}>
        <div className="panel" style={{ width: 280 }}>
          <table className="grid">
            <tbody>
              <tr>
                <td>{t("fights_passed", lang)}</td>
                <td className="orange">{result.fights_passed} / 9</td>
              </tr>
              <tr>
                <td>{t("total_settlement", lang)}</td>
                <td>{result.total_settlement.toLocaleString("en-US")}</td>
              </tr>
              <tr>
                <td>{t("final_embers", lang)}</td>
                <td className="orange">{result.embers}</td>
              </tr>
              <tr>
                <td>{t("final_debt", lang)}</td>
                <td className="red">{result.debt}</td>
              </tr>
              <tr>
                <td>{lang === "zh" ? "携带账本卡" : "Ledger cards"}</td>
                <td>{result.loadout.length ? result.loadout.map((id) => PAGES[id].name[lang]).join(", ") : "—"}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="panel" style={{ flex: 1 }}>
          <h2>{result.duel ? (lang === "zh" ? "押卡对决" : "Duel") : t("commission", lang)}</h2>
          <div className="row" style={{ marginTop: 4 }}>
            {result.payout?.kind === "card" && <Sprite k={PAGES[result.payout.card].art} />}
            <div className="col">
              {result.duel ? (
                <>
                  <span className="orange">{lang === "zh" ? "对决：奖品是双方押注" : "Duel: the prize is both stakes"}</span>
                  <span className="muted">
                    {result.duel.fiber
                      ? lang === "zh"
                        ? "磁带和盐值保存在这台设备上。页面已自动把承诺（一个哈希）交给运营方；双方都承诺后自动揭示，运营方用同一个引擎重放裁判。赢家经 Fiber 收到对方的 EMB 押注。不用签名。"
                        : "Your tape and salt stay on this device. The page has sent the operator your commitment (a hash); once both have committed it reveals by itself, and the operator replays both with the same engine. The winner gets the other EMB stake over Fiber. No signature."
                      : lang === "zh"
                        ? "磁带和盐值保存在这台设备上。先提交承诺（只公开哈希），双方都承诺后再揭示，由链上脚本重放比较。"
                        : "Your tape and salt stay on this device. Commit first (only a hash goes on chain); once both have committed, reveal it and the script replays it."}
                  </span>
                  <div className="row" style={{ marginTop: 4 }}>
                    {!result.duel.fiber && (
                      <button className="btn orange" onClick={() => void commitDuel(result.duel!.id)}>
                        {lang === "zh" ? "提交承诺" : "Commit"}
                      </button>
                    )}
                    <button className="btn" onClick={() => go("duel")}>
                      {lang === "zh" ? "去对决页" : "Open Duels"}
                    </button>
                  </div>
                </>
              ) : result.chain ? (
                <ChainSteps record={result} lang={lang} />
              ) : (
                <>
                  <span className="orange">
                    {t("received", lang)}: {payoutText(result.payout, lang)}
                  </span>
                  <span className="muted">
                    {lang === "zh"
                      ? "离线练习：磁带在本地重放验证通过后发放到本设备的收藏。"
                      : "Practice: granted to this device's collection after the tape replays to the same result."}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="panel plain" style={{ marginTop: 10 }}>
        <h2>
          {lang === "zh" ? "本局磁带" : "This run's tape"} · {result.hex.length / 2} {t("bytes", lang)} · {actions} {t("actions", lang)}
        </h2>
        <div className="mono" style={{ maxHeight: 44, overflow: "hidden" }}>
          {result.hex}
        </div>
        <div className="muted">state hash {result.state_hash}</div>
        {check && <div className={check.startsWith("✔") ? "orange" : "red"}>{check}</div>}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="btn gold"
          onClick={() => {
            const v = verifyHex(result.hex).verdict;
            setCheck(v.ok && v.state_hash === result.state_hash ? `✔ ${t("verified", lang)} · ${t(v.status as "cleared", lang)} · ${v.fights_passed}/9` : `✘ ${t("mismatch", lang)}`);
          }}
        >
          {t("verify", lang)}
        </button>
        <button className="btn" onClick={() => startReplay(result.hex)}>
          {t("replay", lang)}
        </button>
        <button
          className="btn"
          onClick={() => {
            navigator.clipboard?.writeText(result.hex).then(
              () => useStore.getState().notify(lang === "zh" ? "已复制磁带十六进制" : "Tape hex copied", "good"),
              () => download(`embers-${result.id}.tape`, result.hex),
            );
          }}
        >
          {lang === "zh" ? "复制磁带" : "Copy tape"}
        </button>
        <span className="grow" />
        <button className="btn" onClick={() => go("title")}>
          {t("to_title", lang)}
        </button>
        <button className="btn orange" onClick={() => go("ledger")}>
          {t("new_run", lang)}
        </button>
      </div>
    </div>
  );
}

/** A run on chain: opened, recorded (tape verified by the script), claimed (minted by the mint lock). */
export function ChainSteps({ record, lang }: { record: TapeRecord; lang: "en" | "zh" }) {
  const c = record.chain!;
  const zh = lang === "zh";
  const owed = c.payout ? payoutText(record.payout, lang) : t("nothing", lang);
  const done = !!c.closeTx && (!c.payout || !!c.claimTx);
  const step = (ok: boolean, label: string, hash?: string) => (
    <div className="row">
      <span style={{ color: ok ? "var(--t)" : "var(--s)", width: 12 }}>{ok ? "✔" : "○"}</span>
      <span className={ok ? "" : "muted"}>{label}</span>
      {hash && (
        <a className="gold" href={txLink(hash)} target="_blank" rel="noreferrer">
          {hash.slice(0, 10)}…
        </a>
      )}
    </div>
  );
  return (
    <>
      <span className="orange">
        {zh ? "应得" : "Earned"}: {owed}
      </span>
      {step(true, zh ? "链上开局" : "Opened on chain", c.openTx)}
      {step(!!c.closeTx, zh ? "结果上链（脚本重放磁带验证）" : "Result recorded (the script replays the tape)", c.closeTx)}
      {c.payout && step(!!c.claimTx, zh ? "领取（铸币 lock 铸出奖励）" : "Claimed (the mint lock mints the reward)", c.claimTx)}
      <BountyLine record={record} zh={zh} />
      {!done && (
        <button className="btn orange" style={{ alignSelf: "flex-start", marginTop: 3 }} onClick={() => void submitRecord(record)}>
          {c.closeTx ? (zh ? "领取奖励" : "Claim reward") : c.payout ? (zh ? `记上链并领取（签名${KEYLESS_CLAIM ? "一" : "两"}次）` : `Record and claim (${KEYLESS_CLAIM ? "one signature" : "two signatures"})`) : zh ? "把结果记上链" : "Record on chain"}
        </button>
      )}
    </>
  );
}
