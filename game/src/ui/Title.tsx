import { DUELS } from "../chain/duel";
import { enabled as fiberEnabled } from "../chain/fiber";
import { continueRun, saveProfile } from "../game";
import { t } from "../i18n";
import { useStore } from "../store";
import { Sprite } from "./Sprite";
import { WalletButton } from "./Wallet";

export function Title() {
  const { profile, hasSaved, go } = useStore();
  const lang = profile.lang;
  return (
    <div className="screen" style={{ backgroundImage: "url(bg/title.png)" }}>
      <div className="row" style={{ position: "absolute", left: 24, top: 28, alignItems: "flex-end", gap: 10 }}>
        <Sprite k="logo/yujin.png" scale={2} />
        <Sprite k="logo/embers.png" scale={1} style={{ marginBottom: 4 }} />
      </div>
      <div className="muted" style={{ position: "absolute", left: 26, top: 92 }}>
        {t("title_sub", lang)}
      </div>
      <div className="col" style={{ position: "absolute", left: 24, top: 118, gap: 5 }}>
        {hasSaved && (
          <button className="btn menu orange" onClick={() => void continueRun()}>
            {t("continue", lang)}
          </button>
        )}
        <button className={`btn menu ${hasSaved ? "" : "orange"}`} onClick={() => go("ledger")}>
          {t("start", lang)}
        </button>
        {(DUELS || fiberEnabled()) && (
          <button className="btn menu" id="duel-menu" onClick={() => go("duel")}>
            {lang === "zh" ? "对决" : "Duels"}
          </button>
        )}
        <button className="btn menu" onClick={() => go("codex")}>
          {t("codex", lang)}
        </button>
        <button className="btn menu" onClick={() => go("logic")}>
          {t("logic", lang)}
        </button>
        <button className="btn menu" onClick={() => go("history")}>
          {t("history", lang)}
        </button>
        <button className="btn menu" onClick={() => go("settings")}>
          {t("settings", lang)}
        </button>
      </div>
      <div className="row" style={{ position: "absolute", right: 14, top: 12 }}>
        {fiberEnabled() && (
          <button className="btn" id="fiber-menu" onClick={() => go("fiber")} title={lang === "zh" ? "运营方通过 Fiber 发的 EMB 赏金" : "EMB bounties the operator pays over Fiber"}>
            {lang === "zh" ? "Fiber 赏金" : "Fiber bounties"}
          </button>
        )}
        {fiberEnabled() && (
          <button className="btn" id="market-menu" onClick={() => go("market")}>
            {lang === "zh" ? "卡牌交易" : "Market"}
          </button>
        )}
        <WalletButton />
        <button className={`btn ${lang === "en" ? "gold" : ""}`} onClick={() => void saveProfile({ lang: "en" })}>
          EN
        </button>
        <button className={`btn ${lang === "zh" ? "gold" : ""}`} onClick={() => void saveProfile({ lang: "zh" })}>
          中文
        </button>
      </div>
      <div className="muted" style={{ position: "absolute", left: 24, bottom: 10, right: 16 }}>
        {lang === "zh"
          ? "规则 v0.3 · Rust 规则引擎编译为 WebAssembly 在浏览器运行，同一份代码编译为 RISC-V 在链上验证"
          : "Rules v0.3 · Rust rules engine running as WebAssembly; the same code compiles to RISC-V for on-chain verification"}
      </div>
    </div>
  );
}
