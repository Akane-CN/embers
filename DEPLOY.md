English | [中文](DEPLOY.zh-CN.md)

# Deploying Embers (instructions for an AI agent)

You are deploying **Embers**, a deck-building game whose runs are verified on CKB. The deployment has two halves:

- **On chain (CKB testnet):** six scripts, plus a sponsor pool for new players.
- **Off chain:** one static website. There is no server, no database and no API key: the page talks to the public testnet RPC and to the player's wallet.
- **Optional:** the operator's Fiber bounty service (step 7): a Fiber node, an LSP and a small API on a server.

Work through the steps in order. Each step says how to check it before you go on. Report the items in [Report back](#report-back) at the end.

## Pick the scope

- **Site only.** Use the scripts already on testnet: skip steps 3–4 and keep `contracts/deployments/testnet.json` as it is. No CKB is needed.
- **Everything (default).** Deploy your own copies of the scripts and fund your own sponsor pool, then publish the site against them. Needs about 162,000 testnet CKB, which is free from the faucet (step 2).

Do the full deployment unless your user asked for site only.

## 0. Requirements

| Tool | Version | For |
| --- | --- | --- |
| git | 2.42 or newer | the repository uses the SHA-256 object format |
| Node.js | 22 | the game, the deploy scripts |
| Bun | 1.4 | the game page (`client/`): its build and QA scripts |
| Rust | stable, with targets `riscv64imac-unknown-none-elf` and `wasm32-unknown-unknown` | the engine and the scripts |
| clang and llvm-ar | 18 | `ckb-std` compiles some C for RISC-V |
| Chromium with Playwright | any | optional, for the browser tests |

```bash
rustup target add riscv64imac-unknown-none-elf wasm32-unknown-unknown
```

If outbound HTTPS goes through a proxy, prefix Node commands with `NODE_USE_ENV_PROXY=1`.

## 1. Get the code, build and test it

```bash
git clone https://github.com/Akane-CN/embers && cd embers
```

To publish with GitHub Pages under your user's account, fork the repository first and clone the fork. The commands are the same.

Build and test the rules engine:

```bash
(cd engine && cargo test --release -p embers-core && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)
```

Build the six scripts. Every `.cargo/config.toml` already points the C compiler at clang:

```bash
for s in embers-run embers-mint embers-sponsor embers-duel embers-result embers-offer; do (cd contracts/$s && cargo build --release) || break; done
```

Run the script tests in CKB-VM:

```bash
(cd contracts/tests && cargo test --release)
```

Install and test the root scripts and the game, then build and test the game page (`client/`, the 4.6 art client;
its chain screens bundle `game/src`, so `game` is installed first):

```bash
npm ci
(cd game && npm ci && npm test)
(cd engine && cargo build -p embers-bridge --release --target wasm32-unknown-unknown)
(cd client && bun install && bun run test)
```

**Check:**
- 36 engine tests, 134 script tests (and 5 ignored on purpose: known cases, see [SECURITY.md](SECURITY.md#known-not-fixed)) and 203 game tests pass.
- `bun run test` in `client/` prints five lines ending in `OK` or `passed`, the last `… texts and 52 card titles have Japanese.`
- The six binaries exist under `contracts/*/target/riscv64imac-unknown-none-elf/release/`.

## 2. A testnet key and testnet CKB (full deployment only)

Create a key outside the repository. Never commit it, print it or paste it anywhere:

```bash
npx tsx scripts/chain/new-key.mts ~/.embers/testnet.key
```

```bash
export TESTNET_KEY_FILE=~/.embers/testnet.key
```

Print the address and balance:

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/address.mts
```

Fund the address from the public testnet faucet. It gives 10,000 CKB per claim, with a monthly limit per address:

```bash
ADDR=$(NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/address.mts | awk '/^address/{print $2}')
for i in $(seq 1 19); do curl -s -X POST https://faucet-api.nervos.org/claim_events -H 'content-type: application/json' --data "{\"claim_event\":{\"address_hash\":\"$ADDR\",\"amount\":\"10000\"}}" >/dev/null; done
```

Check the remaining allowance:

```bash
curl -s "https://faucet-api.nervos.org/claim_events?address_hash=$ADDR" | grep -o '"remaining":[0-9]*'
```

**Check:** the balance reaches about 162,000 CKB. Claims arrive within a few minutes.

What the CKB pays for:

| Item | CKB |
| --- | --- |
| Code cells for `embers-run` and `embers-mint` | about 72,600 |
| 7 mint cells | about 750 |
| Code cell for `embers-sponsor` | about 4,100 |
| Code cell for `embers-duel` | about 62,600 |
| Code cell for `embers-result` | about 5,000 |
| Code cell for `embers-offer` | about 4,200 |
| Sponsor pools (default: 1 × 10,000) | 10,000 |
| End-to-end tests (runs and a duel) | about 3,000 |

Code cells cost one CKB per byte. To spend less, fund smaller pools in step 3.

## 3. Deploy on chain (full deployment only)

Deploy `embers-run` and `embers-mint`, and create one mint cell for each token:

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy.mts
```

Deploy `embers-sponsor` and fund the pool cells. The arguments are the number of partitions (one pool cell each, so each serves its own share of addresses) and the CKB in each pool; the defaults are 1 and 10000. If a sponsor pool is already deployed, the script first returns its old pool cells to the sponsor:

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-sponsor.mts 1 10000
```

Each grant pays 1,000 CKB straight to a new player's address, in one transaction with no signature, and only once per address.

Deploy `embers-duel` (same-seed duels with staked cards):

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-duel.mts
```

Deploy `embers-result`, the keyless result lock, so that a run is recorded and claimed with one signature (about 5,000 CKB):

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-result.mts
```

Deploy `embers-offer`, the lock of card offers on L1, so that a listed card can be bought with EMB on L1 in one transaction (about 4,200 CKB):

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts
```

The scripts wait until their transactions commit, and write `contracts/deployments/testnet.json`. The game is built against that file. The record it replaces is kept under `previous`.

Scripts are referenced by the data hash of the binary, not by type id. If your build is byte-identical to the original, your code hashes equal the original ones: your code cells are extra copies, and your mint cells mint the same tokens. That is expected, because the scripts hold no keys. A different toolchain gives different hashes and separate tokens. The sponsor pool is always yours: its args carry your lock hash.

**Check:**
- `contracts/deployments/testnet.json` has `run`, `mint`, `tokens` (7 entries), `sponsor`, `duel`, `result` and `offer`.
- Every transaction link the scripts printed shows "committed" on https://testnet.explorer.nervos.org.

## 4. Verify on chain (full deployment only)

Play runs on testnet with the game's own engine until one of them wins a Ledger card, then open a run that brings that card:

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/e2e.mts
```

The node must refuse three bad transactions along the way: a forged result (script error 14), an over-mint (35) and a card not held (16).

**Check:**
- The script ends with token balances.
- `reports/chain-e2e.json` lists the open, close and claim transactions.

Then play a whole duel between two wallets with the game's own transaction builders. It needs a second key with about 1,500 CKB: make one with `scripts/chain/new-key.mts` and fund it from the faucet (one claim). The script gives the second wallet the Ash shards it stakes, from the first wallet (the first run above earns some):

```bash
DUEL_B_KEY_FILE=~/.embers/testnet-b.key NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/duel-e2e.mts
```

The node must refuse a commit for the other side (63), a copied tape (71) and a resolution paying the loser (73). The resolve is sent with no signature: its fee comes out of A's deposit. The record is `reports/chain-duel-e2e.json`. `DUEL_STAKE_TOKEN` and `DUEL_LOADOUT` choose what A stakes and brings (defaults: one L2 staked, an L1 brought; `DUEL_STAKE_TOKEN=3 DUEL_LOADOUT=` for a wallet with one L4). When both sides play the same tape (same loadout on the same seed), the copied-tape check does not apply and is skipped.

Optional: check that the JoyID lock accepts the game's transaction layout. The script signs with a P-256 key, as a JoyID native key does:

```bash
JOYID_TEST_KEY_FILE=~/.embers/joyid-test.pem NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/joyid-lock.mts
```

## 5. Build and publish the site

```bash
(cd client && bun build.mjs --web)
```

The result is a plain static folder, `client/web/` (about 36 MB: every picture, sound and the engine is its own file,
fetched only when a scene needs it; the first screen needs about 5 MB). Serve it from any static host, under any path.

Set these when building, as needed:

| Variable | Effect |
| --- | --- |
| `VITE_OPERATOR_URL` | The operator's API (step 7): Fiber bounties, the card market and the card-set shop. Empty: those screens say the operator is not set. |
| `VITE_PUBLIC_URL` | Where the site is hosted. |
| `VITE_COIN_ARGS`, `VITE_COSMETIC_ARGS` | Only for your own coin or cosmetics (step 7). |
| `EMBERS_UNLOCK_SKINS=1` | For an event: every card set is unlocked, with no wallet and no purchase. |
| `VITE_MOCK_CHAIN=1` | A simulated wallet and chain, for demos and browser tests with no network. |

To publish with **GitHub Pages**, use the included workflow `.github/workflows/pages.yml`:
1. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. If your tools can call the GitHub API, this does the same:

   ```bash
   gh api -X POST repos/OWNER/REPO/pages -f build_type=workflow
   ```

2. Push to `main`, or run the "Pages" workflow by hand. It builds the engine (both WebAssembly modules), installs `game`, runs the game page's QA scripts, and publishes `client/web` at `https://OWNER.github.io/REPO/`. Set the repository variable `OPERATOR_URL` to pass `VITE_OPERATOR_URL`.
3. Commit the updated `contracts/deployments/testnet.json` first, so that the site uses your scripts.

The workflow clones with plain `git`, because `actions/checkout` cannot fetch a SHA-256 repository.

**Check:**
- The site loads to the hall, and the language button cycles 中文 → EN → 日本語.
- The hall's bar shows **连接钱包 / Connect wallet**; connecting opens CCC's wallet list.
- **朝圣 · CKB** (Pilgrimage) lists the checks; a wallet with too little CKB is offered the **starter grant**.
- A table opens from **长夜契约** (Nocturne) and from **经典快局** (Quick play).

**For an event (a hackathon demo).**
- The parallax holographic finish (视差全息) is every player's default, on every card set: nothing to unlock.
- To let players try every card set as well, build with `EMBERS_UNLOCK_SKINS=1` (no wallet, no purchase); build
  without it for the normal site.
- A player with no CKB starts from the **starter grant**: check the sponsor pool's balance (steps 3–4) holds a grant per
  expected player.
- Without the operator (`VITE_OPERATOR_URL` empty) runs on chain, recording, claiming and duels still work; Fiber
  bounties, the market and the card-set shop say the operator is not set.
- With no network at all, `VITE_MOCK_CHAIN=1` builds a simulated wallet and chain for a demo.

**Optional: put the site on chain too.** This stores the build in CKBFS files, a file at a time, and serves it through the loader at `ckbfs/`. The whole 4.6 page (37.5 MB) took 8 CKBFS cells of 193 CKB each and about 0.45 CKB of fees; a later build appends only the files that changed. Every step is described in [docs/CKBFS.md](docs/CKBFS.md):

```bash
(cd scripts/ckbfs && npm ci && TESTNET_KEY_FILE=$TESTNET_KEY_FILE npx tsx publish-site.mts && npx tsx verify-site.mts)
```

`publish-site.mts` writes `game/public/ckbfs/mirror.json`. Commit it and the Pages workflow publishes the loader. Without it, the loader still serves your copy when given `?id=<type id of its first CKBFS file>`.

## 6. Browser tests (optional)

The test build adds a hook that signs with a key file instead of a wallet:

```bash
(cd game && npm run build:test)
```

Serve it in the background:

```bash
(cd game && npx vite preview --outDir dist-test --port 4174 &)
```

Two runs with your funded key: open, play, record, claim:

```bash
(cd game && TESTNET_KEY_FILE=$TESTNET_KEY_FILE node tests/e2e/chain-ui.cjs)
```

A brand-new player with no CKB: starter grant (one transaction, no signature), a second grant refused by the page, then a run and its reward:

```bash
npx tsx scripts/chain/new-key.mts ~/.embers/newcomer.key
```

```bash
(cd game && NEWCOMER_KEY_FILE=~/.embers/newcomer.key REPORT=../reports/newcomer-grant.json node tests/e2e/newcomer.cjs)
```

`REPORT` is optional and records the transactions. Then check that the lock itself refuses a second grant to the same address, sent straight to the chain past the page (error 52):

```bash
NEWCOMER_KEY_FILE=~/.embers/newcomer.key REPORT=reports/newcomer-grant.json NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/grant-twice.mts
```

A duel, one page per wallet: offer, accept, both play, commit, reveal, settle (the second wallet needs a few Ash shards; the duel script in step 4 gives it some):

```bash
(cd game && DUEL_URL=http://localhost:4174/ KEY_A=$TESTNET_KEY_FILE KEY_B=~/.embers/testnet-b.key node tests/e2e/duel-ui.cjs)
```

The site loaded from CKBFS, after `bun build.mjs --web` in `client/` (the test serves `client/web` itself; `SITE_URL=https://…/` tests a deployed site):

```bash
(cd game && node tests/e2e/ckbfs-site.cjs)
```

The JoyID popup itself cannot be automated: JoyID rejects a virtual authenticator by its AAGUID. `tests/e2e/joyid-canary.cjs` checks everything up to that gate.

## 7. Fiber bounties (optional)

This adds an EMB bounty per recorded run, paid over Fiber; the card market, where a card is bought with EMB on L1 or over Fiber; and, optionally, the operator's shop and cosmetics. See [docs/FIBER.md](docs/FIBER.md). The site stays static. The operator runs three long-lived processes on a server. To run them with Docker or Coolify, or to attach a server to the project's own testnet operator, follow [deploy/README.md](deploy/README.md); the steps below are what it does, by hand:

| Process | Command | Needs |
| --- | --- | --- |
| Operator Fiber node | `fnn -c config.yml -d <dir>` ([Fiber v0.10.1](https://github.com/nervosnetwork/fiber)) | An L1 wallet with CKB for its channel |
| LSP node + LSP module | `fnn …` for the node, then `npx tsx operator/lsp.ts` | An L1 key (`LSP_KEY_FILE`) holding CKB and EMB for claim cells: a path-B payment in EMB ties up its EMB and about 211 CKB (142 of which it fronts for the player's coin cell, charged back in EMB at `LSP_COIN_PER_CKB`) |
| Operator API | `npx tsx operator/main.ts` | The operator node's RPC and the LSP's API. It keeps its records in `OPERATOR_STATE` and beside it (`-market.json`). For the shop, an L1 key (`SHOP_KEY_FILE`) holding CKB and EMB |

Steps:
1. **Issue the game coin.** Bounties and card prices are in EMB, the operator's own xUDT, never in CKB; the operator API and the LSP module refuse to start without it. Adapt `scripts/fiber/coin.mts`: it mints EMB from a separate issuer key to the operator node's wallet, the LSP node's wallet and the LSP module's wallet (`LSP_KEY_FILE`), and writes `embers-coin.json`. Keep the issuer key offline.
2. **Configure both Fiber nodes.** Start them from the testnet config in the Fiber source (`config/testnet/config.yml`), with EMB added to `ckb.udt_whitelist`. The entry needs the coin's script, its cell dep (the xUDT code cell) and an `auto_accept_amount`; `scripts/fiber/env.mts` (`templateWithCoin`) writes the exact entry. Keep the RPCs on `127.0.0.1`.
3. **Open channels from the operator node to the LSP node.** One in CKB, and one in EMB (`open_channel` with `funding_udt_type_script`). Wait until both are `ChannelReady`. Players who run nodes open channels with the LSP, and the LSP opens EMB channels to them.
4. **Start the LSP module:**

   ```bash
   EMBERS_COIN=embers-coin.json LSP_FIBER_RPC=http://127.0.0.1:8237 LSP_KEY_FILE=~/.embers/lsp.key LSP_PAYER_KEY_HASHES=0x… npx tsx operator/lsp.ts
   ```

   The LSP module is fiber-claim-cell, pinned in `package.json` at commit `aaa4b13`; `npm ci` installs it.

   `LSP_PAYER_KEY_HASHES` lists the sha256 of the operator's payer key (comma-separated, `0x` hex), so that bounty invoices may use a receiver's whole invoice cap, may be put on a payment hash the operator names (one the run's close committed to), and so that path B fronts a coin cell for bounties. Make the key once, outside the repository, and give its hash to the LSP:

   ```bash
   openssl rand -hex 32 > ~/.embers/lsp-payer.key
   echo 0x$(tr -d '\n' < ~/.embers/lsp-payer.key | sha256sum | cut -d' ' -f1)
   ```

   `LSP_COIN_PER_CKB` is the rate path B charges for fronting a receiver's coin cell (142 CKB, or 144 for a JoyID wallet), in coins per CKB, a decimal (default 1, e.g. `2.5`). That is the LSP selling CKB for the coin, and it does so only for invoices asked for with a payer key (the operator's bounties) or the receiver's own token (a seller's sale). Set it at or above what a CKB is worth in the coin.

   The LSP module and the operator API read the chain from `CKB_RPC_URL` alone (default `https://testnet.ckb.dev/`). Their clients are built with no fallbacks (`fallbacks: []`): CCC's public client otherwise sends a failed request to other public nodes, and a node that is behind answers "unknown" for what `CKB_RPC_URL` already has. The LSP must not take such an answer for its own node's.

5. **Start the operator API**, which also serves the card market:

   ```bash
   EMBERS_COIN=embers-coin.json OPERATOR_FIBER_RPC=http://127.0.0.1:8227 LSP_URL=http://127.0.0.1:18300 LSP_PUBLIC_URL=https://lsp.example.org EMBERS_LSP_PAYER_KEY_FILE=~/.embers/lsp-payer.key npx tsx operator/main.ts
   ```

   `EMBERS_LSP_PAYER_KEY_FILE` (or `EMBERS_LSP_PAYER_KEY`, the key itself) is sent to the LSP as a bearer token when the operator asks for a bounty invoice. Without it, bounties share the LSP's small anonymous cap with everyone else.

   `LSP_URL` no longer has to be trusted for correctness. The operator asks for each bounty invoice on a payment hash the run's close committed to, and pays only an invoice on exactly that hash (and for the amount, in the coin, to the LSP's node). Only the player holds the preimage, so neither the LSP nor anyone on the path to it can take a bounty; at worst they make a payment fail, and it is paid again on the next hash. So the LSP may be a third party's. Use localhost, as here, or TLS all the same: the payer key travels there as a bearer token, and whoever learns it can use the room the LSP reserves for the operator's payments ([SECURITY.md](SECURITY.md#what-is-still-trusted)).

   Offers on L1 need `embers-offer` in `contracts/deployments/testnet.json` (step 3). The board scans the chain for offer cells and lists every one with standard terms: nobody posts a listing, and there is no market secret to configure.
6. **Optional: the shop and cosmetics.**
   - The shop buys back cards listed at or under its buy-back price and resells them, through offer cells, with its own L1 wallet. It mints nothing: its stock is only what it buys back. Make a key with `scripts/chain/new-key.mts`, fund its address with CKB and EMB from the issuer (the test env gives it 20,000), and add `SHOP_KEY_FILE=~/.embers/shop.key` to the operator API's command. Each of its offer cells holds about 292 CKB, so give it enough CKB for the offers it keeps (up to `SHOP_MAX_OFFER_CKB`, default 1,500, about five offers) plus fees. The test env funds it once with 3,000 CKB; for the testnet runs after the second round of adversarial testing it was topped up with 3,000 CKB. Prices are `SHOP_PRICES` in `operator/shop.ts`.
   - To sell cosmetics, issue them from the coin's issuer key with `scripts/fiber/cosmetics.mts`: it mints 10 of each cosmetic to the shop's wallet and writes `embers-cosmetics.json`. Add `EMBERS_COSMETICS=embers-cosmetics.json` to the operator API's command. The shop keeps one offer of each, and `/api/info` lists the catalog.
   - **The card sets of the 4.6 page are cosmetics 8–11** (Garden Court 480, Orrery 420, Eclipse Ink 580, Gilded Silver 720 EMB). If the cosmetics were issued before, run the script again: it issues only the ids its file does not list, and adds them. `npx tsx scripts/fiber/cosmetics.mts --args` prints every id's token args without a transaction; ids 8–11 must match `game/src/chain/pinned.ts`. Restart the operator API so the shop lists them: it lists the card sets first, then the other cosmetics as room allows. Each offer holds about 292 CKB, so raise `SHOP_MAX_OFFER_CKB` (for example to 3,000) and the shop wallet's CKB to match the offers it should keep. The atelier then sells each set for EMB in one L1 transaction, and reads the sets a wallet holds from CKB. On the project's own testnet issue they were minted on 2026-12-16 (`reports/cosmetics.json`).
7. Put both APIs behind HTTPS: browsers call the operator API (`/api/info`, `/api/bounty`, `/api/market`) and the LSP API. Both send CORS headers for any origin and use no cookies.
8. Build the site with `VITE_OPERATOR_URL=https://operator.example.org`. With GitHub Pages, set a repository variable `OPERATOR_URL`; the workflow passes it to the build.
9. **If you issued your own coin or cosmetics**, build the site with `VITE_COIN_ARGS` (the coin's xUDT args) and `VITE_COSMETIC_ARGS` (the cosmetics' xUDT args, comma-separated, by id). The page pins them (`game/src/chain/pinned.ts`; the defaults are the testnet issue in `reports/embers-coin.json` and `reports/cosmetics.json`) and refuses an operator whose `/api/info` names anything else. Nothing on the page or in the URL can change them.

Limits, all optional. The defaults suit testnet:

| Process | Variable | Default | What it limits |
| --- | --- | --- | --- |
| Operator API | `SHOP_MAX_OFFER_CKB` | 1500 | CKB the shop keeps in offer cells at once (taken and locked offers count) |
| Operator API | `SHOP_FIBER` | on | `0`: the shop's offers are bought on L1 only, not over Fiber ([docs/FIBER.md](docs/FIBER.md#the-shop-sells-over-fiber)) |
| Operator API | `SHOP_FIBER_ON_NODE` | on | `0`: the shop is paid on L1 in claim cells, about 142 EMB less per sale, instead of over the operator node's channel |
| Operator API | `SHOP_FIBER_STATE` | beside `OPERATOR_STATE` | the shop's Fiber sales, with their preimages: keep it private, and in backups |
| Operator API | `SHOP_FIBER_MAX_UNPAID` | 100 | the shop's Fiber sales taken or locked and not yet paid, at most; one per client |
| Operator API | `MARKET_TAKES_PER_CLIENT`, `MARKET_TAKE_WINDOW_MINUTES` | 3 per 15 | Fiber takes one client address may make per window (one open take per buyer lock in any case) |
| LSP module | `LSP_ANON_INVOICES` | 4 | Unpaid invoices per receiver for callers with neither the receiver's token nor a payer key |
| LSP module | `LSP_ANON_EXPIRY_SECONDS` | 600 | Expiry of those anonymous invoices |
| LSP module | `LSP_MAX_RECEIVERS` | 50000 | Registered receivers |
| LSP module | `LSP_REGISTRATIONS_PER_HOUR` | 30 | Registrations per client address per hour |
| Operator API, LSP module | `TRUST_PROXY_HOPS` | 0 (1 in `deploy/compose.yml`) | Reverse proxies in front of the API. Behind one, every request comes from the proxy, so the per-client limits (the board's takes, the LSP's registrations) would be one limit for everyone; with this set they count the client the proxy reports in `X-Forwarded-For`. Leave 0 when the API is reached directly |
| LSP module | `LSP_MAX_EXPOSURE_CKB` | 50000 | CKB in claim cells at once. Over a limit, a payment waits for room, and goes back to its payer if none appears before its claim window closes |
| LSP module | `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB` | 2000 | The same, for one receiver |
| LSP module | `LSP_MAX_EXPOSURE_PER_PEER_CKB` | 25000 | The same, for payments that came in through one channel peer: receiver ids cost nothing, channels do. Counted apart for payments with a payer key and for the rest |
| LSP module | `LSP_MAX_ANON_EXPOSURE_CKB` | 10% of `LSP_MAX_EXPOSURE_CKB` | The part anonymous payments (no token) may use |
| LSP module | `LSP_PAYER_RESERVED_EXPOSURE_CKB` | half of `LSP_MAX_EXPOSURE_CKB` (with payer keys set) | The part kept for payments with a payer key (the operator's bounties). Payments without one, anonymous or with a receiver's own token, cannot use it; they can still fill the rest, and make sellers' path-B sales wait |
| LSP module | `LSP_COIN_PER_CKB` | 1 | Not a limit: the rate, in coins per CKB, at which path B charges for the coin cell it fronts (step 4) |

Client addresses are socket addresses. Behind a reverse proxy, every client shares one address and so one limit.

A few limits have no variable. They are options in the code, and `operator/main.ts` and `operator/lsp.ts` keep their defaults:

| Process | Option | Default | What it limits |
| --- | --- | --- | --- |
| Operator API | `bountyFreeAttempts` (`OperatorDeps`, `operator/server.ts`) | 3 | Payments of one result's bounty that may follow each other at once |
| Operator API | `bountyRetryIntervalMs` (same) | 1 hour | After those, at most one new payment per interval. There is no limit in time, but a run's bounty has at most 8 payments, one per hash its close committed to (`BOUNTY_HASHES`, `operator/verify.ts`) |
| Operator API | `maxInFlightBountiesPerPlayer` (same) | 2 | Bounties of one player that may be unsettled (SENDING, SENT, or of unknown outcome) at once |
| LSP module | `maxPayerKeyCellsPerLock` (fiber-claim-cell's LSP config) | 5 | Claim cells for payer-key payments (the operator's bounties) alive at once for one receiver lock |

The bounty table and the daily cap per player (5 in any 24 hours) are in `operator/bounty.ts`. To try everything locally first, without a server, see [docs/FIBER.md](docs/FIBER.md#run-it-yourself-locally).

**Check:**
- `curl https://operator.example.org/api/info` names the LSP and the coin, and shows the bounty table.
- In the site, the title page shows **Fiber bounties** and **Market**. After a run is recorded on chain, its result screen offers the bounty.
- With the shop: `curl https://operator.example.org/api/market` returns `shop` with its lock hash and prices, and the shop's offers appear on the board.

## Redeploying a script

A fixed script is a new binary, so a new code hash: cells under the old code stay under the old code. This is the order used on 2026-12-13, when `embers-offer` and `embers-duel` were redeployed after adversarial testing ([SECURITY.md](SECURITY.md#adversarial-testing-2026-12-13)), and on 2026-12-14, when `embers-duel` was redeployed after round 4 ([R4-V1](SECURITY.md#round-4)) and again after round 5 ([R5-V1](SECURITY.md#round-5)), and later that day, when `embers-mint` was redeployed to fix R3-V2 ([SECURITY.md](SECURITY.md#after-round-5-r3-v2-fixed)) and when `embers-run`, `embers-mint` and `embers-duel` were rebuilt smaller and redeployed together ([devlog, part 18](docs/devlog/2026-12-14-f.md)):

1. **Empty the old code first.** Stop the operator API, so that its shop lists nothing new. Withdraw every listing under the old offer lock, for each wallet that listed (the shop's included), while `contracts/deployments/testnet.json` still names the old lock: `withdraw-offers.mts` uses the deployment it reads. On testnet this withdrew the shop's 9 listings. Before a redeploy of the mint lock, withdraw every listing of a card or shard too: after it, they are old-type tokens the game no longer recognizes. On testnet the shop's listings of old-type cards were withdrawn this way. Before the redeploy of the engine scripts, no offer cell was live, so there was nothing to withdraw.

   ```bash
   TESTNET_KEY_FILE=~/.embers/shop.key NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/withdraw-offers.mts
   ```

   For the duel script, check that no duel cell is live under the old code: `duel-cleanup.mts` withdraws a wallet's open offers and settles its matches that can be settled, and prints those still waiting.
2. **Deploy the new code** with `deploy-offer.mts` or `deploy-duel.mts` (step 3), `deploy-mint.mts` for the mint lock, or `deploy-engine.mts` for the three scripts built from the rules engine. The old record moves to `previous`, with `supersededAt`.

   ```bash
   (cd contracts/embers-mint && cargo build --release)
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-mint.mts
   ```

   `deploy-mint.mts` deploys only the mint lock and 7 new mint cells, and keeps the run code cell. It changes `run.args` (they name the mint code hash), every token's mint lock hash and type hash, and the duel's `typeArgs`. Cards and shards minted before become old-type tokens, and result cells recorded before no longer earn bounties.

   After a change to the engine itself (on 2026-12-14, a smaller build of the same rules), redeploy `embers-run`, `embers-mint` and `embers-duel` together:

   ```bash
   (cd contracts/embers-run && cargo build --release) && (cd contracts/embers-mint && cargo build --release) && (cd contracts/embers-duel && cargo build --release)
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-engine.mts
   ```

   `deploy-engine.mts` deploys the three binaries in one code transaction, plus 7 new mint cells. It keeps the result lock, the offer lock and the sponsor pool: they name no engine code hash of their own, and read the run's and the mint's code hashes from the cells they check. It updates `run` (code hash, args, cell dep, size), `mint`, `tokens` and `duel` (code hash, cell dep, size, type args), with the old values under `previous`; `deploy.mts` would rewrite the whole record. As with the mint lock, cards and shards minted before become old-type tokens, and result cells recorded before belong to the old run type. The new code cells need about one CKB per byte: on testnet the deployer had 33,938 CKB and the deployment needed about 124,000 CKB, so unused code cells were reclaimed first (step 4), the previous run and duel code included.
3. **Rebuild and restart.** Build and publish the site (step 5), and restart the operator API: both read the code hashes from `contracts/deployments/testnet.json`.
4. **Reclaim the old code cells.** A code cell holds one CKB per byte. `reclaim-code.mts` takes it back, given the cell's out point (`cellDep.txHash:index` of the record under `previous`):

   ```bash
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/reclaim-code.mts 0x…:0 0x…:0
   ```

   It spends a code cell only if it belongs to this wallet and no live cell uses that code as its lock or its type, under any hash type (`data`, `data1`, `data2`). A cell under a lock whose code is gone could never be spent again, so a code cell still in use is left alone, with the cell that uses it printed. Record the reclaim as `reclaimedIn` on the record under `previous`. The old mint code cells cannot be reclaimed: the old mint cells still use them, and mint cells move only to pay what is owed. Nor can the run code of the first deployment (42,304 B): old result cells still use it.

Redeployments so far:

| Date | Script | Code hash | Deployed in |
| --- | --- | --- | --- |
| 2026-12-13 | `embers-offer` | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | [`0x4f7145f6…2b00`](https://testnet.explorer.nervos.org/transaction/0x4f7145f6588e6d7415f8725f490ec32df403131a9fe357d5a5fc59841b192b00) |
| 2026-12-13 | `embers-duel` | `0xbf0109b731a8928a968b165b653e70125f66cd824ec11a6e32e007c787788596` (replaced on 2026-12-14) | [`0x42a62111…a7b8`](https://testnet.explorer.nervos.org/transaction/0x42a62111fd58b1aa032315998ff3a18932d00acf6b939ae0fc5c294d2c9aa7b8) |
| 2026-12-14 | `embers-duel` | `0x18f19297c7468d6b7db826139a87f3bf76a158801ff11a63e1ccbe5bd52586bc` (replaced on 2026-12-14) | [`0xcfe6956b…1cbd`](https://testnet.explorer.nervos.org/transaction/0xcfe6956baa0daedfd3fc6504fcf371a6c88efc629b3be1cad552797262d01cbd) |
| 2026-12-14 | `embers-duel` | `0xb24c368d1296bc61f509db66bfabdeb741582c3f825712d50fd9522dd7888f1c` (replaced on 2026-12-14) | [`0x7903e7ad…bda1`](https://testnet.explorer.nervos.org/transaction/0x7903e7ad1e88816aa88a76101bc60c40574251a03ba2311defb5c8bf0671bda1) |
| 2026-12-14 | `embers-mint` | `0xdabe361029b1a8c0804906b04251a6dea3aaea24b77f2a12c1776e4ebcc75fd9` (replaced on 2026-12-14) | [`0xa56a7788…cb78`](https://testnet.explorer.nervos.org/transaction/0xa56a7788a6ef804e5c8b8183b6bcf3cd1f9e690176cfc282cb31f45cee60cb78) |
| 2026-12-14 | `embers-run` | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |
| 2026-12-14 | `embers-mint` | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |
| 2026-12-14 | `embers-duel` | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |

Reclaimed: 60,405 and 60,405 CKB from two old duel code cells ([`0x1c44a6e3…`](https://testnet.explorer.nervos.org/transaction/0x1c44a6e32dca918da1668d6ceabe3c31d2fd880b24de561a324fa8ade008a1b2), [`0x6262b4b5…`](https://testnet.explorer.nervos.org/transaction/0x6262b4b52098039995be43bd9c60087b2d61efc5fc0ba3844caef91bc76714ad)) and 4,357 CKB from the previous offer code cell ([`0xcccaa496…`](https://testnet.explorer.nervos.org/transaction/0xcccaa4964fcf40e940588bfd550950e87f4c427f3473f3b8cf8ceb2fb7721e87)) on 2026-12-13; 62,165 CKB from the duel code cell of 2026-12-13 ([`0x7808428d…`](https://testnet.explorer.nervos.org/transaction/0x7808428ddd24bcb19ea22be7db0424df04c5702bf1e22166951baa49db4cd762)) on 2026-12-14, after a check that no live cell used it; and 62,612 CKB from the duel code cell deployed after round 4 ([`0xb4aa0cdc…`](https://testnet.explorer.nervos.org/transaction/0xb4aa0cdc720dde7a53135f96dd58d790bfee93591882c72a12e4941c7b1a40de)), later on 2026-12-14, after the same check. Before the redeploy of the engine scripts, still on 2026-12-14, after the same check: 17,653 CKB from the superseded sponsor code cell ([`0xa581b2ac…`](https://testnet.explorer.nervos.org/transaction/0xa581b2acd5f5e5f7f92d65110aea25d1c3598e831c0fd5fa4ae10fd30e5258c2)), 46,181 CKB from the previous run code cell ([`0x21e3a7e8…`](https://testnet.explorer.nervos.org/transaction/0x21e3a7e81874e01b6f418a861be81dc4e4c390250d7538a98e47c93bc99bb4ea)) and 62,789 CKB from the duel code cell deployed after round 5 ([`0x1661c72f…`](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)).

## Report back

Tell your user:

- the site URL;
- the code hashes of `embers-run`, `embers-mint` and `embers-sponsor`, and the transactions that deployed them (from `contracts/deployments/testnet.json`);
- the sponsor pool: how many cells (partitions), and how much CKB;
- the transactions of the step 4 run (from `reports/chain-e2e.json`);
- anything that failed, with its output.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `failed to find tool "riscv64-unknown-elf-gcc"` | clang is missing. Install clang 18 and llvm-ar-18; the `.cargo/config.toml` files expect those names. |
| `InvalidInstruction` from CKB-VM | Atomic instructions, which CKB-VM lacks. The scripts avoid them; do not change the target or add code that clones `bytes::Bytes`. |
| `Resolve failed Unknown(OutPoint(...))` | A stale cell dep. Use CCC's known scripts (`client.getKnownScript`) instead of hard-coded ones. |
| Faucet claims do not arrive | The monthly limit per address is reached. Use another key, or smaller pools. |
| Pages build fails at checkout | `actions/checkout` was put back. Keep the `git clone` step. |
| Node fetch hangs or is refused | Set `NODE_USE_ENV_PROXY=1` behind a proxy. |

## Working on the UI without any of this

```bash
cd game && npm ci && npm run dev
```

This needs Node only. The engine (`public/embers.wasm`) is committed, so neither Rust nor a network is required.

`npm run dev:mock` also simulates the wallet and the chain, so the on-chain screens can be worked on offline. See [game/README.md](game/README.md#working-on-the-ui).
