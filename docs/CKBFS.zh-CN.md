[English](CKBFS.md) | 中文

# 链上的网站（CKBFS）

整个余烬网站（4.6 版页面：代码、全部图片、配乐和音效）也存放在 CKB 测试网的 [CKBFS](https://talk.nervos.org/t/ckbfs-protocol-a-standard-for-witnesses-based-content-storage-system/8342) 文件里。一个小加载页先从链上读出大厅需要的文件，校验后进入游戏；其余每个文件在游戏第一次用到时再从链上读取。

**打开：** https://akane-cn.github.io/embers/ckbfs/

![加载页：刚从测试网读出的大厅画作正在燃起](devlog/img/2026-12-16-ckbfs-loader-v2.png)

## 链上有什么

| | |
| --- | --- |
| 内容 | commit `96ea3cb` 构建出的 4.6 页面：274 个文件，链上共 37.5 MB（代码和音效 gzip 压缩，图片和音乐保持原样） |
| CKBFS 文件 | 8 个，并行写入（见[发布](#发布)）；第一个是 `0x79256146…0347`。全部 type id 都在 [mirror.json](../game/public/ckbfs/mirror.json) 里（CKBFS v3，使用协议方自己的测试网部署） |
| 交易 | 186 笔承载内容，每次发布另有 1 笔索引交易；当前索引是 [`0xdd103dca…1e4e`](https://testnet.explorer.nervos.org/transaction/0xdd103dcae206687e04ba4f6debfe4267b94ce76bd483945e6cf4a8c7d2201e4e) |
| 成本 | 8 个 CKBFS Cell 各占用 193 CKB；整站手续费约 0.45 CKB |
| 校验 | 每个文件的 sha256 都记在索引里，索引本身的 sha256 记在 mirror.json 里 |
| 记录 | [reports/ckbfs-site.json](../reports/ckbfs-site.json) |

同样的字节如果存进 Cell 数据，要占约 3,750 万 CKB（每字节 1 CKB）。CKBFS 把内容放在交易的 witness 里，只花手续费。

之前的镜像（2026-12-12：4.6 之前的页面，2.3 MB，一个归档）仍然在链上，记录保留在 [reports/ckbfs-mirror.json](../reports/ckbfs-mirror.json)。现在的加载页只读新格式。

## 怎么排布（站点格式 2）

整个网站是一条字节流：所有文件首尾相接。字节流按最多 200 KB 切片，每一片是一笔 CKBFS 交易的内容。文件按玩家用到的先后排列，顺序来自一次真实浏览器会话中各阶段请求文件的记录（[scripts/ckbfs/order.json](../scripts/ckbfs/order.json)）：

| 分组 | 内容 | 大小 |
| --- | --- | --- |
| `critical` | 页面、游戏脚本和大厅图片：大厅揭幕前必须有的文件 | 2.3 MB |
| `hall` | 大厅音乐、音效，以及大厅显示后展示的卡面套装样张 | 6.6 MB |
| `table` | 规则引擎、第一张牌桌的图片和它的音乐 | 4.3 MB |
| `rest` | 其他全部：所有卡面、所有卡面套装、其余音乐 | 23.5 MB |

每次发布最后再加一笔交易，只装**索引**：`"EMBIDX2\0"` 加 gzip 压缩的 JSON，大小约 23 KB。索引列出：
- 每笔内容交易：哈希、内容从第几个 witness 开始、承载哪段字节；
- 每个文件：字节范围、类型、编码、分组、sha256。

这样做的结果：
- 读一个文件，只需取覆盖它那段范围的几笔交易；
- 这些交易事先就知道，可以一起取：一个 JSON-RPC 批量请求带几笔，同时发几个请求；
- 交易在链上的先后顺序、放在哪个 CKBFS 文件里，都无所谓。

## 加载页怎么工作

加载页是 [game/public/ckbfs/](../game/public/ckbfs/) 里的四个静态文件，约 30 KB，没有依赖：

1. [core.js](../game/public/ckbfs/core.js) 是读取器：用 `fetch` 发普通 JSON-RPC 请求。它是一个经典脚本，在页面、Service Worker（`importScripts`）和 Node 22（校验脚本）里都能运行。
2. [loader.js](../game/public/ckbfs/loader.js) 读取 `mirror.json`，再读出它指定的索引交易，用记录的 sha256 校验索引。也可以换用两个参数：
   - `?id=<type id>`：只凭链上数据，读出某个站点第一个 CKBFS 文件的最新索引；
   - `?rpc=`：换用别的 CKB 节点。
3. 把索引交给 Service Worker（[sw.js](../game/public/ckbfs/sw.js)），自己读出 `critical` 组的文件，放进 worker 的缓存。它最先读 logo 和大厅画作，让页面随着链上数据的到来变成游戏自己的开场幕布：
   - 画作从烛火处向外燃起（WebGL 着色器），之后缓慢推近；
   - logo 泛起金光；
   - 每读到一笔交易，镀金分隔线上就点亮一颗宝石，下方的账目行写出它的区块和哈希。
4. 分隔线闪耀，页面渐黑，进入 `ckbfs/app/`；游戏的开场幕布以同样的构图从黑暗中浮现。那里的每个请求都由 worker 应答：有缓存就用缓存，没有就从链上读，即取出文件所在的交易、校验 sha256、写入缓存后返回。同时它会逐个预读 `hall` 和 `table` 两组文件。

实测（云端服务器，经公共节点 `testnet.ckb.dev`）：
- 加载页读完索引和 13 笔交易（2.6 MB）用了 3–5 秒，打开页面后 6–8 秒进入大厅。
- 用同一个读取器读完整个网站约 3 秒。
- 浏览器测试中，游戏没有任何文件来自网页服务器。

节点用 brotli 压缩响应，所以 witness 的十六进制编码在传输中几乎不增加体积。

## 等待

在链上，一个场景的图片可能要一两秒才到。游戏不显示画到一半的场景，而是把等待本身做成画面（[client/src/veil.js](../client/src/veil.js)，只在网页版里）：
- **开场幕布**：三层景深的余烬，同样的镀金分隔线（大厅每到一张图片点亮一颗宝石），以及夹在细线之间的短句。游戏从链上运行时，还有一行账目写出每笔读到的交易。
- **遮幕**：刚进入的场景，图片在片刻内还没到时盖上遮幕：场景被模糊压暗，一张卡背在光里翻转，配同样的短句，图片一到就揭开。场景内某张图片来得慢，只在角落显示一颗脉动的小宝石。
- **后台预取从不触发遮幕**，例如大厅的扇形牌，在图片到齐前显示卡背。第一个场景（大厅）也不盖遮幕。

在 GitHub Pages 上，图片通常在遮幕出现前就到了，所以很少看到它。

## 信任什么

- **字节来自 CKB。** 每个文件交给游戏之前，都要和索引里的 sha256 比对。
- **你最初拿到的那份索引。** 加载页使用 `mirror.json` 指定的索引，并校验它的 sha256。`mirror.json` 和加载页一起由 GitHub Pages 提供，所以这项检查防的是出错或作假的 RPC 节点，防不了 Pages 上的内容被改。想完全不依赖 Pages，有两个办法：
  - 自己提供这四个加载页文件：任何 `localhost` 上的静态服务器都可以，因为 Service Worker 只要求 `https` 或 `localhost`；
  - 打开 `?id=<type id>`，直接从链上取最新索引。
- **存档是共用的。** 链上版本和常规网站在同一个源（`akane-cn.github.io`）下，看到的本地存档和磁带是同一份。

## 发布

```bash
cd client && bun install && bun build.mjs --web && cd ../scripts/ckbfs && npm ci
node order.mjs                                         # 可选：重新记录文件顺序（需要 Playwright）
DRY=1 npx tsx publish-site.mts                         # 只规划：哪些是新文件、要多少笔交易
TESTNET_KEY_FILE=… npx tsx publish-site.mts            # 发送；写入 game/public/ckbfs/mirror.json
npx tsx verify-site.mts                                # 读回每个文件，与 client/web 比对
```

- **增量发布。** 发布脚本先从链上读出当前索引，只追加链上还没有的文件。文件名带内容哈希，所以新构建通常只追加代码。这个页面第二次发布只追加了 0.77 MB、5 笔交易，花费 0.01 CKB。
- **并行发布。** 一个 CKBFS Cell 一次只能追加一笔，因为每次追加都要花掉上一次生成的 Cell，而一笔追加要等几个区块才能上链。所以发布脚本同时往 `LANES` 个 CKBFS 文件里写（默认 8 个），都用同一把私钥签名：
  - 每条通道锁定自己要花的输入，避免两条通道选中同一个；
  - 私钥名下可用的 Cell 太少时，先从自己名下拆出几个 500 CKB 的 Cell；
  - 首次发布 184 片用了约 25 分钟。
- **可以中断续传。** 进度记在 `.site-state.json`。中断后重新运行会接着传；已经发出但没来得及记录的交易，会从每条通道的活 Cell 往回追溯找到。

浏览器测试在 [game/tests/e2e/ckbfs-site.cjs](../game/tests/e2e/ckbfs-site.cjs)。它自己提供 `client/web`（或打开 `SITE_URL`），通过加载页从链上加载游戏并进入牌桌；游戏只要有一个文件来自网页服务器，测试就判为失败。

## 发布时发现的问题

- **CKBFS v3 类型脚本一笔交易能接受 200 KB 内容，250 KB 就会拒绝**（退出码 −1）。所以内容按 200 KB 一片，每片再切成 30 KB 的 witness。witness 再大，默认 lock 会报错（退出码 −22）。
- **`@ckbfs/api` 2.0.19 的追加功能**：不传 `witnessStartIndex` 时，Cell 里记的内容位置是 0，而内容实际从 witness 1 开始，脚本会拒绝（退出码 112）。发布脚本显式传 `witnessStartIndex: 1`。
- **SDK 在签名写进 witness 0 之前就算好了手续费**，所以手续费比最低费率少约 120 shannon。发布脚本改用 1,200 shannons/KB。
- **单通道太慢。** 每次追加都要等上一笔上链，在测试网上每笔约 75 秒，184 片需要四个小时。改成 8 条通道后约 25 分钟。
