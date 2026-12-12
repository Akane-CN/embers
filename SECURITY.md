**English** | [中文](SECURITY.zh-CN.md)

# Security

Embers runs on the CKB **testnet** only. Its tokens and CKB have no value. This page covers the trust model, what the scripts guarantee, what they leave open, and the latest dependency audit.

To report a problem, open an issue. If the problem could cost someone funds, use a private security advisory on GitHub instead.

## Who trusts what

| Party | Trusts | Does not need to trust |
| --- | --- | --- |
| Player | Their own wallet; the CKB testnet; the script code hashes in [contracts/deployments/testnet.json](contracts/deployments/testnet.json) | The website, the operator, any server. Every reward is checked by a script that replays the run |
| Operator | The deploy key (only used to deploy and to fund the sponsor pool) | Players. A forged result is refused on chain |
| Sponsor | That the pool pays only a grant straight to an address not yet granted, or everything back to the sponsor | Players, the page |
| Player, for a Fiber bounty (optional) | The operator to choose to pay: a bounty is a gift, not something a script owes | The LSP. Once paid, a bounty reaches the player or returns to the operator |
| Operator, paying bounties | Its own Fiber node and API; the chain, to tell real results apart | The LSP and the player. A payment completes only with the player's preimage, which is the operator's receipt |
| Card seller (optional) | Nothing, for a sale on L1. For a sale over Fiber: that the buyer pays within 48 hours, or the card waits until then | The buyer, the LSP, the market and the shop. The card leaves the offer cell only in a transaction that pays the seller in full, or one the seller signs. Over Fiber it can only go to the named buyer, and only once the seller has been paid |
| Card buyer on L1 (optional) | Their own wallet | The seller, the market and the shop. The page checks the offer cell on chain before signing, and the card comes out in the same transaction as the payment |
| Card buyer over Fiber (optional) | Their own Fiber node; the seller's page, to lock the card for them | The seller, the LSP and the market. The page pays only after checking the locked card on chain, and paying hands over the key to it |
| Player trading with the shop (optional) | The operator, for its prices: they are its own policy, and it may change them or stop buying | The shop. It trades through the same offer lock as anyone, so it cannot take a card without paying the price, and a card bought from it comes out in the same transaction as the payment |
| Holder of EMB or a cosmetic | The operator, for what they are worth: only its issuer key mints EMB, and only keys derived from it mint cosmetics | The LSP and other players. A cosmetic changes looks only, never the rules or what a run earns |

Playing needs no server, and no key ships with the site. The optional Fiber bounty service runs the operator's own Fiber node, which holds the operator's keys and pays from the operator's funds. The page signs through the player's wallet (CCC: JoyID, MetaMask, a private key, …).

## What the scripts guarantee

- **A reward needs a real run.** `embers-run` creates a result cell only after it replays the tape that a run cell committed to. The seed is the hash of the block that committed the run cell and of that cell's out point. The result must be byte-for-byte what the replay gives.
- **Each result is paid once, to its player.** `embers-mint` mints only what the burned result cells owe, and only to the lock named in each result. A claim transaction cannot move or burn tokens that already exist.
- **A Ledger card must be held to be brought.** Opening a run that names a card must spend at least one of that card's tokens from the player's own lock.
- **A result's CKB and reward reach only its player, with no signature.** `embers-result` lets anyone claim a result cell under it, but only in a transaction whose inputs are its cells and mint cells, that pays the cells' capacity back to the player (less at most 0.01 CKB) in cells the player can spend, and that, for a result paying tokens, includes the mint cell for exactly that token, so `embers-mint` pays it in full. Anyone may submit the claim; the outcome is the same.
- **A duel cannot be won without playing its seed.** `embers-duel` lets stake cells move only in a transaction that spends the duel cell, and checks every stake in it. The seed is the block that committed the match, recorded from `header_deps`. A tape is revealed only after both commitments, or after the commit window is closed. It must match `blake2b(player ‖ salt ‖ tape)` and replay on that seed with that player's cards. The winner takes exactly both stakes, and the offerer's deposit returns to the offerer.
- **Pool CKB reaches a player only as one grant per address, or goes back to the sponsor.** A grant pays exactly `grant`, in a plain cell, straight to the receiver's lock, and appends that lock's hash to the list in the pool cell's data; a lock already listed is refused. Anyone may start a grant for anyone, but it only ever pays the address it names, so starting one for someone else just gives them their grant. The pool cell must be the transaction's only input, it must come back with all but the grant, and the fee is capped at 0.01 CKB.

- **A Fiber bounty cannot be kept by the LSP.** This is RFC 0001 in fiber-claim-cell. The LSP holds the incoming payment with a hold invoice and can settle it only with the player's preimage. On path A, it gets that preimage only by paying the player over their channel. On path B, it gets it only when the player claims the claim cell, whose lock pays only the player's lock before expiry and only the LSP after. The operator pays only a receiver id that it recomputed from the result cell's player lock, so a bounty cannot be redirected to another player.

- **A card leaves an offer cell only when the seller is paid in full, or with the seller's signature.** `embers-offer` lets a transaction with no input of the seller's lock spend an offer cell only if it is the transaction's only offer cell, and only if the outputs to the seller, in plain cells or cells of the named coin with standard 16-byte data, add up to at least the price and to the offer cell's capacity less the allowance. One payment cannot count for two offers. Whoever pays takes the card; the seller need not be online.

- **A card trade over Fiber happens whole or not at all.** The card is locked in an async-claim-lock cell. With the preimage of the seller's payment hash it can only go to the buyer's lock; after 48 hours it can only go back to the seller. The seller can collect the buyer's Fiber payment only by revealing that preimage, which then reaches the buyer as the proof of payment. The buyer's page limits the payment to expire 12 hours before the card's lock, so a buyer who paid always has time to claim.

## Known limits

| Item | Impact | Status |
| --- | --- | --- |
| **The seed is known when the run opens.** Once the open transaction is committed, the player knows the seed. They can replay it offline, look ahead at draws, and choose which runs to finish. That includes rolling for a better commission tier. | Rewards can be farmed faster than by honest play. They cannot be forged. | By design for a solo game; listed under Limits in the README. A fix would take its randomness from a block *after* each night (commit and reveal). |
| **The sponsor pool limits addresses, not people.** Each address gets one grant, but a new address is free, so a script with many wallets can still empty the pool one grant at a time. | The testnet pool runs dry. Funds cannot be stolen: they go only to new addresses or back to the sponsor. | Accepted for testnet. Mainnet would need an identity check off chain (for example, the sponsor signing grants after a login or captcha) and smaller grants. |
| **Anyone can return a pool to the sponsor.** The "return" shape needs no signature. | The pool is emptied; the sponsor gets everything back. | Accepted (griefing, no loss). |
| **Mint and pool cells are shared.** Anyone can spend a mint cell back to itself, or add cells under the mint or pool lock. | A busy attacker can make claims retry. Junk cells could break a naive client. | The client takes only plain cells (no type, no data), picks among mint cells at random, and retries. More mint cells per token would spread the load. |
| **Cells locked to you that name another player.** Anyone can create a run cell under your lock whose reward names someone else. | You would play a run that pays them. | The client lists only runs and results that name your own lock. |
| **Duel deadlines are enforced when someone acts.** CKB can prove "after", not "before". A late commit still counts until someone closes the commit window. | A late committer gains search time, but learns nothing: no tape is revealed before the window closes. | The page offers **Close commits** once the deadline passes. |
| **A duel's salt and tape live on the device that played.** | If that device loses them, the player cannot reveal and loses by default. | Accepted. The page keeps them in IndexedDB until the duel is settled. |
| **A stake is a whole cell.** The winner takes the tokens and the CKB holding them, about 170 CKB per stake. | The loser loses that CKB too. | Stated on the duel page and here. Paying only the tokens would need the winner to fund a new cell. |
| **Bounties can be farmed like rewards.** Each bounty needs a real run recorded on chain, but anyone can create many wallets. | Testnet CKB drains faster. | One bounty per result, at most 5 per player lock per day (`operator/bounty.ts`). Mainnet would need more, the same as for the sponsor pool. |
| **Path A gives a web page the player's node RPC.** The node must allow the game's origin (CORS). | Any page on an allowed origin can call that RPC, which can send payments. | The page calls only `node_info` and `new_invoice`. Players should allow only the game's origin; the Fiber page says the node is optional. |
| **The receive seed is kept in the browser** (`localStorage`). | Whoever reads it can claim a waiting bounty, but only to the player's own lock or registered node. | Same model as fiber-claim-cell's receive page. Passkey wallets cannot recover it on another device. |
| **A card can wait 48 hours for a Fiber buyer who never pays.** | The seller cannot sell it elsewhere until the lock expires. | Accepted: before expiry the lock cannot tell a paid trade from an unpaid one. The market only lets one buyer take an offer at a time, and a buyer who does not lock in 15 minutes loses it. An offer cell nobody has taken can be withdrawn at any time. |
| **A buyer on L1 keeps up to the allowance of the offer cell's CKB.** | The seller gets back the offer cell's capacity less at most 150 CKB. | Bounded at 150 CKB per offer, which is what the card's own token cell needs. The seller put it in when listing, and a withdrawal returns it. |
| **The shop's prices are policy.** | The operator decides what it pays and asks, and may change it. | Accepted: no script sets prices. Every trade with the shop still goes through the offer lock, so it cannot take a card unpaid. |
| **The board is not the offer.** A dishonest board could show a listing that does not match its cell. | A buyer could be shown a wrong price or card. | The board reads each offer cell back before showing it, and the buyer's page checks the cell again before signing; the lock enforces the price in the cell's args. |
| **Buying over Fiber lets the page pay from the player's node.** | The page calls `send_payment` on the node for the taken offer's invoice, after checking the locked card. | Players should allow only the game's origin on the node's RPC. |
| **Path B in EMB still spends CKB.** The player's coin cell needs 142 CKB, which the LSP fronts and charges back in EMB. | Each path-B bounty moves 142 CKB of the LSP's capacity to a player. | Bounded by one bounty per recorded run and 5 a day per player. Path A (channels) has no such cost. |

## Website

- The page has no `innerHTML` built from data; the start-up error is shown as text.
- The simulated chain (`?mockchain`) is only honoured by the dev server or a `VITE_MOCK_CHAIN=1` build. A link to the live site cannot show a fake wallet. The test hook (`VITE_TEST_HOOKS`) is not in the production build.
- The site is static, served from GitHub Pages. GitHub Actions are pinned to commit hashes.
- No Content-Security-Policy header: GitHub Pages cannot set one. The wallet connector needs `connect-src` to several RPC and wallet hosts.
- **The CKBFS mirror** (`ckbfs/`) takes its bytes from CKB, but it relies on the RPC node it asks. Adler-32 catches corruption, not forgery. The SHA-256 it checks against is in `mirror.json`, served from Pages next to the loader. Pass `?rpc=` to use your own node, or serve the five loader files yourself. Its service worker answers only requests under `ckbfs/app/`. The mirror shares the site's origin, so it sees the same local saves. Details: [docs/CKBFS.md](docs/CKBFS.md#what-you-are-trusting).

## Dependency audit (2026-12-12)

| Tree | Tool | Packages | Result |
| --- | --- | --- | --- |
| `engine/` (rules, WebAssembly) | `cargo audit` | 10 crates | 0 vulnerabilities, 0 warnings |
| `contracts/embers-run`, `embers-mint`, `embers-sponsor`, `embers-duel`, `embers-result`, `embers-offer` (on chain) | `cargo audit` | 25 / 25 / 12 / 25 / 12 / 12 crates | 0 vulnerabilities, 0 warnings |
| `contracts/tests` (test only, never shipped) | `cargo audit` | 204 crates | 0 vulnerabilities; 5 warnings in ckb-testtool's tree (`paste` unmaintained; `faster-hex`, `lru`, `memmap2`, `rand 0.7` unsound) |
| `game/` (the website) | `npm audit` | 416 packages | 0 high; 24 low, all one root: `elliptic` 6.6.1 |
| repository root (deploy scripts) | `npm audit` | 141 packages | 0 high; 5 low, same root |
| `scripts/ckbfs/` (publishing the mirror; not shipped) | `npm audit` | 173 packages | 0 high; 7 low, same root (`elliptic`, here also through `secp256k1` ← `bitcoinjs-message` ← `@ckb-ccc/core` 0.1.2, which `@ckbfs/api` pins) |

**What was fixed.**
- `ws` < 8.23.0 (GHSA-37g9-w4hg-h9qr, high, memory exhaustion) came in through `ethers` ← `@ckb-ccc/core`. The `package.json` files (root, `game/`, `scripts/ckbfs/`) now override it to `^8.23.2`.
- In the browser, `ethers` swaps `ws` for the native WebSocket, so the site was not exposed. The scripts are now clean too.

**What remains.**
- `elliptic` ≤ 6.6.1 (GHSA-848j-6mx2-7j84, low) comes in through `@nervosnetwork/ckb-sdk-utils` ← `@joyid/ckb` ← CCC, and no patched release exists.
- The game's signing does not use it: CCC's private-key signer uses `@noble/curves`, and JoyID signs on JoyID's page with a passkey.
- `npm audit fix --force` would *downgrade* the connector to 1.x, so it is not applied.

To repeat the audit:

```bash
(cd game && npm audit); npm audit; (cd scripts/ckbfs && npm audit)
for l in engine contracts/embers-run contracts/embers-mint contracts/embers-sponsor contracts/embers-duel contracts/embers-result contracts/embers-offer contracts/tests; do cargo audit -f $l/Cargo.lock; done
```

**Third-party binaries.** `contracts/tests/deps/` holds the xUDT and async-claim-lock binaries, fetched from testnet. Their data hashes match the deployed code cells; see [deps/README](contracts/tests/deps/README.md).
