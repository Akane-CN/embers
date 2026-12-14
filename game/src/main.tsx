import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initAudio } from "./audio";
import { ARCANA, COLLECTORS, HAND_TYPES, NIGHT_NAMES, PAGES, SEALS, SUIT_NAMES } from "./content";
import * as game from "./game";
import { boot } from "./game";
import { allZh, ERROR_TEXT } from "./i18n";
import { loadAtlas } from "./ui/atlas";
import { CODEX_ZH } from "./ui/Codex";
import "./styles.css";
import { useStore } from "./store";

// For automated play-testing from the browser console.
(window as unknown as { embers: unknown }).embers = { store: useStore, game };

// Test builds only (VITE_TEST_HOOKS=1): drive the chain flows with a testnet key
// instead of a wallet, for automated end-to-end tests. Never in a normal build.
if (import.meta.env.VITE_TEST_HOOKS === "1") {
  void import("./chain/chain").then((chain) => {
    const w = window as unknown as { embers: Record<string, unknown>; embersTestSigner?: boolean };
    w.embers.chain = {
      useKey(privateKey: string) {
        w.embersTestSigner = true;
        chain.setSigner(new chain.ccc.SignerCkbPrivateKey(chain.client, privateKey));
      },
      getSigner: () => chain.getSigner(),
    };
  });
}

/**
 * Only the game's own cut of the font: document.fonts.load fetches every face in the list that covers the text,
 * so naming Fusion Pixel here would download its block subsets after all (the CSS keeps them as the fallback).
 */
const FONT = '12px "Embers Pixel"';

/**
 * Loads the font for every character the game can show, so canvas text never falls back. They are all in
 * "Embers Pixel" (scripts/subset-font.py; tests/font.test.ts checks it), so no block subset is fetched.
 */
async function loadFonts() {
  const texts: string[] = [allZh(), CODEX_ZH, "0123456789+-×/·→←…%ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  const collect = (o: unknown) => {
    if (o && typeof o === "object") for (const v of Object.values(o)) collect(v);
    else if (typeof o === "string") texts.push(o);
  };
  collect([ARCANA, COLLECTORS, HAND_TYPES, NIGHT_NAMES, PAGES, SEALS, SUIT_NAMES, ERROR_TEXT]);
  const chars = Array.from(new Set(texts.join(""))).join("");
  try {
    await Promise.race([document.fonts.load(FONT, chars), new Promise((r) => setTimeout(r, 6000))]);
  } catch {
    /* the fallback font still works */
  }
}

const root = createRoot(document.getElementById("root")!);
root.render(<App />);
initAudio();
Promise.all([loadFonts(), loadAtlas(), boot()]).catch((e) => {
  const p = document.createElement("p");
  p.className = "loading";
  p.style.padding = "16px";
  p.textContent = `Failed to start: ${String(e)}`;
  document.getElementById("root")!.replaceChildren(p);
});
