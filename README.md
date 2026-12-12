English | [中文](README.zh-CN.md)

# Embers · 余烬

**A pixel-art deck-building card game whose every run is verified on CKB.** You play poker hands to pay nine debt collectors over three nights, and your Embers are both your life and your money. When a run ends, its tape of every action is replayed on chain by the same Rust engine you played in the browser, and the reward is minted by a script that no one holds a key to.

**Play:** https://akane-cn.github.io/embers/ (CKB testnet; a wallet with no CKB can start with a sponsored grant)

**Or load it from the chain:** https://akane-cn.github.io/embers/ckbfs/ reads the whole site from one CKBFS file on testnet ([how](docs/CKBFS.md))

**Deploy your own copy with an agent:** paste this line to your coding agent:

```text
Deploy Embers (on-chain scripts and the game site) on the CKB testnet by following https://github.com/Akane-CN/embers/blob/main/DEPLOY.md
```

![The fight board](docs/devlog/img/2026-12-10-e-fight.png)

## What makes it a CKB game

- **One engine, two targets.** The rules are a `no_std` Rust crate. Compiled to WebAssembly (112 KB), it runs the game in the browser; compiled to RISC-V, it runs in CKB-VM inside the `embers-run` script. The browser and the chain cannot disagree about a run.
- **The chain picks the seed.** A run opens as a cell. Its seed is the hash of the block that commits it plus the cell's out point, so nobody can choose the deck order, not even the game. The commission (the card a clean clear earns) is drawn from the same seed.
- **Results are replayed, not trusted.** Closing a run puts its tape (about 200 bytes) in the witness. The script checks that the tape belongs to this run cell, replays every action, and accepts the result cell only if it matches the replay byte for byte. A whole run costs about 1 M cycles.
- **Cards are tokens nobody can print.** Each Ledger card and the Ash shards are xUDT tokens. Their only minter is `embers-mint`, a lock that anyone may use without a signature, but only to mint exactly what the result cells burned in the same transaction earn, to the players they belong to. A run can bring only the cards the player's wallet holds.
- **One signature per run.** Recording a run puts its result cell under `embers-result`, a lock that needs no signature but lets the cell's CKB go only back to its player, and lets a reward-paying result go only together with the mint that pays it. The page claims the reward right after the record with no signature, so the player signs once.
- **Duels with staked cards, on L1.** `embers-duel` lets two players stake Ledger cards on the same seed. Each commits a hash of their tape, then reveals it; the script replays both, and the winner takes both stakes. Nobody can copy a tape they have not seen, and nobody can change the seed.
- **Newcomers need no CKB.** `embers-sponsor` lets any page turn a sponsor's pool cell into a claim cell paying 1,000 testnet CKB to a new player. The claim cell is fiber-claim-cell's async-claim-lock: it pays only the player, refunds only the sponsor after expiry, and takes its fee from itself. No signature is needed, and nothing is lost if nobody claims.
- **Rewards over Fiber, with L1 as the fallback.** On top of the card, a recorded run earns a bounty in EMB, the operator's own game coin (an xUDT), from the operator's Fiber node. It is routed through an LSP and locked by a payment hash the player registered. A player whose Fiber node is online gets it over their channel in seconds. Anyone else, even with no node, no channel and no CKB, claims it on L1 with no signature. Unclaimed, it returns to the operator. The LSP can never keep it. All money is EMB, never CKB: a bot farming bounties drains no CKB, and a player needs no CKB to be paid ([docs/FIBER.md](docs/FIBER.md); videos: [demo](reports/demo/embers-fiber-demo.mp4), [how it works](reports/demo/embers-fiber-explainer.mp4), [in EMB](reports/demo/embers-coin-demo.mp4)).
- **Card trades with no one to trust.** A Ledger card is sold for EMB: the card is locked on L1 for the buyer, and the buyer pays over Fiber. The seller collecting the money reveals the key that lets the buyer claim the card, with no signature. If either side stops, both get back what they had. The operator's market only passes messages ([docs/FIBER.md](docs/FIBER.md#card-trades-the-card-on-l1-the-payment-over-fiber); videos: [demo](reports/demo/embers-trade-demo.mp4), [how it works](reports/demo/embers-trade-explainer.mp4)).
- **Duels for EMB, staked over Fiber.** Each player stakes from their own Fiber node; the operator replays both tapes with the same engine and pays the winner through the LSP. Nothing goes on L1 and nothing is signed. The stakes are crossed: each is locked by the opponent's payment hash, which the paying page checks with the LSP first. So the operator can name the winner but cannot keep a stake: it learns the preimage that settles the loser's stake only by paying the winner ([docs/FIBER.md](docs/FIBER.md#duels-for-emb-the-stakes-over-fiber); videos: [demo](reports/demo/embers-duel-demo.mp4), [how it works](reports/demo/embers-duel-explainer.mp4)).
- **No server for play.** The site is static: it talks to the public testnet RPC and to the player's wallet through the CCC connector (JoyID, MetaMask, UniSat, OKX and others). A copy of the whole site is also stored on testnet as one CKBFS file, which a 14 KB loader page reads, checks and runs ([docs/CKBFS.md](docs/CKBFS.md)).

## Try it in three minutes

1. Open https://akane-cn.github.io/embers/ and press **Connect wallet (testnet)**.
2. **Start a run.** The Black Ledger is **On chain**. If the wallet has under about 700 CKB, press **Get a starter grant**: two transactions, no signature.
3. Press **Open on chain** and sign once. When the block lands, the run starts on its seed, and the commission shows.
4. Play: select cards and **Play** or **Discard**; burn Embers to **Stoke**; shop at the Midnight Auction between fights. Settings → Animation speed ×4 speeds things up. **Menu → Abandon run** ends a run at once.
5. On the result screen, press **Record and claim** and sign once. The script replays your tape. The page then claims the reward by itself with no signature, and the mint lock mints it. Each step links to the testnet explorer.

**Duels:** title screen → **Duels**. With an operator configured, **EMB stakes (Fiber)** is the default: offer or accept, stake from your Fiber node, play; committing, revealing and the payout happen by themselves. **Card stakes (L1)**: offer a stake (and the stake you want back), or accept a challenge; play the same seed as your rival, then **Commit**, **Reveal** and collect.

No wallet? **Practice** mode is the same game, offline. **Tapes** replays and verifies any finished run.

## How a run flows

```mermaid
flowchart LR
  A["Open<br/>run cell, player's lock<br/>(cards checked)"] --> B["Seed<br/>block hash + out point"]
  B --> C["Play in the browser<br/>Rust engine as WebAssembly"]
  C --> D["Close<br/>tape in witness → embers-run replays it<br/>→ result cell"]
  D --> E["Claim<br/>burn result → embers-mint mints<br/>the card or shards"]
  G["Sponsor pool<br/>embers-sponsor"] -- "claim cell, no signature" --> H["New player's wallet"]
  H --> A
  E -- "cards won" --> F["Duel · embers-duel<br/>stake cards, same seed<br/>commit → reveal (replayed) → winner takes both"]
```

## On testnet

| Script | Code hash (`data2`) | Size |
| --- | --- | --- |
| `embers-run` (type) | `0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a` | 46,120 B |
| `embers-mint` (lock) | `0xc78c1ff741e4912cd1a3dc0e33ac788d5e42624700600b988916738564f171a3` | 26,320 B |
| `embers-sponsor` (lock) | `0x1289ce237f2f1a7a5467de2f46f835b3debdaa2fd63b1d1bcc16e55d3eb8d52a` | 17,592 B |
| `embers-duel` (type and lock) | `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5` | 60,344 B |
| `embers-result` (lock) | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | 4,912 B |

Cell deps, token type hashes and the sponsor pool are in [contracts/deployments/testnet.json](contracts/deployments/testnet.json). Evidence, each on the testnet explorer:

| What | Transactions |
| --- | --- |
| A run cleared, its L1 card minted; the next run brought that L1 | [open](https://testnet.explorer.nervos.org/transaction/0x5e55e8f866b110705490433e25c126d2e177833d64dad05ac7e2838e54bda2ee) · [close](https://testnet.explorer.nervos.org/transaction/0x6c5a7b0ec5446758f4b875ab153e1cecbbf07a552d5baeb6c4c59b2c10447616) · [claim](https://testnet.explorer.nervos.org/transaction/0x5ae5b6ef15454b1c8bb61f930ce90f746339752926fe304464a80a84bed8b65b) · [open with L1](https://testnet.explorer.nervos.org/transaction/0xe46e5f034c941fb7123750df1a425fcc44636827f089609f6c30aba59d547246) |
| A wallet with 0 CKB: grant, then a run with its reward | [grant](https://testnet.explorer.nervos.org/transaction/0xa4f0164cff73b4e82bb24f328fdbe6f602a9fa4505f78bda2c883fe091e07778) · [claim the grant](https://testnet.explorer.nervos.org/transaction/0xdfe7f5a9ce763f26c832e7cf742a317f9ec743e1fd5e8d777f5782672289a02f) · [reward](https://testnet.explorer.nervos.org/transaction/0x5bd0eb413298ebbc306ac07cc9cdf3a6c9ae447591caa1b0cb3842d6b26fa7e9) |
| A duel: A stakes an L2, B stakes 2 shards, both play the same seed; the script replays both reveals; the winner takes both | [offer](https://testnet.explorer.nervos.org/transaction/0xe2bc64e533a38fbdfcd32f47aaaf984c59a1aefe342af8a8a7303471a82a52de) · [accept](https://testnet.explorer.nervos.org/transaction/0xdec63a00d2ed48038ad8773c7b16bf16cef2e0c3719744507369f5bef407ab92) · [reveal A](https://testnet.explorer.nervos.org/transaction/0x6dac7a57cf0c8d23aaf1867f21085b3acd696f97fb3fa29e3b823f180d83455c) · [reveal B](https://testnet.explorer.nervos.org/transaction/0xd65e7e13a7c321191cc43504079a2fa47b0d015b41c9fe02191ba10580d0a10f) · [resolve](https://testnet.explorer.nervos.org/transaction/0xf793aaf2db61b1d539caba5817406ad07d1b9cc60c36d21546f3e82486c81d5d) · [all the ways a duel ends](reports/chain-duel-paths.json) · [another duel B won](https://testnet.explorer.nervos.org/transaction/0x02e05afbc423b465ef930461afae18b0155e1f505b9effd61ea7235cdc345c14) |
| The whole site (141 files, 2.33 MB gzipped) as one CKBFS file, read back byte for byte | [publish](https://testnet.explorer.nervos.org/transaction/0x55dd042e2e72e4b2903ca63f39c322ecd30b4b0f77d7b88f450be73113f4dc7c) · 10 appends · [last append](https://testnet.explorer.nervos.org/transaction/0x32b59b44f5794cdf69f6e5f4a175df8dc01fb3c44297801b51dd2ef11652cb23) · [record](reports/ckbfs-mirror.json) |
| A bounty in EMB, and a card sold for EMB, through the real pages | Bounty, path B: [claim cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [856 EMB claimed, no signature](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396) · Trade: [card locked](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → [seller collected](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → [buyer claimed the card](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310) · [all records](docs/FIBER.md#on-testnet) |
| A duel for EMB over Fiber between two pages, each with its own node: no transaction signed | A won 500 EMB (+499.5 in A's channel, −500.5 in B's), seed block [23365828](https://testnet.explorer.nervos.org/block/23365828) · B won 300 EMB, seed block [23365842](https://testnet.explorer.nervos.org/block/23365842) · [records](docs/FIBER.md#on-testnet) |
| A Fiber bounty in CKB (before EMB), each ending, through the real page with real Fiber nodes | A: [result](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7), forwarded over the player's channel · B: [claim cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [claimed, no signature](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0) · C: [claim cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [refunded](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9) · [all records](reports/fiber-bounties.json) |
| One signature per run: the result cell under the keyless result lock, claimed with no signature | [record (the one signature)](https://testnet.explorer.nervos.org/transaction/0x4638c5f7aaaff0ed2a3c755d7f9ed8a187e8361b2b688dacfa04dddb00b4d620) → [claim, no witness at all](https://testnet.explorer.nervos.org/transaction/0xbd7fe31cf878ca75d21f78e8db37f995a6ef0630cdead5f9d8a8ec4365ae6a97) · [record](reports/one-signature.json) |
| The JoyID lock accepting the game's layout (signature in witness 0, tape in witness 1) | [close](https://testnet.explorer.nervos.org/transaction/0xe0fbf40bfb358a2b53165f3a4ff4eb49ca87648ae77fce04b74395925c571cff) |

The node refused, as it should: a forged result (script error 14), an over-mint (35), a run bringing a card not held (16), a commit in the other player's name (63), a copied tape (71), and a duel resolution paying the loser (73). Records: [reports/](reports/).

## Tests

| Suite | Count | What |
| --- | --- | --- |
| Rules engine (`engine/`) | 19 | Hands, scoring, Embers, tapes, cell layouts, payouts, commission odds, duel layouts and ranking |
| Scripts in CKB-VM (`contracts/tests`) | 34 | Every accepted and refused shape of open, close, claim (signed and keyless), grant and duel, with the real xUDT and claim-lock binaries |
| Operator (`operator/`) | 14 | Bounty table, a real result cell decoded, one payment per result, the receiver bound to the player's lock, confirmations, daily cap, retry; the duel referee with real tapes: crossed stake locks, the loser's stake settled with the winner's preimage, wrong seed or cards refused, no reveal loses, draws and idle duels refunded, no double payment after a restart |
| Game (`game/`) | 10 | Whole runs through the WebAssembly interface (every tape verifies); duel cell data and ranking |
| Browser, on testnet | 8 scripts | Two players' runs; a 0-CKB newcomer; a duel between two wallets; the JoyID popup up to its gate; the site loaded from CKBFS; a Fiber bounty's three endings (in CKB and EMB); a card trade between two pages; an EMB duel over Fiber between two pages and two nodes |

Balance was tuned by simulating thousands of runs (`engine/crates/embers-sim`). A competent bot clears about 52% of runs with no Ledger cards and about 78% with three; see [RULES §15](docs/RULES.md).

## Repository

| Path | What |
| --- | --- |
| [game/](game/README.md) | The game: React, PixiJS, GSAP, Howler; the wallet and chain code in `src/chain/` |
| [engine/](engine/README.md) | The Rust rules engine, the WebAssembly wrapper and the balance simulator |
| [contracts/](contracts/README.md) | `embers-run`, `embers-mint`, `embers-sponsor`, `embers-duel`, `embers-result` and their CKB-VM tests |
| [art/](art/README.md) | 162 sprites, drawn from code in the setting's 12-colour palette |
| [scripts/chain/](scripts/chain/) | Deploy and end-to-end scripts for testnet |
| [operator/](operator/) | The operator's API (Fiber bounties, the card market's board, the EMB duel referee) and LSP runner ([docs/FIBER.md](docs/FIBER.md)) |
| [scripts/fiber/](scripts/fiber/) | Local Fiber nodes against testnet for tests and demos; issuing the game coin; the video stitcher and explainers |
| [scripts/ckbfs/](scripts/ckbfs/) | Pack, publish and verify the site as a CKBFS file ([docs/CKBFS.md](docs/CKBFS.md)) |
| [docs/](docs/) | [Rules](docs/RULES.md), [product requirements](docs/PRD.md), [devlog](docs/devlog/) |
| [DEPLOY.md](DEPLOY.md) | Full deployment, written for an AI agent |
| [SECURITY.md](SECURITY.md) | Trust model, known limits, dependency audit |
| `server/`, `web/`, [docs/archive/](docs/archive/chest-hunt.md) | *Chest Hunt*, this repository's first stage, which proved the claim-cell mechanism with Fiber |

**Work on the UI** with Node only: `cd game && npm ci && npm run dev`. `npm run dev:mock` simulates the wallet and the chain, so every screen works offline ([details](game/README.md#working-on-the-ui)).

## Limits

- **Testnet only.** The sponsor pool has no per-player limit; that is fine on testnet and would need one on mainnet.
- **A solo seed can be searched.** A player can replay a solo run's public seed offline before closing it. The result is still exactly what the tape says, but the best line can be found. In a duel both players get the same seed and the same time, so there the search is fair.
- **JoyID's popup is tested by hand.** It rejects automated (virtual) passkeys. The on-chain JoyID lock is tested automatically and accepts the game's transactions.
- **The Fiber features are not live yet.** Bounties, trades and EMB duels ran on testnet with Fiber nodes started for each test and each video. The live site shows them once an operator deploys the service ([DEPLOY step 7](DEPLOY.md#7-fiber-bounties-optional)).
- **Card art is in English only.** Card names and texts appear in Chinese in the tooltips, and everything else in the game is in both languages.

## Credits

Original game: setting from the *Cinder Ledger* (余烬账本) design document, with all rules, cards, numbers and art made for this project. The genre (poker hands with chips × mult) is a reference only. The claim cell comes from [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell). The pixel font is [Fusion Pixel](https://github.com/TakWolf/fusion-pixel-font) (SIL OFL 1.1). The wallet connector is [CCC](https://github.com/ckb-devrel/ccc).

## License

[Apache 2.0](LICENSE)
