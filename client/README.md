# Embers 4.6 · the game page

[中文](README.zh-CN.md)

The art team's 4.6 client (UI, card faces, lighting, animation and music), joined to the repository: its rules are the
engine's, and its chain screens use the same wallet, transaction and CKBFS code as the rest of the project.

## Build and test

Run with [Bun](https://bun.sh) in this folder.

- `bun build.mjs --web` builds the hosted site into `web/` (open `web/index.html` over HTTP; `play.html` is the same
  page).
- `bun build.mjs` builds `output/Embers-V4.6.html`, one file with everything inline, for offline play.
- `bun install`, then `bun run test`: builds the offline page and runs the three QA scripts (`qa/fan.mjs` the hand's
  fan, `qa/smoke.mjs` the controls, saves, replays and the auction, `qa/scenes.mjs` the music for each scene). They run
  the real engine in memory, with no wallet and no personal save. The scenes test's tape (`qa/cases.json`) is recorded
  by the repository's bot: `cargo run --release -p embers-sim --example qa_case` in `../engine` (again after a rules
  change).
- `bun preview.mjs` renders `output/Embers-Transitions.mp3` from the game's music and fades (needs FFmpeg).

## Where things come from

| Part | Source |
|---|---|
| Rules | `engine/bridge.wasm`, the `embers-bridge` crate in [`../engine`](../engine/crates/embers-bridge), built from `embers-core`. A fresh `cargo build -p embers-bridge --release --target wasm32-unknown-unknown` replaces the committed copy at the next build. |
| Game pack | The page is built from a game pack ([docs/FRAMEWORK.md](../docs/FRAMEWORK.md)), `../packs/embers` by default (`PACK=` another): its rules' numbers, what the cards and the run say (`client/content.json`), the Japanese and any overrides (`client/strings.json`), the 52 cards (`client/cards.json`), and art and music laid over `assets/` and `audio/`. `pack.mjs` reads a pack; `qa/pack-check.mjs` checks every number in the cards' texts against their rules. |
| Text | The interface's wording is every `t(…)` in the code; the cards' and the run's texts are the pack's. |
| Pictures, sounds, music | `assets/`, `audio/` (see `credits.txt`). |
| Wallet, transactions, Fiber | [`../game/src`](../game/src): `chain/*.ts` and the run controller `game.ts`, bundled by `chain/index.ts` into `web/chain/` (needs `npm ci` in `../game`). |
| CKBFS mirror loader | [`../game/public/ckbfs`](../game/public/ckbfs), copied into `web/ckbfs/`. |
| Japanese | The pack's `client/strings.json` (`ja`), keyed by the English text; `qa/lang.mjs` fails when a text lacks it. |
| All copy | `node qa/copy-export.mjs ../docs/copy` exports every text a player can read (the game, pages, curses, card titles, music, card sets, the site, the CKBFS loader) under ids, Chinese, English and Japanese side by side, as plain text: `docs/copy/embers-copy.txt`, for editing; `embers-copy.map.json` records where each id lives. `node qa/copy-import.mjs edited.txt` writes an edited file back into the sources, matching each id against the committed export it was edited from (so import before re-exporting: ids follow the order of the texts); it refuses changed numbers (`--allow ID,…` lets named entries change a number that is not a rule's, such as a count in a sentence). Japanese is keyed by English; `"English@Chinese"` in the pack's `strings.json` gives one context its own Japanese. The cards' texts, the Japanese and the card titles are written into the pack (`PACK=`, default `packs/embers`). |

Two rulesets run on the same table: v4 with the expansion (the Long Night), and the deployed v0.3 rules, the ones the
run contract checks. Bit 7 of an opening's Rate byte selects v0.3 (see the bridge's comment).

## Modes

| Hall entry | What it plays |
|---|---|
| Nocturne | Rules v4 with the expansion, five Rates and ledgers, the daily seed. Local. |
| Quick play, Loadout, Tutorial | The deployed rules (v0.3) on the same table. Local. |
| Pilgrimage · CKB | A run on CKB testnet: the wallet signs a run cell, the block gives the seed, the table plays it, and the result is recorded and claimed. |
| Trial · PvP | Duels on L1: offer, accept, play the shared seed, commit, reveal, settle. |
| Relics, Rewards, CKBFS | Ledger cards held and the operator's market, bought on L1 or over Fiber from the player's own node (set in the wallet sheet); recorded runs, commissions and Fiber bounties; the CKBFS mirror. |

4.6's own classic board (`src/engine.js`, `src/salon.js` and its screens in `src/views.js`) played rules of its own;
it is no longer reachable from the hall, since every mode plays the engine's rules.

## The chain

`src/pilgrim.js` draws the chain screens with 4.6's plates and buttons and calls `chain/index.ts`, which the page
imports the first time a chain screen opens (or after boot, to restore a wallet connected before). That module only
forwards to the earlier page's code:

- the wallet is CCC's connector (every wallet it supports, the same saved connection), and its signer goes to
  `chain.ts` as before;
- a run on chain is opened, recorded and claimed by `game.ts` (`newChainRun`, `submitRecord`); the table mirrors
  every action into the controller's engine, which keeps the tape the contract replays, and the two final state
  hashes must agree before anything is recorded;
- rewards, the market and duels are `game.ts`'s functions too, with each transaction's progress drawn over the page.

`VITE_MOCK_CHAIN=1 bun build.mjs --web` builds against the simulated chain (no network), as the earlier page's
browser tests do; `VITE_OPERATOR_URL` turns on the operator's market and Fiber bounties.

`VITE_TEST_HOOKS=1` builds a test page for automated runs on the real testnet: `embersChain.test.useJoyIdKey(pem)`
signs as a JoyID address from a P-256 test key (a WebAuthn assertion in JoyID's witness format; it does not open or
stand in for JoyID's popup), and `embersChain.test.useKey(hex)` with a secp256k1 key. Every other build replaces that
code with a stub. `engine/crates/embers-sim`'s `embers-autoplay` plays a run's opening with the builder bot and
prints the moves, so a script can press them through the page.

## Card sets

Set 0 (Ashen Cathedral) is everyone's; sets 1–4 are cosmetics 8–11 on CKB (`game/src/cosmetics.ts`), sold for EMB by
the operator's shop and read from the wallet with the page's pinned token types. The parallax holographic finish is
the default on every set. `EMBERS_UNLOCK_SKINS=1 bun build.mjs --web` unlocks every set, for an event.

## Languages

Chinese and English are 4.6's; Japanese is the pack's `client/strings.json`, keyed by the English. The language button cycles
中文 → EN → 日本語. The chain code's own messages exist in Chinese and English; in Japanese they are looked up from
the English, and a message without an entry shows the English.

## Loading

Hosted, nothing is fetched before it is needed:

- The page carries only a small boot script; the card renderer (`stage/cards.*.js`) and the game (`stage/game.*.js`)
  load alongside it.
- Each picture, sound and the engine is its own file, named by its content. The curtain lifts once the hall's 15
  pictures are in; a card face, a page sheet or a skin is fetched the first time a scene draws it, and drawn as soon
  as it arrives (`src/assets.js`). The rules engine is fetched when a table first opens.
- The music is prepared scene by scene (`src/soundtrack.js`).

`assets.want(keys)` is the one place to fetch a group ahead of time; when to call it (the CKBFS loader, for one) is
left to whoever serves the site.

## Scenes and music

| State | Music | When it changes |
| --- | --- | --- |
| Hall, setup, codex | 12A *The Empty Throne* | Fades in over 0.82 s the first time; 2.55 s crossfade back to the hall |
| Long Night, classic, tutorial, challenge | 12D *Battle of the Burning Crown* | On the next beat from the hall, about 2.14 s |
| End, clear, loss, seal, settlement | 12E *Elegy of Embers* | After the last hand's scoring, about 3.21 s |

The auction keeps the fight's music at 67%, the card atelier at 58%. Leaving the tab pauses the music; it resumes
where it was. 12D loops from about 68.571 s back to 8.571 s, so a long fight never falls silent.

## Credits

See `credits.txt`, `engine/LICENSE`, `lib/three-LICENSE.txt` and the foot of the built page. Keep the music and choir
sample credits when publishing.
