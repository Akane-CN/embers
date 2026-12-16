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
| Text | V4.6's wording (`src/folio.js` and every `t(…)`), with each number the repository's (`embers-core/src/defs.rs`). |
| Pictures, sounds, music | `assets/`, `audio/` (see `credits.txt`). |
| CKBFS mirror loader | [`../game/public/ckbfs`](../game/public/ckbfs), copied into `web/ckbfs/`. |

Two rulesets run on the same table: v4 with the expansion (the Long Night), and the deployed v0.3 rules, the ones the
run contract checks. Bit 7 of an opening's Rate byte selects v0.3 (see the bridge's comment).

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
