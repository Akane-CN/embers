import { useEffect, useState } from "react";
import { txLink } from "../chain/chain";
import * as fiber from "../chain/fiber";
import { PAGES } from "../content";
import { buyOffer, cancelOffer, marketTick, retryOffer, sellCard } from "../game";
import { useStore, type MarketOffer } from "../store";
import { Sprite } from "./Sprite";
import { WalletButton } from "./Wallet";

const ckb = (shannons: string) => (Number(BigInt(shannons) / 1_000_000n) / 100).toString();
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

const STATE = {
  open: { zh: "在售", en: "For sale" },
  taken: { zh: "有人要买，等卖家锁卡", en: "Taken; the seller locks the card" },
  locked: { zh: "卡已锁在链上，等付款", en: "Card locked on chain; awaiting payment" },
  done: { zh: "已成交", en: "Sold" },
  cancelled: { zh: "已撤下", en: "Withdrawn" },
};

function OfferRow({ o, me, zh }: { o: MarketOffer; me: string; zh: boolean }) {
  const { market } = useStore();
  const page = PAGES[o.token];
  const mine = o.seller.lockHash === me;
  const bought = o.buyer?.lockHash === me;
  const status = market.status[o.id];
  return (
    <div className="bounty offer" data-id={o.id} data-state={o.state}>
      <div className="row">
        <Sprite k={page.key} scale={0.35} />
        <span>
          L{o.token + 1} {page.name[zh ? "zh" : "en"]}
        </span>
        <span className="orange">
          {ckb(o.price)} {o.unit ?? "CKB"}
        </span>
        <span className={o.state === "done" ? "green" : "muted"}>{STATE[o.state][zh ? "zh" : "en"]}</span>
        {mine && <span className="tag">{zh ? "我卖的" : "mine"}</span>}
        {bought && <span className="tag">{zh ? "我买的" : "buying"}</span>}
        <span className="grow" />
        {o.lock && (
          <a className="gold" href={txLink(o.lock.txHash)} target="_blank" rel="noreferrer" title={zh ? "锁卡交易" : "Lock"}>
            {short(o.lock.txHash)}
          </a>
        )}
        {o.claimTx && (
          <a className="gold" href={txLink(o.claimTx)} target="_blank" rel="noreferrer" title={zh ? "领卡交易" : "Claim"}>
            {short(o.claimTx)}
          </a>
        )}
        {!mine && o.state === "open" && (
          <button className="btn orange buy" onClick={() => void buyOffer(o)}>
            {zh ? "经 Fiber 购买" : "Buy over Fiber"}
          </button>
        )}
        {mine && o.state === "open" && (
          <button className="btn" onClick={() => void cancelOffer(o)}>
            {zh ? "撤下" : "Withdraw"}
          </button>
        )}
        {status?.startsWith("! ") && (
          <button className="btn" onClick={() => retryOffer(o.id)}>
            {zh ? "重试" : "Retry"}
          </button>
        )}
      </div>
      {status && (mine || bought) && <div className={status.startsWith("! ") ? "red" : "muted"}>{status.replace(/^! /, "")}</div>}
    </div>
  );
}

export function MarketScreen() {
  const { profile, go, wallet, market, chainStatus } = useStore();
  const zh = profile.lang === "zh";
  const held = (t: number) => (wallet ? wallet.tokens[t] : 0n);
  const first = [0, 1, 2, 3, 4, 5].find((t) => held(t) > 0n) ?? 0;
  const [token, setToken] = useState(first);
  const [unit, setUnit] = useState("CKB");
  const min = unit === "CKB" ? 70 : 200;
  const [price, setPrice] = useState(80);
  useEffect(() => {
    fiber.operatorInfo().then((i) => {
      setUnit(i.unit);
      if (i.unit !== "CKB") setPrice(300);
    }, () => undefined);
  }, []);
  useEffect(() => {
    void marketTick();
    const t = setInterval(() => void marketTick(), 4000);
    return () => clearInterval(t);
  }, [wallet?.lockHash]);
  useEffect(() => setToken(first), [wallet?.lockHash, first]);
  const me = wallet?.lockHash ?? "";

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/auction.png)" }}>
      <div className="row">
        <h1 style={{ whiteSpace: "nowrap" }}>{zh ? "卡牌交易" : "Card market"}</h1>
        <span className="muted" style={{ marginLeft: 8 }}>
          {zh ? "卡锁在 L1，钱走 Fiber：卖家收到钱的那一刻，买家就拿到领卡的钥匙；任何一方不走完，双方都原样拿回。" : "The card is locked on L1, the money goes over Fiber: the seller getting paid hands the buyer the key to the card. If either side stops, both get back what they had."}
        </span>
        <span className="grow" />
        <button className="btn" onClick={() => go("title")}>
          {zh ? "返回" : "Back"}
        </button>
      </div>
      {!fiber.enabled() || chainStatus !== "ready" ? (
        <p className="muted" style={{ marginTop: 8 }}>
          {zh ? "交易需要运营方的 Fiber 服务和测试网。" : "Trading needs the operator's Fiber service and the testnet."}
        </p>
      ) : !wallet ? (
        <div className="row" style={{ marginTop: 8 }}>
          <span className="muted grow">{zh ? "连接钱包后可以买卖。" : "Connect a wallet to trade."}</span>
          <WalletButton />
        </div>
      ) : (
        <div className="row" style={{ marginTop: 6, alignItems: "stretch", gap: 8 }}>
          <div className="panel col scroll" style={{ width: 318, gap: 4, maxHeight: 300 }}>
            <h2>{zh ? "出售一张卡" : "Sell a card"}</h2>
            <div className="row" style={{ gap: 2 }}>
              {PAGES.slice(0, 6).map((p, id) => (
                <div key={id} className={`card-pick small ${token === id ? "on" : ""} ${held(id) <= 0n ? "off" : ""}`} onClick={() => held(id) > 0n && setToken(id)} title={p.name[profile.lang]}>
                  <Sprite k={p.key} scale={0.5} />
                </div>
              ))}
            </div>
            <div className="row">
              <span className="grow">{zh ? `价格（${unit}，经 Fiber 支付）` : `Price (${unit}, paid over Fiber)`}</span>
              <input type="number" min={min} value={price} style={{ width: 80 }} onChange={(e) => setPrice(Number(e.target.value))} />
            </div>
            <button className="btn orange sell" disabled={held(token) <= 0n || price < min} onClick={() => void sellCard(token, price)}>
              {zh ? "挂单（不上链，不签名）" : "List it (no transaction yet)"}
            </button>
            <p className="muted">
              {zh
                ? "有人要买时，你的页面向 LSP 要一张收款发票，再把卡锁给买家（签名一次）。锁卡的 Cell 约 211 CKB：成交后其中 142 CKB 随卡归买家，其余退给你；48 小时没付款，卡原样退回。"
                : "When someone buys, your page asks the LSP for an invoice and locks the card for the buyer (one signature). The lock cell holds about 211 CKB: on a sale 142 CKB goes with the card to the buyer and the rest comes back; unpaid for 48 hours, the card comes back."}
            </p>
            <p className="muted">{zh ? `买卡需要你自己的 Fiber 节点付款（在「Fiber 赏金」页设置）${profile.fiberNode ? "：已设置" : "：未设置"}。领卡不用签名。` : `Buying pays from your own Fiber node (set it on the Fiber screen)${profile.fiberNode ? ": set" : ": not set"}. Claiming the card needs no signature.`}</p>
          </div>
          <div className="panel scroll" style={{ flex: 1, maxHeight: 300 }}>
            <h2>{zh ? "挂单" : "Offers"}</h2>
            {market.error && <p className="red">{market.error}</p>}
            {market.offers.length === 0 && <p className="muted">{zh ? "还没有挂单。" : "No offers yet."}</p>}
            {market.offers.map((o) => (
              <OfferRow key={o.id} o={o} me={me} zh={zh} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
