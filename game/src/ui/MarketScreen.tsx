import { useEffect, useState } from "react";
import { client, getSigner, txLink } from "../chain/chain";
import * as fiber from "../chain/fiber";
import { COIN_NAME } from "../chain/pinned";
import { PAGES } from "../content";
import { COSMETICS, KIND_NAMES, equippedOf, type CosmeticKind } from "../cosmetics";
import { buyOffer, buyOfferOnL1, cancelOffer, equipCosmetic, listingOf, lockOfferForBuyer, marketTick, MIN_PRICE, refreshCosmetics, retryOffer, sellCard, validOffer } from "../game";
import { useStore, type MarketOffer } from "../store";
import { Sprite } from "./Sprite";
import { WalletButton } from "./Wallet";

/** A board amount in the coin's smallest unit; 0 for anything that is not one. */
const units = (s?: string) => {
  try {
    return BigInt(s ?? "0");
  } catch {
    return 0n;
  }
};
const ckb = (shannons: string) => (Number(units(shannons) / 1_000_000n) / 100).toString();
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

const STATE = {
  open: { zh: "在售", en: "For sale" },
  taken: { zh: "有人要买，等卖家锁卡", en: "Taken; the seller locks the card" },
  locked: { zh: "卡已锁在链上，等付款", en: "Card locked on chain; awaiting payment" },
  done: { zh: "已成交", en: "Sold" },
  cancelled: { zh: "已撤下", en: "Withdrawn" },
  closed: { zh: "已下架或在 L1 售出", en: "Off the board (sold or withdrawn on L1)" },
};

/** Where this wallet's coin is: on L1, and in the channels of its own Fiber node. */
type Funds = { l1: bigint; channel?: bigint };

function OfferRow({ o, me, zh, funds }: { o: MarketOffer; me: string; zh: boolean; funds: Funds | null }) {
  const { market, profile } = useStore();
  const price = BigInt(o.price);
  const canL1 = !!o.l1 && !!funds && funds.l1 >= price;
  const canFiber = !!profile.fiberNode && (funds?.channel === undefined || funds.channel >= price);
  // Token 6 is the Ash shard, not a card (PAGES[6] is an in-run page).
  const shard = o.item === undefined && o.token === 6;
  const page = o.item === undefined && !shard ? PAGES[o.token] : undefined;
  const item = o.item === undefined ? undefined : COSMETICS.find((c) => c.id === o.item);
  const mine = o.seller.lockHash === me;
  const bought = o.buyer?.lockHash === me;
  const status = market.status[o.id];
  // A seller locks only an offer this device listed, at the price it listed it at.
  const listed = mine && o.state === "taken" ? listingOf(me, o) : undefined;
  return (
    <div className="bounty offer" data-id={o.id} data-state={o.state}>
      <div className="row">
        {shard ? (
          <span className="shard-name">{zh ? "灰烬碎片" : "Ash shard"}</span>
        ) : page ? (
          <>
            <Sprite k={page.key} scale={0.35} />
            <span>
              L{o.token + 1} {page.name[zh ? "zh" : "en"]}
            </span>
          </>
        ) : (
          <>
            <span className="swatch" style={{ display: "inline-block", width: 22, height: 22, background: `#${(item?.color ?? 0).toString(16).padStart(6, "0")}`, border: "2px solid #48362e" }} />
            <span className="cosmetic-name">
              {item ? `${item.name[zh ? "zh" : "en"]} · ${KIND_NAMES[item.kind][zh ? "zh" : "en"]}` : zh ? "外观" : "Cosmetic"}
            </span>
          </>
        )}
        <span className="orange">
          {ckb(o.price)} {COIN_NAME}
        </span>
        <span className={o.state === "done" ? "green" : "muted"}>{STATE[o.state][zh ? "zh" : "en"]}</span>
        {mine && <span className="tag">{zh ? "我卖的" : "mine"}</span>}
        {o.seller.lockHash === market.shop?.lockHash && <span className="tag shop-tag">{zh ? "运营方商店" : "operator's shop"}</span>}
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
        {!mine && (o.state === "open" || o.state === "taken") && o.l1 && (
          <button className="btn orange buy-l1" disabled={!canL1} title={zh ? "用钱包在 L1 上的 EMB：一笔交易，签名一次，卖家不用在线" : "With your EMB on L1: one transaction, one signature; the seller need not be online"} onClick={() => void buyOfferOnL1(o)}>
            {zh ? "用 L1 上的 EMB 买" : "Buy with EMB on L1"}
          </button>
        )}
        {!mine && o.state === "open" && (
          <button className="btn orange buy" disabled={!canFiber} title={zh ? "用你节点通道里的 EMB 付款" : "Pay with the EMB in your node's channel"} onClick={() => void buyOffer(o)}>
            {zh ? "经 Fiber 买" : "Buy over Fiber"}
          </button>
        )}
        {mine && o.state === "taken" && (
          <button
            className="btn orange lock-for-buyer"
            disabled={!listed}
            title={listed ? (zh ? "把卡锁给这个买家，签名一次" : "Lock the card for this buyer: one signature") : zh ? "这个挂单不是在这台设备上挂的" : "This offer was not listed from this device"}
            onClick={() => void lockOfferForBuyer(o)}
          >
            {zh ? "锁卡给买家" : "Lock for buyer"} · {ckb(listed?.price ?? o.price)} {COIN_NAME}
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

/** What this wallet holds of the cosmetics, and what is equipped. Only how the table looks changes. */
function MyCosmetics({ zh }: { zh: boolean }) {
  const { ownedCosmetics, profile } = useStore();
  useEffect(() => void refreshCosmetics(), []);
  if (!ownedCosmetics.length) return <p className="muted">{zh ? "外观（皮肤、特效）在右边的挂单里买；只改样子，不改规则。" : "Cosmetics (skins, effects) are on sale on the right; they change looks, never rules."}</p>;
  return (
    <div id="my-cosmetics">
      <h2>{zh ? "我的外观" : "My cosmetics"}</h2>
      {(["ember", "table", "frame"] as CosmeticKind[]).map((kind) => {
        const mine = COSMETICS.filter((c) => c.kind === kind && ownedCosmetics.includes(c.id));
        if (!mine.length) return null;
        const on = equippedOf(profile.cosmetics, kind)?.id;
        return (
          <div className="row" key={kind} style={{ gap: 4, flexWrap: "wrap" }}>
            <span className="muted">{KIND_NAMES[kind][zh ? "zh" : "en"]}</span>
            {mine.map((c) => (
              <button key={c.id} className={`btn equip ${on === c.id ? "orange" : ""}`} data-id={c.id} onClick={() => void equipCosmetic(kind, on === c.id ? undefined : c.id)}>
                {c.name[zh ? "zh" : "en"]}
                {on === c.id ? (zh ? " ✓" : " ✓") : ""}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function MarketScreen() {
  const { profile, go, wallet, market, chainStatus } = useStore();
  const zh = profile.lang === "zh";
  const held = (t: number) => (wallet ? wallet.tokens[t] : 0n);
  const first = [0, 1, 2, 3, 4, 5].find((t) => held(t) > 0n) ?? 0;
  const [token, setToken] = useState(first);
  const unit = COIN_NAME;
  const min = 200;
  const [price, setPrice] = useState(300);
  const priceUnits = Number.isFinite(price) && price >= min ? BigInt(Math.round(price)) * 100_000_000n : 0n;
  const buyBack = units(market.shop?.buyBack[token]);
  // The loop runs from game.ts on every screen; this only saves the first wait.
  useEffect(() => {
    void marketTick().catch(() => undefined);
  }, [wallet?.lockHash]);
  // Only well-formed offers are shown, whatever is in the store.
  const offers = market.offers.filter(validOffer);
  useEffect(() => setToken(first), [wallet?.lockHash, first]);
  const me = wallet?.lockHash ?? "";
  const [funds, setFunds] = useState<Funds | null>(null);
  useEffect(() => {
    if (!wallet || !fiber.enabled()) return;
    void (async () => {
      const i = await fiber.operatorInfo();
      const signer = getSigner();
      if (!signer) return;
      const l1 = await fiber.coinBalance(client, (await signer.getRecommendedAddressObj()).script, i.coin);
      const channel = profile.fiberNode ? await fiber.nodeCoinBalance(profile.fiberNode, i.coin).catch(() => undefined) : undefined;
      setFunds({ l1, channel });
    })().catch(() => undefined);
  }, [wallet?.lockHash, profile.fiberNode, offers.length]);

  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/auction.png)" }}>
      <div className="row">
        <h1 style={{ whiteSpace: "nowrap" }}>{zh ? "卡牌交易" : "Card market"}</h1>
        <span className="muted" style={{ marginLeft: 8 }}>
          {zh ? "卡锁在 L1；用 L1 上的 EMB 一笔交易成交，或者用通道里的 EMB 经 Fiber 付款。哪种都是要么一起完成，要么都不发生。" : "The card is locked on L1; pay with EMB on L1 in one transaction, or with EMB in a channel over Fiber. Either way, both sides complete or neither does."}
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
              <span className="grow">{zh ? `价格（${unit}）` : `Price (${unit})`}</span>
              <input type="number" min={min} value={price} style={{ width: 80 }} onChange={(e) => setPrice(Number(e.target.value))} />
            </div>
            <button className="btn orange sell" disabled={held(token) <= 0n || priceUnits < MIN_PRICE} onClick={() => void sellCard(token, priceUnits)}>
              {zh ? "挂单（卡锁进 L1，签名一次）" : "List it (card locked on L1, one signature)"}
            </button>
            {market.shop && (
              <>
                <button className="btn sell-to-shop" disabled={held(token) <= 0n || buyBack < MIN_PRICE} onClick={() => void sellCard(token, buyBack)}>
                  {zh ? `卖给运营方（回收价 ${ckb(buyBack.toString())} ${unit}）` : `Sell to the operator (buy-back ${ckb(buyBack.toString())} ${unit})`}
                </button>
                <p className="muted" id="shop-prices">
                  {zh ? "运营方商店：按回收价挂单，几秒内就被它在 L1 上买走；它把收来的卡按售价再卖。卡只来自回收，不会凭空铸造。" : "The operator's shop: list at its buy-back price and it buys on L1 within seconds; it sells what it bought at its own price. Its cards come only from buy-back, never minted for it."}
                  <br />
                  {[0, 1, 2, 3, 4, 5].map((t) => `L${t + 1} ${ckb(market.shop!.buyBack[t])}/${ckb(market.shop!.sell[t])}`).join(" · ")}
                  {zh ? `（回收/售价，${unit}）` : ` (buy-back/sell, ${unit})`}
                </p>
              </>
            )}
            <p className="muted">
              {zh
                ? "挂单时卡锁进 L1 上的挂单 Cell（约 292 CKB）。买家用 L1 上的 EMB 买：一笔交易同时把钱付给你、把卡给他，你不用在线，你收到一个装着货款的 142 CKB Cell。买家用 Fiber 买：你点「锁卡给买家」，页面把卡改锁给他（再签一次），他付款时你收款。撤下随时可以，卡回到你的钱包。"
                : "Listing locks the card in an offer cell on L1 (about 292 CKB). A buyer paying with EMB on L1 does it in one transaction that pays you and takes the card; you need not be online, and you get the money in a 142 CKB cell. A buyer paying over Fiber: press Lock for buyer and your page locks the card for them (one more signature); you collect as they pay. You can withdraw any time; the card comes back."}
            </p>
            <MyCosmetics zh={zh} />
            <p className="muted" id="my-funds">
              {zh ? "我的 EMB：" : "My EMB: "}
              {funds ? `L1 ${ckb(funds.l1.toString())}` : "…"}
              {funds?.channel !== undefined ? (zh ? ` · 通道 ${ckb(funds.channel.toString())}` : ` · channel ${ckb(funds.channel.toString())}`) : ""}
              {zh ? "。在 L1 上的 EMB 直接买；在通道里的经 Fiber 买（需要你自己的节点）。不用为了买卡开关通道。" : ". EMB on L1 buys directly; EMB in a channel buys over Fiber (needs your own node). No channel to open or close to buy."}
            </p>
          </div>
          <div className="panel scroll" style={{ flex: 1, maxHeight: 300 }}>
            <h2>{zh ? "挂单" : "Offers"}</h2>
            {market.error && <p className="red">{market.error}</p>}
            {offers.length === 0 && <p className="muted">{zh ? "还没有挂单。" : "No offers yet."}</p>}
            {offers.map((o) => (
              <OfferRow key={o.id} o={o} me={me} zh={zh} funds={funds} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
