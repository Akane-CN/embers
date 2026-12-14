[English](README.md) | 中文

# 余烬 · 链上脚本

六个 CKB 脚本；`embers-run`、`embers-mint` 和 `embers-duel` 都用浏览器里跑的那份 Rust 规则引擎构建（浏览器里是 WebAssembly）：

- **`embers-run`**（type script）：在链上重放一局的磁带，把结果认证进一个 Cell；开局时还检查玩家确实持有这局带的账本卡。
- **`embers-mint`**（lock）：守住代币的铸造。每种账本卡和灰烬碎片都是 xUDT 代币，owner 都是这个 lock。任何人不用签名就能花费铸币 Cell，但只能铸出同一笔交易里销毁的结果 Cell 应得的数量：铸币 Cell 只为支付应得的数量而动。没有任何运营方持有能增发的私钥。
- **`embers-duel`**（type 和 lock）：同种子押卡对决。承诺、揭示（链上重放），赢家拿走双方押注（见[下文](#押卡对决同一个种子押账本卡)）。
- **`embers-sponsor`**（lock）：保管赞助方的测试网 CKB 池子，让没有 CKB 的玩家也能开始。任何人不用签名，都可以从池子 Cell 里把固定额度的赞助直接付到玩家地址，每个地址一次（见[下文](#没有-ckb-的新玩家赞助池)）。
- **`embers-result`**（lock）：保管记上链的结果，任何人不用签名就能领取，但只能领给它的玩家，而且只能和铸出这份奖励的铸币 Cell 一起：一局只签一次名（见[下文](#一局在链上怎么走)）。
- **`embers-offer`**（lock）：保管挂出出售的卡。任何人都能拿走它，不需要卖家签名，只要在同一笔交易里按价格用游戏币付给卖家；卖家自己的输入可以把卡收回（见[下文](#l1-上的卡牌挂单)）。

## 测试网部署

| | Code hash（二进制的 data hash） | Cell dep | 大小 |
| --- | --- | --- | --- |
| `embers-run` | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | `0xe54dc99b…5150` 第 0 个 | 42,304 B |
| `embers-mint` | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | `0xe54dc99b…5150` 第 1 个 | 22,432 B |
| `embers-duel` | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | `0xe54dc99b…5150` 第 2 个 | 58,784 B |
| `embers-sponsor` | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` | `0x0eb3e23a…fd3e` 第 0 个 | 4,048 B |
| `embers-result` | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | `0xb0d74bdb…5460` 第 0 个 | 4,912 B |
| `embers-offer` | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | `0x4f7145f6…2b00` 第 0 个 | 4,168 B |
| xUDT（标准脚本，按 type id 引用） | `0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb` | `0xbf6fb538…7f5f` 第 0 个 | |

六个脚本都用 `hash_type = data2`（CKB-VM v2），按 data hash 引用而不是 type id：code hash 唯一对应一个二进制和一套规则，谁也换不掉。规则改版就重新部署。完整记录见 [deployments/testnet.json](deployments/testnet.json)，包括每种代币的 type hash 和铸币 lock 的 args；`previous` 里保留了第一版部署（v1，不含代币）。`embers-duel` 和 `embers-offer` 在 2026-12-13 的对抗测试之后重新部署（[SECURITY.zh-CN.md](../SECURITY.zh-CN.md#对抗测试2026-12-13)），`embers-duel` 又在 2026-12-14 重新部署了两次，第四轮之后一次（[R4-V1](../SECURITY.zh-CN.md#第四轮)），第五轮之后一次（[R5-V1](../SECURITY.zh-CN.md#第五轮)）；被替换的代码 Cell 已经收回，每次收回记在 `reclaimedIn` 里。`embers-mint` 在 2026-12-14 晚些时候为修复 R3-V2 重新部署（[SECURITY.zh-CN.md](../SECURITY.zh-CN.md#第五轮之后修复-r3-v2)），并建了新的铸币 Cell（[部署](https://testnet.explorer.nervos.org/transaction/0xa56a7788a6ef804e5c8b8183b6bcf3cd1f9e690176cfc282cb31f45cee60cb78)，[铸币 Cell](https://testnet.explorer.nervos.org/transaction/0x2dab4f88d36e324c7de1319fe6c1c629b272e69bff375e3a15559b02b2929d58)）。同一天再晚些时候，`embers-run`、`embers-mint` 和 `embers-duel` 用同样的规则重新编译得更小，在一笔代码交易里一起重新部署，并建了 7 个新的铸币 Cell（[部署](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150)，[铸币 Cell](https://testnet.explorer.nervos.org/transaction/0x11720185e1f9f7e7d852d70ee3eeb498fac1cc2581661fa8685ac67b212b4eaf)；[开发日志第十八篇](../docs/devlog/2026-12-14-f.zh-CN.md)）。这份代码替换了之前的对局、铸币和对决代码。之前的对局和对决代码 Cell 已经收回（46,181 CKB，[收回](https://testnet.explorer.nervos.org/transaction/0x21e3a7e81874e01b6f418a861be81dc4e4c390250d7538a98e47c93bc99bb4ea)；62,789 CKB，[收回](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)），被替换的赞助池代码 Cell 也收回了（17,653 CKB，[收回](https://testnet.explorer.nervos.org/transaction/0xa581b2acd5f5e5f7f92d65110aea25d1c3598e831c0fd5fa4ae10fd30e5258c2)）。旧的铸币代码 Cell 都留着：旧的铸币 Cell 还在用它们，而且会一直用下去，因为铸币 Cell 只在支付应付的代币时才动。第一版部署的对局代码（42,304 B）也留着：旧的结果 Cell 还在用它。

对局 type script 的 args：`embers-mint code hash ‖ xUDT code hash ‖ xUDT hash type`（65 字节）。它写着铸币代码的 hash，每种代币的 type 又写着它的铸币 lock，而铸币 lock 的 args 写着对局代码的 hash。所以铸币 lock 重新部署，以及之后更小的引擎脚本重新部署，都各自改变了对局 args 和下面每种代币的 type：2026-12-14 测试网上的卡重置了两次。旧 type 的卡和碎片不再属于这个游戏；完整列表（包括旧值）见 [deployments/testnet.json](deployments/testnet.json)。

| 代币 | xUDT type hash |
| --- | --- |
| L1 星图残页 | `0x6b3cac18…98e9` |
| L2 黄铜齿轮 | `0x35b74150…451c` |
| L3 守夜血烛 | `0xfa350ba3…6020` |
| L4 亡者账簿 | `0x85e8a6ba…85c2` |
| L5 镜中契约 | `0x795dfdc9…608f` |
| L6 空名之页 | `0x2a6da2ee…f420` |
| 灰烬碎片 | `0x30684fe8…12ca` |

测试网端到端记录：[reports/chain-e2e.json](../reports/chain-e2e.json)。

## 一局在链上怎么走

1. **开局**：一笔交易创建**对局 Cell**（type 为 `embers-run`，lock 为玩家自己的）。data 里写规则版本、玩家 lock hash、带的账本卡。每带一种卡，这笔交易就必须从玩家自己的 lock 花费至少一枚该卡的代币，代币在同一笔交易里回到玩家手中。
2. **种子与委托**：种子是「提交对局 Cell 的区块哈希 + 对局 Cell 的 out point」做 BLAKE2b（RULES §12）。委托由这个种子抽取：普通 70%、稀有 25%、传说 5%。区块出来之前，两者谁都不知道。
3. **游玩**：在浏览器里、链下进行。每个操作是磁带上的 1–4 个字节。
4. **结束**：一笔交易消耗对局 Cell，产出一个同类型的**结果 Cell**。磁带放在 witness（`WitnessArgs.input_type`），开局区块放在 `header_deps`。`embers-run` 先检查磁带属于这个对局 Cell（区块、out point、账本卡、规则版本），再完整重放，并要求结果 Cell 的数据与重放结果逐字节一致：委托、状态、通过场数、余烬、债务、清算值、终局状态哈希、磁带哈希。
5. **领奖**：一笔交易销毁结果 Cell，同时花费它所奖励代币的铸币 Cell。`embers-mint` 要求铸币 Cell 原样还回来（同一个 lock、容量不少、没有 type、没有 data）；一笔花费如果没有销毁任何应付这种代币的结果，就被拒绝（37）：铸币 Cell 只为支付应得的数量而动。它还要求输出里铸出的数量正好等于奖励，收款方必须是玩家的 lock：

| 结果 | 奖励 |
| --- | --- |
| 通关且无债务 | 1 张委托卡 |
| 通关但有债务 | 降一档：传说 → 一张稀有，稀有 → 一张普通（由终局状态哈希第一个字节决定），普通 → 3 片灰烬碎片 |
| 未通关 | 每通过 1 夜（3 场）得 1 片灰烬碎片 |

**只签一次名。** 结束一局时，结果 Cell 放在 `embers-result` 下。这是一个不需要签名的 lock，args 为：玩家 lock hash ‖ xUDT code hash ‖ xUDT hash type ‖ 铸币 lock code hash，共 97 字节。之后任何人都可以提交领奖交易，但必须满足：
- 每个输入要么是这个 lock（同样 args）的 Cell，要么是铸币 Cell，所以不会有别的按输出计数的脚本混进同一笔交易；
- 付给玩家、并被计入的输出只能是普通 Cell，或标准的 xUDT Cell（args 32 字节，data 16 字节），玩家总能花掉它们；这些输出的容量合计不少于输入 Cell 的容量减 0.01 CKB；
- 应得代币的结果（按 `cells::payout` 计算，且类型确是本游戏的 run 类型）只能和对应那种代币、对应这个游戏的铸币 Cell 一起被花掉，由铸币 lock 保证足额铸出。

所以结束交易一上链，页面就自动发出领奖交易，玩家一局只签一次。领奖交易的 CKB 来自结果 Cell：一部分用来建代币 Cell，其余作为找零退给玩家。没有奖励的结果直接把 CKB 退给玩家。之前记在玩家自己 lock 下的结果，仍然要签名领取。

输入里没有铸币 Cell 时，xUDT 拒绝任何增发。销毁结果 Cell 保证每个结果只兑付一次。这两条规则都写在 [`embers-core/src/cells.rs`](../engine/crates/embers-core/src/cells.rs)，脚本、测试和浏览器共用。

## 没有 CKB 的新玩家：赞助池

一分 CKB 都没有的玩家，也能在链上玩并领到奖励。**`embers-sponsor`** 是赞助池 Cell 的 lock，池子里的 CKB 由赞助方存入。

1. **发放**：任何人不用签名，都可以花费负责该玩家地址的那个池子 Cell，一笔交易、两个输出：
   - 第 0 个输出：池子 Cell 原样还回（同一个 lock、没有 type），只少掉赞助额和最多 0.01 CKB 的手续费，并在 data 末尾追加玩家 lock hash 的前 20 字节；
   - 第 1 个输出：正好是赞助额（1,000 测试网 CKB），放在玩家 lock 下的普通 Cell 里。玩家的 lock 可以是除池子自己以外的任何 lock。

   交易只能有池子这一个输入。玩家不需要任何 CKB，也不用签名。
2. **每个地址只能领一次**：如果玩家的 lock hash 已经记在池子 Cell 的 data 里，lock 会拒绝（52）。
3. 之后玩家和其他人一样开局、记录结果、领奖。

**为什么直接付到地址。** 任何人都可以替任何人发起领取。第一版先把赞助放进 claim cell，再由页面用原像领出来。一旦每个地址只能领一次，攻击者就可以替你的地址发起一笔、锁在只有他知道原像的哈希上，把你唯一的一次用掉。直接付到你的地址，别人替你发起，也只是把你该得的那份给了你。

**分片。** 每个池子 Cell 只负责一部分地址，所以名单是全局的。池子 data 为：分片号（1 字节）‖ 分片数（1 字节）‖ 若干个 20 字节的 lock hash 前缀。一个池子 Cell 只给 lock hash 首字节对 `partitions` 取模等于 `partition` 的地址发放（否则报 53），赞助方给每个分片各存一个池子 Cell。任何人都能在这个 lock 下另建 Cell，但那些 Cell 里只有建它的人自己的 CKB。

任何人还可以把整个池子退还给赞助方：交易只有一个输出，付给赞助方的 lock（最多扣 0.01 CKB）。

**赞助的 CKB 用在哪。** 用在一局的 L1 状态上，不是 Fiber 通道，也不是 claim cell。对局开着、结果记着的时候，对局 Cell（之后是结果 Cell）占着约 390 CKB，领奖时这些 CKB 回到玩家手里。每份奖励放进一个约 142 CKB 的代币 Cell，跟着卡或碎片走。再加上少量手续费，1,000 CKB 够打一局，还能装下两三份奖励。Fiber 赏金一分都用不到：B 路的 claim cell 自己付手续费，coin cell 的容量由 LSP 垫付；通道也由 LSP 来开。

| | |
| --- | --- |
| `embers-sponsor` code hash | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f`（`data2`，4,048 B） |
| Cell dep | `0x0eb3e23a…fd3e` 第 0 个 |
| 池子 Cell | 1 × 10,000 测试网 CKB，分片数 = 1（[注资交易](https://testnet.explorer.nervos.org/transaction/0x302f3fa9c2bd0e3afba68f50bb35faa132f01fac4f6557c0263750c24a0d23a5)） |
| 赞助额 | 1,000 CKB，每个地址一次 |
| Cycles | 每次发放约 15,700；名单里已有 120 个地址时约 63,000 |

第一版（经 claim cell 发放）保留在 [deployments/testnet.json](deployments/testnet.json) 的 `previous` 里；新池子注资前，旧池子剩下的 26,999.967 CKB 已全部退回赞助方。测试网端到端（全新钱包，0 CKB 起步）：[reports/newcomer-grant.json](../reports/newcomer-grant.json)。

池子 args（28 字节）：赞助方 lock hash 的前 20 字节 ‖ 赞助额（u64 LE，shannon）。

| 代码 | 含义 |
| --- | --- |
| 1 | syscall 错误 |
| 40 | args 无效 |
| 41 | 池子 Cell 不是唯一输入 |
| 42 | 交易形状不对：输出数量不对，或赞助付给了池子自己 |
| 43 | 池子没有正确还回：lock 或 type 不对、留下的太少，或名单不是「旧名单 + 这位玩家」 |
| 46 | 赞助额不是正好 `grant` |
| 49 | 赞助 Cell（或退还的 Cell）带了 type 或 data |
| 50 | 退还的去向不是赞助方 |
| 51 | 池子 data 无效：头部被改，或格式不对 |
| 52 | 这个地址已经领过 |
| 53 | 这个池子 Cell 不负责这个地址所在的分片 |
| 54 | 算术溢出 |

**限制。** 每个*地址*一次，不是每个人一次。新建地址不花钱，所以它能挡住同一个钱包领两次，挡不住开很多钱包的人。要做到每人一次，得在链下核验身份，比如赞助方在登录或验证码之后为发放签名。测试网上这样就够了；上主网则需要这一步，赞助额也要更小。每发一次，名单长 20 字节（占池子 20 CKB 的容量），而发放交易要带上所在分片的整份名单，所以大池子应该多分几片。

## 押卡对决：同一个种子，押账本卡

**`embers-duel`** 是一个二进制、两种角色。作为对决 Cell 的 **type**（args：run type 的 code hash ‖ run type 的 args ‖ 对决 id，133 字节）时，它管整场对决。对决 id 是发起交易第一个输入的 out point，和 type id 的做法一样：这个输入只能花一次，所以每场对决都有自己的 type hash，两场对决不可能共用。作为押注 Cell 的 **lock**（args：押注者的 lock hash ‖ 这场对决的 type hash，64 字节）时，它只允许押注在花费这一个对决 Cell 的交易里移动；对决的 type 只清点写着自己 type hash 的押注。一份押注不能算到别的对决上。对决 Cell 自己的 lock args 是 32 个零字节。数据布局与胜负判定见 [`embers-core/src/duel.rs`](../engine/crates/embers-core/src/duel.rs)。

1. **发起。** A 创建对决 Cell（它的 type args 以这笔交易第一个输入的 out point 结尾，否则报 60）和一个恰好装着押注代币的押注 Cell，写明 B 必须押什么（也可以指定 B 是谁）。A 要签名，并持有自己带的每张账本卡。A 的 lock 最多 64 字节 args（否则报 77），而且不能运行对决代码（否则报 78）。对决 Cell 的容量是 A 的押金；页面一开始就按对局给它定容量（约 527 CKB）。在有人接受之前，A 可以**撤回**。
2. **接受。** B 把发起变成*对局*：条款不变，加上 B 的 lock hash、B 带的卡和 B 自己的押注 Cell。B 要签名并持有这些卡，B 的 lock 最多 64 字节 args（否则报 77），而且不能运行对决代码（否则报 78）。对决 Cell 的容量保持不变（否则报 79）：B 不往 A 的押金里添 CKB，B 的页面也拒绝装不下对局的发起 Cell。对局的种子是提交它的区块和它的 out point（RULES §12），双方事先都不知道。
3. **承诺。** 双方各自打这个种子，然后提交 `blake2b(lock hash ‖ salt ‖ 磁带)`。第一次承诺（或结束承诺期）时脚本从 `header_deps` 记下种子来源，谁也选不了。
4. **结束承诺期。** 承诺期结束时如果有一方还没承诺，任何人都可以把它关掉（对决 Cell 的 `since` 必须不早于截止时间，用绝对时间戳）。
5. **揭示。** 双方都承诺后（或承诺期已关），任何持有某一方 salt 和磁带的人都可以揭示：脚本检查承诺和种子，重放整局，把结果记进对局。
6. **结算。** 双方都揭示后，或揭示期结束后：赢家拿走**两个押注 Cell**（代币和装代币的 CKB）。胜负先比是否通关，再比累计清算值，再比剩余余烬。平局或都没揭示，各自取回；只有一方揭示，这一方赢。对决 Cell 的容量是 A 的押金，永远退回给 A。结算交易只花对决 Cell 和它的押注（否则报 61），所以它清点的输出不可能同时为别的脚本的输入付款。手续费从退还的钱里出：每一方最多可以比应得的少拿 `FEE_CAP`（0.01 CKB），页面从 A 的押金里扣 0.001 CKB。所以结算不需要签名，谁都可以发。只有普通 Cell（无 type、无 data）和装着应付代币、data 恰好 16 字节的 Cell 才算付了（否则报 73）：付给一方的钱不能被套进一个它花不掉的 type 里。

为什么限制 lock args：结算只从对决 Cell 和它的押注里付钱给每一方。如果一方的 lock 需要的 CKB 比它的押注 Cell 装的还多，平局或都没揭示时就永远没法把钱退给它，另一方的押注和 A 的押金也跟着被卡住。64 字节够所有常见的 lock 用。一方也不能用对决代码的 lock，不论 hash type：对决 Cell 自己的 lock（args 是 32 个零字节）是每次接受的输入，用它的一方不用密钥就算「签了名」，而且永远没法付钱给它，因为对决的 type 拒绝这个 lock 下的任何其他 Cell。

部署：code hash `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db`，cell dep `0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150` 第 2 个，58,784 B（2026-12-14，第五轮规则的更小构建，和 `embers-run`、`embers-mint` 一起部署）。它替换了第五轮之后部署的代码（`0xb24c368d…8f1c`，62,728 B），两者规则相同；那个代码 Cell 已收回（62,789 CKB，[`0x1661c72f…969f`](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)）。那份代码替换的是同一天第四轮之后部署的代码（`0x18f19297…86bc`，62,552 B），那份代码没有错误码 78 和 79；确认没有活着的 Cell 还在用之后，那个代码 Cell 已收回（62,612 CKB，[`0xb4aa0cdc…40de`](https://testnet.explorer.nervos.org/transaction/0xb4aa0cdc720dde7a53135f96dd58d790bfee93591882c72a12e4941c7b1a40de)）。那份代码替换的是 2026-12-13 的代码（`0xbf0109b7…8596`，62,104 B，没有 lock args 的限制），它的代码 Cell 也已收回（62,165 CKB，[`0x7808428d…d762`](https://testnet.explorer.nervos.org/transaction/0x7808428ddd24bcb19ea22be7db0424df04c5702bf1e22166951baa49db4cd762)）。这几次对决重新部署都没有改变卡和碎片的 type；改变它们的是铸币 lock 的重新部署和更小的引擎脚本（[上文](#测试网部署)）。测试网端到端（在第四轮的代码上，用游戏自己的交易构建代码、两个钱包，结算不带签名发出）：[reports/chain-duel-e2e.json](../reports/chain-duel-e2e.json)。第五轮之后的运行见[开发日志第十四篇](../docs/devlog/2026-12-14-b.zh-CN.md#测试网上的最终运行)。更小的构建部署之后，测试网上没有再打对决：卡重置之后，没有哪个钱包既有新 type 的账本卡，又有 4 枚碎片可押（[开发日志第十八篇](../docs/devlog/2026-12-14-f.zh-CN.md#对决没有重跑)）。

## L1 上的卡牌挂单

**`embers-offer`** 是**挂单 Cell** 的 lock：一张账本卡（或任何代币）以游戏币标价挂出出售。玩家的游戏币可能在 Fiber 通道里，也可能在 L1 上，谁都不该为了买卡去开通道或关通道，所以每张挂单都能用两种方式买（[docs/FIBER.zh-CN.md](../docs/FIBER.zh-CN.md#卡牌交易在-l1-或经-fiber-购买)）。这个 lock 负责 L1 那一种。

1. **挂单。** 卖家把卡转进挂单 Cell，签名一次。这个 Cell 装着卡自己的代币 Cell 所需的容量，再加 150 CKB 的余量：标准 lock 下的一张卡约 292 CKB。
2. **购买。** 任何人都可以，不需要卖家签名，一笔交易完成：输入是挂单 Cell 和买家的游戏币 Cell；输出是按价格付给卖家的一个游戏币 Cell（放在和挂单 Cell 的输入同一个序号上）、给买家的卡、找回给买家的游戏币。买家签名一次（为自己的游戏币 Cell），卖家不必在线。卖家拿回一个装着货款的 142 CKB Cell。挂单 Cell 剩下的 CKB 扣掉手续费，留在买家的卡 Cell 里，所以手里只有游戏币 Cell、没有多余 CKB 的买家也能买。
3. **撤回，或经 Fiber 卖出。** 任何带有卖家自己 lock 输入的交易都能放出挂单 Cell。卖家靠它把卡收回；买家经 Fiber 付款时，卖家的页面也靠它把卡转进为这个买家锁卡的 claim lock。这个输入找回的零钱以一个普通 Cell 退回。

规则：
- **卖家。** 只要有一个输入是卖家的 lock，什么都可以：卖家签过名了。
- **购买。** 否则：
  - 交易里这个 lock 代码的输入恰好只有一个，只按 code hash 数（不论 args，不论 hash type），所以一笔付款不能同时算给两次部署或两种 hash type 下的两张挂单（91）；
  - 和挂单输入同一个序号的输出就是货款：lock hash 是卖家，type hash 是该币，data 恰好 16 字节、数量不少于价格（92），容量不少于挂单 Cell 的容量减去余量（93）。什么都不再累加，所以没有一个输出能同时算给两张挂单，或同时算给这张挂单和别的脚本；
  - 游戏币不能就是挂出的这张卡自己的 type：把卡还回来不算付款（96）。
- **卡可以去任何地方。** 谁付钱，谁拿卡。
- **卖家的 lock 必须要签名才能解锁。** 卖家这条路把「有一个卖家 lock 的输入」当作卖家签了名。卖家如果用 anyone-can-pay lock，或者处在 anyone-can-pay 模式的 omnilock，卡会被白白拿走。脚本分辨不出来，所以页面拒绝从这样的 lock 挂单（`game/src/chain/swap.ts` 里的 `anyoneCanUnlock`）。

args（88 字节）：卖家 lock hash（32）‖ 游戏币 type hash（32）‖ 价格（u128 小端，16）‖ 余量，单位 shannon（u64 小端，8）。

| 代码 | 含义 |
| --- | --- |
| 1 | syscall 错误 |
| 90 | args 不对（不是 88 字节） |
| 91 | 交易里有不止一张挂单（按 code hash 数） |
| 92 | 付款不足：挂单自己的序号上没有付给卖家、data 标准、数量不少于价格的游戏币 Cell（用别的代币、仿冒的币、data 不标准、少一个单位，或付在别的序号上） |
| 93 | 挂单 Cell 的 CKB 没有退给卖家，超出了余量 |
| 95 | 脚本格式错误 |
| 96 | 游戏币就是挂出的卡自己的 type |

错误码 94（算术溢出）已经去掉：现在什么都不累加。

| | |
| --- | --- |
| `embers-offer` code hash | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d`（`data2`，4,168 B，2026-12-13） |
| Cell dep | `0x4f7145f6588e6d7415f8725f490ec32df403131a9fe357d5a5fc59841b192b00` 第 0 个 |
| 部署 | 约 4,200 CKB：`TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts` |

测试网上经真实页面的端到端：一张卡在 L1 上一笔交易买下，一张从挂单 Cell 经 Fiber 买下，一张卖给运营方的商店（[reports/market-l1.json](../reports/market-l1.json)、[reports/market-fiber.json](../reports/market-fiber.json)、[reports/shop.json](../reports/shop.json)）。在新的挂单 lock 上，一张卡[在 L1 上买下](https://testnet.explorer.nervos.org/transaction/0x0c92065e06b3e1f61a05e3012f05f292e38d684d80085aef1030ca95eb36ce69)，货款付在第 0 个输出：买家签名一次，卖家一次也没签。

## 退出码

| 代码 | 脚本 | 含义 |
| --- | --- | --- |
| 1 | 全部 | syscall 错误（例如 `header_deps` 里缺开局区块） |
| 5 | run | 交易形状不允许 |
| 6 | run | 对局 Cell 数据无效 |
| 8、9 | run | witness 里没有磁带；磁带无法解码 |
| 10 | run | 磁带的种子不是提交对局 Cell 的区块 |
| 11 | run | 磁带的种子来自另一个对局 Cell |
| 12 | run | 磁带的账本卡或规则版本与对局 Cell 不一致 |
| 14 | run | 结果 Cell 与重放结果不一致 |
| 15 | run | 脚本 args 无效 |
| 16 | run | 这局带的某张账本卡，玩家并不持有 |
| 20–25 | run | 重放拒绝磁带：版本不对、规则集不对、账本卡无效、非法操作、结束后还有操作、对局未结束 |
| 30 | mint | args 无效 |
| 31 | mint | 铸币 Cell 没有原样还回 |
| 32 | mint | 领奖交易花费了已有的同种代币 |
| 33 | mint | 代币 Cell 数据太短 |
| 34 | mint | 代币铸给了不该得的人 |
| 35 | mint | 铸造数量与应得数量不符 |
| 36 | mint | 结果 Cell 无法解析 |
| 37 | mint | 什么都不欠：交易里销毁的结果都不付这种代币 |
| 60 | duel | args 错误（不是 32、64 或 133 字节），或新对决的 id 不是发起交易的第一个输入 |
| 61 | duel | 交易形态不允许（多于一个对决 Cell，混入其他 args 的对决 Cell，或结算交易花了对决 Cell 和它的押注以外的东西） |
| 62 | duel | 发起或对局数据无效 |
| 63 | duel | 这一步需要的玩家没有签名 |
| 64 | duel | 带的账本卡未持有 |
| 65 | duel | 押注 Cell 格式错误，或写的是别的对决 |
| 66 | duel | 输入或输出的押注与对决不完全一致 |
| 67 | duel | 对决 Cell 不是由对决脚本自己锁定 |
| 68 | duel | witness 里没有动作或动作未知 |
| 69 | duel | 下一个对局状态不是这一步应得的结果 |
| 70 | duel | 太早：截止时间未到（`since`） |
| 71 | duel | 揭示与承诺不符 |
| 72 | duel | 磁带用的是别的种子或携带，或重放拒绝 |
| 73 | duel | 结算没有以普通 Cell 或 data 为 16 字节的应付代币 Cell，付给每一方应得的部分 |
| 74 | duel | `header_deps` 里缺少对局所在区块 |
| 75 | duel（lock） | 交易里没有押注自己的对决 Cell，押注却被移动 |
| 76 | duel | 对决 Cell 的容量减少了 |
| 77 | duel | 发起或接受的一方，lock 的 args 超过 64 字节 |
| 78 | duel | 发起或接受的一方，lock 运行对决代码（不论 hash type），比如对决 Cell 自己的 lock |
| 79 | duel | 接受时改变了对决 Cell 的容量 |
| 80 | result | args 不对（不是 97 字节） |
| 81 | result | 有输入既不是这个 lock 的 Cell，也不是铸币 Cell |
| 82 | result | 没把 Cell 的容量（减 0.01 CKB）以玩家能花掉的 Cell 退给玩家 |
| 83 | result | 算术溢出 |
| 84 | result | 格式错误的 script |
| 85 | result | 应得代币的结果被花掉，却没有对应代币的铸币 Cell |
| 86 | result | 结果 Cell 数据无法解析 |
| 90–96 | offer | 见 [L1 上的卡牌挂单](#l1-上的卡牌挂单) |

## 成本

测试中一整局重放约 60 万到 120 万 cycles，领一次奖约 11 万；对决揭示一次（重放一局）约 110 万，结算约 40 万。测试网上结束一局 9 场全过的对局，连同签名验证共 271 万 cycles。之前的 TypeScript 引擎在 ckb-js-vm 里仅重放就要约 3,000 万。这些数字早于 2026-12-14 的更小构建；新构建的 BLAKE2b 多花约 30–40% 的 cycles：结束一局 37 步操作的对局从约 100 万变成约 130 万，一盘填充到 20,000 步操作的磁带从 1,180 万变成 1,670 万。手续费没有变：交易池按交易大小和 cycles × 0.000170571 字节/cycle 两者中较大的一个给交易称重，对这些交易来说，交易大小更大。

## 构建与测试

```bash
(cd embers-run && cargo build --release)    # 需要 clang 和 riscv64imac-unknown-none-elf target
(cd embers-mint && cargo build --release)
(cd embers-duel && cargo build --release)
(cd embers-sponsor && cargo build --release)
(cd embers-result && cargo build --release)
(cd embers-offer && cargo build --release)
(cd tests && cargo test --release -- --nocapture)
```

测试通过 ckb-testtool 在 CKB-VM 里运行这些二进制，以及真实的 xUDT 二进制（`tests/deps/xudt_rce`，就是测试网上部署的那份，来自 [ckb-production-scripts](https://github.com/nervosnetwork/ckb-production-scripts)，MIT）：134 项通过，5 项特意忽略（已知情形，见下）。覆盖：

- 整局的正常结束（含 cycles），以及结束交易可能出错的每一种情况；
- 持有与不持有卡时开局，包括别人的卡和不对的卡；
- 正常领一张卡，以及一次给多位玩家发碎片；
- 领奖时多铸、铸给别人、扣下铸币 Cell、没有销毁结果就铸、铸错代币；什么都不欠时花铸币 Cell（37）；
- 没有铸币 Cell 时 xUDT 拒绝增发；
- 完整的「结束 → 领奖」流程，签名领取和免签名领取各一次；
- 免签名的结果 lock：无需签名的领取；CKB 被转走或被当成过多的手续费；找零放进玩家可能花不掉的 Cell；混入外部输入；应得奖励的结果在没有铸币 Cell、或用别的代币的铸币 Cell 时被销毁；没有奖励的结果退回给玩家；
- 完整的一场对决（发起、接受、承诺、揭示、结算），以及每一种作弊：少押、带未持有的卡、冒名发起或撤回、未被指定的人接受、篡改条款、替对方承诺或重复承诺、伪造种子来源、揭示抄来的或别的种子的磁带、记录与重放不符的结果、提前结束承诺期或提前结算、把押注付给输家、漏掉一份押注、没有对决 Cell 就移动押注；
- L1 挂单：任何人付钱给卖家就能拿走卡；卖家必须在挂单自己的序号上以一个游戏币 Cell 足额收款（少付一个单位、用别的代币付、买家留下超出余量的 CKB、游戏币 data 不标准、足额但付在别的序号上，都被拒绝）；游戏币不能是卡自己；一笔付款只能拿走一张挂单；不付钱时只有卖家能把卡收回；格式错误的 args 被拒绝；
- 攻击（[`tests/src/adversarial.rs`](tests/src/adversarial.rs)）：单独攻击每个脚本，也把几个脚本放进同一笔交易攻击。对决的押注绑定在这场对决上，对决 id 选不了；付给一方的钱套不进 type；结算不能和挂单共用输出；一笔付款跨 hash type 或跨部署也拿不走两张挂单；仿冒的币、带 data 的 Cell 里的容量、两个铸币 Cell、别的游戏的铸币、赞助名单在读取边界上的重复、伪造的池子、磁带花招。每一项都断言脚本的错误码。名为 `note_…` 的测试展示设计上接受的行为（谁都可以退回池子；一个卡代币能开很多局）。直通的铸币 Cell 不再能铸出仿冒代币：`mint_cell_cannot_mint_a_lookalike_token`（37，R3-V2 修复之后；原先是一个 note）。有一项标为 KNOWN 并 `#[ignore]`：用真实的 anyone-can-pay lock（`tests/deps/anyone_can_pay`），这种 lock 下的卖家会被白白拿走卡；页面拒绝这样的钱包；
- 第二轮攻击（[`tests/src/adversarial2.rs`](tests/src/adversarial2.rs)）：hash type 与脚本角色（同一个脚本当 lock 和当 type 时哈希相同）、在脚本自己的交易之外造出的 Cell、谁都能解锁的 lock，以及把几个脚本放进同一笔交易。有两项标为 KNOWN 并 `#[ignore]`：anyone-can-pay lock 下的对决一方，发起会被任何人撤回、押注被拿走，或者承诺被伪造。脚本分辨不出这种 lock 和签了名的 lock，所以页面在连接时就拒绝 lock 谁都能解锁的钱包，所有流程都一样；
- 第三轮（[`tests/src/adversarial3.rs`](tests/src/adversarial3.rs)）：引擎与磁带重放（对 240 个种子、6 套卡组做模糊测试）、「结果 → 铸币」路径、种子、对决重放（平局、卡组、迟到的揭示）、共享 Cell，以及更多脚本组合。原有三项标为 VULN 并 `#[ignore]`，是脚本当时允许的经济问题。铸币 Cell 那一项在第五轮之后修复了。另外两项仍被忽略：要修就得改 `embers-run`，而重新部署它会改变测试网上每种卡和灰烬碎片的 type hash，因为它们的 type 由铸币 lock 推出。
  - `run_open_many_runs_and_keep_the_legendary_commission`：玩家在一笔交易里开很多局，留下最好的委托，其余放弃，于是 70/25/5 的比例成了玩家的选择。要修需要每局交入场费，或押一笔会被没收的押金。
  - `mint_cells_cannot_be_cycled_with_nothing_owed`（原名 `mint_cells_cycled_by_anyone_with_nothing_owed`）：原先任何人都能在什么都不欠时把每个铸币 Cell 花掉再还回去，待领奖交易会失败，只花手续费。第五轮之后修复：这样的花费被拒绝（37），`embers-mint` 已重新部署。好几项攻击测试现在除了自己的错误码也接受 37：铸币 lock 可能先拒绝，节点先报哪个错误取决于脚本组的顺序。
  - `engine_payout_pick_is_chosen_by_the_player`：带着债务时，免费的重排会改变状态哈希，而状态哈希决定通关后发的低一档的那张卡。档位不变；要修就只从种子推出这张卡。
- 第四轮（[`tests/src/adversarial4.rs`](tests/src/adversarial4.rs)）：第三方的 async-claim-lock（`tests/deps/async_claim_lock`，测试网上部署的那份二进制）装着余烬的卡（Fiber 交易）或 EMB（赏金 B 路）：谁能拿走卡、游戏币或 CKB，退款和 `since`，原像和标志位的花招，以及 claim lock 和余烬脚本放进同一笔交易；然后是赞助池的生命周期，以及对决和对局的组合。一项修复：`duel_fat_accepter_lock_is_refused`（77）。名为 `note_…` 的测试展示能通过验证、但拿不走任何东西的行为（到期之后领取和退款都能通过；保留标志位被置上的 claim Cell 永远动不了；容不下自己名单的池子不再发放，但仍能退还）。
- 第五轮（[`tests/src/adversarial5.rs`](tests/src/adversarial5.rs)）：第四轮的 lock args 规则。这项检查读的是什么，能通过检查却永远付不了钱的 lock（对决 Cell 自己的零 lock，`data2` 和 `data1` 下），游戏的其他 lock 作为一方，以及页面定的容量对每一方意味着什么。两项修复：`duel_zero_lock_accepter_is_refused` 和 `duel_data1_zero_lock_accepter_is_refused`（78），`duel_accept_keeps_the_cells_capacity`（79）。另有 `duel_lock_limit_has_no_side_door`、`duel_64_byte_sides_cancel_commit_and_get_paid_back`、`duel_zero_lock_cannot_offer`，以及在接受交易里从挂单 Cell 买来的卡不算持有（64）。
- 赞助池：发放直接付给玩家并把玩家记进名单；同一个地址只能领一次（名单有 120 个地址、它排在脚本一次读入的那一段之后时也能查到）；名单不能改写；每个池子 Cell 只负责自己那份地址；发放必须完全照池子的规定（金额、池子留够、赞助 Cell 不带 data、不能付给池子自己、不能有第三个输出、不能有第二个输入）；池子只能退回给赞助方。

链上脚本在 [`scripts/chain/`](../scripts/chain/)：

- `deploy.mts` 部署两个二进制，并为每种代币创建一个铸币 Cell。
- `deploy-engine.mts` 在一笔代码交易里重新部署由引擎构建的三个脚本（对局、铸币和对决），再加 7 个新的铸币 Cell，保留结果 lock、挂单 lock 和赞助池（[DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md#重新部署一个脚本)）。
- `deploy-mint.mts` 只重新部署铸币 lock，并创建 7 个新的铸币 Cell。它保留对局的代码 Cell，在 `deployments/testnet.json` 里更新对局 args、每种代币的铸币 lock hash 和 type hash、对决的 type args，旧值放在 `previous` 里（[DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md#重新部署一个脚本)）。
- `deploy-result.mts` 部署免签名的结果 lock。`deploy-duel.mts` 部署对决脚本；`duel-cleanup.mts` 撤回一个钱包未被接受的发起，并结算它可以结算的对局；`duel-e2e.mts` 用游戏自己的交易构建代码在两个钱包之间打完整一场对决，并展示节点拒绝替对方承诺（63）、抄袭磁带（71）和把押注付给输家的结算（73）。
- `deploy-sponsor.mts [分片数] [每个池子的 CKB]` 部署赞助池 lock，并给每个分片存一个池子 Cell（默认 1 和 10,000）；如果已有旧池子，先把它们退回赞助方。`grant-twice.mts` 拿一个已经领过的钱包再领一次，展示节点拒绝（52）。
- `deploy-offer.mts` 部署挂单 lock。`withdraw-offers.mts` 撤回一个钱包的全部挂单；`tidy-tokens.mts` 取回卡在过大代币 Cell 里的 CKB。
- `reclaim-code.mts <txHash:index> …` 收回被替换的代码 Cell 的 CKB，前提是链上没有任何活着的 Cell 在任何 hash type 下把这份代码用作 lock 或 type（[DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md#重新部署一个脚本)）。
- `attack-testnet.mts` 用游戏自己的交易构建代码造出攻击交易，在测试网节点上试运行，节点必须一一拒绝（[reports/attacks-testnet.json](../reports/attacks-testnet.json)）。
- `e2e.mts` 在测试网上连续打局直到赢到一张卡，再带这张卡开一局；过程中展示节点拒绝伪造结果、超额铸币和不持有的卡。

用 rustc 1.97.0 和 clang 18 构建；换一套工具链不一定得到字节完全相同的二进制，使用前请先比对自己构建的 data hash。

`embers-result`、`embers-sponsor` 和 `embers-offer` 直接用系统调用读入固定缓冲区、不带内存分配器，所以分别只有 4.9 KB、4.0 KB 和 4.2 KB。

构建备注：CKB-VM 不支持原子指令，所以脚本用 reader 读 molecule 数据，从不克隆 `bytes::Bytes`（它的引用计数是原子操作）。脚本哈希不经 molecule 库计算（`cells::script_hash`，测试中已和 ckb-types 的结果核对）。链接时去掉了 unwind 表（`discard.ld`），每个脚本省下约 6 KB 容量。引擎用自己的、为体积而写的 BLAKE2b（[引擎说明](../engine/README.zh-CN.md#blake2b)）：它的压缩函数编译成 RISC-V 是 590 字节，参考实现的 crate 是 5,124 字节。

## 还没做

- `since` 按最近 37 个区块的中位时间判断，比真实时间晚几分钟：截止后约 5 分钟才能执行（页面会等这么久）。
- 截止时间要有人去执行：如果没人结束承诺期，玩家仍然可以晚交承诺。到期时结束承诺期即可阻止。
- 押注 Cell 的 CKB 和代币一起归赢家（每份押注约 170 CKB）。只给代币的话，赢家得另出容量为输家的代币建 Cell。
- 单人局的种子可以在结束前离线搜索。对决里双方同一个种子、同样的时间，搜索在这里是公平的。
- 第三轮攻击里的两种经济问题（见上）：一次开很多局，委托就可以挑；带着债务时低一档的那张卡可以挑。见 [SECURITY.zh-CN.md](../SECURITY.zh-CN.md#已知未修复)。
