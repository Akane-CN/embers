[English](README.md) | 中文

# 余烬 · Embers

**一款像素风卡牌构筑游戏，每一局都在 CKB 上验证。** 你用扑克牌型应付三夜九位讨债人；余火既是你的生命，也是你的钱。一局结束时，记录全部操作的磁带会在链上被重放：用的正是你在浏览器里玩的那份 Rust 引擎。奖励则由一个没有任何人持有私钥的脚本铸出。

**试玩：** https://akane-cn.github.io/embers/ （CKB 测试网；没有 CKB 的钱包可以先领新手赞助） · **先看视频：** [69 秒短片](https://akane-cn.github.io/embers/media/films/embers-short.mp4)，浏览器直接播放 · [全部三部影像](https://akane-cn.github.io/embers/#films)

[![69 秒短片：余烬经 Fiber 给玩家付款](site/media/films/embers-short.webp)](https://akane-cn.github.io/embers/media/films/embers-short.mp4)

**或者从链上加载：** https://akane-cn.github.io/embers/ckbfs/ 从测试网上的 CKBFS 文件读出整个 4.6 页面，游戏要哪个文件就读哪个（[原理](docs/CKBFS.zh-CN.md)）

**让 Agent 部署一套自己的：** 把这一行粘贴给你的编程 Agent：

```text
Deploy Embers (on-chain scripts and the game site) on the CKB testnet by following https://github.com/Akane-CN/embers/blob/main/DEPLOY.md
```

![讨债牌桌](docs/devlog/img/2026-12-10-e-fight.png)

## 它为什么是一个 CKB 游戏

- **一份引擎，两个目标。** 规则是一个 `no_std` 的 Rust crate。编译成 WebAssembly（112 KB）在浏览器里跑游戏；编译成 RISC-V 在 `embers-run` 脚本里、在 CKB-VM 中运行。浏览器和链对同一局不可能有分歧。
- **种子由链决定。** 开局时创建一个对局 Cell，种子 = 提交它的区块哈希 + 它的 out point，所以谁都没法挑选牌序，游戏方也不行。委托（无债通关能拿到的卡）也由同一个种子抽出。
- **结果靠重放，而不是靠信任。** 结束一局时，磁带（约 200 字节）放进 witness。脚本先检查磁带属于这个对局 Cell，再重放每一个操作，结果 Cell 必须与重放结果逐字节一致才被接受。一整局约 130 万 cycles。
- **卡牌是谁都印不出来的代币。** 每种账本卡和灰烬碎片都是 xUDT 代币，唯一的铸币方是 `embers-mint`。这是一个 lock，任何人不用签名就能动用它，但只能铸出同一笔交易里销毁的结果 Cell 应得的数量，并且只能发给对应的玩家。开局时也只能带钱包里真正持有的卡。
- **每局只签一次名。** 记录一局时，结果 Cell 放在 `embers-result` 下。这个 lock 不需要签名，但 Cell 里的 CKB 只能回到它的玩家手里；应得奖励的结果，也只能和铸出这份奖励的铸币 Cell 一起被花掉。记录之后页面会自动领取奖励，无需签名，所以玩家只签一次。
- **押卡对决。** 用 `embers-duel`，两位玩家可以在同一个种子上押账本卡。双方先提交磁带的哈希，再揭示；脚本重放两盘磁带，赢家拿走双方押注。没看到的磁带抄不了，种子也改不了。
- **新玩家不需要 CKB。** 借助 `embers-sponsor`，任何人都能从赞助方的池子 Cell 里直接往新玩家的地址付 1,000 测试网 CKB，一笔交易，不用签名。池子记下每个领过的地址，同一个地址不能再领。这些 CKB 用来占住一局在 L1 上的 Cell，领奖时大部分回到玩家手里，其余留在装奖励的代币 Cell 里（[原理](contracts/README.zh-CN.md#没有-ckb-的新玩家赞助池)）。
- **奖励走 Fiber，L1 兜底。** 除了卡，记上链的一局还能得到运营方 Fiber 节点付的一笔赏金，币种是运营方自己发行的游戏币 EMB（一种 xUDT）。它经 LSP 转发，锁在玩家签名的结束交易所承诺的支付哈希上，原像只在玩家手里。玩家的 Fiber 节点在线，就经通道几秒到账。其他人，哪怕没有节点、没有通道、没有 CKB，也能在 L1 免签名领取。没人领就退回运营方。LSP 本应是独立的流动性服务商（测试网上由运营方托管），无论谁运行都拿不走这笔钱。钱一律用 EMB，不用 CKB：机器人刷赏金刷不走 CKB，玩家收钱也不需要 CKB（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md)；视频：[观看](https://akane-cn.github.io/embers/#films)）。
- **卡牌交易，谁也不用信任；EMB 在哪儿就从哪儿付。** 挂出的账本卡放在 L1 上一个由 `embers-offer` 锁住的挂单 Cell 里。EMB 在 L1 上的买家，一笔交易付给卖家就拿走卡：签名一次，不需要通道，卖家也不必在线。EMB 在通道里的买家经 Fiber 付款：卖家点 **锁卡给买家**，页面把卡锁给这个买家，卖家收到钱的那一刻，买家就拿到领卡的钥匙，领卡不用签名。两种方式下，卡和钱都是要么一起完成，要么都不发生。运营方的市场只负责传话（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#卡牌交易在-l1-或经-fiber-购买)；Fiber 方式的视频：[观看](https://akane-cn.github.io/embers/#films)）。
- **运营方的商店不造卡。** 任何挂单只要不高于它的回收价，它就买下，再按自己的价格卖出。它和所有人用同样的挂单 Cell，所以不付钱就拿不走卡。它的库存只来自回收，或者运营方自己打出来的卡；运营方要是能铸卡，玩家的卡就卖不出去了。它的挂单也可以经 Fiber 购买：商店自己把卡锁给买家，并经运营方自己的通道收款（[原理](docs/FIBER.zh-CN.md#运营方的商店)、[经 Fiber](docs/FIBER.zh-CN.md#商店经-fiber-出售)）。
- **外观：EMB 的去处。** 余烬颜色、牌桌色调和牌框，每件都是运营方发行的代币，由商店卖 EMB。它们只改变外观，绝不改变规则：局内物品（借页和秘术）在一局里用余火买，能带进下一局的只有账本卡。赏金发出的 EMB，靠商店的差价和外观收回来（[原理](docs/FIBER.zh-CN.md#外观)）。
- **游玩不需要服务器。** 网站是纯静态的：直接连公共测试网 RPC，并通过 CCC 连接器连接玩家的钱包（JoyID、MetaMask、UniSat、OKX 等）。整个网站另有一份存在测试网的 CKBFS 文件里：一个 30 KB 的加载页先读出大厅的文件，其余文件在游戏用到时由 Service Worker 从链上读取，每个都校验 sha256（[docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md)）。

## 三分钟上手

1. 打开 https://akane-cn.github.io/embers/ ，点 **Connect wallet (testnet)**。
2. 点**开始一局**。黑色账本处于**链上**模式；钱包里不到约 700 CKB 时，点**领取新手赞助**：一笔交易，不用签名，每个地址一次。
3. 点**链上开局**，签名一次。出块后用该区块的种子开局，委托随即显示。
4. 开始玩：选牌后**出牌**或**弃牌**；花余火**添火**加倍率；每两场之间去午夜拍卖买东西。设置 → 动画速度 ×4 可以加快节奏；**菜单 → 放弃本局**会立即结束。
5. 在结算页点**记上链并领取**，签名一次。脚本重放你的磁带，页面随后自动领取奖励（无需签名），由铸币 lock 铸出。每一步都附测试网浏览器链接。

**押卡对决：** 标题页 → **押卡对决**。押上自己的卡（并写明要对方押什么），或者接受别人的挑战；和对手打同一个种子，然后**提交承诺**、**揭示**、领取。

没有钱包？**离线练习**是同一个游戏，只是不联网。**磁带记录**可以回放并验证任何已完成的一局。

## Fiber 部分在哪看

上面的流程有意只走 L1。走通 Fiber 需要运营方发放 EMB，每次领取还要等几个区块确认，所以第一次试玩不强求。Fiber 在产品里是完整的：**记录并领取**之后，结算页会出现**领取赏金**，赏金经 Fiber 支付（没有节点时经 L1 上的 claim Cell 到账，约三分钟）；交易所和卡面工坊也会向设置了自己节点的玩家经 Fiber 出售。网页上展示不出来的部分都录在影像里（点链接会从该时间点开始播放）：

- **赏金的三种结局**
  - 没有节点、没有通道、没有 CKB，经 L1 上的 claim Cell 到账：短片 [0:07](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=7) · 讲解 [2:01](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=121)
  - 经玩家自己的通道，三秒到账：短片 [0:24](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=24) · 讲解（实录）[2:27](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=147)
  - 没人领取，退回运营方：讲解 [2:44](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=164) · 机制 [1:55](https://akane-cn.github.io/embers/media/films/embers-tech.mp4#t=115)
- **经 Fiber 买卡**
  - 两位玩家之间的原子交换：短片 [0:34](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=34) · 讲解 [3:46](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=226)
  - 向运营方商店购买：短片 [0:54](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=54) · 讲解（实录）[4:31](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=271)

背后每一笔交易及其区块浏览器链接，都在 [docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#测试网结果) 的测试网表格里。

## 一局怎么流转

```mermaid
flowchart LR
  A["开局<br/>对局 Cell，玩家的 lock<br/>（检查持卡）"] --> B["种子<br/>区块哈希 + out point"]
  B --> C["在浏览器里玩<br/>Rust 引擎（WebAssembly）"]
  C --> D["结束<br/>磁带放进 witness → embers-run 重放<br/>→ 结果 Cell"]
  D --> E["领奖<br/>销毁结果 → embers-mint 铸出<br/>卡牌或碎片"]
  G["赞助池<br/>embers-sponsor"] -- "直接付到地址，无需签名，<br/>每个地址一次" --> H["新玩家的钱包"]
  H --> A
  E -- "赢到的卡" --> F["押卡对决 · embers-duel<br/>押卡、同一个种子<br/>承诺 → 揭示（链上重放）→ 赢家拿走双方押注"]
```

## 测试网部署

| 脚本 | Code hash（`data2`） | 大小 |
| --- | --- | --- |
| `embers-run`（type） | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | 42,304 B |
| `embers-mint`（lock） | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | 22,432 B |
| `embers-sponsor`（lock） | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` | 4,048 B |
| `embers-duel`（type 和 lock） | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | 58,784 B |
| `embers-result`（lock） | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | 4,912 B |
| `embers-offer`（lock） | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | 4,168 B |

2026-12-14 测试网上的卡重置了两次。第一次，为修复 R3-V2，`embers-mint` 重新部署了（[SECURITY](SECURITY.zh-CN.md#第五轮之后修复-r3-v2)）。对局 type 的 args 写着铸币代码的 hash，所以它变了，每种卡和灰烬碎片的 type 也都变了。之后，`embers-run`、`embers-mint` 和 `embers-duel` 用同样的规则重新编译得更小，重新部署了（[开发日志第十八篇](docs/devlog/2026-12-14-f.zh-CN.md)）。铸币 lock 的 args 写着对局代码的 hash，所以卡和碎片的 type 又变了一次。之前铸出的卡和碎片不再属于这个游戏。EMB 和装饰品没有变。下面在这两次重置之前的证据用的是旧 type。

cell dep、对局 type 的 args、代币 type hash、赞助池都在 [contracts/deployments/testnet.json](contracts/deployments/testnet.json)。证据（都可在测试网浏览器查看）：

| 内容 | 交易 |
| --- | --- |
| 一局通关，铸出它的 L1 卡；下一局带着这张 L1 开局 | [开局](https://testnet.explorer.nervos.org/transaction/0x5e55e8f866b110705490433e25c126d2e177833d64dad05ac7e2838e54bda2ee) · [结束](https://testnet.explorer.nervos.org/transaction/0x6c5a7b0ec5446758f4b875ab153e1cecbbf07a552d5baeb6c4c59b2c10447616) · [领奖](https://testnet.explorer.nervos.org/transaction/0x5ae5b6ef15454b1c8bb61f930ce90f746339752926fe304464a80a84bed8b65b) · [带 L1 开局](https://testnet.explorer.nervos.org/transaction/0xe46e5f034c941fb7123750df1a425fcc44636827f089609f6c30aba59d547246) |
| 一个 0 CKB 的全新钱包：领赞助，再领一次被拒，然后打一局拿奖励，自己一分 CKB 没出 | [赞助](https://testnet.explorer.nervos.org/transaction/0x87aab7b00d928fe957e4dcba4c73c6b8003c3cb77ae739ff71d46f97e9d415c6) · 第二次领取被页面和 lock 拒绝（52） · [开局](https://testnet.explorer.nervos.org/transaction/0x9ff9b1abc873d79d6f07645c68c8479689e471201ac855bc607ab58f7badfc88) · [记录](https://testnet.explorer.nervos.org/transaction/0xd2e961b4c323ab026cc7269a6acb654025cb6f19f38b7b626ab30ae5d2806193) · [免签名领到 3 片碎片](https://testnet.explorer.nervos.org/transaction/0xa169a166987c56b05caa3fb00ca8c058d67af71e4df1df94dc93af5958e9b054) · [记录文件](reports/newcomer-grant.json) |
| 一场对决：A 押一张 L2，B 押 2 枚碎片，打同一个种子；脚本重放双方揭示的磁带，赢家拿走两份押注 | [发起](https://testnet.explorer.nervos.org/transaction/0xe2bc64e533a38fbdfcd32f47aaaf984c59a1aefe342af8a8a7303471a82a52de) · [接受](https://testnet.explorer.nervos.org/transaction/0xdec63a00d2ed48038ad8773c7b16bf16cef2e0c3719744507369f5bef407ab92) · [A 揭示](https://testnet.explorer.nervos.org/transaction/0x6dac7a57cf0c8d23aaf1867f21085b3acd696f97fb3fa29e3b823f180d83455c) · [B 揭示](https://testnet.explorer.nervos.org/transaction/0xd65e7e13a7c321191cc43504079a2fa47b0d015b41c9fe02191ba10580d0a10f) · [结算](https://testnet.explorer.nervos.org/transaction/0xf793aaf2db61b1d539caba5817406ad07d1b9cc60c36d21546f3e82486c81d5d) · [对决的各种结局](reports/chain-duel-paths.json) · [另一场 B 赢的](https://testnet.explorer.nervos.org/transaction/0x02e05afbc423b465ef930461afae18b0155e1f505b9effd61ea7235cdc345c14) |
| 整个 4.6 页面（274 个文件，37.5 MB）存进 CKBFS 文件，逐个文件读回并校验 sha256 | [索引](https://testnet.explorer.nervos.org/transaction/0x6493c22fa59b535dc6d50ffcdf1699a1406c8f246a254538c13775c5d0215d84) · 198 笔内容交易，分布在 8 个 CKBFS 文件 · [记录](reports/ckbfs-site.json)（之前 2.3 MB 的镜像：[记录](reports/ckbfs-mirror.json)） |
| 经真实页面：一笔 EMB 赏金，以及用 EMB 卖出一张卡 | 赏金 B 路：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [免签名领到 856 EMB](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396) · 交易：[锁卡](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → [卖家收款](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → [买家领卡](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310) · [全部记录](docs/FIBER.zh-CN.md#测试网结果) |
| 用 L1 上的 EMB 买卡：一笔交易，卖家一次名都没签，买家签一次 | L1 卡，250 EMB：[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0xe8139c19ee1917e8b525d9f7f976064ce208676163116f2ee9a9b9a04588c520) → [买下](https://testnet.explorer.nervos.org/transaction/0x6cde4de04a5f2d5a2949aae71150730b0d64229647a7d05abb0b7e5a0e145306) · 另一张挂单被撤回（[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0x0cb8ec609dba8453612e914bb9e5e71894cc1447b211a8c00d0da94d951aeee3)） · [记录](reports/market-l1.json) |
| 从挂单 Cell 经 Fiber 买卡 | L2，250 EMB：[挂单 Cell](https://testnet.explorer.nervos.org/transaction/0x41994474dd07a624ade6251b36d14c49a3bd56a91bdeec7b3e2a1b58d29bc86c) → [锁给买家](https://testnet.explorer.nervos.org/transaction/0x20675f64d90b858a42b493b177bc37e3fb43b94778cb0cfd34ea72bd2dab4d1c) → 经 Fiber 付款 → [用原像领卡](https://testnet.explorer.nervos.org/transaction/0x40d73285d8b7112887c1e5712fef553aef8013f2d17fa5b9d0eddcd9e06ccdd8) · [记录](reports/market-fiber.json) |
| 运营方的商店与一件外观 | 商店[在 L1 以 400 EMB 买下一张 L4](https://testnet.explorer.nervos.org/transaction/0xc67dd2a978cbaae731c01f772ff2a3b1443835e27534c9ac8bde3266775f150c)，再以 600 挂出 · 玩家在 L1 买下「冷焰」并装备 · 外观的[铸造](https://testnet.explorer.nervos.org/transaction/0x4546c2ca7fb9070c3c6af6300c6ba0fc11f91df188bda0b4ca31a744c8e51e6c) · [记录](reports/shop.json) |
| 商店经 Fiber 出售，经真实页面（本地运营方、LSP 和节点） | A 路：长明烛 300 EMB，[锁给买家](https://testnet.explorer.nervos.org/transaction/0x16372eee0cd244da0cacc079cacd102d30adc8789fcf0eefa6f85a459e6b02e6) → 从玩家节点付款 → 经运营方通道收款 → [用原像领卡](https://testnet.explorer.nervos.org/transaction/0x9723de868838a07017ffcd3752076388fc2d7f88647591bb19b1de0b7e7f2062) · 花庭绘卷卡面 480 EMB 同样完成 · B 路：[锁卡](https://testnet.explorer.nervos.org/transaction/0xd331e60bdf8246a39eeabb64cacc45c12c4aa9c8ec53accb54bc6659e9b9f0b3) → [claim Cell](https://testnet.explorer.nervos.org/transaction/0x7beba4c86eba1e9975e44528ec72b54a82e851d81de1aee44c45b32318ca29ba) → [商店领取](https://testnet.explorer.nervos.org/transaction/0xf9a4457117d6828ac06fc14117296a28948d394c34d2603d261dbbf92351e7dc)（[详情](docs/FIBER.zh-CN.md#测试网结果)） |
| CKB 赏金（改用 EMB 之前）的三种结局，经真实页面和真实 Fiber 节点 | A：[结果](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7)，经玩家通道到账 · B：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [免签名领取](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0) · C：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [退回](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9) · [全部记录](reports/fiber-bounties.json) |
| 每局只签一次：结果 Cell 放在免签名的结果 lock 下，领取无需签名 | [记录（唯一的一次签名）](https://testnet.explorer.nervos.org/transaction/0x4638c5f7aaaff0ed2a3c755d7f9ed8a187e8361b2b688dacfa04dddb00b4d620) → [领取，没有任何 witness](https://testnet.explorer.nervos.org/transaction/0xbd7fe31cf878ca75d21f78e8db37f995a6ef0630cdead5f9d8a8ec4365ae6a97) · [记录](reports/one-signature.json) |
| JoyID lock 接受游戏的交易结构（签名在 witness 0，磁带在 witness 1） | [结束](https://testnet.explorer.nervos.org/transaction/0xe0fbf40bfb358a2b53165f3a4ff4eb49ca87648ae77fce04b74395925c571cff) |

节点也按预期拒绝了：伪造的结果（脚本错误码 14）、超额铸币（35）、带着不持有的卡开局（16）、冒名替对方承诺（63）、抄袭的磁带（71）、把押注付给输家的结算（73），以及铸币 lock 重新部署之后以 dry run 发出的、什么都不欠时把每个铸币 Cell 花回给自己的交易（37）。记录见 [reports/](reports/)。

## 测试

| 测试 | 数量 | 内容 |
| --- | --- | --- |
| 规则引擎（`engine/`） | 37 | 牌型、计分、余火、磁带、Cell 布局、奖励、委托概率、对决布局与胜负；在 200 局固定种子的机器人对局上做性质测试（确定性、篡改磁带、解码器模糊测试、每步操作后的不变量），黄金快照，以及全部事件的摘要（[引擎](engine/README.zh-CN.md#测试)） |
| CKB-VM 中的脚本（`contracts/tests`） | 134，另有 5 项忽略（已知情形） | 开局、结束、领奖（签名与免签名）、赞助（每个地址一次）、对决、挂单各种被接受和被拒绝的情形，使用真实的 xUDT 二进制；五轮攻击，单独攻击每个脚本，也把几个脚本放进同一笔交易攻击（[SECURITY](SECURITY.zh-CN.md#对抗测试2026-12-13)） |
| 运营方（`operator/`） | 119 | 赏金（5 项）：赏金规则、解码真实结果 Cell、每个结果只付一次且只付给打这局的玩家、确认数、每日上限、失败重试。公告板（10 项）：挂单就是链上的挂单 Cell，由扫描找到，一个 Cell 一张挂单，L1 购买足额付款才记录，Cell 已被花掉的挂单离开公告板，没有撤单接口。商店经 Fiber 出售（7 项）：锁卡和公告板接受、经运营方节点收款、金额或币种不对、到期退回而已付款的不退、重启、别人的发票和超大的买家 lock、只登记 L1 收款。攻击（85 项，五轮）：API、公告板、商店和赏金。缓存（2 项）：CORS 的 max-age，以及 ETag/304 和节点公钥的缓存 |
| 游戏（`game/`） | 206 | 通过 WebAssembly 接口完整打局（每盘磁带都验证通过）；对决 Cell 数据与胜负；页面对着撒谎的公告板、LSP 和运营方，以及恶意的卖家（五轮）；源码里的每个字符都在游戏字体里；轮询节奏；皮肤（每套皮肤都通过校验，由 defs 生成的规则文字写出的数字和 defs 一致：写了别的数字的覆盖文字会被拒绝） |
| 浏览器，模拟链 | 1 个脚本，52 项检查 | `game/tests/e2e/mock-flows.cjs`，离线、结果确定，约 45 秒：模拟钱包的连接、断开和重置；新手赞助；机器人打一局链上对局，记上链并只签一次领取；一局离线练习；每个次级界面；对决从发起到结算；重新加载后历史还在。所有非本地请求都被拦下并计数。市场流程跳过：它需要运营方的公告板 |
| 浏览器，性能 | 1 个脚本 | `game/tests/e2e/perf.cjs`：首次加载的字节数（gzip）、请求数和进入标题页的时间；连接钱包时的 CKB RPC 请求数；空闲时每分钟的请求数（没连钱包、连了钱包、登记了 Fiber、标签页在后台）。加上 `BUDGET=1` 时，超出预算就判失败（[见下文](#性能与成本)） |
| 浏览器，测试网 | 11 个脚本 | 两位玩家的对局；每局只签一次；一位 0 CKB 的新玩家；两个钱包之间的对决；JoyID 弹窗测到被拦截为止；从 CKBFS 加载网站；Fiber 赏金的三种结局（CKB 与 EMB）；两个页面之间的一次卡牌交易（早先的交换）；经挂单 Cell 的市场，在 L1 或经 Fiber 购买；商店回收卡牌，以及买下并装备一件外观；经 4.6 页面向商店经 Fiber 买卡和卡面套装（[记录](reports/shop-fiber.json)） |

每次推送到 `main`，[测试工作流](.github/workflows/tests.yml)都会跑引擎测试、运营方测试、游戏的单元测试、构建和首次加载预算（`npm run budget`），以及模拟链上的浏览器测试。合约测试（CKB-VM）和测试网上的测试留在本地跑：它们需要 RISC-V 工具链和测试网密钥。浏览器测试怎么跑，见 [game/README](game/README.zh-CN.md#浏览器测试)。

数值平衡靠成千上万局模拟调出（`engine/crates/embers-sim`）：能力合格的机器人不带账本卡约 52% 通关，带三张约 78%，见 [RULES §15](docs/RULES.zh-CN.md#15-平衡与测试)。`embers-audit` 把页卡的每一种组合都打一遍，标出打穿的组合和没用的卡（[engine/audits](engine/audits/README.zh-CN.md)）。会构筑的机器人 `builder` 在规则账额下不带账本卡就能通关 99%：平衡目标是用较弱的机器人定下的，重新设计（v4）正在审阅中（[引擎](engine/README.zh-CN.md#模拟器与机器人)）。

## 性能与成本

在真实浏览器里用 `perf.cjs` 测量，同一台机器、同一套测试网环境，三轮优化前后对比：

| 指标 | 优化前 | 优化后 |
| --- | --- | --- |
| 首次加载（gzip） | 2556 KB，53 个请求 | 567 KB，13 个请求 |
| 登记了 Fiber 后空闲时，每分钟请求数 | 45 | 6 |
| 显示一个已连接钱包所需的 CKB RPC 请求 | 20 | 7 |

美术改存为索引色 PNG，字体裁到游戏实际显示的字符，钱包连接器和牌桌按需加载，没有东西在进行时后台轮询会放慢。完整数据：[优化后](reports/perf.json)、[优化前](reports/perf-before.json)。怎么做的：[开发日志第十七篇](docs/devlog/2026-12-14-e.zh-CN.md)。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [client/](client/README.zh-CN.md) | 网站提供的游戏页面：美术组 4.6 版客户端（canvas、WebGL、配乐），中文、英文、日文，规则来自引擎；链上界面打包了 `game/src` 的链上代码 |
| [game/](game/README.zh-CN.md) | 此前的页面（React、PixiJS、GSAP、Howler），以及 4.6 版复用的钱包、交易与 Fiber 代码（`src/chain/` 和 `src/game.ts`） |
| [engine/](engine/README.zh-CN.md) | Rust 规则引擎、WebAssembly 封装、数值模拟器 |
| [contracts/](contracts/README.zh-CN.md) | `embers-run`、`embers-mint`、`embers-sponsor`、`embers-duel`、`embers-result`、`embers-offer` 及其 CKB-VM 测试 |
| [art/](art/README.zh-CN.md) | 162 个精灵图，按世界观的 12 色调色板用代码绘制 |
| [scripts/chain/](scripts/chain/) | 测试网部署与端到端脚本 |
| [operator/](operator/) | 运营方 API（Fiber 赏金、卡牌市场公告板、商店）和 LSP 启动程序（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md)） |
| [scripts/fiber/](scripts/fiber/) | 连测试网的本地 Fiber 节点，供测试和演示；发行游戏币和外观；视频拼接脚本和原理动画 |
| [packs/](packs/) | 游戏包：数据形式的余烬规则、文字和卡牌，以及示例《灯市夜话》（[docs/FRAMEWORK.zh-CN.md](docs/FRAMEWORK.zh-CN.md)） |
| [scripts/ckbfs/](scripts/ckbfs/) | 把网站按文件增量发布到 CKBFS，并读回校验（[docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md)） |
| [docs/](docs/) | [规则](docs/RULES.zh-CN.md)、[产品需求](docs/PRD.zh-CN.md)、[开发日志](docs/devlog/) |
| [DEPLOY.zh-CN.md](DEPLOY.zh-CN.md) | 完整部署说明，写给 AI Agent |
| [SECURITY.zh-CN.md](SECURITY.zh-CN.md) | 信任模型、已知限制、依赖审计 |
| `server/`、`web/`、[docs/archive/](docs/archive/chest-hunt.zh-CN.md) | 本仓库第一阶段《宝箱猎人》，用 Fiber 验证了 claim cell 机制 |

**构建游戏页面**用 [Bun](https://bun.sh)：`cd game && npm ci && cd ../client && bun install && bun build.mjs --web`（再用静态服务器打开 `client/web/`）；`bun run test` 运行它的 QA 脚本（[详情](client/README.zh-CN.md)）。

**只调此前的界面**只需要 Node：`cd game && npm ci && npm run dev`。`npm run dev:mock` 会模拟钱包和链，所有界面都能离线调（[详情](game/README.zh-CN.md#调试界面)）。

**用它做你自己的游戏。** 规则（数值，以及用一套小词汇写成的每张卡的作用）、三种语言的文字、美术和音乐都是数据，即 [packs/](packs/) 下的一个游戏包。`node packs/build.mjs <name>` 会把游戏包构建成引擎、用机器人跑一遍规则，再构建页面；[packs/lantern](packs/lantern) 是只用约 100 行 JSON 做成的完整示例。指南：[docs/FRAMEWORK.zh-CN.md](docs/FRAMEWORK.zh-CN.md)。

**给像素版客户端换皮**（`game/`）（名称、风味文字、美术、音效）不必碰规则：[docs/RESKIN.zh-CN.md](docs/RESKIN.zh-CN.md)。

## 限制

- **只在测试网。** 赞助池每个地址只能领一次，但不是每人一次：新建地址不花钱，开很多钱包就能领很多次。测试网上没问题；上主网需要在链下核验身份，并调小赞助额。
- **单人局的种子可以被搜索。** 玩家可以在结束前离线反复重放单人局的公开种子：结果仍然完全由磁带决定，但可以找到最优打法。对决里双方同一个种子、同样的时间，搜索是公平的。
- **JoyID 弹窗需要人工测试。** 它会拒绝自动化（虚拟）passkey。链上的 JoyID lock 已自动测试，并接受游戏的交易。
- **运营方和 LSP 在同一台服务器上。** 线上网站的 Fiber 功能（赏金、经 Fiber 的卡牌交易、商店经 Fiber 出售）用的是项目自己在测试网上的运营方：运营方 API 和它的 Fiber 节点在 `operator.war.md`，LSP 在 `lsp.war.md`，同在一台服务器上。正式环境里 LSP 应当是独立的流动性提供方（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#部署形态独立的-lsp)）。经 Fiber 付款需要玩家自己的 Fiber 节点，与 LSP 有 EMB 通道，并允许页面访问（CORS）；没有节点时，赏金和货款改在 L1 上到账（B 路）。
- **卡面美术只有英文。** 卡名和说明在悬停提示里有中文，游戏其他部分都是中英双语。

## 致谢

原创游戏：世界观来自《余烬账本》（Cinder Ledger）设定文档；规则、卡牌、数值和美术都是为本项目原创。玩法类型（扑克牌型 + 筹码 × 倍率）仅作参考。claim cell 来自 [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell)。像素字体是[缝合像素字体](https://github.com/TakWolf/fusion-pixel-font)（SIL OFL 1.1）。钱包连接器是 [CCC](https://github.com/ckb-devrel/ccc)。

## 许可证

[Apache 2.0](LICENSE)
