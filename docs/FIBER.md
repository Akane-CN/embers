English | [中文](FIBER.zh-CN.md)

# Fiber: bounties and card trades

A run recorded on chain earns two rewards:
- **The Ledger card or shards** are minted on L1 by the keyless mint lock, as before.
- **A bounty** is paid over [Fiber](https://github.com/nervosnetwork/fiber) by the game's operator, in the operator's own game coin, EMB (余烬币).

**All money is EMB, never CKB.** Bounties and card prices are in EMB. CKB pays only for state on L1 (cells and fees). So a player needs no CKB to be paid. The first testnet runs below paid in CKB, before this rule.

The bounty reaches every player:
- **With a Fiber node and a channel to the LSP:** in seconds, over the channel.
- **Without one:** on L1. This includes players with no node, no channel or no CKB at all.
- **Unclaimed:** it returns to the operator.

Players can also trade Ledger cards for EMB. The card is locked on L1 and the payment goes over Fiber, and the two happen together or not at all ([Card trades](#card-trades-the-card-on-l1-the-payment-over-fiber)). Duels stay on L1, where the chain referees them ([why](#why-duels-and-ledger-cards-stay-on-l1)).

**Videos.** All have Chinese and English captions.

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
| Operator Fiber node | the game's operator | Pays bounties; has a channel to the LSP |
| LSP | the operator or a third party | An always-online Fiber node running the [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) LSP module (RFC 0001: async receive) |
| Player | browser + wallet; a Fiber node is optional (needed to buy a card) | Holds the preimages; claims on L1 or receives over a channel |

## The flow

1. **Register (once per wallet).**
   - The wallet signs one message. From that signature, the page derives a pool of preimages `r` that never leave the player.
   - The page gives their hashes `H` to the LSP, with the player's L1 lock.
   - It also gives the player's Fiber node, if the page can reach one.
2. **Record a run.** `embers-run` replays the tape on chain, and the result cell names the player's lock.
3. **Ask for the bounty.**
   - The page sends `POST /api/bounty` with the result's out point, its receiver id and its `auth_hash`.
   - The operator reads the result cell back from the chain. It checks that the output's type is `embers-run` and waits for 3 confirmations.
   - It recomputes `receiver_id = sha256(player lock hash ‖ auth_hash)`. This is the LSP's own derivation, so the receiver can only pay the lock that played the run.
   - It then pays an LSP hold invoice for one of the player's `H`.
   - Each result is paid once.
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

Each bounty ending in CKB ran twice: once as a test, once for the video. The operator's own logic has 5 unit tests (`npm run test:operator`): policy, decoding a real result cell, one payment per result, the receiver binding, confirmations, the daily cap, and retry after a failed payment.

## The bounty table

The operator's own policy, in [operator/bounty.ts](../operator/bounty.ts), in EMB:

| Run | EMB |
| --- | --- |
| Cleared | 1,000 |
| Not cleared | 300, plus 150 per Night passed |
| Abandoned, or no fight passed | none |
| Per player | at most 5 a day |

The LSP keeps its fee:
- Path A: 0.1%.
- Path B: 1 EMB plus 0.1%, which covers the claim transaction, and 142 EMB for fronting the player's coin cell.

## The game coin (EMB)

EMB is an xUDT the operator issues ([mint](https://testnet.explorer.nervos.org/transaction/0x6953024046982d03d9b1fd08f856014f612fce1ee213cd3282221db7e0212cba)); only the operator's issuer key can mint it. Bounties and card prices are in EMB, and the operator service refuses to start without it:
- **It has no CKB value.** A bot farming bounties gets EMB, not the operator's CKB, and the operator decides how much EMB exists.
- **It moves over Fiber like CKB.** Every node whitelists it (`udt_whitelist` in the node config), and EMB channels run operator → LSP → player beside the CKB ones.
- **Path A costs nothing on L1.** The bounty lands in the player's EMB channel.
- **Path B fronts the coin cell.** On L1 a coin cell needs 142 CKB of capacity, and a player with no CKB cannot provide it. The LSP fronts it and takes it back in EMB at a quoted rate (1 EMB per CKB here), as RFC 0001 describes for stablecoins. A 1,000 EMB bounty reached the player as 856 EMB in a 142 CKB cell: 142 EMB for the cell, 1 EMB base fee, 0.1%.

What EMB does not change: the 142 CKB are real capacity. They come from the LSP's L1 wallet and end up in the player's cell, and charging them in EMB only prices them. The player provides no CKB. The leak is bounded the same way as before: a bounty needs a real run recorded on chain, at most 5 a day per player. Paying over channels (path A) avoids it entirely.

This needed xUDT support in the LSP module. It was written on fiber-claim-cell's `claude/xudt-payments` branch and is now merged into its [`main`](https://github.com/Akane-CN/fiber-claim-cell), which Embers pins (commit `07801d9`). It adds:
- hold invoices in a configured UDT;
- path A forwarding only to an invoice in the same UDT;
- xUDT claim cells with fronting, and their refunds;
- receiver-side checks for UDT claim cells;
- `lsp_async_payment_owner`: anyone can ask which receiver, and which L1 lock, registered a payment hash, so that a payer handed an invoice by a third party can check whose preimage settles it.

## Card trades: the card on L1, the payment over Fiber

A Ledger card can be sold for EMB. Neither side has to trust the other, or the operator:

1. **List.** The seller lists a card at a price on the operator's board, an API that only passes messages. No transaction.
2. **Take.** A buyer takes the offer.
3. **Lock.** The seller's page asks the LSP for an invoice of the price. It is locked by one of the seller's own payment hashes H, whose preimage r only the seller holds. The page then locks the card on L1 in an async-claim-lock cell: with r it can only go to this buyer's lock, after 48 hours only back to the seller, and neither needs a signature. One signature from the seller.
4. **Check, then pay.** The buyer's page reads the lock cell back from the chain and checks every term: the card, the buyer, H, the refund to the seller, and the time left. Only then does it pay the invoice from the buyer's own Fiber node. It limits the payment to expire 12 hours before the card's lock does.
5. **Collect.** The seller is paid through the LSP: over a channel, or by claiming an L1 claim cell with no node and no CKB. Being paid reveals r, and r comes back along the payment's route to the buyer's node as its proof of payment.
6. **Claim.** The buyer claims the card with r. The transaction spends only the lock cell and needs no signature. The card, in its 142 CKB cell, goes to the buyer; the rest of the lock cell, 69 CKB, goes back to the seller.

Why it is atomic:
- **No collection, no sale.** If the seller never collects, r never comes out: the buyer's payment fails back, and the card returns to the seller at expiry.
- **Collection completes it.** Once the seller collects, r is out, and the buyer has at least 12 hours to claim.
- **Only this buyer.** The card can only go to this buyer, so seeing r on chain helps nobody else.

**The seller's claim cell has a deadline.** A seller without a channel is paid on L1 in a claim cell, like path B of a bounty. That cell can be claimed until about 20 hours after the buyer's payment reached the LSP:
- The LSP's invoices give the incoming payment 24 hours (`D_final`).
- The cell expires 4 hours before that (`Δ_settle`), so the LSP can still settle upstream.
- The page stops offering the claim 1 hour before expiry (`Δ_margin`).

The seller's page claims as soon as the cell is confirmed while it is open, so in practice this takes minutes. If the seller misses the deadline, the trade is cancelled as a whole, not half done:
- The LSP takes the cell back and cancels the held payment, so the buyer's EMB returns.
- r was never revealed, so the card goes back to the seller when its lock expires (48 hours).
- The seller loses only time and the lock transaction's fee.

What it costs and needs:
- **The seller.** About 211 CKB for the lock cell; 142 of it goes with the card. No Fiber node needed.
- **The buyer.** A Fiber node with an EMB channel to the LSP, which the page reaches through its RPC (CORS), as for path A.
- **A buyer who never pays.** The card stays locked for up to 48 hours.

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

So cards stay where they are verifiable without trust, and the money moves over Fiber: bounties, and the price of a card.

## Run it yourself (not resident)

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

A card trade, with two pages. The seller needs a card; the buyer pays from the player node, so that node needs EMB in its channel first (a path A bounty puts it there):

```bash
(cd game && SELLER_KEY=… BUYER_KEY=… TOKEN=0 PRICE=250 node tests/e2e/swap-ui.cjs)
```

For a resident deployment, see [DEPLOY.md](../DEPLOY.md#7-fiber-bounties-optional).

## What you are trusting

- **The bounty is the operator's gift.** No script makes the operator pay. But a payment, once made, can only reach the player or return to the operator.
- **The LSP cannot take the bounty.** It settles upstream only after the player has been paid and `r` is public. For path B, the claim cell's lock allows only the player's address before expiry, and only the LSP after it.
- **The player's node RPC.** For path A, the page talks to the player's own Fiber node, which must allow the game's origin (`rpc.cors_enabled` with `cors_allowed_origins`). The page asks it only for `node_info` and `new_invoice`. Still, any page on an allowed origin can call that RPC, so allow only the game's origin.
- **The coin is the operator's.** Only its issuer key can mint EMB, so its supply and what it buys are the operator's decisions. Neither the LSP nor a player can create or take any.
- **The market board only passes messages.** A dishonest board can delay a trade or show a false offer. It cannot take a card or a payment: the buyer checks the lock cell on chain before paying.
- **Buying lets the page pay from your node.** After you press Buy, the page calls `send_payment` on your Fiber node for that offer's invoice, and only after checking the locked card. Allow only the game's origin on the node's RPC.
- **Where the receive seed lives.** It is kept in the browser (`localStorage`). Wallets that sign deterministically recover it on another device. Passkey wallets such as JoyID do not, so their receiving identity lives in the browser that registered.

## Limits

- Not resident yet: the live site shows no Fiber entry until an operator URL is configured at build time (`VITE_OPERATOR_URL`).
- The page forwards over path A only while it is open, within the LSP's wake window (20 s in the demo). Otherwise the bounty goes to path B.
- A registration's node cannot be changed. Adding a node registers a second receiver id with its own hashes.
- A card stays locked for up to 48 hours if its buyer never pays. The page offers no early cancel, because the lock cannot tell an unpaid trade from a paid one before expiry.
- Buying needs the buyer's own Fiber node with an EMB channel. Selling needs neither a node nor CKB beyond the lock cell (about 211 CKB, 142 of which goes with the card).
- Path B ties up the LSP's own L1 CKB until the claim or the refund. The claim cell holds the bounty plus about 130 CKB of cell capacity. The LSP is repaid by the settled Fiber payment and gets the capacity back.
