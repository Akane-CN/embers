English | [中文](README.zh-CN.md)

# Embers · on-chain scripts

Six CKB scripts; `embers-run`, `embers-mint` and `embers-duel` are built from the same Rust rules engine the browser runs as WebAssembly:

- **`embers-run`** (type script) replays a run's tape on chain and certifies the result in a cell. It also checks, when a run opens, that the player holds the Ledger cards the run brings.
- **`embers-mint`** (lock) guards the token mints. Each Ledger card and the Ash shards are xUDT tokens whose owner is this lock. Anyone can spend a mint cell without a signature, but only to mint exactly what the result cells burned in the same transaction earn: a mint cell moves only to pay what is owed. No operator holds a key that can mint.
- **`embers-duel`** (type and lock) runs same-seed duels with staked Ledger cards: commit, reveal (replayed on chain), and the winner takes both stakes (see [below](#duels-same-seed-staked-ledger-cards)).
- **`embers-sponsor`** (lock) holds a sponsor's pool of testnet CKB, so that a player with none can start: anyone, with no signature, can pay a fixed grant from a pool cell straight to a player's address, once per address (see [below](#new-players-with-no-ckb-the-sponsor-pool)).
- **`embers-result`** (lock) holds a recorded result so that anyone can claim it with no signature, but only for its player and only with the mint that pays it: a run costs one signature (see [below](#a-run-on-chain)).
- **`embers-offer`** (lock) holds a card listed for sale: anyone takes it, with no signature from the seller, in one transaction that pays the seller its price in the game coin; the seller's own input takes it back (see [below](#card-offers-on-l1)).

## Deployed on testnet

| | Code hash (data hash of the binary) | Cell dep | Size |
| --- | --- | --- | --- |
| `embers-run` | `0x0fc3f54336c37ce84d03d661e1db73339f3c07588cf9071f403ffa8e5c738a23` | `0xe54dc99b…5150` index 0 | 42,304 B |
| `embers-mint` | `0x8b23589585393016a9a8cde90e4d46757b9dec84d47c510dda9fae0a43ec79c4` | `0xe54dc99b…5150` index 1 | 22,432 B |
| `embers-duel` | `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db` | `0xe54dc99b…5150` index 2 | 58,784 B |
| `embers-sponsor` | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` | `0x0eb3e23a…fd3e` index 0 | 4,048 B |
| `embers-result` | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | `0xb0d74bdb…5460` index 0 | 4,912 B |
| `embers-offer` | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` | `0x4f7145f6…2b00` index 0 | 4,168 B |
| xUDT (standard, by type id) | `0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb` | `0xbf6fb538…7f5f` index 0 | |

All six scripts use `hash_type = data2` (CKB-VM v2) and are referenced by data hash, not type id: a code hash names exactly one binary and ruleset, and nobody can swap it. A new ruleset is a new deployment. The full record, including every token's type hash and its mint lock args, is in [deployments/testnet.json](deployments/testnet.json); it also keeps the first deployment (v1, without tokens) under `previous`. `embers-duel` and `embers-offer` were redeployed on 2026-12-13 after adversarial testing ([SECURITY.md](../SECURITY.md#adversarial-testing-2026-12-13)), and `embers-duel` twice more on 2026-12-14, after round 4 ([R4-V1](../SECURITY.md#round-4)) and after round 5 ([R5-V1](../SECURITY.md#round-5)); the code cells they replaced were reclaimed, and `reclaimedIn` records each reclaim. `embers-mint` was redeployed later on 2026-12-14 to fix R3-V2 ([SECURITY.md](../SECURITY.md#after-round-5-r3-v2-fixed)), with new mint cells ([deploy](https://testnet.explorer.nervos.org/transaction/0xa56a7788a6ef804e5c8b8183b6bcf3cd1f9e690176cfc282cb31f45cee60cb78), [mint cells](https://testnet.explorer.nervos.org/transaction/0x2dab4f88d36e324c7de1319fe6c1c629b272e69bff375e3a15559b02b2929d58)). Later that day, `embers-run`, `embers-mint` and `embers-duel` were rebuilt smaller, with the same rules, and redeployed in one code transaction with 7 new mint cells ([deploy](https://testnet.explorer.nervos.org/transaction/0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150), [mint cells](https://testnet.explorer.nervos.org/transaction/0x11720185e1f9f7e7d852d70ee3eeb498fac1cc2581661fa8685ac67b212b4eaf); [devlog, part 18](../docs/devlog/2026-12-14-f.md)). This code replaced the previous run, mint and duel code. The previous run and duel code cells were reclaimed (46,181 CKB, [reclaim](https://testnet.explorer.nervos.org/transaction/0x21e3a7e81874e01b6f418a861be81dc4e4c390250d7538a98e47c93bc99bb4ea); 62,789 CKB, [reclaim](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)), and so was the superseded sponsor code cell (17,653 CKB, [reclaim](https://testnet.explorer.nervos.org/transaction/0xa581b2acd5f5e5f7f92d65110aea25d1c3598e831c0fd5fa4ae10fd30e5258c2)). The old mint code cells stay: the old mint cells still use them, and always will, since a mint cell moves only to pay what is owed. The run code of the first deployment (42,304 B) stays too: old result cells still use it.

Run type script args: `embers-mint code hash ‖ xUDT code hash ‖ xUDT hash type` (65 bytes). They name the mint code hash, and each token's type names its mint lock, whose args name the run code hash. So the mint redeploy, and then the redeploy of the smaller engine scripts, each changed the run args and every token type below: on testnet, cards were reset twice on 2026-12-14. Cards and shards of the old types are no longer this game's; the full list, old values included, is in [deployments/testnet.json](deployments/testnet.json).

| Token | xUDT type hash |
| --- | --- |
| L1 Star Chart Fragment | `0x6b3cac18…98e9` |
| L2 Brass Gear | `0x35b74150…451c` |
| L3 Vigil Candle | `0xfa350ba3…6020` |
| L4 Ledger of the Dead | `0x85e8a6ba…85c2` |
| L5 Mirrored Contract | `0x795dfdc9…608f` |
| L6 The Nameless Leaf | `0x2a6da2ee…f420` |
| Ash shard | `0x30684fe8…12ca` |

End-to-end on testnet: [reports/chain-e2e.json](../reports/chain-e2e.json).

## A run on chain

1. **Open.** A transaction creates a *run cell* (type `embers-run`, the player's lock). Its data names the rules version, the player's lock hash and the starting Ledger cards. For each card, the transaction must spend at least one of that card's tokens from the player's own lock; the tokens go back to the player in the same transaction.
2. **Seed and commission.** The seed is BLAKE2b of the hash of the block that committed the run cell and the run cell's out point (RULES §12). The commission is drawn from that seed: Common 70%, Rare 25%, Legendary 5%. Nobody knows either before the block exists.
3. **Play.** Off chain, in the browser. Every action is 1–4 bytes on the tape.
4. **Close.** A transaction consumes the run cell and creates one *result cell* of the same type. The tape goes in the witness (`WitnessArgs.input_type`) and the opening block in `header_deps`. `embers-run` checks that the tape belongs to this run cell (block, out point, Ledger cards, rules version), replays all of it, and requires the result cell's data to be byte for byte what the replay gives: commission, status, fights passed, Embers, Debt, settlement, final state hash, tape hash.
5. **Claim.** A transaction burns the result cell and spends the mint cell of the token it pays. `embers-mint` requires the mint cell to come back (same lock, no less capacity, no type, no data). It refuses a spend that burns no result paying its token (37): a mint cell moves only to pay what is owed. It also requires the outputs to mint exactly the payout, to the player's lock:

| Result | Payout |
| --- | --- |
| Cleared with no Debt | 1 × the commission card |
| Cleared with Debt | One tier lower: Legendary → a Rare, Rare → a Common (picked by the first byte of the final state hash), Common → 3 Ash shards |
| Not cleared | 1 Ash shard per Night passed (every 3 fights) |

**One signature.** Closing puts the result cell under `embers-result`, a lock that needs no signature (args: player lock hash ‖ xUDT code hash ‖ xUDT hash type ‖ mint lock code hash, 97 bytes). Anyone may then submit the claim, but only so that:
- every input is a cell of this lock with these args, or a mint cell, so no other script that counts outputs can share the transaction;
- the outputs to the player that count, plain cells or standard xUDT cells (32-byte args, 16-byte data) the player can always spend, return the cells' capacity less at most 0.01 CKB;
- a result that pays tokens (by `cells::payout`, for a result whose type is this game's run type) is spent only together with the mint cell for exactly that token and run, so the mint lock pays it in full.

So the page sends the claim by itself right after the close, and a run costs the player one signature. The claim's CKB comes from the result cell: it pays for the token cell, and the rest goes back to the player as change. A result that pays nothing is simply released to the player. Results recorded earlier under the player's own lock are still claimed with a signature.

Without its mint cell in the inputs, xUDT refuses any minting. Burning the result cell makes sure each result is paid once. Both rules live in [`embers-core/src/cells.rs`](../engine/crates/embers-core/src/cells.rs), shared by the scripts, the tests and the browser.

## New players with no CKB: the sponsor pool

A player who holds no CKB at all can still play on chain and be paid. **`embers-sponsor`** is a lock for pool cells funded by a sponsor.

1. **Grant.** Anyone, with no signature, spends the pool cell that serves the player's address, in one transaction with two outputs:
   - output 0: the pool cell back (same lock, no type), keeping all but the grant and at most 0.01 CKB of fee, with the player's lock hash (first 20 bytes) appended to its data;
   - output 1: exactly the grant (1,000 testnet CKB), in a plain cell under the player's lock, which may be any lock but the pool's own.

   The pool cell must be the transaction's only input. The player needs no CKB and signs nothing.
2. **One grant per address.** The lock refuses a player whose lock hash is already listed in the pool cell's data (52).
3. The player now plays like anyone else: open, record, claim.

**Why straight to the address.** Anyone may start a grant for anyone. The first version paid grants into a claim cell that the page then claimed with a preimage. With one grant per address, that would let an attacker start a grant to your address locked by a hash only the attacker knows, and use up your grant. Paid straight to your address, a grant started by someone else just gives you your grant.

**Partitions.** The list is global because each pool cell serves its own share of addresses. Pool data is partition (1 byte) ‖ partitions (1 byte) ‖ 20-byte lock hash prefixes. A pool cell grants only to locks whose lock hash's first byte, modulo `partitions`, equals `partition` (53 otherwise), and the sponsor funds one pool cell per partition. Anyone can create other cells under this lock, but those spend only their creator's own CKB.

The pool can also be returned whole to the sponsor, by anyone, in a transaction with one output to the sponsor's lock (less at most 0.01 CKB).

**What the grant pays for.** A run's L1 state, not Fiber channels or claim cells. A run cell, then its result cell, holds about 390 CKB while the run is open and recorded, and that CKB comes back to the player when the result is claimed. Each reward goes into a token cell of about 142 CKB, which stays with the card or shards. With small fees on top, 1,000 CKB covers a run with room for a couple of rewards. Fiber bounties need none of it: on path B the claim cell pays its own fee and the LSP fronts the coin cell's capacity, and channels are opened by the LSP.

| | |
| --- | --- |
| `embers-sponsor` code hash | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` (`data2`, 4,048 B) |
| Cell dep | `0x0eb3e23a…fd3e` index 0 |
| Pool cells | 1 × 10,000 testnet CKB, partitions = 1 ([funding tx](https://testnet.explorer.nervos.org/transaction/0x302f3fa9c2bd0e3afba68f50bb35faa132f01fac4f6557c0263750c24a0d23a5)) |
| Grant | 1,000 CKB, once per address |
| Cycles | about 15,700 per grant; about 63,000 with 120 addresses already listed |

The first version (claim-cell grants) is kept under `previous` in [deployments/testnet.json](deployments/testnet.json); its pools' 26,999.967 CKB went back to the sponsor before the new pool was funded. End-to-end on testnet, from a brand-new wallet with 0 CKB: [reports/newcomer-grant.json](../reports/newcomer-grant.json).

Pool args (28 bytes): the sponsor's lock hash, first 20 bytes ‖ grant (u64 LE, shannons).

| Code | Meaning |
| --- | --- |
| 1 | syscall error |
| 40 | bad args |
| 41 | the pool cell is not the only input |
| 42 | bad shape: wrong number of outputs, or a grant to the pool itself |
| 43 | the pool cell is not returned properly: wrong lock or type, keeps too little, or its list is not exactly the old list plus the receiver |
| 46 | the grant is not exactly `grant` |
| 49 | the grant cell (or a return) has a type or data |
| 50 | a return that does not go to the sponsor |
| 51 | bad pool data: head changed, or malformed |
| 52 | this address already had its grant |
| 53 | this pool cell does not serve this address's share |
| 54 | arithmetic overflow |

**Limits.** One grant per *address*, not per person. Making a new address is free, so this stops a wallet from drawing twice, not someone with many wallets. A per-person limit needs an identity check off chain, for example the sponsor signing grants after a login or a captcha. That is fine on testnet; mainnet would need it, and smaller grants. The list grows 20 bytes per grant (20 CKB of the pool's capacity), and a grant transaction carries the whole list of its partition, so a big pool should use more partitions.

## Duels: same seed, staked Ledger cards

**`embers-duel`** is one binary with two roles. As the **type** of a duel cell (args: run type code hash ‖ run type args ‖ duel id, 133 bytes) it runs the duel. The duel id is the out point of the offer transaction's first input, as with a type id: that input is spent once, so every duel has its own type hash, and no two duels can share one. As the **lock** of a stake cell (args: the staker's lock hash ‖ the duel's type hash, 64 bytes) it lets the stake move only in a transaction that spends that very duel cell; the duel's type counts only stakes that name its own type hash. A stake cannot be counted for another duel. On the duel cell itself the lock's args are 32 zero bytes. Layouts and ranking: [`embers-core/src/duel.rs`](../engine/crates/embers-core/src/duel.rs).

1. **Offer.** A creates a duel cell, whose type args end with the out point of the transaction's first input (60 otherwise), and one stake cell holding exactly the staked tokens, and names the stake B must put up (and, if A wants, who B is). A signs and must hold every Ledger card A brings. A's lock may have at most 64 bytes of args (77 otherwise), and may not run the duel code (78 otherwise). The duel cell's capacity is A's deposit; the page sizes it for the match from the start (about 527 CKB). A can **withdraw** (cancel) until someone accepts.
2. **Accept.** B turns the offer into a *match*: same terms, B's lock hash and the cards B brings, and B's own stake cell. B signs and must hold the cards, and B's lock may have at most 64 bytes of args (77 otherwise), and may not run the duel code (78 otherwise). The duel cell keeps exactly its capacity (79 otherwise): B adds no CKB to A's deposit, and B's page refuses an offer cell too small to hold the match. The match's seed is the block that commits it and its out point (RULES §12): neither side knows it before.
3. **Commit.** Each player plays the seed and posts `blake2b(lock hash ‖ salt ‖ tape)`. The first commit (or close) records the seed source from `header_deps`, so nobody can choose it.
4. **Close.** If one side has not committed when the commit window ends, anyone can close it (the duel cell's `since` must be at least the deadline, an absolute timestamp).
5. **Reveal.** Once both committed (or the window closed), anyone holding a player's salt and tape reveals it; the script checks the commitment and the seed, replays the whole tape and records the result in the match.
6. **Resolve.** Once both revealed, or after the reveal window: the winner takes **both stake cells** (the tokens and the CKB holding them). Ranking: cleared, then total settlement, then Embers left. A tie, or nobody revealed, returns each stake. Only one revealed: that player wins. The duel cell's capacity is A's deposit and always goes back to A. The resolve spends nothing but the duel cell and its stakes (61 otherwise), so no output it counts can also pay another script's input. Its fee comes out of what is paid back: each side may get up to `FEE_CAP` (0.01 CKB) less than it is owed, and the page takes 0.001 CKB from A's deposit. So a resolve needs no signature, and anyone may send it. Only plain cells (no type, no data) and cells of the owed token with exactly 16 bytes of data count as paid (73 otherwise): a payout cannot be wrapped in a type the side cannot spend.

Why the lock-args limit: a resolve pays each side only out of the duel cell and its stakes. A side whose lock needs more CKB than its stake cell holds could never be paid back on a tie or when nobody revealed, and the other side's stake and A's deposit would be stuck with it. 64 bytes covers every usual lock. A side may not use a lock of the duel code either, under any hash type: the duel cell's own lock (32 zero bytes of args) is an input of every accept, so a side under it would "sign" with no key, and it could never be paid, since the duel's type refuses any other cell under that lock.

Deployed: code hash `0x1d3957e2434b363f328c55b5f78febcc602571e389baf9966ca8633c0c51c5db`, cell dep `0xe54dc99b2a259b1259439dc4ecaa32cefda48a0ac8c2305295edbca04f325150` index 2, 58,784 B (2026-12-14, the smaller build of the round-5 rules, deployed with `embers-run` and `embers-mint`). It replaced the code deployed after round 5 (`0xb24c368d…8f1c`, 62,728 B), whose rules are the same; that code cell was reclaimed (62,789 CKB, [`0x1661c72f…969f`](https://testnet.explorer.nervos.org/transaction/0x1661c72f5c58941c2d1cebc4b8dc337cbffd2c65b2c1c3ae42be99da01da969f)). That code had replaced the code deployed earlier that day after round 4 (`0x18f19297…86bc`, 62,552 B), which lacked errors 78 and 79; that code cell was reclaimed (62,612 CKB, [`0xb4aa0cdc…40de`](https://testnet.explorer.nervos.org/transaction/0xb4aa0cdc720dde7a53135f96dd58d790bfee93591882c72a12e4941c7b1a40de)) once no live cell used it. That code had replaced the code of 2026-12-13 (`0xbf0109b7…8596`, 62,104 B), without the lock-args limit, whose cell was reclaimed too (62,165 CKB, [`0x7808428d…d762`](https://testnet.explorer.nervos.org/transaction/0x7808428ddd24bcb19ea22be7db0424df04c5702bf1e22166951baa49db4cd762)). The card and shard types did not change with these duel redeploys; they changed with the mint redeploy and with the smaller engine scripts ([above](#deployed-on-testnet)). End-to-end on testnet, on the code of round 4, with the game's own transaction builders and two wallets, the resolve sent with no signature: [reports/chain-duel-e2e.json](../reports/chain-duel-e2e.json). The runs after round 5 are in the [devlog, part 14](../docs/devlog/2026-12-14-b.md#final-runs-on-testnet). No duel was played on testnet after the smaller build was deployed: the card reset left no wallet with a new-type Ledger card and 4 shards to stake ([devlog, part 18](../docs/devlog/2026-12-14-f.md#the-duel-not-rerun)).

## Card offers on L1

**`embers-offer`** is the lock of an *offer cell*: a Ledger card (or any token) listed for sale at a price in the game coin. A player's coin may be in a Fiber channel or on L1, and nobody should have to open or close a channel to buy, so a listing can be bought both ways ([docs/FIBER.md](../docs/FIBER.md#card-trades-buy-on-l1-or-over-fiber)). This lock is the L1 way.

1. **List.** The seller moves the card into an offer cell, with one signature. The cell holds the card's own token cell capacity plus an allowance of 150 CKB: about 292 CKB for a card under a standard lock.
2. **Buy.** Anyone, with no signature from the seller, in one transaction: the offer cell and the buyer's coin cells in; the price to the seller in one coin cell, at the output with the same index as the offer cell's input; the card to the buyer; coin change back to the buyer. The buyer signs once (for the coin cells), and the seller need not be online. The seller gets back a 142 CKB cell holding the payment. The rest of the offer cell's CKB, less the fee, stays in the buyer's card cell, so a buyer with only coin cells and no spare CKB can still buy.
3. **Withdraw, or sell over Fiber.** Any transaction with an input under the seller's own lock releases the offer cell. That is how the seller takes the card back, and how the seller's page moves it into a claim lock for a buyer who pays over Fiber. Change from that input comes back as a plain cell.

The rules:
- **Seller.** If any input has the seller's lock, anything goes: the seller signed.
- **Buy.** Otherwise:
  - the transaction has exactly one input under this lock code, counted by code hash alone (any args, any hash type), so one payment cannot count for two offers of two deployments or two hash types (91);
  - the output at the same index as the offer's input is the payment: lock hash = the seller, type hash = the coin, data exactly 16 bytes holding at least the price (92), and capacity at least the offer cell's capacity less the allowance (93). Nothing is summed, so no output can count for two offers, or for this offer and another script;
  - the coin is not the offered cell's own type: handing the card back is no payment (96).
- **The card may go anywhere.** Whoever pays takes it.
- **The seller's lock must need a signature.** The seller path trusts an input under the seller's lock to mean the seller signed. A seller under the anyone-can-pay lock, or omnilock in its anyone-can-pay mode, would lose the card unpaid. The script cannot tell, so the page refuses to list from such a lock (`anyoneCanUnlock` in `game/src/chain/swap.ts`).

Args (88 bytes): seller lock hash (32) ‖ coin type hash (32) ‖ price (u128 LE, 16) ‖ allowance in shannons (u64 LE, 8).

| Code | Meaning |
| --- | --- |
| 1 | syscall error |
| 90 | bad args (not 88 bytes) |
| 91 | more than one offer in the transaction (counted by code hash) |
| 92 | underpaid: no seller's coin cell with standard data and at least the price at the offer's own index (another token, a look-alike coin, odd data, short by one unit, or paid at another index) |
| 93 | the offer cell's CKB not returned to the seller, beyond the allowance |
| 95 | a malformed script |
| 96 | the coin is the offered card's own type |

Code 94 (arithmetic overflow) is gone: nothing is summed any more.

| | |
| --- | --- |
| `embers-offer` code hash | `0x42acf636568285aa6637d5f1e4494fc9901e63b66c2ca2a22bfab57ef567237d` (`data2`, 4,168 B, 2026-12-13) |
| Cell dep | `0x4f7145f6588e6d7415f8725f490ec32df403131a9fe357d5a5fc59841b192b00` index 0 |
| Deploy | about 4,200 CKB: `TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts` |

End-to-end on testnet, through the real pages: a card bought on L1 in one transaction, one bought over Fiber from an offer cell, and one sold to the operator's shop ([reports/market-l1.json](../reports/market-l1.json), [reports/market-fiber.json](../reports/market-fiber.json), [reports/shop.json](../reports/shop.json)). On the new offer lock, a card was [bought on L1](https://testnet.explorer.nervos.org/transaction/0x0c92065e06b3e1f61a05e3012f05f292e38d684d80085aef1030ca95eb36ce69) with the seller paid at output 0: the buyer signed once, the seller not at all.

## Exit codes

| Code | Script | Meaning |
| --- | --- | --- |
| 1 | all | syscall error (for example, the opening block missing from `header_deps`) |
| 5 | run | transaction shape not allowed |
| 6 | run | invalid run cell data |
| 8, 9 | run | no tape in the witness; tape cannot be decoded |
| 10 | run | tape not seeded by the block that committed the run cell |
| 11 | run | tape seeded by another run cell |
| 12 | run | tape's Ledger cards or rules version differ from the run cell's |
| 14 | run | result cell is not what the replay gives |
| 15 | run | bad script args |
| 16 | run | a Ledger card the run brings is not held by the player |
| 20–25 | run | replay refused the tape: wrong version, wrong ruleset, bad Ledger cards, illegal action, actions after the end, run unfinished |
| 30 | mint | bad args |
| 31 | mint | mint cell not given back as it was |
| 32 | mint | the claim spends existing tokens of this kind |
| 33 | mint | token cell data too short |
| 34 | mint | tokens minted to someone nothing is owed to |
| 35 | mint | minted amount differs from what is owed |
| 36 | mint | unreadable result cell |
| 37 | mint | nothing owed: no result burned in the transaction pays this token |
| 60 | duel | bad args (not 32, 64 or 133 bytes), or a new duel whose id is not its offer transaction's first input |
| 61 | duel | transaction shape not allowed (more than one duel cell, a duel cell of other args, or a resolve that spends anything but the duel cell and its stakes) |
| 62 | duel | invalid offer or match data |
| 63 | duel | the player this step needs did not sign |
| 64 | duel | a Ledger card brought is not held |
| 65 | duel | a malformed stake cell, or one that names another duel |
| 66 | duel | the stakes in or out are not exactly the duel's |
| 67 | duel | the duel cell is not locked by the duel itself |
| 68 | duel | no action, or an unknown one, in the witness |
| 69 | duel | the next match is not what this step must produce |
| 70 | duel | too early: the deadline has not passed (`since`) |
| 71 | duel | a reveal that does not match its commitment |
| 72 | duel | a tape on another seed or loadout, or one the replay refuses |
| 73 | duel | the resolution does not pay what each side is owed, in plain cells or cells of the owed token with 16 bytes of data |
| 74 | duel | the match's block missing from `header_deps` |
| 75 | duel (lock) | a stake moved without its own duel cell in the transaction |
| 76 | duel | the duel cell lost capacity |
| 77 | duel | an offer or accept by a side whose lock has more than 64 bytes of args |
| 78 | duel | an offer or accept by a side whose lock runs the duel code (any hash type), such as the duel cell's own lock |
| 79 | duel | an accept that changes the duel cell's capacity |
| 80 | result | bad args (not 97 bytes) |
| 81 | result | an input that is neither this lock's cell nor a mint cell |
| 82 | result | the player is not paid back the cells' capacity (less 0.01 CKB), in cells they can spend |
| 83 | result | arithmetic overflow |
| 84 | result | a malformed script |
| 85 | result | a result that pays tokens, spent without the mint cell for that token |
| 86 | result | unreadable result cell data |
| 90–96 | offer | see [Card offers on L1](#card-offers-on-l1) |

## Cost

A whole run replays in about 0.6–1.2 M cycles in the tests, and a claim takes about 0.11 M. A duel reveal (one replay) takes about 1.1 M and a resolution about 0.4 M. On testnet, closing a cleared 9-fight run took 2.71 M cycles including the signature check. The earlier TypeScript engine needed about 30 M cycles in ckb-js-vm for the replay alone. These figures predate the smaller build of 2026-12-14, whose BLAKE2b costs about 30–40% more cycles: closing a 37-action run went from about 1.0 M to about 1.3 M, and a 20,000-action padded tape from 11.8 M to 16.7 M. Fees did not change: the transaction pool weighs a transaction by the larger of its size and cycles × 0.000170571 bytes per cycle, and for these transactions the size is larger.

## Build and test

```bash
(cd embers-run && cargo build --release)    # needs clang and the riscv64imac-unknown-none-elf target
(cd embers-mint && cargo build --release)
(cd embers-duel && cargo build --release)
(cd embers-sponsor && cargo build --release)
(cd embers-result && cargo build --release)
(cd embers-offer && cargo build --release)
(cd tests && cargo test --release -- --nocapture)
```

The tests run the binaries and the real xUDT binary (`tests/deps/xudt_rce`, the one deployed on testnet, from [ckb-production-scripts](https://github.com/nervosnetwork/ckb-production-scripts), MIT) in CKB-VM through ckb-testtool: 134 pass, and 5 are ignored on purpose (known cases, below). They cover:

- honest closes of whole runs (with cycles), and every way a close can be wrong;
- opening with and without the cards held, including someone else's card and the wrong card;
- honest claims of a card and of shards for several players at once;
- claims that mint too much, mint to the wrong lock, keep the mint cell, mint with nothing burned, or mint the wrong token; a mint cell spent with nothing owed (37);
- xUDT refusing to mint without the mint cell;
- a whole close-then-claim flow, signed and keyless;
- the keyless result lock: a claim with no signature; the CKB going elsewhere, or as too much fee; change in a cell the player might not spend; a foreign input; a paying result burned with no mint or another token's mint; a result that pays nothing released to its player;
- a whole duel (offer, accept, commit, reveal, resolve), and each way to cheat it: staking less, bringing a card not held, offering or cancelling in someone else's name, accepting as someone not named, changing the terms, committing for the other side or twice, faking the seed source, revealing a copied tape or one on another seed, recording a result the replay does not give, closing or resolving early, paying the loser, dropping a stake, and moving a stake without its duel;
- offers on L1: anyone takes the card by paying the seller; the seller is paid in full in a coin cell at the offer's own index (short by one unit, payment in another token, CKB kept beyond the allowance, odd coin data, or full payment at another index: all refused); the coin cannot be the card itself; one payment takes one offer; only the seller takes the card back unpaid; malformed args are refused;
- attacks ([`tests/src/adversarial.rs`](tests/src/adversarial.rs)): on each script alone and on several scripts in one transaction. A duel's stakes are bound to that duel, and its id cannot be chosen; a payout cannot be wrapped in a type; a resolve cannot share outputs with an offer; one payment cannot take two offers across hash types or deployments; look-alike coins, capacity in cells with data, two mint cells, mints of another game, sponsor duplicates at the read boundary, forged pools, tape tricks. Each asserts the script's error code. Tests named `note_…` show behaviour the design accepts (anyone may return a pool; one card token opens many runs). A pass-through mint cell no longer mints a look-alike token: `mint_cell_cannot_mint_a_lookalike_token` (37, since the fix of R3-V2; a note before). One test is `#[ignore]` as KNOWN: with the real anyone-can-pay lock (`tests/deps/anyone_can_pay`), a seller under that lock loses the card unpaid; the page refuses such wallets;
- the second round of attacks ([`tests/src/adversarial2.rs`](tests/src/adversarial2.rs)): hash types and script roles (a script's hash is the same as a lock and as a type), cells made outside the scripts' own transactions, locks anyone can unlock, and several scripts in one transaction. Two tests are `#[ignore]` as KNOWN: a duel side under the anyone-can-pay lock can have its offer cancelled by anyone, who takes the stake, or its commit forged. The scripts cannot tell such a lock from a signed one, so the page refuses wallets whose lock anyone can unlock, at connect, for every flow;
- the third round ([`tests/src/adversarial3.rs`](tests/src/adversarial3.rs)): the engine and tape replay (a fuzz over 240 seeds and 6 loadouts), the result → mint path, seeds, duel replay (ties, loadouts, late reveals), shared cells, and more combinations. Three tests were `#[ignore]` as VULN, economic cases the scripts allowed. The mint-cell case was fixed after round 5. The other two are still ignored: a fix needs a change to `embers-run`, and a redeploy of it changes the type hash of every card and of Ash shards on testnet, since their types derive from the mint lock.
  - `run_open_many_runs_and_keep_the_legendary_commission`: a player opens many runs in one transaction, keeps the best commission and abandons the rest, so the 70/25/5 split is the player's choice. A fix needs an entry fee or a forfeited deposit per run.
  - `mint_cells_cannot_be_cycled_with_nothing_owed` (before: `mint_cells_cycled_by_anyone_with_nothing_owed`): anyone could spend every mint cell and give it back, with nothing owed, and pending claims failed for the price of fees. Fixed after round 5: such a spend is refused (37), and `embers-mint` was redeployed. Several attack tests now accept 37 as well as their own code: the mint lock may refuse first, and the order of script groups decides which error the node reports.
  - `engine_payout_pick_is_chosen_by_the_player`: with Debt, free Reorders change the state hash, which picks the lower-tier card a cleared run pays. Same tier; a fix would derive the pick from the seed only.
- the fourth round ([`tests/src/adversarial4.rs`](tests/src/adversarial4.rs)): the third-party async-claim-lock (`tests/deps/async_claim_lock`, the binary deployed on testnet) holding an Embers card (a Fiber trade) or EMB (bounty path B): who can take the card, the coin or the CKB, refunds and `since`, preimage and flag tricks, and the claim lock next to Embers scripts in one transaction; then the sponsor pool's lifecycle and duel and run combinations. One fix: `duel_fat_accepter_lock_is_refused` (77). Tests named `note_…` show what verifies but takes nothing (after expiry both the claim and the refund verify; a claim cell with reserved flag bits can never move; a pool too small for its list stops granting but can still return).
- the fifth round ([`tests/src/adversarial5.rs`](tests/src/adversarial5.rs)): the lock-args rule of round 4. What the check reads, locks that pass it but can never be paid (the duel cell's own zero lock, under `data2` and `data1`), the game's other locks as a side, and what the page's capacities do to each side. Two fixes: `duel_zero_lock_accepter_is_refused` and `duel_data1_zero_lock_accepter_is_refused` (78), and `duel_accept_keeps_the_cells_capacity` (79). Also `duel_lock_limit_has_no_side_door`, `duel_64_byte_sides_cancel_commit_and_get_paid_back`, `duel_zero_lock_cannot_offer`, and a card bought from an offer cell in the accept itself, which does not count as held (64).
- the sponsor pool: a grant pays the player directly and lists them; the same address gets one grant (also when it is found deep in a list of 120, past the chunk the script reads at once); the list cannot be rewritten; each pool cell serves its share of addresses; grants must be exactly as the pool says (the amount, the pool keeping enough, no data on the grant cell, no grant to the pool itself, no third output, no second input); the pool can only go back to the sponsor.

On-chain scripts in [`scripts/chain/`](../scripts/chain/):

- `deploy.mts` deploys both binaries and creates one mint cell per token.
- `deploy-engine.mts` redeploys the three scripts built from the engine (run, mint and duel) in one code transaction, plus 7 new mint cells, and keeps the result lock, the offer lock and the sponsor pool ([DEPLOY.md](../DEPLOY.md#redeploying-a-script)).
- `deploy-mint.mts` redeploys only the mint lock and creates 7 new mint cells. It keeps the run code cell, and updates the run args, every token's mint lock hash and type hash, and the duel's type args in `deployments/testnet.json`, with the old values under `previous` ([DEPLOY.md](../DEPLOY.md#redeploying-a-script)).
- `deploy-result.mts` deploys the keyless result lock. `deploy-duel.mts` deploys the duel script; `duel-cleanup.mts` withdraws a wallet's open offers and settles its matches that can be settled; `duel-e2e.mts` plays a whole duel between two wallets with the game's own builders and shows the node refusing a commit for the other side (63), a copied tape (71) and a resolution paying the loser (73).
- `deploy-sponsor.mts [partitions] [CKB per pool]` deploys the sponsor lock and funds one pool cell per partition (defaults 1 and 10,000), after returning any old pool cells to the sponsor. `grant-twice.mts` takes a wallet that already had its grant and shows the node refusing a second one (52).
- `deploy-offer.mts` deploys the offer lock. `withdraw-offers.mts` withdraws all of a wallet's offers; `tidy-tokens.mts` recovers CKB stuck in oversized token cells.
- `reclaim-code.mts <txHash:index> …` takes back the CKB of a superseded code cell, only when no live cell uses that code as its lock or type under any hash type ([DEPLOY.md](../DEPLOY.md#redeploying-a-script)).
- `attack-testnet.mts` builds attack transactions with the game's own builders and dry-runs them on the testnet node, which must refuse each one ([reports/attacks-testnet.json](../reports/attacks-testnet.json)).
- `e2e.mts` plays runs on testnet until one wins a card, opens a run that brings that card, and shows the node refusing a forged result, an over-mint and a card not held.

Built with rustc 1.97.0 and clang 18. Another toolchain may not give a byte-identical binary, so compare the data hash of your own build before relying on it.

`embers-result`, `embers-sponsor` and `embers-offer` use raw syscalls into fixed buffers and no allocator, which keeps them at 4.9 KB, 4.0 KB and 4.2 KB.

Build notes: CKB-VM has no atomic instructions, so the scripts read molecule data through readers and never clone a `bytes::Bytes` (its reference count is atomic). Script hashes are computed without the molecule library (`cells::script_hash`, checked against ckb-types in the tests). The linker drops the unwind tables (`discard.ld`), about 6 KB of capacity per script. The engine hashes with its own BLAKE2b, written for size ([engine README](../engine/README.md#blake2b)): its compression is 590 bytes of RISC-V instead of the reference crate's 5,124.

## Not yet

- `since` is judged by the median time of the last 37 blocks, a few minutes behind the clock: a deadline can be acted on about 5 minutes after it passes (the page waits that long).
- A deadline is enforced when someone acts on it: a player can still commit late if nobody has closed the commit window. Close it at the deadline to stop that.
- The stake cells' CKB goes to the winner with the tokens (about 170 CKB per stake). Paying only the tokens would make the winner fund a new cell for the loser's tokens.
- The seed of a solo run can be searched offline before closing. A duel gives both players the same seed and the same time, so the search is fair there.
- Two economic cases of the third round of attacks (above): many runs opened at once make the commission a choice; the lower-tier pick under Debt can be chosen. See [SECURITY.md](../SECURITY.md#known-not-fixed).
