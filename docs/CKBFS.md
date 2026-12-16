English | [中文](CKBFS.zh-CN.md)

# The site on chain (CKBFS)

The whole Embers site is also stored on CKB testnet, as one [CKBFS](https://talk.nervos.org/t/ckbfs-protocol-a-standard-for-witnesses-based-content-storage-system/8342) file. A small loader page reads it from the chain, checks it, and runs it in the browser.

**Open it:** https://akane-cn.github.io/embers/ckbfs/

![The loader after reading the site from testnet](devlog/img/2026-12-12-ckbfs-loader.png)

## What is on chain

| | |
| --- | --- |
| Content | The built game at commit `005e4fa` (the duel release): 141 files, 5.80 MB, packed and gzipped into one 2.33 MB archive |
| CKBFS file | Type id `0x189729646a474e1a59aabb6773fcab2e002743dd0f7f939d76c30b045b1befab` (CKBFS v3, the protocol's own testnet deployment) |
| Transactions | 12: one [publish](https://testnet.explorer.nervos.org/transaction/0x55dd042e2e72e4b2903ca63f39c322ecd30b4b0f77d7b88f450be73113f4dc7c) and 11 appends, the last one [here](https://testnet.explorer.nervos.org/transaction/0x32b59b44f5794cdf69f6e5f4a175df8dc01fb3c44297801b51dd2ef11652cb23) |
| Cost | 193 CKB held by the index cell, plus 0.028 CKB in fees |
| Checks | Adler-32 `93089c5f` (kept in the cell by CKBFS), SHA-256 `0x6705479c…7c01` (kept in [mirror.json](../game/public/ckbfs/mirror.json)) |
| Record | [reports/ckbfs-mirror.json](../reports/ckbfs-mirror.json) |

Storing the same bytes in cell data would hold about 5.8 million CKB (1 CKB per byte). CKBFS keeps the content in transaction witnesses, which cost only fees; only the small index cell holds capacity.

## How the loader works

The loader is five static files in [game/public/ckbfs/](../game/public/ckbfs/), about 14 KB, with no dependencies:

1. `loader.js` reads `mirror.json` for the type id and the RPC address. `?id=` and `?rpc=` override them, so any CKBFS site archive and any CKB node can be used.
2. `reader.js` finds the live CKBFS cell with `get_cells`, then follows the file back through the chain with `get_transaction`. Each transaction's head witness names the transaction before it, as far back as the publishing transaction. Plain JSON-RPC over `fetch`; the same file is used by the Node verification script.
3. It joins the pieces, checks the Adler-32 against the cell, and computes the SHA-256.
4. It unpacks the archive (`DecompressionStream`) into the Cache Storage. The archive format is `"EMBSITE1"`, then the manifest length (u32), then a JSON manifest listing each file's path, type, offset and size, then the file bytes.
5. `sw.js`, a service worker, answers every request under `ckbfs/app/` from that cache. The game runs unchanged, because its build uses relative paths. During testing, all 94 requests were answered from the cache and none went to the network.

A new tab opened straight on `ckbfs/app/` is served from the cache. If the cache is empty, it sends you back to the loader.

## What you are trusting

- **The bytes come from CKB.** Each piece sits in a committed transaction's witness, and the loader rejects anything that fails the cell's Adler-32.
- **Your RPC node.** Adler-32 detects corruption, not forgery, and the loader believes the node it asks. The default is the public testnet node `testnet.ckb.dev`, the same one the game uses. Pass `?rpc=` to use your own node.
- **The SHA-256 in mirror.json.** The loader compares the archive against it. `mirror.json` is served from GitHub Pages together with the loader, so this check guards against a wrong or lying RPC node, not against a changed Pages site. For full independence, serve the five loader files yourself: any static server on `localhost` works, since a service worker needs `https` or `localhost`.
- **Saves are shared.** The mirror runs on the same origin as the usual site (`akane-cn.github.io`), so it sees the same local saves and tapes.

## Publish your own

```bash
cd client && bun install && bun build.mjs --web && cd ../scripts/ckbfs && npm ci
npx tsx pack.mts                                       # client/web → site.bin
TESTNET_KEY_FILE=… npx tsx publish.mts                 # writes game/public/ckbfs/mirror.json
npx tsx verify.mts                                     # reads it back two ways
```

The 4.6 page is about 36 MB of artwork, sound and music (each a file fetched only when a scene needs it); the mirror published on 2026-12-12 holds the earlier 2.3 MB page. A new mirror costs CKB in proportion to the archive: what goes into it, and when the loader fetches each part, is the publisher's choice.

`publish.mts` resumes after an interruption: it keeps its progress in `.publish-state.json`. `verify.mts` reads the file back with the loader's own reader and with the CKBFS SDK (`@ckbfs/api`). It checks both against the local archive and records the fees.

The browser test is `game/tests/e2e/ckbfs-mirror.cjs`. It drives the loader, starts a practice run in the mirrored game, and opens the app address in a fresh tab.

## Found while publishing

- **The CKBFS v3 type script took 200 KB of content in one transaction, but not 250 KB** (exit −1). The archive went up in 200 KB slices, cut into 30 KB witnesses. Witnesses larger than that also tripped the default lock (exit −22).
- **`@ckbfs/api` 2.0.19 append:** when `witnessStartIndex` is not passed, it records content index 0 in the cell, while the content starts at witness 1. The script refuses this (exit 112). `publish.mts` calls the SDK's `createAppendV3Transaction` with `witnessStartIndex: 1`.
- **The SDK sizes the fee before the signature is in witness 0,** so its transactions fell about 120 shannons short of the minimum fee rate. `publish.mts` uses 1,200 shannons/KB.
- **A local build differs from the Pages build only in chunk file names.** Every chunk differs only in the hashed names of the other chunks it imports; the code is the same.
