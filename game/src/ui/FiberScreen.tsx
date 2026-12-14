import { useEffect, useState } from "react";
import { client, getSigner, txLink } from "../chain/chain";
import * as fiber from "../chain/fiber";
import { bountiesOf, claimBounty, connectFiber, pendingReceipts, pollFiber, requestBounty, resetFiber, saveProfile } from "../game";
import { useStore, type TapeRecord } from "../store";
import { WalletButton } from "./Wallet";

const ckb = (n: bigint) => {
  if (typeof n !== "bigint") return "?";
  const whole = n / 100_000_000n;
  const frac = (n % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

const mins = (s: number, zh: boolean) => (s >= 7200 ? `${Math.round(s / 3600)} ${zh ? "小时" : "h"}` : `${Math.max(1, Math.round(s / 60))} ${zh ? "分钟" : "min"}`);

const STATUS: Record<fiber.BountyView["status"], { zh: string; en: string; color: string }> = {
  sending: { zh: "正在送达", en: "On its way", color: "var(--s)" },
  forwarding: { zh: "经通道到账中", en: "Arriving over your channel", color: "var(--s)" },
  confirming: { zh: "已锁上链，等确认", en: "Locked on L1, confirming", color: "var(--s)" },
  ready: { zh: "待领取", en: "Ready to claim", color: "var(--o)" },
  claiming: { zh: "领取中", en: "Claiming", color: "var(--s)" },
  arrived: { zh: "已到账", en: "Arrived", color: "var(--t)" },
  unconfirmed: { zh: "LSP 说已付，本页未确认", en: "Paid, says the LSP (not confirmed here)", color: "var(--o)" },
  returning: { zh: "正在退回运营方", en: "Returning to the operator", color: "var(--r)" },
  returned: { zh: "已退回运营方", en: "Returned to the operator", color: "var(--r)" },
  error: { zh: "出错了", en: "Error", color: "var(--r)" },
};

function how(b: fiber.BountyView, zh: boolean) {
  // The LSP's report may match nothing this device recorded: then there is no net to show.
  const net = b.net === undefined ? (zh ? "金额对不上，" : "an amount this page did not expect: ") : `${ckb(b.net)} ${b.unit}`;
  if (b.status === "arrived" && b.path === "A") return zh ? `经 LSP 转发到你的 Fiber 节点，${net} 在你的通道里` : `Forwarded by the LSP to your Fiber node: ${net} in your channel`;
  if (b.status === "arrived") return zh ? `${net} 已在你的 L1 地址里` : `${net} is in your L1 address`;
  if (b.status === "ready") return zh ? `L1 上的 claim Cell 只能付给你；${mins(b.left ?? 0, zh)}内不领就退回运营方` : `A claim cell on L1 that pays only you; unclaimed in ${mins(b.left ?? 0, zh)}, it returns to the operator`;
  if (b.status === "sending") return zh ? "LSP 扣住了这笔付款，正在等你的节点，否则锁上 L1" : "The LSP holds the payment: your node gets it if online, otherwise it is locked on L1";
  if (b.status === "unconfirmed") {
    const odd = b.net === undefined ? (zh ? "（金额对不上）" : " (an amount this page did not expect)") : "";
    return zh ? `LSP 报告这笔已付或已领，但你的节点没报告收到、本页也没有自己的领取交易上链：不算到账，这一局的赏金凭证留着。${odd}` : `${b.note ?? "The LSP reports this paid; nothing on this device confirms it."}${odd} This run's bounty token is kept.`;
  }
  if (b.status === "returned" || b.status === "returning") return zh ? "没有在期限内领取，付款原路退回运营方的节点" : "Not claimed in time: the payment goes back along its route to the operator's node";
  return b.note ?? "";
}

/** One bounty: status, path, and the claim button when it waits on L1. */
export function BountyRow({ b, zh }: { b: fiber.BountyView; zh: boolean }) {
  const s = STATUS[b.status];
  return (
    <div className="bounty" data-hash={b.paymentHash} data-status={b.status} data-path={b.path ?? ""}>
      <div className="row">
        <span className="orange">
          {ckb(b.amount)} {b.unit}
        </span>
        <span style={{ color: s.color }}>{s[zh ? "zh" : "en"]}</span>
        {b.path && <span className="tag">{b.path === "A" ? (zh ? "A 路 · Fiber 通道" : "Path A · Fiber channel") : zh ? "B 路 · L1 领取" : "Path B · claim on L1"}</span>}
        <span className="grow" />
        {b.tx && (
          <a className="gold" href={txLink(b.tx)} target="_blank" rel="noreferrer">
            {b.tx.slice(0, 10)}…
          </a>
        )}
        {b.status === "ready" && (
          <button className="btn orange claim" onClick={() => void claimBounty(b.paymentHash)}>
            {zh ? "领取（无需签名）" : "Claim (no signature)"}
          </button>
        )}
      </div>
      <div className="muted">{how(b, zh)}</div>
    </div>
  );
}

/** The Fiber line under a recorded run: ask for its bounty, then follow it. */
export function BountyLine({ record, zh }: { record: TapeRecord; zh: boolean }) {
  const { fiber: f, wallet } = useStore();
  const [busy, setBusy] = useState(false);
  const [table, setTable] = useState<(fiber.Bounties & { unit: string }) | null>(null);
  useEffect(() => {
    if (fiber.enabled()) fiber.operatorInfo().then((i) => setTable({ ...i.bounty, unit: i.unit }), () => setTable(null));
  }, []);
  const sent = !!record.chain?.closeTx && bountiesOf(record.chain).length > 0;
  // A bounty under way is followed by the receiver: connect it, but only with a seed this device already
  // has (never a wallet prompt from a screen), and only once (not again after an error).
  useEffect(() => {
    if (fiber.enabled() && sent && wallet && f.state === "off") void connectFiber("never");
  }, [sent, wallet?.lockHash, f.state]);
  if (!fiber.enabled() || !record.chain?.closeTx || !wallet) return null;
  // The current payment of the run's bounty: the last one the operator sent.
  const all = bountiesOf(record.chain);
  const b = all[all.length - 1];
  if (b) {
    const view = f.bounties.find((x) => x.paymentHash === b.paymentHash);
    const u = table?.unit ?? "";
    if (!view) return <span className="muted">{zh ? `Fiber 赏金 ${ckb(BigInt(b.amount))} ${u} 已发出…` : `Fiber bounty of ${ckb(BigInt(b.amount))} ${u} sent…`}</span>;
    // Returned to the operator (unclaimed, or no route): it may be asked for again, on a new payment.
    if (view.status !== "returned" || record.chain.bountyDone) return <BountyRow b={view} zh={zh} />;
    return (
      <div className="col">
        <BountyRow b={view} zh={zh} />
        <button
          className="btn gold ask-again"
          style={{ alignSelf: "flex-start", marginTop: 3 }}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void requestBounty(record).finally(() => setBusy(false));
          }}
        >
          {busy ? "…" : zh ? "赏金退回了：再领一次" : "The bounty came back: ask for it again"}
        </button>
      </div>
    );
  }
  const amount = table ? fiber.expectedBounty(table, record.status, record.fights_passed) : 0n;
  if (table && amount === 0n) return <span className="muted">{zh ? "这一局没有 Fiber 赏金（至少要打过一场）。" : "This run earns no Fiber bounty (pass at least one fight)."}</span>;
  return (
    <button
      className="btn gold"
      style={{ alignSelf: "flex-start", marginTop: 3 }}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void requestBounty(record).finally(() => setBusy(false));
      }}
    >
      {busy ? "…" : zh ? `通过 Fiber 领取 ${table ? ckb(amount) + " " + table.unit + " " : ""}赏金` : `Collect ${table ? ckb(amount) + " " + table.unit + " " : ""}bounty over Fiber`}
    </button>
  );
}

export function FiberScreen() {
  const { profile, go, wallet, fiber: f } = useStore();
  const zh = profile.lang === "zh";
  const [node, setNode] = useState(profile.fiberNode ?? "");
  const [table, setTable] = useState<(fiber.Bounties & { unit: string }) | null>(null);
  const [opErr, setOpErr] = useState("");
  const [coin, setCoin] = useState<{ name: string; l1: bigint; channel?: bigint } | null>(null);
  useEffect(() => {
    fiber.operatorInfo().then((i) => setTable({ ...i.bounty, unit: i.unit }), (e) => setOpErr(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    const load = async () => {
      const i = await fiber.operatorInfo();
      const signer = getSigner();
      if (!i.coin || !signer) return setCoin(null);
      const lock = (await signer.getRecommendedAddressObj()).script;
      const l1 = await fiber.coinBalance(client, lock, i.coin);
      const channel = profile.fiberNode ? await fiber.nodeCoinBalance(profile.fiberNode, i.coin).catch(() => undefined) : undefined;
      setCoin({ name: i.coin.name, l1, channel });
    };
    void load().catch(() => undefined);
    // Balances change only when a payment lands: every 20 s is plenty, and nothing while the tab is hidden.
    const t = setInterval(() => document.visibilityState !== "hidden" && void load().catch(() => undefined), 20_000);
    return () => clearInterval(t);
  }, [wallet?.lockHash, profile.fiberNode]);
  useEffect(() => {
    // Opening this screen registers (a prompt, unless the player just declined one); the button asks again.
    if (wallet && f.state === "off") void connectFiber("auto");
    else if (f.state === "ready") void pollFiber();
  }, [wallet?.lockHash]);

  const saveNode = async () => {
    const next = node.trim() || undefined;
    // Another node registers another receiver. What is under way keeps being followed on the old one, but
    // the player is told before changing it.
    const pending = next !== profile.fiberNode ? pendingReceipts() : 0;
    if (
      pending &&
      typeof window.confirm === "function" &&
      !window.confirm(
        zh
          ? `还有 ${pending} 笔赏金或货款在路上。换节点会登记一个新的收款身份；旧的那些页面会继续跟进和领取。确定要换吗？`
          : `${pending} bounty or sale payment(s) are still on their way. Another node registers another receiver; this page keeps following and claiming the earlier ones. Change the node?`,
      )
    )
      return;
    await saveProfile({ fiberNode: next });
    resetFiber();
    await connectFiber("user");
  };

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-3.png)" }}>
      <div className="row">
        <h1 style={{ whiteSpace: "nowrap" }}>{zh ? "Fiber 赏金" : "Fiber bounties"}</h1>
        <span className="muted" style={{ marginLeft: 8 }}>
          {zh ? `记上链的对局另得一笔 ${table?.unit ?? ""} 赏金，由运营方经 Fiber 支付；账本卡照旧在 L1 铸出。` : `Recorded runs also earn a ${table?.unit ?? ""} bounty, paid over Fiber; Ledger cards are still minted on L1.`}
        </span>
        <span className="grow" />
        <button className="btn" onClick={() => go("title")}>
          {zh ? "返回" : "Back"}
        </button>
      </div>
      {!fiber.enabled() ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {zh ? "这个网站没有配置运营方的 Fiber 服务。" : "This site has no operator Fiber service configured."}
        </p>
      ) : (
        <div className="row" style={{ marginTop: 6, alignItems: "stretch", gap: 8 }}>
          <div className="panel col scroll" style={{ width: 318, gap: 4, maxHeight: 300 }}>
            <h2>{zh ? "怎么到账" : "How it reaches you"}</h2>
            <p>
              {zh
                ? "钱包签名一次，你的支付哈希交给 LSP，原像留在你这里。运营方用其中一个哈希付款，LSP 扣住它，然后："
                : "One wallet signature gives the LSP your payment hashes; the preimages stay with you. The operator pays one; the LSP holds it, then:"}
            </p>
            <p>
              <span className="orange">{zh ? "A 路" : "Path A"}</span> {zh ? "你的 Fiber 节点在线：经 LSP 的通道转给你。" : "your Fiber node is online: forwarded over your channel with the LSP."}
            </p>
            <p>
              <span className="orange">{zh ? "B 路" : "Path B"}</span>{" "}
              {zh ? "没有节点或不在线：锁进 L1 的 claim Cell，你点领取即可，不用签名，也不用有 CKB。" : "no node, or offline: locked in an L1 claim cell; press Claim, no signature and no CKB needed."}
            </p>
            <p className="muted">{zh ? "过期没领：钱原路退回运营方。LSP 拿不走这笔钱。" : "Unclaimed by expiry: it returns to the operator. The LSP cannot take it."}</p>
            {table && (
              <p>
                {zh ? "赏金" : "Bounty"}: {zh ? "通关" : "cleared"} {ckb(table.cleared)} {table.unit} · {zh ? "未通关" : "otherwise"} {ckb(table.base)} + {ckb(table.perNight)}/{zh ? "夜" : "Night"} {table.unit}
              </p>
            )}
            {coin && (
              <p className="orange" id="coin-balance">
                {zh ? `我的 ${coin.name}：L1 ` : `My ${coin.name}: L1 `}
                {ckb(coin.l1)}
                {coin.channel !== undefined && (zh ? ` · 通道里 ${ckb(coin.channel)}` : ` · in my channel ${ckb(coin.channel)}`)}
              </p>
            )}
            {opErr && <p className="red">{zh ? `连不上运营方：${opErr}` : `Operator unreachable: ${opErr}`}</p>}
            <h2 style={{ marginTop: 4 }}>{zh ? "我的 Fiber 节点（可选）" : "My Fiber node (optional)"}</h2>
            <input placeholder="http://127.0.0.1:8227" value={node} onChange={(e) => setNode(e.target.value)} />
            <p className="muted">{zh ? "需要对本页开启 CORS，并与 LSP 有通道。" : "It must allow this page (CORS) and have a channel with the LSP."}</p>
            <button className="btn" onClick={() => void saveNode()} disabled={!wallet}>
              {zh ? "保存并重新登记" : "Save and register again"}
            </button>
          </div>
          <div className="panel scroll" style={{ flex: 1, maxHeight: 300 }}>
            <div className="row">
              <h2 className="grow">{zh ? "我的赏金" : "My bounties"}</h2>
              {f.state === "ready" && (
                <span className="muted" id="fiber-receiver" data-receiver={f.receiverId}>
                  {f.node ? (zh ? "已登记 · 含我的节点" : "Registered · with my node") : zh ? "已登记 · 仅 L1" : "Registered · L1 only"}
                </span>
              )}
            </div>
            {!wallet ? (
              <div className="row">
                <span className="muted grow">{zh ? "连接钱包后登记收款。" : "Connect a wallet to register."}</span>
                <WalletButton />
              </div>
            ) : f.state === "connecting" ? (
              <p className="muted">{zh ? "正在向 LSP 登记（钱包会请求签名一次）…" : "Registering with the LSP (the wallet asks for one signature)…"}</p>
            ) : f.state === "error" ? (
              <div className="col">
                <p className="red">{f.error}</p>
                <button className="btn" onClick={() => void connectFiber("user")}>
                  {zh ? "重试" : "Retry"}
                </button>
              </div>
            ) : f.state === "off" ? (
              <button className="btn orange" onClick={() => void connectFiber("user")}>
                {zh ? "登记收款（签名一次）" : "Register to receive (one signature)"}
              </button>
            ) : f.bounties.length === 0 ? (
              <p className="muted">{zh ? "还没有。打完一局、记上链后，在结算页领取赏金。" : "None yet. Finish a run, record it on chain, and collect its bounty on the result screen."}</p>
            ) : (
              f.bounties.map((b) => <BountyRow key={b.paymentHash} b={b} zh={zh} />)
            )}
            {f.warning && f.state === "ready" && (
              <p className="orange" id="fiber-warning">
                {f.warning}
              </p>
            )}
            {f.error && f.state === "ready" && <p className="red">{f.error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
