import { useState } from "react";
import { PAGES } from "../content";
import { deleteTape, recKey, startReplay, submitRecord, verifyHex } from "../game";
import { txLink } from "../chain/chain";
import { t } from "../i18n";
import { useStore } from "../store";
import { payoutText } from "./Result";

export function History() {
  const { history, profile, go, notify, recording } = useStore();
  const lang = profile.lang;
  const [paste, setPaste] = useState("");
  const [out, setOut] = useState<string | null>(null);

  const verify = (hex: string, expect?: string) => {
    const { verdict, size, decoded } = verifyHex(hex);
    if (!verdict.ok) return `✘ ${t("invalid", lang)}: ${verdict.error}`;
    const n = "actions" in decoded ? decoded.actions.length : 0;
    const base = `${t(verdict.status as "cleared", lang)} · ${verdict.fights_passed}/9 · ${verdict.total_settlement.toLocaleString("en-US")} · ${size} ${t("bytes", lang)} · ${n} ${t("actions", lang)}`;
    if (expect && verdict.state_hash !== expect) return `✘ ${t("mismatch", lang)} ${base}`;
    return `✔ ${t("verified", lang)} · ${base}\nstate hash ${verdict.state_hash}`;
  };

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-2.png)", display: "flex", flexDirection: "column" }}>
      <div className="row">
        <h1>{t("history", lang)}</h1>
        <span className="grow" />
        <button className="btn" onClick={() => go("title")}>
          {t("back", lang)}
        </button>
      </div>
      <p className="muted">
        {lang === "zh"
          ? "每局的全部操作都记在磁带里：种子来源 + 操作序列。任何人用同一个规则引擎重放，都会得到同样的结果。"
          : "A tape holds the seed source and every action of a run. Anyone replaying it with the same rules engine gets the same result."}
      </p>
      <div className="scroll grow" style={{ minHeight: 0 }}>
        {history.length === 0 && <p className="muted">{t("no_tapes", lang)}</p>}
        <table className="grid">
          <tbody>
            {history.map((h) => (
              <tr key={h.id + h.date}>
                <td className="muted">{new Date(h.date).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                <td className={h.status === "cleared" ? "orange" : "red"}>{t(h.status as "cleared", lang)}</td>
                <td>{h.fights_passed}/9</td>
                <td>{h.total_settlement.toLocaleString("en-US")}</td>
                <td className="muted">{h.loadout.map((id) => PAGES[id].name[lang]).join(", ") || "—"}</td>
                <td className="muted">
                  {payoutText(h.payout, lang)}
                  {h.chain && (
                    <>
                      {" · "}
                      <a className="gold" href={txLink(h.chain.claimTx ?? h.chain.closeTx ?? h.chain.openTx)} target="_blank" rel="noreferrer">
                        {h.chain.claimTx ? (lang === "zh" ? "已领取" : "claimed") : h.chain.closeTx ? (lang === "zh" ? "已上链" : "recorded") : lang === "zh" ? "已开局" : "opened"}
                      </a>
                    </>
                  )}
                </td>
                <td>
                  <div className="row" style={{ gap: 2 }}>
                    {h.chain && (!h.chain.closeTx || (h.chain.payout && !h.chain.claimTx)) && (
                      <button className="btn orange" disabled={recording.includes(recKey(h))} onClick={() => void submitRecord(h)}>
                        {lang === "zh" ? "上链" : "Record"}
                      </button>
                    )}
                    <button className="btn" onClick={() => startReplay(h.hex)}>
                      {t("replay", lang)}
                    </button>
                    <button className="btn" onClick={() => setOut(verify(h.hex, h.state_hash))}>
                      {t("verify", lang)}
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(h.hex);
                        notify(lang === "zh" ? "已复制十六进制" : "Hex copied", "good");
                      }}
                    >
                      hex
                    </button>
                    <button className="btn" onClick={() => void deleteTape(h.id)}>
                      ✕
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel plain" style={{ marginTop: 6 }}>
        <div className="row">
          <h2 className="grow">{t("import_tape", lang)}</h2>
          <button className="btn gold" disabled={!paste.trim()} onClick={() => setOut(verify(paste.trim()))}>
            {t("verify", lang)}
          </button>
          <button className="btn" disabled={!paste.trim()} onClick={() => !startReplay(paste.trim()) && setOut(`✘ ${t("invalid", lang)}`)}>
            {t("replay", lang)}
          </button>
        </div>
        <textarea className="tape" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="03 …" />
        {out && (
          <div className={out.startsWith("✔") ? "orange" : "red"} style={{ whiteSpace: "pre-line" }}>
            {out}
          </div>
        )}
      </div>
    </div>
  );
}
