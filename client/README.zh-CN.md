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
| 文案 | V4.6 的措辞（`src/folio.js` 和所有 `t(…)`），其中每个数字以仓库为准（`embers-core/src/defs.rs`）。 |
| 图像、音效、配乐 | `assets/`、`audio/`（见 `credits.txt`）。 |
| CKBFS 镜像加载页 | [`../game/public/ckbfs`](../game/public/ckbfs)，复制到 `web/ckbfs/`。 |

同一张牌桌跑两套规则：带扩展的 v4（长夜契约），以及已部署的 v0.3 规则，也就是对局合约校验的规则。开局数据中利率字节的第 7 位选择 v0.3（见 bridge 的注释）。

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
