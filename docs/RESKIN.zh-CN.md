[English](RESKIN.md) | 中文

# 为《余烬》换皮

《余烬》把**东西叫什么、长什么样**和**东西做什么**分开存放。文案作者可以给每张卡改名、加风味文字、换美术和音效，而不碰任何规则；设计者可以改规则，而不必重写一行规则文字。这份文档写给这两类人。

## 什么是皮肤

皮肤是 [`game/src/skin/`](../game/src/skin/) 里的一个 JSON 文件。换皮会改的东西都在里面，改规则会动的东西一样也不在：

- 页卡（账本卡和借页）、印封、秘术、讨债人和首领的中英文名称，以及页卡可选的风味文字；
- 稀有度、花色、人头牌（侍从、主教、君主、原火）和牌型的叫法，以及花色的颜色；
- 规则文字里用到的词：筹码、倍率、余烬、燃烧、讨债；
- 三夜的名称；
- 秘术的说明（秘术是写在代码里的动作，不是数据，所以说明暂时仍由人手写）；
- 每个精灵图（卡牌、牌面、印封、讨债人）在图集里的键名，以及每个音效事件对应的声音文件。

皮肤里没有任何规则数字：没有筹码、倍率、价格、稀有度，也没有触发条件。这些都来自引擎。

## 改什么，去哪里改

| 想改 | 去改 |
| --- | --- |
| 卡牌、印封、讨债人、首领、秘术的名称；风味文字 | 皮肤：`pages`、`seals`、`collectors`、`arcana` |
| 花色名称和颜色、人头牌名称、牌型名称、稀有度名称、三夜名称 | 皮肤：`suits`、`ranks`、`hands`、`rarities`、`nights` |
| 规则文字里的用词（筹码、倍率、余烬……） | 皮肤：`terms` |
| 卡牌用哪张图 | 皮肤：`sprite` / `art`（图集键名）、`cardArt`（牌面键名模板） |
| 图本身 | `art/`（用代码绘制），之后 `cd game && npm run sync`（[art/README](../art/README.zh-CN.md)） |
| 播放哪个音效 | 皮肤：`sounds`（`game/public/` 下的文件） |
| 按钮、HUD、菜单、错误提示 | `game/src/i18n.ts`（这是界面文字，不属于皮肤） |
| 外观道具的名称 | `game/src/cosmetics.ts`（与运营方商店共用） |
| 规则、数字、价格、稀有度、新卡 | 不在皮肤里，见[哪些要改规则](#哪些要改规则) |

`game/src/content.ts` 把皮肤和生成的规则文字拼在一起，并保留界面其他部分读取的名字（`PAGES`、`SEALS`、`SUIT_NAMES`、`HAND_TYPES`、`COLLECTORS` 等）。这个文件不需要改。

## 规则文字是怎么生成的

引擎用一套很小的词汇把每张页卡、每种印封、每位首领写成数据（[`defs.rs`](../engine/crates/embers-core/src/defs.rs)）：**何时**生效（每张计分牌一次，或每次出牌一次），**是否**生效（花色、点数、牌型、打出的张数），以及**做什么**（+筹码、+倍率、×倍率）；数值还可以随对局增长（每次燃烧、每弃一张牌、每剩一次弃牌、每持有一枚余烬）。`npm run sync` 会用本地工具 `embers-defs`（`cargo run -p embers-wasm --bin embers-defs`）把这些数据以 JSON 写入 `game/src/generated/defs.json`，格式写在 [`embers-wasm/src/lib.rs`](../engine/crates/embers-wasm/src/lib.rs) 中 `defs_json` 上方的注释里。页面自己用的 WebAssembly 不带这份数据，所以玩家下载的引擎保持小巧；文件过期时，`cargo test -p embers-wasm` 会失败。没有 Rust 工具链时，直接使用仓库里已提交的文件。

[`game/src/ruletext.ts`](../game/src/ruletext.ts) 为词汇里的每个词准备了一个英文模板和一个中文模板，再用皮肤里的名称拼出每条规则：

| 数据 | 英文 | 中文 |
| --- | --- | --- |
| 每张计分牌，花色为齿，+16 筹码 | Each scoring Cog card: +16 Chips | 每张计分的「齿」牌：+16 筹码 |
| 每次出牌，本场每弃一张牌 +2 筹码 | +2 Chips per card discarded this fight | 本场每弃 1 张牌 +2 筹码 |
| 牌型为顺子、同印或同印顺时 +12 倍率，否则 +1 倍率 | Straight, Flush or Straight flush: +12 Mult; any other hand: +1 Mult | 顺子、同印或同印顺：+12 倍率；其他牌型：+1 倍率 |
| ×2 倍率，维持费 2 | ×2 Mult; pay 2 Embers at the start of every fight | ×2 倍率；每场讨债开始时支付 2 余烬 |
| 玻璃印：×1.5 倍率，1/4 概率碎裂 | Glass Seal: ×1.5 Mult when scored; 1 in 4 chance to shatter after the play | 玻璃印：计分时 ×1.5 倍率；出牌后有 1/4 概率碎裂 |
| 首领：「碑」牌不计筹码 | Stone cards score 0 Chips of their own | 「碑」牌本身的筹码记为 0 |

**为什么生成，而不是手写：**手写的规则文字迟早会和规则对不上。设计者把黄铜齿轮从 +16 筹码改成 +18，就得找出每一处手写的「+16」（两种语言，再乘以每套皮肤）逐一改掉，漏掉一处，玩家看到的就是错的规则。生成的文字随规则一起变：引擎一重新编译，每种语言、每套皮肤里的数字就都对了。游戏里显示的数字，和链上验证的数字始终是同一份。

**某张卡的生成文字读起来不够好时**，皮肤可以用 `rules` 为这张卡单独措辞：

```json
"L5": { "name": { "en": "Echo Relay", "zh": "回声中继" },
        "rules": { "en": "The first scoring card fires 1 extra time", "zh": "第一张计分牌额外启动 1 次" } }
```

此时皮肤检查（`validateSkin`，由 `game/tests/skin.test.ts` 对每套皮肤运行）要求：每种语言的措辞都写出这张卡数据里的每个数字，并且不出现其他数字。以后规则一改，测试就会失败，直到措辞跟着改好为止。

## 新增一套皮肤

1. 新建 `game/src/skin/<名称>.json`，开头写 `"extends": "default"`，只写要改的部分：对象逐个键合并，其他值（字符串，或者 `nights` 这样的列表）整个替换。
2. 运行：`cd game && VITE_SKIN=<名称> npm run dev`（或 `VITE_SKIN=<名称> npm run build`）。不设 `VITE_SKIN` 时使用 `default`。
3. 检查：`npx vitest run tests/skin.test.ts` 会校验目录里的每套皮肤（两种语言的名称都在、颜色合法、图集键名存在、声音文件存在、自行措辞的规则数字正确）。
4. 如果用到了游戏里还没出现过的字（比如新的中文名称），重新生成字体并提交输出：`python3 scripts/subset-font.py`（需要 `pip install fonttools brotli`）；在这之前 `tests/font.test.ts` 会失败。

皮肤从不影响磁带：在一套皮肤下打出的对局，换到任何其他皮肤下、或者在链上，都能照样验证。

### 示例

[`game/src/skin/example-renamed.json`](../game/src/skin/example-renamed.json) 用寥寥几行把世界观换成了一艘废弃飞船：

```json
{
  "extends": "default",
  "name": { "en": "Embers: Derelict (example)", "zh": "余烬：废船（示例）" },
  "suits": {
    "cog": { "name": { "en": "Servo", "zh": "伺服" }, "color": "#8FA3B8" },
    "candle": { "name": { "en": "Plasma", "zh": "等离子" } }
  },
  "pages": {
    "L2": { "name": { "en": "Servo Coupling", "zh": "伺服联轴器" },
            "flavour": { "en": "It still turns, long after the ship stopped.", "zh": "飞船停转多年，它仍在转。" } }
  },
  "collectors": { "warden0": { "name": { "en": "The Beacon Mind", "zh": "灯塔主脑" } } }
}
```

用 `VITE_SKIN=example-renamed` 运行后，黄铜齿轮变成了伺服联轴器，规则写作「每张计分的「伺服」牌：+16 筹码」/ "Each scoring Servo card: +16 Chips"，而我们一行规则文字都没写：花色的新名字自动进入了生成的文字。灯塔执事的规则也随之变成 "Alloy cards score 0 Chips of their own"。没列出的部分（其他卡牌、牌型、美术、音效）都沿用 `default`。

## 哪些要改规则

凡是改变对局里发生什么的，都是规则改动，要在引擎里改，而不是在皮肤里改：数字（筹码、倍率、价格、维持费）、触发条件、卡牌的稀有度、新的卡牌、印封或首领。页卡、印封和首领都是 [`engine/crates/embers-core/src/defs.rs`](../engine/crates/embers-core/src/defs.rs) 里的数据；文件开头解释了这套词汇，[engine/README](../engine/README.zh-CN.md) 介绍如何测试和模拟改动。改完之后：

```bash
cd engine && cargo test --release -p embers-core
cargo build -p embers-wasm --release --target wasm32-unknown-unknown
cd ../game && npm run sync      # 复制引擎，并重写 src/generated/defs.json
npx vitest run                  # 规则文字随之更新；自行措辞的皮肤会被检查
```

把 `public/embers.wasm` 和 `src/generated/defs.json` 一起提交。新卡需要在默认皮肤（以及任何不继承默认皮肤的皮肤）里有名称和精灵图，缺什么皮肤测试会列出来。如果给词汇加了新词（新的条件、效果或增长方式），还要在 `ruletext.ts` 里为它加一个模板；皮肤测试遇到不认识的类型会失败。

链上用同一个引擎重放对局，所以规则改动就是一个新的规则版本：旧规则下录制的磁带在新规则下不再能通过验证，内嵌引擎的链上脚本也要重新编译、重新部署（[contracts/README](../contracts/README.zh-CN.md)、[DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md)）。换皮则完全不需要这些。
