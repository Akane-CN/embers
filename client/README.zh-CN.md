# Embers 4.6 · 游戏页面

[English](README.md)

美术组 4.6 版的客户端（界面、卡面、光影、动画和音乐），接入本仓库：规则来自引擎，链上界面使用和项目其余部分相同的钱包、交易和 CKBFS 代码。

## 构建与测试

在本目录用 [Bun](https://bun.sh) 运行。

- `bun build.mjs --web`：生成网页版到 `web/`（通过 HTTP 打开 `web/index.html`；`play.html` 是同一页面）。
- `bun build.mjs`：生成 `output/Embers-V4.6.html`，所有内容内联的单个文件，可离线运行。
- 先 `bun install`，再 `bun run test`：构建离线页面并运行三个 QA 脚本（`qa/fan.mjs` 手牌扇形，`qa/smoke.mjs` 操作、存档、重放和拍卖行，`qa/scenes.mjs` 各场景的配乐）。脚本在内存中运行真实引擎，不连接钱包，也不读取个人存档。场景测试用的残卷（`qa/cases.json`）由仓库的机器人录制：在 `../engine` 运行 `cargo run --release -p embers-sim --example qa_case`（规则改动后重新录制）。
- `bun preview.mjs`：用游戏的配乐和淡化曲线生成 `output/Embers-Transitions.mp3`（需要 FFmpeg）。

## 各部分的来源

| 部分 | 来源 |
|---|---|
| 规则 | `engine/bridge.wasm`，即 [`../engine`](../engine/crates/embers-bridge) 中的 `embers-bridge` crate，由 `embers-core` 编译。本地重新运行 `cargo build -p embers-bridge --release --target wasm32-unknown-unknown` 后，下次构建会替换已提交的副本。 |
| 游戏包 | 页面由游戏包构建（[docs/FRAMEWORK.zh-CN.md](../docs/FRAMEWORK.zh-CN.md)），默认是 `../packs/embers`（用 `PACK=` 指定别的）。游戏包提供：规则数值；卡牌和对局上的文字（`client/content.json`）；日文和各种覆盖（`client/strings.json`）；52 张牌（`client/cards.json`）；叠加在 `assets/`、`audio/` 之上的图片和音乐。`pack.mjs` 负责读取游戏包；`qa/pack-check.mjs` 逐个核对卡牌说明里的数字与规则是否一致。 |
| 文案 | 界面措辞是代码里的所有 `t(…)`；卡牌和对局上的文字来自游戏包。 |
| 图像、音效、配乐 | `assets/`、`audio/`（见 `credits.txt`）。 |
| 钱包、交易、Fiber | [`../game/src`](../game/src)：`chain/*.ts` 和对局控制器 `game.ts`，由 `chain/index.ts` 打包到 `web/chain/`（需要先在 `../game` 运行 `npm ci`）。 |
| CKBFS 镜像加载页 | [`../game/public/ckbfs`](../game/public/ckbfs)，复制到 `web/ckbfs/`。 |
| 日文 | 游戏包的 `client/strings.json`（`ja`），以英文文本为键；缺少词条时 `qa/lang.mjs` 会失败。 |
| 全部文案 | `node qa/copy-export.mjs ../docs/copy` 把玩家能看到的全部文字（游戏、契页、诅咒、卡牌标题、配乐、卡面套装、官网、链上加载页）按编号导出为一份中英日对照的纯文本 `docs/copy/embers-copy.txt`，供润色；`embers-copy.map.json` 记录每个编号在哪个文件。`node qa/copy-import.mjs 改好的.txt` 把润色稿写回源码：按编号对照它所据的那份已提交导出稿（编号随文字顺序而定，所以先导入再重新导出）；改动了数字的条目会被拒绝（`--allow 编号,…` 可放行指定条目里不属于规则的数字，比如句中的文件数）。日文以英文为键；游戏包 `strings.json` 里的 `"English@中文"` 可让某一处有自己的日文。卡牌文字、日文和卡牌标题写入游戏包（`PACK=`，默认 `packs/embers`）。 |

同一张牌桌跑两套规则：带扩展的 v4（长夜契约），以及已部署的 v0.3 规则，也就是对局合约校验的规则。开局数据中利率字节的第 7 位选择 v0.3（见 bridge 的注释）。

## 模式

| 主厅入口 | 玩的是什么 |
|---|---|
| 长夜契约 | 带扩展的 v4 规则，五个难度、五种起手秘卷、每日同局。本地。 |
| 经典快局、圣物配置、新手教学 | 已部署的 v0.3 规则，同一张牌桌。本地。 |
| 朝圣 · CKB | CKB 测试网上的一局：钱包签名创建对局 Cell，区块给出种子，牌桌打这一局，结束后把结果记上链并领取。 |
| 神选试炼 · PvP | L1 上的对决：发起、接受、打同一个种子、承诺、揭示、结算。 |
| 圣物匣、奖励、CKBFS | 持有的本命契页与运营方交易所，可在 L1 上买，也可从玩家自己的节点经 Fiber 买（节点在钱包页设置）；已记录的对局、委托奖励与 Fiber 赏金；CKBFS 镜像。 |

4.6 自带的经典牌桌（`src/engine.js`、`src/salon.js` 及 `src/views.js` 中的界面）用的是另一套自定规则；所有模式都改用引擎规则后，主厅不再进入它。

## 链上

`src/pilgrim.js` 用 4.6 的面板和按钮绘制链上界面，并调用 `chain/index.ts`；页面在第一次打开链上界面时才导入它（或在启动后导入，以恢复之前连接过的钱包）。这个模块只转发给此前页面的代码：

- 钱包用 CCC 的连接器（支持的所有钱包、同一份保存的连接），签名器照旧交给 `chain.ts`；
- 链上对局由 `game.ts` 开局、记录和领取（`newChainRun`、`submitRecord`）；牌桌把每一步同步到控制器的引擎里，由它保存合约将要重放的残卷，两边的最终状态哈希一致才会记录；
- 奖励、交易所和对决也是 `game.ts` 的函数，每笔交易的进度画在页面上方。

`VITE_MOCK_CHAIN=1 bun build.mjs --web` 构建模拟链版本（不联网），与此前页面的浏览器测试相同；`VITE_OPERATOR_URL` 开启运营方的交易所和 Fiber 赏金。

`VITE_TEST_HOOKS=1` 构建测试页面，用于在真实测试网上自动跑流程：`embersChain.test.useJoyIdKey(pem)` 用一把 P-256 测试密钥以 JoyID 地址签名（按 JoyID 的 witness 格式写 WebAuthn 断言；它不打开、也不冒充 JoyID 的弹窗），`embersChain.test.useKey(hex)` 用 secp256k1 密钥签名。其他所有构建都把这段代码换成空壳。`engine/crates/embers-sim` 里的 `embers-autoplay` 用 builder 机器人打一局的开局并输出每一步，脚本可以照着在页面上逐步点下去。

## 卡面套装

套装 0（灰烬圣堂）人人都有；套装 1–4 是 CKB 上的外观 8–11（`game/src/cosmetics.ts`），由运营方商店以 EMB 出售，页面用钉死的代币类型从钱包读取持有情况。每套卡面默认都是视差全息材质。活动时可用 `EMBERS_UNLOCK_SKINS=1 bun build.mjs --web` 解锁全部套装。

## 语言

中文和英文是 4.6 写的；日文在游戏包的 `client/strings.json`，以英文为键。语言按钮依次切换 中文 → EN → 日本語。链上代码自身的提示只有中英文；日文界面下按英文查词条，没有词条的提示显示英文。

## 加载

网页版不提前加载用不到的文件：

- 页面只带一个很小的启动脚本；卡面渲染（`stage/cards.*.js`）和游戏本体（`stage/game.*.js`）与它并行加载。
- 每张图、每个音效和引擎都是单独的文件，以内容命名。主厅的 15 张图到齐后即揭幕；卡面、契页图集、卡面套装在场景第一次绘制时才请求，到达后立即显示（`src/assets.js`）。规则引擎在第一次打开牌桌时请求。
- 配乐按场景准备（`src/soundtrack.js`）。

`assets.want(keys)` 是提前请求一组文件的唯一入口；何时调用（例如由 CKBFS 加载页决定）交给负责托管站点的人。

## 场景与配乐

| 游戏状态 | 配乐 | 切换时机 |
| --- | --- | --- |
| 主厅、配置、契页图鉴 | 12A《空王座》 | 首次播放淡入 0.82 秒；返回主厅时 2.55 秒交叉淡化 |
| 长夜契约、经典快局、教学、挑战 | 12D《焚冠之战》 | 从主厅开始战斗时对齐下一拍，约 2.14 秒 |
| 终局、通关、失败、封卷、结算 | 12E《余烬挽歌》 | 最后一手计分动画结束后，约 3.21 秒 |

拍卖行保留战斗配乐，音量降到 67%；卡面工坊降到 58%。切到后台会暂停，回来后从原进度继续。12D 播放到约 68.571 秒时循环回约 8.571 秒，长时间战斗不会陷入停顿。

## 版权与署名

见 `credits.txt`、`engine/LICENSE`、`lib/three-LICENSE.txt` 和构建页面底部。对外发布时请保留原曲与合唱采样署名。
