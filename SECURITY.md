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
| Player, for a Fiber bounty (optional) | The operator to choose to pay: a bounty is a gift, not something a script owes | The LSP, for a payment on one of the player's hashes: once paid, it reaches the player or returns to the operator. Other players: the operator pays only whoever shows the token the run's close transaction committed to |
| Operator, paying bounties | Its own Fiber node and API; the chain, to tell real results apart; the LSP and the path to it (`LSP_URL`) only to stay up and serve, not with the money ([What is still trusted](#what-is-still-trusted)) | The player. A payment completes only with the preimage, which is the operator's receipt. The LSP, its own or a third party's, and anyone on the path to it: each invoice is read on the operator's own node and paid only if it is on a payment hash the run's close committed to |
| Card seller (optional) | Nothing, for a sale on L1. For a sale over Fiber: that the buyer pays within 48 hours, or the card waits until then | The buyer, the LSP, the market and the shop. The card leaves the offer cell only in a transaction that pays the seller in full, or one the seller signs. Over Fiber it can only go to the named buyer, and only once the seller has been paid. The page locks a card only on the seller's click, only for an offer this device listed, and only under a payment hash of that sale's own, whose preimage is drawn at random and kept on this device |
| Card buyer on L1 (optional) | Their own wallet | The seller, the market and the shop. The page checks the offer cell on chain before signing, and the card comes out in the same transaction as the payment |
| Card buyer over Fiber (optional) | Their own Fiber node; the seller, to press **Lock for buyer** | The seller, the LSP and the market. The page pays only an offer it took itself, only after checking the locked card on chain against its own record and the invoice (payee, hash, amount, coin, hash algorithm), and paying hands over the key to it |
| Player trading with the shop (optional) | The operator, for its prices: they are its own policy, and it may change them or stop buying | The shop. It trades through the same offer lock as anyone, so it cannot take a card without paying the price, and a card bought from it comes out in the same transaction as the payment |
| Holder of EMB or a cosmetic | The operator, for what they are worth: only its issuer key mints EMB, and only keys derived from it mint cosmetics | The LSP and other players. A cosmetic changes looks only, never the rules or what a run earns |

Playing needs no server, and no key ships with the site. The optional Fiber bounty service runs the operator's own Fiber node, which holds the operator's keys and pays from the operator's funds. The page signs through the player's wallet (CCC: JoyID, MetaMask, a private key, …).

## What the scripts guarantee

- **A reward needs a real run.** `embers-run` creates a result cell only after it replays the tape that a run cell committed to. The seed is the hash of the block that committed the run cell and of that cell's out point. The result must be byte-for-byte what the replay gives.
- **Each result is paid once, to its player.** `embers-mint` mints only what the burned result cells owe, and only to the lock named in each result. A mint cell moves only to pay what is owed: a spend that burns no result paying its token is refused (37). A claim transaction cannot move or burn tokens that already exist.
- **A Ledger card must be held to be brought.** Opening a run that names a card must spend at least one of that card's tokens from the player's own lock.
- **A result's CKB and reward reach only its player, with no signature.** `embers-result` lets anyone claim a result cell under it, but only in a transaction whose inputs are its cells and mint cells, that pays the cells' capacity back to the player (less at most 0.01 CKB) in cells the player can spend, and that, for a result paying tokens, includes the mint cell for exactly that token, so `embers-mint` pays it in full. Anyone may submit the claim; the outcome is the same.
- **A duel cannot be won without playing its seed.** Each duel has its own type hash: its type args end with the out point of its offer transaction's first input. A stake names that type hash in its lock args, and `embers-duel` lets it move only in a transaction that spends that very duel cell, which checks every stake of it. The seed is the block that committed the match, recorded from `header_deps`. A tape is revealed only after both commitments, or after the commit window is closed. It must match `blake2b(player ‖ salt ‖ tape)` and replay on that seed with that player's cards. The winner takes exactly both stakes, and the offerer's deposit returns to the offerer, each less at most 0.01 CKB of fee, in plain cells or cells of the owed token. Each side's lock has at most 64 bytes of args (77 otherwise) and does not run the duel code (78 otherwise), so each side's payout fits in its own stake cell, and the duel accepts a payout cell under that lock. An accept keeps the duel cell's capacity exactly (79 otherwise): B adds no CKB to A's deposit. A resolve spends nothing but the duel cell and its stakes, so it needs no signature and cannot share its outputs with another script.
- **Pool CKB reaches a player only as one grant per address, or goes back to the sponsor.** A grant pays exactly `grant`, in a plain cell, straight to the receiver's lock, and appends that lock's hash to the list in the pool cell's data; a lock already listed is refused. Anyone may start a grant for anyone, but it only ever pays the address it names, so starting one for someone else just gives them their grant. The pool cell must be the transaction's only input, it must come back with all but the grant, and the fee is capped at 0.01 CKB.

- **A Fiber bounty cannot be kept by the LSP.** This is RFC 0001 in fiber-claim-cell. The LSP holds the incoming payment with a hold invoice and can settle it only with the player's preimage. On path A, it gets that preimage only by paying the player over their channel. On path B, it gets it only when the player claims the claim cell, whose lock pays only the player's lock before expiry and only the LSP after. Outside the scripts, the operator pays only a request that shows the run's bounty token: the run's close transaction commits to its sha256 in a witness the player's signature covers, so nobody else can ask for that bounty. The same witness commits to 8 payment hashes whose preimages only the player's device holds, and the operator pays only invoices on those hashes. So neither its LSP, its own or a third party's, nor anyone on the path to it can take a bounty ([pinned hashes](#after-round-5-pinned-bounty-hashes)).

- **A card leaves an offer cell only when the seller is paid in full, or with the seller's signature.** `embers-offer` lets a transaction with no input of the seller's lock spend an offer cell only if it is the transaction's only offer cell (counted by code hash), and only if the output at the offer's own index is the seller's coin cell: the named coin, standard 16-byte data holding at least the price, and at least the offer cell's capacity less the allowance. Nothing is summed, so one payment cannot count for two offers, or for an offer and another script. The coin cannot be the card's own type. Whoever pays takes the card; the seller need not be online. This holds only if the seller's lock needs a signature (see [V5](#known-not-fixed)).

- **A card trade over Fiber happens whole or not at all.** The card is locked in an async-claim-lock cell. With the preimage of the seller's payment hash it can only go to the buyer's lock; after 48 hours it can only go back to the seller. The seller can collect the buyer's Fiber payment only by revealing that preimage, which then reaches the buyer as the proof of payment. The buyer's page limits the payment to expire 12 hours before the card's lock, so a buyer who paid always has time to claim.

## Known limits

The limits found in adversarial testing are listed under [Known, not fixed](#known-not-fixed).

| Item | Impact | Status |
| --- | --- | --- |
| **The seed is known when the run opens.** Once the open transaction is committed, the player knows the seed. They can replay it offline, look ahead at draws, and choose which runs to finish. That includes rolling for a better commission tier. | Rewards can be farmed faster than by honest play. They cannot be forged. | By design for a solo game; listed under Limits in the README. A fix would take its randomness from a block *after* each night (commit and reveal). Opening many runs at once makes the commission a choice ([R3-V1](#known-not-fixed)). |
| **The sponsor pool limits addresses, not people.** Each address gets one grant, but a new address is free, so a script with many wallets can still empty the pool one grant at a time. | The testnet pool runs dry. Funds cannot be stolen: they go only to new addresses or back to the sponsor. | Accepted for testnet. Mainnet would need an identity check off chain (for example, the sponsor signing grants after a login or captcha) and smaller grants. |
| **Anyone can return a pool to the sponsor.** The "return" shape needs no signature. | The pool is emptied; the sponsor gets everything back. | Accepted (griefing, no loss). |
| **Mint and pool cells are shared.** Anyone can add cells under the mint or pool lock. Mint cells can no longer be cycled: since the fix of [R3-V2](#after-round-5-r3-v2-fixed), a mint cell moves only to pay what is owed. Pool cells can still be added to. | Claims of the same token share its mint cell, so one may have to retry. Junk cells could break a naive client. | The client takes only plain cells (no type, no data) and picks among mint cells at random. A keyless claim reads the current mint cell again and retries (5 tries, 4 s apart) while the result cell is live. More mint cells per token would spread the load. |
| **Cells locked to you that name another player.** Anyone can create a run cell under your lock whose reward names someone else. | You would play a run that pays them. | The client lists only runs and results that name your own lock. |
| **Duel deadlines are enforced when someone acts.** CKB can prove "after", not "before". A late commit still counts until someone closes the commit window. | A late committer gains search time, but learns nothing: no tape is revealed before the window closes. | The page offers **Close commits** once the deadline passes. |
| **A duel's salt and tape live on the device that played.** | If that device loses them, the player cannot reveal and loses by default. | Accepted. The page keeps them in IndexedDB until the duel is settled. |
| **A stake is a whole cell.** The winner takes the tokens and the CKB holding them, about 170 CKB per stake. | The loser loses that CKB too. | Stated on the duel page and here. Paying only the tokens would need the winner to fund a new cell. |
| **Bounties can be farmed like rewards.** Each bounty needs a real run recorded on chain, but anyone can create many wallets. | Testnet CKB drains faster. | One bounty per result; at most 5 per player lock in any 24 hours (`operator/bounty.ts`), and at most 2 of a player's bounties unsettled at once. Mainnet would need more, the same as for the sponsor pool. |
| **Path A gives a web page the player's node RPC.** The node must allow the game's origin (CORS). | Any page on an allowed origin can call that RPC, which can send payments. | The page calls `node_info`, `new_invoice` (path A), `get_invoice` (whether its own path-A invoice was paid), `list_channels` (the EMB balance), `parse_invoice` (a sale's invoice, and an invoice before paying it), `send_payment` and `get_payment` (buying over Fiber). Players should allow only the game's origin; the Fiber page says the node is optional. |
| **The receive seed is kept in the browser** (`localStorage`). It comes from a signature over fiber-claim-cell's generic message, so any other page built on that library can get the same seed from the same wallet. | Whoever has it can claim a waiting bounty, but only to the player's own lock or registered node. It opens nothing else: a sale's preimage and a run's bounty secret are drawn at random and kept in the sale's record and the run's record on this device. | Same model as fiber-claim-cell's receive page. Passkey wallets cannot recover the seed on another device. Clearing the site's data between recording a run and collecting its bounty loses that bounty. Sale records made before random secrets still use the derived ones. A run without a secret cannot ask for a bounty; all such runs are on the old run type anyway. |
| **A card can wait 48 hours for a Fiber buyer who never pays.** | The seller cannot sell it elsewhere until the lock expires. | Accepted: before expiry the lock cannot tell a paid trade from an unpaid one. The market lets one buyer take an offer at a time, one open take per buyer lock and 3 takes per client address per 15 minutes. The seller locks only on a click, and a taken offer the seller has not locked in 15 minutes goes back on the board. An offer cell nobody has taken can be withdrawn at any time, and anyone can still buy it on L1 while it is taken. Once a lock expires unpaid, the seller's page refunds the card by itself, with no signature (15 minutes after expiry, for the chain's median time). |
| **A buyer on L1 keeps up to the allowance of the offer cell's CKB.** | The seller gets back the offer cell's capacity less at most 150 CKB. | Bounded at 150 CKB per offer, which is what the card's own token cell needs. The seller put it in when listing, and a withdrawal returns it. |
| **The shop's prices are policy.** | The operator decides what it pays and asks, and may change it. | Accepted: no script sets prices. Every trade with the shop still goes through the offer lock, so it cannot take a card unpaid. |
| **The board is not the offer.** A dishonest board could show a listing that does not match its cell. | A buyer could be shown a wrong price or card. | The board lists only offer cells it finds on chain, with the terms read from each cell. The buyer's page checks the cell again before signing; the lock enforces the price in the cell's args. |
| **Buying over Fiber lets the page pay from the player's node.** | The page calls `send_payment` on the node for the invoice of an offer it took itself, after checking the locked card and the invoice (payee, hash, amount, coin, hash algorithm) against its own record. | Players should allow only the game's origin on the node's RPC. |
| **Path B in EMB still spends CKB.** The player's coin cell needs 142 CKB, which the LSP fronts and charges back in EMB at `LSP_COIN_PER_CKB` (default 1 EMB per CKB). | Each path-B bounty or sale moves 142 CKB of the LSP's capacity to a player. | The LSP fronts a coin cell only for invoices asked for with the operator's payer key (bounties) or the receiver's own token (sales): bounties are bounded by one per recorded run and 5 per player in any 24 hours, and the LSP keeps at most 5 claim cells for the payer key per receiver lock. A fronted cell is at most 300 CKB, and the exposure limits bound the total, with a share kept for the operator's bounties. Path A (channels) has no such cost. |

## Adversarial testing (2026-12-13)

Every flow was attacked on purpose: the scripts, the operator's services, the LSP, and the page facing servers that lie. Each problem found was fixed or is listed under [Known, not fixed](#known-not-fixed), and each attack is now a test that asserts the refusal (`refuses: …` in TypeScript, a plain test name in Rust). There were five rounds. Round 1 is below; then the board was changed to follow the chain, and four more rounds followed ([round 2](#round-2), [round 3](#round-3), [round 4](#round-4), [round 5](#round-5)). The story is in the devlog, [part 11](docs/devlog/2026-12-13.md), [part 12](docs/devlog/2026-12-13-b.md), [part 13](docs/devlog/2026-12-14.md) and [part 14](docs/devlog/2026-12-14-b.md).

**Round 1: four methods.**
1. **Live fire on testnet.** [`scripts/chain/attack-testnet.mts`](scripts/chain/attack-testnet.mts) builds real attack transactions with the game's own builders and sends them to the testnet node as a dry run; `send_transaction` must refuse each one. The first run, against the old offer lock: 10 of 10 refused or not reachable ([reports/attacks-testnet.json](reports/attacks-testnet.json)).
2. **The scripts in CKB-VM.** [`contracts/tests/src/adversarial.rs`](contracts/tests/src/adversarial.rs) (ckb-testtool) attacks each script alone and several scripts in one transaction. It also loads the real anyone-can-pay lock binary (`contracts/tests/deps/anyone_can_pay`) to test what the offer lock assumes about the seller's lock.
3. **The off-chain services, against local fakes.** [`operator/adversarial.test.ts`](operator/adversarial.test.ts) covers the operator API, the market board, the shop and bounties. fiber-claim-cell's `lsp/test/adversarial.test.ts` covers the LSP's public JSON-RPC.
4. **The page against malicious servers.** [`game/tests/vuln-swap.test.ts`](game/tests/vuln-swap.test.ts), [`vuln-fiber.test.ts`](game/tests/vuln-fiber.test.ts) and [`vuln-market.test.ts`](game/tests/vuln-market.test.ts): a lying board, a lying LSP, a lying operator, a malicious seller.

After the fixes: 76 contract tests pass (1 ignored: the known case V5 below), 36 operator tests, 25 LSP tests (1 skipped, as before) and 45 game unit tests.

### Round 1: what held

These were refused before any fix.

| Target | Attack | Refused with |
| --- | --- | --- |
| Offer lock | Pay nothing; pay one unit short; pay in another token, a look-alike coin, or a coin cell with odd data | 92 |
| Offer lock | One payment for two offers of two sellers | 91 |
| Offer lock | Return the offer's CKB in cells with data | 93 |
| Sponsor pool | Grant 5 times at once | 46 |
| Sponsor pool | Rewrite the list of granted addresses | 43 |
| Sponsor pool | Grant to the pool's own lock | 42 |
| Sponsor pool | Send the pool to the attacker | 50 |
| Sponsor pool | A listed address placed around the 50-entry boundary of what the script reads at once | 52 |
| Sponsor pool | A pool smaller than the grant | 54 |
| Sponsor pool | A forged pool cell | It spends only its creator's CKB |
| Sponsor pool | A real pool and a forged pool in one transaction | 41 |
| Mint and result | Mint without burning a result | 34 (`Inputs[0].Lock`) |
| Mint and result | Two mint cells; a claim that moves existing tokens | 35; 32 |
| Mint and result | Burn a result with another game's mint | 85 |
| Mint and result | Change in an xUDT with extension args | 82 |
| Mint and result | Results of two players in one claim | 81 |
| Run | A fake result under another hash type | 6 |
| Run | Tape tricks | 24, 21 |
| Run | Two runs into one result; close and open at once; burn without close | 5 |
| Operator, bounties | A bounty for someone else's result | 403, 422 |
| Operator, bounties | 20 concurrent requests for one result; 20 concurrent results of one player | Paid once; the daily cap per lock holds |
| Operator, bounties | An unconfirmed result | 422 |
| Operator, HTTP | Bad JSON, prototype keys, huge numbers | 400, 413 |
| Operator, board | A fake token type, a look-alike offer lock, someone else's cell, a price or amount out of range | 400, 422 |
| Operator, board | Cancel or report a lock without the seller's token (the board of round 1; it now takes no token, see [below](#between-rounds-the-board-follows-the-chain)) | 403 |
| Operator, shop | Forged offers, shards | Skipped |
| LSP | Re-register to add hashes; `add_hashes` with no token or a wrong one; claim a hash someone else registered; 65 hashes; bad hex; zero or negative amounts; an unknown UDT; prototype-named receiver ids | Refused |

### Round 1: what was found, and the fix

**On-chain scripts.** Both were redeployed on testnet ([contracts/README.md](contracts/README.md#deployed-on-testnet)).

| Id | Severity | Script | Problem | Fix | Test (`contracts/tests/src/`) |
| --- | --- | --- | --- | --- | --- |
| V1 | High | `embers-duel` | Stake cells were not tied to their duel: the lock checked only owner, token and summed amount. A could cancel offer D3 with the stakes of D1 (already matched) and D2. D1's match could then never resolve, and B's stake was stuck. A risked nothing. | Each duel has its own id: the out point of its offer transaction's first input, appended to the type args (97 → 133 bytes), so each duel has its own type hash. A stake's lock args are the owner's lock hash and that type hash (64 bytes). The stake opens only in a transaction that spends that very duel cell, and the type counts only stakes naming its own type hash. An id that is not the offer transaction's first input is refused (60), so two duels cannot share a type. | `adversarial.rs`: `duel_stakes_are_bound_to_their_duel`, `duel_ids_cannot_be_chosen` |
| V2 | Medium | `embers-duel` | A resolve counted capacity in any cell under a side's lock, whatever its type. A resolver could wrap A's deposit in a type it controls and hold it to ransom. | Only plain cells (no type, no data) and cells of the owed token with exactly 16 bytes of data count as paid (73). | `duel_payout_cannot_be_wrapped_in_a_type` |
| V3 | Medium | `embers-duel`, `embers-offer` | One output counted both as A's duel payout and as the payment for A's offer: A was shorted about 142 CKB, or A's refunded stake "paid" for A's card. | A resolve spends only the duel cell and its stakes (61). Its fee comes out of what is paid back, within `FEE_CAP` (the page takes 0.001 CKB from A's deposit), so a resolve needs no signature, and anyone may send it. | `duel_resolve_cannot_share_outputs_with_an_offer` |
| V4 | Latent | `embers-offer` | The one-offer rule compared (code hash, hash type), so one payment could take two offers of one seller under two hash types or two deployments. | Offers are counted by code hash alone. The payment is bound to the offer: the output at the same index as the offer's input must be the seller's coin cell (lock = seller, type = coin, exactly 16 bytes holding at least the price, capacity at least the offer's less the allowance). Nothing is summed, so nothing counts for two offers or for another script. | `offer_one_payment_two_offers_across_hash_types_is_refused` (91), `offer_one_payment_two_offers_across_deployments_is_refused` (92); `offer.rs`: paid in full, but not at the offer's own index (92) |
| V6 | Low | `embers-offer` | An offer priced in its own card's type could be "paid" by handing the card back, keeping the allowance. | New error `CoinIsTheCard` (96). | `offer.rs`: `the_coin_cannot_be_the_card_itself` |

Error 94 (overflow) is gone from the offer lock: nothing is summed. The offer binary is 4,168 bytes, the duel binary 62,104 (62,552 after round 4, [R4-V1](#round-4); 62,728 since round 5, [R5-V1](#round-5)).

Notes the scripts accept by design: anyone may return a sponsor pool (to the sponsor; it drops the granted list); one card token shown in one transaction opens many runs; one grant per address does not stop one person making many addresses. A third note said that a pass-through mint cell let anyone mint a look-alike xUDT under another type hash, which no Embers script accepts. That is now refused: since the fix of [R3-V2](#after-round-5-r3-v2-fixed), there is no pass-through mint cell (37).

**The page (`game/`) against malicious servers.**

| Id | Severity | Problem | Fix | Test (`game/tests/`) |
| --- | --- | --- | --- | --- |
| 2.1 | High | A malicious seller alone could take a Fiber buyer's payment. `verifyLockedCard` did not check that the lock cell could actually pay (a receiver capacity larger than the cell, or a surplus too small for the change cell), so every claim failed and the seller got the card back after 48 hours. | The page checks the same capacity and change rule as the claim (change 0, or at least a minimal cell), an amount of at least 1, an expiry no later than 48 hours plus 1 hour, and that the lock transaction spent the offer cell the buyer took. | `vuln-swap`: buyer over Fiber |
| 2.2 | High | A malicious LSP could keep a seller's proceeds: the page locked the card under any payment hash the LSP named. | The hash must be one of this wallet's own unused preimage hashes. When the seller has a node, the invoice is parsed there too (hash, amount, coin). | `vuln-fiber`: a seller's invoice on a hash not the seller's own, or already used |
| 2.3 | High | A malicious LSP could cut bounties and proceeds to 0, or pay in a junk xUDT named "EMB". | The coin must be the pinned game coin. The amount must be exactly what this device recorded (the operator's bounty reply, or the sale price). Fees are capped in the page (`game/src/chain/pinned.ts`: 1%, a fixed fee of at most 1 CKB, at most 1 EMB per CKB). Payments this device never asked for are neither forwarded nor claimed. | `vuln-fiber`: junk xUDT, fee terms, reported amount, path A |
| 2.4 | Medium | An LSP reporting "devnet" or "mainnet" chose which claim-lock code the page checked against. | This testnet build accepts only testnet and always uses the known deployment. | `vuln-fiber`: network |
| 2.5 | High | A malicious board could make the buyer's page pay with no click: any "locked" offer naming the buyer, at the board's current price, amount 0 accepted. | The page pays only offers it took itself. At take time it reads the offer cell on chain and records the terms in `localStorage`; the board's values are compared with that record. | `vuln-market`: buyer side |
| 2.6 | High (gated by the wallet prompt) | A malicious board could make the seller's page ask to sign a lock at the board's price, even for cards never listed. | The page no longer locks by itself. A taken offer shows **Lock for buyer · \<price\> EMB** and locks on the seller's click, only for an offer this device listed (local record), only from that offer cell, whose on-chain args must name this wallet and the listed price. | `vuln-market`: seller side; `vuln-swap`: seller |
| 2.7 | Medium | The buyer could claim only through the board. | The lock, invoice and payment hash are recorded before paying. The card is claimed from that record, with the preimage from the node's `get_payment`, even if the board drops the offer. The seller lock must hash to the lock cell's refund lock. | `vuln-market`: a board that drops a paid offer; `vuln-swap`: `claimCard` |
| 2.8 | Medium | The coin and cosmetic types were not pinned: a compromised operator API could swap the coin. | Pinned in `game/src/chain/pinned.ts`; `/api/info` must match. A build for another issue sets `VITE_COIN_ARGS` and `VITE_COSMETIC_ARGS`. | `vuln-fiber`: an operator naming a coin this build did not pin |
| 2.10 | | Listing and withdrawal edges. | A listing price is an exact bigint of at least 200 EMB. A withdrawal signs only for an offer cell that names this wallet. **Buy with EMB on L1** stays available while an offer is taken. | `vuln-market`: below the minimum; `vuln-swap`: withdrawing a cell that is not an offer, an offer cell holding 0 |

**Operator, board and shop.**

| Id | Severity | Problem | Fix | Test (`operator/adversarial.test.ts`) |
| --- | --- | --- | --- | --- |
| P1 | High (griefing) | Anyone could take every offer, with no authentication, and the seller's page then locked each card for 48 hours. | One open take per buyer lock. 3 takes per client address per 15 minutes (`MARKET_TAKES_PER_CLIENT`, `MARKET_TAKE_WINDOW_MINUTES`). The shop's offers cannot be taken: it sells on L1 only. The seller must click to lock (2.6). L1 buying stays open while an offer is taken. | one party taking every open offer; takes over HTTP beyond the limit |
| P2 | High | Taking the shop's offers made it list its whole stock, with its CKB stuck in offer cells. | Taken and locked offers count as listed. `SHOP_MAX_OFFER_CKB` caps the CKB in the shop's offer cells (default 1,500). | taking the shop's offers; the shop keeps at most its cap |
| P3 | Medium | The shop bought back offers with any allowance. With an allowance of 0 the shop funded the card cell: about 150 CKB lost per round trip. | The board requires the standard allowance (150 CKB) and a capacity of at least the allowance plus the seller's coin cell. The shop checks again. | non-standard allowance or capacity; an offer that does not fund the sale |
| P6 | Medium | A bounty could be paid twice if `pay()` threw after the payment left the node. | The payment hash is stored before paying. A retry first asks the node: success means sent, with no second payment; failed or unknown means pay; in flight gives 409; an unreachable node gives 503. | paying twice after `pay()` threw; a retry pays only after a known failure |
| | Smaller | | Listings are unique per offer cell (409; the board now derives a listing's id from its offer cell). Locked offers are swept once the lock cell is spent. `done` needs a committed transaction, and a Fiber sale must reveal the preimage of the payment hash (a refund is not a sale). `GET /api/bounty` no longer shows receiver id, lock hash or payment hash. A null body and non-integer numbers give 400. | the tests named for each |

**LSP** (fiber-claim-cell `762fb68`, the commit Embers pinned after round 1; it now pins `aaa4b13`).

| Id | Severity | Problem | Fix | Test (fiber-claim-cell `lsp/test/adversarial.test.ts`) |
| --- | --- | --- | --- | --- |
| P4 | High | A stranger could fill a receiver's 32 open invoices, blocking its bounties and Fiber sales, and refill them every hour. | The receiver's own token, or a configured payer key (operator: `EMBERS_LSP_PAYER_KEY` or `EMBERS_LSP_PAYER_KEY_FILE`; LSP: `LSP_PAYER_KEY_HASHES`), uses the full cap. Anonymous requests share 4 per receiver (`LSP_ANON_INVOICES`), expiring in 10 minutes (`LSP_ANON_EXPIRY_SECONDS`). The page sends its own token. | a stranger filling the cap |
| P4b | | `lsp_async_payment_owner` answered for any registered hash, which mapped hashes to receiver ids. | It answers only for hashes that back an issued invoice. | names only hashes that back an issued invoice |
| P5 | Medium | Invoice requests the node rejected burned a hash with no record, so the whole pool could be drained. | Amount and description are checked first. A node error leaves a FAILED record, which counts against the anonymous cap. | burning hashes with rejected requests |
| | Smaller | | Registrations are capped (`LSP_MAX_RECEIVERS`, 50,000; `LSP_REGISTRATIONS_PER_HOUR`, 30 per address). FAILED payments are pruned after 30 days. JSON-RPC lookups use own properties only. | unbounded registration; HTTP |

### Between rounds: the board follows the chain

Round 1 left listing squatting open: a stranger could post a seller's new offer cell to the board first. The board was then changed (commit `4ebf81c`) so that nobody posts a listing at all.

- **The board is a view of the chain.** It scans for live offer cells (the offer lock's code hash as prefix) and lists every one with standard terms: the coin, a 150 CKB allowance, a price of 200–1,000,000 EMB, a game card or cosmetic, 16 bytes of data, an amount of 1–1000, and enough capacity for the seller's coin cell. The seller is whoever the cell's args name; its lock script is read from the inputs of the transaction that made the cell. A listing's id is derived from the cell's out point.
- **No posting, no cancel.** `POST /api/market/offers` takes only `{ offer: { tx_hash, index } }` and means "index this cell now"; the scan finds it anyway, so a seller need not call it, and nobody can post someone else's offer first. Withdrawing is spending the cell on L1; the cancel route answers 410. The market secret (`market_auth_hash`, `market_token`) and the shop's auth file are gone.
- **A lock report needs no secret.** `POST /api/market/offers/:id/locked { lock, invoice }` is checked on chain: the lock transaction is committed and spends the offer cell, and its output is the claim lock naming the buyer, refunding to the seller and holding the card. The invoice is parsed on the operator's own node: it must be the LSP's (`payee_public_key` is the LSP's node), on the lock's payment hash, for the price, in the coin, with hash algorithm `ckb_hash` (round 3). Such an invoice pays the seller whoever posts it. The buyer's page checks the same terms.

### Round 2

Three fresh reviewers, each on one part: the scripts in CKB-VM; the operator, board, shop and LSP against hostile clients with local fakes; the page against untrusted servers with mocks. Each attack became a `refuses: …` regression test with a control beside it. Tests: [`contracts/tests/src/adversarial2.rs`](contracts/tests/src/adversarial2.rs), [`operator/adversarial2.test.ts`](operator/adversarial2.test.ts), fiber-claim-cell's `lsp/test/adversarial2.test.ts` (fixes in `b807cd5`), [`game/tests/vuln2.test.ts`](game/tests/vuln2.test.ts).

**On-chain scripts.** No unconditional theft. Hash types and script roles, cells made outside the scripts' own transactions, and several scripts in one transaction were all refused. One conditional case: a duel side whose lock anyone can unlock (anyone-can-pay) can have its offer cancelled by anyone, who takes the stake, or its commit forged. The scripts cannot tell, so the page now refuses such wallets at connect, for every flow. The two tests are kept as `#[ignore = "KNOWN …"]` (`duel_acp_offerer_is_cancelled_and_robbed_by_anyone`, `duel_acp_side_has_its_commit_forged`).

**Operator, board, shop and LSP.**

| Id | Severity | Problem | Fix | Test |
| --- | --- | --- | --- | --- |
| R2-P1 | Critical | Bounty theft. The LSP registered a receiver under any lock on the caller's word, and the operator took `receiverIdFor(lock, authHash)` as proof. Anyone could register under a player's lock and collect that player's bounties over path A. | The close transaction commits to a bounty token: the `output_type` of the witness of its first input under the player's lock is `"embers-bounty/v1" ‖ sha256(token)` (v2 since 2026-12-14: also commits to the payment hashes, [below](#after-round-5-pinned-bounty-hashes)), which the player's signature covers. `POST /api/bounty` must include `bounty_token`; the operator pays only if its sha256 equals the commitment (`bountyCommitOf` in `operator/verify.ts`). Since round 3 the token is random per run and kept in the run's record. | `operator/adversarial2.test.ts` |
| R2-P2 | | A 0-amount card cell (anyone can make one) sent to the shop blocked its resale of that card. | The shop picks cells with an amount of at least 1. | same |
| R2-P3 | | A lagging RPC made the board close live offers for good. | An offer is closed only after two looks at least 60 s apart, and reopened if its cell is live again. The shop counts its own offers on chain, only cells it made. | same |
| R2-P4 | | The board's state grew without bound. | Closed and done offers are dropped after 7 days. `GET /api/market` returns the active offers and at most 50 recent ended ones. The sweep runs in the background with at most 8 RPCs at once, and a GET waits for it at most 2 s. | same |
| R2-P5 | | A take that lapsed while the seller's lock was confirming lost the trade. | A late lock is accepted for the lapsed buyer within 2 hours. A take checks that the offer cell is live. A buyer whose take lapsed cannot take the offer again for 15 minutes. | same |
| R2-P6 | | The shop stalled for 10 minutes on a replaced transaction. | It polls by itself and gives up on "rejected" or "unknown". Until round 5 it read ccc's cache, which never says "unknown" for a transaction it sent ([R5-P1](#round-5)). | same |
| R2-P7 | | A seller's own withdrawal could be recorded as a sale on L1. | Refused. | same |
| R2-P8 | | A receiver with a fat lock made the LSP front any amount of CKB on path B. | Lock args at most 64 bytes, wake endpoint at most 256 characters, `maxFrontedCapacity` 300 CKB per path-B coin cell. The operator's LSP runner sets exposure limits: `LSP_MAX_EXPOSURE_CKB` 50,000, `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB` 2,000, `LSP_MAX_EXPOSURE_PER_PEER_CKB` 25,000. | fiber-claim-cell `lsp/test/adversarial2.test.ts` |
| R2-P9 | | The LSP's state grew with registrations nobody used. | Receivers idle for 90 days are dropped (with tombstones since round 3). | same |
| R2-P10 | | `lsp_async_payment_owner` named the receiver id, so anyone who saw an invoice could ask for invoices in the receiver's name and use up its hashes. | It returns only `lock`, `lockHash` and `hashAlgorithm`. Anonymous invoices have a daily budget: 16 per receiver per 24 hours. | same |
| | New | | `lsp_async_request_invoice` takes `payment_hash`: only with the receiver's own token, and only one of its unused hashes. The page uses it to put each sale on a hash of its own. | same |

**The page.**

| Id | Severity | Problem | Fix | Test (`game/tests/vuln2.test.ts`) |
| --- | --- | --- | --- | --- |
| R2-G1 | High | An operator's bounty reply could name a pending sale's payment hash; the receiver's record of the sale was overwritten. | Refused: a bounty may not use a hash this device uses for something else. | the bounty reply naming a sale's hash |
| R2-G2 | High | A board could wipe a paid buy record. | Buy records are keyed by offer cell and never dropped once locked or paid. | a board relabelling a paid offer; a paid trade never dropped |
| R2-G3 | Medium-high | A sale could be locked under a hash whose preimage someone else may know. | Each sale is on a hash of its own, chosen through `payment_hash`. Since round 3 its preimage is random and kept in the sale's record. | the LSP putting a sale on a hash it knows |
| R2-G4 | Medium | Huge buyer or seller locks could drain the other side's CKB. | Locks from the board have at most 64 bytes of args. A lock for a buyer is refused if the buyer's cell needs more than the allowance; a purchase is refused if the seller's cell needs more than the offer cell's capacity less the allowance. | seller and buyer locks of 4,000 bytes of args |
| R2-G5 | Medium | A card locked for a buyer who never paid was never refunded. | The page refunds expired locks by itself, with no signature, 15 minutes after expiry. | the market loop refunding after expiry |
| R2-G6 | Medium | A duel offer with 60 s windows could be accepted. | The windows are shown, and an accept under 15 minutes is refused. | 60 s windows |
| R2-G7 | Medium | A duel whose offerer lock was too big could never resolve. | Checked before accept: at most 64 bytes of args. | an offerer with 600 bytes of args |
| R2-G8 | Medium | A decoy cell under the pool lock could block a newcomer's grant. | Pool candidates are taken by size, with a capacity check. | decoy pool cells |
| R2-G9 | Medium | Malformed board or LSP data crashed the page. | Validation, an error boundary, and the market loop driven from `game.ts`. | malformed offers and payments |
| R2-G10 | Low-medium | The LSP's count of registered hashes could grow the pool without bound. | At most one batch beyond what this device knows, and at most 4,096. | pool growth |
| | Smaller | | Dust token cells are skipped. Path-B change is checked against the LSP's refund lock. Board labels: the coin's name is pinned (`COIN_NAME`), and no board string is rendered as HTML. Wallets whose lock anyone can unlock are refused at connect. | the tests named for each |

### Round 3

The same three kinds of review, on the code after round 2. Tests: [`contracts/tests/src/adversarial3.rs`](contracts/tests/src/adversarial3.rs), [`operator/adversarial3.test.ts`](operator/adversarial3.test.ts), fiber-claim-cell's `lsp/test/adversarial3.test.ts` (fixes in `1ed100a`; Embers pinned `ad8d713` after the testnet runs, pinned `c0c02a9` after round 4, and pins `9809560` since round 5), [`game/tests/vuln3.test.ts`](game/tests/vuln3.test.ts).

**On-chain scripts.** The scripts were not changed. Redeploying `embers-run` or `embers-mint` would change the type hash of every card and of Ash shards on testnet, since their types derive from the mint lock. Three economic cases are recorded instead, under [Known, not fixed](#known-not-fixed), each with an ignored test that shows it going through. R3-V2 was fixed later, after round 5:

| Id | Severity | Problem | Mitigation now | Test (`adversarial3.rs`) |
| --- | --- | --- | --- | --- |
| R3-V1 | Medium (economy) | A player can open many run cells in one transaction, read every commission, play only the best (a Legendary, say), and concede or burn the rest at no cost. The 70/25/5 commission split becomes the player's choice. | None in the scripts. A fix would need an entry fee or a forfeited deposit per run. | `run_open_many_runs_and_keep_the_legendary_commission` |
| R3-V2 | Medium (griefing) | Anyone can spend every mint cell and give it back, with nothing owed, for the price of fees. Pending claims built on those cells fail. | Fixed after round 5: `embers-mint` refuses a mint-cell spend with nothing owed (37), and was redeployed ([below](#after-round-5-r3-v2-fixed)). Until then, a keyless claim read the current mint cell again and retried (5 tries, 4 s apart) while the result cell was live. | `mint_cells_cannot_be_cycled_with_nothing_owed` |
| R3-V3 | Low | With Debt, a cleared run pays one tier lower, and the player can choose which lower-tier card by free Reorders that change only the state hash. The tier is the same. | None. A fix would derive the pick from the seed only. | `engine_payout_pick_is_chosen_by_the_player` |

Fuzzing the engine (240 seeds × 6 loadouts, 9,560 legal actions): Embers, Debt and fights always followed the rules, and tapes with odd sequences were refused.

**Operator, board and LSP.**

| Id | Severity | Problem | Fix | Test |
| --- | --- | --- | --- | --- |
| R3-P1 | High | When a lagging RPC answered "unknown", the LSP built a second claim cell for the same payment, and the receiver could claim both with one preimage. | "Unknown" is never taken as spent. A pending claim-cell transaction is given up only when another transaction spent one of its inputs with 6 confirmations (`abandonConfirmations`), seen twice at least 60 s apart; otherwise it is sent again. Until round 5 the LSP read this through ccc's cache, so a dropped transaction was neither sent again nor given up ([R5-P1](#round-5)). | fiber-claim-cell `lsp/test/adversarial3.test.ts` |
| R3-P2 | Medium | The operator paid whatever invoice the LSP returned. | It parses the invoice on its own node and requires: amount = the bounty, the coin, payee = the LSP's node, hash algorithm `ckb_hash`, and the payment hash the LSP returned. It records the parsed hash. | `operator/adversarial3.test.ts` |
| R3-P3 | Medium | Returning players were locked out after idle pruning. | Used hashes of pruned receivers are kept as tombstones (`retired`): they stay single use, and a receiver that registers again skips them. | fiber-claim-cell `lsp/test/adversarial3.test.ts` |
| R3-P4 | Medium (economic) | Path B made the LSP an EMB → CKB exchange for anyone with EMB. | An anonymous coin invoice to a receiver with no node is refused, and an anonymous coin payment never gets a fronted cell. Only the operator's payer key (bounties) and the receiver's own token (sales) get path B in the coin. The rate is configurable: `LSP_COIN_PER_CKB` (default 1). | same; `operator/adversarial3.test.ts` (the rate) |
| R3-P5 | Low | A late lock was lost when a stranger took the offer in the gap. | Every buyer whose take lapsed in the last 2 hours is kept (at most 16). | `operator/adversarial3.test.ts` |
| R3-P6 | Low | A lock transaction dropped by a reorg left its offer "locked" for good. | The offer goes back to open after two looks that find the lock transaction unknown and the offer cell live. Until round 5 the board read ccc's cache, where such a lock stays "committed" ([R5-P1](#round-5)). | same |
| | Smaller | | The board requires the invoice's hash algorithm to be `ckb_hash` and equal to the claim lock's. | same |

**The page.**

| Id | Severity | Problem | Fix | Test (`game/tests/vuln3.test.ts`) |
| --- | --- | --- | --- | --- |
| R3-G1 | High | The invoice's hash algorithm was never checked. A seller registered with sha256 could make the buyer pay an invoice whose preimage cannot open the card's `ckb_hash` lock. | The invoice must name `ckb_hash` (or none, Fiber's default), equal to the lock's. | a sha256 invoice for a ckb_hash lock |
| R3-G2 | Medium-high | Sale preimages and bounty tokens came from the receive seed, which any other site using the same library can get from the same wallet (it signs fiber-claim-cell's generic message). | Sale preimages and per-run bounty secrets are random, kept in the sale's record and the run's record. Older sale records fall back to the derivation; a run without a secret cannot ask for a bounty. Clearing site data between recording a run and collecting its bounty loses that bounty. | another page with the same signature derives neither |
| R3-G3 | Low-medium | The LSP's `nodePubkey` was used as a derivation scope without a check. | It must be a 33-byte compressed key, and the scope is prefixed `embers-receiver/`. | the LSP naming a bounty's or sale's scope |
| R3-G4 | Medium | Wallet prompts nobody asked for: a board could trigger a `signMessage` every 4 s. | Timers and renders never prompt (prompt modes `user`, `auto`, `never`); one seed request at a time; a 5-minute back-off after a refusal. | no prompt from a market tick; one at a time; after a refusal |
| R3-G5 | Medium | Migrating buy records could drop a paid one. | The merge prefers paid, then locked, then the newest. | two records for one offer cell |
| R3-G6 | Low-medium | Sell records were keyed by the board's id. | Keyed by offer cell; **Withdraw** signs only for the row's cell. | a board reusing an id; Withdraw |
| R3-G7 | Low | The anyone-can-pay check ran only at connect. | It runs again when the account switches. | account switches |
| R3-G8 | Low | Grant decoys could still mislead. | The largest viable candidate pays; "already granted" only if every viable pool lists the address. | decoys 1 CKB larger than the pool |
| R3-G9 | Low | An offer of token 6 was shown as a card. | Shown as "Ash shard". | Ash shards |

After rounds 2 and 3: 113 contract tests pass (6 ignored: the known cases below), 84 operator tests, 36 LSP tests (1 skipped, as before) and 121 game unit tests. The testnet runs after round 1 are in the [devlog, part 11](docs/devlog/2026-12-13.md#final-runs-on-testnet); those after round 2, and the final runs after round 3, are in [part 12](docs/devlog/2026-12-13-b.md).

### Round 4

On 2026-12-14, the same three kinds of review, by three fresh reviewers. They were told to skip what rounds 1–3 covered and to go after the code written in rounds 2 and 3. Tests: [`contracts/tests/src/adversarial4.rs`](contracts/tests/src/adversarial4.rs), [`operator/adversarial4.test.ts`](operator/adversarial4.test.ts), fiber-claim-cell's `lsp/test/adversarial4.test.ts` (fixes in `c0c02a9`; Embers pins `9809560` since round 5), [`game/tests/vuln4.test.ts`](game/tests/vuln4.test.ts).

**On-chain scripts.** Nothing found takes funds. The reviewers tried the third-party async-claim-lock holding an Embers card (a Fiber trade) or EMB (bounty path B): a third party with the preimage redirecting, splitting, padding or swapping outputs; a wrong preimage, a wrong algorithm flag, a misplaced preimage; a refund before expiry, to someone else, or with an odd `since`; the claim cell in one transaction with an offer, mint, sponsor or seller cell (the claim lock must be the only input); a stranger moving an offer's card into a claim lock; racing sponsor grants; a sponsor pool too small for its list (grants stop, the return still works). Two notes the design accepts: after expiry both the claim and the refund verify (a race by design; the buyer's 12-hour margin covers it), and a claim cell with reserved flag bits can never move (it only hurts the seller, and the page refuses such cells before paying). One finding:

| Id | Severity | Script | Problem | Fix | Test (`adversarial4.rs`) |
| --- | --- | --- | --- | --- | --- |
| R4-V1 | Low (griefing) | `embers-duel` | A duel side under a lock with more than 64 bytes of args could make a resolve with no winner impossible: its stake cell cannot hold its own payout cell. The other side's stake and the offerer's deposit were stuck with it. | Offer and accept refuse a side whose lock has more than 64 bytes of args (new error 77, `LockTooLong`). Redeployed on testnet; the card and shard types are unchanged. Round 5 found a side door, the duel cell's own lock ([R5-V1](#round-5)). | `duel_fat_accepter_lock_is_refused` |

The new duel code: hash `0x18f19297c7468d6b7db826139a87f3bf76a158801ff11a63e1ccbe5bd52586bc`, 62,552 bytes, [deploy](https://testnet.explorer.nervos.org/transaction/0xcfe6956baa0daedfd3fc6504fcf371a6c88efc629b3be1cad552797262d01cbd). The previous duel code cell was reclaimed (62,165 CKB, [reclaim](https://testnet.explorer.nervos.org/transaction/0x7808428ddd24bcb19ea22be7db0424df04c5702bf1e22166951baa49db4cd762)) after a check that no live cell used it. A whole duel ran on the new script, and the node refused 63, 71 and 73 ([reports/chain-duel-e2e.json](reports/chain-duel-e2e.json)).

**Operator, board and LSP.**

| Id | Severity | Problem | Fix | Test |
| --- | --- | --- | --- | --- |
| R4-P1 | High | A bounty was final once "sent". `send_payment` returns when the payment starts, so a later failure (no route, or the LSP returning it) lost the bounty and still used one of the player's daily bounties. A crash left a bounty SENDING for good. | A new state, PAID. The operator asks its node about SENT and SENDING records (`reconcileBounty`): Success → PAID; Failed → paid again on a new invoice; SENDING and unknown to the node after 10 minutes → paid again; still in flight → 409. Failed payments do not count toward the day. At most 5 payments were started per result (`maxBountyAttempts`; since round 5, 3 back to back and then one an hour, with no lifetime limit: [R5-P3](#round-5)). A background check runs every 60 s. | `operator/adversarial4.test.ts` |
| R4-P2 | Medium-high | The LSP could build two claim cells. The rule added after the round-3 testnet runs (`ad8d713`: drop a claim-cell transaction refused on its first send) was unsafe: the primary RPC may have taken the transaction while its answer was lost, and ccc's default fallback nodes answered "unknown out point". | A send error never drops a transaction. Only `spentElsewhere` gives one up: an input spent by another transaction 6 blocks deep, seen twice. Only then are the spent input and the abandoned outputs marked unusable in the client's cache. The testnet clients (LSP and operator) are built with `fallbacks: []`. `spentElsewhere` reads each input's history from the block that made it, and goes on where it stopped, so a long indexer history cannot hide a spend. Until round 5 these checks read ccc's cache, so a dropped transaction was neither sent again nor given up ([R5-P1](#round-5)). | fiber-claim-cell `lsp/test/adversarial4.test.ts` |
| R4-P3 | Low-medium | One "unknown" answer from a lagging backend marked live cells of the LSP unusable. | Fixed with R4-P2: nothing is marked unusable on such an answer. | same |
| R4-P4 | Medium | Anonymous CKB payments could fill the shared exposure limits, so that bounties and sales on path B waited and were returned. | Payments with a payer key (the operator's bounties) get a reserved share (`payerKeyReservedExposure`, `payerKeyReservedCells`: half, when payer keys are set). Anonymous payments get a cap of their own (`maxAnonymousExposure`, `maxAnonymousCells`: 10%). The per-peer limit is counted apart for each. The LSP runner reads `LSP_MAX_ANON_EXPOSURE_CKB` and `LSP_PAYER_RESERVED_EXPOSURE_CKB`. | same |
| R4-P5 | Low | A node over a minute behind made the board take a lock as reorged out and reopen the offer. | The board records the block number and hash of the lock. It drops a lock only when the header at that height has another hash (two looks a minute apart) and the offer cell is live again. The dropped lock is kept (`droppedLock`), so a later claim of it is still recorded as the sale. Until round 5 the board read ccc's cache, where a reorged-out lock stays "committed", so this rule never ran ([R5-P1](#round-5)). | `operator/adversarial4.test.ts` |
| R4-P6 | Low | `checkBountyInvoice` cannot tell which receiver an invoice is for. A party between the operator and the LSP could swap in a genuine LSP invoice for a receiver of its own. | Fixed in the pinned-hash change (2026-12-14): the operator pays only an invoice on a payment hash the run's close committed to, whose preimage only the player holds, so a swapped invoice is refused ([below](#after-round-5-pinned-bounty-hashes)). Until then it was accepted, with `LSP_URL` required to be a trusted, authenticated channel. | same; [`operator/pinned.test.ts`](operator/pinned.test.ts) |

**The page.**

| Id | Severity | Problem | Fix | Test (`game/tests/vuln4.test.ts`) |
| --- | --- | --- | --- | --- |
| R4-G1 | Medium-low | The run history was written whole from memory. A stale copy (a bounty request waiting for confirmations, another tab) erased `closeTx`, `claimTx` and the bounty token, and so the bounty. | Records are changed by key, with a read-merge-write that never unsets `closeTx`, `claimTx`, the result, the bounty token or the bounty. Writes are serialized in the tab and across tabs (Web Locks where the browser has them), and other tabs are told (BroadcastChannel, storage events). Each run's token is also kept under its own key, `embers.bountyToken.<openTx>`, removed only when the bounty arrives. The 40-record cap and a delete never drop a run with something to collect. In a window that keeps nothing (memory only), Record warns first. | run records |
| R4-G2 | Low-medium | A close that committed while the page was closed was never found: each Record click asked to sign a close that could only fail. A double click made two closes with two tokens. | `chain.closeOf`: if the run cell is spent, the page finds the committed close that made this player's result with this tape's data, and adopts it; nothing is signed. If none is found, it refuses with "Nothing was signed". One token per run, saved before signing; Record is disabled while a close is in flight. | run records |
| R4-G3 | Medium-low | Two tabs erased each other's sale preimages: receiver records were read once and written whole. | Read again and merged per payment hash before every write; claims are changed one key at a time. | the receiver's records |
| R4-G4 | Medium-low | Adding, changing or removing the Fiber node orphaned sales and bounties held for the old receiver. A saved node that was offline opened no receiver at all. | Every receiver ever registered is kept, and still polled and claimed. An unreachable node falls back to the L1-only receiver (path B), with a warning. Changing the node asks to confirm while payments are on their way. | the receiver's records |
| R4-G5 | Low | A failed `get_payment` counted as "not paid", and the page paid again. | Only the node's own "not found" means unpaid. `sending` is saved before `send_payment`. A payment is sent again only when the node reports it Failed. | market loop |
| R4-G6 | Low | The automatic refund dropped the seller's record after one "not live" read. | The record is dropped only when its own refund is committed, or after two not-live reads a minute apart with the lock transaction committed. | market loop |
| R4-G7 | Low-medium | A declined signature matched the "input gone" retry, and the wallet was asked up to 5 times. | Retried only on node refusals after sending (`TransactionFailedToResolve`, `Dead`/`Unknown(OutPoint)`, RBF rejections), never on signing errors. An answer lost on the way sends the same signed transaction again. | signed claims |
| R4-G8 | Low | A silent account switch was not checked again. | `checkedSigner()` runs the anyone-can-pay check again whenever the lock changes, before any transaction is built or signed. | account switches |

After round 4: 126 contract tests pass (6 ignored: the known cases below), 91 operator tests, 41 LSP tests (1 skipped, as before) and 142 game unit tests. The testnet runs after round 4 are in the [devlog, part 13](docs/devlog/2026-12-14.md#final-runs-on-testnet).

### Round 5

On 2026-12-14, the same three kinds of review, by three fresh reviewers, aimed at the code written in round 4. Tests: [`contracts/tests/src/adversarial5.rs`](contracts/tests/src/adversarial5.rs), [`operator/adversarial5.test.ts`](operator/adversarial5.test.ts), fiber-claim-cell's `lsp/test/adversarial5.test.ts` (fixes in `9809560`, which Embers pins), [`game/tests/vuln5.test.ts`](game/tests/vuln5.test.ts).

**On-chain scripts.** Two findings, both in `embers-duel`. It was redeployed on testnet; the card and shard types are unchanged.

| Id | Severity | Script | Problem | Fix | Test (`adversarial5.rs`) |
| --- | --- | --- | --- | --- | --- |
| R5-V1 | Low-medium (griefing) | `embers-duel` | The 64-byte rule of R4-V1 had a side door: the duel cell's own lock (the duel code with 32 zero bytes of args). That cell is an input of every accept, so a side B under that lock "signed" with no key. B could never be paid back, since the type script refuses any other cell under that lock. Any outcome but "A strictly wins" froze A's stake and deposit. | Offer and accept refuse a side whose lock runs the duel code, under any hash type (new error 78, `SideIsDuelLock`). The `data1` zero lock, which anyone can unlock next to a duel step, is refused the same way. | `duel_zero_lock_accepter_is_refused`, `duel_data1_zero_lock_accepter_is_refused`, `duel_lock_limit_has_no_side_door`, `duel_64_byte_sides_cancel_commit_and_get_paid_back` |
| R5-V2 | Low (economic, every accepted duel) | `embers-duel` | The page sized the offer cell for the offer's data (355 CKB), and the accept grew it to 527 CKB for the match, out of B's CKB. The resolve pays the whole duel cell to A, so B paid A 172 CKB. | An accept must keep the duel cell's capacity exactly (new error 79, `CapacityChanged`). The page sizes the offer cell for the match from the start (about 527 CKB), and B's page refuses a smaller one. The duel page now gives A's deposit as about 530 CKB. | `duel_accept_keeps_the_cells_capacity` |

The new duel code: hash `0xb24c368d1296bc61f509db66bfabdeb741582c3f825712d50fd9522dd7888f1c`, 62,728 bytes, [deploy](https://testnet.explorer.nervos.org/transaction/0x7903e7ad1e88816aa88a76101bc60c40574251a03ba2311defb5c8bf0671bda1). The round-4 duel code cell was reclaimed (62,612 CKB, [reclaim](https://testnet.explorer.nervos.org/transaction/0xb4aa0cdc720dde7a53135f96dd58d790bfee93591882c72a12e4941c7b1a40de)) after a check that no live cell used it.

**Operator, board and LSP.**

| Id | Severity | Problem | Fix | Test |
| --- | --- | --- | --- | --- |
| R5-P1 | Medium | ccc's `getTransaction` answers from its cache. Once a transaction was sent or seen, a node answer of "unknown" returns the cached status. So the LSP never sent again, or gave up, a dropped claim cell or refund; the board's reorg rule of round 4 never ran; the shop stalled on a dropped transaction; and `verifyResult` could accept a close that a reorg took out. | Every such decision reads the node: `transactionFromNode`, through `getTransactionNoCache`, where a cached "sent" counts as unknown. In the LSP: `stepCellPending`, `spentElsewhere`, `stepRefunding` and the receiver's claim-cell check. In the operator: `verifyResult`, the board's sweep, lock report and `done`, and the shop. When the board reopens an offer, a lock it held is kept as `droppedLock`. | `operator/adversarial5.test.ts`; fiber-claim-cell `lsp/test/adversarial5.test.ts` |
| R5-P2 | Medium-low | A `pay()` error marked the bounty FAILED, and a retry paid at once. When `send_payment` timed out but the node had queued the payment, the bounty was paid twice. | A `pay()` error keeps the record SENDING on its payment hash. It is paid again only when the node says Failed, or when the same node still does not know the payment 10 minutes later. | `operator/adversarial5.test.ts` |
| R5-P3 | Medium | The round-4 cap of 5 payments per result counted failures that were not the player's (the LSP's limits full, no route). A bounty farmer could fill the LSP's payer-key share, and another player's bounty was then lost for good. | No lifetime cap: 3 payments back to back, then one an hour (`bountyFreeAttempts`, `bountyRetryIntervalMs`). Since 2026-12-14 a run's bounty has at most 8 payments, one per committed hash ([below](#after-round-5-pinned-bounty-hashes)). The daily cap is a rolling 24 hours. A player has at most 2 unsettled bounties at once (`maxInFlightBountiesPerPlayer`). The LSP keeps at most 5 payer-key claim cells per receiver lock (`maxPayerKeyCellsPerLock`). | same; fiber-claim-cell `lsp/test/adversarial5.test.ts` |
| R5-P4 | Low | The resumable search for a spender (R4-P2) could stop moving forward. | It never saves a lower point, and does not count entries below it. | fiber-claim-cell `lsp/test/adversarial5.test.ts` |
| R5-P5 | Low | Records did not say which node paid them. After the operator switched its Fiber node, the new node's "unknown" read as "never sent". | Each record stores the key of the node that paid it. On a mismatch the record is left for manual review (409). | `operator/adversarial5.test.ts` |
| R5-P6 | Low | A FAILED record whose payment had in fact succeeded was never reconciled, and did not count toward the day. | Such a record is reconciled (PAID when the node says Success), and counts toward the day until the node says Failed. | same |

**The page.**

| Id | Severity | Problem | Fix | Test (`game/tests/vuln5.test.ts`) |
| --- | --- | --- | --- | --- |
| R5-G1 | Medium | A bounty that failed or came back could never be asked for again: the record kept its first payment for good, and could not be deleted. | Each run keeps a list of its bounty payments, merged across tabs. When the current one came back, the Fiber screen offers **ask for it again**. It is a button, not automatic; the operator pays again on a new invoice. The run is done once any of its payments arrived. | a run's bounty once it was sent |
| R5-G2 | Low-medium | The LSP saying SETTLED or CLAIMED ended a bounty and deleted its token. | "Arrived" only on this device's own evidence. Path A: the player's node reports its own invoice for the hash Paid. Path B: this page's own claim transaction is committed. Otherwise the bounty shows as "unconfirmed", and the token is kept. | same |
| R5-G3 | Low | A stranger who claimed a keyless result first left the record stuck. | A result cell that is no longer live, with its close committed, counts as claimed: the result lock lets any spend only pay the player. The claim transaction is looked up when the indexer has it. The same holds for a signed claim made from another device. | the keyless claim of a recorded run |
| R5-G4 | Low | The page's chain clients kept ccc's fallback nodes. | `fallbacks: []`, as in the LSP and the operator. | same |
| R5-G5 | Low | **Erase local save** dropped runs that still had something to collect. | They are kept, through the history lock, and the confirmation says how many. | history records |
| R5-G6 | Low | Receivers piled up without bound. | At most 8 are kept. One with nothing on its way is forgotten after 7 quiet days. Retired ones are polled every 60 s. | receivers kept across node and LSP changes |
| R5-G7 | Low | Receivers registered at an earlier LSP URL were dropped. | Each is followed at its own LSP, whose terms are checked as the current one's. | same |
| R5-G8 | Low | The L1-only fallback (R4-G4) stayed for the whole session. | The saved node is asked again every 60 s, and at once on the player's click. When it answers, the receiver opens again with it. | same |
| | Smaller | | In `payAndClaim`, writes of a buy record merge by key with the stored one, and never unset `sending`, `paid` or `claimTx` (`paid` only when the node reports the payment Failed). | market: a trade's record written from an older copy |

After round 5: 133 contract tests pass (6 ignored: the known cases below), 100 operator tests, 46 LSP tests (1 skipped, as before) and 164 game unit tests. The testnet runs after round 5 are in the [devlog, part 14](docs/devlog/2026-12-14-b.md#final-runs-on-testnet).

### After round 5: R3-V2 fixed

On 2026-12-14, after round 5, R3-V2 was fixed in `embers-mint`. A mint-cell spend must burn at least one result that pays that token. Otherwise it is refused with the new error 37, `NothingOwed`. Honest claims are not affected: a mint cell moves only in a claim that burns a result paying that token, and a result that pays nothing never needed a mint cell. The same rule closes round 1's note on look-alike tokens: with no pass-through mint cell, nobody can mint one.

The fix needed a redeploy of `embers-mint`, with `scripts/chain/deploy-mint.mts`. The new code: hash `0xdabe361029b1a8c0804906b04251a6dea3aaea24b77f2a12c1776e4ebcc75fd9`, 26,336 bytes, [deploy](https://testnet.explorer.nervos.org/transaction/0xa56a7788a6ef804e5c8b8183b6bcf3cd1f9e690176cfc282cb31f45cee60cb78), and 7 new mint cells ([mint cells](https://testnet.explorer.nervos.org/transaction/0x2dab4f88d36e324c7de1319fe6c1c629b272e69bff375e3a15559b02b2929d58)). The run type's args name the mint code hash, and each token's type names its mint lock. So the run args, the type of every card and of Ash shards, and the duel's type args all changed ([contracts/deployments/testnet.json](contracts/deployments/testnet.json); the old values are under `previous`). Cards and shards minted before are old-type tokens that the game no longer recognizes: on testnet, cards were reset. EMB and the cosmetics are the operator's own tokens and did not change. Result cells recorded before belong to the old run args and no longer earn bounties. The shop's listings of old-type cards were withdrawn. The old mint code cell stays: the old mint cells still use it, so it cannot be reclaimed.

On testnet after the redeploy, a whole run on the new mint was recorded and claimed with no signature, and its bounty paid on path B (8/8: [close](https://testnet.explorer.nervos.org/transaction/0x92e47a443a3ade4aafca1314c3b0c0b9a86d32a23a7e993da4425c648d456e92), [bounty claim](https://testnet.explorer.nervos.org/transaction/0x3308268f01a7107e9f2d387e463f31f3f8d330a93cb7a81d677576a80e15a262)). The R3-V2 attack, all 7 new mint cells spent back to themselves with nothing owed, was sent to the testnet node as a dry run. The node refused it with error 37.

Tests: `adversarial3.rs`: `mint_cells_cannot_be_cycled_with_nothing_owed` (before, the ignored KNOWN test of R3-V2); `adversarial.rs`: `mint_cell_cannot_mint_a_lookalike_token` (before, a note). Several attack tests now also accept 37: the mint lock may refuse first, and the order of script groups decides which error the node reports. Now: 134 contract tests pass (5 ignored: V5 three times, R3-V1 and R3-V3). The other suites did not change.

### After round 5: pinned bounty hashes

On 2026-12-14 the operator stopped trusting its LSP, and the path to it, with bounties. The story is in the [devlog, part 16](docs/devlog/2026-12-14-d.md).

Before, the operator asked the LSP for a bounty invoice, and the LSP picked the payment hash from the receiver's pool. The operator checked the invoice's payee, amount, coin and algorithm, and that it was on the hash the LSP named, but it could not tell whose preimage that hash was. A malicious LSP, or a party on the path to `LSP_URL` (R4-P6), could issue the invoice on a hash whose preimage it knew, or for a receiver of its own, and keep the bounty. Sales were already safe: the seller picks the hash, with a random preimage on the seller's device, and the card lock on L1 binds it.

The fix:
- **The close commits to the payment hashes.** The `output_type` of the witness of the wallet's own first input, which the player's signature covers, is now `"embers-bounty/v2" ‖ sha256(token) ‖ h_0 ‖ … ‖ h_7`, 304 bytes. The v1 form (`"embers-bounty/v1" ‖ sha256(token)`, 48 bytes) is no longer accepted; v1 closes are all on the old run type after the mint redeploy anyway.
- **One secret per run.** The page draws a random 32-byte secret per run and keeps it where the token was (the run record's `bountyToken` field and `embers.bountyToken.<openTx>`). The token and 8 preimages are derived from it (`bountyKeys` in `game/src/chain/fiber.ts`). The operator learns the token, from which the preimages do not follow; the LSP sees only the hashes.
- **The hashes are registered before the close.** The LSP takes each hash once, LSP-wide, and the hashes are public once the close is on chain: a stranger who registered them first could keep the bounty from being paid, though never take it. So the page registers the 8 hashes at the LSP for this wallet's receiver before it sends the close. That needs the seed signature; if it cannot be had then, or the LSP is down, the close still commits, and the hashes are registered when the bounty is asked for.
- **The operator walks the hashes.** It checks the token against the commitment, as before. Then it asks the LSP for the invoice on the next committed hash not yet tried, with its payer key, and pays only if the invoice, parsed on its own node, is on exactly that hash (and in the coin, to the LSP's node, with `ckb_hash`). A hash is used up once the LSP has issued an invoice on it (or says it is not an unused hash), and is never asked for or paid on again: a second payment on a hash whose preimage came out with the first could be settled by anyone who saw it. After all 8 were tried, the run's bounty can no longer be paid (410). A commitment with duplicate hashes, or the v1 form, earns nothing.
- **The page** refuses an operator answer on any hash that is not one of the run's 8. It keeps the preimages in the wallet's receiver records, so path A and path B find them after a reload, or at an older receiver of this wallet at the same LSP.
- **The LSP** (fiber-claim-cell `aaa4b13`): `lsp_async_request_invoice` with `payment_hash` is now allowed for a payer key the LSP knows (`LSP_PAYER_KEY_HASHES`), as well as the receiver's own token, still only on one of that receiver's registered, unused hashes. Anonymous callers still may not: they could burn a seller's chosen hash.

An invoice on a committed hash can be settled only with the player's preimage, by a claim on L1 or by the player's node. So no LSP, the operator's own or a third party's that specializes in routing and liquidity, can take a bounty, and nor can anyone on the path to `LSP_URL`. At worst the LSP refuses or stalls: the payment fails, returns to the operator, and is paid again on the next committed hash. R4-P6 is fixed, and the two rows on the LSP and the path to it are gone from [Known, not fixed](#known-not-fixed). `LSP_URL` still wants TLS, for another reason: the operator's payer key travels there as a bearer token.

Tests: [`operator/pinned.test.ts`](operator/pinned.test.ts), [`game/tests/pinned-bounty.test.ts`](game/tests/pinned-bounty.test.ts), and fiber-claim-cell's `lsp/test/adversarial2.test.ts` (a known payer key may choose an unused hash of the receiver; anonymous callers and unknown tokens may not). Now: 46 LSP tests pass (1 skipped, as before), 106 operator tests and 171 game unit tests. On testnet, `fiber-ui.cjs` (bounty paths B and A) now also checks that the paid hash is one of the 8 the close committed to, with witness 0 read from the chain: bounty path B 9/9 and path A 9/9, each paid on committed hash #0 (devlog part 16).

### What is still trusted

With the hashes pinned, nobody but the player can take a bounty. What a bounty still rests on:
1. **The operator.** The bounty is its own policy: whether and how much to pay. It cannot be made to pay, but it cannot pay someone else either: the hashes are the player's.
2. **The LSP's liveness.** It can refuse, delay, or let a payment expire. The operator's held payment ties up its channel liquidity until it fails (hours on path B). Each failed payment uses one of the 8 hashes, so an LSP that fails all 8 ends that run's bounty: no theft, but the bounty is lost. The remedy is another LSP, where the run's hashes must be registered, and could have been squatted.
3. **The LSP's fees**, capped by the page: 1%, a fixed fee of at most 1 CKB, at most 1 EMB per CKB for fronting the coin cell on path B (`game/src/chain/pinned.ts`).
4. **Privacy.** The LSP sees the player's lock (path B), the amounts and the timing.
5. **The player's own device and timing.** The run's secret is only on the device that recorded the run: clearing site data before the bounty is collected loses it. On path B the player must claim before the claim cell expires; unclaimed, it returns to the operator, which can pay again on the next hash.
6. **Hash squatting.** If the hashes could not be registered before the close, someone watching the chain could register them first at the LSP, and the bounty then cannot be paid there. Liveness only, no theft.
7. **Chain data.** The page reads one CKB RPC node, with no fallbacks. A lying node can make a claim fail or be retried, not steal: consensus checks the claim. The operator relies on its own CKB node to tell real results; run your own.
8. **Path A** uses the player's own Fiber node and channel, so Fiber's own channel security applies (watching the channel).
9. **The operator's payer key** at the LSP. Whoever learns it can use the room the LSP reserves for the operator's payments: a denial of service on bounties, not theft.

### Known, not fixed

| Item | Impact | Status |
| --- | --- | --- |
| **V5: a seller, or a duel side, under a lock anyone can unlock.** The offer lock's seller path, and the duel's checks of a side, trust an input of that lock to mean its owner signed. Under the anyone-can-pay lock, or omnilock in its anyone-can-pay mode, that is not true. | Such a seller would lose the card unpaid. Such a duel side can have its offer cancelled by anyone, who takes the stake, or its commit forged. | Not fixable in the scripts. The page refuses such wallets at connect, for every flow, and again when the account switches (`swap.anyoneCanUnlock`). The tests are kept as `#[ignore]` KNOWN in `adversarial.rs` and `adversarial2.rs`, with the real anyone-can-pay binary. |
| **R3-V1: the commission is the player's choice.** Many run cells opened in one transaction show every commission; the player plays the best and abandons the rest. | The 70/25/5 split does not hold for such a player. | Scripts not changed. A fix, an entry fee or a forfeited deposit per run, is a change to `embers-run`, and a redeploy of it changes every card and shard type hash on testnet again. |
| **R3-V3: the pick within a lower tier.** With Debt, free Reorders change the state hash, which picks the lower-tier card. | The player chooses which card of the same tier. | Low. Scripts not changed, for the same reason; a fix would derive the pick from the seed only. |
| **The LSP registers a receiver on the caller's word.** Anyone can register a receiver under someone else's lock, with their own node. | A payment meant for that lock can go down path A to the stranger's node. | The operator no longer relies on it: a bounty needs the token the run's close committed to. A sale's invoice is asked for by the seller's page with its own token. |
| **Anonymous CKB payments still get path B.** The coin limits of R3-P4 apply to UDT payments. | The LSP fronts claim cells for anonymous CKB payments, 1:1 in the same unit. | Bounded by the exposure limits (`LSP_MAX_EXPOSURE_*`), and since round 4 by a cap of their own (`LSP_MAX_ANON_EXPOSURE_CKB`, default 10% of the total). |
| **Strangers share the exposure that is not reserved.** Payments without a payer key (anonymous, or with a receiver's own token, which anyone gets by registering) share what is left of `LSP_MAX_EXPOSURE_CKB` after the payer keys' reserved share (R4-P4). | One party with many receivers and several channels can make other strangers' path-B payments, sellers' sales included, wait and be returned. The operator's bounties keep their share. | Accepted. The per-receiver and per-peer limits bound one party. |
| **A SENT bounty the operator's node has never heard of.** | A request for it gets 409, and it is not paid again by itself. | Accepted: it is not retried automatically, since the node did start a payment for it. SENDING records (a `pay()` error included, R5-P2), and payments the node reports, are settled by themselves. |
| **A payment the node queues late.** A `pay()` call that timed out leaves the bounty SENDING; after 10 minutes, a payment the same node does not know is taken as never sent (R5-P2). | If the node queues the payment later than that, the bounty can be paid twice. | Accepted. |
| **Records from before round 5 have no node key** (R5-P5). | They are taken as the current node's. After a switch of node, "unknown" on such a record can read as "never sent". | Accepted. |
| **A farmer can still fill the payer-key share.** One party with many paid runs on many locks can fill the LSP's share for the operator's payer key. | Other players' path-B bounties wait, and some come back. A returned bounty can be asked for again (R5-G1), and the operator pays it again (R5-P3). | Bounded: at most 2 unsettled bounties and 5 in any 24 hours per player, and at most 5 such claim cells per receiver lock (R5-P3). |
| **At most 8 payments per run's bounty, and hash squatting.** The close commits to 8 payment hashes, and the operator pays at most once on each. If the page could not register them at the LSP before the close (the seed signature declined, the LSP down), someone watching the chain could register them there first. | An LSP that refuses or lets all 8 payments fail ends that run's bounty (410). A stranger who registered the hashes first keeps the bounty from being paid at that LSP. Nobody can take it: both are liveness only. | Accepted. Retries are still 3 at once, then one an hour. The page registers the hashes before it sends the close whenever it can. The operator can switch LSP; a run's hashes must then be registered at the new one ([What is still trusted](#what-is-still-trusted)). |
| **A claim-cell transaction refused for good while its inputs are live.** | The LSP sends it again each tick and never gives it up: the payment stays pending, and its exposure held. | Accepted: giving a transaction up on a node's answer is what made a second claim cell possible (R3-P1, R4-P2). Only an input spent elsewhere, committed and buried, gives it up. |
| **Per-address limits behind a proxy.** The operator's take limit and the LSP's registration limit count by socket address. | Behind a reverse proxy, all clients share one address and one limit. | Accepted. |
| **A seller's page with no Fiber node of its own cannot parse the LSP's invoice.** | It cannot check the invoice's amount and coin before locking. | The hash check still applies, and the board and the buyer's page check the invoice. An underpaid invoice is caught: the preimage is revealed only for the full price in the coin. Trades started on another device show as "error". |

R3-V2, mint cells cycled by anyone, was fixed after round 5 by redeploying `embers-mint`: a mint-cell spend with nothing owed is refused (error 37). See [above](#after-round-5-r3-v2-fixed).

Listing squatting, known after round 1, is gone: the board follows the chain, and nobody posts a listing.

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

**Third-party binaries.** `contracts/tests/deps/` holds the xUDT and async-claim-lock binaries, fetched from testnet; their data hashes match the deployed code cells. It also holds the anyone-can-pay lock, from the test data of the `ckb-sdk` crate, for the adversarial tests. See [deps/README](contracts/tests/deps/README.md).
