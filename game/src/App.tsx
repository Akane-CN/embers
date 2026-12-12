import { useEffect, useState } from "react";
import { useStore } from "./store";
import { Codex } from "./ui/Codex";
import { GameScreen } from "./ui/GameScreen";
import { History } from "./ui/History";
import { LedgerScreen } from "./ui/LedgerScreen";
import { Logic } from "./ui/Logic";
import { Result } from "./ui/Result";
import { Settings } from "./ui/Settings";
import { DuelScreen } from "./ui/DuelScreen";
import { FiberScreen } from "./ui/FiberScreen";
import { MarketScreen } from "./ui/MarketScreen";
import { Title } from "./ui/Title";
import { Toast, TooltipView } from "./ui/Overlays";
import { ccc, client } from "./chain/chain";
import { ChainOpView, SignerSync } from "./ui/Wallet";

function useScale() {
  const calc = () => {
    const s = Math.min(window.innerWidth / 640, window.innerHeight / 360);
    return s >= 2 ? Math.floor(s) : Math.max(0.5, s);
  };
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const on = () => setScale(calc());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return scale;
}

export function App() {
  const scale = useScale();
  const screen = useStore((s) => s.screen);
  const lang = useStore((s) => s.profile.lang);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }, [lang]);
  return (
    <ccc.Provider
      name="Embers"
      defaultClient={client}
      clientOptions={[{ name: "CKB Testnet", client }]}
      locale={lang === "zh" ? "zh-Hans" : "en"}
    >
      <SignerSync />
    <div className="viewport">
      <div className="stage" style={{ width: 640 * scale, height: 360 * scale }}>
        {screen === "game" && <GameScreen scale={scale} />}
        <div className="layer" style={{ transform: `scale(${scale})` }}>
          {screen === "loading" && <div className="screen loading">Loading… 载入中…</div>}
          {screen === "title" && <Title />}
          {screen === "ledger" && <LedgerScreen />}
          {screen === "result" && <Result />}
          {screen === "codex" && <Codex />}
          {screen === "logic" && <Logic />}
          {screen === "history" && <History />}
          {screen === "settings" && <Settings />}
          {screen === "duel" && <DuelScreen />}
          {screen === "fiber" && <FiberScreen />}
          {screen === "market" && <MarketScreen />}
          <TooltipView />
          <ChainOpView />
          <Toast />
        </div>
      </div>
    </div>
    </ccc.Provider>
  );
}
