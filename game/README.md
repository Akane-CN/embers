English | [中文](README.zh-CN.md)

# Embers · game client

The playable game: React for the menus, PixiJS for the board, GSAP for the animation, Howler for the sounds. The rules are not here: every action goes to the Rust engine (`engine/crates/embers-wasm`) compiled to WebAssembly, and the board only plays back the events the engine returns. The same engine compiles to RISC-V for on-chain verification.

The first load is kept small. The wallet connector (CCC's modal and wallets; `src/wallet.ts`, `src/ui/WalletProvider.tsx`) is a separate chunk: it loads at boot only if a connection was saved, otherwise at the first "Connect wallet" click. The battle board (Pixi and GSAP) is another chunk, prefetched while the title screen is idle, and the sounds load on the first click or key. Background polls (the Fiber receiver, the market) are paced by `src/pace.ts`: every 4 s while something is moving, otherwise every 30 s, and every 60 s in a hidden tab.

## Working on the UI

Node alone is enough: the engine (`public/embers.wasm`) is committed, and no service has to run.

```bash
npm ci
npm run dev
```

The page reloads as you edit. Practice mode plays fully offline.

| Command | What it gives you |
| --- | --- |
| `npm run dev` | The game; practice offline, and on chain when the testnet is reachable |
| `npm run dev:mock` | The same with a **simulated chain**: a mock wallet, mock transactions and blocks with short delays, so the wallet, progress and reward screens work with no network and no wallet. A "MOCK CHAIN" tag shows it; ↺ resets it |
| `?mockchain` on the dev server | The simulated chain without restarting, e.g. `localhost:5173/?mockchain`. `?mockchain=rich` starts with every card and 5,000 CKB. Builds ignore it, so a link to the live site can never show a fake wallet |
| `npm test` | Whole runs through the WebAssembly interface; every tape must verify. Also the page's market and Fiber code against a lying board, LSP and operator (`tests/vuln*.test.ts`, five rounds; 203 tests in all) |
| `npm run build` | The static site in `dist/` |
| `npm run budget` | After `npm run build`: the gzip size of the first load (what `index.html` loads, plus the atlas, the title background and the engine) against budgets; fails when a part is over. The Pages build and the CI workflow run it |

Where things are:

| To change | Edit |
| --- | --- |
| The fight board, cards, animations | `src/pixi/board.ts` |
| Menus, auction, results, modals | `src/ui/*.tsx`, `src/styles.css` |
| Interface texts in both languages | `src/i18n.ts` |
| Names, flavour text, art and sounds of cards, suits, collectors (the skin; rule text is generated) | `src/skin/*.json` ([docs/RESKIN.md](../docs/RESKIN.md)) |
| What happens on an action, saves, replays | `src/game.ts` |
| Chain transactions, and the simulated chain | `src/chain/chain.ts`, `src/chain/mock.ts` |
| Duels: screen, flow, transactions, cell data | `src/ui/DuelScreen.tsx`, `src/chain/duel.ts` (with a mock rival on the simulated chain), `src/chain/duelTx.ts`, `src/chain/duelCodec.ts` |
| Art | `../art/tools/` (drawn from code), then `npm run sync` |

In the browser console, `embers.store.getState()` shows the whole UI state, and `embers.game` exposes the actions, for example `embers.game.act([3])` to Stoke. Settings → Animation speed ×4 makes runs quick.

After changing the Rust engine, rebuild it, then `npm run sync` copies the fresh build into `public/`. Commit `public/embers.wasm` together with the engine change:

```bash
(cd ../engine && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)
```

`npm run sfx` regenerates the sound effects (synthesized from code).

The game's font, "Embers Pixel" (`public/fonts/embers-pixel/`), is Fusion Pixel 12px cut down to the characters the game shows. Fusion Pixel's block subsets stay behind it in the CSS, fetched only for a character it lacks. After changing any text, rebuild it and commit the outputs; `tests/font.test.ts` fails while a character in `src/` is missing from the font:

```bash
pip install fonttools brotli
python3 scripts/subset-font.py
```

## What is in it

- Title, Black Ledger (choose up to 3 Ledger cards; on chain, the wallet's card tokens), the run commission drawn from the seed when the run opens, the fight board, the Midnight Auction, the result screen, How to play, How it works, Tapes (replay and verify any tape), Settings. English and Chinese.
- Keys in a fight: 1–8 select (in the order shown), Enter play, D discard, S stoke, Esc clear.
- The hand is shown sorted by rank; under the Brass Councillor it keeps the drawn order, because his rule discards the rightmost card.
- Saves to IndexedDB on this device: the collection (stands in for card-token balances), the run in progress (stored as its tape and rebuilt by replay), and up to 40 finished tapes. A run that still has a result, a claim or a bounty to collect is kept beyond that, and by **Erase local save** too, and its bounty secret is also saved under its own key until the bounty arrives. Tabs share the history: each change is merged with what is stored, one record at a time.

## On chain (testnet)

Connect a wallet from the title screen (the CCC connector: JoyID, MetaMask, UniSat, OKX and others) and the Black Ledger switches to **On chain**:

- The collection is the wallet's tokens. Only cards the wallet holds can be brought.
- **Open on chain** sends the run-opening transaction and starts the run on the seed of the block that commits it.
- After the run, **Record and claim** sends two transactions: the result (the script replays the tape) and the claim (the mint lock mints the reward).
- Unclaimed results in the wallet are listed with a **Claim** button.

About 700 testnet CKB covers a run. A wallet with less gets a **starter grant** button: 1,000 testnet CKB that the sponsor pool pays straight to the wallet's address, in one transaction that needs no signature and no CKB, once per address; an address that already had its grant is told so (see [contracts](../contracts/README.md#new-players-with-no-ckb-the-sponsor-pool)). The grant pays for the run's L1 state, not for Fiber: the run cell, then its result cell, holds about 390 CKB, which comes back when the result is claimed, and each reward's token cell keeps about 142 CKB with the card or shards. So 1,000 CKB covers a run with room for a couple of rewards and the fees. Fiber bounties need none of it: on path B the claim cell pays its own fee and the LSP fronts the coin cell's capacity, and the LSP opens the channels. The faucet link stays as another way. Every transaction shows its steps (build, sign, send, wait for a block) with an explorer link. **Practice** keeps the offline mode and its local collection.

The wallet signs in witness 0 on a plain cell of the player's; the run cell's own witness carries only the tape, so no wallet can disturb it. The code is in `src/chain/chain.ts`. Pages hosted inside a sandbox that blocks outside requests (such as a claude.ai artifact) cannot reach the network and offer practice only.

## Market and cosmetics

With an operator configured, the title screen offers **Market** (`src/ui/MarketScreen.tsx`). Listing a card locks it on L1 in an offer cell, with one signature; the operator's board finds the cell on chain, so nothing else is posted. Every listing can be bought two ways: with EMB the wallet holds on L1, in one transaction and one signature, with no channel and no step from the seller; or over Fiber, from the EMB in the buyer's own node's channel, once the seller clicks **Lock for buyer** and the page locks the card for that buyer. The page acts only on offers this device listed or took, kept in `localStorage`. The seller can withdraw an offer nobody has taken, by spending its cell on L1; the page refunds a card locked for a buyer who never pays once the lock expires, with no signature. The operator's shop shows its offers with a tag, and a card at its buy-back price can be sold to it with one button ([docs/FIBER.md](../docs/FIBER.md#card-trades-buy-on-l1-or-over-fiber)).

Cosmetics (`src/cosmetics.ts`) change looks, never rules: ember colours, table tints and card frames, bought for EMB like a card. The player equips one per kind under "My cosmetics"; the page applies only what the wallet holds, and drops one the wallet no longer holds.

## Browser tests

Two Playwright scripts in `tests/e2e/` run against a preview of a build. Playwright is not a dependency of the game; install it as the CI workflow does: `npm install --no-save playwright@1 && npx playwright install chromium`.

**On the simulated chain** (`mock-flows.cjs`): the whole game offline, with no network and no key, in about 45 s. The page's random numbers are seeded, so the bot plays the same runs each time. Every request to a host other than localhost is aborted and counted: the mock build must make none. Run it after every refactor; the CI workflow runs it on every push.

```bash
npm run sync && VITE_MOCK_CHAIN=1 VITE_TEST_HOOKS=1 npx vite build --outDir dist-mock
npx vite preview --outDir dist-mock --port 4175 --strictPort --bypass-lock   # --bypass-lock: another preview may run
node tests/e2e/mock-flows.cjs
```

It covers boot; mock wallet connect, disconnect and reset; the starter grant; a run opened on chain, played, recorded and claimed with one signature, and shown in the tapes; an offline practice run; every secondary screen; duels (offer, withdraw, matched by the mock rival, play, commit, reveal, settle); and a reload that keeps the history, the profile and the run record. The card market needs the operator's board and has no mock, so it is skipped. The report goes to `reports/mock-flows.json`.

**Performance and cost** (`perf.cjs`): what the page downloads before it can be played, how long that takes, and how many requests it keeps making to the CKB RPC, the operator and the LSP while it sits idle.

```bash
npm run build:test && npx vite preview --outDir dist-test --port 4174
node tests/e2e/perf.cjs   # load, and idle without Fiber
# also idle with a wallet and with Fiber (../scripts/fiber/env.mts running):
OPERATOR=http://127.0.0.1:18400 RELAY=http://127.0.0.1:18114/ TESTNET_KEY_FILE=… node tests/e2e/perf.cjs
```

`IDLE_S` (default 60) sets each idle window. `BUDGET=1` fails the run when a number is over its budget. The report goes to `reports/perf.json`; `reports/perf-before.json` is the baseline from before the optimization rounds ([devlog, part 17](../docs/devlog/2026-12-14-e.md)).

## Testing with JoyID

JoyID's popup cannot be driven to the end automatically: it rejects the WebAuthn credential of a virtual authenticator by its AAGUID. `tests/e2e/joyid-canary.cjs` checks everything up to that point on the live page (connector, popup, `window.opener`, WebAuthn) and expects JoyID's gate. `../scripts/chain/joyid-lock.mts` signs as a JoyID native key would and checks that the real JoyID lock accepts the game's open, close and claim transactions. See the [devlog](../docs/devlog/2026-12-12.md).

## Practice mode

Practice runs offline: the seed is random, the collection lives on this device, and payouts are granted after a local verification of the tape. The Settings switch "own every Ledger card" applies to practice only.

## Layout

| Path | What |
| --- | --- |
| `src/engine.ts` | WebAssembly wrapper (plain C ABI, JSON out, actions in tape encoding) |
| `src/wallet.ts`, `src/ui/WalletProvider.tsx` | The wallet connector, loaded on demand |
| `src/pace.ts` | How often the background polls run |
| `src/game.ts` | Run controller: apply, animate, save, replay, commission payout |
| `src/pixi/board.ts` | The fight board and its event animations |
| `src/ui/` | React screens and overlays; `Auction.tsx` is the Midnight Auction |
| `src/skin/`, `src/content.ts`, `src/ruletext.ts`, `src/i18n.ts` | Names and art (the skin), rule text generated from the engine's defs (`src/generated/defs.json`, written by `npm run sync`), interface texts |
| `src/chain/fiber.ts`, `src/ui/FiberScreen.tsx` | Fiber bounties: register with the LSP, ask the operator, forward over the player's node (path A) or claim on L1 (path B) ([docs/FIBER.md](../docs/FIBER.md)) |
| `src/chain/offerTx.ts`, `src/chain/swap.ts`, `src/ui/MarketScreen.tsx` | The market: offer cells on L1 (pure transaction builders, shared with the operator's shop), purchases on L1 or over Fiber |
| `src/cosmetics.ts` | The cosmetics catalog and what is equipped |
| `public/ckbfs/` | The loader for the copy on chain: it reads the site from a CKBFS file and serves it with a service worker ([docs/CKBFS.md](../docs/CKBFS.md)) |
| `public/fonts/fusion-pixel-12/` | [Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font) 12px, SIL Open Font License 1.1 (`OFL.txt`) |
| `public/fonts/embers-pixel/` | "Embers Pixel": Fusion Pixel cut to the game's characters by `scripts/subset-font.py`, under the same license (`OFL.txt`) |
| `scripts/check-budget.mjs` | The first-load budget (`npm run budget`) |
| `tests/e2e/` | Browser tests: the simulated chain, performance, and the testnet runs |
