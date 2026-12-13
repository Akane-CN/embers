import { Component, useEffect, useState, type ReactNode } from "react";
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

/**
 * Catches a screen that throws (on odd data from the board or the LSP, say): the rest of the app,
 * and the loops in game.ts, keep running, and the player can go back to the title.
 */
export class ScreenBoundary extends Component<{ screen: string; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
  componentDidUpdate(prev: { screen: string }) {
    if (prev.screen !== this.props.screen && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const zh = useStore.getState().profile.lang === "zh";
    return (
      <div className="screen dim">
        <h1>{zh ? "这一页出错了" : "This screen failed"}</h1>
        <p className="red" style={{ wordBreak: "break-word" }}>
          {this.state.error}
        </p>
        <button className="btn" onClick={() => useStore.getState().go("title")}>
          {zh ? "回到标题" : "Back to the title"}
        </button>
      </div>
    );
  }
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
        <ScreenBoundary screen={screen}>{screen === "game" && <GameScreen scale={scale} />}</ScreenBoundary>
        <div className="layer" style={{ transform: `scale(${scale})` }}>
          <ScreenBoundary screen={screen}>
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
          </ScreenBoundary>
          <TooltipView />
          <ChainOpView />
          <Toast />
        </div>
      </div>
    </div>
    </ccc.Provider>
  );
}
