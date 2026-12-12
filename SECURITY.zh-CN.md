[English](SECURITY.md) | **中文**

# 安全

余烬只运行在 CKB **测试网**上，其中的代币和 CKB 都没有价值。本页说明信任模型、脚本保证了什么、还有哪些没有防住，以及最近一次依赖审计。

发现问题请开 issue。如果问题可能让人损失资金，请改用 GitHub 的私密安全通告。

## 谁信任什么

| 角色 | 需要信任 | 不需要信任 |
| --- | --- | --- |
| 玩家 | 自己的钱包；CKB 测试网；[contracts/deployments/testnet.json](contracts/deployments/testnet.json) 里的脚本 code hash | 网站、运营者、任何服务器。每一笔奖励都由脚本重放整局来检查 |
| 运营者 | 部署私钥（只用来部署和给赞助池充值） | 玩家：伪造的结果在链上会被拒绝 |
| 赞助方 | 赞助池只能通过 claim cell 付出，或退回赞助方 | 玩家、网页 |
| 玩家，领取 Fiber 赏金时（可选） | 运营方愿意付款：赏金是馈赠，不是脚本强制的义务 | LSP。钱一旦付出，只会到玩家手里，或者退回运营方 |
| 运营方，支付赏金时 | 自己的 Fiber 节点和 API；靠链上数据分辨真实的结果 | LSP 和玩家。付款只有拿到玩家的原像才算完成，原像就是运营方的收据 |
| 卖卡的人（可选） | 买家在 48 小时内付款；否则卡要等到那时才退回 | 买家、LSP 和市场。卡只能给指定的买家，而且要等卖家收到钱 |
| 买卡的人（可选） | 自己的 Fiber 节点 | 卖家、LSP 和市场。页面先在链上核对锁住的卡才付款，而付款就交出了领卡的钥匙 |
| 持有 EMB 的人 | 运营方，决定 EMB 值什么：只有它的发行私钥能铸造 | LSP 和其他玩家 |

游玩不需要服务器，网站也不附带任何私钥。可选的 Fiber 赏金服务运行运营方自己的 Fiber 节点，节点持有运营方的私钥，用运营方的资金付款。网页通过玩家自己的钱包签名（CCC：JoyID、MetaMask、私钥等）。

## 脚本保证了什么

- **奖励必须来自真实的一局。** run cell 承诺了一份磁带；`embers-run` 重放这份磁带之后才会生成结果 cell。种子是提交 run cell 的那个区块的哈希加上该 cell 的 out point；结果必须与重放的输出逐字节一致。
- **每个结果只领一次，只发给它的玩家。** `embers-mint` 只铸造被销毁的结果 cell 应付的数量，并且只发给结果里写明的 lock。领奖交易不能挪动或销毁已有的代币。
- **带账本卡必须真的持有。** 开一局时，每张写进 run cell 的卡，都必须从玩家自己的 lock 花费至少一个该卡的代币。
- **结果的 CKB 和奖励只会到它的玩家手里，且无需签名。** `embers-result` 允许任何人领取它锁着的结果 Cell，但交易必须满足：输入只能是它的 Cell 和铸币 Cell；Cell 的容量（最多扣 0.01 CKB）要以玩家能花掉的 Cell 退给玩家；应得代币的结果必须带上对应那种代币的铸币 Cell，由 `embers-mint` 足额铸出。谁来提交领奖交易，结果都一样。
- **不打这个种子就赢不了对决。** `embers-duel` 只允许押注 Cell 在花费对决 Cell 的交易里移动，并检查其中每一份押注。种子是提交对局的区块，从 `header_deps` 记录。磁带只在双方都承诺后（或承诺期被关闭后）才能揭示：它必须与 `blake2b(玩家 ‖ salt ‖ 磁带)` 一致，并且用该玩家的卡在这个种子上重放。赢家恰好拿走两份押注，发起方的押金退回发起方。
- **赞助池的 CKB 只会经由 claim cell 到达玩家，否则退回赞助方。** 一次发放恰好把 `grant` 放进一个 async-claim-lock cell，过期后只能退回赞助方。赞助池 cell 必须是交易的唯一输入，手续费上限是 0.01 CKB。

- **LSP 留不下 Fiber 赏金。** 这是 fiber-claim-cell 的 RFC 0001。LSP 用 hold invoice 扣住付款，只有拿到玩家的原像才能结算。在 A 路，它只有经通道付给玩家才能拿到原像。在 B 路，它只有等玩家领取 claim Cell 才能拿到；这个 Cell 的 lock 过期前只能付给玩家的 lock，过期后只能退给 LSP。运营方只向它根据结果 Cell 里的玩家 lock 重新算出的接收方 id 付款，所以赏金不会被转给别的玩家。

- **卡牌交易要么整笔完成，要么完全不发生。** 卡锁在 async-claim-lock Cell 里：拿出卖家支付哈希的原像，卡只能给买家的 lock；48 小时后只能退回卖家。卖家要收买家的 Fiber 付款，就必须拿出这个原像，原像随即作为付款凭证到达买家。买家的页面把付款的有效期限制在锁卡到期前 12 小时以内，所以付过款的买家总有时间领卡。

## 已知限制

| 项目 | 影响 | 状态 |
| --- | --- | --- |
| **开局时种子就已公开。** 开局交易一上链，玩家就知道种子：可以离线重放、预知抽牌，再挑选要完成的局，包括刷一个更好的委托档位。 | 奖励可以比正常游玩刷得更快，但不能伪造。 | 单人游戏的设计取舍，已写进 README 的「限制」。要修需要让随机性来自每一夜*之后*的区块（承诺—揭示）。 |
| **赞助池没有每人限额。** 任何人都能发起领取，脚本可以一次次把池子领空。 | 测试网池子会被领干。资金偷不走：只会进 claim cell 或退回赞助方。 | 测试网上接受。上主网需要赞助方签名的凭证或真人证明。 |
| **任何人都能把赞助池退回给赞助方。** 「退回」形态不需要签名。 | 池子被清空，钱全部回到赞助方。 | 接受（只是捣乱，没有损失）。 |
| **mint cell 和赞助池 cell 是共享的。** 任何人都能把 mint cell 原样花回去，也能往 mint 或赞助池的 lock 下塞 cell。 | 持续捣乱会让领奖需要重试；垃圾 cell 会让写得粗糙的客户端出错。 | 客户端只取朴素 cell（无 type、无 data），在多个 mint cell 里随机挑选，并会重试。每种代币多部署几个 mint cell 可以分摊争用。 |
| **锁在你名下、却写着别人的 run cell。** 任何人都能在你的 lock 下放一个 run cell，奖励写给别人。 | 你玩完这局，奖励归对方。 | 客户端只列出写明你自己 lock 的对局和结果。 |
| **对决的截止时间要有人去执行。** CKB 只能证明「之后」，不能证明「之前」。没人关闭承诺期时，晚交的承诺仍然有效。 | 晚交的一方多了搜索时间，但得不到任何信息：承诺期关闭前不会有磁带被揭示。 | 截止后页面会提供「结束承诺期」按钮。 |
| **对决的 salt 和磁带只存在打这局的设备上。** | 设备上的数据丢了就无法揭示，默认判负。 | 接受。页面把它们存在 IndexedDB，直到对决结算。 |
| **押注是整个 Cell。** 赢家拿走代币和装代币的 CKB，每份押注约 170 CKB。 | 输家同时失去这部分 CKB。 | 已在对决页和此处说明。只付代币的话，需要赢家另出容量建新 Cell。 |
| **赏金可以像奖励一样被刷。** 每笔赏金都要一局真实上链的对局，但任何人都能开很多钱包。 | 测试网 CKB 消耗得更快。 | 每个结果只付一次，每个玩家 lock 每天最多 5 笔（`operator/bounty.ts`）。上主网需要更多限制，和赞助池一样。 |
| **A 路把玩家节点的 RPC 交给了网页。** 节点必须对游戏的源开启 CORS。 | 被允许的源上的任何页面都能调用这个 RPC，而它能发起付款。 | 页面只调用 `node_info` 和 `new_invoice`。玩家应只允许游戏自己的源；Fiber 页面也说明节点是可选的。 |
| **收款种子存在浏览器里**（`localStorage`）。 | 读到它的人能替玩家领取等待中的赏金，但钱只会到玩家自己的 lock 或登记的节点。 | 与 fiber-claim-cell 的收款页相同。passkey 钱包无法在另一台设备上恢复它。 |
| **买家一直不付款，卡最多要等 48 小时。** | 锁到期前，卖家不能把卡卖给别人。 | 接受：到期之前，锁分辨不出这笔交易有没有付过款。市场一次只允许一个买家接单，买家接单后 15 分钟内卖家没锁卡，挂单就重新开放。 |
| **购买时页面会用玩家的节点付款。** | 核对锁住的卡之后，页面会在节点上为所接挂单的发票调用 `send_payment`。 | 玩家应只允许游戏自己的源访问节点 RPC。 |
| **用 EMB 走 B 路仍然要花 CKB。** 玩家的代币 Cell 需要 142 CKB，由 LSP 垫付，再按 EMB 扣回。 | 每笔 B 路赏金会把 LSP 的 142 CKB 容量转给一位玩家。 | 上限是：每局上链的对局只付一次，每位玩家每天最多 5 笔。A 路（走通道）没有这笔开销。 |
| **领取用的原像只存在网页里。** 如果在发放和领取之间关掉了页面，这笔赞助就领不到了。 | 7 天后退回赞助方。 | 接受。 |

## 网站

- 网页没有用数据拼接 `innerHTML`；启动失败时的错误以纯文本显示。
- 模拟链（`?mockchain`）只在开发服务器或 `VITE_MOCK_CHAIN=1` 构建中生效，所以线上网站的链接无法显示假钱包。测试钩子（`VITE_TEST_HOOKS`）不在生产构建里。
- 网站是 GitHub Pages 上的静态文件。GitHub Actions 都钉在提交哈希上。
- 没有 Content-Security-Policy 响应头：GitHub Pages 无法设置，而且钱包连接器需要 `connect-src` 访问多个 RPC 和钱包域名。
- **CKBFS 镜像**（`ckbfs/`）的字节取自 CKB，但它依赖所询问的 RPC 节点。Adler-32 能发现损坏，挡不住伪造。它比对的 SHA-256 写在 `mirror.json` 里，和加载页一起由 Pages 提供。可以用 `?rpc=` 换成自己的节点，或者自己提供这五个加载页文件。它的 service worker 只应答 `ckbfs/app/` 下的请求。镜像和网站同源，所以看到的是同一份本地存档。详见 [docs/CKBFS.zh-CN.md](docs/CKBFS.zh-CN.md#信任什么)。

## 依赖审计（2026-12-12）

| 依赖树 | 工具 | 包数 | 结果 |
| --- | --- | --- | --- |
| `engine/`（规则、WebAssembly） | `cargo audit` | 10 个 crate | 0 漏洞，0 警告 |
| `contracts/embers-run`、`embers-mint`、`embers-sponsor`、`embers-duel`、`embers-result`（链上） | `cargo audit` | 25 / 25 / 24 / 25 / 12 个 crate | 0 漏洞，0 警告 |
| `contracts/tests`（仅测试，不发布） | `cargo audit` | 204 个 crate | 0 漏洞；ckb-testtool 依赖树里有 5 条警告（`paste` 不再维护；`faster-hex`、`lru`、`memmap2`、`rand 0.7` 存在 unsound） |
| `game/`（网站） | `npm audit` | 416 个包 | 0 高危；24 个低危，同一个根源：`elliptic` 6.6.1 |
| 仓库根目录（部署脚本） | `npm audit` | 141 个包 | 0 高危；5 个低危，同一根源 |
| `scripts/ckbfs/`（发布镜像用，不随网站发布） | `npm audit` | 173 个包 | 0 高危；7 个低危，同一根源（`elliptic`，这里还经由 `secp256k1` ← `bitcoinjs-message` ← `@ckbfs/api` 固定使用的 `@ckb-ccc/core` 0.1.2 引入） |

**已修复。**
- `ws` < 8.23.0（GHSA-37g9-w4hg-h9qr，高危，内存耗尽）经由 `ethers` ← `@ckb-ccc/core` 引入。各个 `package.json`（根目录、`game/`、`scripts/ckbfs/`）都用 override 把它升到 `^8.23.2`。
- 在浏览器里 `ethers` 会用原生 WebSocket 替代 `ws`，所以网站原本就不受影响；现在脚本也干净了。

**仍然存在。**
- `elliptic` ≤ 6.6.1（GHSA-848j-6mx2-7j84，低危）经由 `@nervosnetwork/ckb-sdk-utils` ← `@joyid/ckb` ← CCC 引入，目前没有修复版本。
- 游戏的签名路径不经过它：CCC 的私钥签名器用 `@noble/curves`，JoyID 则在 JoyID 自己的页面里用 passkey 签名。
- `npm audit fix --force` 会把连接器*降级*到 1.x，所以没有执行。

复查方法：

```bash
(cd game && npm audit); npm audit; (cd scripts/ckbfs && npm audit)
for l in engine contracts/embers-run contracts/embers-mint contracts/embers-sponsor contracts/embers-duel contracts/embers-result contracts/tests; do cargo audit -f $l/Cargo.lock; done
```

**第三方二进制。** `contracts/tests/deps/` 里的 xUDT 和 async-claim-lock 二进制是从测试网取下来的，数据哈希与已部署的代码 cell 一致，见 [deps/README](contracts/tests/deps/README.md)。
