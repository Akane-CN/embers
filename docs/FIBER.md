English | [中文](FIBER.zh-CN.md)

# Fiber: bounties, card trades and the shop

A run recorded on chain earns two rewards:
- **The Ledger card or shards** are minted on L1 by the keyless mint lock, as before.
- **A bounty** is paid over [Fiber](https://github.com/nervosnetwork/fiber) by the game's operator, in the operator's own game coin, EMB (余烬币).

**All money is EMB, never CKB.** Bounties, card prices and cosmetics are in EMB. CKB pays only for state on L1 (cells and fees). So a player needs no CKB to be paid. The first testnet runs below paid in CKB, before this rule.

The bounty reaches every player:
- **With a Fiber node and a channel to the LSP:** in seconds, over the channel.
- **Without one:** on L1. This includes players with no node, no channel or no CKB at all.
- **Unclaimed:** it returns to the operator.

Players can also trade Ledger cards for EMB. A listed card waits on L1 in an offer cell, and the buyer pays with EMB wherever it is: on L1 in one transaction, or over Fiber from their channel. Either way the card and the payment move together or not at all ([Card trades](#card-trades-buy-on-l1-or-over-fiber)). The operator's shop buys cards back and sells them again, and sells cosmetics that change looks only; its offers too can be bought on L1 or over Fiber ([The operator's shop](#the-operators-shop), [Cosmetics](#cosmetics)). Duels stay on L1, where the chain referees them ([why](#why-duels-and-ledger-cards-stay-on-l1)).

**Videos.** The films that play in the browser are on the site: [the short, the explainer and the technical walkthrough](https://akane-cn.github.io/embers/#films), with being paid over a channel and buying over Fiber recorded in them. The earlier recordings below (files to download) have Chinese and English captions.

| Video | Length | What it shows |
| --- | --- | --- |
| [Bounties, operation](../reports/demo/embers-fiber-demo.mp4) | 3 min 30 s | The real page on testnet, all three endings (paid in CKB, before EMB) |
| [Bounties, how it works](../reports/demo/embers-fiber-explainer.mp4) | 1 min 55 s | An animation of the protocol |
| [Bounty in EMB](../reports/demo/embers-coin-demo.mp4) | about 1 min | A bounty in the game coin, claimed on L1 by a player with no node |
| [Card trade, operation](../reports/demo/embers-trade-demo.mp4) | 1 min | Two real pages on testnet: a seller with no node, a buyer paying EMB from their node |
| [Card trade, how it works](../reports/demo/embers-trade-explainer.mp4) | 1 min 10 s | An animation of the atomic swap |

## Who runs what

| Part | Who | What it is |
| --- | --- | --- |
| The game | static site (GitHub Pages) | Unchanged. It calls the operator API for bounties and the market board |
| Operator API | the game's operator | [operator/](../operator/): checks a result on chain, then pays from the operator's node; the market board |
| The shop | the game's operator | [operator/shop.ts](../operator/shop.ts): buys cards back and resells them, sells cosmetics, all through offer cells, with its own L1 wallet; [operator/shopfiber.ts](../operator/shopfiber.ts) sells them over Fiber too |
| Operator Fiber node | the game's operator | Pays bounties; has a channel to the LSP |
| LSP | a liquidity provider; on testnet the operator hosts it ([below](#deployment-shape-an-independent-lsp)) | An always-online Fiber node running the [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) LSP module (RFC 0001: async receive) |
| Player | browser + wallet; a Fiber node is optional (for bounties over a channel, and to buy over Fiber) | Holds the preimages; claims on L1 or receives over a channel; buys with EMB on L1 or over Fiber |

### Deployment shape: an independent LSP

In production the LSP is not the game's. It is a liquidity provider: an always-online Fiber node with channels and liquidity towards many payers and receivers, which also fronts claim cells on L1 for receivers that have no node. A game's operator runs only its own parts (the operator API, the shop, its Fiber node) and keeps a channel to the provider. That is where Fiber earns its place:
- **The operator does no L1 work for payouts.** One channel pays any player. The provider builds the claim cells, fronts their capacity, watches the chain and takes the refunds.
- **Neither side trusts the other.** The operator pays only an invoice on a hash the run's close committed to, and the payment settles only when the player's preimage is revealed. So the operator pays the provider only for a bounty the player actually received, and the provider can delay or refuse a bounty but never take it ([What you are trusting](#what-you-are-trusting)).
- **One provider serves many games and merchants.** A player with any Fiber wallet connected to it is paid over path A, in seconds and with nothing on L1, without any change on the operator's side.

**On testnet the operator hosts the LSP** on the same server (the `lsp` container in [deploy/](../deploy/README.md)), running the open-source fiber-claim-cell module. The protocol and its guarantees are the same as with an independent provider: the operator pays only on a hash the player committed, and the LSP can delay a bounty but never take it. Any Fiber node operator can run the module with this repository's deploy kit.

Moving to a provider:
- `LSP_URL` and `LSP_PUBLIC_URL` name the provider's API, and the operator's node opens its EMB channel to the provider's node. ([deploy/run.mts](../deploy/run.mts) dials only the LSP container beside it today; dialing a provider's node needs its P2P address as a setting, not written yet.)
- The provider registers the operator's payer key (`LSP_PAYER_KEY_HASHES`), whitelists EMB (`udt_whitelist`) and runs the module's `lsp_async_*` API with xUDT claim cells.
- Fees: the module prices fronting in the coin (`LSP_COIN_PER_CKB`). With an independent provider, the planned next step is to pay its fees in CKB, or to pay bounties in a liquid asset such as a stablecoin.
- The `lsp` container and its data (`/srv/embers/lsp`) leave the deployment.

## The flow

1. **Register (once per wallet).**
   - The wallet signs one message. From that signature, the page derives a pool of preimages `r` that never leave the player.
   - The page gives their hashes `H` to the LSP, with the player's L1 lock.
   - It also gives the player's Fiber node, if the page can reach one.
2. **Record a run.** `embers-run` replays the tape on chain, and the result cell names the player's lock.
   - The close transaction also commits to the run's bounty. The page draws a random **bounty secret** for the run and keeps it in the run's record (saved before the close is sent). From it come a **token**, which the operator will be shown, and 8 preimages, whose hashes are the only payment hashes the bounty can be paid on (`bountyKeys` in [game/src/chain/fiber.ts](../game/src/chain/fiber.ts)). The operator cannot work out the preimages from the token, and the LSP sees only the hashes. The page puts `"embers-bounty/v2" ‖ sha256(token) ‖ h_0 ‖ … ‖ h_7` (304 bytes) in the `output_type` of the witness of the wallet's own first input, which the player's signature covers.
   - Before it sends the close, the page registers the 8 hashes at the LSP for this wallet's receiver. The LSP takes each hash once, and the hashes are public once the close is on chain: a stranger who registered them first could keep the bounty from being paid, though never take it. If they cannot be registered then (the seed signature declined, the LSP down), the close still commits, and the page registers them when it asks for the bounty.
   - The secret is also kept under its own key (`embers.bountyToken.<openTx>`) until the bounty arrives, and Record makes one close per run. If the run cell is already spent when Record is pressed (a close that committed while the page was closed), the page finds that close on chain and adopts it; nothing is signed.
   - Anyone may send the keyless claim of the result cell. If the result cell is gone and its close is committed, the page records the result as claimed, whoever sent the claim: the result lock lets a spend only pay the player.
3. **Ask for the bounty.**
   - The page sends `POST /api/bounty` with the result's out point, its receiver id, its `auth_hash` and the run's `bounty_token`.
   - The operator reads the result cell back from the chain. It checks that the output's type is `embers-run` and waits for 3 confirmations.
   - It pays only if the sha256 of `bounty_token` equals the commitment in the close transaction (`bountyCommitOf` and `parseBountyCommit` in [operator/verify.ts](../operator/verify.ts)). A commitment with duplicate hashes, or the old v1 form, earns nothing. Only the player can have put it there. A receiver id alone proves nothing: anyone can register a receiver at the LSP under someone else's lock.
   - It recomputes `receiver_id = sha256(player lock hash ‖ auth_hash)`, so the receiver is one registered under the lock that played the run.
   - It asks the LSP, with its payer key, for a hold invoice on the next hash the close committed to that it has not tried yet (`payment_hash`). The LSP does not choose the bounty's hash. The operator reads the invoice on its own node before paying: payable to the LSP's node, for the bounty, in the coin, with hash algorithm `ckb_hash`, on exactly that hash, which must also be the hash the LSP names.
   - A hash is used up once the LSP has issued an invoice on it, or says it is not an unused hash of the receiver; any other refusal leaves it for the next try. A used hash is never asked for or paid on again (`hashesTried` in the bounty record): once a payment's preimage is out, a second payment on that hash could be settled by anyone who saw it. After all 8 were tried, the run's bounty can no longer be paid (410).
   - The page, for its part, refuses an operator answer on any hash that is not one of the run's 8.
   - Each result is paid once. A bounty counts as paid only when the operator's node reports the payment succeeded; a payment that failed is made again on the next committed hash ([A bounty's states](#a-bountys-states)).
4. **The LSP holds the payment.** Without `r`, nobody can settle it.
   - **Path A.** The player's node is reachable.
     - The page asks it for an invoice with the same `H`, and the LSP forwards the payment over their channel.
     - The node settles with `r`, `r` flows back to the operator, and the payment completes.
     - On testnet this took about 6 seconds.
   - **Path B.** There is no node, or the player is offline.
     - The LSP locks the bounty, less its fee, in a claim cell (`async-claim-lock`) that can only pay the player's lock, or return to the LSP after expiry.
     - The page reads the cell back from the chain before trusting it.
     - **Claim** spends only that cell and pays its fee from it: no signature, and no CKB of the player's own.
     - The claim reveals `r` on chain; the LSP reads it and settles with the operator.
   - **Unclaimed.** The LSP takes the expired cell back, then cancels the held payment, and it returns to the operator's node.
     - The page stops offering the claim close to expiry, so it never races the refund.

```mermaid
flowchart LR
    O["Operator node"] -- "hold invoice for H" --> L["LSP holds it"]
    L -- "player's node online (A)" --> N["player's channel"]
    L -- "no node / offline (B)" --> C["claim cell on L1"]
    C -- "claim with r, no signature" --> P["player's L1 address"]
    C -- "expiry" --> R["back to the LSP; payment cancelled → operator"]
```

### A bounty's states

`send_payment` returns once the operator's node has started the payment. The payment can still fail after that: no route, or the LSP returns it when its claim window closes or its limits are full. So the operator keeps each bounty in one of four states ([operator/store.ts](../operator/store.ts)):
- **SENDING**: reserved; the invoice is being asked for or paid. A `pay()` call that failed also leaves the bounty here, on its payment hash: a timeout does not show that the node did not take the payment.
- **SENT**: the node started the payment.
- **PAID**: the node reports it succeeded. Final.
- **FAILED**: it never started, or the node says it failed. The player's page may ask again.

Each record also stores the key of the operator's node that paid it.

A request for an unsettled bounty, `GET /api/bounty`, and a background check every 60 s first ask the node (`reconcileBounty` in [operator/server.ts](../operator/server.ts)):
- "Success" → PAID.
- "Failed" → FAILED, and the bounty is paid again on the next committed hash.
- Still in flight → SENT, and a request gets 409.
- SENDING, and unknown to the node after 10 minutes (the process stopped before paying, or `pay()` never reached the node) → FAILED, paid again. Only the node that paid can say so: a record paid from another node (the operator switched nodes) is left for manual review (409).

Retries and caps:
- The first 3 payments of a result may follow each other at once (`bountyFreeAttempts`). After that, one new payment an hour (`bountyRetryIntervalMs`). There is no limit in time, since a failure is often not the player's (the LSP's limits full, no route), but a run's bounty has at most 8 payments, one per committed hash. After all 8 were tried, a request gets 410.
- At most 5 bounties per player in any 24 hours (rolling), counting those paid and those that may still be on their way. A payment that never started, or that the node says failed, does not count.
- At most 2 of a player's bounties unsettled at once (`maxInFlightBountiesPerPlayer`).
- A SENT record the node has never heard of stays at 409: it is not paid again by itself.

**The node, not a cache.** Whether a transaction is on chain is read from the node itself (`transactionFromNode` in [operator/verify.ts](../operator/verify.ts)). ccc's `getTransaction` answers from its cache once a transaction was sent or seen, so a close that a reorg took out would still read as committed. The operator checks results this way, the board its locks and sales, and the shop its own transactions. The LSP does the same for claim cells and refunds.

**On the page.** Each run keeps a list of its bounty's payments, merged across tabs; the last is the current one. When the current one came back to the operator (unclaimed in time, or no route), the Fiber screen shows a button, **ask for it again**. The page never asks by itself. The operator pays again on the next committed hash, and the payment is added to the list. The run is done once any of its payments arrived.

"Arrived" rests only on this device's own evidence. On path A, the player's node reports its own invoice for the hash Paid. On path B, this page's own claim transaction is committed. If the LSP says a payment was settled or claimed and nothing here confirms it, the page shows it as unconfirmed, and keeps the run's secret.

## On testnet

All with real Fiber nodes (fnn v0.10.1, operator → LSP → player node) against CKB testnet, through the real game page. Records: [reports/fiber-bounties.json](../reports/fiber-bounties.json).

These first runs paid in CKB, before EMB became the only currency:

| Ending | What happened | Checks |
| --- | --- | --- |
| A: over the channel | 300 CKB bounty for a cleared run ([result](https://testnet.explorer.nervos.org/transaction/0x8b820755aa37c5e1bb9429d9bd52ac032714b29141e526dce1b7b51951587fe7)). Forwarded 6 s after the payment; the player's channel grew by 299.7 CKB | 8/8 |
| B: claimed on L1 | 300 CKB ([result](https://testnet.explorer.nervos.org/transaction/0xae87bb4b5102699afc7a7b3e1ef24b44df5c169aa8c3c582d6fd27fd0956e901)) → [claim cell](https://testnet.explorer.nervos.org/transaction/0x004f68dc543dd4921221a4a1ad9437fbdbf634500949fa6b337804cc8f711ba2) → [claim](https://testnet.explorer.nervos.org/transaction/0x56c064e0f0bb78cfd045b176f71f890d2b2bdb28af776985074a26de98429ce0): one input, one output of 298.7 CKB to the player, no signature. The operator's payment then succeeded | 8/8 |
| C: unclaimed | 200 CKB → [claim cell](https://testnet.explorer.nervos.org/transaction/0x6835cfa9ed1d79e6c79945a7129803cd703974159a6c810f4472bd2797a367a6) → [refund](https://testnet.explorer.nervos.org/transaction/0x0756ed42de1a0995119da78f14345fa159a1f154aa5b3d6798b42a6305c4e3a9). The operator's payment failed cleanly and its channel balance was exactly as before. (Claim window shortened to 150 s with the LSP module's test-only switch) | 6/6 |

In the game coin, and card trades (records: [fiber-bounty-coin-A](../reports/fiber-bounty-coin-A.json), [fiber-bounty-coin-B](../reports/fiber-bounty-coin-B.json), [fiber-swap-coin](../reports/fiber-swap-coin.json), [fiber-swap](../reports/fiber-swap.json)):

| What | What happened | Checks |
| --- | --- | --- |
| Bounty in EMB, path A | 600 EMB ([result](https://testnet.explorer.nervos.org/transaction/0x74959dce85d387b0542d017eddfb2e169b7dfaa0f705ac5f44e5cddb3121b6f5)): 599.4 EMB in the player's EMB channel 3 s after the payment | 8/8 |
| Bounty in EMB, path B | 1,000 EMB ([result](https://testnet.explorer.nervos.org/transaction/0xafa518e67948c3a0c882b85fcb81bfaf8dd9cd2313ca9fe673023bb3b562af59)) → [claim cell](https://testnet.explorer.nervos.org/transaction/0x1274274e1aaa83e91936a144cfd58ad862754f6e222b2b5d13a864d2673438df) → [claim](https://testnet.explorer.nervos.org/transaction/0xc5cc1cb1a1bcc39dcf409905ebb2b1712148446b29697d4573ff174fb0ab4396): 856 EMB in a 142 CKB cell for the player, 69 CKB back to the LSP, no signature | 8/8 |
| Card trade for EMB | L4 for 250 EMB (the one in the video; an earlier L1 trade for 250 EMB also passed 9/9): [card locked](https://testnet.explorer.nervos.org/transaction/0x9385758d710c5eef2a3603bdb0328966f3acdef4c2880db8b305e90a214c222e) → buyer paid over Fiber → seller [collected on L1](https://testnet.explorer.nervos.org/transaction/0x4002df28881071ed4099c5fa84ae2d2714ee2ec44affa0da7a18feed0f6a9a43) → buyer [claimed the card](https://testnet.explorer.nervos.org/transaction/0x908a91973095576e2b729f2ba395b91f8296cefed98f9f22c82c77264ed04310) with the preimage, no signature | 9/9 |
| Card trades for CKB | Three more trades (L4, L2, L1), each locked, paid, collected and claimed; e.g. [lock](https://testnet.explorer.nervos.org/transaction/0xdb35e98046d537c09b005fd14b875daedf8bf04041caea575b626555e75fcb33) → [claim](https://testnet.explorer.nervos.org/transaction/0xec4272df198b6499bfe239f25619d5569e413d8d0ccd35f66177f7b5323034aa) | 8/9 (a page logged a 404 for a resource; the trade itself passed every check) |

Offers on L1, the shop and cosmetics, through the real pages, on the offer lock before the redeploy of 2026-12-13 (records: [market-l1](../reports/market-l1.json), [market-fiber](../reports/market-fiber.json), [shop](../reports/shop.json), [cosmetics](../reports/cosmetics.json)):

| What | What happened | Checks |
| --- | --- | --- |
| Bought with EMB on L1 | An L1 card listed at 250 EMB in an [offer cell](https://testnet.explorer.nervos.org/transaction/0xe8139c19ee1917e8b525d9f7f976064ce208676163116f2ee9a9b9a04588c520) (292 CKB), [bought in one transaction](https://testnet.explorer.nervos.org/transaction/0x6cde4de04a5f2d5a2949aae71150730b0d64229647a7d05abb0b7e5a0e145306): the seller signed nothing for the sale, the buyer once. A second listing ([offer cell](https://testnet.explorer.nervos.org/transaction/0x0cb8ec609dba8453612e914bb9e5e71894cc1447b211a8c00d0da94d951aeee3)) was withdrawn. The seller's L1 cards went 3 → 2, the buyer's 0 → 1 | 6/6 |
| Bought over Fiber | An L2 at 250 EMB in an [offer cell](https://testnet.explorer.nervos.org/transaction/0x41994474dd07a624ade6251b36d14c49a3bd56a91bdeec7b3e2a1b58d29bc86c) → the seller's page [moved it into the claim lock](https://testnet.explorer.nervos.org/transaction/0x20675f64d90b858a42b493b177bc37e3fb43b94778cb0cfd34ea72bd2dab4d1c) for the buyer → the buyer paid over Fiber and [claimed it with the preimage](https://testnet.explorer.nervos.org/transaction/0x40d73285d8b7112887c1e5712fef553aef8013f2d17fa5b9d0eddcd9e06ccdd8) | 5/5 |
| The shop and a cosmetic | The shop showed on the board with its prices. The player listed an L4 at the buy-back price and the shop [bought it on L1 at 400 EMB](https://testnet.explorer.nervos.org/transaction/0xc67dd2a978cbaae731c01f772ff2a3b1443835e27534c9ac8bde3266775f150c), then listed it again at 600 EMB. The player bought Cold flame on L1; it showed in the wallet, was equipped, and a practice run showed it. No page errors. The 8 cosmetics were [minted](https://testnet.explorer.nervos.org/transaction/0x4546c2ca7fb9070c3c6af6300c6ba0fc11f91df188bda0b4ca31a744c8e51e6c) to the shop's wallet beforehand | 7/7 |

The shop selling over Fiber, through the test build of the 4.6 page with a JoyID wallet, against a local operator, LSP and three Fiber nodes on testnet (`scripts/fiber/env.mts` with `SHOP=1`), 2026-12-17:

| What | What happened | Time |
| --- | --- | --- |
| A card, path A | The shop's Star Shard at 300 EMB, **Over Fiber** in Relics: the shop [locked it for the buyer](https://testnet.explorer.nervos.org/transaction/0xc9692b201b23a535c3e3645d6de83fcdcae53f45ee345212e7e6cf54e079c940), the page paid from the player's node, the LSP handed the payment to the operator's node, which took 299.7 EMB into its channel; the page claimed the card and showed "The card is yours" | 75 s from the take to the card |
| A card set, path A | Garden Court at 480 EMB, **Pay over Fiber** in the atelier: [locked](https://testnet.explorer.nervos.org/transaction/0x694291011ca19b46b787395649ec8708598399cb4ffbd786a316daca459138b7), paid, collected over the operator's channel, claimed; the atelier equipped the set | under a minute |
| A card, path B | With `SHOP_FIBER_ON_NODE=0`: [locked](https://testnet.explorer.nervos.org/transaction/0xd331e60bdf8246a39eeabb64cacc45c12c4aa9c8ec53accb54bc6659e9b9f0b3), paid, the LSP put up a [claim cell](https://testnet.explorer.nervos.org/transaction/0x7beba4c86eba1e9975e44528ec72b54a82e851d81de1aee44c45b32318ca29ba), the shop [claimed it](https://testnet.explorer.nervos.org/transaction/0xf9a4457117d6828ac06fc14117296a28948d394c34d2603d261dbbf92351e7dc), which revealed the preimage; the page claimed the card | 2.5 min |

Each bounty ending in CKB ran twice: once as a test, once for the video. The operator's own logic has 115 unit tests (`npm run test:operator`). Five cover bounties: decoding a real result cell, the table, one payment per result to the player who played it, confirmations and the daily cap, and retry after a failed payment. Ten cover the board: a listing is the offer cell on chain, the scan finds cells nobody posted, one cell is one listing, non-standard terms are not listed, an L1 purchase is recorded only if it paid the seller in full, a withdrawn cell is closed by the sweep, the cancel route answers 410, and the board reloads from its file. Seven cover the shop's sales over Fiber: the lock and the board's acceptance, collection over the operator's node, a wrong amount or coin, the refund at expiry and none once paid, a restart, a foreign invoice and an oversized buyer, and registering for L1 only. The rest are attacks on the API, the board, the shop and bounties, from five rounds ([SECURITY.md](../SECURITY.md#adversarial-testing-2026-12-13)).

## The bounty table

The operator's own policy, in [operator/bounty.ts](../operator/bounty.ts), in EMB:

| Run | EMB |
| --- | --- |
| Cleared | 1,000 |
| Not cleared | 300, plus 150 per Night passed |
| Abandoned, or no fight passed | none |
| Per player | at most 5 in any 24 hours, and 2 unsettled at once |

The LSP keeps its fee:
- Path A: 0.1%.
- Path B: 1 EMB plus 0.1%, which covers the claim transaction, and the CKB of the player's coin cell, which the LSP fronts, at `LSP_COIN_PER_CKB` (1 EMB per CKB by default): 142 EMB for a 20-byte lock such as secp256k1, 144 for a JoyID wallet, whose lock args are 22 bytes. That cell and its CKB are the player's to keep.

The page does not take the LSP's word for these terms. It caps them, whatever the LSP says ([game/src/chain/pinned.ts](../game/src/chain/pinned.ts)): at most 1%, a fixed fee of at most 1 CKB, and a rate of at most 1 EMB per CKB for the fixed fee and the fronted coin cell. It accepts a bounty only in the pinned game coin, and only for exactly the amount the operator said it sent.

## The game coin (EMB)

EMB is an xUDT the operator issues ([mint](https://testnet.explorer.nervos.org/transaction/0x6953024046982d03d9b1fd08f856014f612fce1ee213cd3282221db7e0212cba)); only the operator's issuer key can mint it. Bounties and card prices are in EMB, and the operator service refuses to start without it:
- **It has no CKB value.** A bot farming bounties gets EMB, not the operator's CKB, and the operator decides how much EMB exists.
- **It moves over Fiber like CKB.** Every node whitelists it (`udt_whitelist` in the node config), and EMB channels run operator → LSP → player beside the CKB ones.
- **Path A costs nothing on L1.** The bounty lands in the player's EMB channel.
- **Path B fronts the coin cell.** On L1 a coin cell needs 142 CKB of capacity (144 for a JoyID wallet), and a player with no CKB cannot provide it. The LSP fronts it and takes it back in EMB at a quoted rate (`LSP_COIN_PER_CKB`, 1 EMB per CKB here), as RFC 0001 describes for stablecoins. A 1,000 EMB bounty reached the player as 856 EMB in a 142 CKB cell: 142 EMB for the cell, 1 EMB base fee, 0.1% (that test wallet used a secp256k1 key). On the live site with a JoyID wallet, 300 EMB arrived as 154.7 EMB in a 144 CKB cell, and 600 EMB as 454.4 EMB. The cell's CKB is the player's, not a loss, but it weighs on the smallest bounties: the page shows it beside the EMB ("154.7 EMB (in a 144 CKB cell)"); that CKB is the capacity of the cell holding the EMB, so a wallet that counts only free CKB shows no change, and a player with a node avoids it on path A (0.1%).

What EMB does not change: the 142 CKB are real capacity. They come from the LSP's L1 wallet and end up in the player's cell, and charging them in EMB only prices them. The player provides no CKB. The leak is bounded the same way as before: a bounty needs a real run recorded on chain, at most 5 per player in any 24 hours. The LSP fronts a coin cell only for the operator's bounties and for sellers' own sales (below). Paying over channels (path A) avoids it entirely.

This needed xUDT support in the LSP module. It was written on a branch of fiber-claim-cell and merged into its [`main`](https://github.com/Akane-CN/fiber-claim-cell) (`07801d9`). Embers now pins commit `aaa4b13`, which also has the limits below (added in `762fb68`, `b807cd5`, `1ed100a`, `c0c02a9` and `9809560`, after each round of adversarial testing), and lets the operator's payer key choose a bounty's hash (`aaa4b13`). It adds:
- hold invoices in a configured UDT;
- path A forwarding only to an invoice in the same UDT;
- xUDT claim cells with fronting, and their refunds;
- receiver-side checks for UDT claim cells;
- `lsp_async_payment_owner`: anyone can ask which L1 lock a payment hash belongs to, and under which hash algorithm, so that a payer handed an invoice by a third party can check whose preimage settles it. It answers only for hashes that back an invoice the LSP issued, and returns `lock`, `lockHash` and `hashAlgorithm`, not the receiver id: whoever saw an invoice could otherwise ask for invoices in the receiver's name and use up its hashes;
- `payment_hash` on `lsp_async_request_invoice`: with the receiver's own token, or a payer key the LSP knows (`LSP_PAYER_KEY_HASHES`), the invoice is made on that hash, which must be one of the receiver's registered, unused hashes. The page uses it to put each sale on a hash of its own, and the operator to put each bounty on a hash the run's close committed to. Anonymous callers may not: they could burn a seller's chosen hash.

**The LSP's limits**, so that a stranger cannot use up what a receiver needs, or the LSP's CKB:
- **Invoices.** A receiver has 32 open invoices. Requests with the receiver's own token, or with a payer key the LSP knows (`LSP_PAYER_KEY_HASHES`; the operator sends `EMBERS_LSP_PAYER_KEY`), may use all of them. Anonymous requests share 4 per receiver (`LSP_ANON_INVOICES`), which expire in 10 minutes (`LSP_ANON_EXPIRY_SECONDS`), and get at most 16 per receiver in 24 hours. The page sends its own token when it asks for a sale's invoice.
- **Failed requests.** Amount and description are checked before the node is asked. If the node refuses, the hash is kept as a FAILED record, which counts against the anonymous cap; FAILED payments are pruned after 30 days.
- **Registrations.** At most 50,000 receivers (`LSP_MAX_RECEIVERS`), and 30 registrations per client address per hour (`LSP_REGISTRATIONS_PER_HOUR`). A registration's lock args are at most 64 bytes and its wake endpoint at most 256 characters. The LSP takes the lock on the caller's word, so the operator does not rely on it (step 3 above).
- **Idle receivers.** A receiver with no payment in progress and no activity (registration, `add_hashes`, an authenticated call, a payment) for 90 days is dropped. Its used hashes are kept as tombstones: they stay single use, and a returning receiver that registers again skips them.
- **Fronting.** On path B in the coin, the LSP fronts the receiver's coin cell in CKB and is repaid in the coin at `LSP_COIN_PER_CKB` (default 1 coin per CKB). That is the LSP selling CKB for the coin, so it does it only for invoices asked for with a payer key (the operator's bounties) or the receiver's own token (a seller's sale). An anonymous coin invoice to a receiver with no Fiber node is refused, and an anonymous coin payment never gets a fronted cell. A fronted cell is at most 300 CKB (`maxFrontedCapacity`). Anonymous CKB payments still get path B, 1:1 in the same unit, within a share of their own (below).
- **Exposure.** The CKB out in claim cells at once is bounded: `LSP_MAX_EXPOSURE_CKB` (50,000), `LSP_MAX_EXPOSURE_PER_RECEIVER_CKB` (2,000) and `LSP_MAX_EXPOSURE_PER_PEER_CKB` (25,000, for payments that came in through one channel peer). Over a limit, a payment waits for room, and goes back to its payer if none appears before its claim window closes.
  - Anonymous payments (no token) may hold at most `LSP_MAX_ANON_EXPOSURE_CKB` (default 10% of the total).
  - Payments with a payer key (the operator's bounties) have a reserved share, `LSP_PAYER_RESERVED_EXPOSURE_CKB` (default half of the total, when payer keys are set). Payments without one, anonymous or with a receiver's own token (anyone gets one by registering a receiver), cannot use it. So strangers cannot fill what bounties need, but they share the rest among themselves, and can make sellers' path-B sales wait.
  - The per-peer limit is counted apart for payments with a payer key and for the rest.
  - Payments with a payer key to one receiver lock may hold at most 5 claim cells at once (`maxPayerKeyCellsPerLock`), so that one bounty farmer cannot fill the payer keys' share.
- **One claim cell per payment.** A pending claim-cell transaction the node does not know is sent again. A refusal when it is sent drops nothing, even one that names an input the node cannot resolve: the RPC may have taken it and lost its answer, or the answer may come from a node that is behind. It is given up, and another built, only when another transaction is shown spending one of its inputs with at least 6 confirmations (`abandonConfirmations`), seen twice at least a minute apart. Only then are that input and the abandoned transaction's outputs marked unusable in the client's cache. The search reads each input's history from the block that made it, and goes on where it stopped, so a long history cannot hide a spend. A node that is behind answers "unknown", which is never taken as spent. The LSP's chain client has no fallbacks (`fallbacks: []`), so no other node's answer is mixed in. These decisions read the node itself, not ccc's cache (`transactionFromNode`): through the cache, a transaction the LSP had sent never read as unknown, so a dropped one was neither sent again nor given up (fixed in `9809560`). A transaction refused for good while its inputs are live is sent again each tick and never given up ([SECURITY.md](../SECURITY.md#known-not-fixed)).

## Card trades: buy on L1 or over Fiber

A Ledger card can be sold for EMB. A player's EMB may be in either of two places: in a Fiber channel (bounties paid over path A), or on L1 (bounties claimed on path B, or the money from a sale). Nobody should have to open or close a channel to buy, so every listing can be bought both ways. Neither side has to trust the other, or the operator.

**List.** The seller's page locks the card on L1 in an **offer cell**, under the [`embers-offer`](../contracts/README.md#card-offers-on-l1) lock, whose args name the seller, the coin and the price. One signature from the seller. The offer cell holds about 292 CKB: the card's own token cell (142 CKB) plus a 150 CKB allowance. The operator's board finds the cell on chain by itself; the page only asks it to index the cell at once. Nobody else can list the seller's offer for them, and no secret is involved.

**Buy with EMB on L1.** One transaction, one signature from the buyer. The seller need not be online.
- In: the offer cell and the buyer's EMB cells.
- Out: the card to the buyer; the price in EMB to the seller, in a 142 CKB cell; EMB change back to the buyer.
- The rest of the offer cell's CKB, less the fee, stays in the buyer's card cell. So a buyer who holds only EMB cells and no spare CKB can still buy.
- The buyer's page reads the offer cell back from the chain and checks the seller, the coin, the price and the card before signing.

**Buy over Fiber.** For a buyer whose EMB is in a channel, from the buyer's own node. The steps are those of the earlier swap, except that the card comes out of the offer cell:

1. **Take.** The buyer takes the offer on the board. The page first reads the offer cell on chain and records the terms on this device (below). The board lets one buyer lock hold one open take, and one client address make 3 takes per 15 minutes. The shop's offers can be taken too; the shop locks them by itself ([The shop sells over Fiber](#the-shop-sells-over-fiber)).
2. **Lock.** The seller's market screen shows the taken offer with a button, **Lock for buyer · \<price\> EMB**. Nothing happens until the seller clicks it. The page then draws a random preimage r for this sale and keeps it in the sale's record on this device, so only the seller holds it. It registers its hash H with the LSP and asks for an invoice of the price on that hash (`payment_hash`, with the seller's own token). A seller with a Fiber node also parses the invoice there (hash, amount, coin, hash algorithm `ckb_hash`). The page then spends the offer cell, with one of the seller's own inputs to release it, and locks the card in an async-claim-lock cell under `ckb_hash`: with r it can only go to this buyer's lock, after 48 hours only back to the seller, and neither needs a signature. One more signature from the seller; the offer cell's spare CKB comes back to the seller. The page reports the lock and the invoice to the board, which checks both (below).
3. **Check, then pay.** The buyer's page reads the lock cell back from the chain and checks every term against its own record: the card, the buyer, H, the refund to the seller, that the lock cell can really pay the claim and its change, that the lock transaction spent the offer cell it took, and the time left. It parses the invoice on the buyer's node: payable to the LSP's node, on H, for the price, in the coin, with hash algorithm `ckb_hash` like the lock. Only then does it pay the invoice from the buyer's own Fiber node. It limits the payment to expire 12 hours before the card's lock does. It records the payment as being sent before calling `send_payment`, and pays again only if the node reports that payment Failed: an error from `get_payment` is not taken as "not paid".
4. **Collect.** The seller is paid through the LSP: over a channel, or by claiming an L1 claim cell with no node and no CKB. Being paid reveals r, and r comes back along the payment's route to the buyer's node as its proof of payment.
5. **Claim.** The buyer's page gets r from its node (`get_payment`) and claims the card with it, from its own record, even if the board has dropped the offer. The transaction spends only the lock cell and needs no signature. The card, in its 142 CKB cell, goes to the buyer; the rest of the lock cell, 69 CKB, goes back to the seller.

**Withdraw.** The seller's own input releases the offer cell and the card comes back: one signature. The change from that input comes back as a plain cell. The page signs a withdrawal only for an offer cell that names this wallet, and only for the cell of the row the seller clicked. There is no cancel request: the board follows the chain, and the offer leaves it once its cell is spent.

**The page's own records.** The board only passes messages, so the page acts only on what this device did itself. It keeps two records per wallet in `localStorage`:
- **What it listed.** Kept by offer cell: the board's id, the offer cell, the card, the amount and the price; once locked, the lock cell. The seller's page locks only an offer in this record, only from that offer cell, and only if the cell's args on chain name this wallet and the listed price. A "taken" offer the board made up, or the board's version of a listing at another price, locks nothing. A sale's random preimage is kept with the receiver's records, by payment hash.
- **What it took.** Kept by offer cell: the same terms, read from the offer cell on chain at take time, and the seller. The buyer's page pays only an offer in this record, at the recorded price. Before paying it adds the lock cell, the invoice and the payment hash, so the card can be claimed from the record whatever the board says later. A record that is locked or paid is never dropped.

A trade started on another device shows as "error" here: this device has no record of it. **Buy with EMB on L1** stays available while an offer is taken, since the lock, not the board, settles a sale on L1.

Why it is atomic:
- **On L1, the lock referees.** `embers-offer` lets the card leave the offer cell only in a transaction that pays the seller the full price in EMB, in cells the seller can always spend, or in one the seller signs. One payment cannot count for two offers: a buy may spend only one offer cell. The card may go anywhere: whoever pays takes it.
- **Over Fiber, no collection, no sale.** If the seller never collects, r never comes out: the buyer's payment fails back, and the card returns to the seller at expiry.
- **Collection completes it.** Once the seller collects, r is out, and the buyer has at least 12 hours to claim.
- **Only this buyer.** The locked card can only go to this buyer, so seeing r on chain helps nobody else.

**The board follows the chain.** It is still a notice board, not an escrow, and nobody posts to it. It scans the chain for live offer cells and lists every one with standard terms: the coin, the 150 CKB allowance, a price of 200–1,000,000 EMB, a game card or cosmetic, 16 bytes of data, an amount of 1–1000, and enough capacity for the seller's coin cell. The seller is whoever the cell's args name; its lock script is read from the inputs of the transaction that made the cell. A listing's id is derived from the cell's out point.
- `POST /api/market/offers` takes only `{ offer: { tx_hash, index } }`: "index this cell now". A seller need not call it.
- It records an L1 purchase only if that transaction paid the seller the price (`paidVia: "L1"`), and not for the seller's own withdrawal; a Fiber purchase only if the claim reveals the preimage of the payment hash (`paidVia: "Fiber"`).
- An open offer whose cell is gone on two looks at least 60 s apart (sold or withdrawn on L1) is marked "closed"; if the cell is live again, the offer reopens. Closed and done offers are dropped after 7 days, and `GET /api/market` shows the active offers and at most 50 recent ended ones.
- A lock report (`POST /api/market/offers/:id/locked { lock, invoice }`) needs no secret. The board checks on chain that the lock transaction is committed and spends the offer cell, and that its output is the claim lock naming the buyer, refunding to the seller and holding the card. It parses the invoice on the operator's own node: it must be the LSP's (`payee_public_key` is the LSP's node), on the lock's payment hash, for the price, in the coin, with hash algorithm `ckb_hash` equal to the lock's. Such an invoice pays the seller whoever posts it.
- A take that lapses while the seller's lock is confirming is not lost: a lock for any buyer whose take lapsed in the last 2 hours is still accepted. A lock transaction that a reorg dropped sends the offer back to open. The board takes it as dropped only when the node does not know it, the block at the lock's height has another hash, and the offer cell is live again, on two looks a minute apart. The lock is kept, so a later claim of it is still recorded as the sale.
- There is no cancel: the cancel route answers 410. Withdrawing is spending the cell on L1.

**The seller's claim cell has a deadline.** In a purchase over Fiber, a seller without a channel is paid on L1 in a claim cell, like path B of a bounty. That cell can be claimed until about 20 hours after the buyer's payment reached the LSP:
- The LSP's invoices give the incoming payment 24 hours (`D_final`).
- The cell expires 4 hours before that (`Δ_settle`), so the LSP can still settle upstream.
- The page stops offering the claim 1 hour before expiry (`Δ_margin`).

The seller's page claims as soon as the cell is confirmed while it is open, so in practice this takes minutes. If the seller misses the deadline, the trade is cancelled as a whole, not half done:
- The LSP takes the cell back and cancels the held payment, so the buyer's EMB returns.
- r was never revealed, so the card goes back to the seller when its lock expires (48 hours).
- The seller loses only time and the lock transaction's fee.

What it costs and needs:
- **The seller.** An offer cell of about 292 CKB, and no Fiber node. A sale on L1 gives the seller back a 142 CKB cell holding the payment; the other 150 CKB go with the card. A withdrawal gives it all back, less the fee. A sale over Fiber moves the card into a lock cell of about 211 CKB, of which 142 go with the card and 69 come back.
- **A buyer on L1.** EMB on L1. No node, no channel, and no spare CKB.
- **A buyer over Fiber.** A Fiber node with an EMB channel to the LSP, which the page reaches through its RPC (CORS), as for path A. And a seller who is online to click **Lock for buyer**; the shop locks by itself.
- **A Fiber buyer who never pays.** The card stays locked for up to 48 hours. Then the seller's page refunds it by itself, with no signature.

## The operator's shop

[operator/shop.ts](../operator/shop.ts) is a trader like any other, with its own L1 wallet (`SHOP_KEY_FILE`). It trades through the same offer cells as everyone, so the offer lock guarantees that it cannot take a card without paying for it.

- **It creates no card.** Ledger cards are minted only by the keyless mint lock, for results recorded on chain. The shop's stock is what it bought back, or what the operator won playing. If the operator could mint cards, players' cards would not sell.
- **Buy-back.** Any open offer at or under the shop's buy-back price for that card is bought at once, on L1, if its offer cell has the standard 150 CKB allowance and enough CKB for the seller's coin cell. The board refuses other offers too.
- **Resale.** It keeps one offer of each card it holds, at its selling price. Its offers are bought on L1, or over Fiber (below). It counts its own offer cells on chain, taken and locked ones included, and `SHOP_MAX_OFFER_CKB` caps the CKB it keeps in them (default 1,500). Each offer cell holds about 292 CKB, so the shop's wallet needs that much CKB for each offer it keeps.
- **The board shows it.** `/api/market` returns the shop's lock hash and prices. The market screen tags the shop's offers and offers a "Sell to the operator (buy-back N EMB)" button.

![The market screen: the shop's prices, an equipped cosmetic and the open offers](devlog/img/2026-12-12-shop.png)

### The shop sells over Fiber

A player whose EMB is in a channel buys from the shop as from anyone: **Over Fiber** on the shop's row in Relics, or **Pay over Fiber** for a card set in the atelier. The steps are those of [Buy over Fiber](#card-trades-buy-on-l1-or-over-fiber); the shop plays the seller, with no one to click **Lock for buyer**. [operator/shopfiber.ts](../operator/shopfiber.ts) holds its side.

- **It locks by itself.** Every 10 seconds the shop looks for its own offers that a buyer took. It checks the buyer's lock (no larger than a standard lock, and a card cell no larger than the offer's allowance) and that the offer cell on chain is its own, at its own price. Then it draws a preimage, registers its hash with the LSP and asks for an invoice of the price on it. It checks that invoice on the operator's node: payable to the LSP's node, on that hash, for the price, in the coin, under `ckb_hash`. Then it locks the card for the buyer in the same claim-lock cell as a player's page (`lockForBuyerTx` in [game/src/chain/offerTx.ts](../game/src/chain/offerTx.ts), shared with the page) and reports the lock to the board.
- **It is paid two ways.** By default the shop's receiver names the operator's own Fiber node, so the LSP forwards a held payment over the operator's channel (path A): the operator's node creates the invoice with the preimage, and the payment settles at once. The EMB lands in the channel the operator pays bounties from, so sales top up what bounties spend. With `SHOP_FIBER_ON_NODE=0`, or with no room in that channel, the LSP pays it on L1 in a claim cell (path B) and the shop claims it. Path B costs the shop the coin cell's CKB, about 142 EMB at the LSP's rate, out of each sale: path A is the one to run.
- **It never loses a card unpaid.** It reveals the preimage only to collect the price, so a buyer who never pays gets nothing: the card comes back at the lock's expiry (48 hours), and the shop refunds it by itself 15 minutes later. It does not refund a card the operator's node shows as paid, or whose claim is on chain. A take that the shop never locked is dropped after 30 minutes.
- **It survives restarts.** Every sale is written to a file before each step that depends on it: before asking the LSP for the invoice, before sending the lock, before handing a payment over. A restart picks every sale up where it was. The file holds the preimages, so keep it private (it is written with mode 600). Ended sales are dropped after 30 days.
- **The board lets it.** Takes of the shop's offers are accepted only while the shop sells over Fiber (`shop.fiber` in `/api/market`). The page shows **Over Fiber** on the shop's rows, and the atelier's **Pay over Fiber**, only then, and only once the player has set a node.

Settings (operator API):

| Setting | Default | What it does |
|---|---|---|
| `SHOP_FIBER` | on | `0`: the shop's offers are bought on L1 only |
| `SHOP_FIBER_ON_NODE` | on | `0`: the shop is paid on L1 in claim cells (path B) instead of over the operator node's channel |
| `SHOP_FIBER_STATE` | beside `OPERATOR_STATE` (`-shop-fiber.json`) | the shop's Fiber sales, preimages included |
| `SHOP_FIBER_MAX_UNPAID` | 100 | the board takes at most this many of the shop's offers over Fiber that are taken or locked and not yet paid, and one per client: takes nobody pays for cannot hold the shop's stock |

Prices in EMB, by rarity (`SHOP_PRICES` in operator/shop.ts):

| Cards | Buy-back | Sells at |
| --- | --- | --- |
| Common, L1–L3 | 200 | 300 |
| Rare, L4–L5 | 400 | 600 |
| Legendary, L6 | 1,000 | 1,500 |

**Where EMB goes.** Bounties issue EMB. Players selling to each other only move it around. The shop's spread and cosmetics take it back to the operator, out of circulation, or to be paid out again as bounties.

## Cosmetics

Items that change looks, never rules ([game/src/cosmetics.ts](../game/src/cosmetics.ts)). The in-run items already exist and stay as they are: **borrowed pages** (like jokers) and **arcana** (like tarot), bought in the run's Midnight Auction with Embers, and gone when the run ends. The only things a player carries between runs are Ledger cards, up to 3 per run. So EMB buys no power in a run; cosmetics are where it is spent.

| Kind | Items (EMB) | What it changes |
| --- | --- | --- |
| Ember effect | Cold flame 300, Wisp green 300, Violet flame 300, Gilded embers 500 | A hue rotation of the ambient embers and the ember bursts |
| Table | Frost night 400, Blood moon 400 | A tint of the table background |
| Card frame | Gilt 200, Obsidian 200 | A border on the cards |

- **Equipping.** The player equips one of each kind in the market screen ("My cosmetics"). The page applies only what the wallet holds, and drops one the wallet no longer holds.
- **Issued by the operator.** Each cosmetic is an xUDT of its own type. Item i's owner key is derived from the coin issuer's key, so only the operator can mint them. Cosmetics are the operator's goods; cards are never minted this way.
- **Sold through offers.** `scripts/fiber/cosmetics.mts` mints 10 of each to the shop's wallet and writes `embers-cosmetics.json`. The operator loads it from `EMBERS_COSMETICS`, lists the catalog in `/api/info`, and the shop keeps one offer of each, so a cosmetic is bought on L1 or over Fiber like a card.

![Three practice runs: default; Cold flame, Blood moon and the Gilt frame; Violet flame, Frost night and the Obsidian frame](devlog/img/2026-12-12-cosmetics.png)

## Why duels and Ledger cards stay on L1

**Duels.** A duel pays the winner, and on Fiber a payment settles on a preimage or expires: an HTLC cannot read a game result. Whatever the arrangement, someone must declare the winner and release the payment, and whoever does so can also decline to, sending the stakes back as if the duel had never happened:
- **Paying the stakes to each other first** does not work. A stake locked by the opponent's hash can be taken by the opponent at once, so both take both and nothing is at stake.
- **Paying after the game** does not work either. The loser simply does not pay.
- **A direct channel between the players** has the same gap. The loser can refuse to sign the state that pays the winner, and when the channel closes, its L1 script understands balances and HTLCs, not the game.

An EMB duel over Fiber with the operator as referee was built and tested here (devlog [part 7](devlog/2026-12-12-g.md)). It was withdrawn ([part 8](devlog/2026-12-12-h.md)). The operator could not keep a stake, but it could withhold a winner's payout, and so give itself, playing under another name, a free option. Only the chain can replay the tapes and pay the winner without anyone's cooperation, so duels stay in [`embers-duel`](../contracts/README.md) on L1. Making the referee unnecessary would take an L1 arbitration fallback, which costs about as much to deploy as `embers-duel` itself.

**Ledger cards.** Cards are xUDT, like EMB, so they could move over Fiber. What it costs is the reason they do not:
- **Channels per card type, per player.** Paying a card means having it in a channel with the LSP. Receiving one means the LSP has that card on its side of the receiver's channel, so the LSP must hold an inventory of every card type. Every such channel has a funding cell on L1 with CKB on both sides.
  - One channel per card type between the operator and the LSP is fine: 7 types make 7 channels, and both nodes are ours. The trouble is the LSP → player leg.
- **No-channel fallback.** Path B for a token needs an xUDT claim cell of about 211 CKB, of which the LSP fronts 142 CKB and recovers it in the token (RFC 0001). One card cannot pay 142 CKB, so somebody pays about 142 CKB per card. That is the cost EMB avoids.
- **Supply.** Today only the keyless mint lock can create a card, and only for a result cell burned in the same transaction. Paying rewards in cards over Fiber means the operator holds an inventory and decides who gets cards.

So cards stay on L1, where they are verifiable without trust, and the money is EMB, over Fiber or on L1: bounties, and the price of a card.

## Run it yourself (locally)

`scripts/fiber/env.mts` starts four parts against CKB testnet: the operator node, the LSP node, a player node (for path A), and the LSP module plus the operator API. It reuses node keys and channels across runs. Nothing stays up after it stops.

First issue the game coin, once. This mints EMB to the operator node, the LSP node and the LSP module's wallet, and tops up their CKB. The environment refuses to start without it:

```bash
TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/coin.mts
```

```bash
TESTNET_PRIVATE_KEY=0x… FNN_BIN=…/fnn FNN_CONFIG_TEMPLATE=…/fiber/config/testnet/config.yml npm run fiber:env
```

`env.mts` whitelists EMB on every node, opens EMB channels, and the LSP and the operator use it.

Serve a test build of the game:

```bash
(cd game && npm run build:test && npx vite preview --outDir dist-test --port 4174)
```

Open `http://localhost:4174/?operator=http://127.0.0.1:18400&rpc=http://127.0.0.1:18114/`.

The browser test drives the real page through one ending per run:

```bash
(cd game && SCENARIO=B TESTNET_KEY_FILE=… node tests/e2e/fiber-ui.cjs)
```

`SCENARIO` is `A`, `B` or `refund`; `refund` needs the env started with `CLAIM_EXPIRY_SECONDS=150`. Add `DEMO=1 VIDEO_DIR=…` to record. `scripts/fiber/stitch.mjs` cuts the recordings by caption and speeds up the waits.

A card trade through an offer cell, with two pages. The seller needs a card. With `MODE=L1` the buyer pays with EMB on L1, so the buyer's wallet needs EMB on L1; with `MODE=Fiber` the buyer pays from the player node, so that node needs EMB in its channel first (a path A bounty puts it there):

```bash
(cd game && MODE=L1 SELLER_KEY=… BUYER_KEY=… TOKEN=0 PRICE=250 node tests/e2e/market-ui.cjs)
```

`tests/e2e/swap-ui.cjs` is the earlier trade, with the card locked straight from the seller's wallet.

**The shop and cosmetics.** `SHOP=1` runs the operator's shop. The first time, `env.mts` creates its wallet (`FIBER_E2E_DIR/shop.key`) and funds it once from the funder with 3,000 CKB and 20,000 EMB. Then issue the cosmetics, once: this mints 10 of each to the shop's wallet and writes `embers-cosmetics.json`, which `env.mts` picks up the next time it starts:

```bash
TESTNET_PRIVATE_KEY=0x… npx tsx scripts/fiber/cosmetics.mts
```

With the env started again with `SHOP=1`, a player sells a card to the shop and buys a cosmetic:

```bash
(cd game && PLAYER_KEY=… TOKEN=3 COSMETIC=0 node tests/e2e/shop-ui.cjs)
```

Two tools for wallets after testing: `scripts/chain/withdraw-offers.mts` withdraws all of a wallet's offers, and `scripts/chain/tidy-tokens.mts` recovers CKB stuck in oversized token cells.

For a resident deployment, see [DEPLOY.md](../DEPLOY.md#7-fiber-bounties-optional).

## What you are trusting

- **The bounty is the operator's gift.** No script makes the operator pay. But a payment, once made, can only reach the player or return to the operator.
- **The LSP cannot take the bounty.** It settles upstream only after the player has been paid and `r` is public. For path B, the claim cell's lock allows only the player's address before expiry, and only the LSP after it. The operator pays only an invoice on a payment hash the run's close committed to, whose preimage only the player's device holds, and reads each invoice on its own node first. So it no longer trusts the LSP, or the path to it (`LSP_URL`), with the money, and an LSP run by a third party that specializes in routing and liquidity is fine. At worst an LSP refuses or stalls: the payment returns to the operator, which pays again on the next committed hash. `LSP_URL` still wants TLS, because the operator's payer key travels there as a bearer token.
- **What a bounty still rests on.** None of these lets anyone but the player take it ([SECURITY.md](../SECURITY.md#what-is-still-trusted)):
  - the operator's own choice to pay, and how much;
  - the LSP's liveness: it can refuse, delay or let a payment expire, which ties up the operator's channel liquidity until the payment fails. Each failure uses one of the 8 hashes, and an LSP that fails all 8 ends that run's bounty. The remedy is another LSP, where the run's hashes must be registered;
  - the LSP's fees, capped by the page;
  - privacy: the LSP sees the player's lock (path B), the amounts and the timing;
  - the player's device, the only place the run's secret is kept, and claiming on path B before the claim cell expires;
  - hash squatting, when the hashes could not be registered before the close: the bounty then cannot be paid at that LSP;
  - chain data: the page reads one CKB RPC node, and a lying node can make claims fail, not steal; the operator relies on its own node;
  - on path A, Fiber's own channel security;
  - the operator's payer key at the LSP: whoever learns it can use the room the LSP reserves for the operator (a denial of service, not theft).
- **The player's node RPC.** For path A, the page talks to the player's own Fiber node, which must allow the game's origin (`rpc.cors_enabled` with `cors_allowed_origins`). The page calls `node_info` (when it connects), `new_invoice` (path A), `get_invoice` (whether its own path-A invoice was paid), `list_channels` (the EMB in your channels), `parse_invoice` (a sale's invoice, and the invoice before paying), `send_payment` (paying for an offer you took) and `get_payment` (the payment's state and preimage). Any page on an allowed origin can call that RPC, so allow only the game's origin.
- **The coin is the operator's.** Only its issuer key can mint EMB, so its supply and what it buys are the operator's decisions. Neither the LSP nor a player can create or take any.
- **The market board only passes messages.** A dishonest board can delay a trade or show a false offer. It cannot take a card or a payment, or make the page sign or pay: the page acts only on offers this device listed or took, checks the offer cell, or the lock cell, on chain against its own record, and locks only on the seller's click.
- **The offer lock, not the board, settles a sale on L1.** The card leaves an offer cell only in a transaction that pays the seller the full price, or one the seller signs. A buyer may keep up to the allowance of the offer cell's CKB (150 CKB), which pays for the card's own cell.
- **Buying over Fiber lets the page pay from your node.** After you take an offer and its seller locks the card, the page calls `send_payment` on your Fiber node for that offer's invoice, and only after checking the locked card and the invoice against what you took. Allow only the game's origin on the node's RPC.
- **The shop trades like anyone.** It uses the same offer cells, so it cannot take a card without paying, and a seller is paid by the lock, not by the shop's goodwill. Its prices are its own policy: it may change them, or stop buying.
- **Cosmetics are the operator's goods.** Only the operator can mint them, and they change looks only: no cosmetic touches the rules, the tape or what a run earns.
- **Where the receive seed lives.** It is kept in the browser (`localStorage`). Wallets that sign deterministically recover it on another device. Passkey wallets such as JoyID do not, so their receiving identity lives in the browser that registered. The seed comes from a signature over fiber-claim-cell's generic message, which any other page built on that library can also ask for, so it opens only what pays the player (the hash pool, the LSP token). A sale's preimage and a run's bounty secret are drawn at random and kept on this device. Clearing the site's data between recording a run and collecting its bounty loses that bounty.
- **Records shared by tabs.** The run history and the receiver's records are changed one key at a time, merged with what is stored, and never lose a close, a claim, a bounty secret or a sale preimage to another tab or a stale copy. History writes are serialized across tabs where the browser has Web Locks, and other tabs are told. A run with something still to collect is never dropped, by the 40-record cap, a delete or **Erase local save**. In a window that keeps nothing, Record warns first.
- **Wallet prompts.** The page asks the wallet for the seed signature only on the player's click, or when a screen opens; timers and renders never prompt. One request at a time, and after a refusal it does not ask again for 5 minutes unless the player clicks.

## Limits

- A seller's page with no Fiber node of its own cannot parse the LSP's invoice. The hash check still applies, and an underpaid invoice is caught when the money arrives: the preimage is revealed only for the full price in the coin.
- One server on testnet: the operator API, its Fiber node and the LSP run together ([deploy/](../deploy/README.md); `operator.war.md`, `lsp.war.md`), and the live site is built with that operator's URL. In production the LSP would be an independent provider ([above](#deployment-shape-an-independent-lsp)). A build without `VITE_OPERATOR_URL` shows no Fiber entry.
- The page forwards over path A only while it is open, within the LSP's wake window (20 s in the demo). Otherwise the bounty goes to path B.
- A registration's node cannot be changed. Adding, changing or removing the node registers another receiver id with its own hashes. The receiver ids this wallet registered are kept, and still polled and claimed, so a sale or bounty already sent to an old one is not lost. Each is followed at its own LSP, also after the operator names another LSP; that LSP's terms are checked as the current one's. Earlier receivers are polled every 60 s. Beyond 8, those with nothing on its way are forgotten, oldest first, and one with nothing on its way for 7 days is forgotten too. Changing the node asks to confirm while payments are on their way. A saved node that does not answer: the page opens the L1-only receiver (path B) meanwhile, and says so. It asks the node again every 60 s, and at once on the player's click; when the node answers, the receiver opens again with it.
- In a purchase over Fiber, a card stays locked for up to 48 hours if its buyer never pays. The page offers no early cancel, because the lock cannot tell an unpaid trade from a paid one before expiry; after expiry it refunds the card by itself. An offer cell, before anyone takes it, can be withdrawn at any time.
- Buying over Fiber needs the buyer's own Fiber node with an EMB channel, and the seller online to click **Lock for buyer**, which moves the card into the lock for that buyer (the shop locks by itself). Buying on L1 needs only EMB on L1. Selling needs neither a node nor CKB beyond the offer cell (about 292 CKB, 142 of which comes back with the payment after a sale on L1).
- The shop's stock is only what it bought back (or what the operator won playing): it never has a card nobody sold it. It runs inside the operator API (given `SHOP_KEY_FILE`), on the operator's server.
- Path B ties up the LSP's own L1 CKB until the claim or the refund. The claim cell holds the bounty plus about 130 CKB of cell capacity. The LSP is repaid by the settled Fiber payment and gets the capacity back.

## A Fiber node in the browser: evaluated, held back for the demo

Today a player who wants to be paid over a channel brings their own Fiber node. We evaluated two ways to give every player a node without installing anything:

- **A node running in the page** (fiber-js 0.10.1, WASM). This works on the stable release: a wallet can already sign a channel open, and the LSP can add a WSS listener.
- **The hosted mode in the Fiber 0.11 preview** (v0.11.0-rc). The node runs on a server, the keys stay in the player's browser, the wallet signs each update, and payments still arrive after the page is closed. This is the better experience, and the route we would take.

We held both back for the demo:

- **0.11 is still a preview release.** Upgrading migrates the node's data and drops the old channel format. Our LSP and claim module were verified on testnet with the stable 0.10.1, and we did not want to move live nodes to a preview during the demo.
- **A node in the page makes the first visit harder.**
  - On the first visit the player waits tens of seconds for the LSP to open a channel, and the LSP locks about 100–250 CKB for each new player.
  - The node page needs cross-origin isolation, which conflicts with JoyID's popup signing, so it would live on a separate page, one step more.
  - Once the page is closed, nobody watches the channel; that needs a watchtower.
  - The node key lives in the browser; recovering it after a device change or a cleared cache needs a clear flow.

For the demo, a player without a node claims on L1 (path B), and a player with their own node enters its address in the wallet panel and is paid over the channel (path A). The node in the browser comes once 0.11 is a stable release and the points above are in place.
