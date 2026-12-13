[English](FIBER.md) | 中文

# Fiber：赏金、卡牌交易与商店

一局记上链之后有两份奖励：
- **账本卡或碎片**：和以前一样，由无私钥的铸币 lock 在 L1 铸出。
- **一笔赏金**：由游戏运营方通过 [Fiber](https://github.com/nervosnetwork/fiber) 支付，币种是运营方自己发行的游戏币 EMB（余烬币）。

**钱一律用 EMB，不用 CKB。** 赏金、卡价和外观都用 EMB 计；CKB 只用来支付 L1 上的状态（Cell 和手续费）。所以玩家收钱不需要任何 CKB。下面最早的几次测试网运行用的是 CKB，那是这条规则定下之前。

赏金能送到每一位玩家手里：
- **有 Fiber 节点、并且和 LSP 有通道：** 几秒钟内经通道到账。
- **没有：** 在 L1 上领取。没有节点、没有通道、甚至一个 CKB 都没有的玩家都能领。
- **没人领取：** 退回运营方。

玩家之间还可以用 EMB 买卖账本卡。挂出的卡放在 L1 上的一个挂单 Cell 里等着；EMB 在哪里，买家就从哪里付：在 L1 上一笔交易付清，或者从自己的通道经 Fiber 付款。两种方式下，卡和钱都是要么一起完成，要么都不发生（见[卡牌交易](#卡牌交易在-l1-或经-fiber-购买)）。运营方的商店回收卡牌再转卖，也卖只改变外观的物品（见[运营方的商店](#运营方的商店)、[外观](#外观)）。对决留在 L1，由链当裁判（见[为什么](#为什么对决和账本卡留在-l1)）。

**视频。** 都有中英字幕。

| 视频 | 时长 | 内容 |
| --- | --- | --- |
| [赏金 · 操作演示](../reports/demo/embers-fiber-demo.mp4) | 3 分 30 秒 | 测试网上的真实网页，三种结局（用 CKB 支付，在改用 EMB 之前） |
| [赏金 · 原理](../reports/demo/embers-fiber-explainer.mp4) | 1 分 55 秒 | 协议动画 |
| [游戏币赏金](../reports/demo/embers-coin-demo.mp4) | 约 1 分钟 | 没有节点的玩家在 L1 领取一笔游戏币赏金 |
| [卡牌交易 · 操作演示](../reports/demo/embers-trade-demo.mp4) | 1 分钟 | 测试网上的两个真实页面：没有节点的卖家，以及用自己节点付 EMB 的买家 |
| [卡牌交易 · 原理](../reports/demo/embers-trade-explainer.mp4) | 1 分 10 秒 | 原子交换的动画 |

## 谁运行什么

| 部分 | 谁运行 | 是什么 |
| --- | --- | --- |
| 游戏 | 静态网站（GitHub Pages） | 不变。领赏金和挂单公告板时调用运营方的 API |
| 运营方 API | 游戏运营方 | [operator/](../operator/)：在链上核对结果，再由运营方节点付款；挂单公告板 |
| 商店 | 游戏运营方 | [operator/shop.ts](../operator/shop.ts)：回收并转卖卡牌、出售外观，全部经挂单 Cell，用它自己的 L1 钱包 |
| 运营方 Fiber 节点 | 游戏运营方 | 支付赏金；与 LSP 有通道 |
| LSP | 运营方或第三方 | 常驻在线的 Fiber 节点，运行 [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) 的 LSP 模块（RFC 0001：异步收款） |
| 玩家 | 浏览器 + 钱包；Fiber 节点可选（经通道收赏金、经 Fiber 买卡时需要） | 保管原像；在 L1 领取，或经通道收款；用 L1 上的 EMB 或经 Fiber 买卡 |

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

游戏币赏金与卡牌交易（记录：[fiber-bounty-coin-A](../reports/fiber-bounty-coin-A.json)、[fiber-bounty-coin-B](../reports/fiber-bounty-coin-B.json)、[fiber-swap-coin](../reports/fiber-swap-coin.json)、[fiber-swap](../reports/fiber-swap.json)）：

| 内容 | 经过 | 检查 |
| --- | --- | --- |
| EMB 赏金，A 路 | 600 EMB（[结果](https://testnet.explorer.nervos.org/transaction/0x74959dce85d387b0542d017eddfb2e169b7dfaa0f705ac5f44e5cddb3121b6f5)）：付款后 3 秒，599.4 EMB 进了玩家的 EMB 通道 | 8/8 |
| EMB 赏金，B 路 | 1,000 EMB（[结果](https://testnet.explorer.nervos.org/transaction/0xafa518e67948c3a0c882b85fcb81bfaf8dd9cd2313ca9fe673023bb3b562af59)）→ [claim Cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [领取](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396)：玩家得到装在 142 CKB Cell 里的 856 EMB，69 CKB 退回 LSP，无需签名 | 8/8 |
| 用 EMB 买卡 | L4 卖 250 EMB（视频里的这一笔；之前一笔 L1 卖 250 EMB 也是 9/9）：[锁卡](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → 买家经 Fiber 付款 → 卖家[在 L1 收款](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → 买家用原像[领卡](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310)，无需签名 | 9/9 |
| 用 CKB 买卡 | 另外三笔（L4、L2、L1），都完成了锁卡、付款、收款、领卡；例如[锁卡](https://testnet.explorer.nervos.org/transaction/0xdb35e98046d537c09b005fd14b875daedf8bf04041caea575b626555e75fcb33) → [领卡](https://testnet.explorer.nervos.org/transaction/0xec4272df198b6499bfe239f25619d5569e413d8d0ccd35f66177f7b5323034aa) | 8/9（一个页面记录到一次资源 404；交易本身的检查全部通过） |

L1 挂单、商店与外观，经真实页面，用的是 2026-12-13 重新部署之前的挂单 lock（记录：[market-l1](../reports/market-l1.json)、[market-fiber](../reports/market-fiber.json)、[shop](../reports/shop.json)、[cosmetics](../reports/cosmetics.json)）：

| 内容 | 经过 | 检查 |
| --- | --- | --- |
| 用 L1 上的 EMB 买卡 | 一张 L1 卡以 250 EMB 挂进[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0xe8139c19ee1917e8b525d9f7f976064ce208676163116f2ee9a9b9a04588c520)（292 CKB），[一笔交易买下](https://testnet.explorer.nervos.org/transaction/0x6cde4de04a5f2d5a2949aae71150730b0d64229647a7d05abb0b7e5a0e145306)：卖家为这次成交一次名都没签，买家签了一次。另一张挂单（[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0x0cb8ec609dba8453612e914bb9e5e71894cc1447b211a8c00d0da94d951aeee3)）被撤回。卖家的 L1 卡 3 → 2，买家 0 → 1 | 6/6 |
| 经 Fiber 买卡 | 一张 L2 以 250 EMB 挂进[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0x41994474dd07a624ade6251b36d14c49a3bd56a91bdeec7b3e2a1b58d29bc86c) → 卖家的页面把它[转进为买家锁卡的 claim lock](https://testnet.explorer.nervos.org/transaction/0x20675f64d90b858a42b493b177bc37e3fb43b94778cb0cfd34ea72bd2dab4d1c) → 买家经 Fiber 付款，[用原像领卡](https://testnet.explorer.nervos.org/transaction/0x40d73285d8b7112887c1e5712fef553aef8013f2d17fa5b9d0eddcd9e06ccdd8) | 5/5 |
| 商店与外观 | 商店连同价格出现在公告板上。玩家按回收价挂出一张 L4，商店[在 L1 以 400 EMB 买下](https://testnet.explorer.nervos.org/transaction/0xc67dd2a978cbaae731c01f772ff2a3b1443835e27534c9ac8bde3266775f150c)，随后以 600 EMB 重新挂出。玩家在 L1 买下「冷焰」：它出现在钱包里，装备后在一局练习中显示出来。页面没有报错。8 种外观事先已[铸给](https://testnet.explorer.nervos.org/transaction/0x4546c2ca7fb9070c3c6af6300c6ba0fc11f91df188bda0b4ca31a744c8e51e6c)商店的钱包 | 7/7 |

CKB 赏金的每种结局各跑了两次：一次作为测试，一次用来录视频。运营方逻辑另有 36 项单元测试（`npm run test:operator`）。其中 5 项是赏金：赏金规则、解码真实的结果 Cell、每个结果只付一次、接收方绑定、确认数、每日上限、付款失败后重试。3 项是公告板：挂单必须与它的挂单 Cell 一致；L1 购买只有足额付给卖家才记录；Cell 已被花掉的挂单离开公告板。其余 28 项是对 API、公告板、商店和赏金的攻击（[SECURITY.zh-CN.md](../SECURITY.zh-CN.md#对抗测试2026-12-13)）。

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

页面不照单全收 LSP 报的这些条件，而是不管 LSP 怎么说都设上限（[game/src/chain/pinned.ts](../game/src/chain/pinned.ts)）：比例费最多 1%，固定费最多 1 CKB，固定费和垫付的代币 Cell 最多按 1 EMB 换 1 CKB 计。赏金只认钉住的游戏币，金额也必须正好是运营方说它付出的数。

## 游戏币 EMB

EMB 是运营方发行的 xUDT（[铸造交易](https://testnet.explorer.nervos.org/transaction/0x6953024046982d03d9b1fd08f856014f612fce1ee213cd3282221db7e0212cba)），只有运营方的发行私钥能铸造。赏金和卡价都用 EMB 计，运营方服务没有它就不启动：
- **它不值 CKB。** 刷赏金的机器人拿到的是 EMB，不是运营方的 CKB；EMB 有多少，由运营方决定。
- **它像 CKB 一样走 Fiber。** 每个节点都把它加进白名单（节点配置里的 `udt_whitelist`），EMB 通道按 运营方 → LSP → 玩家 开在 CKB 通道旁边。
- **A 路在 L1 上零成本。** 赏金直接进玩家的 EMB 通道。
- **B 路要垫付代币 Cell。** 在 L1 上，一个代币 Cell 需要 142 CKB 容量，没有 CKB 的玩家拿不出来。LSP 先垫付，再按报价（这里是 1 EMB 抵 1 CKB）从赏金里扣回 EMB，这正是 RFC 0001 为稳定币设计的做法。一笔 1,000 EMB 的赏金到玩家手里是 856 EMB，装在一个 142 CKB 的 Cell 里：142 EMB 抵 Cell，1 EMB 基础费，再加 0.1%。

EMB 改变不了的是：这 142 CKB 是真实的容量。它们来自 LSP 的 L1 钱包，最后留在玩家的 Cell 里；用 EMB 扣回只是给它定了个价。玩家自己不出 CKB。泄漏的上限和以前一样：每笔赏金都要一局真实上链的对局，每位玩家每天最多 5 笔。走通道（A 路）就完全没有这笔开销。

这需要 LSP 模块支持 xUDT。改动写在 fiber-claim-cell 的一个分支上，已合并进它的 [`main`](https://github.com/Akane-CN/fiber-claim-cell)（`07801d9`）。Embers 现在固定引用提交 `762fb68`，它还加上了下面的限额。它加入了：
- 按配置的 UDT 开 hold invoice；
- A 路只转给同一种 UDT 的发票；
- 带垫付的 xUDT claim Cell，以及它的退回；
- 收款方对 UDT claim Cell 的核对；
- `lsp_async_payment_owner`：任何人都能查询某个支付哈希属于哪个接收方、哪个 L1 lock，这样拿到第三方转来的发票时，付款人能先确认是谁的原像能结算它。它只回答背后有 LSP 已开发票的哈希，所以不会把每个登记过的哈希都和接收方对上号。

**LSP 的限额**（`762fb68`），让陌生人用不光接收方需要的东西：
- **发票。** 每个接收方有 32 张未付发票的额度。带着接收方自己的令牌，或 LSP 认识的付款方密钥（`LSP_PAYER_KEY_HASHES`；运营方发的是 `EMBERS_LSP_PAYER_KEY`）的请求，可以用满。匿名请求每个接收方合计 4 张（`LSP_ANON_INVOICES`），10 分钟过期（`LSP_ANON_EXPIRY_SECONDS`）。页面为卖卡要发票时会带上自己的令牌。
- **失败的请求。** 先检查金额和描述，再去问节点。节点拒绝时，这个哈希留下一条 FAILED 记录，计入匿名上限；FAILED 付款 30 天后清理。
- **注册。** 最多 50,000 个接收方（`LSP_MAX_RECEIVERS`），每个客户端地址每小时最多注册 30 次（`LSP_REGISTRATIONS_PER_HOUR`）。

## 卡牌交易：在 L1 或经 Fiber 购买

账本卡可以卖 EMB。玩家的 EMB 可能在两个地方：Fiber 通道里（经 A 路到账的赏金），或者 L1 上（经 B 路领取的赏金，或者卖卡得来的钱）。谁都不该为了买一张卡去开通道或关通道，所以每张挂单都能用这两种方式买。买卖双方都不需要信任对方，也不需要信任运营方。

**挂单。** 卖家的页面把卡锁进 L1 上的一个**挂单 Cell**，用的是 [`embers-offer`](../contracts/README.zh-CN.md#l1-上的卡牌挂单) lock，它的 args 写明卖家、币种和价格。卖家签名一次。挂单 Cell 约 292 CKB：卡自己的代币 Cell（142 CKB），加上 150 CKB 的余量。然后卖家把挂单发到运营方的公告板上。

**用 L1 上的 EMB 买。** 一笔交易，买家签名一次，卖家不必在线。
- 输入：挂单 Cell，加上买家的 EMB Cell。
- 输出：卡给买家；按价格付给卖家的 EMB，装在一个 142 CKB 的 Cell 里；多出的 EMB 找回给买家。
- 挂单 Cell 剩下的 CKB 扣掉手续费，留在买家的卡 Cell 里。所以手里只有 EMB Cell、没有多余 CKB 的买家也能买。
- 签名之前，买家的页面从链上读回挂单 Cell，核对卖家、币种、价格和卡。

**经 Fiber 买。** 适合 EMB 在通道里的买家，从买家自己的节点付款。步骤和之前的交换一样，只是卡从挂单 Cell 里出来：

1. **接单。** 买家在公告板上接下这个挂单。页面先从链上读挂单 Cell，把条款记在这台设备上（见下文）。公告板规定每个买家 lock 同时只能接一单，每个客户端地址每 15 分钟最多接 3 单。商店的挂单不能被接：它只在 L1 上卖。
2. **锁卡。** 卖家的交易界面在被接的挂单旁显示一个按钮 **锁卡给买家 · \<价格\> EMB**。卖家不点，什么都不会发生。点了之后，页面向 LSP 要一张价格对应的发票。发票必须锁在卖家自己一个没用过的支付哈希 H 上，它的原像 r 只有卖家有；有 Fiber 节点的卖家还会在节点上解析这张发票（哈希、金额、币种）。然后页面用卖家自己的一个输入放出挂单 Cell，把卡锁进 L1 上的 async-claim-lock Cell：拿出 r，卡只能给这个买家的 lock；48 小时后只能退回卖家；两种情况都不需要签名。卖家再签名一次；挂单 Cell 多出的 CKB 退回卖家。
3. **核对后付款。** 买家的页面从链上读回锁卡 Cell，按自己的记录逐项核对：卡、买家、H、退款给卖家、锁卡 Cell 是否真能付出领卡和找零、锁卡交易是否花掉了它接的那个挂单 Cell、剩余时间。它还在买家的节点上解析发票（哈希、金额、币种）。都对上才用买家自己的 Fiber 节点付款，并把付款的有效期限制在锁卡到期前 12 小时以内。
4. **收款。** 卖家经 LSP 收款：有通道就走通道，没有节点、没有 CKB 就领一个 L1 claim Cell。收款就要拿出 r，r 沿付款的路由回到买家的节点，作为付款凭证。
5. **领卡。** 买家的页面从自己的节点（`get_payment`）拿到 r，按自己的记录领卡，即使公告板已经删掉了这张挂单。交易只花锁卡 Cell，不需要签名。卡连同它那个 142 CKB 的 Cell 归买家，锁卡 Cell 剩下的 69 CKB 退回卖家。

**撤回。** 卖家自己的一个输入就能放出挂单 Cell，卡回到卖家手里：签名一次。这个输入找回的零钱以一个普通 Cell 退回。页面只为写着这个钱包的挂单 Cell 签撤回。

**页面自己的记录。** 公告板只传话，所以页面只按这台设备自己做过的事行动。它为每个钱包在 `localStorage` 里存两份记录：
- **挂出的。** 挂单 id、挂单 Cell、卡、数量和价格。卖家的页面只为这份记录里的挂单锁卡，只从那个挂单 Cell 锁，并且这个 Cell 在链上的 args 必须写着这个钱包和挂出的价格。公告板编出来的「已被接」挂单，或者公告板给出的另一个价格，都锁不了卡。
- **接下的。** 同样的条款（接单时从链上的挂单 Cell 读出），加上卖家。买家的页面只为这份记录里的挂单、按记下的价格付款。付款前，它把锁卡 Cell、发票和支付哈希也记进去，这样之后不管公告板怎么说，都能按记录领卡。

在另一台设备上开始的交易，在这里显示为「出错」：这台设备没有它的记录。挂单被接之后，**用 L1 上的 EMB 买** 仍然可用，因为 L1 上的成交由 lock 决定，不由公告板决定。

为什么是原子的：
- **在 L1 上，由 lock 当裁判。** `embers-offer` 只允许卡在两种交易里离开挂单 Cell：一种按价格足额付给卖家 EMB，而且付在卖家总能花掉的 Cell 里；另一种由卖家签名。一笔付款不能同时算给两张挂单：一次购买只能花一个挂单 Cell。卡可以去任何地方：谁付钱，谁拿卡。
- **经 Fiber 时，不收钱，就不成交。** 卖家不收钱，r 就不会出现：买家的付款原路退回，卡到期退回卖家。
- **一收钱，就能完成。** 卖家一收钱，r 就公开了，买家至少还有 12 小时领卡。
- **只能给这个买家。** 锁住的卡只能给这个买家，别人在链上看到 r 也拿不走。

**公告板会核对链上数据。** 它仍然只是传话，但一张挂单要先从链上读回它的挂单 Cell、核对过 lock 代码、卖家、币种、价格、卡和数量，才会显示出来。L1 上的购买，只有那笔交易确实按价格付给了卖家，才会被记录（`paidVia: "L1"`）；经 Fiber 的购买照旧记录（`paidVia: "Fiber"`）。还开着的挂单，如果它的 Cell 被花掉了却没人报告（在 L1 上卖掉或撤回），就标为「已关闭」（closed）。

**卖家的 claim Cell 有领取期限。** 经 Fiber 成交时，没有通道的卖家在 L1 上收款，收的是一个 claim Cell，和赏金的 B 路一样。从买家的付款到达 LSP 算起，大约 20 小时内可以领取：
- LSP 的发票给进来的付款 24 小时（`D_final`）。
- claim Cell 比这早 4 小时到期（`Δ_settle`），好让 LSP 还来得及向上游结算。
- 到期前 1 小时页面就不再提供领取（`Δ_margin`）。

页面开着时，卖家的页面会在 claim Cell 确认后立即领取，所以实际上几分钟就完成。如果卖家错过了期限，整笔交易一起取消，不会只完成一半：
- LSP 收回 Cell 并取消扣住的付款，买家的 EMB 原路退回。
- r 从没公开，所以卡在锁到期（48 小时）后退回卖家。
- 卖家只损失时间和锁卡交易的手续费。

成本与要求：
- **卖家：** 挂单 Cell 约 292 CKB，不需要 Fiber 节点。在 L1 上卖出后，卖家拿回一个装着货款的 142 CKB Cell，另外 150 CKB 随卡给买家。撤回时扣掉手续费全部拿回。经 Fiber 卖出时，卡转进一个约 211 CKB 的锁卡 Cell，其中 142 CKB 随卡给买家，69 CKB 退回。
- **在 L1 上买的买家：** L1 上有 EMB 就行。不需要节点、通道，也不需要多余的 CKB。
- **经 Fiber 买的买家：** 需要一个与 LSP 有 EMB 通道的 Fiber 节点，页面通过它的 RPC（CORS）调用，和 A 路一样。还需要卖家在线，点 **锁卡给买家**。
- **经 Fiber 接单却一直不付款的买家：** 卡最多被锁 48 小时。

## 运营方的商店

[operator/shop.ts](../operator/shop.ts) 和其他交易者一样，用自己的 L1 钱包（`SHOP_KEY_FILE`）。它和所有人用同样的挂单 Cell 交易，所以由挂单 lock 保证：不付钱，它拿不走任何一张卡。

- **它不造卡。** 账本卡只能由无私钥的铸币 lock 为上链的结果铸出。商店的库存只来自它回收的卡，或者运营方自己打出来的卡。运营方要是能铸卡，玩家手里的卡就卖不出去了。
- **回收。** 任何一张挂单，只要价格不高于商店对这种卡的回收价，并且挂单 Cell 带着标准的 150 CKB 余量、装得下卖家的游戏币 Cell，商店就立即在 L1 上买下。别的挂单公告板也不收。
- **转卖。** 它手里的每种卡都保持一张挂单，按它的售价。它的挂单只能在 L1 上买，不能经 Fiber 接单。已接和已锁的挂单也算作挂出，`SHOP_MAX_OFFER_CKB` 限制它放在挂单 Cell 里的 CKB（默认 1,500）。
- **公告板上看得到。** `/api/market` 会返回商店的 lock hash 和价格。卡牌交易界面给商店的挂单加上标记，并提供「卖给运营方（回收价 N EMB）」按钮。

![卡牌交易界面：商店的价格、已装备的外观和挂单](devlog/img/2026-12-12-shop.png)

价格按稀有度，单位 EMB（operator/shop.ts 里的 `SHOP_PRICES`）：

| 卡 | 回收价 | 售价 |
| --- | --- | --- |
| 普通，L1–L3 | 200 | 300 |
| 稀有，L4–L5 | 400 | 600 |
| 传说，L6 | 1,000 | 1,500 |

**EMB 流向哪里。** 赏金发出 EMB。玩家之间买卖只是让它换个手。商店的差价和外观把它收回运营方：退出流通，或者再作为赏金发出去。

## 外观

只改变外观、绝不改变规则的物品（[game/src/cosmetics.ts](../game/src/cosmetics.ts)）。局内物品本来就有，保持不变：**借页**（类似小丑牌）和**秘术**（类似塔罗牌），在一局的午夜拍卖里用余烬买，一局结束就没了。玩家能带进下一局的只有账本卡，每局最多 3 张。所以 EMB 买不到局内的实力；外观才是它的去处。

| 类别 | 物品（EMB） | 改变什么 |
| --- | --- | --- |
| 余烬特效 | 冷焰 300、幽绿磷火 300、紫焰 300、鎏金余烬 500 | 给飘动的余烬和余烬迸发换一个色相 |
| 牌桌 | 霜夜 400、血月 400 | 给牌桌背景染一层颜色 |
| 牌框 | 金边 200、黑曜 200 | 给卡牌加一道边框 |

- **装备。** 玩家在卡牌交易界面（「我的外观」）里每类装备一件。页面只应用钱包里真有的，钱包里不再有的就自动卸下。
- **由运营方发行。** 每件外观都是一种单独的 xUDT。第 i 件的所有者私钥由游戏币的发行私钥推导出来，所以只有运营方能铸造。外观是运营方自己的商品；卡牌绝不这样铸造。
- **经挂单出售。** `scripts/fiber/cosmetics.mts` 给商店的钱包每件铸 10 个，并写出 `embers-cosmetics.json`。运营方从 `EMBERS_COSMETICS` 读入它，在 `/api/info` 里列出目录，商店每件保持一张挂单，所以外观和卡一样，可以在 L1 上买，也可以经 Fiber 买。

![三局练习：默认；冷焰、血月和金边牌框；紫焰、霜夜和黑曜牌框](devlog/img/2026-12-12-cosmetics.png)

## 为什么对决和账本卡留在 L1

**对决。** 对决要付钱给赢家。Fiber 上的付款只在拿出原像时结算，或者到期退回：HTLC 看不懂游戏结果。不管怎么安排，总得有人宣布赢家、放出付款，而能宣布的人也就能不宣布，让押注像对决没发生过一样退回：
- **先互付押注**行不通。锁在对手哈希上的押注，对手当场就能收走，两人互收，等于什么都没押。
- **打完再付**也行不通。输家不付就是了。
- **两人直接开通道**也有同样的缺口。输家可以拒绝签「把钱给赢家」的新状态；通道关闭时，它在 L1 上的脚本只认余额和 HTLC，不认游戏。

这里曾经做过并测过一种经 Fiber 押 EMB、由运营方当裁判的对决（见开发日志[第七篇](devlog/2026-12-12-g.zh-CN.md)），后来撤回了（见[第八篇](devlog/2026-12-12-h.zh-CN.md)）。运营方拿不走押注，却能扣着赢家的奖金不付；它换个名字下场，就等于白拿一个选项。只有链能不靠任何人配合，重放磁带、付钱给赢家，所以对决留在 L1 的 [`embers-duel`](../contracts/README.zh-CN.md) 里。要让裁判变得多余，得加一个 L1 仲裁兜底，部署费和 `embers-duel` 本身差不多。

**账本卡。** 卡和 EMB 一样是 xUDT，确实能走 Fiber。没这么做，是因为成本：
- **每种卡、每位玩家都要一条通道。** 付一张卡，要先有这种卡在和 LSP 的通道里；收一张卡，要 LSP 在收款方的通道里有这种卡，所以 LSP 得持有每种卡的库存。每条这样的通道在 L1 上都有一个 funding Cell，两边都要占 CKB。
  - 运营方和 LSP 之间每种卡开一条通道没问题：7 种代币就是 7 条通道，两个节点都是我们的。问题在 LSP → 玩家这一段。
- **没有通道时的退路。** 代币走 B 路要一个约 211 CKB 的 xUDT claim Cell，其中 142 CKB 由 LSP 垫付，再按 RFC 0001 从代币里扣回。一张卡扣不出 142 CKB，所以每张卡都得有人贴约 142 CKB。EMB 正好避开了这笔开销。
- **供给。** 现在只有无私钥的铸币 lock 能造出卡，而且只能为同一笔交易里销毁的结果 Cell 铸造。改成经 Fiber 发卡，运营方就得先持有库存，由它决定谁拿到卡。

所以卡留在 L1，那里不需要信任任何人就能验证；钱用 EMB，走 Fiber 或在 L1 上：赏金，以及卡价。

## 自己跑一遍（不常驻）

`scripts/fiber/env.mts` 会连接 CKB 测试网，启动四部分：运营方节点、LSP 节点、一个玩家节点（用于 A 路），以及 LSP 模块和运营方 API。节点密钥和通道在多次运行之间复用，停掉之后不留任何常驻进程。

先发行一次游戏币。这会给运营方节点、LSP 节点和 LSP 模块的钱包铸造 EMB，并给它们补充 CKB。没有游戏币，环境不会启动：

```bash
TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/coin.mts
```

```bash
TESTNET_PRIVATE_KEY=0x… FNN_BIN=…/fnn FNN_CONFIG_TEMPLATE=…/fiber/config/testnet/config.yml npm run fiber:env
```

`env.mts` 会让每个节点都把 EMB 加进白名单并开 EMB 通道，LSP 和运营方都用它。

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

经挂单 Cell 的卡牌交易用两个页面。卖家需要有卡。`MODE=L1` 时买家用 L1 上的 EMB 付款，所以买家的钱包里要有 L1 上的 EMB；`MODE=Fiber` 时买家用玩家节点付款，所以这个节点的通道里要先有 EMB（跑一次 A 路赏金就有了）：

```bash
(cd game && MODE=L1 SELLER_KEY=… BUYER_KEY=… TOKEN=0 PRICE=250 node tests/e2e/market-ui.cjs)
```

`tests/e2e/swap-ui.cjs` 是之前那种交易：卡直接从卖家的钱包锁出。

**商店与外观。** `SHOP=1` 会运行运营方的商店。第一次运行时，`env.mts` 创建商店的钱包（`FIBER_E2E_DIR/shop.key`），并从出资钱包一次性转给它 3,000 CKB 和 20,000 EMB。然后发行一次外观：给商店的钱包每件铸 10 个，并写出 `embers-cosmetics.json`，`env.mts` 下次启动时会读入它：

```bash
TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/cosmetics.mts
```

再用 `SHOP=1` 启动环境，玩家把一张卡卖给商店，再买一件外观：

```bash
(cd game && PLAYER_KEY=… TOKEN=3 COSMETIC=0 node tests/e2e/shop-ui.cjs)
```

测试之后整理钱包的两个工具：`scripts/chain/withdraw-offers.mts` 撤回一个钱包的全部挂单，`scripts/chain/tidy-tokens.mts` 取回卡在过大代币 Cell 里的 CKB。

常驻部署见 [DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md#7-fiber-赏金可选)。

## 信任什么

- **赏金是运营方的馈赠。** 没有脚本强制运营方付款；但钱一旦付出，只会到玩家手里，或者回到运营方。
- **LSP 拿不走赏金。** 它只有在玩家收到钱、`r` 公开之后才能向上游结算。B 路的 claim Cell 由 lock 约束：过期前只能付给玩家的地址，过期后只能退给 LSP。
- **玩家节点的 RPC。** A 路里页面会连玩家自己的 Fiber 节点，节点必须允许游戏的源（`rpc.cors_enabled` 加 `cors_allowed_origins`）。页面调用 `node_info`（连接时）、`new_invoice`（A 路）、`list_channels`（你通道里的 EMB）、`parse_invoice`（卖卡的发票，以及付款前的发票）、`send_payment`（为你接的挂单付款）和 `get_payment`（付款状态和原像）。被允许的源上的任何页面都能调这个 RPC，所以只允许游戏自己的源。
- **游戏币是运营方的。** 只有它的发行私钥能铸造 EMB，所以供给多少、能买什么，都由运营方决定。LSP 和玩家都造不出也拿不走。
- **挂单公告板只传话。** 不诚实的公告板可以拖延交易，或者显示假挂单，但拿不走卡也拿不走钱，也没法让页面签名或付款：页面只为这台设备挂出或接下的挂单行动，按自己的记录在链上核对挂单 Cell 或锁卡 Cell，并且只在卖家点击后锁卡。
- **L1 上的成交由挂单 lock 决定，不由公告板决定。** 卡离开挂单 Cell，只能在足额付给卖家的交易里，或者卖家签名的交易里。买家最多能留下挂单 Cell 里余量那部分 CKB（150 CKB），用来装卡自己的 Cell。
- **经 Fiber 购买时页面会用你的节点付款。** 你接下挂单、卖家锁卡之后，页面先按你接单时的记录核对锁住的卡和发票，然后在你的 Fiber 节点上为这张挂单的发票调用 `send_payment`。节点的 RPC 只应允许游戏自己的源。
- **商店和其他人一样交易。** 它用同样的挂单 Cell，所以不付钱就拿不走卡；卖家拿到钱靠的是 lock，不是商店的好意。价格是它自己的规则：它可以改价，也可以不再回收。
- **外观是运营方的商品。** 只有运营方能铸造，而且只改变外观：任何外观都碰不到规则、磁带，也不影响一局能得到什么。
- **收款种子存在哪里。** 种子存在浏览器的 `localStorage` 里。签名确定的钱包可以在另一台设备上恢复它；JoyID 这类 passkey 钱包不行，它们的收款身份只存在登记时用的那个浏览器里。

## 限制

- 自己没有 Fiber 节点的卖家页面，解析不了 LSP 的发票。哈希检查照样进行，少付的发票也会在钱到账时被发现：只有按全价用游戏币付款，原像才会公开。
- 还没有常驻部署：构建时没有配置运营方地址（`VITE_OPERATOR_URL`），线上网站就不显示 Fiber 入口。
- 只有页面开着、并且在 LSP 的唤醒窗口内（演示中是 20 秒），页面才会走 A 路；否则赏金走 B 路。
- 一次登记里的节点不能更换。加上节点会登记出第二个接收方 id，它有自己的一批哈希。
- 经 Fiber 购买时，买家一直不付款，卡最多被锁 48 小时。页面不提供提前撤回：到期之前，锁分辨不出这笔交易有没有付过款。还没人接的挂单 Cell 随时可以撤回。
- 经 Fiber 买卡需要买家自己的 Fiber 节点和 EMB 通道，还需要卖家在线点 **锁卡给买家**，把卡转进为这个买家锁卡的 Cell。在 L1 上买卡只需要 L1 上的 EMB。卖卡既不需要节点，也不需要挂单 Cell 之外的 CKB（约 292 CKB，在 L1 上卖出后其中 142 CKB 随货款回来）。
- 商店的库存只有它回收的卡（或者运营方自己打出来的卡）：没人卖给它的卡，它就没有。它在运营方 API 里运行（需要 `SHOP_KEY_FILE`），所以和其他部分一样，还没有常驻部署。
- B 路会占用 LSP 自己在 L1 上的 CKB，直到领取或退回。claim Cell 里放着赏金，外加约 130 CKB 的 Cell 容量。LSP 靠结算掉的 Fiber 付款拿回赏金，容量也会收回。
