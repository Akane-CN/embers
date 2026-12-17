English | [中文](CKBFS.zh-CN.md)

# The site on chain (CKBFS)

The whole Embers site (the 4.6 page: code, every picture, the music and the sound effects) is also stored on CKB testnet, in [CKBFS](https://talk.nervos.org/t/ckbfs-protocol-a-standard-for-witnesses-based-content-storage-system/8342) files. A small loader page reads what the hall needs from the chain, checks it, and enters the game. Every other file is read from the chain when the game first asks for it.

**Open it:** https://akane-cn.github.io/embers/ckbfs/

![The loader: the hall's painting, just read from testnet, burns in](devlog/img/2026-12-16-ckbfs-loader-v2.png)

## What is on chain

| | |
| --- | --- |
| Content | The 4.6 page as built from commit `1f64bd6`: 274 files, 48.9 MB on chain (code and sound effects gzipped, pictures and music as they are) |
| CKBFS files | 8, written side by side (see [Publishing](#publishing)); the first is `0x79256146…0347`. All type ids are in [mirror.json](../game/public/ckbfs/mirror.json) (CKBFS v3, the protocol's own testnet deployment) |
| Transactions | 247 carrying content, plus one index transaction per publish; the current index is [`0x6de44cb7…ea62`](https://testnet.explorer.nervos.org/transaction/0x6de44cb7ae08885648db89f4fb673d7665178307419faf60621d2d69774aea62) |
| Cost | 8 × 193 CKB held by the CKBFS cells, plus about 0.45 CKB of fees for the whole site |
| Checks | Every file's sha256 is in the index; the index's sha256 is pinned in mirror.json |
| Record | [reports/ckbfs-site.json](../reports/ckbfs-site.json) |

Stored in cell data, the same bytes would hold about 37.5 million CKB (one CKB a byte). CKBFS puts content in transaction witnesses, which cost only fees.

The earlier mirror (2026-12-12: the page before 4.6, 2.3 MB, one archive) is still on chain; its record stays in [reports/ckbfs-mirror.json](../reports/ckbfs-mirror.json). The loader now reads only the new format.

## How it is laid out (site format 2)

The site is one stream of bytes: its files end to end. The stream is cut into slices of up to 200 KB, and each slice is the content of one CKBFS transaction. The files are in the order players need them, found by recording which files each stage of a real browser session asks for ([scripts/ckbfs/order.json](../scripts/ckbfs/order.json)):

| Group | What | Size |
| --- | --- | --- |
| `critical` | The page, the game scripts and the hall's pictures: what the hall needs before its curtain lifts | 2.3 MB |
| `hall` | The hall's music, the sound effects, and the card-set samples the hall shows once it is up | 6.6 MB |
| `table` | The rules engine, the first table's pictures and its music | 4.3 MB |
| `rest` | Everything else: every card face, every card set, the other music | 23.5 MB |

Each publish ends with one more transaction that holds only the **index**: `"EMBIDX2\0"` and gzipped JSON. It lists every content transaction (hash, the witness its content starts at, the byte range it carries) and every file (range, type, encoding, group, sha256). The index is about 23 KB. So:

- a file is read by fetching only the transactions that cover its range;
- those transactions are known in advance, so they are fetched together: several per JSON-RPC batch request, several requests at once;
- the order of the transactions on chain does not matter, nor which CKBFS file holds them.

## How the loader works

The loader is four static files in [game/public/ckbfs/](../game/public/ckbfs/), about 30 KB, with no dependencies:

1. [core.js](../game/public/ckbfs/core.js) is the reader: plain JSON-RPC over `fetch`, a classic script that runs in the page, in the service worker (`importScripts`) and in Node 22 (the verify script).
2. [loader.js](../game/public/ckbfs/loader.js) reads `mirror.json`, then the index transaction it names, and checks the index against the pinned sha256. `?id=<type id>` reads the newest index of any site's first CKBFS file instead, from the chain alone; `?rpc=` uses another CKB node.
3. It hands the index to the service worker ([sw.js](../game/public/ckbfs/sw.js)), reads the `critical` files itself and puts them in the worker's cache. It reads the logo and the hall's painting first, so that the page becomes the game's own curtain as the chain delivers it:
   - the painting burns in from the candle outward (a WebGL shader), then drifts in a slow push;
   - the logo takes its gold;
   - each transaction read lights one jewel of a gilded divider, and a ledger line names its block and hash.
4. The divider flares, the page fades to black, and it enters `ckbfs/app/`, where the game's curtain rises out of the black in the same composition. The worker serves every request there: from its cache, or else from the chain. It reads the file's transactions, checks the file's sha256, caches it and serves it. Meanwhile it reads the `hall` and `table` groups ahead, a file at a time.

Measured from a server in the cloud through the public node `testnet.ckb.dev`:
- The loader read the index and 13 transactions (2.6 MB) and was ready in 3–5 s, and the hall was up 6–8 s after opening the page.
- Reading the whole site with the same reader takes about 3 s.
- In the browser test, no file of the game came from the web server.

The node answers with brotli, so the hex of the witnesses costs little on the wire.

## Waiting

On chain, a scene's pictures can take a second or two. The game shows the wait instead of half-drawn scenes ([client/src/veil.js](../client/src/veil.js), web build only):
- **The boot curtain** gets embers in three depths, the same gilded divider (a jewel for each of the hall's pictures) and a line of lore between hairlines. When the game runs from the chain, a ledger line also names each transaction read.
- **A veil** covers a newly entered scene whose pictures have not arrived within a moment. It blurs and dims the scene, turns a card back in the light, and shows the same lore. It lifts as soon as they arrive. A picture that takes long inside a scene gets only a small jewel pulsing in the corner.
- **Background prefetches never veil anything.** That includes the hall's fan, which shows card backs until its sheets arrive. The first scene, the hall, is never veiled either.

On GitHub Pages the pictures usually arrive before the veil's delay, so it seldom shows.

## What to trust

- **The bytes come from CKB.** Every file is checked against the sha256 in the index before the game sees it.
- **The index you start from.** The loader takes the index that `mirror.json` names and checks its sha256. `mirror.json` is served by GitHub Pages with the loader, so this guards against a wrong or lying RPC node, not against a changed Pages site. To be independent of Pages, serve the four loader files yourself; any static server on `localhost` will do, since service workers need `https` or `localhost`. Or open `?id=<type id>` to take the newest index from the chain itself.
- **The saves are shared.** The chain copy runs on the same origin as the usual site (`akane-cn.github.io`), and sees the same saves and tapes.

## Publishing

```bash
cd client && bun install && bun build.mjs --web && cd ../scripts/ckbfs && npm ci
node order.mjs                                         # optional: record the order again (needs Playwright)
DRY=1 npx tsx publish-site.mts                         # plan: what is new, how many transactions
TESTNET_KEY_FILE=… npx tsx publish-site.mts            # send; writes game/public/ckbfs/mirror.json
npx tsx verify-site.mts                                # read every file back and compare with client/web
```

- **Incremental.** The publisher reads the current index from the chain and appends only files whose bytes are not on chain yet. File names carry content hashes, so a new build usually appends only its code. The second publish of this page appended 0.77 MB in 5 transactions, for 0.01 CKB.
- **Parallel.** One CKBFS cell takes one append at a time (each append spends the cell the last one made), and an append needs a couple of blocks to commit. So the publisher writes over `LANES` CKBFS files at once (default 8), all signed by the same key. Each lane holds the inputs it spends, so that no two pick the same, and the publisher first splits off a few 500 CKB cells to the same key if it has too few. The first publish (184 slices) took about 25 minutes.
- **Resumable.** Progress is kept in `.site-state.json`. A stopped run carries on, and finds any transaction it sent but did not record by walking each lane back from its live cell.

The browser test is [game/tests/e2e/ckbfs-site.cjs](../game/tests/e2e/ckbfs-site.cjs). It serves `client/web` itself (or opens `SITE_URL`), loads the game from the chain through the loader, enters a table, and fails if any file of the game came from the web server.

## Found while publishing

- **The CKBFS v3 type script takes 200 KB of content in one transaction, and refuses 250 KB** (exit −1). So content goes in 200 KB slices, cut into 30 KB witnesses; with bigger witnesses the default lock fails (exit −22).
- **`@ckbfs/api` 2.0.19's append**, without `witnessStartIndex`, records content position 0 in the cell, while the content starts at witness 1. The script refuses that (exit 112). The publisher passes `witnessStartIndex: 1`.
- **The SDK sizes the fee before the signature is in witness 0**, so the fee falls short of the minimum rate by about 120 shannons. The publisher pays 1,200 shannons/KB.
- **One lane was too slow.** Each append waits for the previous one, about 75 s apiece on testnet, so 184 slices would have taken four hours. Eight lanes brought it to about 25 minutes.
