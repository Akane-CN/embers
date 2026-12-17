[English](README.md) | 中文

# 在服务器上运行运营方

这个目录用来在一台服务器上运行余烬的运营方（CKB 测试网），提供 Fiber 赏金、卡牌交易所和商店三项服务。它按步骤写成，服务器上的 agent 可以照着做。标注 **所有者** 的步骤需要部署的所有者本人完成。

游戏本身不依赖这台服务器。网站继续放在 GitHub Pages 上；开局、记录、领取、对决和新手赞助都是浏览器加钱包直接和 CKB 交互。这台服务器停机时，只有 Fiber 赏金、交易所和商店会停。

## 运行什么

一个镜像跑两个容器（[Dockerfile](Dockerfile)、[compose.yml](compose.yml)）。每个容器里有一个 Fiber 节点（fnn v0.10.1）和驱动它的那一个进程。这样安排是因为 fnn 在没有 RPC 认证时，只允许 RPC 监听在本机地址上。

| 容器 | 进程 | 外部怎么访问 |
| --- | --- | --- |
| `lsp` | LSP Fiber 节点 + LSP 模块（`operator/lsp.ts`） | `https://lsp.<域名>` → 端口 18300；TCP 8228 给玩家的 Fiber 节点 |
| `operator` | 运营方 Fiber 节点 + 运营方 API（`operator/main.ts`） | `https://operator.<域名>` → 端口 18400 |

[run.mts](run.mts) 在容器里启动这两个进程，负责以下几件事：
- 用 Fiber 的测试网配置生成节点配置，并把 EMB 加进白名单。
- 让运营方节点一直连着 LSP 节点，运营方的通道开在那里。
- 任一进程退出时，停掉另一个，由 Docker 重启整个容器。

**`lsp` 容器只是替代。** 真实部署里，LSP 是独立的流动性服务商，这台服务器只运行 `operator` 容器。目前还没有公开的 LSP 运行 fiber-claim-cell 模块，所以测试网上由运营方在这里自己运行一个（换成服务商要改什么，见 [docs/FIBER.zh-CN.md](../docs/FIBER.zh-CN.md#部署形态独立的-lsp)）。

密钥和状态放在宿主机的 `EMBERS_DATA` 目录（默认 `/srv/embers`），不进镜像，也不进仓库：

```
/srv/embers/
  fiber-key-password        节点密钥的加密口令（FIBER_SECRET_KEY_PASSWORD）
  operator/node/            运营方 Fiber 节点：ckb/key、fiber/（存储，含通道）
  operator/shop.key         商店的 L1 钱包
  operator/state/           operator-state.json、operator-state-market.json
  lsp/node/                 LSP Fiber 节点
  lsp/lsp.key               LSP 模块的 L1 钱包（认领 Cell）
  lsp/state/lsp-state.json  已注册的收款方、支付记录
  shared/                   embers-coin.json、embers-cosmetics.json、lsp-payer.key；run/（启动时写入）
```

以下两把私钥任何时候都不放上服务器，由所有者离线保管：
- 代币发行私钥：用来铸造 EMB 和外观。
- 部署私钥。

## 给 agent 的规则

- `/srv/embers` 下的文件和 age 身份文件，不打印、不往外拷、不提交、不贴到任何地方，也不要 `cat`。用这里的脚本处理，脚本不会显示内容。
- 整套服务只跑**一份**。同一个 Fiber 节点跑两份，或者用旧的存储副本启动节点，都可能损失通道资金。不要在已经运行过的节点上覆盖恢复，也不要在另一台服务器上再部署一份同样的 compose。
- 不要删除 `/srv/embers`。要换服务器，按[换一台服务器](#换一台服务器)操作。

## 接上现有部署

合约、EMB、外观和四套卡面都已经在测试网上。「接上」的意思是把现有运营方的节点、通道和钱包搬到这台服务器上运行。所有者会把它们打成一个文件，加密给这台服务器。

### 1. 准备

- 服务器上装好 Coolify，由它的代理（Traefik 或 Caddy）提供 HTTPS。不用 Coolify 也可以：装 Docker 和 Compose v2，另配一个反向代理，见第 4 步。
- 两个指向服务器公网 IP 的域名，例如 `operator.example.org` 和 `lsp.example.org`。
- 防火墙放行 TCP 80、443（HTTPS）和 **TCP 8228**（LSP 节点的 P2P 端口）。18300 和 18400 不用对外开放，由代理访问。
- 装好 `git`、`curl` 和 `age`（`apt install age`）。

### 2. 生成服务器的 age 身份

```bash
install -d -m 700 /root/.embers
age-keygen -o /root/.embers/age.key
```

命令会打印一行 `Public key: age1…`。**把这一行交给所有者。** 这是公钥，可以发在聊天或 issue 里；密钥文件本身不离开服务器。

### 3. 接收并恢复包

**所有者：** 把按这个公钥加密的包（`embers-operator.tar.age`）传到服务器，例如用 `scp` 放到 `/root/.embers/`。

本仓库使用 SHA-256 对象 ID，服务器需要 git 2.29 或更新版本才能克隆。

```bash
git clone https://github.com/Akane-CN/embers.git /opt/embers
/opt/embers/deploy/restore.sh /root/.embers/embers-operator.tar.age /root/.embers/age.key /srv/embers
```

每一行都应该显示 `ok`。目标位置已经有节点时，脚本会拒绝覆盖。恢复完成后删除包文件（`rm /root/.embers/embers-operator.tar.age`），从此 `/srv/embers` 是唯一在用的副本。

### 4. 创建应用

**用 Coolify：**

1. **+ New → Application**，选 GitHub 仓库 `Akane-CN/embers`（公开），分支 `main`。
2. Build Pack 选 **Docker Compose**。Base Directory 填 **`/deploy`**，Docker Compose Location 填 **`/compose.yml`**。
3. 环境变量：

   | 变量 | 值 |
   | --- | --- |
   | `FIBER_SECRET_KEY_PASSWORD` | `/srv/embers/fiber-key-password` 的内容（标记为 secret；直接从文件读取，不要输出到日志里） |
   | `LSP_PUBLIC_URL` | `https://lsp.example.org` |
   | `FIBER_ANNOUNCED_ADDR` | `/ip4/<服务器公网 IPv4>/tcp/8228` |
   | `EMBERS_DATA` | `/srv/embers`（默认值） |

   以下变量可选（括号里是默认值）：
   - `SHOP_MAX_OFFER_CKB`（3000）
   - `SHOP_FIBER`（1）、`SHOP_FIBER_ON_NODE`（1）
   - `LSP_MAX_EXPOSURE_CKB`（3000）
   - `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB`（1000）
   - `LSP_MAX_EXPOSURE_PER_PEER_CKB`（2000）
   - `LSP_COIN_PER_CKB`（1）
   - `CKB_RPC_URL`（`https://testnet.ckb.dev/`）

   [DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md) 里的其他限额，可以自己加进 `compose.yml`。
4. 域名：服务 **`operator`** 填 `https://operator.example.org:18400`，服务 **`lsp`** 填 `https://lsp.example.org:18300`。`:端口` 是告诉 Coolify 的代理转发到容器的哪个端口，对外的地址不带端口。
5. **Deploy**。第一次构建要几分钟（`npm ci`）。`lsp` 容器先启动，`operator` 等它健康后再启动。每个容器的节点启动最多要一分钟。

**不用 Coolify：**

```bash
cd /opt/embers/deploy
umask 077
{ printf 'FIBER_SECRET_KEY_PASSWORD='; cat /srv/embers/fiber-key-password; echo
  echo 'LSP_PUBLIC_URL=https://lsp.example.org'
  echo 'FIBER_ANNOUNCED_ADDR=/ip4/203.0.113.7/tcp/8228'; } > .env
docker compose up -d --build
```

然后用一个带 HTTPS 的反向代理指向两个容器的 18400 和 18300 端口。可以给服务加上 `ports: ["127.0.0.1:18400:18400"]` 和 `["127.0.0.1:18300:18300"]`，或者把代理放进 compose 的网络。`deploy/.env` 已被 git 忽略。

### 5. 检查

```bash
/opt/embers/deploy/check.sh https://operator.example.org https://lsp.example.org
```

每一行都应该显示 `ok`。然后看日志：Coolify 在应用的 **Logs** 页，不用 Coolify 就运行 `docker compose logs -f operator lsp`。应该看到：

- `operator: node 0302…1933 is up` 和 `lsp: node 03dd…dc63 is up`。这两个公钥是现有的节点。如果公钥不同，说明密钥不对，停下来报告。
- `operator: connecting to the LSP node at …`，之后没有反复出现 `LSP peer:` 报错。
- `operator API on :18400`、`LSP API on :18300`，以及商店的日志（`shop: …`）。

查看通道：

```bash
docker exec $(docker ps -qf name=operator) fnn-cli channel list_channels
```

应该有两条通往 LSP 节点的通道，一条 CKB、一条 EMB，状态都是 `ChannelReady`。

### 6. 让网站连上运营方

**所有者：** 在 GitHub 仓库的 **Settings → Secrets and variables → Actions → Variables** 里新增 `OPERATOR_URL` = `https://operator.example.org`，再手动运行一次 **Pages** 工作流（Actions → Pages → Run workflow）。之后游戏里的链上功能会接入运营方：「朝圣 · CKB」的对局记录可以领取 Fiber 赏金，「圣物匣」里出现交易所，「卡面工坊」可以用 EMB 购买卡面套装。从链上加载的副本（CKBFS）是单独构建的：要用同样的 `VITE_OPERATOR_URL` 重新构建并发布（docs/CKBFS.zh-CN.md），它才会有这些功能。

本仓库的 Pages 工作流默认连接 2026-12-17 部署的运营方（`https://operator.war.md`），设置该变量即可覆盖。

### 7. 给 LSP 模块的钱包注资

LSP 模块用 `lsp/lsp.key` 支付认领 Cell 的费用。一笔走路径 B 的 EMB 支付，会占用约 211 CKB，直到被领取或退回。按默认限额，给它 3,000 CKB 和一些 EMB。

1. agent 打印地址。这条命令会读密钥，但只显示地址：

   ```bash
   docker exec $(docker ps -qf name=lsp) node --import tsx deploy/fund.mts --address-of /data/lsp.key
   ```

2. **所有者：** 在持有出资私钥的机器上（不是服务器）转账到这个地址：

   ```bash
   FUNDER_KEY_FILE=~/.embers/testnet.key npx tsx deploy/fund.mts <地址> --ckb 3000 --emb 20000 --coin embers-coin.json
   ```

商店的钱包用同样的方法补充：在 `operator` 容器里用 `--address-of /data/shop.key` 查地址。商店最多把 `SHOP_MAX_OFFER_CKB` 的 CKB 放在挂单 Cell 里，每个挂单约 292 CKB。

商店也经 Fiber 出售。货款收进运营方节点的 EMB 通道，这条通道能收进的只有 LSP 那一侧的余额，而经它付出的赏金正是填满那一侧的钱；不够时，LSP 改在 L1 上付给商店。商店经 Fiber 的交易及其原像保存在 `operator` 目录下的 `state/operator-state-shop-fiber.json`，所以下面的备份会包含它。设 `SHOP_FIBER=0` 可以关掉（[docs/FIBER.zh-CN.md](../docs/FIBER.zh-CN.md#商店经-fiber-出售)）。

## 日常维护

- **更新：** 在 Coolify 里重新部署（或者 `git pull && docker compose up -d --build`）。容器会正常停止：先停服务，再停节点。
- **重启单个容器：** `docker restart <容器>`。这是安全的，节点存储在重启后保留。
- **备份：** 先停掉应用，然后把整个数据目录打成一个包，加密给所有者的离线公钥，再重新启动应用：

  ```bash
  /opt/embers/deploy/bundle.sh --from-data /srv/embers --recipient age1<所有者的公钥> -o /root/embers-backup-$(date +%F).tar.age
  ```

  备份只在服务器彻底丢失时使用。服务器上的副本还可能在运行时，不要启动备份；在用的节点产生新支付之后，也不要再启动旧备份。旧的通道状态一旦被发布，可能损失通道资金。
- **日志**：每个容器最多占 100 MB（json-file，5 × 20 MB）。

## 换一台服务器

1. 停掉旧服务器上的应用，并确保它不会再启动：在 Coolify 里禁用它，或者停止并删除应用，但保留 `/srv/embers`。
2. 在新服务器上执行上面的第 2 步，拿到它的公钥。
3. 在旧服务器上运行 `deploy/bundle.sh --from-data /srv/embers --recipient <新服务器公钥> -o embers-operator.tar.age`，把文件拷到新服务器。
4. 在新服务器上从第 3 步继续。新服务器跑起来之后，把旧服务器的数据目录改名（例如 `/srv/embers.moved-YYYY-MM-DD`），防止有人从它启动。

## 另起一套新部署

另起一个独立的运营方（自己的代币、外观和通道），目前还没有写成脚本。步骤见 [DEPLOY.zh-CN.md](../DEPLOY.zh-CN.md) 第 2–7 节。部署结果可以用这份 compose 运行：
1. 把新的节点密钥放在 `operator/node/ckb/key` 和 `lsp/node/ckb/key`（明文 hex；fnn 首次启动时会用 `FIBER_SECRET_KEY_PASSWORD` 加密）。
2. 其他文件按上面的目录结构放好。
3. 在 `operator` 容器里用 `fnn-cli` 开通从运营方节点到 LSP 节点的通道。

## 交给 agent 操作

[handoff/](handoff/HANDOFF.zh-CN.md) 把同样的流程写成了分步脚本，给能通过 SSH 登录服务器的本机 agent 使用，包括：生成密钥、恢复数据、配置 Coolify、检查、让网站连上运营方。

## 文件

| 文件 | 作用 |
| --- | --- |
| [Dockerfile](Dockerfile) | 镜像：Node 22 + fnn 0.10.1（来自 `ghcr.io/nervosnetwork/fiber:0.10.1`）+ 运营方代码 |
| [compose.yml](compose.yml) | 两个容器，以及它们的卷、端口和健康检查 |
| [run.mts](run.mts) | 容器入口：节点配置、启动顺序、节点连接、停止 |
| [bundle.sh](bundle.sh) | 把密钥和状态打成一个 age 加密文件（来源可以是本地测试环境或服务器） |
| [restore.sh](restore.sh) | 把包恢复到数据目录，目标已有节点时拒绝覆盖 |
| [check.sh](check.sh) | 从外部检查整套服务：API、CORS、商店、P2P 端口 |
| [fund.mts](fund.mts) | 向一个钱包转 CKB 和 EMB；打印密钥文件对应的地址 |
