[English](README.md) | 中文

# 余烬规则引擎

把 [docs/RULES.zh-CN.md](../docs/RULES.zh-CN.md) 实现为确定性的 Rust 库：`no_std` + `alloc`，只用整数，不读时钟，没有外部随机数。同一盘磁带在浏览器（WebAssembly）、模拟器（原生）和链上（CKB-VM 中的 RISC-V）得到完全相同的结果。

| Crate | 内容 |
| --- | --- |
| `crates/embers-core` | 引擎本体：牌与牌型判定、对局状态机、随机流、磁带编码与重放 |
| `crates/embers-sim` | 无界面批量模拟，用简单机器人调平衡 |

计划中：`embers-wasm`（给游戏用的绑定）和链上验证脚本。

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

## BLAKE2b

`crates/embers-core/src/blake2b.rs` 是带 CKB 个性化参数的 BLAKE2b-256，为体积而写：在链上，脚本代码的每个字节都要占 1 CKB。它的压缩函数是对同一个 G 函数的循环，而 `blake2b-ref` crate 把它完全展开，所以编译成 RISC-V 只有 590 字节，而不是 5,124 字节。`rng::blake2b256` 用的就是它。`blake2b-ref` 现在只是开发依赖，留着做对照：一项单元测试在 0 到 300 的每种输入长度和分块边界上比较两者，每个输入都在许多切分点上分段喂入，并检查 CKB 对空输入的哈希。黄金快照没有变，所以每个哈希都和原来一样。代价是 cycles：脚本多花约 30–40%，仍远低于每笔交易的上限（[开发日志第十八篇](../docs/devlog/2026-12-14-f.zh-CN.md)）。

## 测试

`cargo test -p embers-core` 跑 36 项测试，约 1 秒。其中 `crates/embers-core/tests/properties.rs` 里的 16 项是重构的安全网。它们只走公开 API，对局由一个小的确定性机器人来打，机器人有自己的随机数生成器，所以引擎改了，机器人不会跟着变。它们检查：

- 200 局固定种子的机器人对局都是确定的；
- 磁带重放，以及编码后再解码得到原样；
- 磁带里的操作被截掉、多加、翻转、互换或删除之后，永远得不出声称的结果；
- 用 20,000 个随机字节串测试磁带解码器；
- 300 局乱打的对局里，每步操作之后不变量都成立；
- 结果 Cell 的布局与 `operator/bounty.ts` 的 `decodeResult` 一致，奖励规则对所有输入都成立，以及对决的胜负排序。

故意对引擎做的 4 处改动，每一处都被这些测试抓到了。

**黄金快照（golden snapshot）。** `golden_snapshots` 把五局钉死（操作数、结局、过了几场、磁带的哈希和完整的结果 Cell），`golden_corpus_digest` 钉住全部 200 局结果 Cell 的摘要。单纯的重构不能改变它们：只要有一个失败，就说明这次改动改变了游戏行为。只有有意的规则改动才可以更新它们，而且必须在同一次改动里提升 `RULES_VERSION`（`crates/embers-core/src/content.rs`）和 [contracts/deployments/testnet.json](../contracts/deployments/testnet.json) 里的 `rulesVersion`，并重新部署脚本：按旧规则打出的磁带将无法再通过验证。

## 平衡（规则 v0.3，每行 2,000 局）

合格机器人：出最好的牌、牌差时弃牌、缺口大时燃烧，并且会在拍卖行买借页。

| 机器人 | 账本卡 | 通关率 |
| --- | --- | --- |
| 合格 | 无 | 52.0% |
| 合格 | L1 L2 L3 | 77.6% |
| 合格 | L4 L5 L6 | 79.8% |
| 贪心（不燃烧、不逛拍卖行） | 无 | 0.0% |

目标（规则第 15 节）：不带账本卡 40–60%，带 3 张提升 15–25 个百分点。单卡效果、每场的死亡率和勉强过关率，以及这些机器人的局限，见规则第 15 节；`SINGLE=1 cargo run -p embers-sim --release -- 2000` 会输出单卡表。

过程：规则 v0.2 下贪心机器人通关率只有 1.3%，但只要机器人会逛拍卖行或带账本卡，就接近 99%。之后改了七轮，改动清单见规则第 17 节。
