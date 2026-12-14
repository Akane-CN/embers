English | [中文](README.zh-CN.md)

# Embers rules engine

The rules of [docs/RULES.md](../docs/RULES.md) as a deterministic Rust library: `no_std` + `alloc`, integers only, no clock, no ambient randomness. The same tape gives the same result in the browser (WebAssembly), the simulator (native) and on chain (RISC-V in CKB-VM).

| Crate | What |
| --- | --- |
| `crates/embers-core` | The engine: cards and hand evaluation, the run state machine, RNG streams, tape encoding and replay |
| `crates/embers-sim` | Headless batch simulation with simple bots, for balancing |

Planned: `embers-wasm` (bindings for the game), and the on-chain verifier script.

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

## Tests

`cargo test -p embers-core` runs 35 tests in about a second. The 16 in `crates/embers-core/tests/properties.rs` are the safety net for refactors. They use the public API only, and their runs are played by a small deterministic bot with its own random generator, so the bot does not change when the engine does. They check:

- determinism over 200 seeded bot runs;
- tape replay and the encode round trip;
- that a tape with an action truncated, added, flipped, swapped or removed never reproduces the claimed result;
- the tape decoder on 20,000 random byte strings;
- invariants after every action over 300 chaotic runs;
- the result-cell layout against `decodeResult` in `operator/bounty.ts`, the payout rules over every input, and duel ranking.

Four deliberate mutations of the engine were each caught by these tests.

**Golden snapshots.** `golden_snapshots` pins five runs exactly (the number of actions, the ending, the fights passed, the tape's hash and the whole result cell), and `golden_corpus_digest` pins a digest of the result cells of all 200 runs. A pure refactor must not change them: if one fails, the change altered game behaviour. Only a deliberate rules change may update them, and it must bump `RULES_VERSION` (`crates/embers-core/src/content.rs`) and `rulesVersion` in [contracts/deployments/testnet.json](../contracts/deployments/testnet.json) in the same change, and the scripts must be redeployed: tapes played under the old rules would no longer verify.

## Balance (rules v0.3, 2,000 runs per row)

The competent bot plays the best hand, discards weak hands, Stokes when short and buys Borrowed pages at the auction.

| Bot | Ledger cards | Clear rate |
| --- | --- | --- |
| competent | none | 52.0% |
| competent | L1 L2 L3 | 77.6% |
| competent | L4 L5 L6 | 79.8% |
| greedy (no Stoke, no auction) | none | 0.0% |

Targets (RULES §15): 40–60% without Ledger cards, +15–25 points with three. Per-card effect, the per-fight death and scrape rates, and the limits of these bots are in RULES §15; `SINGLE=1 cargo run -p embers-sim --release -- 2000` prints the per-card table.

How it got here: rules v0.2 gave 1.3% for a greedy bot but about 99% as soon as a bot used the auction or carried Ledger cards. Seven rounds of changes followed; the list is in RULES §17.
