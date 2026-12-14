[English](README.md) | 中文

# 美术：像素即代码

每一张精灵图都由代码绘制，颜色锁定在《余烬账本》GDD 的 12 色色板（[palette.json](palette.json)）：像素级精确的图元、不做抗锯齿，渐变用 4×4 Bayer 抖动，1 像素描边，外加手写的 5×7 像素字体。图可以随时重新生成，在 git 里审阅，一行一行地修改。

## 命令

```bash
npx tsx art/tools/build-assets.ts   # 所有素材，1 倍 PNG，输出到 out/assets/<分组>/
npx tsx art/tools/pack.ts           # out/atlas.png + out/atlas.json（PixiJS spritesheet 格式），不含背景
npx tsx art/tools/contact-sheet.ts  # out/contact-sheet@2x.png，按分组带标签排版，用于审阅
npx tsx art/tools/style-sample.ts   # 已确认的风格样张（out/scene-mock@3x.png、out/asset-sheet@2x.png）
npx tsx art/tools/reindex.ts        # 把 out/atlas.png 和各张背景改写成索引色 PNG（针对以前写出的文件）
```

先运行 `build-assets.ts`，再运行 `pack.ts` 和 `contact-sheet.ts`；后两者会重新读取 PNG，遇到色板以外的颜色直接报错。

所有 PNG 都写成索引色 PNG（`tools/raster.ts` 的 `savePng`，经由 `indexedPng`）。美术一共 13 种颜色，即色板的 12 色加透明，所以每个像素占 4 位而不是 32 位：同样的图，字节数只剩一小部分（图集从约 1 MB 降到约 55 KB）。在这之前写出的 PNG 用 `reindex.ts` 转换，它会逐像素核对每个文件。

## 源文件

| 文件 | 内容 |
| --- | --- |
| `tools/raster.ts` | 索引色画布、图元、`glow`、`spriteMap`、5×7 字体、PNG 导出（索引色：`indexedPng`、`reindexPng`）与读取 |
| `tools/assets.ts` | 花色、扑克牌、牌背、账本卡框与 L1 插画、灯塔执事、煤烟之都、面板、按钮、页位 |
| `tools/courts.ts` | 侍从、主教、国王肖像（只画一次，按花色换色） |
| `tools/ledger-art.ts` | L2–L6 的 64×64 插画，镜面与空名契约标记 |
| `tools/icons.ts` | HUD 图标、印封、借页与秘术图标 |
| `tools/figures.ts` | 小讨债人、大讨债人、黄铜议员、午夜巡察官 |
| `tools/scenes.ts` | 第 1–3 夜、午夜拍卖会、标题画面背景 |
| `tools/ui.ts`、`tools/fx.ts`、`tools/logo.ts` | UI 部件、特效帧、标志 |
| `tools/build-assets.ts`、`tools/pack.ts`、`tools/contact-sheet.ts` | 导出、图集、审阅总览 |
| `tools/reindex.ts` | 把 `out/atlas.png` 和各张背景改写成索引色 PNG，逐像素核对；只有 `savePng` 开始写索引色 PNG 之前写出的文件才需要它 |

## 素材（`out/assets/`，162 张 1 倍 PNG）

| 分组 | 数量 | 内容 |
| --- | --- | --- |
| `cards/` | 57 | 52 张牌面 96×144，命名 `<花色>-<点数>`（花色 `star cog candle stone`，点数 `2`–`10`、`page bishop king origin`）；`back` 牌背；`seal-ember/copper/glass/wax`：叠加在牌面上的透明 96×144 印封层 |
| `ledger/` | 12 | `l1`–`l6`：64×64 插画（`-art`）与完整的 96×144 账本卡 |
| `pages/` | 8 | 借页 32×32 图标 `b1`–`b8` |
| `arcana/` | 6 | 秘术 32×32 图标 `a1`–`a6`，圆形徽章底 |
| `collectors/` | 2 | `minor-collector`、`major-collector`，96×96 |
| `wardens/` | 3 | `lighthouse-deacon`、`brass-councillor`、`midnight-inspector`，128×128 |
| `backgrounds/` | 5 | 640×360：`night-1`（黄昏）、`night-2`（雨夜）、`night-3`（深夜）、`auction`（拍卖会）、`title`（天空左侧留给标志） |
| `ui/` | 23 | `panel-9slice`（24×24，角 8px）、面板示例、`button-<stoke/play/discard/blank>-<normal/pressed/disabled>`（84×20）、`slot-empty`/`slot-filled`（70×70，插画放在 3,3）、`box-chips`/`box-mult`（58×26）、`tooltip-9slice`（16×16，角 5px）、`tooltip-pointer`、`tooltip-example` |
| `icons/` | 26 | `embers debt hands discards due settlement seal-*`，各有 `-16` 与 `-13`；`suit-*-13`；`covenant-mirror-13`、`covenant-nameless-13` |
| `fx/` | 16 | `ember-0..3`（8×8）、`smoke-0..3`（32×32）、`glow-orange/gold-32/64`、`flame-0..3`（16×24） |
| `logo/` | 4 | `embers`（14px 字母）、`yu` 余、`jin` 烬（24×24 字形，含阴影 28×28）、`yujin` |

图集的键名为 `<分组>/<文件>.png`；`atlas.json` 还列出了 `ember`、`smoke`、`flame` 三段动画。

这里不画的：正文中文（游戏里用 OFL 许可的像素字体），以及动态效果（光晕、烟雾、CRT、屏幕震动），这些由 PixiJS 的 Shader 和粒子配合上面的帧实现。
