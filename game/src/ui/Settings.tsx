import { useState } from "react";
import { eraseSave, keptOnErase, saveProfile } from "../game";
import { t } from "../i18n";
import { useStore } from "../store";

export function Settings() {
  const { profile, go, prev, state, history } = useStore();
  const lang = profile.lang;
  const back = () => go(prev === "game" && state ? "game" : "title");
  const [arm, setArm] = useState(false);
  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-1.png)" }}>
      <div className="row">
        <h1>{t("settings", lang)}</h1>
        <span className="grow" />
        <button className="btn" onClick={back}>
          {t("back", lang)}
        </button>
      </div>
      <div className="panel col" style={{ width: 360, marginTop: 12, gap: 10 }}>
        <div className="row">
          <span style={{ width: 120 }}>{t("language", lang)}</span>
          <button className={`btn ${lang === "en" ? "gold" : ""}`} onClick={() => void saveProfile({ lang: "en" })}>
            English
          </button>
          <button className={`btn ${lang === "zh" ? "gold" : ""}`} onClick={() => void saveProfile({ lang: "zh" })}>
            中文
          </button>
        </div>
        <div className="row">
          <span style={{ width: 120 }}>{t("volume", lang)}</span>
          <input type="range" min={0} max={1} step={0.05} value={profile.volume} onChange={(e) => void saveProfile({ volume: Number(e.target.value) })} />
          <span className="muted">{Math.round(profile.volume * 100)}%</span>
        </div>
        <div className="row">
          <span style={{ width: 120 }}>{t("speed", lang)}</span>
          {([1, 2, 4] as const).map((s) => (
            <button key={s} className={`btn ${profile.speed === s ? "gold" : ""}`} onClick={() => void saveProfile({ speed: s })}>
              ×{s}
            </button>
          ))}
        </div>
        <label className="row" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={profile.unlockAll} onChange={(e) => void saveProfile({ unlockAll: e.target.checked })} />
          <span>{t("unlock_all", lang)}</span>
        </label>
        <p className="muted">
          {lang === "zh"
            ? "测试开关：不用先赢下委托，也能带任意账本卡开局。上链后这一项不存在——能带哪些卡由链上持有的代币决定。"
            : "A testing switch: bring any Ledger card without earning it first. On chain this does not exist — what you can bring is decided by the tokens you hold."}
        </p>
        <div className="row">
          {!arm ? (
            <button className="btn red" onClick={() => setArm(true)}>
              {t("reset_save", lang)}
            </button>
          ) : (
            <>
              <span className="red">
                {t("confirm_reset", lang)}
                {history && keptOnErase() > 0 &&
                  (lang === "zh" ? ` 还有奖励或赏金没领完的 ${keptOnErase()} 局会保留。` : ` The ${keptOnErase()} run(s) with a reward or bounty still to collect are kept.`)}
              </span>
              <button
                className="btn red"
                onClick={() => {
                  setArm(false);
                  void eraseSave();
                }}
              >
                OK
              </button>
              <button className="btn" onClick={() => setArm(false)}>
                {t("back", lang)}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
