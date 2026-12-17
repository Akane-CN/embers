English | [中文](README.zh-CN.md)

# Embers · 余烬

**A pixel-art deck-building card game whose every run is verified on CKB.** You play poker hands to pay nine debt collectors over three nights, and your Fire is both your life and your money. When a run ends, its tape of every action is replayed on chain by the same Rust engine you played in the browser, and the reward is minted by a script that no one holds a key to.

**Play:** https://akane-cn.github.io/embers/ (CKB testnet; a wallet with no CKB can start with a sponsored grant) · **Watch first:** [the 69-second film](https://akane-cn.github.io/embers/media/films/embers-short.mp4), plays in the browser · [all three films](https://akane-cn.github.io/embers/#films)

[![The 69-second film: Embers pays its players over Fiber](site/media/films/embers-short.webp)](https://akane-cn.github.io/embers/media/films/embers-short.mp4)

**Or load it from the chain:** https://akane-cn.github.io/embers/ckbfs/ reads the whole 4.6 page from CKBFS files on testnet, a file at a time as the game asks ([how](docs/CKBFS.md))

**Deploy your own copy with an agent:** paste this line to your coding agent:

```text
Deploy Embers (on-chain scripts and the game site) on the CKB testnet by following https://github.com/Akane-CN/embers/blob/main/DEPLOY.md
```

![The fight board](docs/devlog/img/2026-12-10-e-fight.png)

## What makes it a CKB game

- **One engine, two targets.** The rules are a `no_std` Rust crate. Compiled to WebAssembly (112 KB), it runs the game in the browser; compiled to RISC-V, it runs in CKB-VM inside the `embers-run` script. The browser and the chain cannot disagree about a run.
- **The chain picks the seed.** A run opens as a cell. Its seed is the hash of the block that commits it plus the cell's out point, so nobody can choose the deck order, not even the game. The commission (the card a clean clear earns) is drawn from the same seed.
- **Results are replayed, not trusted.** Closing a run puts its tape (about 200 bytes) in the witness. The script checks that the tape belongs to this run cell, replays every action, and accepts the result cell only if it matches the replay byte for byte. A whole run costs about 1.3 M cycles.
- **Cards are tokens nobody can print.** Each Ledger card and the Ash shards are xUDT tokens. Their only minter is `embers-mint`, a lock that anyone may use without a signature, but only to mint exactly what the result cells burned in the same transaction earn, to the players they belong to. A run can bring only the cards the player's wallet holds.
- **One signature per run.** Recording a run puts its result cell under `embers-result`, a lock that needs no signature but lets the cell's CKB go only back to its player, and lets a reward-paying result go only together with the mint that pays it. The page claims the reward right after the record with no signature, so the player signs once.
- **Duels with staked cards.** `embers-duel` lets two players stake Ledger cards on the same seed. Each commits a hash of their tape, then reveals it; the script replays both, and the winner takes both stakes. Nobody can copy a tape they have not seen, and nobody can change the seed.
- **Newcomers need no CKB.** `embers-sponsor` lets anyone pay 1,000 testnet CKB from a sponsor's pool cell straight to a new player's address, in one transaction with no signature. The pool lists every address it has paid and refuses a second grant to the same one. The CKB holds a run's cells on L1 and mostly comes back when the result is claimed; the rest stays in the reward's token cell ([how](contracts/README.md#new-players-with-no-ckb-the-sponsor-pool)).
- **Rewards over Fiber, with L1 as the fallback.** On top of the card, a recorded run earns a bounty in EMB, the operator's own game coin (an xUDT), from the operator's Fiber node. It is routed through an LSP and locked by a payment hash committed in the player's signed close transaction, whose preimage only the player holds. A player whose Fiber node is online gets it over their channel in seconds. Anyone else, even with no node, no channel and no CKB, claims it on L1 with no signature. Unclaimed, it returns to the operator. The LSP is meant to be an independent liquidity provider (on testnet the operator hosts it), and it can never keep the bounty. All money is EMB, never CKB: a bot farming bounties drains no CKB, and a player needs no CKB to be paid ([docs/FIBER.md](docs/FIBER.md); videos: [watch](https://akane-cn.github.io/embers/#films)).
- **Card trades with no one to trust, paid wherever the EMB is.** A listed Ledger card waits on L1 in an offer cell under `embers-offer`. A buyer with EMB on L1 takes it in one transaction that pays the seller, with one signature and no channel; the seller need not be online. A buyer with EMB in a channel pays over Fiber: the seller clicks **Lock for buyer** and the page locks the card for that buyer, and the seller collecting the money reveals the key that lets the buyer claim the card, with no signature. Either way the card and the payment move together or not at all. The operator's market only passes messages ([docs/FIBER.md](docs/FIBER.md#card-trades-buy-on-l1-or-over-fiber); videos: [watch](https://akane-cn.github.io/embers/#films)).
- **The operator's shop mints nothing.** It buys back any card listed at or under its buy-back price and sells it again at its own price, through the same offer cells as everyone, so it cannot take a card without paying. Its stock is only what it bought back or the operator won playing; if the operator could mint cards, players' cards would not sell. Its offers can be bought over Fiber too: the shop locks the card for the buyer by itself and is paid over the operator's own channel ([how](docs/FIBER.md#the-operators-shop), [over Fiber](docs/FIBER.md#the-shop-sells-over-fiber)).
- **Cosmetics, the EMB sink.** Ember colours, table tints and card frames, each a token the operator issues and the shop sells for EMB. They change looks, never rules: the in-run items (borrowed pages and arcana) are bought with Fire inside a run, and only Ledger cards carry over between runs. The shop's spread and cosmetics take back the EMB that bounties issue ([how](docs/FIBER.md#cosmetics)).
- **No server for play.** The site is static: it talks to the public testnet RPC and to the player's wallet through the CCC connector (JoyID, MetaMask, UniSat, OKX and others). The whole site is also stored on testnet in CKBFS files: a 30 KB loader page reads the hall's files, and a service worker reads every other file from the chain when the game asks for it, each checked against its sha256 ([docs/CKBFS.md](docs/CKBFS.md)).

## Try it in three minutes

1. Open https://akane-cn.github.io/embers/ and press **Connect wallet (testnet)**.
2. **Start a run.** The Black Ledger is **On chain**. If the wallet has under about 700 CKB, press **Get a starter grant**: one transaction, no signature, once per address.
3. Press **Open on chain** and sign once. When the block lands, the run starts on its seed, and the commission shows.
4. Play: select cards and **Play** or **Discard**; spend Fire to **Stoke**; shop at the Midnight Auction between fights. Settings → Animation speed ×4 speeds things up. **Menu → Abandon run** ends a run at once.
5. On the result screen, press **Record and claim** and sign once. The script replays your tape. The page then claims the reward by itself with no signature, and the mint lock mints it. Each step links to the testnet explorer.

**Duels:** title screen → **Duels**. Offer a stake (and the stake you want back), or accept a challenge; play the same seed as your rival, then **Commit**, **Reveal** and collect.

No wallet? **Practice** mode is the same game, offline. **Tapes** replays and verifies any finished run.

## Where to see Fiber

The walkthrough above stays on L1 on purpose. Going through Fiber needs EMB from the operator and a few block confirmations for each claim, so a first run does not ask for it. Fiber is in the product all the same: after **Record and claim**, the result screen offers **Collect bounty**, paid over Fiber (on L1 through a claim cell when you have no node, about three minutes), and the market and the card atelier sell over Fiber to players who set their own node. What a web page cannot show is recorded in the films (each link opens the film at that moment):

- **A bounty's three endings**
  - paid with no node, no channel and no CKB, through a claim cell on L1: short [0:07](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=7) · explainer [2:01](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=121)
  - paid over the player's own channel, in three seconds: short [0:24](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=24) · explainer, recorded [2:27](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=147)
  - unclaimed, back to the operator: explainer [2:44](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=164) · technical [1:55](https://akane-cn.github.io/embers/media/films/embers-tech.mp4#t=115)
- **Buying over Fiber**
  - between two players, an atomic swap: short [0:34](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=34) · explainer [3:46](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=226)
  - from the operator's shop: short [0:54](https://akane-cn.github.io/embers/media/films/embers-short.mp4#t=54) · explainer, recorded [4:31](https://akane-cn.github.io/embers/media/films/embers-explainer.mp4#t=271)

Every transaction behind them, with its explorer link, is in the testnet table of [docs/FIBER.md](docs/FIBER.md#on-testnet).

## How a run flows

```mermaid
flowchart LR
  A["Open<br/>run cell, player's lock<br/>(cards checked)"] --> B["Seed<br/>block hash + out point"]
  B --> C["Play in the browser<br/>Rust engine as WebAssembly"]
  C --> D["Close<br/>tape in witness → embers-run replays it<br/>→ result cell"]
  D --> E["Claim<br/>burn result → embers-mint mints<br/>the card or shards"]
  G["Sponsor pool<br/>embers-sponsor"] -- "paid straight to the address,<br/>no signature, once per address" --> H["New player's wallet"]
  H --> A
  E -- "cards won" --> F["Duel · embers-duel<br/>stake cards, same seed<br/>commit → reveal (replayed) → winner takes both"]
```

## On testnet

| Script | Code hash (`data2`) | Size |
| --- | --- | --- |
| `embers-run` (type) | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | 42,304 B |
| `embers-mint` (lock) | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | 22,432 B |
| `embers-sponsor` (lock) | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` | 4,048 B |
| `embers-duel` (type and lock) | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | 58,784 B |
| `embers-result` (lock) | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | 4,912 B |
| `embers-offer` (lock) | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | 4,168 B |

Cards were reset on testnet twice on 2026-12-14. First, `embers-mint` was redeployed to fix R3-V2 ([SECURITY](SECURITY.md#after-round-5-r3-v2-fixed)). The run type's args name the mint code hash, so they changed, and so did the type of every card and of Ash shards. Then `embers-run`, `embers-mint` and `embers-duel` were rebuilt smaller, with the same rules, and redeployed ([devlog, part 18](docs/devlog/2026-12-14-f.md)). The mint lock's args name the run code hash, so the card and shard types changed again. Cards and shards minted before are no longer the game's. EMB and the cosmetics did not change. The evidence below from before these resets used the old types.

Cell deps, the run type's args, token type hashes and the sponsor pool are in [contracts/deployments/testnet.json](contracts/deployments/testnet.json). Evidence, each on the testnet explorer:

| What | Transactions |
| --- | --- |
| A run cleared, its L1 card minted; the next run brought that L1 | [open](https://testnet.explorer.nervos.org/transaction/0x5e55e8f866b110705490433e25c126d2e177833d64dad05ac7e2838e54bda2ee) · [close](https://testnet.explorer.nervos.org/transaction/0x6c5a7b0ec5446758f4b875ab153e1cecbbf07a552d5baeb6c4c59b2c10447616) · [claim](https://testnet.explorer.nervos.org/transaction/0x5ae5b6ef15454b1c8bb61f930ce90f746339752926fe304464a80a84bed8b65b) · [open with L1](https://testnet.explorer.nervos.org/transaction/0xe46e5f034c941fb7123750df1a425fcc44636827f089609f6c30aba59d547246) |
| A brand-new wallet with 0 CKB: grant, a second grant refused, then a run and its reward, all with no CKB of its own | [grant](https://testnet.explorer.nervos.org/transaction/0x87aab7b00d928fe957e4dcba4c73c6b8003c3cb77ae739ff71d46f97e9d415c6) · second grant refused by the page and by the lock (52) · [open](https://testnet.explorer.nervos.org/transaction/0x9ff9b1abc873d79d6f07645c68c8479689e471201ac855bc607ab58f7badfc88) · [record](https://testnet.explorer.nervos.org/transaction/0xd2e961b4c323ab026cc7269a6acb654025cb6f19f38b7b626ab30ae5d2806193) · [3 shards claimed, no signature](https://testnet.explorer.nervos.org/transaction/0xa169a166987c56b05caa3fb00ca8c058d67af71e4df1df94dc93af5958e9b054) · [report](reports/newcomer-grant.json) |
| A duel: A stakes an L2, B stakes 2 shards, both play the same seed; the script replays both reveals; the winner takes both | [offer](https://testnet.explorer.nervos.org/transaction/0xe2bc64e533a38fbdfcd32f47aaaf984c59a1aefe342af8a8a7303471a82a52de) · [accept](https://testnet.explorer.nervos.org/transaction/0xdec63a00d2ed48038ad8773c7b16bf16cef2e0c3719744507369f5bef407ab92) · [reveal A](https://testnet.explorer.nervos.org/transaction/0x6dac7a57cf0c8d23aaf1867f21085b3acd696f97fb3fa29e3b823f180d83455c) · [reveal B](https://testnet.explorer.nervos.org/transaction/0xd65e7e13a7c321191cc43504079a2fa47b0d015b41c9fe02191ba10580d0a10f) · [resolve](https://testnet.explorer.nervos.org/transaction/0xf793aaf2db61b1d539caba5817406ad07d1b9cc60c36d21546f3e82486c81d5d) · [all the ways a duel ends](reports/chain-duel-paths.json) · [another duel B won](https://testnet.explorer.nervos.org/transaction/0x02e05afbc423b465ef930461afae18b0155e1f505b9effd61ea7235cdc345c14) |
| The whole 4.6 page (274 files, 37.5 MB) in CKBFS files, read back file by file against each sha256 | [index](https://testnet.explorer.nervos.org/transaction/0x6493c22fa59b535dc6d50ffcdf1699a1406c8f246a254538c13775c5d0215d84) · 198 content transactions over 8 CKBFS files · [record](reports/ckbfs-site.json) (the earlier 2.3 MB mirror: [record](reports/ckbfs-mirror.json)) |
| A bounty in EMB, and a card sold for EMB, through the real pages | Bounty, path B: [claim cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [856 EMB claimed, no signature](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396) · Trade: [card locked](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → [seller collected](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → [buyer claimed the card](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310) · [all records](docs/FIBER.md#on-testnet) |
| A card bought with EMB on L1: one transaction, the seller signed nothing, the buyer once | L1 card at 250 EMB: [offer cell](https://testnet.explorer.nervos.org/transaction/0xe8139c19ee1917e8b525d9f7f976064ce208676163116f2ee9a9b9a04588c520) → [bought](https://testnet.explorer.nervos.org/transaction/0x6cde4de04a5f2d5a2949aae71150730b0d64229647a7d05abb0b7e5a0e145306) · a second listing withdrawn ([offer cell](https://testnet.explorer.nervos.org/transaction/0x0cb8ec609dba8453612e914bb9e5e71894cc1447b211a8c00d0da94d951aeee3)) · [record](reports/market-l1.json) |
| A card bought over Fiber from an offer cell | L2 at 250 EMB: [offer cell](https://testnet.explorer.nervos.org/transaction/0x41994474dd07a624ade6251b36d14c49a3bd56a91bdeec7b3e2a1b58d29bc86c) → [locked for the buyer](https://testnet.explorer.nervos.org/transaction/0x20675f64d90b858a42b493b177bc37e3fb43b94778cb0cfd34ea72bd2dab4d1c) → paid over Fiber → [claimed with the preimage](https://testnet.explorer.nervos.org/transaction/0x40d73285d8b7112887c1e5712fef553aef8013f2d17fa5b9d0eddcd9e06ccdd8) · [record](reports/market-fiber.json) |
| The operator's shop and a cosmetic | The shop [bought an L4 on L1 at 400 EMB](https://testnet.explorer.nervos.org/transaction/0xc67dd2a978cbaae731c01f772ff2a3b1443835e27534c9ac8bde3266775f150c) and listed it again at 600 · the player bought Cold flame on L1 and equipped it · cosmetics [minted](https://testnet.explorer.nervos.org/transaction/0x4546c2ca7fb9070c3c6af6300c6ba0fc11f91df188bda0b4ca31a744c8e51e6c) · [record](reports/shop.json) |
| The shop selling over Fiber, through the real page (a local operator, LSP and nodes) | Path A: Vigil Flame at 300 EMB [locked for the buyer](https://testnet.explorer.nervos.org/transaction/0x16372eee0cd244da0cacc079cacd102d30adc8789fcf0eefa6f85a459e6b02e6) → paid from the player's node → collected over the operator's channel → [claimed with the preimage](https://testnet.explorer.nervos.org/transaction/0x9723de868838a07017ffcd3752076388fc2d7f88647591bb19b1de0b7e7f2062) · the Garden Court card set at 480 EMB the same way · Path B: [locked](https://testnet.explorer.nervos.org/transaction/0xd331e60bdf8246a39eeabb64cacc45c12c4aa9c8ec53accb54bc6659e9b9f0b3) → [claim cell](https://testnet.explorer.nervos.org/transaction/0x7beba4c86eba1e9975e44528ec72b54a82e851d81de1aee44c45b32318ca29ba) → [the shop collected](https://testnet.explorer.nervos.org/transaction/0xf9a4457117d6828ac06fc14117296a28948d394c34d2603d261dbbf92351e7dc) ([details](docs/FIBER.md#on-testnet)) |
| A Fiber bounty in CKB (before EMB), each ending, through the real page with real Fiber nodes | A: [result](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7), forwarded over the player's channel · B: [claim cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [claimed, no signature](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0) · C: [claim cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [refunded](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9) · [all records](reports/fiber-bounties.json) |
| One signature per run: the result cell under the keyless result lock, claimed with no signature | [record (the one signature)](https://testnet.explorer.nervos.org/transaction/0x4638c5f7aaaff0ed2a3c755d7f9ed8a187e8361b2b688dacfa04dddb00b4d620) → [claim, no witness at all](https://testnet.explorer.nervos.org/transaction/0xbd7fe31cf878ca75d21f78e8db37f995a6ef0630cdead5f9d8a8ec4365ae6a97) · [record](reports/one-signature.json) |
| The JoyID lock accepting the game's layout (signature in witness 0, tape in witness 1) | [close](https://testnet.explorer.nervos.org/transaction/0xe0fbf40bfb358a2b53165f3a4ff4eb49ca87648ae77fce04b74395925c571cff) |

The node refused, as it should: a forged result (script error 14), an over-mint (35), a run bringing a card not held (16), a commit in the other player's name (63), a copied tape (71), a duel resolution paying the loser (73), and, as a dry run after the mint redeploy, every mint cell spent back to itself with nothing owed (37). Records: [reports/](reports/).

## Tests

| Suite | Count | What |
| --- | --- | --- |
| Rules engine (`engine/`) | 37 | Hands, scoring, Fire, tapes, cell layouts, payouts, commission odds, duel layouts and ranking; property tests over 200 seeded bot runs (determinism, tape mutations, decoder fuzzing, invariants after every action), golden snapshots and the digest of every event ([engine](engine/README.md#tests)) |
| Scripts in CKB-VM (`contracts/tests`) | 134, and 5 ignored (known cases) | Every accepted and refused shape of open, close, claim (signed and keyless), grant (once per address), duel and offer, with the real xUDT binary; five rounds of attacks on each script and on several in one transaction ([SECURITY](SECURITY.md#adversarial-testing-2026-12-13)) |
| Operator (`operator/`) | 119 | Bounties (5): the table, a real result cell decoded, one payment per result to the player who played it, confirmations, daily cap, retry. The board (10): a listing is the offer cell on chain, found by the scan, one listing per cell, an L1 purchase recorded only if paid in full, a spent offer cell leaves the board, no cancel route. The shop's sales over Fiber (7): the lock and the board's acceptance, collection over the operator's node, a wrong amount or coin, the refund at expiry and none once paid, a restart, a foreign invoice and an oversized buyer, registering for L1 only. Attacks (85, five rounds) on the API, the board, the shop and bounties. Caching (2): the CORS max-age, and ETag/304 with the node-key cache |
| Game (`game/`) | 206 | Whole runs through the WebAssembly interface (every tape verifies); duel cell data and ranking; the page against a lying board, LSP and operator, and a malicious seller (five rounds); every character in the source is in the game's font; poll pacing; skins (every skin validates, and the rule text generated from the defs states their numbers: an override that states other numbers is refused) |
| Browser, simulated chain | 1 script, 52 checks | `game/tests/e2e/mock-flows.cjs`, offline and deterministic, about 45 s: mock wallet connect, disconnect and reset; the starter grant; an on-chain run played by a bot, recorded and claimed with one signature; a practice run; every secondary screen; duels from offer to settlement; a reload that keeps the history. Every non-local request is blocked and counted. The market is skipped: it needs the operator's board |
| Browser, performance | 1 script | `game/tests/e2e/perf.cjs`: first-load bytes (gzip), requests and time to the title screen; CKB RPC requests while connecting a wallet; requests per minute while idle (no wallet, a wallet, Fiber registered, a hidden tab). `BUDGET=1` fails the run over budget ([below](#performance-and-cost)) |
| Browser, on testnet | 11 scripts | Two players' runs; one signature per run; a 0-CKB newcomer; a duel between two wallets; the JoyID popup up to its gate; the site loaded from CKBFS; a Fiber bounty's three endings (in CKB and EMB); a card trade between two pages (the earlier swap); the market through offer cells, bought on L1 or over Fiber; the shop's buy-back and a cosmetic bought and equipped; the shop's card and card set bought over Fiber from the 4.6 page ([record](reports/shop-fiber.json)) |

On every push to `main`, the [Tests workflow](.github/workflows/tests.yml) runs the engine tests, the operator tests, the game's unit tests, build and first-load budget (`npm run budget`), and the browser run on the simulated chain. The contract tests (CKB-VM) and the testnet runs stay local: they need the RISC-V toolchain and testnet keys. How to run the browser tests: [game/README](game/README.md#browser-tests).

Balance was tuned by simulating thousands of runs (`engine/crates/embers-sim`). A competent bot clears about 52% of runs with no Ledger cards and about 78% with three; see [RULES §15](docs/RULES.md#15-balance-and-testing). `embers-audit` plays every combination of Page cards and flags broken sets and dead cards ([engine/audits](engine/audits/README.md)). A build-aware bot, `builder`, clears 99% of runs with no Ledger cards at the rules' Dues: the targets were set with a weak bot, and a redesign (v4) is under review ([engine](engine/README.md#simulator-and-bots)).

## Performance and cost

Measured in a real browser with `perf.cjs`, on the same machine and the same testnet setup, before and after three rounds of optimization:

| Measure | Before | After |
| --- | --- | --- |
| First load (gzip) | 2556 KB in 53 requests | 567 KB in 13 requests |
| Requests per minute, idle with Fiber registered | 45 | 6 |
| CKB RPC requests to show a connected wallet | 20 | 7 |

The art is stored as indexed-colour PNGs, the font is cut to the characters the game shows, the wallet connector and the battle board load on demand, and background polls slow down while nothing is moving. All numbers: [after](reports/perf.json), [before](reports/perf-before.json). How it was done: [devlog, part 17](docs/devlog/2026-12-14-e.md).

## Repository

| Path | What |
| --- | --- |
| [client/](client/README.md) | The game page the site serves: the art team's 4.6 client (canvas, WebGL, music) in Chinese, English and Japanese, on the engine's rules; its chain screens bundle `game/src`'s chain code |
| [game/](game/README.md) | The earlier page (React, PixiJS, GSAP, Howler) and the wallet, transaction and Fiber code in `src/chain/` and `src/game.ts`, which the 4.6 page reuses |
| [engine/](engine/README.md) | The Rust rules engine, the WebAssembly wrapper and the balance simulator |
| [contracts/](contracts/README.md) | `embers-run`, `embers-mint`, `embers-sponsor`, `embers-duel`, `embers-result`, `embers-offer` and their CKB-VM tests |
| [art/](art/README.md) | 162 sprites, drawn from code in the setting's 12-colour palette |
| [scripts/chain/](scripts/chain/) | Deploy and end-to-end scripts for testnet |
| [operator/](operator/) | The operator's API (Fiber bounties, the card market's board, the shop) and LSP runner ([docs/FIBER.md](docs/FIBER.md)) |
| [scripts/fiber/](scripts/fiber/) | Local Fiber nodes against testnet for tests and demos; issuing the game coin and the cosmetics; the video stitcher and explainers |
| [packs/](packs/) | Game packs: Embers' rules, texts and cards as data, and the example *Lantern Fair* ([docs/FRAMEWORK.md](docs/FRAMEWORK.md)) |
| [scripts/ckbfs/](scripts/ckbfs/) | Publish the site to CKBFS a file at a time, incrementally, and read it back ([docs/CKBFS.md](docs/CKBFS.md)) |
| [docs/](docs/) | [Rules](docs/RULES.md), [product requirements](docs/PRD.md), [devlog](docs/devlog/) |
| [DEPLOY.md](DEPLOY.md) | Full deployment, written for an AI agent |
| [SECURITY.md](SECURITY.md) | Trust model, known limits, dependency audit |
| `server/`, `web/`, [docs/archive/](docs/archive/chest-hunt.md) | *Chest Hunt*, this repository's first stage, which proved the claim-cell mechanism with Fiber |

**Build the game page** with [Bun](https://bun.sh): `cd game && npm ci && cd ../client && bun install && bun build.mjs --web` (then serve `client/web/`); `bun run test` runs its QA scripts ([details](client/README.md)).

**Work on the earlier UI** with Node only: `cd game && npm ci && npm run dev`. `npm run dev:mock` simulates the wallet and the chain, so every screen works offline ([details](game/README.md#working-on-the-ui)).

**Make your own game with it.** The rules (numbers, and what each card does in a small vocabulary), the texts in three languages, the art and the music are data: a game pack under [packs/](packs/). `node packs/build.mjs <name>` turns one into its engine, plays the bots over it and builds its page; [packs/lantern](packs/lantern) is a worked example in about 100 lines of JSON. The guide: [docs/FRAMEWORK.md](docs/FRAMEWORK.md).

**Reskin the pixel client** (`game/`) (names, flavour text, art, sounds) without touching the rules: [docs/RESKIN.md](docs/RESKIN.md).

## Limits

- **Testnet only.** The sponsor pool gives one grant per address, not per person: a new address is free, so someone with many wallets can draw many grants. That is fine on testnet; mainnet would need an identity check off chain and smaller grants.
- **A solo seed can be searched.** A player can replay a solo run's public seed offline before closing it. The result is still exactly what the tape says, but the best line can be found. In a duel both players get the same seed and the same time, so there the search is fair.
- **JoyID's popup is tested by hand.** It rejects automated (virtual) passkeys. The on-chain JoyID lock is tested automatically and accepts the game's transactions.
- **One server runs the operator and the LSP.** The live site's Fiber features (bounties, card trades over Fiber, the shop selling over Fiber) run against the project's own operator on testnet: the operator API and its Fiber node at `operator.war.md`, the LSP at `lsp.war.md`, on one server. In production the LSP would be an independent liquidity provider ([docs/FIBER.md](docs/FIBER.md#deployment-shape-an-independent-lsp)). Paying over Fiber needs the player's own Fiber node with an EMB channel to the LSP, reachable from the page (CORS); without one, bounties and sales arrive on L1 instead (path B).
- **Card art is in English only.** Card names and texts appear in Chinese in the tooltips, and everything else in the game is in both languages.

## Credits

Original game: setting from the *Cinder Ledger* (余烬账本) design document, with all rules, cards, numbers and art made for this project. The genre (poker hands with chips × mult) is a reference only. The claim cell comes from [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell). The pixel font is [Fusion Pixel](https://github.com/TakWolf/fusion-pixel-font) (SIL OFL 1.1). The wallet connector is [CCC](https://github.com/ckb-devrel/ccc).

## License

[Apache 2.0](LICENSE)
