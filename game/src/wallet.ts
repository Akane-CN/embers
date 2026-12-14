/**
 * The wallet connector (CCC's modal and every wallet it supports: JoyID, UniSat, OKX, MetaMask, Nostr…) is most of
 * the page's JavaScript, and a player who never connects a wallet needs none of it. It is loaded on demand: at boot
 * only when a wallet was connected before (CCC keeps that under "ccc-connection-info", and the connection must be
 * restored), otherwise at the first "Connect wallet" click. ui/WalletProvider.tsx is the lazily loaded part.
 */
import { useStore } from "./store";

const SAVED = "ccc-connection-info";

/** Whether CCC saved a wallet connection on this device (it is restored at boot, so the connector loads then). */
export function hadWallet(): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? "{}") as { walletName?: string; signerName?: string };
    return !!saved.walletName && !!saved.signerName;
  } catch {
    return false;
  }
}

let opener: (() => void) | null = null;
let wantOpen = false;

/** Called by the loaded connector with its "open" function (null when it unmounts). */
export function setOpener(open: (() => void) | null) {
  opener = open;
  if (open && wantOpen) {
    wantOpen = false;
    open();
  }
}

/** Opens the wallet picker, loading the connector first if it is not loaded yet. */
export function openWallet() {
  if (opener) return opener();
  wantOpen = true;
  useStore.getState().set({ walletConnector: true });
}
