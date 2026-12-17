English | [中文](README.zh-CN.md)

# Running the operator on a server

This folder runs the Embers operator on one server, against CKB testnet: Fiber bounties, the card market and the shop. It is written so that an agent on the server can follow it step by step. Steps marked **owner** need the person who owns the deployment.

The game itself does not need this server. The site stays on GitHub Pages. Runs, recording, claims, duels and the sponsor grant all go from the browser and wallet straight to CKB. If this server is down, only Fiber bounties, the market and the shop stop.

## What runs

Two containers from one image ([Dockerfile](Dockerfile), [compose.yml](compose.yml)). Each holds a Fiber node (fnn v0.10.1) and the one process that drives it, because fnn refuses an RPC on anything but localhost without RPC auth:

| Container | Processes | Reached from outside |
| --- | --- | --- |
| `lsp` | LSP Fiber node + LSP module (`operator/lsp.ts`) | `https://lsp.<domain>` → port 18300; TCP 8228 for players' Fiber nodes |
| `operator` | operator Fiber node + operator API (`operator/main.ts`) | `https://operator.<domain>` → port 18400 |

[run.mts](run.mts) starts both processes in a container. It writes the node's config from Fiber's testnet config, with EMB whitelisted. It keeps the operator node connected to the LSP node, where the operator's channels are. If either process stops, it stops the other, and Docker restarts the container.

**The `lsp` container is a stand-in.** In production the LSP is an independent liquidity provider, and this server runs only the `operator` container. No public LSP runs the fiber-claim-cell module yet, so on testnet the operator runs one here ([docs/FIBER.md](../docs/FIBER.md#deployment-shape-an-independent-lsp): what moving to a provider changes).

Keys and state stay on the host, in `EMBERS_DATA` (default `/srv/embers`). They never go into the image or into this repository:

```
/srv/embers/
  fiber-key-password        the password the nodes' keys are encrypted with (FIBER_SECRET_KEY_PASSWORD)
  operator/node/            operator Fiber node: ckb/key, fiber/ (its store: channels)
  operator/shop.key         the shop's L1 wallet
  operator/state/           operator-state.json, operator-state-market.json
  lsp/node/                 LSP Fiber node
  lsp/lsp.key               the LSP module's L1 wallet (claim cells)
  lsp/state/lsp-state.json  registered receivers, payments
  shared/                   embers-coin.json, embers-cosmetics.json, lsp-payer.key; run/ (written at start)
```

Not on the server, ever: the coin issuer's key (it mints EMB and cosmetics) and the deployer's key. The owner keeps them offline.

## Rules for the agent

- Never print, copy out, commit or paste anywhere the files under `/srv/embers` or the age identity. Do not `cat` them. Use the scripts here, which handle them without showing them.
- Run **one** copy of the stack. Two copies of a Fiber node, or a node started from an older copy of its store, can lose channel funds. Never restore over a node that has run, and keep no second deployment of this compose file on another server.
- Do not delete `/srv/embers`. To move the operator to another server, follow [Moving to another server](#moving-to-another-server).

## Attaching to the existing deployment

The contracts, EMB, the cosmetics and the four card sets are already on testnet. Attaching runs the existing operator's nodes, channels and wallets on this server. The owner sends them as one file encrypted to this server.

### 1. Requirements

- Coolify on the server, with its proxy (Traefik or Caddy) giving HTTPS. Without Coolify, use Docker with Compose v2 and a reverse proxy; see step 4.
- Two DNS names for the server's public IP, for example `operator.example.org` and `lsp.example.org`.
- The firewall lets in TCP 80 and 443 (HTTPS) and **TCP 8228** (the LSP node's P2P port). Ports 18300 and 18400 stay closed; the proxy reaches them.
- `git`, `curl`, and `age` (`apt install age`).

### 2. Make the server's age identity

```bash
install -d -m 700 /root/.embers
age-keygen -o /root/.embers/age.key
```

It prints `Public key: age1…`. **Give that line to the owner.** It is a public key, so it can go in chat or an issue. The key file itself never leaves the server.

### 3. Receive and restore the bundle

**Owner:** send the bundle made for that public key (`embers-operator.tar.age`). Upload it to the server, for example with `scp` to `/root/.embers/`.

The repository uses SHA-256 object IDs: the server needs git 2.29 or newer to clone it.

```bash
git clone https://github.com/Akane-CN/embers.git /opt/embers
/opt/embers/deploy/restore.sh /root/.embers/embers-operator.tar.age /root/.embers/age.key /srv/embers
```

Every line should read `ok`. The script refuses to write over a node that is already there. Once restored, delete the bundle file (`rm /root/.embers/embers-operator.tar.age`): `/srv/embers` is now the only live copy.

### 4. Create the app

**In Coolify:**

1. **+ New → Application**, from the GitHub repository `Akane-CN/embers` (public), branch `main`.
2. Build pack **Docker Compose**. Base Directory **`/deploy`**, Docker Compose Location **`/compose.yml`**.
3. Environment variables:

   | Variable | Value |
   | --- | --- |
   | `FIBER_SECRET_KEY_PASSWORD` | the contents of `/srv/embers/fiber-key-password` (mark it a secret; read it with the file, do not echo it into logs) |
   | `LSP_PUBLIC_URL` | `https://lsp.example.org` |
   | `FIBER_ANNOUNCED_ADDR` | `/ip4/<the server's public IPv4>/tcp/8228` |
   | `EMBERS_DATA` | `/srv/embers` (the default) |

   Optional, with their defaults: `SHOP_MAX_OFFER_CKB` (3000), `SHOP_FIBER` (1), `SHOP_FIBER_ON_NODE` (1), `LSP_MAX_EXPOSURE_CKB` (3000), `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB` (1000), `LSP_MAX_EXPOSURE_PER_PEER_CKB` (2000), `LSP_COIN_PER_CKB` (1), `CKB_RPC_URL` (`https://testnet.ckb.dev/`). The other limits in [DEPLOY.md](../DEPLOY.md#7-fiber-bounties-optional) can be added to `compose.yml`.
4. Domains: give the service **`operator`** `https://operator.example.org:18400`, and the service **`lsp`** `https://lsp.example.org:18300`. The `:port` tells Coolify's proxy which container port to use; the public URL has no port.
5. **Deploy.** The first build takes a few minutes (`npm ci`). The `lsp` container starts first. `operator` waits until it is healthy. Each container needs up to a minute for its node.

**Without Coolify:**

```bash
cd /opt/embers/deploy
umask 077
{ printf 'FIBER_SECRET_KEY_PASSWORD='; cat /srv/embers/fiber-key-password; echo
  echo 'LSP_PUBLIC_URL=https://lsp.example.org'
  echo 'FIBER_ANNOUNCED_ADDR=/ip4/203.0.113.7/tcp/8228'; } > .env
docker compose up -d --build
```

Then point a reverse proxy with HTTPS at the containers' ports 18400 and 18300 (add `ports: ["127.0.0.1:18400:18400"]` and `["127.0.0.1:18300:18300"]` to the services, or put the proxy on the compose network). `deploy/.env` is ignored by git.

### 5. Check

```bash
/opt/embers/deploy/check.sh https://operator.example.org https://lsp.example.org
```

Every line should read `ok`. Then check the logs. In Coolify they are under the app's **Logs**; otherwise run `docker compose logs -f operator lsp`. Look for:

- `operator: node 0302…1933 is up` and `lsp: node 03dd…dc63 is up`. These pubkeys are the existing nodes. A different pubkey means a different key, so stop and report it.
- `operator: connecting to the LSP node at …`, then no repeated `LSP peer:` errors.
- `operator API on :18400`, `LSP API on :18300`, and the shop's lines (`shop: …`).

To see the channels:

```bash
docker exec $(docker ps -qf name=operator) fnn-cli channel list_channels
```

There should be two channels to the LSP node, one in CKB and one in EMB, both `ChannelReady`.

### 6. Point the site at the operator

**Owner:** in the GitHub repository, **Settings → Secrets and variables → Actions → Variables**, add `OPERATOR_URL` = `https://operator.example.org`. Then run the **Pages** workflow again (Actions → Pages → Run workflow). The game's chain screens then use the operator: the records under Pilgrimage · CKB offer Fiber bounties, Relics shows the market, and the Card Atelier sells card sets for EMB. The copy that loads from chain (CKBFS) is built separately: rebuild and republish it with the same `VITE_OPERATOR_URL` (docs/CKBFS.md) so that it has them too.

This repository's Pages workflow defaults to the operator deployed on 2026-12-17 (`https://operator.war.md`); the variable overrides it.

### 7. Fund the LSP module's wallet

The LSP module pays for claim cells from `lsp/lsp.key`: a path-B payment in EMB ties up about 211 CKB until it is claimed or refunded. With the default limits, give it 3,000 CKB and some EMB.

1. The agent prints the address. This reads the key and shows only the address:

   ```bash
   docker exec $(docker ps -qf name=lsp) node --import tsx deploy/fund.mts --address-of /data/lsp.key
   ```

2. **Owner:** on the machine that holds the funding key (never on the server), send to that address:

   ```bash
   FUNDER_KEY_FILE=~/.embers/testnet.key npx tsx deploy/fund.mts <address> --ckb 3000 --emb 20000 --coin embers-coin.json
   ```

Top up the shop the same way: its address is `--address-of /data/shop.key` in the `operator` container. It keeps up to `SHOP_MAX_OFFER_CKB` in offer cells, about 292 CKB per offer.

The shop also sells over Fiber. It is paid into the operator node's EMB channel, which can take in only what the LSP's side of it holds, and the bounties paid out over it are what fill that side; when it is short, the LSP pays the shop on L1 instead. The shop's Fiber sales, with their preimages, are in `state/operator-state-shop-fiber.json` in the `operator` directory, so the backup below includes them. `SHOP_FIBER=0` turns this off ([docs/FIBER.md](../docs/FIBER.md#the-shop-sells-over-fiber)).

## Day to day

- **Update:** redeploy in Coolify (or `git pull && docker compose up -d --build`). Containers stop gracefully: the service first, then the node.
- **Restart one container:** `docker restart <container>`. It is safe; a node's store survives restarts.
- **Back up:** stop the app, then make a bundle of the whole data directory encrypted to the owner's offline key, and start the app again:

  ```bash
  /opt/embers/deploy/bundle.sh --from-data /srv/embers --recipient age1<owner's key> -o /root/embers-backup-$(date +%F).tar.age
  ```

  A backup is for when the server is lost. Never start it while the server's own copy may still run, and never start it after the live nodes have made new payments. An old channel state, published, can lose the channel's funds.
- **Logs** grow to at most 100 MB per container (json-file, 5 × 20 MB).

## Moving to another server

1. Stop the app on the old server and make sure it cannot start again: in Coolify, disable it or stop and delete the app, but keep `/srv/embers`.
2. On the new server, do step 2 above, and get its public key.
3. On the old server, run `deploy/bundle.sh --from-data /srv/embers --recipient <new server's key> -o embers-operator.tar.age`, and copy the file to the new server.
4. On the new server, continue from step 3. Once it runs, rename the old server's data directory (for example `/srv/embers.moved-YYYY-MM-DD`), so that nothing starts from it.

## A new deployment instead

Running a separate operator, with its own coin, cosmetics and channels, is not scripted here yet. The steps are in [DEPLOY.md](../DEPLOY.md) §2–§7. This compose file can run the result: put the new node keys at `operator/node/ckb/key` and `lsp/node/ckb/key` (raw hex; fnn encrypts them on first start with `FIBER_SECRET_KEY_PASSWORD`). Put the other files where the layout above shows them. Then open the channels from the operator node to the LSP node with `fnn-cli` inside the `operator` container.

## Handing it to an agent

[handoff/](handoff/HANDOFF.md) is the same procedure as step scripts for an agent on the owner's machine that reaches the server over SSH: keys, restore, Coolify, checks, and pointing the site.

## Files

| File | What it does |
| --- | --- |
| [Dockerfile](Dockerfile) | Image: Node 22 + fnn 0.10.1 (from `ghcr.io/nervosnetwork/fiber:0.10.1`) + the operator code |
| [compose.yml](compose.yml) | The two containers, their volumes, ports, health checks |
| [run.mts](run.mts) | Container entry: node config, start order, peer connection, shutdown |
| [bundle.sh](bundle.sh) | Packs keys and state into one age-encrypted file (from the local test env, or from a server) |
| [restore.sh](restore.sh) | Opens a bundle into the data directory, refusing to write over a node |
| [check.sh](check.sh) | Checks the stack from outside: APIs, CORS, shop, P2P port |
| [fund.mts](fund.mts) | Sends CKB and EMB to a wallet; prints a key file's address |
