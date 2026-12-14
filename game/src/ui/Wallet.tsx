import { useEffect } from "react";
import type { ccc } from "@ckb-ccc/core";
import { MOCK, ckbText, mock, setSigner, shortAddress, txLink } from "../chain/chain";
import { refreshWallet } from "../game";
import { useStore } from "../store";
import { openWallet } from "../wallet";
import { Modal } from "./Overlays";

/** Keeps the chain module's signer in step with the wallet the connector holds (rendered inside it, see WalletProvider). */
export function SignerSync({ useSigner }: { useSigner: () => ccc.Signer | undefined }) {
  const signer = useSigner();
  useEffect(() => {
    if (signer || !(window as unknown as { embersTestSigner?: boolean }).embersTestSigner) setSigner(signer ?? null);
  }, [signer]);
  return null;
}

/** Where the on-chain build is hosted (set VITE_PUBLIC_URL when building a fork). */
export const HOSTED_URL = import.meta.env.VITE_PUBLIC_URL || "https://akane-cn.github.io/embers/";

/** Connect button or the connected wallet: address, CKB and a way to switch or disconnect. */
export function WalletButton() {
  const open = openWallet;
  const { wallet, walletLoading, chainStatus, profile } = useStore();
  const zh = profile.lang === "zh";
  if (chainStatus === "unknown") return null;
  if (MOCK) {
    const toggle = () => {
      if (wallet) mock.disconnect();
      else mock.connect();
      void refreshWallet();
    };
    return (
      <span className="row" style={{ gap: 4 }}>
        <span className="tag orange" title={zh ? "钱包、交易、出块都是模拟的" : "The wallet, transactions and blocks are simulated"}>
          {zh ? "模拟链" : "MOCK CHAIN"}
        </span>
        <button className={`btn ${wallet ? "" : "gold"}`} onClick={toggle}>
          {wallet ? `${shortAddress(wallet.address)} · ${ckbText(wallet.ckb)} CKB` : zh ? "连接模拟钱包" : "Connect mock wallet"}
        </button>
        <button
          className="btn"
          title={zh ? "清空模拟链状态" : "Reset the mock chain"}
          onClick={() => {
            mock.reset();
            void refreshWallet();
          }}
        >
          ↺
        </button>
      </span>
    );
  }
  if (chainStatus === "unavailable")
    return (
      <span className="muted" style={{ maxWidth: 260, textAlign: "right" }}>
        {zh ? "此页面无法连网，只能离线练习。链上版本：" : "This page cannot reach the network: practice only. On chain: "}
        <a className="gold" href={HOSTED_URL} target="_blank" rel="noreferrer">
          {HOSTED_URL.replace("https://", "")}
        </a>
      </span>
    );
  if (!wallet)
    return (
      <button className="btn gold" onClick={() => open()} disabled={walletLoading}>
        {walletLoading ? "…" : zh ? "连接钱包（测试网）" : "Connect wallet (testnet)"}
      </button>
    );
  return (
    <button className="btn" onClick={() => open()} title={wallet.address}>
      <span className="green">●</span> {shortAddress(wallet.address)} · {ckbText(wallet.ckb)} CKB
    </button>
  );
}

const ICON = { todo: "○", active: "●", done: "✔", error: "✘" };
const COLOR = { todo: "var(--s)", active: "var(--o)", done: "var(--t)", error: "var(--r)" };

/** Progress of a chain transaction: build, sign, send, wait for a block. */
export function ChainOpView() {
  const { op, set, profile } = useStore();
  if (!op) return null;
  const zh = profile.lang === "zh";
  const finished = op.done || !!op.error;
  return (
    <Modal width={320} onClose={finished ? () => set({ op: null }) : undefined}>
      <h2>{op.title}</h2>
      <div className="col" style={{ marginTop: 6, gap: 3 }}>
        {op.steps.map((s, i) => (
          <div key={i} className="row">
            <span style={{ color: COLOR[s.state], width: 12 }}>{ICON[s.state]}</span>
            <span className={s.state === "todo" ? "muted" : ""}>{s.label}</span>
            {s.hash && (
              <a className="gold" href={txLink(s.hash)} target="_blank" rel="noreferrer">
                {s.hash.slice(0, 10)}…
              </a>
            )}
          </div>
        ))}
      </div>
      {op.note && <p className="muted" style={{ marginTop: 6 }}>{op.note}</p>}
      {!finished && (
        <p className="muted" style={{ marginTop: 6 }}>
          {zh ? "测试网出块约 10 秒，交易通常一两分钟内上链。" : "Testnet makes a block about every 10 seconds; a transaction usually lands within a minute or two."}
        </p>
      )}
      {op.error && (
        <p className="red" style={{ marginTop: 6, wordBreak: "break-word" }}>
          {op.error}
        </p>
      )}
      {finished && (
        <div className="row" style={{ marginTop: 6 }}>
          <span className="grow" />
          <button className="btn" onClick={() => set({ op: null })}>
            {zh ? "关闭" : "Close"}
          </button>
        </div>
      )}
    </Modal>
  );
}
