import { useState } from "react";
import { verifyHex } from "../game";
import { t } from "../i18n";
import { useStore } from "../store";

const STEPS: { title: { en: string; zh: string }; body: { en: string; zh: string } }[] = [
  {
    title: { en: "1 · Open a run", zh: "1 · 开局" },
    body: {
      en: "The run-opening transaction creates a run Cell that records your Ledger cards; the script checks you hold their tokens. The block hash plus the Cell's out point give the seed, and the seed draws the commission, so nobody — not even the game — can pick the deck order or the reward.",
      zh: "开局交易创建一个对局 Cell，记下你带的账本卡，脚本会检查你确实持有这些卡的代币。区块哈希加上这个 Cell 的 out point 生成种子，种子再抽出本局委托，所以谁都无法挑选牌序或奖励，包括游戏方。",
    },
  },
  {
    title: { en: "2 · Play; every action is a byte", zh: "2 · 游玩：每个操作都是几个字节" },
    body: {
      en: "The rules run in a Rust engine compiled to WebAssembly, right here in the page. Each click becomes 1–4 bytes on the tape. A whole run is usually a few hundred bytes.",
      zh: "规则在一个 Rust 引擎里运行，编译成 WebAssembly 跑在这个网页中。每次点击变成磁带上的 1–4 个字节，一整局通常只有几百字节。",
    },
  },
  {
    title: { en: "3 · Verify by replaying", zh: "3 · 重放即验证" },
    body: {
      en: "The same Rust code compiles to RISC-V and runs in CKB-VM as a verifier script: it replays the tape and checks the claimed result. Anyone can re-run it with ckb-debugger. Visuals never affect the result.",
      zh: "同一份 Rust 代码编译成 RISC-V，作为验证脚本在 CKB-VM 里运行：重放磁带并核对声明的结果。任何人都能用 ckb-debugger 复现。画面永远不影响结果。",
    },
  },
  {
    title: { en: "4 · Get paid, even with no wallet", zh: "4 · 领奖：没有钱包也能收" },
    body: {
      en: "Burning the result Cell releases the commission: a Ledger card token (xUDT). Its mint is a lock that needs no key: anyone may use it, but only to mint exactly what burned results earn. Next: delivery through a claim cell, so a newcomer with no CKB can receive it — the mechanism proven in Chest Hunt.",
      zh: "销毁结果 Cell 就能领到本局委托：一枚账本卡代币（xUDT）。它的铸币权是一个不需要私钥的 lock：谁都能用，但只能铸出销毁的结果应得的数量。下一步：经 claim cell 发放，让没有 CKB 的新玩家也能领取——这套机制已在「宝箱猎人」里跑通。",
    },
  },
];

const STATUS: { item: { en: string; zh: string }; state: "done" | "wip" | "plan" }[] = [
  { item: { en: "Rules engine (Rust, no_std), 13 tests, simulator for balance", zh: "规则引擎（Rust，no_std）、13 项测试、数值模拟器" }, state: "done" },
  { item: { en: "Same engine as WebAssembly in this game (121 KB, no imports)", zh: "同一引擎编译为 WebAssembly 用于本游戏（121 KB，无外部依赖）" }, state: "done" },
  { item: { en: "Same engine builds for RISC-V (CKB-VM target)", zh: "同一引擎可编译为 RISC-V（CKB-VM 目标）" }, state: "done" },
  { item: { en: "Tape format, local verification and replay", zh: "磁带格式、本地验证与回放" }, state: "done" },
  { item: { en: "Claim cell + Fiber hold invoice payouts (Chest Hunt, testnet e2e)", zh: "Claim cell + Fiber hold invoice 发奖（宝箱猎人，测试网端到端）" }, state: "done" },
  { item: { en: "Verifier script on testnet: replays the tape, certifies the result in a cell", zh: "验证脚本已上测试网：重放磁带，把结果认证进 Cell" }, state: "done" },
  { item: { en: "Play on chain from the browser: connect a wallet (JoyID and others via CCC), open, record and claim", zh: "在浏览器里直接上链：连接钱包（经 CCC 支持 JoyID 等），开局、记录结果、领奖" }, state: "done" },
  { item: { en: "Ledger cards and Ash shards as xUDT tokens; commission minted on chain by a keyless mint lock", zh: "账本卡与灰烬碎片上链为 xUDT 代币；委托奖励由无私钥的铸币 lock 链上发放" }, state: "done" },
  { item: { en: "Opening a run checks the Ledger card tokens you hold", zh: "开局时检查你持有的账本卡代币" }, state: "done" },
  { item: { en: "New players with no CKB: a sponsor pool grant through a fiber-claim-cell claim cell, no signature", zh: "没有 CKB 的新玩家：赞助池经 fiber-claim-cell 的 claim cell 发放，无需签名" }, state: "done" },
  { item: { en: "Same-seed duels with staked Ledger cards: commit, reveal, replayed and paid out on chain", zh: "同种子押卡对决：承诺、揭示，链上重放并结算" }, state: "done" },
  { item: { en: "The whole site stored on chain as one CKBFS file, with a small loader page", zh: "整个网站作为一个 CKBFS 文件存在链上，另配一个小加载页" }, state: "done" },
  { item: { en: "Fiber bounties: over the player's channel through an LSP, or claimed on L1 with no signature and no CKB; tested on testnet", zh: "Fiber 赏金：经 LSP 转进玩家的通道，或在 L1 免签名、无需 CKB 领取；测试网已跑通" }, state: "done" },
  { item: { en: "All money in the operator's game coin EMB, never CKB: bounties, prices and duel stakes, over Fiber channels or claimed on L1", zh: "钱一律用运营方的游戏币 EMB，不用 CKB：赏金、标价和对决押注，走 Fiber 通道，或在 L1 领取" }, state: "done" },
  { item: { en: "One signature per run: the result cell under a keyless lock, claimed by the page itself", zh: "每局只签一次：结果 Cell 放在免签名 lock 下，由页面自动领取" }, state: "done" },
  { item: { en: "Card trades: the card locked on L1, paid in EMB over Fiber, claimed with the preimage the payment reveals", zh: "卡牌交易：卡锁在 L1，用 EMB 经 Fiber 付款，凭付款公开的原像领卡" }, state: "done" },
  { item: { en: "EMB duels over Fiber: crossed stakes locked by the opponent's hash, the operator referees and cannot keep a stake; nothing on L1, nothing signed", zh: "经 Fiber 押 EMB 对决：押注交叉锁在对手的哈希上，运营方当裁判、拿不走押注；不上 L1，不签名" }, state: "done" },
];

export function Logic() {
  const { profile, go, history, state, prev } = useStore();
  const lang = profile.lang;
  const [out, setOut] = useState<string | null>(null);
  const last = history[0];
  const back = () => go(prev === "game" && state ? "game" : "title");
  const mark = { done: { en: "done", zh: "已完成" }, wip: { en: "in progress", zh: "进行中" }, plan: { en: "planned", zh: "计划中" } };
  const color = { done: "var(--t)", wip: "var(--o)", plan: "var(--s)" };
  return (
    <div className="screen dim" style={{ backgroundImage: "url(bg/night-3.png)", display: "flex", flexDirection: "column" }}>
      <div className="row">
        <h1>{t("logic", lang)}</h1>
        <span className="grow" />
        <button className="btn" onClick={back}>
          {t("back", lang)}
        </button>
      </div>
      <div className="scroll grow" style={{ minHeight: 0, marginTop: 6 }}>
        <div className="row" style={{ alignItems: "stretch", gap: 6 }}>
          {STEPS.map((s) => (
            <div key={s.title.en} className="panel" style={{ flex: 1 }}>
              <h2>{s.title[lang]}</h2>
              <p>{s.body[lang]}</p>
            </div>
          ))}
        </div>
        <div className="row" style={{ alignItems: "stretch", gap: 6, marginTop: 6 }}>
          <div className="panel plain" style={{ flex: 1 }}>
            <h2>{lang === "zh" ? "完成情况（如实）" : "Where it stands (honestly)"}</h2>
            {STATUS.map((s) => (
              <div key={s.item.en} className="row" style={{ alignItems: "flex-start" }}>
                <span style={{ color: color[s.state], width: 58, flex: "none" }}>{mark[s.state][lang]}</span>
                <span>{s.item[lang]}</span>
              </div>
            ))}
            <p className="muted" style={{ marginTop: 4 }}>
              {lang === "zh"
                ? "当前版本离线运行：种子为随机模拟，收藏存在本设备，奖励在本地磁带验证通过后发放。"
                : "This build runs offline: the seed is simulated, the collection lives on this device, and payouts follow a local tape verification."}
            </p>
          </div>
          <div className="panel plain" style={{ width: 230 }}>
            <h2>{lang === "zh" ? "试一试：验证最近一局" : "Try it: verify your last run"}</h2>
            {last ? (
              <>
                <p className="muted">
                  {last.hex.length / 2} {t("bytes", lang)} · {t(last.status as "cleared", lang)} · {last.fights_passed}/9
                </p>
                <div className="mono" style={{ maxHeight: 56, overflow: "hidden" }}>
                  {last.hex}
                </div>
                <button
                  className="btn gold"
                  style={{ marginTop: 4 }}
                  onClick={() => {
                    const v = verifyHex(last.hex).verdict;
                    setOut(v.ok && v.state_hash === last.state_hash ? `✔ ${t("verified", lang)}\n${v.state_hash}` : `✘ ${t("mismatch", lang)}`);
                  }}
                >
                  {t("verify", lang)}
                </button>
                {out && (
                  <div className={out.startsWith("✔") ? "orange mono" : "red"} style={{ whiteSpace: "pre-line" }}>
                    {out}
                  </div>
                )}
              </>
            ) : (
              <p className="muted">{t("no_tapes", lang)}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
