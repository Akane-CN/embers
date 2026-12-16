[English](CKBFS.md) | 中文

# 链上的网站（CKBFS）

整个余烬网站也作为一个 [CKBFS](https://talk.nervos.org/t/ckbfs-protocol-a-standard-for-witnesses-based-content-storage-system/8342) 文件存在 CKB 测试网上。一个小加载页从链上读出它，校验后在浏览器里运行。

**打开：** https://akane-cn.github.io/embers/ckbfs/

![加载页从测试网读完网站之后](devlog/img/2026-12-12-ckbfs-loader.png)

## 链上有什么

| | |
| --- | --- |
| 内容 | commit `005e4fa`（对决版本）的游戏构建：141 个文件、5.80 MB，打包并 gzip 成一个 2.33 MB 的归档 |
| CKBFS 文件 | Type id `0x189729646a474e1a59aabb6773fcab2e002743dd0f7f939d76c30b045b1befab`（CKBFS v3，使用协议方自己的测试网部署） |
| 交易 | 共 12 笔：1 笔[发布](https://testnet.explorer.nervos.org/transaction/0x55dd042e2e72e4b2903ca63f39c322ecd30b4b0f77d7b88f450be73113f4dc7c)，11 笔追加，[最后一笔](https://testnet.explorer.nervos.org/transaction/0x32b59b44f5794cdf69f6e5f4a175df8dc01fb3c44297801b51dd2ef11652cb23) |
| 成本 | 索引 Cell 占用 193 CKB，另付 0.028 CKB 手续费 |
| 校验 | Adler-32 `93089c5f`（CKBFS 存在 Cell 里），SHA-256 `0x6705479c…7c01`（记在 [mirror.json](../game/public/ckbfs/mirror.json) 里） |
| 记录 | [reports/ckbfs-mirror.json](../reports/ckbfs-mirror.json) |

同样的字节如果存进 Cell 数据，要占约 580 万 CKB（每字节 1 CKB）。CKBFS 把内容放在交易的 witness 里，witness 只花手续费；只有很小的索引 Cell 占用容量。

## 加载页怎么工作

加载页是 [game/public/ckbfs/](../game/public/ckbfs/) 里的五个静态文件，约 14 KB，没有依赖：

1. `loader.js` 从 `mirror.json` 读取 type id 和 RPC 地址。`?id=` 和 `?rpc=` 可以覆盖这两项，所以能加载任何 CKBFS 网站归档，也能换用任何 CKB 节点。
2. `reader.js` 用 `get_cells` 找到当前的 CKBFS Cell，再用 `get_transaction` 沿链往回读：每笔交易的首个 witness 写着上一笔交易，一直追到发布交易。它只用 `fetch` 发普通的 JSON-RPC 请求，Node 端的校验脚本用的也是这个文件。
3. 把各段拼起来，用 Cell 里的 Adler-32 校验，再算出 SHA-256。
4. 用 `DecompressionStream` 解包，存进 Cache Storage。归档格式依次是：`"EMBSITE1"`、清单长度（u32）、JSON 清单（列出每个文件的路径、类型、偏移和大小）、文件内容。
5. Service worker `sw.js` 用这份缓存应答 `ckbfs/app/` 下的所有请求。游戏构建本来就用相对路径，所以不用改就能运行。测试中 94 个请求全部由缓存应答，没有一个走网络。

新标签页直接打开 `ckbfs/app/` 也能从缓存加载；缓存被清空时，会跳回加载页。

## 信任什么

- **字节来自 CKB。** 每一段都在已上链交易的 witness 里；对不上 Cell 中 Adler-32 的内容，加载页一律拒绝。
- **你用的 RPC 节点。** Adler-32 能发现数据损坏，挡不住伪造；加载页相信它所询问的节点。默认节点是公共测试网节点 `testnet.ckb.dev`，和游戏用的是同一个。可以用 `?rpc=` 换成自己的节点。
- **mirror.json 里的 SHA-256。** 加载页拿归档和它比对。`mirror.json` 和加载页一起由 GitHub Pages 提供，所以这项检查防的是出错或作假的 RPC 节点，防不了 Pages 上的内容被改。想完全独立，就自己提供这五个加载页文件：任何 `localhost` 上的静态服务器都可以，因为 service worker 只要求 `https` 或 `localhost`。
- **存档是共用的。** 镜像和常规网站在同一个源（`akane-cn.github.io`）下，看到的本地存档和磁带是同一份。

## 发布你自己的

```bash
cd client && bun install && bun build.mjs --web && cd ../scripts/ckbfs && npm ci
npx tsx pack.mts                                       # client/web → site.bin
TESTNET_KEY_FILE=… npx tsx publish.mts                 # 写入 game/public/ckbfs/mirror.json
npx tsx verify.mts                                     # 用两种方式读回
```

4.6 版页面的图像、音效和配乐约 36 MB（每个都是单独文件，场景用到时才请求）；2026-12-12 发布的镜像装的是此前 2.3 MB 的页面。新镜像的 CKB 花费与归档大小成正比：放进哪些内容、加载页何时取哪一部分，由发布者决定。

`publish.mts` 把进度记在 `.publish-state.json`，中断后可以接着传。`verify.mts` 分别用加载页自己的读取器和 CKBFS SDK（`@ckbfs/api`）读回文件，都和本地归档比对，并统计手续费。

浏览器测试在 `game/tests/e2e/ckbfs-mirror.cjs`：它驱动加载页，在镜像出来的游戏里开一局练习，再在新标签页里直接打开游戏地址。

## 发布时发现的问题

- **CKBFS v3 类型脚本一笔交易能接受 200 KB 内容，250 KB 就会拒绝**（退出码 −1）。所以归档按 200 KB 一笔上传，每笔里再切成 30 KB 的 witness。witness 再大，默认 lock 也会报错（退出码 −22）。
- **`@ckbfs/api` 2.0.19 的追加功能**：不传 `witnessStartIndex` 时，它在 Cell 里记的内容位置是 0，而内容实际从 witness 1 开始，脚本会拒绝（退出码 112）。`publish.mts` 调用 SDK 的 `createAppendV3Transaction` 时显式传 `witnessStartIndex: 1`。
- **SDK 在签名写进 witness 0 之前就算好了手续费**，所以交易的手续费比最低费率少约 120 shannon。`publish.mts` 改用 1,200 shannons/KB。
- **本地构建和 Pages 构建只差在分块文件名。** 每个分块的差别只在它引用的其他分块的哈希文件名上，代码完全一样。
