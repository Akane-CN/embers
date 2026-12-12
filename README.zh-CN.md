[English](README.md) | 中文

# 余烬 · Embers

**一款像素风卡牌构筑游戏，每一局都在 CKB 上验证。** 你用扑克牌型应付三夜九位讨债人；余烬既是你的生命，也是你的钱。一局结束时，记录全部操作的磁带会在链上被重放：用的正是你在浏览器里玩的那份 Rust 引擎。奖励则由一个没有任何人持有私钥的脚本铸出。

**试玩：** https://akane-cn.github.io/embers/ （CKB 测试网；没有 CKB 的钱包可以先领新手赞助）

**或者从链上加载：** https://akane-cn.github.io/embers/ckbfs/ 从测试网上的一个 CKBFS 文件读出整个网站（[原理](docs/CKBFS.zh-CN.md)）

**让 Agent 部署一套自己的：** 把这一行粘贴给你的编程 Agent：

```text
Deploy Embers (on-chain scripts and the game site) on the CKB testnet by following https://github.com/Akane-CN/embers/blob/main/DEPLOY.md
```

![讨债牌桌](docs/devlog/img/2026-12-10-e-fight.png)

## 它为什么是一个 CKB 游戏

- **一份引擎，两个目标。** 规则是一个 `no_std` 的 Rust crate。编译成 WebAssembly（112 KB）在浏览器里跑游戏；编译成 RISC-V 在 `embers-run` 脚本里、在 CKB-VM 中运行。浏览器和链对同一局不可能有分歧。
- **种子由链决定。** 开局时创建一个对局 Cell，种子 = 提交它的区块哈希 + 它的 out point，所以谁都没法挑选牌序，游戏方也不行。委托（无债通关能拿到的卡）也由同一个种子抽出。
- **结果靠重放，而不是靠信任。** 结束一局时，磁带（约 200 字节）放进 witness。脚本先检查磁带属于这个对局 Cell，再重放每一个操作，结果 Cell 必须与重放结果逐字节一致才被接受。一整局约 100 万 cycles。
- **卡牌是谁都印不出来的代币。** 每种账本卡和灰烬碎片都是 xUDT 代币，唯一的铸币方是 `embers-mint`。这是一个 lock，任何人不用签名就能动用它，但只能铸出同一笔交易里销毁的结果 Cell 应得的数量，并且只能发给对应的玩家。开局时也只能带钱包里真正持有的卡。
- **每局只签一次名。** 记录一局时，结果 Cell 放在 `embers-result` 下。这个 lock 不需要签名，但 Cell 里的 CKB 只能回到它的玩家手里；应得奖励的结果，也只能和铸出这份奖励的铸币 Cell 一起被花掉。记录之后页面会自动领取奖励，无需签名，所以玩家只签一次。
- **押卡对决，在 L1 上。** 用 `embers-duel`，两位玩家可以在同一个种子上押账本卡。双方先提交磁带的哈希，再揭示；脚本重放两盘磁带，赢家拿走双方押注。没看到的磁带抄不了，种子也改不了。
- **新玩家不需要 CKB。** 任何页面都能用 `embers-sponsor` 把赞助方的一个池子 Cell 变成一个 claim cell，付给新玩家 1,000 测试网 CKB。这个 claim cell 是 fiber-claim-cell 的 async-claim-lock：只能付给玩家，过期后只能退回赞助方，手续费从自身扣。全程不需要签名，没人领也不会丢。
- **奖励走 Fiber，L1 兜底。** 除了卡，记上链的一局还能得到运营方 Fiber 节点付的一笔赏金，币种是运营方自己发行的游戏币 EMB（一种 xUDT）。它经 LSP 转发，锁在玩家登记的支付哈希上。玩家的 Fiber 节点在线，就经通道几秒到账。其他人，哪怕没有节点、没有通道、没有 CKB，也能在 L1 免签名领取。没人领就退回运营方。LSP 始终拿不走这笔钱。钱一律用 EMB，不用 CKB：机器人刷赏金刷不走 CKB，玩家收钱也不需要 CKB（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md)；视频：[操作演示](reports/demo/embers-fiber-demo.mp4)、[原理](reports/demo/embers-fiber-explainer.mp4)、[EMB 赏金](reports/demo/embers-coin-demo.mp4)）。
- **卡牌交易，谁也不用信任。** 账本卡可以卖 EMB：卡在 L1 上锁给买家，买家经 Fiber 付款。卖家收到钱的那一刻，买家就拿到领卡的钥匙，领卡不用签名。任何一方中途停下，双方都原样拿回。运营方的市场只负责传话（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#卡牌交易卡锁在-l1钱走-fiber)；视频：[操作演示](reports/demo/embers-trade-demo.mp4)、[原理](reports/demo/embers-trade-explainer.mp4)）。
- **押 EMB 对决，赌注走 Fiber。** 双方各从自己的 Fiber 节点付押注；运营方用同一个引擎重放两盘磁带，经 LSP 付给赢家。不上 L1，不签名。押注交叉锁住：每份都锁在对手的支付哈希上，付款前页面先向 LSP 核实。所以运营方能判输赢，却拿不走押注：结算输家押注所需的原像，它只有先付给赢家才拿得到（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#押-emb-对决赌注走-fiber)；视频：[操作演示](reports/demo/embers-duel-demo.mp4)、[原理](reports/demo/embers-duel-explainer.mp4)）。
- **游玩不需要服务器。** 网站是纯静态的：直接连公共测试网 RPC，并通过 CCC 连接器连接玩家的钱包（JoyID、MetaMask、UniSat、OKX 等）。整个网站另有一份作为一个 CKBFS 文件存在测试网上，由一个 14 KB 的加载页读出、校验并运行（[docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md)）。

## 三分钟上手

1. 打开 https://akane-cn.github.io/embers/ ，点 **Connect wallet (testnet)**。
2. 点**开始一局**。黑色账本处于**链上**模式；钱包里不到约 700 CKB 时，点**领取新手赞助**：两笔交易，不用签名。
3. 点**链上开局**，签名一次。出块后用该区块的种子开局，委托随即显示。
4. 开始玩：选牌后**出牌**或**弃牌**；花余烬**燃烧**加倍率；每两场之间去午夜拍卖买东西。设置 → 动画速度 ×4 可以加快节奏；**菜单 → 放弃本局**会立即结束。
5. 在结算页点**记上链并领取**，签名一次。脚本重放你的磁带，页面随后自动领取奖励（无需签名），由铸币 lock 铸出。每一步都附测试网浏览器链接。

**对决：** 标题页 → **对决**。配置了运营方时默认是**押 EMB（Fiber）**：发起或接受，从自己的 Fiber 节点付押注，开打；承诺、揭示和付款都自动完成。**押卡（L1）**：押上自己的卡（并写明要对方押什么），或者接受别人的挑战；和对手打同一个种子，然后**提交承诺**、**揭示**、领取。

没有钱包？**离线练习**是同一个游戏，只是不联网。**磁带记录**可以回放并验证任何已完成的一局。

## 一局怎么流转

```mermaid
flowchart LR
  A["开局<br/>对局 Cell，玩家的 lock<br/>（检查持卡）"] --> B["种子<br/>区块哈希 + out point"]
  B --> C["在浏览器里玩<br/>Rust 引擎（WebAssembly）"]
  C --> D["结束<br/>磁带放进 witness → embers-run 重放<br/>→ 结果 Cell"]
  D --> E["领奖<br/>销毁结果 → embers-mint 铸出<br/>卡牌或碎片"]
  G["赞助池<br/>embers-sponsor"] -- "claim cell，无需签名" --> H["新玩家的钱包"]
  H --> A
  E -- "赢到的卡" --> F["押卡对决 · embers-duel<br/>押卡、同一个种子<br/>承诺 → 揭示（链上重放）→ 赢家拿走双方押注"]
```

## 测试网部署

| 脚本 | Code hash（`data2`） | 大小 |
| --- | --- | --- |
| `embers-run`（type） | `0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a` | 46,120 B |
| `embers-mint`（lock） | `0xc78c1ff741e4912cd1a3dc0e33ac788d5e42624700600b988916738564f171a3` | 26,320 B |
| `embers-sponsor`（lock） | `0x1289ce237f2f1a7a5467de2f46f835b3debdaa2fd63b1d1bcc16e55d3eb8d52a` | 17,592 B |
| `embers-duel`（type 和 lock） | `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5` | 60,344 B |
| `embers-result`（lock） | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | 4,912 B |

cell dep、代币 type hash、赞助池都在 [contracts/deployments/testnet.json](contracts/deployments/testnet.json)。证据（都可在测试网浏览器查看）：

| 内容 | 交易 |
| --- | --- |
| 一局通关，铸出它的 L1 卡；下一局带着这张 L1 开局 | [开局](https://testnet.explorer.nervos.org/transaction/0x5e55e8f866b110705490433e25c126d2e177833d64dad05ac7e2838e54bda2ee) · [结束](https://testnet.explorer.nervos.org/transaction/0x6c5a7b0ec5446758f4b875ab153e1cecbbf07a552d5baeb6c4c59b2c10447616) · [领奖](https://testnet.explorer.nervos.org/transaction/0x5ae5b6ef15454b1c8bb61f930ce90f746339752926fe304464a80a84bed8b65b) · [带 L1 开局](https://testnet.explorer.nervos.org/transaction/0xe46e5f034c941fb7123750df1a425fcc44636827f089609f6c30aba59d547246) |
| 0 CKB 的钱包：领赞助，再打一局拿奖励 | [赞助](https://testnet.explorer.nervos.org/transaction/0xa4f0164cff73b4e82bb24f328fdbe6f602a9fa4505f78bda2c883fe091e07778) · [领进钱包](https://testnet.explorer.nervos.org/transaction/0xdfe7f5a9ce763f26c832e7cf742a317f9ec743e1fd5e8d777f5782672289a02f) · [奖励](https://testnet.explorer.nervos.org/transaction/0x5bd0eb413298ebbc306ac07cc9cdf3a6c9ae447591caa1b0cb3842d6b26fa7e9) |
| 一场对决：A 押一张 L2，B 押 2 枚碎片，打同一个种子；脚本重放双方揭示的磁带，赢家拿走两份押注 | [发起](https://testnet.explorer.nervos.org/transaction/0xe2bc64e533a38fbdfcd32f47aaaf984c59a1aefe342af8a8a7303471a82a52de) · [接受](https://testnet.explorer.nervos.org/transaction/0xdec63a00d2ed48038ad8773c7b16bf16cef2e0c3719744507369f5bef407ab92) · [A 揭示](https://testnet.explorer.nervos.org/transaction/0x6dac7a57cf0c8d23aaf1867f21085b3acd696f97fb3fa29e3b823f180d83455c) · [B 揭示](https://testnet.explorer.nervos.org/transaction/0xd65e7e13a7c321191cc43504079a2fa47b0d015b41c9fe02191ba10580d0a10f) · [结算](https://testnet.explorer.nervos.org/transaction/0xf793aaf2db61b1d539caba5817406ad07d1b9cc60c36d21546f3e82486c81d5d) · [对决的各种结局](reports/chain-duel-paths.json) · [另一场 B 赢的](https://testnet.explorer.nervos.org/transaction/0x02e05afbc423b465ef930461afae18b0155e1f505b9effd61ea7235cdc345c14) |
| 整个网站（141 个文件，gzip 后 2.33 MB）作为一个 CKBFS 文件上链，逐字节读回一致 | [发布](https://testnet.explorer.nervos.org/transaction/0x55dd042e2e72e4b2903ca63f39c322ecd30b4b0f77d7b88f450be73113f4dc7c) · 10 笔追加 · [最后一笔追加](https://testnet.explorer.nervos.org/transaction/0x32b59b44f5794cdf69f6e5f4a175df8dc01fb3c44297801b51dd2ef11652cb23) · [记录](reports/ckbfs-mirror.json) |
| 经真实页面：一笔 EMB 赏金，以及用 EMB 卖出一张卡 | 赏金 B 路：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [免签名领到 856 EMB](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396) · 交易：[锁卡](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → [卖家收款](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → [买家领卡](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310) · [全部记录](docs/FIBER.zh-CN.md#测试网结果) |
| 两个页面经 Fiber 押 EMB 对决，各用自己的节点，没有签任何交易 | A 赢 500 EMB（A 的通道 +499.5，B 的 −500.5），种子区块 [23365828](https://testnet.explorer.nervos.org/block/23365828) · B 赢 300 EMB，种子区块 [23365842](https://testnet.explorer.nervos.org/block/23365842) · [记录](docs/FIBER.zh-CN.md#测试网结果) |
| CKB 赏金（改用 EMB 之前）的三种结局，经真实页面和真实 Fiber 节点 | A：[结果](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7)，经玩家通道到账 · B：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [免签名领取](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0) · C：[claim Cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [退回](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9) · [全部记录](reports/fiber-bounties.json) |
| 每局只签一次：结果 Cell 放在免签名的结果 lock 下，领取无需签名 | [记录（唯一的一次签名）](https://testnet.explorer.nervos.org/transaction/0x4638c5f7aaaff0ed2a3c755d7f9ed8a187e8361b2b688dacfa04dddb00b4d620) → [领取，没有任何 witness](https://testnet.explorer.nervos.org/transaction/0xbd7fe31cf878ca75d21f78e8db37f995a6ef0630cdead5f9d8a8ec4365ae6a97) · [记录](reports/one-signature.json) |
| JoyID lock 接受游戏的交易结构（签名在 witness 0，磁带在 witness 1） | [结束](https://testnet.explorer.nervos.org/transaction/0xe0fbf40bfb358a2b53165f3a4ff4eb49ca87648ae77fce04b74395925c571cff) |

节点也按预期拒绝了：伪造的结果（脚本错误码 14）、超额铸币（35）、带着不持有的卡开局（16）、冒名替对方承诺（63）、抄袭的磁带（71）、把押注付给输家的结算（73）。记录见 [reports/](reports/)。

## 测试

| 测试 | 数量 | 内容 |
| --- | --- | --- |
| 规则引擎（`engine/`） | 19 | 牌型、计分、余烬、磁带、Cell 布局、奖励、委托概率、对决布局与胜负 |
| CKB-VM 中的脚本（`contracts/tests`） | 34 | 开局、结束、领奖（签名与免签名）、赞助、对决各种被接受和被拒绝的情形，使用真实的 xUDT 和 claim lock 二进制 |
| 运营方（`operator/`） | 14 | 赏金规则、解码真实结果 Cell、每个结果只付一次、接收方绑定玩家 lock、确认数、每日上限、失败重试；对决裁判（用真实磁带）：押注交叉锁住、用赢家原像结算输家押注、别的种子或卡被拒、不揭示者输、平局和无人参与退款、重启后不重复付款 |
| 游戏（`game/`） | 10 | 通过 WebAssembly 接口完整打局（每盘磁带都验证通过）；对决 Cell 数据与胜负 |
| 浏览器，测试网 | 8 个脚本 | 两位玩家的对局；一位 0 CKB 的新玩家；两个钱包之间的对决；JoyID 弹窗测到被拦截为止；从 CKBFS 加载网站；Fiber 赏金的三种结局（CKB 与 EMB）；两个页面之间的一次卡牌交易；两个页面、两个节点之间经 Fiber 押 EMB 对决 |

数值平衡靠成千上万局模拟调出（`engine/crates/embers-sim`）：能力合格的机器人不带账本卡约 52% 通关，带三张约 78%，见 [RULES §15](docs/RULES.zh-CN.md)。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [game/](game/README.zh-CN.md) | 游戏：React、PixiJS、GSAP、Howler；钱包与链上代码在 `src/chain/` |
| [engine/](engine/README.zh-CN.md) | Rust 规则引擎、WebAssembly 封装、数值模拟器 |
| [contracts/](contracts/README.zh-CN.md) | `embers-run`、`embers-mint`、`embers-sponsor`、`embers-duel`、`embers-result` 及其 CKB-VM 测试 |
| [art/](art/README.zh-CN.md) | 162 个精灵图，按世界观的 12 色调色板用代码绘制 |
| [scripts/chain/](scripts/chain/) | 测试网部署与端到端脚本 |
| [operator/](operator/) | 运营方 API（Fiber 赏金、卡牌市场公告板、EMB 对决裁判）和 LSP 启动程序（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md)） |
| [scripts/fiber/](scripts/fiber/) | 连测试网的本地 Fiber 节点，供测试和演示；发行游戏币；视频拼接脚本和原理动画 |
| [scripts/ckbfs/](scripts/ckbfs/) | 把网站打包、发布为 CKBFS 文件并校验（[docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md)） |
| [docs/](docs/) | [规则](docs/RULES.zh-CN.md)、[产品需求](docs/PRD.zh-CN.md)、[开发日志](docs/devlog/) |
| [DEPLOY.zh-CN.md](DEPLOY.zh-CN.md) | 完整部署说明，写给 AI Agent |
| [SECURITY.zh-CN.md](SECURITY.zh-CN.md) | 信任模型、已知限制、依赖审计 |
| `server/`、`web/`、[docs/archive/](docs/archive/chest-hunt.zh-CN.md) | 本仓库第一阶段《宝箱猎人》，用 Fiber 验证了 claim cell 机制 |

**只调界面**只需要 Node：`cd game && npm ci && npm run dev`。`npm run dev:mock` 会模拟钱包和链，所有界面都能离线调（[详情](game/README.zh-CN.md#调试界面)）。

## 限制

- **只在测试网。** 赞助池没有每人限额；测试网上没问题，上主网需要加。
- **单人局的种子可以被搜索。** 玩家可以在结束前离线反复重放单人局的公开种子：结果仍然完全由磁带决定，但可以找到最优打法。对决里双方同一个种子、同样的时间，搜索是公平的。
- **JoyID 弹窗需要人工测试。** 它会拒绝自动化（虚拟）passkey。链上的 JoyID lock 已自动测试，并接受游戏的交易。
- **Fiber 功能还没有上线。** 赏金、卡牌交易和 EMB 对决都在测试网上跑通了，但 Fiber 节点是每次测试和每段视频临时启动的。运营方部署好服务后，线上网站才会显示它（[DEPLOY 第 7 步](DEPLOY.zh-CN.md#7-fiber-赏金可选)）。
- **卡面美术只有英文。** 卡名和说明在悬停提示里有中文，游戏其他部分都是中英双语。

## 致谢

原创游戏：世界观来自《余烬账本》（Cinder Ledger）设定文档；规则、卡牌、数值和美术都是为本项目原创。玩法类型（扑克牌型 + 筹码 × 倍率）仅作参考。claim cell 来自 [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell)。像素字体是[缝合像素字体](https://github.com/TakWolf/fusion-pixel-font)（SIL OFL 1.1）。钱包连接器是 [CCC](https://github.com/ckb-devrel/ccc)。

## 许可证

[Apache 2.0](LICENSE)
