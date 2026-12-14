// Loaded on demand (see ../wallet.ts): CCC's connector, which holds the wallet the player connected.
import { ccc } from "@ckb-ccc/connector-react";
import { useEffect } from "react";
import { client } from "../chain/chain";
import { useStore } from "../store";
import { setOpener } from "../wallet";
import { SignerSync } from "./Wallet";

/** Hands the connector's "open" to ../wallet.ts, so the wallet button needs no connector of its own. */
function OpenBridge() {
  const { open } = ccc.useCcc();
  useEffect(() => {
    setOpener(open);
    return () => setOpener(null);
  }, [open]);
  return null;
}

export default function WalletProvider() {
  const lang = useStore((s) => s.profile.lang);
  return (
    <ccc.Provider name="Embers" defaultClient={client} clientOptions={[{ name: "CKB Testnet", client }]} locale={lang === "zh" ? "zh-Hans" : "en"}>
      <SignerSync useSigner={ccc.useSigner} />
      <OpenBridge />
    </ccc.Provider>
  );
}
