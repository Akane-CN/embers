[English](FIBER.md) | 中文

# Fiber：赏金、卡牌交易与对决

一局记上链之后有两份奖励：
- **账本卡或碎片**：和以前一样，由无私钥的铸币 lock 在 L1 铸出。
- **一笔赏金**：由游戏运营方通过 [Fiber](https://github.com/nervosnetwork/fiber) 支付，币种是运营方自己发行的游戏币 EMB（余烬币）。

**钱一律用 EMB，不用 CKB。** 赏金、卡价、对决押注都是 EMB；CKB 只用来支付 L1 上的状态（Cell 和手续费）。所以玩家收钱不需要任何 CKB。下面最早的几次测试网运行用的是 CKB，那是这条规则定下之前。

赏金能送到每一位玩家手里：
- **有 Fiber 节点、并且和 LSP 有通道：** 几秒钟内经通道到账。
- **没有：** 在 L1 上领取。没有节点、没有通道、甚至一个 CKB 都没有的玩家都能领。
- **没人领取：** 退回运营方。

玩家之间还可以：
- **用 EMB 买卖账本卡。** 卡锁在 L1，钱走 Fiber，两者要么一起完成，要么都不发生（见[卡牌交易](#卡牌交易卡锁在-l1钱走-fiber)）。
- **押 EMB 对决。** 押注是 Fiber 付款，运营方当裁判。不上 L1、不签名，运营方也拿不走押注（见[押 EMB 对决](#押-emb-对决赌注走-fiber)）。

**视频。** 都有中英字幕。

| 视频 | 时长 | 内容 |
| --- | --- | --- |
| [赏金 · 操作演示](../reports/demo/embers-fiber-demo.mp4) | 3 分 30 秒 | 测试网上的真实网页，三种结局（用 CKB 支付，在改用 EMB 之前） |
| [赏金 · 原理](../reports/demo/embers-fiber-explainer.mp4) | 1 分 55 秒 | 协议动画 |
| [游戏币赏金](../reports/demo/embers-coin-demo.mp4) | 约 1 分钟 | 没有节点的玩家在 L1 领取一笔游戏币赏金 |
| [卡牌交易 · 操作演示](../reports/demo/embers-trade-demo.mp4) | 1 分钟 | 测试网上的两个真实页面：没有节点的卖家，以及用自己节点付 EMB 的买家 |
| [卡牌交易 · 原理](../reports/demo/embers-trade-explainer.mp4) | 1 分 10 秒 | 原子交换的动画 |
| [EMB 对决 · 操作演示](../reports/demo/embers-duel-demo.mp4) | 1 分钟 | 两个真实页面，各有自己的 Fiber 节点：发起、付押注、各打一局、付给赢家 |
| [EMB 对决 · 原理](../reports/demo/embers-duel-explainer.mp4) | 1 分 30 秒 | 动画：押注交叉锁住，以及为什么运营方拿不走押注 |

## 谁运行什么

| 部分 | 谁运行 | 是什么 |
| --- | --- | --- |
| 游戏 | 静态网站（GitHub Pages） | 不变。领赏金、挂单公告板和对决时调用运营方的 API |
| 运营方 API | 游戏运营方 | [operator/](../operator/)：在链上核对结果，再由运营方节点付款；挂单公告板；对决裁判 |
| 运营方 Fiber 节点 | 游戏运营方 | 支付赏金和对决奖金，扣住对决押注；与 LSP 有通道 |
| LSP | 运营方或第三方 | 常驻在线的 Fiber 节点，运行 [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) 的 LSP 模块（RFC 0001：异步收款） |
| 玩家 | 浏览器 + 钱包；Fiber 节点可选（买卡、对决押注时需要） | 保管原像；在 L1 领取，或经通道收款 |

## 流程

1. **登记（每个钱包一次）。**
   - 钱包签一次名。页面由这个签名推导出一批原像 `r`，原像不会离开玩家这边。
   - 页面把它们的哈希 `H` 连同玩家的 L1 lock 交给 LSP。
   - 如果页面能连上玩家自己的 Fiber 节点，也一并登记。
2. **把一局记上链。** `embers-run` 在链上重放磁带，结果 Cell 里写着玩家的 lock。
3. **请求赏金。**
   - 页面调用 `POST /api/bounty`，带上结果的 out point、接收方 id 和 `auth_hash`。
   - 运营方从链上读回结果 Cell，检查这个输出的类型是 `embers-run`，并等它确认 3 个区块。
   - 运营方重新计算 `receiver_id = sha256(玩家 lock hash ‖ auth_hash)`。这正是 LSP 自己推导 id 的方式，所以这个接收方只能付给打这一局的 lock。
   - 然后向 LSP 为玩家的某个 `H` 开出的 hold invoice 付款。
   - 每个结果只付一次。
4. **LSP 扣住付款。** 没有 `r`，谁也结算不了。
   - **A 路：** 能连上玩家的节点。
     - 页面让玩家节点用同一个 `H` 开发票，LSP 经两者之间的通道转过去。
     - 玩家节点用 `r` 收款，`r` 回到运营方，付款完成。
     - 测试网上约 6 秒。
   - **B 路：** 没有节点，或者玩家不在线。
     - LSP 把扣除手续费后的赏金锁进一个 claim Cell（`async-claim-lock`）：它只能付给玩家的 lock，过期后只能退给 LSP。
     - 页面先从链上读回这个 Cell 核对，再决定是否信任它。
     - **领取**交易只花这个 Cell，手续费也从它出：不需要签名，玩家也不需要有自己的 CKB。
     - 领取把 `r` 公开在链上；LSP 读到后向运营方结算。
   - **没人领取：** LSP 收回过期的 Cell，然后取消扣住的付款，钱回到运营方的节点。
     - 临近期限时页面不再提供领取，避免和退回抢跑。

```mermaid
flowchart LR
    O["运营方节点"] -- "按 H 开的 hold invoice" --> L["LSP 扣住"]
    L -- "玩家节点在线（A）" --> N["玩家的通道"]
    L -- "无节点 / 不在线（B）" --> C["L1 上的 claim Cell"]
    C -- "用 r 领取，无需签名" --> P["玩家的 L1 地址"]
    C -- "过期" --> R["退回 LSP；付款取消 → 运营方"]
```

## 测试网结果

全部使用真实的 Fiber 节点（fnn v0.10.1，运营方 → LSP → 玩家节点），连接 CKB 测试网，并通过真实的游戏页面完成。记录：[reports/fiber-bounties.json](../reports/fiber-bounties.json)。

最早这几次用 CKB 支付，那时还没有规定只用 EMB：

| 结局 | 经过 | 检查 |
| --- | --- | --- |
| A：经通道到账 | 通关一局（[结果](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7)）得 300 CKB 赏金。付款后 6 秒转到，玩家通道增加 299.7 CKB | 8/8 |
| B：在 L1 领取 | 300 CKB（[结果](https://testnet.explorer.nervos.org/transaction/0xae87bb4b5102699afc7a7b3e1ef24b44df5c169aa8c3c582d6fd27fd0956e901)）→ [claim Cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [领取](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0)：一个输入，一个输出，298.7 CKB 付给玩家，无需签名。之后运营方的付款成功 | 8/8 |
| C：没人领取 | 200 CKB → [claim Cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [退回](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9)。运营方的付款干净地失败，通道余额与之前分毫不差。（领取期限用 LSP 模块的测试开关缩短到 150 秒） | 6/6 |

游戏币赏金、卡牌交易与对决（记录：[fiber-bounty-coin-A](../reports/fiber-bounty-coin-A.json)、[fiber-bounty-coin-B](../reports/fiber-bounty-coin-B.json)、[fiber-swap-coin](../reports/fiber-swap-coin.json)、[fiber-swap](../reports/fiber-swap.json)、[fiber-duel](../reports/fiber-duel.json)、[fiber-duel-b-wins](../reports/fiber-duel-b-wins.json)）：

| 内容 | 经过 | 检查 |
| --- | --- | --- |
| EMB 赏金，A 路 | 600 EMB（[结果](https://testnet.explorer.nervos.org/transaction/0x74959dce85d387b0542d017eddfb2e169b7dfaa0f705ac5f44e5cddb3121b6f5)）：付款后 3 秒，599.4 EMB 进了玩家的 EMB 通道 | 8/8 |
| EMB 赏金，B 路 | 1,000 EMB（[结果](https://testnet.explorer.nervos.org/transaction/0xafa518e67948c3a0c882b85fcb81bfaf8dd9cd2313ca9fe673023bb3b562af59)）→ [claim Cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [领取](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396)：玩家得到装在 142 CKB Cell 里的 856 EMB，69 CKB 退回 LSP，无需签名 | 8/8 |
| 用 EMB 买卡 | L4 卖 250 EMB（视频里的这一笔；之前一笔 L1 卖 250 EMB 也是 9/9）：[锁卡](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → 买家经 Fiber 付款 → 卖家[在 L1 收款](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → 买家用原像[领卡](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310)，无需签名 | 9/9 |
| 用 CKB 买卡 | 另外三笔（L4、L2、L1），都完成了锁卡、付款、收款、领卡；例如[锁卡](https://testnet.explorer.nervos.org/transaction/0xdb35e98046d537c09b005fd14b875daedf8bf04041caea575b626555e75fcb33) → [领卡](https://testnet.explorer.nervos.org/transaction/0xec4272df198b6499bfe239f25619d5569e413d8d0ccd35f66177f7b5323034aa) | 8/9（一个页面记录到一次资源 404；交易本身的检查全部通过） |
| EMB 对决，A 赢 | 每方 500 EMB，种子区块 [23365828](https://testnet.explorer.nervos.org/block/23365828)。A 通关（清算值 24,344），B 熄灭（3,773）。A 的通道 +499.5 EMB，B 的 −500.5 EMB；B 的押注用 A 的原像结算。签名交易 0 笔。这是视频里那一场；测试运行从发起到付款约 50 秒 | 11/11 |
| EMB 对决，B 赢 | 每方 300 EMB，种子区块 [23365842](https://testnet.explorer.nervos.org/block/23365842)。B 通关（22,631），A 没有（748）。B 的通道 +299.7 EMB，A 的 −300.3 EMB | 11/11 |

CKB 赏金的每种结局各跑了两次：一次作为测试，一次用来录视频。EMB 对决通过了四次：A 赢三次（一次测试、两次录像，视频用的是第二次），B 赢一次。运营方逻辑另有 14 项单元测试（`npm run test:operator`）：
- **赏金（5 项）：** 赏金规则、解码真实的结果 Cell、每个结果只付一次、接收方绑定、确认数、每日上限、付款失败后重试。
- **对决裁判（9 项，用真实引擎和机器人磁带）：** 押注交叉锁住；付给赢家，并用赢家的原像结算输家的押注；别的种子或别的卡打出的磁带被拒；不揭示的一方输；平局和无人参与都退回双方押注；押注没到齐则对决作废；与 embers-duel 相同的胜负顺序；重启后不会重复付款。

## 赏金规则

这是运营方自己的规则，写在 [operator/bounty.ts](../operator/bounty.ts)，单位是 EMB：

| 对局 | EMB |
| --- | --- |
| 通关 | 1,000 |
| 未通关 | 300，每熬过一夜再加 150 |
| 放弃，或一场都没过 | 无 |
| 每位玩家 | 每天最多 5 笔 |

LSP 收取的手续费：
- A 路：0.1%。
- B 路：1 EMB 加 0.1%，用来支付领取交易；另扣 142 EMB，抵 LSP 为玩家垫付的代币 Cell 容量。

## 游戏币 EMB

EMB 是运营方发行的 xUDT（[铸造交易](https://testnet.explorer.nervos.org/transaction/0x6953024046982d03d9b1fd08f856014f612fce1ee213cd3282221db7e0212cba)），只有运营方的发行私钥能铸造。赏金、卡价和对决押注都用 EMB 计，运营方服务没有它就不启动：
- **它不值 CKB。** 刷赏金的机器人拿到的是 EMB，不是运营方的 CKB；EMB 有多少，由运营方决定。
- **它像 CKB 一样走 Fiber。** 每个节点都把它加进白名单（节点配置里的 `udt_whitelist`），EMB 通道按 运营方 → LSP → 玩家 开在 CKB 通道旁边。
- **A 路在 L1 上零成本。** 赏金直接进玩家的 EMB 通道。
- **B 路要垫付代币 Cell。** 在 L1 上，一个代币 Cell 需要 142 CKB 容量，没有 CKB 的玩家拿不出来。LSP 先垫付，再按报价（这里是 1 EMB 抵 1 CKB）从赏金里扣回 EMB，这正是 RFC 0001 为稳定币设计的做法。一笔 1,000 EMB 的赏金到玩家手里是 856 EMB，装在一个 142 CKB 的 Cell 里：142 EMB 抵 Cell，1 EMB 基础费，再加 0.1%。

EMB 改变不了的是：这 142 CKB 是真实的容量。它们来自 LSP 的 L1 钱包，最后留在玩家的 Cell 里；用 EMB 扣回只是给它定了个价。玩家自己不出 CKB。泄漏的上限和以前一样：每笔赏金都要一局真实上链的对局，每位玩家每天最多 5 笔。走通道（A 路）就完全没有这笔开销。

这需要 LSP 模块支持 xUDT。改动写在 fiber-claim-cell 的 `claude/xudt-payments` 分支上，现已合并进它的 [`main`](https://github.com/Akane-CN/fiber-claim-cell)，Embers 固定引用这个提交（`07801d9`）。它加入了：
- 按配置的 UDT 开 hold invoice；
- A 路只转给同一种 UDT 的发票；
- 带垫付的 xUDT claim Cell，以及它的退回；
- 收款方对 UDT claim Cell 的核对；
- `lsp_async_payment_owner`：任何人都能查询某个支付哈希是哪个接收方、哪个 L1 lock 登记的（下文的对决押注会用到）。

## 卡牌交易：卡锁在 L1，钱走 Fiber

账本卡可以卖 EMB。买卖双方都不需要信任对方，也不需要信任运营方：

1. **挂单。** 卖家在运营方的公告板上挂单、定价。公告板只是一个传话的 API，这一步不上链。
2. **接单。** 买家接下这个挂单。
3. **锁卡。** 卖家的页面向 LSP 要一张价格对应的发票。发票锁在卖家自己的一个支付哈希 H 上，它的原像 r 只有卖家有。然后页面把卡锁进 L1 上的 async-claim-lock Cell：拿出 r，卡只能给这个买家的 lock；48 小时后只能退回卖家；两种情况都不需要签名。卖家签名一次。
4. **核对后付款。** 买家的页面从链上读回锁卡 Cell，逐项核对：卡、买家、H、退款给卖家、剩余时间。都对上才用买家自己的 Fiber 节点付款，并把付款的有效期限制在锁卡到期前 12 小时以内。
5. **收款。** 卖家经 LSP 收款：有通道就走通道，没有节点、没有 CKB 就领一个 L1 claim Cell。收款就要拿出 r，r 沿付款的路由回到买家的节点，作为付款凭证。
6. **领卡。** 买家用 r 领卡。交易只花锁卡 Cell，不需要签名。卡连同它那个 142 CKB 的 Cell 归买家，锁卡 Cell 剩下的 69 CKB 退回卖家。

为什么是原子的：
- **不收钱，就不成交。** 卖家不收钱，r 就不会出现：买家的付款原路退回，卡到期退回卖家。
- **一收钱，就能完成。** 卖家一收钱，r 就公开了，买家至少还有 12 小时领卡。
- **只能给这个买家。** 卡只能给这个买家，别人在链上看到 r 也拿不走。

**卖家的 claim Cell 有领取期限。** 没有通道的卖家在 L1 上收款，收的是一个 claim Cell，和赏金的 B 路一样。从买家的付款到达 LSP 算起，大约 20 小时内可以领取：
- LSP 的发票给进来的付款 24 小时（`D_final`）。
- claim Cell 比这早 4 小时到期（`Δ_settle`），好让 LSP 还来得及向上游结算。
- 到期前 1 小时页面就不再提供领取（`Δ_margin`）。

页面开着时，卖家的页面会在 claim Cell 确认后立即领取，所以实际上几分钟就完成。如果卖家错过了期限，整笔交易一起取消，不会只完成一半：
- LSP 收回 Cell 并取消扣住的付款，买家的 EMB 原路退回。
- r 从没公开，所以卡在锁到期（48 小时）后退回卖家。
- 卖家只损失时间和锁卡交易的手续费。

成本与要求：
- **卖家：** 锁卡 Cell 约 211 CKB，其中 142 CKB 随卡给买家。不需要 Fiber 节点。
- **买家：** 需要一个与 LSP 有 EMB 通道的 Fiber 节点，页面通过它的 RPC（CORS）调用，和 A 路一样。
- **买家一直不付款：** 卡最多被锁 48 小时。

## 押 EMB 对决：赌注走 Fiber

两位玩家押同样多的 EMB，在同一个种子上各打一局，打得好的拿走双方押注。不上 L1、不签名、不需要 CKB。代码在 [operator/duel.ts](../operator/duel.ts)（裁判）和 [game/src/chain/fiberDuel.ts](../game/src/chain/fiberDuel.ts)（页面）。

1. **发起。** A 定押注（200–100,000 EMB）、带的账本卡（在 L1 上核对持有）和打完并提交的时限（15 分钟到 4 小时）。这一步只是在运营方那里登记。
2. **接受。** B 带着自己的卡接受。
   - 运营方向 LSP 为两人各要一张「赢了就付给你」的发票，分别锁在 `H_A` 和 `H_B` 上。这是两人登记过的哈希，原像只在各自的页面里。
   - 运营方再在自己的节点上为两人各开一张押注的 hold invoice，交叉锁住：**A 的押注锁在 `H_B` 上，B 的押注锁在 `H_A` 上。**
3. **核对后付押注。** 付款前，页面先问 LSP 这张押注发票的哈希是谁的（`lsp_async_payment_owner`）。答案是对手的 lock，才从玩家自己的节点付款。之后两份押注都被运营方的节点扣住，它一份都结算不了：两个原像它都不知道。
4. **种子。** 接受时，运营方定下一个区块高度：当前高度再往上两个块。种子是这个区块的哈希加上对决 id。接受时谁都不知道它，谁也选不了。
5. **承诺，再揭示。**
   - 打完一局，页面先交 `blake2b(lock hash ‖ 盐 ‖ 磁带)`。
   - 两人都承诺后（或时间到了），各自揭示盐和磁带。
   - 运营方用同一个 Rust 引擎（WebAssembly）重放两盘磁带，按 `embers-duel` 的顺序比：先比是否通关，再比累计清算值，再比剩余余烬。
   - 不揭示的一方输；平局双方押注都退回。
6. **付给赢家。** 假设 B 赢。
   - 运营方付 LSP 那张「付给 B」的发票，它锁在 `H_B` 上。LSP 经 B 的通道转给 B，或者把它锁进一个给 B 的 L1 claim Cell。
   - B 收款时交出 `r_B`，`r_B` 回到运营方，而它正好能结算 A 的押注。
   - 运营方取消 B 自己的押注，原路退回 B。

```mermaid
flowchart LR
    A["A 的节点"] -- "押注，锁在 H_B 上" --> O["运营方节点：扣住两份"]
    B["B 的节点"] -- "押注，锁在 H_A 上" --> O
    O -- "B 赢：付给 B，锁在 H_B 上" --> L["LSP"] --> B
    B -. "r_B 回来" .-> O
    O -. "r_B 结算 A 的押注；B 自己的押注取消" .-> A
```

运营方能做什么、不能做什么：
- **它判输赢。** 判决用到的一切都公开在 `GET /api/duels/:id`：种子区块、两份承诺、盐和磁带。谁都能用引擎重放核对。
- **它拿不走押注。** 输家的押注只能用赢家的原像结算，而运营方只有先付给赢家才拿得到它。
- **什么都不做，押注就退回。** 运营方要是一直不付，两份押注在 TLC 到期时原路退回付款人。
- **它换不了自己的哈希。** 付款的页面会先问 LSP 这个哈希是谁的。和运营方串通的 LSP 可以在这里撒谎；正因为这样，LSP 可以由第三方运行。

时限：
- **付押注：** 10 分钟。押注没到齐，对决作废，已到的押注退回。
- **揭示：** 10 分钟。
- **扣住押注：** 运营方最多扣住一份押注 36 小时。这涵盖整场对决，加上 LSP 送到赢家手里最长的 24 小时（其中 L1 上 20 小时）。
- **付款方的上限：** 页面允许自己押注的 TLC 最远在 48 小时后到期（36 小时，加上 LSP 4 小时的转发间隔，再加节点的随机偏移）。设成 40 小时，测试网上找不到路由。
- **LSP 的发票**有效期从 1 小时改成了 6 小时，因为赢家那张发票要等对决结束才付。

押卡对决仍然在 L1 上，用 [`embers-duel`](../contracts/README.zh-CN.md)，由链本身当裁判。为什么，见下一节。

## 押卡和发卡能不能走 Fiber？

账本卡和 EMB 一样是 xUDT，所以卡确实能走 Fiber：每种卡在节点上加进白名单、开这种卡的通道就行。上面的对决协议换成某种卡也不需要新东西，只是现在的代码只押 EMB。协议上没有障碍，没做的原因是成本：
- **每种卡、每位玩家都要一条通道。** 付一张卡，要先有这种卡在和 LSP 的通道里；收一张卡，要 LSP 在收款方的通道里有这种卡，所以 LSP 得持有每种卡的库存。
  - 每条这样的通道在 L1 上都有一个 funding Cell，两边都要占 CKB 容量。想经 Fiber 押卡的玩家，每种卡都要 CKB 和一笔 L1 交易，比在 `embers-duel` 里押一次卡的 L1 开销还多。
  - 运营方和 LSP 之间每种卡开一条通道没问题：7 种代币就是 7 条通道，两个节点都是我们的。问题在 LSP → 玩家这一段。
- **没有通道时的退路。** 代币走 B 路要一个约 211 CKB 的 xUDT claim Cell，其中 142 CKB 由 LSP 垫付，再按 RFC 0001 从代币里扣回。一张卡扣不出 142 CKB，所以每张卡都得有人贴约 142 CKB。EMB 正好避开了这笔开销。
- **发卡。** 奖励和押注不同。现在只有无私钥的铸币 lock 能造出卡，而且只能为同一笔交易里销毁的结果 Cell 铸造。改成经 Fiber 发卡，运营方就得先持有库存，由它决定谁拿到卡。

所以卡留在不需要信任任何人就能验证的地方，钱走 Fiber：赏金、卡价、对决押注。等玩家本来就常开着卡的通道时，经 Fiber 押卡才划算；到那时，对决只要把现在用 EMB 的 type script 换成某种卡的。

## 自己跑一遍（不常驻）

`scripts/fiber/env.mts` 会连接 CKB 测试网，启动四部分：运营方节点、LSP 节点、一个玩家节点（用于 A 路），以及 LSP 模块和运营方 API。节点密钥和通道在多次运行之间复用，停掉之后不留任何常驻进程。

先发行一次游戏币。这会给运营方节点、LSP 节点和 LSP 模块的钱包铸造 EMB，并给它们补充 CKB。没有游戏币，环境不会启动：

```bash
TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/coin.mts
```

```bash
TESTNET_PRIVATE_KEY=0x… FNN_BIN=…/fnn FNN_CONFIG_TEMPLATE=…/fiber/config/testnet/config.yml npm run fiber:env
```

`env.mts` 会让每个节点都把 EMB 加进白名单并开 EMB 通道，LSP 和运营方都用它。加上 `SECOND_PLAYER=1`，还会多跑一个玩家节点（RPC 在 18257 端口），开好 EMB 通道，并往两个玩家节点的通道里放一些 EMB，好让两人都能押注对决。

提供一个测试构建的游戏：

```bash
(cd game && npm run build:test && npx vite preview --outDir dist-test --port 4174)
```

打开 `http://localhost:4174/?operator=http://127.0.0.1:18400&rpc=http://127.0.0.1:18114/`。

浏览器测试会驱动真实页面，每次跑一种结局：

```bash
(cd game && SCENARIO=B TESTNET_KEY_FILE=… node tests/e2e/fiber-ui.cjs)
```

`SCENARIO` 可以是 `A`、`B` 或 `refund`；`refund` 需要用 `CLAIM_EXPIRY_SECONDS=150` 启动环境。加上 `DEMO=1 VIDEO_DIR=…` 就会录像。`scripts/fiber/stitch.mjs` 按字幕切分录像，并加速等待的部分。

卡牌交易用两个页面。卖家需要有卡；买家用玩家节点付款，所以这个节点的通道里要先有 EMB（跑一次 A 路赏金就有了）：

```bash
(cd game && SELLER_KEY=… BUYER_KEY=… TOKEN=0 PRICE=250 node tests/e2e/swap-ui.cjs)
```

EMB 对决用两个页面、两个玩家节点（环境要带 `SECOND_PLAYER=1` 启动）。`STRONG=B` 让 B 用更强的机器人：

```bash
(cd game && KEY_A=… KEY_B=… STAKE=500 node tests/e2e/fiber-duel.cjs)
```

常驻部署见 [DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md#7-fiber-赏金可选)。

## 信任什么

- **赏金是运营方的馈赠。** 没有脚本强制运营方付款；但钱一旦付出，只会到玩家手里，或者回到运营方。
- **LSP 拿不走赏金。** 它只有在玩家收到钱、`r` 公开之后才能向上游结算。B 路的 claim Cell 由 lock 约束：过期前只能付给玩家的地址，过期后只能退给 LSP。
- **玩家节点的 RPC。** A 路里页面会连玩家自己的 Fiber 节点，节点必须允许游戏的源（`rpc.cors_enabled` 加 `cors_allowed_origins`）。页面只调用 `node_info` 和 `new_invoice`。但被允许的源上的任何页面都能调这个 RPC，所以只允许游戏自己的源。
- **游戏币是运营方的。** 只有它的发行私钥能铸造 EMB，所以供给多少、能买什么，都由运营方决定。LSP 和玩家都造不出也拿不走。
- **挂单公告板只传话。** 不诚实的公告板可以拖延交易，或者显示假挂单，但拿不走卡也拿不走钱：买家付款前会在链上核对锁卡 Cell。
- **购买或押注时页面会用你的节点付款。** 你点「购买」后，页面会先核对锁住的卡，然后在你的 Fiber 节点上为这张挂单的发票调用 `send_payment`。对决押注要等 LSP 确认它锁在对手的哈希上，页面才付款。节点的 RPC 只应允许游戏自己的源。
- **对决的裁判是运营方。** 它判输赢，所用的输入谁都能重放核对。它拿不走押注；它要是拖着不办，押注会退回。谎报结果的裁判，任何人重放公开的磁带都能抓到。和它串通的 LSP 可以帮它换掉押注锁住的哈希。
- **收款种子存在哪里。** 种子存在浏览器的 `localStorage` 里。签名确定的钱包可以在另一台设备上恢复它；JoyID 这类 passkey 钱包不行，它们的收款身份只存在登记时用的那个浏览器里。

## 限制

- 还没有常驻部署：构建时没有配置运营方地址（`VITE_OPERATOR_URL`），线上网站就不显示 Fiber 入口。
- 只有页面开着、并且在 LSP 的唤醒窗口内（演示中是 20 秒），页面才会走 A 路；否则赏金走 B 路。
- 一次登记里的节点不能更换。加上节点会登记出第二个接收方 id，它有自己的一批哈希。
- 买家一直不付款，卡最多被锁 48 小时。页面不提供提前撤回：到期之前，锁分辨不出这笔交易有没有付过款。
- 买卡和对决押注都需要玩家自己的 Fiber 节点和 EMB 通道。卖卡既不需要节点，也不需要锁卡 Cell 之外的 CKB（约 211 CKB，其中 142 随卡给买家）。
- B 路会占用 LSP 自己在 L1 上的 CKB，直到领取或退回。claim Cell 里放着赏金，外加约 130 CKB 的 Cell 容量。LSP 靠结算掉的 Fiber 付款拿回赏金，容量也会收回。
- 如果赢家在 L1 上收款而且领得晚，或者运营方拖着不办，对决押注最多会被扣住 36 小时。有玩家一直不揭示时，要等揭示期结束才结算。
