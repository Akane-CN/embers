[English](DEPLOY.md) | 中文

# 部署余烬（写给 AI Agent 的说明）

你要部署的是**余烬（Embers）**：一个对局结果在 CKB 上验证的卡牌构筑游戏。部署分两半：

- **链上（CKB 测试网）：** 六个脚本，外加一个给新玩家的赞助池。
- **链下：** 一个静态网站。没有服务器、没有数据库、没有 API key：页面直接连公共测试网 RPC 和玩家的钱包。
- **可选：** 运营方的 Fiber 赏金服务（第 7 步）：服务器上的一个 Fiber 节点、一个 LSP 和一个小 API。

按顺序完成各步，每一步都写了怎么检查，检查通过再往下走。最后按[汇报](#汇报)一节报告。

## 选择范围

- **只部署网站：** 使用测试网上已有的脚本：跳过第 3–4 步，`contracts/deployments/testnet.json` 保持不变。不需要 CKB。
- **全部部署（默认）：** 部署自己的一套脚本，给自己的赞助池注资，再发布连接这套脚本的网站。约需 162,000 测试网 CKB，可以从水龙头免费领取（第 2 步）。

除非用户只要网站，否则做全部部署。

## 0. 环境要求

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| git | 2.42 或更新 | 仓库使用 SHA-256 对象格式 |
| Node.js | 22 | 游戏和部署脚本 |
| Bun | 1.4 | 游戏页面（`client/`）的构建和 QA 脚本 |
| Rust | stable，带 `riscv64imac-unknown-none-elf` 和 `wasm32-unknown-unknown` 两个 target | 引擎和脚本 |
| clang 和 llvm-ar | 18 | `ckb-std` 要为 RISC-V 编译少量 C 代码 |
| Chromium 加 Playwright | 任意 | 可选，用于浏览器测试 |

```bash
rustup target add riscv64imac-unknown-none-elf wasm32-unknown-unknown
```

如果出站 HTTPS 要经过代理，在 Node 命令前加 `NODE_USE_ENV_PROXY=1`。

## 1. 获取代码、构建、测试

```bash
git clone https://github.com/Akane-CN/embers && cd embers
```

如果要用 GitHub Pages 发布到用户自己的账号下，先 fork 仓库，再克隆 fork，后面的命令相同。

构建并测试规则引擎：

```bash
(cd engine && cargo test --release -p embers-core && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)
```

构建六个脚本（每个 `.cargo/config.toml` 都已把 C 编译器指向 clang）：

```bash
for s in embers-run embers-mint embers-sponsor embers-duel embers-result embers-offer; do (cd contracts/$s && cargo build --release) || break; done
```

在 CKB-VM 里跑脚本测试：

```bash
(cd contracts/tests && cargo test --release)
```

安装并测试根目录脚本和游戏，再构建并测试游戏页面（`client/`，美术组 4.6 版客户端；它的链上界面打包了 `game/src`，所以要先安装 `game`）：

```bash
npm ci
(cd game && npm ci && npm test)
(cd engine && cargo build -p embers-bridge --release --target wasm32-unknown-unknown)
(cd client && bun install && bun run test)
```

**检查：**
- 引擎 36 项、脚本 134 项（另有 5 项特意忽略：已知情形，见 [SECURITY.zh-CN.md](SECURITY.zh-CN.md#已知未修复)）、游戏 203 项测试全部通过；
- 在 `client/` 运行 `bun run test` 会打印五行，都以 `OK` 或 `passed` 结尾，最后一行是 `… texts and 52 card titles have Japanese.`；
- 六个二进制都在 `contracts/*/target/riscv64imac-unknown-none-elf/release/` 下。

## 2. 测试网私钥和测试网 CKB（仅全部部署）

在仓库之外创建私钥。永远不要提交它、打印它或粘贴到任何地方：

```bash
npx tsx scripts/chain/new-key.mts ~/.embers/testnet.key
```

```bash
export TESTNET_KEY_FILE=~/.embers/testnet.key
```

查看地址和余额：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/address.mts
```

从公共测试网水龙头给这个地址注资。每次领取 10,000 CKB，每个地址每月有上限：

```bash
ADDR=$(NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/address.mts | awk '/^address/{print $2}')
for i in $(seq 1 19); do curl -s -X POST https://faucet-api.nervos.org/claim_events -H 'content-type: application/json' --data "{\"claim_event\":{\"address_hash\":\"$ADDR\",\"amount\":\"10000\"}}" >/dev/null; done
```

查看剩余额度：

```bash
curl -s "https://faucet-api.nervos.org/claim_events?address_hash=$ADDR" | grep -o '"remaining":[0-9]*'
```

**检查：** 余额达到约 162,000 CKB。领取通常几分钟内到账。

CKB 的用途：

| 项目 | CKB |
| --- | --- |
| `embers-run` 和 `embers-mint` 的代码 Cell | 约 72,600 |
| 7 个铸币 Cell | 约 750 |
| `embers-sponsor` 的代码 Cell | 约 4,100 |
| `embers-duel` 的代码 Cell | 约 62,600 |
| `embers-result` 的代码 Cell | 约 5,000 |
| `embers-offer` 的代码 Cell | 约 4,200 |
| 赞助池（默认 1 × 10,000） | 10,000 |
| 端到端测试（单人局和一场对决） | 约 3,000 |

代码 Cell 每字节占 1 CKB。想少花一些，第 3 步给池子注资时用小一点的数额。

## 3. 链上部署（仅全部部署）

部署 `embers-run` 和 `embers-mint`，并为每种代币创建一个铸币 Cell：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy.mts
```

部署 `embers-sponsor` 并给池子 Cell 注资。参数是分片数（每片一个池子 Cell，各自负责一部分地址）和每个池子的 CKB，默认是 1 和 10000。如果已经部署过赞助池，脚本会先把旧的池子 Cell 退回赞助方：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-sponsor.mts 1 10000
```

每次发放把 1,000 CKB 直接付到新玩家的地址：一笔交易，不用签名，每个地址只能领一次。

部署 `embers-duel`（同种子押卡对决）：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-duel.mts
```

部署 `embers-result`，也就是免签名的结果 lock，这样记录一局并领奖只需签名一次（约 5,000 CKB）：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-result.mts
```

部署 `embers-offer`，也就是 L1 卡牌挂单的 lock，这样挂出的卡可以用 L1 上的 EMB 一笔交易买下（约 4,200 CKB）：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts
```

这些脚本都会等交易上链，并写入 `contracts/deployments/testnet.json`，游戏就是按这个文件构建的。被替换的旧记录保存在 `previous` 下。

脚本按二进制的 data hash 引用，而不是 type id。如果你构建出的二进制与原版字节完全相同，code hash 就和原版一样：你的代码 Cell 只是多出来的副本，你的铸币 Cell 铸的也是同一批代币。这是预期行为，因为脚本里没有任何私钥。换一套工具链构建，hash 会不同，代币也就各自独立。赞助池则总是你自己的：池子的 args 里带着你的 lock hash。

**检查：**
- `contracts/deployments/testnet.json` 里有 `run`、`mint`、`tokens`（7 项）、`sponsor`、`duel`、`result` 和 `offer`；
- 脚本打印的每个交易链接，在 https://testnet.explorer.nervos.org 上都显示已上链（committed）。

## 4. 链上验证（仅全部部署）

用游戏自己的引擎在测试网上连续打局，直到赢到一张账本卡，再带这张卡开一局：

```bash
NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/e2e.mts
```

过程中节点必须拒绝三笔错误交易：伪造的结果（脚本错误码 14）、超额铸币（35）、不持有的卡（16）。

**检查：**
- 脚本最后打印代币余额；
- `reports/chain-e2e.json` 里列出了开局、结束、领奖交易。

然后用游戏自己的交易构建代码在两个钱包之间打一场完整的对决。需要第二把私钥，约 1,500 CKB：用 `scripts/chain/new-key.mts` 生成，再从水龙头领一次。脚本会从第一个钱包转给第二个钱包它要押的灰烬碎片（上面的单人局会赢到一些）：

```bash
DUEL_B_KEY_FILE=~/.embers/testnet-b.key NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/duel-e2e.mts
```

节点必须拒绝替对方承诺（63）、抄袭磁带（71）和把押注付给输家的结算（73）。结算不带签名发出：手续费从 A 的押金里扣。记录在 `reports/chain-duel-e2e.json`。`DUEL_STAKE_TOKEN` 和 `DUEL_LOADOUT` 决定 A 押什么、带什么（默认押一张 L2、带一张 L1；只有一张 L4 的钱包用 `DUEL_STAKE_TOKEN=3 DUEL_LOADOUT=`）。双方打出同一盘磁带时（同一个种子上用同一套卡组），「抄袭磁带」这项检查不适用，会被跳过。

可选：检查 JoyID lock 是否接受游戏的交易结构。脚本像 JoyID 原生密钥那样用 P-256 密钥签名：

```bash
JOYID_TEST_KEY_FILE=~/.embers/joyid-test.pem NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/joyid-lock.mts
```

## 5. 构建并发布网站

```bash
(cd client && bun build.mjs --web)
```

产物 `client/web/` 是普通的静态文件夹（约 36 MB：每张图、每个音效和引擎都是单独的文件，场景用到时才请求；第一屏约 5 MB），可以放在任何静态托管、任何路径下。

构建时按需设置：

| 变量 | 作用 |
| --- | --- |
| `VITE_OPERATOR_URL` | 运营方 API（第 7 步）：Fiber 赏金、卡牌交易所和卡面套装商店。留空时这些界面会提示未配置运营方。 |
| `VITE_PUBLIC_URL` | 网站所在的地址。 |
| `VITE_COIN_ARGS`、`VITE_COSMETIC_ARGS` | 只在发行了自己的游戏币或外观时需要（第 7 步）。 |
| `EMBERS_UNLOCK_SKINS=1` | 活动用：所有卡面套装直接解锁，不需要钱包也不需要购买。 |
| `VITE_MOCK_CHAIN=1` | 模拟钱包和链，用于演示和不联网的浏览器测试。 |

用 **GitHub Pages** 发布时，使用仓库自带的工作流 `.github/workflows/pages.yml`：
1. 在仓库设置里，把 **Pages → Build and deployment → Source** 设为 **GitHub Actions**。如果你的工具能调用 GitHub API，下面这条命令效果相同：

   ```bash
   gh api -X POST repos/OWNER/REPO/pages -f build_type=workflow
   ```

2. 推送到 `main`，或手动运行 “Pages” 工作流。它会构建引擎（两个 WebAssembly 模块），安装 `game`，跑游戏页面的 QA 脚本，并把 `client/web` 发布到 `https://OWNER.github.io/REPO/`。设置仓库变量 `OPERATOR_URL` 即可传入 `VITE_OPERATOR_URL`。
3. 先提交更新后的 `contracts/deployments/testnet.json`，网站才会用你部署的脚本。

工作流用普通的 `git` 克隆，因为 `actions/checkout` 拉不了 SHA-256 仓库。

**检查：**
- 网站打开后进入主厅，语言按钮依次切换 中文 → EN → 日本語；
- 主厅顶栏显示**连接钱包**，点开是 CCC 的钱包列表；
- **朝圣 · CKB** 列出各项检查，CKB 不足的钱包会出现**新手赞助**；
- **长夜契约**和**经典快局**都能打开牌桌。

**活动用（黑客松演示）。**
- 视差全息是所有玩家的默认材质，每套卡面都能用，不需要解锁。
- 想让玩家把每套卡面也试个遍，构建时加 `EMBERS_UNLOCK_SKINS=1`（不需要钱包，不需要购买）；正式网站不加。
- 没有 CKB 的玩家从**新手赞助**开始：确认赞助池余额（第 3–4 步）够每位预计玩家领一次。
- 不接运营方时（`VITE_OPERATOR_URL` 留空），链上开局、记录、领取和对决照常；Fiber 赏金、交易所和卡面套装商店会提示未配置运营方。
- 完全没有网络时，用 `VITE_MOCK_CHAIN=1` 构建模拟钱包和链来演示。

**可选：把网站也放上链。** 这会把构建结果按文件存进 CKBFS 文件，并通过 `ckbfs/` 下的加载页提供。整个 4.6 页面（37.5 MB）用了 8 个 CKBFS Cell（各 193 CKB）和约 0.45 CKB 手续费；之后的构建只追加有改动的文件。每一步的说明见 [docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md)：

```bash
(cd scripts/ckbfs && npm ci && TESTNET_KEY_FILE=$TESTNET_KEY_FILE npx tsx publish-site.mts && npx tsx verify-site.mts)
```

`publish-site.mts` 会写入 `game/public/ckbfs/mirror.json`，提交它，Pages 工作流就会发布加载页。即使没有它，给加载页加上 `?id=<第一个 CKBFS 文件的 type id>` 也能加载你那一份。

## 6. 浏览器测试（可选）

测试构建会加入一个钩子，用私钥文件代替钱包签名：

```bash
(cd game && npm run build:test)
```

在后台启动预览：

```bash
(cd game && npx vite preview --outDir dist-test --port 4174 &)
```

用已注资的私钥跑两局：开局、打完、记录、领奖：

```bash
(cd game && TESTNET_KEY_FILE=$TESTNET_KEY_FILE node tests/e2e/chain-ui.cjs)
```

一个没有 CKB 的全新玩家：先领新手赞助（一笔交易，不用签名），再领一次会被页面拒绝，然后打一局拿奖励：

```bash
npx tsx scripts/chain/new-key.mts ~/.embers/newcomer.key
```

```bash
(cd game && NEWCOMER_KEY_FILE=~/.embers/newcomer.key REPORT=../reports/newcomer-grant.json node tests/e2e/newcomer.cjs)
```

`REPORT` 可以不加，加上会把交易记下来。再绕过页面、直接向链上发第二次领取，确认 lock 本身会拒绝（错误 52）：

```bash
NEWCOMER_KEY_FILE=~/.embers/newcomer.key REPORT=reports/newcomer-grant.json NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/grant-twice.mts
```

一场对决，两个钱包各开一个页面：发起、接受、各打一局、承诺、揭示、结算（第二个钱包需要一些灰烬碎片，第 4 步的对决脚本会转给它）：

```bash
(cd game && DUEL_URL=http://localhost:4174/ KEY_A=$TESTNET_KEY_FILE KEY_B=~/.embers/testnet-b.key node tests/e2e/duel-ui.cjs)
```

从 CKBFS 加载网站（先在 `client/` 里执行 `bun build.mjs --web`；测试会自己提供 `client/web`，用 `SITE_URL=https://…/` 可以测已部署的网站）：

```bash
(cd game && node tests/e2e/ckbfs-site.cjs)
```

JoyID 弹窗本身无法自动化：JoyID 会按 AAGUID 拒绝虚拟认证器。`tests/e2e/joyid-canary.cjs` 检查到这道门为止的所有环节。

## 7. Fiber 赏金（可选）

这会加上：每一局记上链的对局一笔经 Fiber 支付的 EMB 赏金；卡牌市场，卡可以用 L1 上的 EMB 或经 Fiber 购买；以及可选的运营方商店和外观。见 [docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md)。网站仍然是静态的。运营方需要在服务器上长期运行三个进程。用 Docker 或 Coolify 运行它们，或者让一台服务器接上本项目自己的测试网运营方，按 [deploy/README.zh-CN.md](deploy/README.zh-CN.md) 操作；下面是它所做事情的手动步骤：

| 进程 | 命令 | 需要 |
| --- | --- | --- |
| 运营方 Fiber 节点 | `fnn -c config.yml -d <目录>`（[Fiber v0.10.1](https://github.com/nervosnetwork/fiber)） | 一个有 CKB 的 L1 钱包，用来开通道 |
| LSP 节点 + LSP 模块 | 节点用 `fnn …`，模块用 `npx tsx operator/lsp.ts` | 一个持有 CKB 和 EMB 的 L1 私钥（`LSP_KEY_FILE`），用来建 claim Cell：一笔 EMB 的 B 路付款会占用这笔 EMB 和约 211 CKB，其中 142 CKB 是替玩家垫付的代币 Cell，按 `LSP_COIN_PER_CKB` 以 EMB 扣回 |
| 运营方 API | `npx tsx operator/main.ts` | 运营方节点的 RPC 和 LSP 的 API。记录保存在 `OPERATOR_STATE` 及其旁边（`-market.json`）。开商店还需要一把持有 CKB 和 EMB 的 L1 私钥（`SHOP_KEY_FILE`） |

步骤：
1. **发行游戏币。** 赏金和卡价都用 EMB 计，它是运营方自己的 xUDT，从不用 CKB；没有它，运营方 API 和 LSP 模块都不启动。参照 `scripts/fiber/coin.mts` 修改：它用单独的发行私钥给运营方节点钱包、LSP 节点钱包和 LSP 模块的钱包（`LSP_KEY_FILE`）铸造 EMB，并写出 `embers-coin.json`。发行私钥要离线保存。
2. **配置两个 Fiber 节点。** 用 Fiber 源码里的测试网配置（`config/testnet/config.yml`）启动，并在 `ckb.udt_whitelist` 里加上 EMB。这一项需要代币的 script、它的 cell dep（xUDT 代码 Cell）和 `auto_accept_amount`；`scripts/fiber/env.mts` 里的 `templateWithCoin` 会写出这一项的准确内容。RPC 只监听 `127.0.0.1`。
3. **从运营方节点向 LSP 节点开通道。** 一条 CKB 通道，一条 EMB 通道（`open_channel` 时带上 `funding_udt_type_script`），等两条都变成 `ChannelReady`。自己跑节点的玩家与 LSP 开通道，LSP 也给他们开 EMB 通道。
4. **启动 LSP 模块：**

   ```bash
   EMBERS_COIN=embers-coin.json LSP_FIBER_RPC=http://127.0.0.1:8237 LSP_KEY_FILE=~/.embers/lsp.key LSP_PAYER_KEY_HASHES=0x… npx tsx operator/lsp.ts
   ```

   LSP 模块就是 fiber-claim-cell，在 `package.json` 里钉在提交 `aaa4b13`；`npm ci` 会装好它。

   `LSP_PAYER_KEY_HASHES` 列出运营方付款密钥的 sha256（逗号分隔，`0x` 十六进制），这样赏金发票可以用满接收方的发票上限，可以开在运营方指定的支付哈希上（这局结束交易承诺的哈希之一），B 路也会为赏金垫付代币 Cell。在仓库之外生成一次密钥，把它的哈希交给 LSP：

   ```bash
   openssl rand -hex 32 > ~/.embers/lsp-payer.key
   echo 0x$(tr -d '\n' < ~/.embers/lsp-payer.key | sha256sum | cut -d' ' -f1)
   ```

   `LSP_COIN_PER_CKB` 是 B 路为垫付接收方的代币 Cell（142 CKB，JoyID 钱包 144 CKB）收取的汇率，单位是每 CKB 多少个币，可以是小数（默认 1，例如 `2.5`）。这等于 LSP 拿 CKB 换游戏币，它只为带付款方密钥（运营方的赏金）或接收方自己令牌（卖家自己的卖卡）要的发票这样做。把它设成不低于一个 CKB 在游戏币里的价值。

   LSP 模块和运营方 API 只从 `CKB_RPC_URL` 读链（默认 `https://testnet.ckb.dev/`）。它们的客户端不带备用节点（`fallbacks: []`）：否则 CCC 的公共客户端会把失败的请求转给别的公共节点，而落后的节点会对 `CKB_RPC_URL` 已经有的东西回答「unknown」。LSP 不能把这样的回答当成它自己节点的回答。

5. **启动运营方 API**（卡牌市场也由它提供）：

   ```bash
   EMBERS_COIN=embers-coin.json OPERATOR_FIBER_RPC=http://127.0.0.1:8227 LSP_URL=http://127.0.0.1:18300 LSP_PUBLIC_URL=https://lsp.example.org EMBERS_LSP_PAYER_KEY_FILE=~/.embers/lsp-payer.key npx tsx operator/main.ts
   ```

   运营方向 LSP 要赏金发票时，会把 `EMBERS_LSP_PAYER_KEY_FILE`（或直接给出密钥的 `EMBERS_LSP_PAYER_KEY`）作为 bearer 令牌发过去。不配置的话，赏金要和所有人共用 LSP 那个很小的匿名上限。

   `LSP_URL` 不再需要为了正确性而信任。运营方每次都在这局结束交易承诺的某个支付哈希上要赏金发票，只为正好开在这个哈希上（金额、币种、LSP 的节点也都对）的发票付款。原像只在玩家手里，所以 LSP 和通往它的路径上的任何人都拿不走赏金；最多让一笔付款失败，运营方再用下一个哈希重付。所以 LSP 可以是第三方的。不过仍然要像这里一样用 localhost，或者用 TLS：付款密钥会作为 bearer 令牌发到那里，谁拿到它，谁就能占用 LSP 为运营方付款保留的额度（[SECURITY.zh-CN.md](SECURITY.zh-CN.md#仍然需要信任的部分)）。

   L1 挂单要求 `contracts/deployments/testnet.json` 里有 `embers-offer`（第 3 步）。公告板扫描链上的挂单 Cell，把条款标准的每一个都列出来：没人需要贴挂单，也没有要配置的市场密钥。
6. **可选：商店与外观。**
   - 商店回收价格不高于它回收价的挂单卡，再转卖出去，全部经挂单 Cell，用它自己的 L1 钱包。它不铸任何东西：库存只来自回收。用 `scripts/chain/new-key.mts` 生成一把私钥，给它的地址转入 CKB 和发行方的 EMB（测试环境给 20,000），然后在运营方 API 的命令里加上 `SHOP_KEY_FILE=~/.embers/shop.key`。它的每个挂单 Cell 约 292 CKB，所以要给够它保持的挂单所需的 CKB（最多 `SHOP_MAX_OFFER_CKB`，默认 1,500，约五张挂单），再加上手续费。测试环境一开始给它 3,000 CKB；第二轮对抗测试之后的测试网运行前，又给它充了 3,000 CKB。价格在 `operator/shop.ts` 的 `SHOP_PRICES` 里。
   - 要卖外观，用游戏币的发行私钥运行 `scripts/fiber/cosmetics.mts`：它给商店的钱包把每种外观各铸 10 个，并写出 `embers-cosmetics.json`。在运营方 API 的命令里加上 `EMBERS_COSMETICS=embers-cosmetics.json`。商店每种保持一张挂单，`/api/info` 会列出目录。
   - **4.6 版页面的卡面套装是外观 8–11**（花庭绘卷 480、星轨仪 420、蚀夜绘卷 580、鎏金圣银 720 EMB）。如果之前已经发行过外观，再运行一次脚本：它只发行文件里还没有的 id，并追加进去。`npx tsx scripts/fiber/cosmetics.mts --args` 不发交易，打印每个 id 的代币 args；8–11 必须与 `game/src/chain/pinned.ts` 一致。重启运营方 API，商店就会挂出它们：先挂卡面套装，其余外观在额度允许时再挂。每张挂单约占 292 CKB，所以要把 `SHOP_MAX_OFFER_CKB` 调高（例如 3,000），并给商店钱包备足相应的 CKB。之后卡面工坊用 EMB 一笔 L1 交易出售每套卡面，并从 CKB 读取钱包持有的套装。项目自己在测试网上的发行已于 2026-12-16 铸出这四套（`reports/cosmetics.json`）。
7. 给两个 API 都加上 HTTPS：浏览器会调用运营方 API（`/api/info`、`/api/bounty`、`/api/market`）和 LSP 的 API。两者都对任意来源返回 CORS 头，不使用 cookie。
8. 构建网站时设置 `VITE_OPERATOR_URL=https://operator.example.org`。用 GitHub Pages 的话，设置仓库变量 `OPERATOR_URL`，工作流会把它传给构建。
9. **如果你发行了自己的游戏币或外观**，构建网站时设置 `VITE_COIN_ARGS`（游戏币的 xUDT args）和 `VITE_COSMETIC_ARGS`（各外观的 xUDT args，逗号分隔，按 id 排列）。页面把它们钉死（`game/src/chain/pinned.ts`；默认值是测试网上的那次发行，见 `reports/embers-coin.json` 和 `reports/cosmetics.json`），`/api/info` 给出别的值时页面拒绝这个运营方。页面上和 URL 里都改不了它们。

限额，都是可选的，默认值适合测试网：

| 进程 | 变量 | 默认 | 限制什么 |
| --- | --- | --- | --- |
| 运营方 API | `SHOP_MAX_OFFER_CKB` | 1500 | 商店同时放在挂单 Cell 里的 CKB（已接和已锁的挂单也算） |
| 运营方 API | `SHOP_FIBER` | 开 | `0`：商店的挂单只能在 L1 上买，不能经 Fiber 买（[docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#商店经-fiber-出售)） |
| 运营方 API | `SHOP_FIBER_ON_NODE` | 开 | `0`：商店在 L1 上用 claim Cell 收款，每笔少收约 142 EMB，不经运营方节点的通道 |
| 运营方 API | `SHOP_FIBER_STATE` | `OPERATOR_STATE` 旁边 | 商店经 Fiber 的交易及其原像：要保密，也要备份 |
| 运营方 API | `SHOP_FIBER_MAX_UNPAID` | 100 | 商店经 Fiber 的订单中已接或已锁、尚未付款的最多张数；每个客户最多一张 |
| 运营方 API | `MARKET_TAKES_PER_CLIENT`、`MARKET_TAKE_WINDOW_MINUTES` | 每 15 分钟 3 次 | 一个客户端地址在一个时间窗内能接的 Fiber 单（无论如何每个买家 lock 同时只能接一单） |
| LSP 模块 | `LSP_ANON_INVOICES` | 4 | 既没有接收方令牌也没有付款方密钥的调用者，每个接收方能开的未付发票数 |
| LSP 模块 | `LSP_ANON_EXPIRY_SECONDS` | 600 | 这些匿名发票的有效期 |
| LSP 模块 | `LSP_MAX_RECEIVERS` | 50000 | 可注册的接收方数量 |
| LSP 模块 | `LSP_REGISTRATIONS_PER_HOUR` | 30 | 每个客户端地址每小时的注册次数 |
| 运营方 API、LSP 模块 | `TRUST_PROXY_HOPS` | 0（`deploy/compose.yml` 里为 1） | API 前面的反向代理层数。在代理后面时，所有请求都来自代理，按客户端计的限额（公告板的接单、LSP 的登记）会变成所有人共用一个；设置后改按代理在 `X-Forwarded-For` 里报告的客户端地址计。直接对外提供 API 时保持 0 |
| LSP 模块 | `LSP_MAX_EXPOSURE_CKB` | 50000 | 同时放在 claim Cell 里的 CKB。超出上限时付款等着腾出空间，claim 窗口关闭前还没有空间就退回付款方 |
| LSP 模块 | `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB` | 2000 | 同上，针对一个接收方 |
| LSP 模块 | `LSP_MAX_EXPOSURE_PER_PEER_CKB` | 25000 | 同上，针对经同一个通道对端进来的付款：接收方 id 不花钱，通道要花钱。带付款方密钥的付款和其余付款分开计算 |
| LSP 模块 | `LSP_MAX_ANON_EXPOSURE_CKB` | `LSP_MAX_EXPOSURE_CKB` 的 10% | 匿名付款（不带令牌）能用的部分 |
| LSP 模块 | `LSP_PAYER_RESERVED_EXPOSURE_CKB` | `LSP_MAX_EXPOSURE_CKB` 的一半（配置了付款方密钥时） | 留给带付款方密钥的付款（运营方的赏金）的部分。不带付款方密钥的付款，无论匿名还是带接收方自己的令牌，都用不了它；它们仍能占满其余部分，让卖家的 B 路卖款等着 |
| LSP 模块 | `LSP_COIN_PER_CKB` | 1 | 不是限额：B 路为垫付的代币 Cell 收取的汇率，每 CKB 多少个币（第 4 步） |

客户端地址取的是 socket 地址。在反向代理后面，所有客户端共用一个地址，也就共用一个限额。

有几项限额没有对应的变量。它们是代码里的选项，`operator/main.ts` 和 `operator/lsp.ts` 用的都是默认值：

| 进程 | 选项 | 默认 | 限制什么 |
| --- | --- | --- | --- |
| 运营方 API | `bountyFreeAttempts`（`OperatorDeps`，`operator/server.ts`） | 3 | 一个结果的赏金可以连续发起的付款次数 |
| 运营方 API | `bountyRetryIntervalMs`（同上） | 1 小时 | 用完之后，每个间隔最多发起一次新付款。时间上没有限制，但一局的赏金最多付 8 次，每个结束交易承诺的哈希一次（`BOUNTY_HASHES`，`operator/verify.ts`） |
| 运营方 API | `maxInFlightBountiesPerPlayer`（同上） | 2 | 一位玩家同时未了结（SENDING、SENT，或结果未知）的赏金数 |
| LSP 模块 | `maxPayerKeyCellsPerLock`（fiber-claim-cell 的 LSP 配置） | 5 | 同一个接收方 lock 同时存在的、为付款方密钥付款（运营方的赏金）建的 claim Cell 数 |

赏金规则和每位玩家的每日上限（任意 24 小时内 5 笔）在 `operator/bounty.ts`。想先在本地不用服务器试一遍，见 [docs/FIBER.zh-CN.md](docs/FIBER.zh-CN.md#自己跑一遍本地)。

**检查：**
- `curl https://operator.example.org/api/info` 返回 LSP 地址、游戏币和赏金规则。
- 网站标题页出现 **Fiber 赏金** 和 **卡牌交易**；一局记上链之后，结算页会提供领取赏金。
- 开了商店的话：`curl https://operator.example.org/api/market` 返回的 `shop` 里有它的 lock hash 和价格，公告板上也能看到商店的挂单。

## 重新部署一个脚本

修过的脚本是新的二进制，也就有新的 code hash：旧代码下的 Cell 仍然留在旧代码下。下面是 2026-12-13 对抗测试之后重新部署 `embers-offer` 和 `embers-duel`、2026-12-14 第四轮和第五轮之后两次重新部署 `embers-duel`、同一天稍晚为修复 R3-V2 重新部署 `embers-mint`、以及把 `embers-run`、`embers-mint` 和 `embers-duel` 重新编译得更小后一起重新部署时的顺序（[SECURITY.zh-CN.md](SECURITY.zh-CN.md#对抗测试2026-12-13)、[R4-V1](SECURITY.zh-CN.md#第四轮)、[R5-V1](SECURITY.zh-CN.md#第五轮)、[R3-V2](SECURITY.zh-CN.md#第五轮之后修复-r3-v2)、[开发日志第十八篇](docs/devlog/2026-12-14-f.zh-CN.md)）：

1. **先把旧代码下的东西清空。** 停掉运营方 API，免得商店又挂出新单。趁 `contracts/deployments/testnet.json` 里还是旧的挂单 lock，为每个挂过单的钱包（包括商店）撤回旧 lock 下的所有挂单：`withdraw-offers.mts` 用的是它读到的那份部署。测试网上这一步撤回了商店的 9 张挂单。重新部署铸币 lock 之前，也要撤回每一张卡或碎片的挂单：部署之后，它们就是游戏不再认的旧 type 代币。测试网上商店里旧 type 卡的挂单就是这样撤回的。重新部署引擎脚本之前，链上没有活着的挂单 Cell，所以没什么要撤回的。

   ```bash
   TESTNET_KEY_FILE=~/.embers/shop.key NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/withdraw-offers.mts
   ```

   对决脚本则要确认旧代码下没有活着的对决 Cell：`duel-cleanup.mts` 撤回一个钱包未被接受的发起，结算它能结算的对局，并打印仍在等待的对局。
2. **部署新代码**，用 `deploy-offer.mts` 或 `deploy-duel.mts`（第 3 步），铸币 lock 用 `deploy-mint.mts`，由规则引擎构建的三个脚本则用 `deploy-engine.mts`。旧记录移到 `previous`，带上 `supersededAt`。

   ```bash
   (cd contracts/embers-mint && cargo build --release)
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-mint.mts
   ```

   `deploy-mint.mts` 只部署铸币 lock 和 7 个新的铸币 Cell，保留对局的代码 Cell。它会改变 `run.args`（里面写着铸币代码的 hash）、每种代币的铸币 lock hash 和 type hash，以及对决的 `typeArgs`。之前铸出的卡和碎片变成旧 type 的代币，之前记录的结果 Cell 不再能领赏金。

   引擎本身改了之后（2026-12-14 那次是同一套规则的更小构建），把 `embers-run`、`embers-mint` 和 `embers-duel` 一起重新部署：

   ```bash
   (cd contracts/embers-run && cargo build --release) && (cd contracts/embers-mint && cargo build --release) && (cd contracts/embers-duel && cargo build --release)
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-engine.mts
   ```

   `deploy-engine.mts` 在一笔代码交易里部署这三个二进制，再加 7 个新的铸币 Cell。它保留结果 lock、挂单 lock 和赞助池：它们自己不写任何引擎代码的 hash，而是从它们检查的 Cell 里读对局和铸币的 code hash。它更新 `run`（code hash、args、cell dep、大小）、`mint`、`tokens` 和 `duel`（code hash、cell dep、大小、type args），旧值放在 `previous` 里；`deploy.mts` 则会把整份记录重写。和铸币 lock 一样，之前铸出的卡和碎片变成旧 type 的代币，之前记录的结果 Cell 属于旧的对局 type。新的代码 Cell 大约每字节要 1 CKB：测试网上部署者有 33,938 CKB，部署需要约 124,000 CKB，所以先收回了用不着的代码 Cell（第 4 步），包括之前的对局和对决代码。
3. **重新构建、重启。** 构建并发布网站（第 5 步），重启运营方 API：两者都从 `contracts/deployments/testnet.json` 读 code hash。
4. **收回旧的代码 Cell。** 代码 Cell 每字节占 1 CKB。`reclaim-code.mts` 按 Cell 的 out point（`previous` 下那条记录的 `cellDep.txHash:index`）把它收回：

   ```bash
   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/reclaim-code.mts 0x…:0 0x…:0
   ```

   只有代码 Cell 属于这个钱包，并且链上没有任何活着的 Cell 在任何 hash type（`data`、`data1`、`data2`）下把这份代码用作 lock 或 type，它才会花掉这个 Cell。lock 的代码一旦没了，这个 lock 下的 Cell 就永远花不掉，所以仍在使用的代码 Cell 会原样留下，并打印出正在用它的那个 Cell。把这次收回记成 `previous` 下那条记录的 `reclaimedIn`。旧的铸币代码 Cell 收不回来：旧的铸币 Cell 还在用它们，而铸币 Cell 只在支付应付的代币时才动。第一版部署的对局代码（42,304 B）也收不回来：旧的结果 Cell 还在用它。

到目前为止的重新部署：

| 日期 | 脚本 | Code hash | 部署交易 |
| --- | --- | --- | --- |
| 2026-12-13 | `embers-offer` | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | [`0x4f7145f6…2b00`](https://testnet.explorer.nervos.org/transaction/0x4f7145f6588e6d7415f8725f490ec32df403131a9fe357d5a5fc59841b192b00) |
| 2026-12-13 | `embers-duel` | `0xbf0109b731a8928a968b165b653e70125f66cd824ec11a6e32e007c787788596`（2026-12-14 被替换） | [`0x42a62111…a7b8`](https://testnet.explorer.nervos.org/transaction/0x42a62111fd58b1aa032315998ff3a18932d00acf6b939ae0fc5c294d2c9aa7b8) |
| 2026-12-14 | `embers-duel` | `0x18f19297c7468d6b7db826139a87f3bf76a158801ff11a63e1ccbe5bd52586bc`（2026-12-14 被替换） | [`0xcfe6956b…1cbd`](https://testnet.explorer.nervos.org/transaction/0xcfe6956baa0daedfd3fc6504fcf371a6c88efc629b3be1cad552797262d01cbd) |
| 2026-12-14 | `embers-duel` | `0xb24c368d1296bc61f509db66bfabdeb741582c3f825712d50fd9522dd7888f1c`（2026-12-14 被替换） | [`0x7903e7ad…bda1`](https://testnet.explorer.nervos.org/transaction/0x7903e7ad1e88816aa88a76101bc60c40574251a03ba2311defb5c8bf0671bda1) |
| 2026-12-14 | `embers-mint` | `0xdabe361029b1a8c0804906b04251a6dea3aaea24b77f2a12c1776e4ebcc75fd9`（2026-12-14 被替换） | [`0xa56a7788…cb78`](https://testnet.explorer.nervos.org/transaction/0xa56a7788a6ef804e5c8b8183b6bcf3cd1f9e690176cfc282cb31f45cee60cb78) |
| 2026-12-14 | `embers-run` | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |
| 2026-12-14 | `embers-mint` | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |
| 2026-12-14 | `embers-duel` | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | [`0xe54dc99b…5150`](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150) |

收回：两个旧的对决代码 Cell 各 60,405 CKB（[`0x1c44a6e3…`](https://testnet.explorer.nervos.org/transaction/0x1c44a6e32dca918da1668d6ceabe3c31d2fd880b24de561a324fa8ade008a1b2)、[`0x6262b4b5…`](https://testnet.explorer.nervos.org/transaction/0x6262b4b52098039995be43bd9c60087b2d61efc5fc0ba3844caef91bc76714ad)），上一个挂单代码 Cell 4,357 CKB（[`0xcccaa496…`](https://testnet.explorer.nervos.org/transaction/0xcccaa4964fcf40e940588bfd550950e87f4c427f3473f3b8cf8ceb2fb7721e87)），都在 2026-12-13；2026-12-14 确认没有活着的 Cell 还在用之后，收回了 2026-12-13 那个对决代码 Cell 的 62,165 CKB（[`0x7808428d…`](https://testnet.explorer.nervos.org/transaction/0x7808428ddd24bcb19ea22be7db0424df04c5702bf1e22166951baa49db4cd762)）；同一天稍晚，经过同样的确认，又收回了第四轮之后部署的那个对决代码 Cell 的 62,612 CKB（[`0xb4aa0cdc…`](https://testnet.explorer.nervos.org/transaction/0xb4aa0cdc720dde7a53135f96dd58d790bfee93591882c72a12e4941c7b1a40de)）。重新部署引擎脚本之前，仍在 2026-12-14，经过同样的确认，收回了被替换的赞助池代码 Cell 的 17,653 CKB（[`0xa581b2ac…`](https://testnet.explorer.nervos.org/transaction/0xa581b2acd5f5e5f7f92d65110aea25d1c3598e831c0fd5fa4ae10fd30e5258c2)）、之前的对局代码 Cell 的 46,181 CKB（[`0x21e3a7e8…`](https://testnet.explorer.nervos.org/transaction/0x21e3a7e81874e01b6f418a861be81dc4e4c390250d7538a98e47c93bc99bb4ea)），以及第五轮之后部署的对决代码 Cell 的 62,789 CKB（[`0x1661c72f…`](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)）。

## 汇报

告诉你的用户：

- 网站地址；
- `embers-run`、`embers-mint`、`embers-sponsor` 的 code hash，以及部署它们的交易（见 `contracts/deployments/testnet.json`）；
- 赞助池：几个 Cell（分片），各多少 CKB；
- 第 4 步那一局的交易（见 `reports/chain-e2e.json`）；
- 任何失败的步骤，附上输出。

## 排错

| 现象 | 原因与处理 |
| --- | --- |
| `failed to find tool "riscv64-unknown-elf-gcc"` | 没装 clang。安装 clang 18 和 llvm-ar-18，`.cargo/config.toml` 用的就是这两个名字。 |
| CKB-VM 报 `InvalidInstruction` | 用到了 CKB-VM 不支持的原子指令。脚本本身已避开它们；不要改 target，也不要加入克隆 `bytes::Bytes` 的代码。 |
| `Resolve failed Unknown(OutPoint(...))` | cell dep 过期了。改用 CCC 的已知脚本（`client.getKnownScript`），不要写死。 |
| 水龙头领取不到账 | 这个地址本月额度用完了。换一把私钥，或者把池子开小一点。 |
| Pages 构建在 checkout 一步失败 | 有人把 `actions/checkout` 加回来了。保留 `git clone` 那一步。 |
| Node 的网络请求卡住或被拒 | 在代理环境下设置 `NODE_USE_ENV_PROXY=1`。 |

## 不碰这些，只调 UI

```bash
cd game && npm ci && npm run dev
```

只需要 Node。引擎（`public/embers.wasm`）已提交进仓库，不需要 Rust，也不需要网络。

`npm run dev:mock` 还会模拟钱包和链，链上相关的界面也能离线调。见 [game/README.zh-CN.md](game/README.zh-CN.md#调试界面)。
