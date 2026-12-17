[English](README.md) | 中文

# 余烬规则引擎

把 [docs/RULES.zh-CN.md](../docs/RULES.zh-CN.md) 实现为确定性的 Rust 库：`no_std` + `alloc`，只用整数，不读时钟，没有外部随机数。同一盘磁带在浏览器（WebAssembly）、模拟器（原生）和链上（CKB-VM 中的 RISC-V）得到完全相同的结果。

| Crate | 内容 |
| --- | --- |
| `crates/embers-core` | 引擎本体：牌与牌型判定、对局状态机、随机流、磁带编码与重放；每张页卡、每种印封、每位守窗人做什么，写成数据（[`defs.rs`](#内容即数据)） |
| `crates/embers-sim` | 机器人与批量模拟的库，用来调平衡：命令行工具 `embers-sim` 和组合审计 `embers-audit`（[见下文](#模拟器与机器人)）；以及 `embers-fingerprint`：所有规则集、档位、起卷、开局配置和两个机器人下种子对局的哈希（规则不变则哈希不变） |
| `crates/embers-pack` | 把游戏包的规则（`packs/<name>/rules/*.json`）转成引擎的表 `embers-core/src/generated.rs`（`cargo run -p embers-pack`；CI 用 `--check` 检查）。构建时可用 `EMBERS_RULES` 换成另一个游戏包的表。见 [docs/FRAMEWORK.zh-CN.md](../docs/FRAMEWORK.zh-CN.md) |
| `crates/embers-wasm` | 给游戏用的绑定（WebAssembly），以及原生工具 `embers-defs`，它为页面写出一份 defs |

由引擎构建的链上脚本在 [contracts/](../contracts/README.zh-CN.md)。

```bash
cargo test -p embers-core
```

```bash
cargo build -p embers-core --release --target riscv64imac-unknown-none-elf
```

```bash
cargo build -p embers-core --release --target wasm32-unknown-unknown
```

```bash
cargo run -p embers-sim --release -- 1000
```

```bash
cargo run -p embers-sim --release --bin embers-audit -- audits/current-pages.toml
```

## 内容即数据

`crates/embers-core/src/defs.rs` 用一套很小的词汇写出每张页卡、每种印封、每位守窗人做什么，由 `run.rs` 解释执行。全部 14 张页卡、4 种印封和 3 位守窗人现在都是数据。秘术仍然是代码：它们是带参数的操作。

词汇：
- 一张页卡是一组 `Clause`（条款）：何时（`Timing`）、是否（`Cond`）、做什么（`then`，否则 `otherwise`），每次出牌最多 `limit` 次。
- `Timing`：`ScoringCard`（每张计分牌一次，每次重触发再一次）、`Play`（每次出牌一次，在计分牌之后）；v4 新增 `Discard`（每张被弃的牌）和 `FightCleared`（达到账额的那次出牌）。
- `Cond`：`Always`、`Suit`、`RankIn`（点数的位掩码）、`HandIn`（牌型的位掩码）、`CardsPlayed`；v4 新增 `Sealed`、`Unsealed`、`SuitSealed`、`SuitUnsealed`、`InDebt`。
- `Effect`：`Chips(Amount)`、`Mult(Amount)`、`Times(百分之几)`，所以 ×1.3 倍率写作 `Times(130)`；v4 新增 `GainEmbers`、`SealCard`、`LevelPlayedHand`、`BankMult`（留给下一次出牌的倍率）和 `GainDiscard`。
- `Amount`：基数 + `Var` × num ÷ den，`Var` 是 `StokesTotal`、`DiscardedThisFight`、`DiscardsLeft` 或 `EmbersHeld`；v4 新增 `Debt`、`SealedInDeck`、`PlayedHandLevel`、`DistinctCovenants`、`OtherCovenantPages`。
- 每张页卡还有重触发（前 `retrigger_cards` 张计分牌多计 `retrigger_times` 次）和 `upkeep`（每场开始时支付的余火）；v4 新增 `stoke_bonus`、规则改动（`mods`：增弃的费用和次数、债务上限、添火费用）、`covenant`（秘契）及其 `resonance`（共鸣），以及两种 `special`（`CopyRight`、`OverkillEmbers`）。
- `SealDef`：`on_score`、`shatter_one_in`、`held_at_fight_end`。
- `WardenDef`：`blank_suit`、`discard_rightmost_after_play`、`exact_play`、`stoke_surcharge`。

**新增一张卡。** 词汇能表达的卡，只是某套规则契页列表里的一个新条目（`packs/embers/rules/v4.json`，连同它的价格和拍卖行稀有度），不用写新代码；`cargo run -p embers-pack` 会重新生成引擎的表。新机制要写代码：在词汇里加一个新词，并在 `run.rs` 里加上读它的地方。新的秘术也要写代码。新卡就是规则改动，要做什么见[黄金快照](#测试)。它在页面上的名称和规则文字来自皮肤和 defs（[docs/RESKIN.zh-CN.md](../docs/RESKIN.zh-CN.md)）。

**结果没有变。** 把内容挪成数据是单纯的重构：
- 黄金快照和 200 局语料的摘要都没有变；
- 新测试 `golden_event_digest` 钉住整个语料的事件流（1.7 MB 的事件）。它的摘要是用旧代码算出的，新代码得出的完全相同；
- 模拟器的输出完全相同，合约测试通过（134 项，另有 5 项忽略）。

**代价。** 一个通用解释器约占 2.5 KB 的 RISC-V。从源码构建、尚未部署：`embers-run` 42,304 → 44,872 B，`embers-duel` 58,784 → 61,232 B，cycles 基本不变。页面的 WebAssembly 引擎从 109,887 B 变成 113,393 B。测试网上部署的脚本仍是由提交 8898c93 构建的那一版；重新部署要等 v4 规则。

**页面那份 defs。** `game/src/generated/defs.json` 由原生工具 `cargo run -p embers-wasm --bin embers-defs` 从引擎写出，`game/` 里的 `npm run sync` 会调用它。文件过期时，`cargo test -p embers-wasm` 会失败。页面实际加载的 WebAssembly 不导出 defs，省了约 12 KB。

## 规则集与 v4

`crates/embers-core/src/ruleset.rs` 汇总一个规则版本由什么组成：页卡表、拍卖行把哪些页卡当普通和稀有来上架、它们的价格，以及这套规则的利率档位（Rate）。`RULES_V3` 是已部署的 v0.3（14 张页卡，一个利率档位）。`RULES_V4` 是 [docs/design/v4.zh-CN.md](../docs/design/v4.zh-CN.md) 里的设计：23 张页卡、五个利率档位（利率 0–4：账额 ×1.1、×1.3、×1.5 且少一次弃牌、×1.8 且利息为三分之一、×2.1 且每次添火多花 1 余火），而且账本卡不再提高账额（`ledger_due_percent`：v0.3 为 5，v4 为 0）。它的数值以及组合审计怎样定下这些数值：[docs/design/v4-tuning.zh-CN.md](../docs/design/v4-tuning.zh-CN.md)。`Run::with_rules(seed, loadout, events, rules, rate)` 按任一套规则开局；`Run::new` 是 v0.3。

v4 的录像带记着它的利率档位（装载之后的一个字节）；v0.3 的录像带没有这个字节，所以字节不变。`replay_any` 先核对规则集哈希，再按录像带版本所指的规则重放。脚本调用的 `replay` 仍只接受已部署的版本。

计分只有一条路径：`Run::score_cards(cards)` 返回牌型、清算值，以及这次出牌的其他效果（余火、印封、留存的倍率、弃牌次数），`play` 也用它。构筑机器人为了搜索保留自己的快速计分器，两项测试在 300 局随机对局的每一种出牌上把它和引擎对照，v0.3 一次，v4 每个利率档位都有。

**扩展**（[docs/design/v4-expansion.zh-CN.md](../docs/design/v4-expansion.zh-CN.md)）也在 `RULES_V4` 里：
- 改变牌型规则的页卡（`cards::evaluate_with` 和它的 `RULE_*` 位）；
- 带计数器的页卡（`Run::slots`：每个页位上的页卡有计数器、品相和卖价加成）；
- 新时机：每场开始时、对留在手里的牌、刷新时；
- 易碎、储蓄、献祭的页卡，以及由残魂秘术给出的五张传说页；
- 品相、卡包、孤注一掷、对手收藏家及其诅咒（`defs::CURSES_V4`）、无尽夜、五种起手账簿、锁着的页卡（`RunConfig`）。

待做的选择本身就是操作：`Pick`、`Pass`、`Stand`、`Settle`、`GoOn`、`CashOut`。每个系统是 `Ruleset::features` 里的一位，模拟器可以单独关掉一个来量它。v4 录像带的头部在利率档位之后记下账簿和锁着的页卡。

**v0.3 没有变：** 黄金快照、语料摘要、`golden_event_digest`、模拟器输出、页面的 `defs.json`、构筑机器人的组合审计、合约测试（134 项，另有 5 项忽略）都相同。

**代价（尚未部署）。** 脚本只链接已部署的规则（`replay` 直接指名它），所以增长来自新词的解释代码（约 4.6 KB RISC-V）和更宽的页卡条目（112 字节，原 48）：`embers-run` 44,872 → 52,352 B，`embers-duel` 61,232 → 68,712 B。第五阶段把规则集用紧凑编码放进一个脚本读取的 cell，于是一个版本是链上的数据，而不是代码。页面的 WebAssembly 带着两套规则供练习：113,393 → 129,766 B（页面仍在预算内）。

**机器人更快了。** `Run::preview_play(mask)` 不出牌就算出一次出牌的结果，合法性检查和计分都与 `Action::Play` 相同。机器人以前要复制整局再出牌，现在直接问它，页面的预览也改用它。模拟器的输出不变，CPU 时间约减半（300 局的表：约 20 s → 10.7 s）。

## BLAKE2b

`crates/embers-core/src/blake2b.rs` 是带 CKB 个性化参数的 BLAKE2b-256，为体积而写：在链上，脚本代码的每个字节都要占 1 CKB。它的压缩函数是对同一个 G 函数的循环，而 `blake2b-ref` crate 把它完全展开，所以编译成 RISC-V 只有 590 字节，而不是 5,124 字节。`rng::blake2b256` 用的就是它。`blake2b-ref` 现在只是开发依赖，留着做对照：一项单元测试在 0 到 300 的每种输入长度和分块边界上比较两者，每个输入都在许多切分点上分段喂入，并检查 CKB 对空输入的哈希。黄金快照没有变，所以每个哈希都和原来一样。代价是 cycles：脚本多花约 30–40%，仍远低于每笔交易的上限（[开发日志第十八篇](../docs/devlog/2026-12-14-f.zh-CN.md)）。

## 测试

`cargo test -p embers-core` 跑 82 项测试，约 2 秒。其中 18 项（`src/tests_v4.rs`）覆盖 v4 规则：每个新词、利率档位、录像带里的档位字节，以及 `score_cards` 与实际出牌的对照。27 项（`src/tests_expansion.rs`）覆盖扩展：每张新页卡、传说页和品相，卡包，残魂，孤注一掷，对手收藏家，无尽夜，起手账簿，锁着的页卡，以及录像带头部。其中 `crates/embers-core/tests/properties.rs` 里的 17 项是重构的安全网。它们只走公开 API，对局由一个小的确定性机器人来打，机器人有自己的随机数生成器，所以引擎改了，机器人不会跟着变。它们检查：

- 200 局固定种子的机器人对局都是确定的；
- 磁带重放，以及编码后再解码得到原样；
- 磁带里的操作被截掉、多加、翻转、互换或删除之后，永远得不出声称的结果；
- 用 20,000 个随机字节串测试磁带解码器；
- 300 局乱打的对局里，每步操作之后不变量都成立；
- 结果 Cell 的布局与 `operator/bounty.ts` 的 `decodeResult` 一致，奖励规则对所有输入都成立，以及对决的胜负排序。

故意对引擎做的 4 处改动，每一处都被这些测试抓到了。

**黄金快照（golden snapshot）。** `golden_snapshots` 把五局钉死（操作数、结局、过了几场、磁带的哈希和完整的结果 Cell），`golden_corpus_digest` 钉住全部 200 局结果 Cell 的摘要，`golden_event_digest` 按顺序钉住这些对局里每个事件的摘要（页面就是照着事件播动画的）。单纯的重构不能改变它们：只要有一个失败，就说明这次改动改变了游戏行为。只有有意的规则改动才可以更新它们，而且必须在同一次改动里提升 `RULES_VERSION`（`crates/embers-core/src/content.rs`）和 [contracts/deployments/testnet.json](../contracts/deployments/testnet.json) 里的 `rulesVersion`，并重新部署脚本：按旧规则打出的磁带将无法再通过验证。

## 模拟器与机器人

`crates/embers-sim` 是一个库：
- `bot.rs`：`Bot` trait、`BotRng`、机器人 `greedy`、`greedy+stoke` 和 `competent`，以及 `bot_by_name`；
- `sim.rs`：`Setup`、`play_one` 和批量统计；
- `builder.rs`：会构筑的机器人 `builder`；
- `audit.rs`：组合审计。

命令行工具 `embers-sim` 保留了下来，拆成库前后它的输出逐字节相同。它读这些环境变量：

| 变量 | 作用 |
| --- | --- |
| `BOTS=competent,builder` | 按名字指定要跑的机器人 |
| `SINGLE=1` | 用最后一个机器人，逐张单带每张账本卡 |
| `PAIRS=1` | 用最后一个机器人，跑每两张账本卡的组合及其协同项 |
| `DUE_PERCENT=n` | 所有账额按 n% 计。只是模拟用的旋钮，不是规则 |

### 构筑机器人

`builder` 会围绕自己的页卡和秘术构筑，而且只看玩家看得到的东西：它的蒙特卡洛抽样从「牌组减去手牌」里抽，从不看抽牌顺序；`preview` 只用来读回玩家本来就知道的弃牌数。
- **出牌。** 一个快速的精确计分器，在 300 局随机对局里对每一种选牌掩码都和引擎核对过；列出能赢的候选出牌；用蒙特卡洛决定弃牌；添火、增弃和续手按余火计价，与欠款清偿的代价相比较。
- **方案。** 通过 `defs.rs` 从自己的页卡推断：花色、牌型、要求打 5 张的页卡、弃牌、添火和余火。
- **秘术。** 每一种都会用：A1 给最好的牌型升级，A2 改花色，A3 烧掉不在方案里的小牌，A4 复制带印封或在方案里的牌，A5 加印封，A6 在有债务时用。
- **拍卖行。** 会卖、会调整顺序、会刷新，并留一笔储备。

它是确定性的，有 5 项测试（`cargo test -p embers-sim`）。在 200 个随机种子上，它从未崩溃，也从未做出不合法的操作。每个核每秒约打 180–260 局。

### 组合审计

`embers-audit` 按 TOML 配置把页卡的每一种组合，用一个或几个机器人逐一打一遍，报告通关率、每张卡的价值、两两协同项和三张的超出量。它标出打穿的组合和没用的卡；报告里出现配置中 `fail_on` 列出的问题时，以退出码 1 结束，所以可以在 CI 里拦住改动。配置和数字的读法：[audits/README.zh-CN.md](audits/README.zh-CN.md)。现有页卡在规则账额下和 175% 账额下的报告：[reports/audit-current-pages.md](../reports/audit-current-pages.md)、[reports/audit-current-pages-175.md](../reports/audit-current-pages-175.md)。

## 平衡（规则 v0.3，每行 2,000 局）

合格机器人：出最好的牌、牌差时弃牌、缺口大时添火，并且会在拍卖行买借页。

| 机器人 | 账本卡 | 通关率 |
| --- | --- | --- |
| 合格 | 无 | 52.0% |
| 合格 | L1 L2 L3 | 77.6% |
| 合格 | L4 L5 L6 | 79.8% |
| 贪心（不添火、不逛拍卖行） | 无 | 0.0% |

目标（规则第 15 节）：不带账本卡 40–60%，带 3 张提升 15–25 个百分点。单卡效果、每场的死亡率和勉强过关率，以及这些机器人的局限，见规则第 15 节；`SINGLE=1 cargo run -p embers-sim --release -- 2000` 会输出单卡表。

**熟练的玩家几乎局局通关。** 在规则规定的账额下，`builder` 机器人不带账本卡通关 99.1%，带 L1 L2 L3 通关 96.8%，带 L4 L5 L6 通关 100.0%。平衡目标是用较弱的合格机器人定下的。账额扫描、组合审计和结论见[规则第 15 节](../docs/RULES.zh-CN.md#15-平衡与测试)；重新设计（v4）正在审阅中，规则没有改。

过程：规则 v0.2 下贪心机器人通关率只有 1.3%，但只要机器人会逛拍卖行或带账本卡，就接近 99%。之后改了七轮，改动清单见规则第 17 节。
