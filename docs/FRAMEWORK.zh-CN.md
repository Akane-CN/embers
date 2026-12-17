[English](FRAMEWORK.md) | 中文

# 用余烬框架做一款游戏

余烬的结构让同类游戏（用扑克牌型应付不断上涨的目标，一种资源既是生命也是钱，在拍卖行买契页，每夜以守窗人收尾）只靠写**数据**就能做出来：数值、用一套小词汇写的机制、三种语言的文字、图片和音乐。这些数据合起来是一个**游戏包**，即 `packs/` 下的一个文件夹。引擎、页面、机器人和各种工具都读游戏包，代码不用改。

仓库里有两个游戏包：[`packs/embers`](../packs/embers) 是余烬本身；[`packs/lantern`](../packs/lantern) 是《灯市夜话》，一个在余烬之上做的小示例（第 8 节）。

## 1. 快速开始

```bash
cp -r packs/lantern packs/mygame          # 从示例出发，再改 pack.json 里的 "name" 和 "page"
```

```bash
node packs/build.mjs mygame --sim 200     # 规则 → 引擎，机器人跑每个档位，然后构建页面
```

页面在 `packs/mygame/dist/output/<file>.html`，一个文件，可离线游玩。加 `--web` 则构建托管用的网站（`packs/mygame/dist/web/`）。构建需要 Bun；游戏包有自己的规则时，还需要装了 `wasm32-unknown-unknown` 目标的 Rust。

## 2. 游戏包里有什么

| 文件 | 内容 |
| --- | --- |
| `pack.json` | `name`；`extends`：所基于的游戏包（可选）；`page`：页面的 `title`、简称 `short`、开场文字 `boot`、输出文件名 `file` |
| `rules/numbers.json` | 各规则集共用的数值、印记和守窗人（3.1 节） |
| `rules/v3.json` | 链上检查的规则集（余烬是 v0.3 规则，见 docs/RULES.zh-CN.md） |
| `rules/v4.json` | 长夜契约和练习模式的规则集 |
| `client/content.json` | 卡牌和对局上的文字（4.1 节） |
| `client/strings.json` | 按语言分的界面文字：日文、覆盖、术语替换（4.2 节） |
| `client/cards.json` | 52 张扑克牌：图片文件名、中文和日文标题 |
| `client/assets/` | 图片（`.webp`）和音效（`.wav`），替换 `client/assets/` 里同名的文件 |
| `client/audio/` | 替换 `client/audio/` 的音乐（`chapel`、`crown`、`vigil`、`march`、`pursuit`、`oath` 的 `.mp3`） |

**继承。** 写了 `"extends": "embers"` 的游戏包从余烬继承一切，只写不同的部分：对象逐键合并；对象覆盖在列表上（`{"7": …}`）时，替换或合并那几项；`rules/numbers.json` 逐键合并；`v3.json` 和 `v4.json` 里每个键替换余烬的同名键，但 `"pages"` 可以写成按契页 key 打补丁的对象（`{"B1": {"price": 4}}`；契页的 `clauses` 列表整体替换），`"numbers"` 则合并。没有的文件一律沿用余烬的。

## 3. 规则：数值与机制

`engine/crates/embers-pack` 检查规则（未知的键、拼错的名字、越界的数字都会报错，并指出文件、契页和字段），再把它们转成引擎的表（Rust）。余烬的表提交在 `engine/crates/embers-core/src/generated.rs`，CI 检查它与 `packs/embers/rules` 一致；其他游戏包的表放在 `packs/<name>/build/`，由 `packs/build.mjs` 据此构建它的引擎（通过环境变量 `EMBERS_RULES`）。

### 3.1 数值（`numbers.json`，或规则集里的 `"numbers"`）

| 键 | 余烬 | 含义 |
| --- | --- | --- |
| `start_embers` | 20 | 开局的余火 |
| `debt_limit` | 15 | 一次支付后最多能有多少烬痕 |
| `hands`、`discards` | 4、3 | 每场的出牌和弃牌次数 |
| `shortfall_steps` | 30 | 未达标结束时付 ⌈差额 × 此值 ÷ 账额⌉ |
| `hand_table` | … | 每种牌型：基础光值、基础倍率、每级光值、每级倍率 |
| `dues` | 300 … 8000 | 九场的账额 |
| `endless_growth` | [17, 10] | 第九场之后，每场账额 = 上一场 × 17 ÷ 10 |
| `clear_reward` | 3、3、5 | 过关奖励：小讨债人、大讨债人、守窗人 |
| `afterglow` | 1 | 每剩一次出牌的奖励 |
| `interest` | 每 10、至多 3 | 过关后的利息 |
| `stoke` | 费用 2、倍率 3、每手 3 次 | 添火：首次费用（之后每次 +1）、加的倍率、每手次数 |
| `rake` | 费用 3、每场 2 次 | 增弃 |
| `extra_hand` | 费用 5 | 续手（每场一次） |
| `reroll` | 费用 2 | 拍卖行首次刷新（之后每次 +1） |
| `debt_dues` | [[5, 110], [10, 125]] | 烬痕到这个数时，所有账额按此百分比 |
| `pollute_debt` | 10 | 烬痕到这个数时，开局手牌中一张失光 |
| `auction` | 普通 70、灵魂 3 | 契页从普通池抽取的概率（%）；出现灵魂碎晶的概率 |
| `arcana_prices`、`soul_price`、`pack_price` | … | 价格 |
| `editions` | … | 鎏金加的光值、虹箔加的倍率、彩绘的乘数、各自的加价和千分比概率 |
| `seals`、`wardens` | 5、3 | 每种印记、每位守窗人的作用 |

### 3.2 规则集（`v3.json`、`v4.json`）

包括：`version`（3 或 4，即槽位）；`features`（`editions`、`packs`、`soul`、`last_stand`、`rival`、`endless`）；`rates`（难度档位：`due_percent`、`discards`、`interest_div`、`stoke_surcharge`）；`decks`（起卷：`suits`、`min_rank`、`copies`、`sealed`、`due_percent`、`start_debt`、`start_embers`、`debt_limit`、`levels`、`fixed_levels`）；`ledger_due_percent`；以及 `pages`。

### 3.3 一张契页

```json
{
  "key": "B7", "name": "Firecracker String", "price": 8, "auction": "common",
  "clauses": [{"when": "Play", "if": {"CardsPlayed": 5}, "then": [{"Times": 150}]}]
}
```

每条 **clause** 说明：什么时候生效（`when`）；是否生效（`if`，默认 `Always`）；做什么（`then`，条件不成立时做 `else`）；每手至多几次（`limit`）。

| | 可用的词 |
| --- | --- |
| `when` | `ScoringCard`（每张计分牌）、`Play`（每手一次）、`Discard`（每张弃牌）、`FightCleared`、`FightStart`、`Held`（每张留在手里的牌）、`Reroll` |
| `if` | `Always`、`{"Suit": "Star"}`、`{"SuitIn": ["Star","Candle"]}`、`{"RankIn": ["Bishop","King", 7]}`、`Sealed`、`Unsealed`、`{"SuitSealed": s}`、`{"SuitUnsealed": s}`、`{"HandIn": ["TwoPair","FullHouse"]}`、`{"CardsPlayed": 5}`、`InDebt`、`FirstHand`、`LastHand`、`WardenFight` |
| `then` | `{"Chips": a}`、`{"Mult": a}`、`{"Times": 130}`（×1.3）、`{"TimesAmount": a}`、`{"GainEmbers": a}`、`{"BankMult": a}`（下一手）、`{"SealCard": "Brass"}`、`LevelPlayedHand`、`GainDiscard`、`{"Grow": 1}`（契页自己的计数） |
| 数量 `a` | 一个数字，或 `{"base": 1, "per": "StokesTotal", "num": 1, "den": 3}`，即 base + per × num ÷ den。`per` 可以是：`StokesTotal`、`DiscardedThisFight`、`DiscardsLeft`、`EmbersHeld`、`Debt`、`SealedInDeck`、`PlayedHandLevel`、`DistinctCovenants`、`OtherCovenantPages`、`Counter`、`DiscardedThisRun` |

契页还可以有：`retrigger`（`cards`、`times`）、`upkeep`、`stoke_bonus`、`mods`（`rake_cost`、`rake_limit`、`debt_limit`、`stoke_cost`、`page_slots`、`hand_levels`、`hands`）、`covenant` 和 `resonance`、`special`（`CopyRight`、`OverkillEmbers`、`Fragile`、`Savings`、`Sacrifice`、`RetriggerFirstHand`）、`hand_rules`（`FourCards`、`SuitPairs`、`AllScore`、`Gaps`）、`counter_start` 和 `burns_out`。拍卖相关的字段有：`price`；`auction`（`common`/`rare`）；`legendary`；`curse`，即被鸦面藏家拿走后的咒印：`{"Mute": cond}`、`{"Halve": cond}`、`{"DueUp": 10}`、`{"StokeTax": 1}`、`{"RakeTax": 2}`、`FewerHands`、`FewerDiscards`、`{"Drain": 3}`、`Echo`。这些词与 `engine/crates/embers-core/src/defs.rs` 一致，每个词的说明都在那里。

## 4. 页面上的文字和画面

### 4.1 `content.json`

`catalog` 每个编号一行，格式为 `[中文名, 英文名, 中文说明, 英文说明]`：
- 0–40 是长夜契约的契页（按在 `v4.json` 里的顺序）；
- 41–47 是秘术，48–52 是起卷，53–55 是封包；
- 56 起是讨债人、鸦面藏家、拍卖行和永夜。

`deployed` 是 `v3.json` 规则下各契页的 `[中文说明, 英文说明]`。`curses` 是每张借页咒印的 `[中文, 英文]`。

说明里的数字必须与规则一致：`cd client && PACK=../packs/x node qa/pack-check.mjs` 会列出说明里写了、但该契页规则里没有的每个数字。

### 4.2 `strings.json`

- `ja`：每条文字的日文，以英文为键（`"English@中文"` 可让某一处有自己的日文）。
- `zh`、`en`：给代码里任何一条文字换上自己的中文或英文，键的写法同上。
- `terms`：按语言依次替换页面上所有文字里的词，如 `{"zh": [["余火", "灯油"]], "en": [["fire", "oil"]]}`。改资源名、地名最快的办法。

余烬的全部文字和编号在 [docs/copy/embers-copy.txt](copy/embers-copy.txt)。`qa/copy-export.mjs` 和 `qa/copy-import.mjs`（配合 `PACK=`）可以把一个游戏包的文字导出给文案润色，再导回来。

### 4.3 图片和音乐

把文件按要替换的文件名放进 `client/assets/` 和 `client/audio/` 即可，例如 `logo.webp`、开场图 `keeper.webp`、`hall.webp`、牌面 `deck0`–`deck51.webp` 等，完整列表见 `client/assets/`。扑克牌标题在 `cards.json` 里。

## 5. 调数值

```bash
node packs/build.mjs mygame --rules --sim 400      # 在你的规则下，构筑机器人在每个档位的通关率
```

引擎自带的工具都能读任何游戏包的规则。先用 `node packs/build.mjs mygame --rules` 构建规则，再在命令前加 `EMBERS_RULES=$PWD/../packs/mygame/build/generated.rs` 运行：
- `cargo run -p embers-sim`；
- `embers-audit`：每种契页组合，见 docs/design/v4-tuning.zh-CN.md；
- `embers-fingerprint`：所有配置下种子对局的哈希。规则没变，哈希就不变；哈希没变，规则就没变。

## 6. 发布

`node packs/build.mjs mygame --web` 生成静态网站（`packs/mygame/dist/web/`），放在哪里托管都可以。

CKBFS 发布脚本（docs/CKBFS.zh-CN.md）是为余烬的网站写的：它读 `client/web`（可用 `SITE_DIR` 指向别处），并把发布结果记在余烬自己的记录 `game/public/ckbfs/mirror.json` 里。要把一个游戏包的网站放上链，需要给它一份自己的记录，即复制一份发布脚本和加载页，改掉其中的路径。

**链上。** `v4` 槽位在浏览器里运行，不需要链上任何东西。`v3` 槽位是已部署脚本重放的规则：改了它的游戏包需要自己的脚本，按它的规则构建（在 `contracts/embers-run` 里 `EMBERS_RULES=… cargo build`）并部署（DEPLOY.md、contracts/README.zh-CN.md），规则版本也应与余烬区分开。

## 7. 需要写代码的部分

游戏包改的是各部分是什么、做什么，而不是有几个、怎么排布：

- **固定的数量：** `v3` 14 张契页；`v4` 41 张（6 张本命、30 张借页、5 张传说）；6 种秘术；起卷至多 5 种；5 种印记；3 位守窗人；手牌 8 张；5 个契页位；9 场、每夜 3 场；四种花色共 52 张牌。每张契页都可以随意重新定义；但增加契页需要改页面布局。
- **新的词：** 现有词汇里没有的条件、效果或时机，需要在 `defs.rs` 里加一个词，在 `run.rs` 里加读取它的地方，再加进 `embers-pack`。秘术是代码。
- **新的界面**，以及页面的布局和特效，都是代码（`client/src`）。

## 8. 示例：灯市夜话

[`packs/lantern`](../packs/lantern) 在余烬之上，只用了约 100 行 JSON 和三张图：

| 文件 | 改动 |
| --- | --- |
| `pack.json` | 标题《LANTERN FAIR · 灯市夜话》，开场文字「点亮灯笼」 |
| `rules/v4.json` | 长夜契约开局 24（原 20）；每次添火加 4 倍率（原 3）；利息至多 4。星灯（L1）在顺子、同花时倍率 +4；灯油壶（B1）倍率固定 +4；爆竹串（B7）一次打出 5 张时倍率 ×1.5，售价 8 |
| `client/content.json` | 这三张契页的名称和说明 |
| `client/strings.json` | 术语替换：余火 → 灯油、fire → oil、灰烬圣堂 → 灯市；新文字的日文 |
| `client/cards.json` | 三张扑克牌的标题 |
| `client/assets/` | 新标志；换成灯市时分色调的守窗人和大厅 |

机器人的结果表明这套规则让长夜契约更容易（`--sim 200`、构筑机器人、不带本命契页）：档位 2 通关 74.0%（余烬 61.5%），档位 3 通关 57.5%（余烬 45.0%）。
