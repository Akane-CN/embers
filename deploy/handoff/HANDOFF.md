English | [中文](HANDOFF.zh-CN.md)

# Handoff: putting the Embers operator on the VPS

For the **agent on the owner's machine**, which can reach the VPS over SSH (the VPS runs Coolify). Three parties take part:

- **The owner** clicks in Coolify, DNS and GitHub settings, and passes messages between you and Claude.
- **You, the local agent,** run the scripts below on this machine and on the VPS.
- **Claude** works in a cloud session that holds the existing operator's keys, and packs them encrypted.

You and Claude do not talk directly. The owner relays, or you write what is to be relayed into a file. There are two round trips: after step 1 (public keys) and after step 5 (the check report).

The background is in the repository's [deploy/README.md](../README.md). These steps are that document as scripts.

## Read first: five rules

1. **Private keys are never shown.** Do not `cat`, print, copy, commit or paste any file in `~/.embers/`, or in `/root/.embers/` and `/srv/embers/` on the VPS. The scripts show file names and public keys only.
2. **One copy of the stack.** If you deploy with Coolify, do **not** also `docker compose up` on the VPS, and the other way round. Two copies of a Fiber node, or a node started from an old store, can lose channel funds.
3. **No local copy once restored.** After step 3 succeeds, delete `embers-operator.tar.age`.
4. **The live site changes only with the owner's go-ahead.** `5-site.sh` sets a repository variable and republishes the site.
5. **Stop and report, do not guess, if** a node's pubkey is not the expected one (`0302…1933` and `03dd…dc63`), or `restore.sh` refuses to write.

## Step 0: requirements

- On this machine: `bash`, `ssh` (key login to the VPS works), `scp`, `age` (`brew install age` / `apt install age`), `curl`. For step 6: `gh`, logged in.
- The server: git 2.29 or newer. The repository uses SHA-256 object IDs, which older git cannot clone (Ubuntu 20.04 ships 2.25); `3-vps.sh` checks it.
- Unzip this folder, enter it, and copy the config:

  ```bash
  cp config.env.example config.env
  ```

  Fill in the VPS's SSH target, its public IPv4 and two domains (for example `operator.<domain>` and `lsp.<domain>`). No secrets go in this file.
- **Owner:** point A records for both domains at the VPS's public IP. In the provider's firewall, let in TCP 80, 443 and 8228.

## Step 1: two age keys

```bash
./1-keys.sh
```

The script does three things:
- It makes the owner's key `~/.embers/embers-owner.key` here.
- It installs age on the VPS and makes the server's key `/root/.embers/age.key`.
- It writes both **public** keys to `public-keys.txt`.

**Give the two lines of `public-keys.txt` to the owner, for Claude.** They are public.

Claude sends back two files:
- `embers-owner.tar.age`: the offline keys (EMB issuer, deployer, test wallets). Only the owner's key opens it.
- `embers-operator.tar.age`: the operator's nodes, channels, wallets and state. Only the VPS's key opens it.

The owner puts both files in this folder.

## Step 2: open the owner's bundle (this machine only)

```bash
./2-owner.sh embers-owner.tar.age
```

It opens into `~/.embers/offline/` and shows file names only. Remind the owner to back that folder up offline (an encrypted USB drive, a password manager). These keys **never** go to the VPS.

## Step 3: put the operator on the VPS

```bash
./3-vps.sh embers-operator.tar.age
```

The script runs these in order:
1. Checks DNS.
2. Uploads the bundle.
3. Clones the repository to `/opt/embers` on the VPS.
4. Restores into `/srv/embers`. Every line should be `ok`.
5. Deletes the bundle on the VPS.
6. Writes `/opt/embers/deploy/.env` (mode 600).
7. Shows the firewall.

**It starts nothing.** Then delete the local bundle:

```bash
rm embers-operator.tar.age
```

## Step 4: deploy in Coolify (this way only)

Create one application in Coolify. The owner can do it in the web UI. If the owner gives you a Coolify API token, you can use the API instead: its docs are at `/docs/api` on the Coolify instance, and you need it to create a "public repository + Docker Compose" application, set environment variables, and set service domains.

| Setting | Value |
| --- | --- |
| Source | public GitHub repository `https://github.com/Akane-CN/embers`, branch `main` |
| Build pack | Docker Compose |
| Base Directory | `/deploy` |
| Docker Compose Location | `/compose.yml` |
| Environment variables | `FIBER_SECRET_KEY_PASSWORD`, `LSP_PUBLIC_URL`, `FIBER_ANNOUNCED_ADDR`, `EMBERS_DATA`: the same values as in `/opt/embers/deploy/.env` on the VPS. Mark `FIBER_SECRET_KEY_PASSWORD` secret, and do not show its value while copying it |
| Domain of service `operator` | `https://<OPERATOR_DOMAIN>:18400` |
| Domain of service `lsp` | `https://<LSP_DOMAIN>:18300` |

Deploy. The first build takes a few minutes. `lsp` starts first, and `operator` waits until it is healthy.

**SHA-256.** The repository's commit IDs are SHA-256 (64 hex characters). If Coolify fails to fetch or check out the repository, for example with an object-format or commit-length error, stop the Coolify application and use the Docker Compose route below instead. Never both.

Only if Coolify is not used: on the VPS, run `cd /opt/embers/deploy && docker compose up -d --build`, with a separate HTTPS reverse proxy (see deploy/README). **One way or the other, never both.**

## Step 5: check and report

```bash
./4-check.sh
```

It writes `check-report.txt`, which holds no secrets. **Give it to the owner, for Claude.** Good means:

- Every outside check is `ok`.
- Both containers are healthy.
- The node pubkeys in the logs are `0302…1933` (operator) and `03dd…dc63` (lsp).
- There are two `ChannelReady` channels (CKB and EMB).
- The last line is the LSP module wallet's address. Claude has funded it with 3,000 CKB and 20,000 EMB.

## Step 6: point the site at the operator (with the owner's go-ahead)

```bash
./5-site.sh
```

It sets the repository variable `OPERATOR_URL` and starts a Pages build. A few minutes later the game's chain screens use the operator: the records under Pilgrimage · CKB offer Fiber bounties, Relics shows the operator's market, and the Card Atelier sells card sets for EMB.

**Then tell Claude, through the owner.** The copy of the game that loads from chain (CKBFS, `/ckbfs/`) was built without the operator's address; Claude rebuilds it with the address and publishes it again, so that copy has the same screens.

## Afterwards

- Day-to-day work (updates, restarts, backups, moving servers) is in deploy/README, "Day to day".
- When something fails, pass the exact error and the `4-check.sh` report to the owner, for Claude.
