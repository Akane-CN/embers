English | [中文](PRD.zh-CN.md)

# Embers: Product Requirements (competition edition)

- Version: v1.0, 2026-12-12; matches what is deployed.
- Maintainer: Akane / Akane-CN. Drafted by Claude at the maintainer's request.
- Event: an online CKB hackathon, submissions due 2026-12-15. Judges score first; selected entries are then shown to the public. The submission is this repository and the site URL.
- History: the repository began as *Chest Hunt*, which proved the claim-cell mechanism with Fiber ([archived requirements](archive/chest-hunt-PRD.md)).

## 1. In one sentence

**A deck-building card game in which you spend your own Embers to get through, and every run is replayed and paid out on CKB, so neither the game nor the player can cheat the result.**

Judges should leave remembering three things:

1. The browser and the chain run the **same Rust engine**, so a run's result is a fact anyone can recompute.
2. Reward cards are **tokens no one can print**: a keyless script mints exactly what verified results earn.
3. A newcomer with **no CKB at all** can start, with a grant from a sponsor pool paid straight to their address, once per address.

## 2. Constraints and decisions

| Topic | Decision |
| --- | --- |
| Network | CKB testnet only; no real value |
| Genre | Poker-hand deck-builder with Chips × Mult scoring. Original rules, cards, numbers and art; the setting comes from the *Cinder Ledger* design document |
| Core idea | Embers are life and money at once: burn them to get stronger, spend them at the auction, pay with them when you fall short |
| Engine | Rust, `no_std`, integers only, one crate compiled to WebAssembly and to RISC-V |
| Randomness | From the chain: the block hash of the run-opening transaction plus the run cell's out point |
| Cards | Fungible xUDT tokens, one per Ledger card kind (6) plus Ash shards |
| Rewards | Declared by a commission drawn from the seed; paid by burning the verified result |
| Newcomers | A sponsor pool pays a grant straight to the player's address, once per address; no signature, no CKB needed |
| Hosting | A static site; no server, no database, no API key |
| Wallets | The CCC connector: JoyID, MetaMask, UniSat, OKX and others; private keys only in tests |
| Languages | Everything in English and Chinese |
| License | Apache 2.0 |

## 3. Users and flows

### 3.1 A judge (about 3 minutes)

Open the site → connect a wallet → take the starter grant if needed → open a run on chain → play or abandon it → record and claim → follow the explorer links. The README's "Try it in three minutes" section is the script.

### 3.2 A new player with no CKB

1. Connects JoyID; the Black Ledger shows 0 CKB and no cards.
2. Presses **Get a starter grant**: the pool pays 1,000 CKB straight to their address in one transaction. No signature, no CKB. An address that already had its grant is told so.
3. Plays like everyone else.

### 3.3 A returning player

The Black Ledger shows the wallet's card tokens; up to three can be brought (each raises every Due by 5%). Runs opened but not finished, and results not yet claimed, are listed with **Play** and **Claim**. An open run can be played from any device, from its seed.

### 3.4 Someone with no wallet

**Practice** is the same game offline, with a local collection. **Tapes** replays and verifies any run.

### 3.5 Someone who wants their own deployment

They paste one line from the README to their AI agent, which follows [DEPLOY.md](../DEPLOY.md): build, test, fund a testnet key from the faucet, deploy the scripts and the sponsor pool, run the end-to-end checks, and publish the site.

## 4. Scope

### Delivered

| Area | What | Where |
| --- | --- | --- |
| Game | Nine fights over three nights, three Wardens with rules, the Midnight Auction (pages, arcana, rerolls, debt), seals, debt and pollution, hand levels; replay and tape verification; keyboard play | `game/`, `docs/RULES.md` |
| Engine | Deterministic rules, tape format, cell layouts, payouts; simulator for balance | `engine/` |
| Verification | `embers-run`: opening checks the cards held; closing checks the tape's seed, out point and cards, replays it, and requires the exact result cell | `contracts/embers-run` |
| Tokens and rewards | `embers-mint`: keyless minting of exactly what burned results earn | `contracts/embers-mint` |
| Newcomers | `embers-sponsor`: one grant per address, paid straight to it, listed in the pool cell | `contracts/embers-sponsor` |
| Duels | `embers-duel`: staked same-seed duels with commit and reveal; both tapes replayed on chain; the Duels screen | `contracts/embers-duel`, `game/src/ui/DuelScreen.tsx` |
| Wallet play | Open, record, claim, grant, resume from chain; progress panels with explorer links | `game/src/chain/` |
| UI work without services | Committed engine build; simulated chain (`npm run dev:mock`, or `?mockchain` on the dev server) | `game/` |
| One signature per run | `embers-result`: result cells under a keyless lock that pays only their player and only with the right mint; the page claims by itself | `contracts/embers-result` |
| Card trades | A Ledger card listed for EMB in an offer cell on L1 (`embers-offer`), bought either way: with EMB on L1 in one transaction (one signature, no channel, the seller offline), or over Fiber from the buyer's channel (locked for the buyer, claimed with the preimage the payment reveals). The board checks every offer cell on chain. Tested on testnet | `contracts/embers-offer`, `game/src/chain/offerTx.ts`, `game/src/chain/swap.ts`, `operator/market.ts`, `docs/FIBER.md` |
| The operator's shop | Buys back any card listed at or under its buy-back price and resells it, through the same offer cells, with its own L1 wallet. It mints nothing: its stock is what it bought back or the operator won playing. Tested on testnet | `operator/shop.ts`, `game/src/ui/MarketScreen.tsx` |
| Cosmetics | 8 items that change looks, never rules (ember colours, table tints, card frames), each a token the operator issues and the shop sells for EMB; equipped in the market screen, applied only while the wallet holds them. The sink for the EMB bounties issue | `game/src/cosmetics.ts`, `scripts/fiber/cosmetics.mts` |
| Fiber bounties | A bounty per recorded run, in the operator's game coin EMB (never CKB: a player needs no CKB to be paid), from the operator's Fiber node through an LSP: over the player's channel when their node is online, otherwise an L1 claim cell (no signature, no CKB), refunded if unclaimed. The LSP is meant to be an independent liquidity provider; on testnet the operator runs it as a stand-in. Deployed on testnet (`operator.war.md`, `lsp.war.md`) | `operator/`, `game/src/chain/fiber.ts`, `docs/FIBER.md` |
| Site on chain | The whole site as one CKBFS file on testnet, read and checked by a 14 KB loader with a service worker | `game/public/ckbfs/`, `scripts/ckbfs/`, `docs/CKBFS.md` |
| Deployment | GitHub Pages workflow; agent-oriented instructions | `.github/workflows/pages.yml`, `DEPLOY.md` |
| Evidence | Testnet transactions for every flow; reports; devlog | `reports/`, `docs/devlog/` |

### Not in this edition

- Cancelling a trade over Fiber once the card is locked for the buyer, before its 48-hour lock expires (an offer nobody has taken can be withdrawn at any time).
- Duels staked over Fiber. Built and withdrawn: a Fiber payment cannot depend on a game result, so it needs a referee who could withhold the winner's payout. Duels stay on L1 (`embers-duel`), where the chain referees.
- Mainnet, and a per-person (not per-address) limit on the sponsor pool.
- Crafting cards from shards on chain (offline practice only).
- Card faces in Chinese (the tooltips are bilingual).

## 5. Requirements

### 5.1 Game

- G1. A run is fully determined by its seed, its starting cards and its actions; the engine uses no clock and no ambient randomness.
- G2. Every action is recorded on a tape; a tape replays to the same result in the browser, the simulator and CKB-VM.
- G3. An illegal action makes the whole tape invalid.
- G4. The commission is drawn from the seed: Common 70%, Rare 25%, Legendary 5%.
- G5. Balance: a competent bot clears about half of runs with no cards, and about three quarters with three.

### 5.2 On chain

- C1. Opening a run checks that the player holds every card it brings.
- C2. Closing a run checks the seed source (the header in `header_deps`, the out point), the cards and the rules version; it replays the tape and accepts only the exact result cell.
- C3. A run cell cannot disappear without its result; a result cell cannot exist without a closed run.
- C4. Minting happens only by burning result cells, for exactly the payout, to the player.
- C5. The mint cells must come back unchanged, and a pool cell with all but the grant; nobody can take their capacity or block them.
- C6. A grant pays exactly its amount straight to its receiver's address, at most once per address, and needs no signature and no CKB; otherwise a pool can only go back to the sponsor.
- C7. Scripts are referenced by data hash (`data2`), so a code hash names one ruleset.
- C8. A duel's stakes move only with the duel; its seed is the match's block, recorded from `header_deps`; a tape is revealed only after both commit (or the window closes), must match its commitment, is replayed on chain, and the winner takes exactly both stakes.
- C9. A card leaves an offer cell only in a transaction that pays the seller the full price in cells the seller can spend, or one the seller signs; one payment takes one offer.

### 5.3 Site and wallets

- W1. Works with any wallet the CCC connector offers. The signature goes in witness 0 on a plain cell, and the tape in the run cell's own witness.
- W2. Every chain action shows build, sign, send and wait steps, with an explorer link and a readable error.
- W3. A page that cannot reach the network falls back to practice and links to the hosted build.
- W4. The UI can be worked on with Node only, including the on-chain screens (simulated chain).

## 6. Architecture

```mermaid
flowchart TB
  subgraph Browser["Static site"]
    UI["React + PixiJS"] --> WASM["Rust engine (WebAssembly)"]
    UI --> CCC["CCC connector: JoyID, MetaMask, …"]
  end
  CCC --> RPC["CKB testnet RPC"]
  subgraph Chain["CKB testnet"]
    RUN["embers-run (type)<br/>same Rust engine, RISC-V"]
    MINT["embers-mint (lock)<br/>owner of the xUDT cards"]
    SP["embers-sponsor (lock)"] -- "grant, once per address" --> PL["Player's address"]
    OF["embers-offer (lock)<br/>a card for sale"] -- "whoever pays the seller" --> PL
  end
  RPC --> Chain
```

## 7. Key parameters

| Parameter | Value |
| --- | --- |
| Starting Embers | 20 |
| Dues | 300 / 500 / 700, 1,200 / 1,800 / 2,400, 4,000 / 6,000 / 8,000; +5% per card brought |
| Rewards | Commission card for a clean clear; one tier lower with debt; 1 Ash shard per night otherwise |
| Starter grant | 1,000 testnet CKB, paid straight to the player's address, once per address |
| A run's cost to a player | About 700 CKB of working capital; 142–144 CKB stays in each reward's token cell (the player's) |
| A card listing | An offer cell of about 292 CKB (the card's 142 plus a 150 allowance); after a sale on L1 the seller gets back 142 CKB with the payment |
| The shop's prices (EMB, buy-back / sell) | Common 200 / 300, Rare 400 / 600, Legendary 1,000 / 1,500 |
| Verification cost | About 0.6–1.2 M cycles per run; a claim about 0.11 M; a grant about 15.7 K (about 63 K with 120 addresses already listed) |

## 8. Acceptance

| Check | Status |
| --- | --- |
| The site is public and playable | Done: https://akane-cn.github.io/embers/ |
| A run opened, played, recorded and claimed on testnet through the site | Done: browser end-to-end, two players |
| A wallet with 0 CKB goes from the grant to a claimed reward, and a second grant to it is refused | Done: browser end-to-end; the lock refuses the second grant with code 52 ([report](../reports/newcomer-grant.json)) |
| The node refuses a forged result, an over-mint and a card not held | Done: error codes 14, 35, 16 |
| A duel between two wallets on testnet, and the node refusing a commit for the other side, a copied tape and a resolution paying the loser | Done: codes 63, 71, 73 ([report](../reports/chain-duel-e2e.json)) |
| The JoyID lock accepts the game's transactions | Done: open, close, claim on testnet |
| A card bought with EMB on L1 in one transaction, and one bought over Fiber, through the real pages | Done: 6/6 and 5/5 ([L1](../reports/market-l1.json), [Fiber](../reports/market-fiber.json)) |
| The shop buys a card back on L1, and a cosmetic is bought, equipped and shown | Done: 7/7 ([report](../reports/shop.json)) |
| JoyID's popup signs a run end to end with a real passkey | Manual check by the maintainer |
| All tests pass | Done: engine and game tests run in CI before every publish; the script tests run locally (they need clang and the RISC-V target) |
| An agent can deploy the whole system from one line | Instructions written ([DEPLOY.md](../DEPLOY.md)) |

## 9. Risks

| Risk | Handling |
| --- | --- |
| A player searches a public seed offline for the best line | Accepted for solo runs; in duels both sides get the same seed and the same windows |
| The sponsor pool is drained by many wallets (one grant per address, not per person) | Testnet only; refill from the faucet; mainnet would need an identity check off chain and smaller grants |
| JoyID changes its popup or cell deps | The game uses CCC's known scripts; the JoyID canary flags popup changes |
| Testnet slowness | Progress panels show each step; runs can be resumed from chain |

## 10. Submission

The repository (https://github.com/Akane-CN/embers) and the site URL (https://akane-cn.github.io/embers/).
