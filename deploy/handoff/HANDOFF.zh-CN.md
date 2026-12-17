[English](HANDOFF.md) | 中文

# 交接：把余烬运营方部署到 VPS

给**本机 agent** 读。这台机器可以 SSH 登录 VPS（VPS 上装有 Coolify）。整个过程有三方参与：

- **所有者**：在 Coolify 界面、DNS、GitHub 设置里点按钮，并在 agent 和 Claude 之间转发消息。
- **本机 agent（你）**：在本机和 VPS 上执行下面的脚本。
- **Claude**：在云端会话里持有现有运营方的密钥，负责把它们加密打包。

你和 Claude 不直接通信，由所有者转发，或者把要转发的内容写成文件交给所有者。来回只需要两次：第 1 步之后（公钥），第 5 步之后（检查报告）。

更完整的背景见仓库里的 [deploy/README.zh-CN.md](../README.zh-CN.md)。下面的步骤就是按那份文档写成的脚本。

## 先读：五条规则

1. **私钥不显示。** 不要 `cat`、打印、复制、提交或粘贴 `~/.embers/`、VPS 上的 `/root/.embers/` 和 `/srv/embers/` 里的任何文件。脚本只显示文件名和公钥。
2. **整套服务只跑一份。** 用 Coolify 部署，就**不要**再在 VPS 上手动 `docker compose up`，反过来也一样。同一个 Fiber 节点跑两份，或者用旧的存储启动，都可能损失通道资金。
3. **包恢复之后，本机不留副本。** 第 3 步成功后删掉 `embers-operator.tar.age`。
4. **改线上网站要等所有者同意。** `5-site.sh` 会修改仓库变量，并重新发布网站。
5. **遇到下面任何一种情况，停下来报告，不要自己猜着修：** 节点公钥对不上（应该是 `0302…1933` 和 `03dd…dc63`），或者 `restore.sh` 拒绝覆盖。

## 第 0 步：准备

- 本机：`bash`、`ssh`（已能用密钥登录 VPS）、`scp`、`age`（`brew install age` 或 `apt install age`）、`curl`。第 6 步还要 `gh`，并且已登录。
- 服务器：git 2.29 或更新版本。本仓库使用 SHA-256 对象 ID，旧版 git 无法克隆（Ubuntu 20.04 自带的是 2.25）；`3-vps.sh` 会检查。
- 解压本包，进入目录，复制配置文件并填好：

  ```bash
  cp config.env.example config.env
  ```

  要填的是 VPS 的 SSH 地址、公网 IPv4，以及两个域名（例如 `operator.<域名>` 和 `lsp.<域名>`）。这个文件里不放任何密钥。
- **所有者：** 在 DNS 里把两个域名的 A 记录都指向 VPS 的公网 IP。在云服务商的防火墙或安全组里放行 TCP 80、443、8228。

## 第 1 步：生成两把 age 密钥

```bash
./1-keys.sh
```

脚本做三件事：
- 在本机生成所有者密钥 `~/.embers/embers-owner.key`。
- 在 VPS 上安装 age，生成服务器密钥 `/root/.embers/age.key`。
- 把两把**公钥**写进 `public-keys.txt`。

**把 `public-keys.txt` 的两行交给所有者，由所有者转给 Claude。** 公钥公开也没关系。

Claude 收到后会发回两个文件：
- `embers-owner.tar.age`：离线保管的密钥，包括 EMB 发行私钥、部署私钥、测试钱包。只有所有者密钥能解开。
- `embers-operator.tar.age`：运营方的节点、通道、钱包和状态。只有 VPS 的密钥能解开。

所有者把这两个文件放进本目录。

## 第 2 步：打开所有者的包（只在本机）

```bash
./2-owner.sh embers-owner.tar.age
```

文件会解到 `~/.embers/offline/`，屏幕上只显示文件名。提醒所有者把这个目录离线备份（加密 U 盘或密码管理器）。这些私钥**永远不上 VPS**。

## 第 3 步：把运营方放上 VPS

```bash
./3-vps.sh embers-operator.tar.age
```

脚本依次检查 DNS，上传包，在 VPS 上克隆仓库到 `/opt/embers`，然后恢复到 `/srv/embers`，每一行都应该是 `ok`。接着删除 VPS 上的包，写好 `/opt/embers/deploy/.env`（权限 600），最后显示防火墙状态。**它不会启动任何服务。** 成功后删掉本机的包：

```bash
rm embers-operator.tar.age
```

## 第 4 步：在 Coolify 部署（只选这一种方式）

在 Coolify 里新建一个应用。所有者可以在网页上操作；如果所有者给了 Coolify 的 API token，你也可以用 API 做。API 文档在 Coolify 实例的 `/docs/api` 路径下，用来创建「公开仓库 + Docker Compose」应用、设置环境变量和服务域名。

| 设置 | 值 |
| --- | --- |
| 来源 | 公开 GitHub 仓库 `https://github.com/Akane-CN/embers`，分支 `main` |
| Build Pack | Docker Compose |
| Base Directory | `/deploy` |
| Docker Compose Location | `/compose.yml` |
| 环境变量 | `FIBER_SECRET_KEY_PASSWORD`、`LSP_PUBLIC_URL`、`FIBER_ANNOUNCED_ADDR`、`EMBERS_DATA`，四个值都和 VPS 上 `/opt/embers/deploy/.env` 里的一样。`FIBER_SECRET_KEY_PASSWORD` 标记为 secret，录入时不要把它的值显示出来 |
| 服务 `operator` 的域名 | `https://<OPERATOR_DOMAIN>:18400` |
| 服务 `lsp` 的域名 | `https://<LSP_DOMAIN>:18300` |

然后点 Deploy。第一次构建要几分钟。`lsp` 容器先启动，`operator` 等它健康后再启动。

**关于 SHA-256。** 本仓库的提交 ID 是 SHA-256（64 位十六进制）。如果 Coolify 拉取或检出仓库失败，例如报对象格式或提交 ID 长度相关的错误，就停掉 Coolify 应用，改用下面的 Docker Compose 方式。两种方式不能同时用。

如果确实不用 Coolify，可以在 VPS 上执行 `cd /opt/embers/deploy && docker compose up -d --build`，再另配一个 HTTPS 反向代理，详见 deploy/README。**两种方式只能选一种。**

## 第 5 步：检查并报告

```bash
./4-check.sh
```

脚本把检查结果写进 `check-report.txt`，里面没有密钥。**把这个文件交给所有者，由所有者转给 Claude。** 判断标准：

- 外部检查每一行都是 `ok`。
- 两个容器都是 healthy。
- 日志里的节点公钥是 `0302…1933`（operator）和 `03dd…dc63`（lsp）。
- 有两条状态为 `ChannelReady` 的通道（一条 CKB、一条 EMB）。
- 最后一行是 LSP 模块钱包的地址。这个钱包 Claude 已经注资：3,000 CKB 和 20,000 EMB。

## 第 6 步：让网站连上运营方（所有者同意后）

```bash
./5-site.sh
```

脚本设置仓库变量 `OPERATOR_URL`，并触发 Pages 重新构建。几分钟后，游戏里的链上功能会接入运营方：「朝圣 · CKB」的对局记录可以领取 Fiber 赏金，「圣物匣」里出现运营方的交易所，「卡面工坊」可以用 EMB 购买卡面套装。

**然后通过所有者告诉 Claude。** 从链上加载的游戏副本（CKBFS，`/ckbfs/`）是在没有运营方地址时构建的；Claude 会带上地址重新构建并发布，让这个副本也有同样的功能。

## 之后

- 日常维护（更新、重启、备份、换服务器）见 deploy/README 的「日常维护」。
- 有问题时，把报错原文和 `4-check.sh` 的报告一起交给所有者转给 Claude。
