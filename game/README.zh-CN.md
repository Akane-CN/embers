[English](README.md) | 中文

# 余烬 · 游戏客户端

可以玩的游戏本体：菜单用 React，牌桌用 PixiJS，动画用 GSAP，音效用 Howler。这里没有规则：每个操作都交给编译成 WebAssembly 的 Rust 引擎（`engine/crates/embers-wasm`），牌桌只负责播放引擎返回的事件。同一个引擎编译成 RISC-V 用于链上验证。

首次加载尽量小。钱包连接器（CCC 的弹窗和各家钱包；`src/wallet.ts`、`src/ui/WalletProvider.tsx`）是单独的分块：只有保存过连接时才在启动时加载，否则等第一次点「连接钱包」再加载。牌桌（Pixi 和 GSAP）是另一个分块，在标题页空闲时预取；音效等第一次点击或按键时才加载。后台轮询（Fiber 收款、市场）的节奏由 `src/pace.ts` 控制：有东西在进行时每 4 秒一次，否则每 30 秒一次，标签页在后台时每 60 秒一次。

## 调试界面

只需要 Node：引擎（`public/embers.wasm`）已提交进仓库，也不需要运行任何服务。

```bash
npm ci
npm run dev
```

改代码后页面会自动刷新。离线练习完全不联网。

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 游戏本体；离线练习，测试网连得上时也能上链 |
| `npm run dev:mock` | 同上，但使用**模拟链**：模拟钱包、模拟交易和出块（带短暂延迟），钱包、进度、领奖这些界面不联网、不连钱包也能调。界面上有「模拟链」标记，↺ 可重置 |
| 开发服务器地址后加 `?mockchain` | 不用重启就切到模拟链，例如 `localhost:5173/?mockchain`。`?mockchain=rich` 一开始就有全部卡牌和 5,000 CKB。构建产物会忽略它，所以线上网站的链接永远不会显示假钱包 |
| `npm test` | 通过 WebAssembly 接口完整打几局，每盘磁带都必须验证通过。还有页面的交易和 Fiber 代码对着撒谎的公告板、LSP 和运营方的测试（`tests/vuln*.test.ts`，五轮；共 203 项测试） |
| `npm run build` | 生成静态网站到 `dist/` |
| `npm run budget` | 在 `npm run build` 之后运行：把首次加载的 gzip 体积（`index.html` 加载的内容，加上图集、标题背景和引擎）和预算比较，哪一部分超了就失败。Pages 构建和 CI 工作流都会跑它 |

改哪里：

| 想改 | 文件 |
| --- | --- |
| 牌桌、卡牌、动画 | `src/pixi/board.ts` |
| 菜单、拍卖、结算、弹窗 | `src/ui/*.tsx`、`src/styles.css` |
| 双语界面文字 | `src/i18n.ts` |
| 卡牌、花色、讨债人的名称、风味文字、美术和音效（皮肤；规则文字自动生成） | `src/skin/*.json`（[docs/RESKIN.zh-CN.md](../docs/RESKIN.zh-CN.md)） |
| 操作的处理、存档、回放 | `src/game.ts` |
| 链上交易，以及模拟链 | `src/chain/chain.ts`、`src/chain/mock.ts` |
| 押卡对决：页面、流程、交易、Cell 数据 | `src/ui/DuelScreen.tsx`、`src/chain/duel.ts`（模拟链上有一个模拟对手）、`src/chain/duelTx.ts`、`src/chain/duelCodec.ts` |
| 美术 | `../art/tools/`（用代码绘制），之后运行 `npm run sync` |

在浏览器控制台里，`embers.store.getState()` 可以看到整个界面状态，`embers.game` 提供各种操作，例如 `embers.game.act([3])` 是燃烧。在设置里把动画速度调到 ×4，一局很快就能打完。

改了 Rust 引擎之后，先重新构建，再运行 `npm run sync` 把新构建复制进 `public/`。提交引擎改动时，把 `public/embers.wasm` 一起提交：

```bash
(cd ../engine && cargo build -p embers-wasm --release --target wasm32-unknown-unknown)
```

`npm run sfx` 重新生成音效（用代码合成）。

游戏字体「Embers Pixel」（`public/fonts/embers-pixel/`）是把缝合像素字体 12px 裁到游戏会显示的字符。缝合像素字体按区块切分的子集仍排在它后面作为 CSS 后备，只有遇到它没有的字符才会下载。改了任何文字之后，重新生成字体并提交输出文件；只要 `src/` 里用到的字符字体里没有，`tests/font.test.ts` 就会失败：

```bash
pip install fonttools brotli
python3 scripts/subset-font.py
```

## 内容

- 标题、黑色账本（最多选 3 张账本卡；链上模式下就是钱包里的卡牌代币），开局后由种子抽出的本局委托、讨债牌桌、午夜拍卖、结算页、玩法说明、原理与链上、磁带记录（回放并验证任意磁带）、设置。中英双语。
- 讨债时的快捷键：1–8 选牌（按显示顺序），Enter 出牌，D 弃牌，S 燃烧，Esc 取消选择。
- 手牌按点数排序显示；黄铜议员那一场保持抽牌顺序，因为他的规则会弃掉最右边的牌。
- 存档在本设备的 IndexedDB 中：收藏（代替链上卡牌代币余额）、进行中的对局（存为磁带，读档时重放恢复），以及最多 40 盘已完成的磁带。还有结果、领取或赏金没领的对局不受这个上限限制，**清除本地存档** 也会留下它，它的赏金秘密还另外单独存在一个键下，直到赏金到账。多个标签页共用这份历史：每次修改都和已存的内容合并，一次一条记录。

## 链上（测试网）

在标题页连接钱包（CCC 连接器：JoyID、MetaMask、UniSat、OKX 等），黑色账本会切换到**链上**：

- 收藏就是钱包里的代币，只能带钱包持有的卡。
- **链上开局**发送开局交易，用提交它的区块给出的种子开始这一局。
- 打完后，**记上链并领取**发送两笔交易：记录结果（脚本重放磁带），以及领奖（铸币 lock 铸出奖励）。
- 钱包里未领取的结果会列出来，每条带**领取**按钮。

一局大约需要 700 测试网 CKB。余额不足时会出现**领取新手赞助**按钮：赞助池把 1,000 测试网 CKB 直接付到钱包地址，一笔交易，不需要签名，也不需要 CKB，每个地址只能领一次；领过的地址会看到提示（见[合约说明](../contracts/README.zh-CN.md#没有-ckb-的新玩家赞助池)）。这笔 CKB 用在一局的 L1 状态上，和 Fiber 无关：对局 Cell（之后是结果 Cell）占着约 390 CKB，领奖时退回；每份奖励的代币 Cell 留下约 142 CKB，跟着卡或碎片走。所以 1,000 CKB 够打一局，还够装两三份奖励和手续费。Fiber 赏金一分都用不到：B 路的 claim cell 自己付手续费，coin cell 的容量由 LSP 垫付，通道也由 LSP 来开。水龙头链接仍然保留。每笔交易都显示步骤（构建、签名、发送、等待出块），并附区块浏览器链接。**离线练习**保留离线模式和本地收藏。

钱包的签名写在玩家一个普通 Cell 的第 0 个 witness 上；对局 Cell 自己的 witness 只放磁带，任何钱包都不会动到它。代码在 `src/chain/chain.ts`。放在禁止外部请求的沙箱里的页面（例如 claude.ai 的 artifact）连不上网络，只能离线练习。

## 市场与外观

配置了运营方之后，标题页会出现**卡牌交易**（`src/ui/MarketScreen.tsx`）。挂单会把卡锁进 L1 上的一个挂单 Cell，签名一次；运营方的公告板自己在链上找到这个 Cell，不需要再贴什么。每张挂单都能用两种方式买：用钱包在 L1 上的 EMB，一笔交易、签名一次，不需要通道，卖家也不用做任何事；或者经 Fiber，从买家自己节点通道里的 EMB 付款：卖家点 **锁卡给买家**，页面把卡锁给这个买家。页面只为这台设备挂出或接下的挂单行动，记录存在 `localStorage` 里。还没人接的挂单，卖家可以撤回，也就是在 L1 上花掉它的 Cell；锁给一个始终不付款的买家的卡，锁到期后页面会把它退回，不需要签名。运营方商店的挂单带有标记；价格在回收价以内的卡，点一个按钮就能卖给它（[docs/FIBER.zh-CN.md](../docs/FIBER.zh-CN.md#卡牌交易在-l1-或经-fiber-购买)）。

外观（`src/cosmetics.ts`）只改变样子，绝不改变规则：余烬颜色、牌桌色调和牌框，和卡一样用 EMB 买。玩家在交易界面的「我的外观」里每类装备一件；页面只应用钱包里真有的，钱包里不再有的就自动卸下。

## 浏览器测试

`tests/e2e/` 里有两个 Playwright 脚本，对着构建产物的预览服务器跑。Playwright 不是游戏的依赖，按 CI 工作流的方式安装：`npm install --no-save playwright@1 && npx playwright install chromium`。

**模拟链上**（`mock-flows.cjs`）：离线把整个游戏走一遍，不联网、不要密钥，约 45 秒。页面的随机数带固定种子，所以机器人每次打的都是同样的对局。发往 localhost 以外主机的请求一律中止并计数：模拟构建不应发出任何一个。每次重构之后都跑一遍；CI 工作流在每次推送时都会跑。

```bash
npm run sync && VITE_MOCK_CHAIN=1 VITE_TEST_HOOKS=1 npx vite build --outDir dist-mock
npx vite preview --outDir dist-mock --port 4175 --strictPort --bypass-lock   # --bypass-lock：可能有另一个预览服务器在跑
node tests/e2e/mock-flows.cjs
```

它覆盖：启动；模拟钱包的连接、断开和重置；新手赞助；一局链上开局、打完、记上链并只签一次领取，再出现在磁带记录里；一局离线练习；每个次级界面；对决（发起、撤回、由模拟对手接下、对打、承诺、揭示、结算）；以及重新加载后历史、个人资料和对局记录都还在。卡牌交易需要运营方的公告板，没有模拟版，所以跳过。报告写到 `reports/mock-flows.json`。

**性能与成本**（`perf.cjs`）：页面能玩之前要下载多少、花多长时间，以及空闲时还在向 CKB RPC、运营方和 LSP 发多少请求。

```bash
npm run build:test && npx vite preview --outDir dist-test --port 4174
node tests/e2e/perf.cjs   # 加载，以及没有 Fiber 时的空闲
# 再加上连了钱包、登记了 Fiber 时的空闲（需要 ../scripts/fiber/env.mts 在运行）：
OPERATOR=http://127.0.0.1:18400 RELAY=http://127.0.0.1:18114/ TESTNET_KEY_FILE=… node tests/e2e/perf.cjs
```

`IDLE_S`（默认 60）设定每段空闲时长。`BUDGET=1` 时，任何一项超出预算就判失败。报告写到 `reports/perf.json`；`reports/perf-before.json` 是优化之前的基线（[开发日志第十七篇](../docs/devlog/2026-12-14-e.zh-CN.md)）。

## 用 JoyID 测试

JoyID 弹窗无法自动走完：它会按 AAGUID 拒绝虚拟认证器生成的 WebAuthn 凭据。`tests/e2e/joyid-canary.cjs` 在线上页面检查到这一步为止的所有环节（连接器、弹窗、`window.opener`、WebAuthn），并预期遇到 JoyID 的拦截。`../scripts/chain/joyid-lock.mts` 像 JoyID 原生密钥那样签名，检查真实的 JoyID lock 接受游戏的开局、结束和领奖交易。见[开发日志](../docs/devlog/2026-12-12.zh-CN.md)。

## 离线练习

离线练习不联网：种子是随机的，收藏存在本设备，奖励在本地验证磁带后发放。设置里的"拥有全部账本卡"只对离线练习有效。

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/engine.ts` | WebAssembly 封装（C ABI，输出 JSON，操作用磁带编码） |
| `src/wallet.ts`、`src/ui/WalletProvider.tsx` | 钱包连接器，按需加载 |
| `src/pace.ts` | 后台轮询多久跑一次 |
| `src/game.ts` | 对局控制：执行、动画、存档、回放、委托发放 |
| `src/pixi/board.ts` | 讨债牌桌及其事件动画 |
| `src/ui/` | React 界面与浮层；`Auction.tsx` 是午夜拍卖 |
| `src/skin/`、`src/content.ts`、`src/ruletext.ts`、`src/i18n.ts` | 名称与美术（皮肤）、由引擎数据生成的规则文字（`src/generated/defs.json`，由 `npm run sync` 写出）、界面文字 |
| `src/chain/fiber.ts`、`src/ui/FiberScreen.tsx` | Fiber 赏金：向 LSP 登记、向运营方请求、经玩家节点到账（A 路）或在 L1 领取（B 路）（[docs/FIBER.zh-CN.md](../docs/FIBER.zh-CN.md)） |
| `src/chain/offerTx.ts`、`src/chain/swap.ts`、`src/ui/MarketScreen.tsx` | 市场：L1 上的挂单 Cell（纯交易构建函数，和运营方商店共用），在 L1 或经 Fiber 购买 |
| `src/cosmetics.ts` | 外观目录，以及装备了什么 |
| `public/ckbfs/` | 链上副本的加载页：从 CKBFS 文件读出网站，用 service worker 提供（[docs/CKBFS.zh-CN.md](../docs/CKBFS.zh-CN.md)） |
| `public/fonts/fusion-pixel-12/` | [缝合像素字体](https://github.com/TakWolf/fusion-pixel-font) 12px，SIL Open Font License 1.1（`OFL.txt`） |
| `public/fonts/embers-pixel/` | 「Embers Pixel」：由 `scripts/subset-font.py` 把缝合像素字体裁到游戏用到的字符，许可证相同（`OFL.txt`） |
| `scripts/check-budget.mjs` | 首次加载预算（`npm run budget`） |
| `tests/e2e/` | 浏览器测试：模拟链、性能，以及测试网上的测试 |
