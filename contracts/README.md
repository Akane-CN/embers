English | [中文](README.zh-CN.md)

# Embers · on-chain scripts

Six CKB scripts; `embers-run`, `embers-mint` and `embers-duel` are built from the same Rust rules engine the browser runs as WebAssembly:

- **`embers-run`** (type script) replays a run's tape on chain and certifies the result in a cell. It also checks, when a run opens, that the player holds the Ledger cards the run brings.
- **`embers-mint`** (lock) guards the token mints. Each Ledger card and the Ash shards are xUDT tokens whose owner is this lock. Anyone can spend a mint cell without a signature, but only to mint exactly what the result cells burned in the same transaction earn. No operator holds a key that can mint.
- **`embers-duel`** (type and lock) runs same-seed duels with staked Ledger cards: commit, reveal (replayed on chain), and the winner takes both stakes (see [below](#duels-same-seed-staked-ledger-cards)).
- **`embers-sponsor`** (lock) holds a sponsor's pool of testnet CKB, so that a player with none can start: anyone, with no signature, can pay a fixed grant from a pool cell straight to a player's address, once per address (see [below](#new-players-with-no-ckb-the-sponsor-pool)).
- **`embers-result`** (lock) holds a recorded result so that anyone can claim it with no signature, but only for its player and only with the mint that pays it: a run costs one signature (see [below](#a-run-on-chain)).
- **`embers-offer`** (lock) holds a card listed for sale: anyone takes it, with no signature from the seller, in one transaction that pays the seller its price in the game coin; the seller's own input takes it back (see [below](#card-offers-on-l1)).

## Deployed on testnet

| | Code hash (data hash of the binary) | Cell dep | Size |
| --- | --- | --- | --- |
| `embers-run` | `0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a` | `0x43a00903…1d8d` index 0 | 46,120 B |
| `embers-mint` | `0xc78c1ff741e4912cd1a3dc0e33ac788d5e42624700600b988916738564f171a3` | `0x43a00903…1d8d` index 1 | 26,320 B |
| `embers-duel` | `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5` | `0x412b0fd2…4792` index 0 | 60,344 B |
| `embers-sponsor` | `0xd2fd5f5a0a19361a72fc105d52344b1e8be520ab62de2f254fd6435bfd01a37f` | `0x0eb3e23a…fd3e` index 0 | 4,048 B |
| `embers-result` | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | `0xb0d74bdb…5460` index 0 | 4,912 B |
| `embers-offer` | `0x11b67e5c600707ff25d26d1acf755664da4149e3a714125f4430ea2c927d6d36` | `0xded10dbf…fb08` index 0 | 4,296 B |
| xUDT (standard, by type id) | `0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb` | `0xbf6fb538…7f5f` index 0 | |

All six scripts use `hash_type = data2` (CKB-VM v2) and are referenced by data hash, not type id: a code hash names exactly one binary and ruleset, and nobody can swap it. A new ruleset is a new deployment. The full record, including every token's type hash and its mint lock args, is in [deployments/testnet.json](deployments/testnet.json); it also keeps the first deployment (v1, without tokens) under `previous`.

Run type script args: `embers-mint code hash ‖ xUDT code hash ‖ xUDT hash type` (65 bytes).

| Token | xUDT type hash |
| --- | --- |
| L1 Star Chart Fragment | `0xb307f6f9…a81d` |
| L2 Brass Gear | `0xfb3fa983…dc0c` |
| L3 Vigil Candle | `0x40fef746…0fc6` |
| L4 Ledger of the Dead | `0x548aae7b…70a9` |
| L5 Mirrored Contract | `0x01f255b5…6a6b` |
| L6 The Nameless Leaf | `0xb7395236…caaa` |
| Ash shard | `0x4a634667…f3a2` |

End-to-end on testnet: [reports/chain-e2e.json](../reports/chain-e2e.json).

## A run on chain

1. **Open.** A transaction creates a *run cell* (type `embers-run`, the player's lock). Its data names the rules version, the player's lock hash and the starting Ledger cards. For each card, the transaction must spend at least one of that card's tokens from the player's own lock; the tokens go back to the player in the same transaction.
2. **Seed and commission.** The seed is BLAKE2b of the hash of the block that committed the run cell and the run cell's out point (RULES §12). The commission is drawn from that seed: Common 70%, Rare 25%, Legendary 5%. Nobody knows either before the block exists.
3. **Play.** Off chain, in the browser. Every action is 1–4 bytes on the tape.
4. **Close.** A transaction consumes the run cell and creates one *result cell* of the same type. The tape goes in the witness (`WitnessArgs.input_type`) and the opening block in `header_deps`. `embers-run` checks that the tape belongs to this run cell (block, out point, Ledger cards, rules version), replays all of it, and requires the result cell's data to be byte for byte what the replay gives: commission, status, fights passed, Embers, Debt, settlement, final state hash, tape hash.
5. **Claim.** A transaction burns the result cell and spends the mint cell of the token it pays. `embers-mint` requires the mint cell to come back (same lock, no less capacity, no type, no data). It also requires the outputs to mint exactly the payout, to the player's lock:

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

**`embers-duel`** is one binary with two roles. As the **type** of a duel cell (args: run type code hash ‖ run type args, 97 bytes) it runs the duel; as the **lock** of a stake cell (args: the staker's lock hash) it lets the stake move only in a transaction that spends a duel cell, whose type then checks every stake in it. Layouts and ranking: [`embers-core/src/duel.rs`](../engine/crates/embers-core/src/duel.rs).

1. **Offer.** A creates a duel cell and one stake cell holding exactly the staked tokens, and names the stake B must put up (and, if A wants, who B is). A signs and must hold every Ledger card A brings. A can **withdraw** (cancel) until someone accepts.
2. **Accept.** B turns the offer into a *match*: same terms, B's lock hash and the cards B brings, and B's own stake cell. B signs and must hold the cards. The match's seed is the block that commits it and its out point (RULES §12): neither side knows it before.
3. **Commit.** Each player plays the seed and posts `blake2b(lock hash ‖ salt ‖ tape)`. The first commit (or close) records the seed source from `header_deps`, so nobody can choose it.
4. **Close.** If one side has not committed when the commit window ends, anyone can close it (the duel cell's `since` must be at least the deadline, an absolute timestamp).
5. **Reveal.** Once both committed (or the window closed), anyone holding a player's salt and tape reveals it; the script checks the commitment and the seed, replays the whole tape and records the result in the match.
6. **Resolve.** Once both revealed, or after the reveal window: the winner takes **both stake cells** (the tokens and the CKB holding them). Ranking: cleared, then total settlement, then Embers left. A tie, or nobody revealed, returns each stake. Only one revealed: that player wins. The duel cell's capacity is A's deposit and always goes back to A.

Deployed: code hash `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5`, cell dep `0x412b0fd2…4792` index 0, 60,344 B. End-to-end on testnet, with the game's own transaction builders and two wallets: [reports/chain-duel-e2e.json](../reports/chain-duel-e2e.json).

## Card offers on L1

**`embers-offer`** is the lock of an *offer cell*: a Ledger card (or any token) listed for sale at a price in the game coin. A player's coin may be in a Fiber channel or on L1, and nobody should have to open or close a channel to buy, so a listing can be bought both ways ([docs/FIBER.md](../docs/FIBER.md#card-trades-buy-on-l1-or-over-fiber)). This lock is the L1 way.

1. **List.** The seller moves the card into an offer cell, with one signature. The cell holds the card's own token cell capacity plus an allowance of 150 CKB: about 292 CKB for a card under a standard lock.
2. **Buy.** Anyone, with no signature from the seller, in one transaction: the offer cell and the buyer's coin cells in; the card to the buyer, the price to the seller, coin change back to the buyer. The buyer signs once (for the coin cells), and the seller need not be online. The seller gets back a 142 CKB cell holding the payment. The rest of the offer cell's CKB, less the fee, stays in the buyer's card cell, so a buyer with only coin cells and no spare CKB can still buy.
3. **Withdraw, or sell over Fiber.** Any transaction with an input under the seller's own lock releases the offer cell. That is how the seller takes the card back, and how the seller's page moves it into a claim lock for a buyer who pays over Fiber. Change from that input comes back as a plain cell.

The rules:
- **Seller.** If any input has the seller's lock, anything goes: the seller signed.
- **Buy.** Otherwise:
  - the transaction has exactly one input under this lock code (any args), so one payment cannot count for two offers;
  - the outputs to the seller that count are plain cells (no type, no data) and coin cells (type hash = the coin, data exactly 16 bytes), which the seller can always spend;
  - their coin amounts add up to at least the price, and their capacity to at least the offer cell's capacity less the allowance.
- **The card may go anywhere.** Whoever pays takes it.

Args (88 bytes): seller lock hash (32) ‖ coin type hash (32) ‖ price (u128 LE, 16) ‖ allowance in shannons (u64 LE, 8).

| Code | Meaning |
| --- | --- |
| 1 | syscall error |
| 90 | bad args (not 88 bytes) |
| 91 | more than one offer in the transaction |
| 92 | underpaid, including payment in another token or in coin cells with non-standard data |
| 93 | the offer cell's CKB not returned to the seller, beyond the allowance |
| 94 | arithmetic overflow |
| 95 | a malformed script |

| | |
| --- | --- |
| `embers-offer` code hash | `0x11b67e5c600707ff25d26d1acf755664da4149e3a714125f4430ea2c927d6d36` (`data2`, 4,296 B) |
| Cell dep | `0xded10dbfa929d051dc43c4f9bcf1db6668009cbb0c6056f781164dd12f4ffb08` index 0 |
| Deploy | about 4,300 CKB: `TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts` |

End-to-end on testnet, through the real pages: a card bought on L1 in one transaction, one bought over Fiber from an offer cell, and one sold to the operator's shop ([reports/market-l1.json](../reports/market-l1.json), [reports/market-fiber.json](../reports/market-fiber.json), [reports/shop.json](../reports/shop.json)).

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
| 60 | duel | bad args (neither 32 nor 97 bytes) |
| 61 | duel | transaction shape not allowed (more than one duel cell, or a duel cell of other args) |
| 62 | duel | invalid offer or match data |
| 63 | duel | the player this step needs did not sign |
| 64 | duel | a Ledger card brought is not held |
| 65 | duel | a malformed stake cell |
| 66 | duel | the stakes in or out are not exactly the duel's |
| 67 | duel | the duel cell is not locked by the duel itself |
| 68 | duel | no action, or an unknown one, in the witness |
| 69 | duel | the next match is not what this step must produce |
| 70 | duel | too early: the deadline has not passed (`since`) |
| 71 | duel | a reveal that does not match its commitment |
| 72 | duel | a tape on another seed or loadout, or one the replay refuses |
| 73 | duel | the resolution does not pay what each side is owed |
| 74 | duel | the match's block missing from `header_deps` |
| 75 | duel (lock) | a stake moved with no duel cell in the transaction |
| 76 | duel | the duel cell lost capacity |
| 80 | result | bad args (not 97 bytes) |
| 81 | result | an input that is neither this lock's cell nor a mint cell |
| 82 | result | the player is not paid back the cells' capacity (less 0.01 CKB), in cells they can spend |
| 83 | result | arithmetic overflow |
| 84 | result | a malformed script |
| 85 | result | a result that pays tokens, spent without the mint cell for that token |
| 86 | result | unreadable result cell data |
| 90–95 | offer | see [Card offers on L1](#card-offers-on-l1) |

## Cost

A whole run replays in about 0.6–1.2 M cycles in the tests, and a claim takes about 0.11 M. A duel reveal (one replay) takes about 1.1 M and a resolution about 0.4 M. On testnet, closing a cleared 9-fight run took 2.71 M cycles including the signature check. The earlier TypeScript engine needed about 30 M cycles in ckb-js-vm for the replay alone.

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

The tests run the binaries and the real xUDT binary (`tests/deps/xudt_rce`, the one deployed on testnet, from [ckb-production-scripts](https://github.com/nervosnetwork/ckb-production-scripts), MIT) in CKB-VM through ckb-testtool. They cover:

- honest closes of whole runs (with cycles), and every way a close can be wrong;
- opening with and without the cards held, including someone else's card and the wrong card;
- honest claims of a card and of shards for several players at once;
- claims that mint too much, mint to the wrong lock, keep the mint cell, mint with nothing burned, or mint the wrong token;
- xUDT refusing to mint without the mint cell;
- a whole close-then-claim flow, signed and keyless;
- the keyless result lock: a claim with no signature; the CKB going elsewhere, or as too much fee; change in a cell the player might not spend; a foreign input; a paying result burned with no mint or another token's mint; a result that pays nothing released to its player;
- a whole duel (offer, accept, commit, reveal, resolve), and each way to cheat it: staking less, bringing a card not held, offering or cancelling in someone else's name, accepting as someone not named, changing the terms, committing for the other side or twice, faking the seed source, revealing a copied tape or one on another seed, recording a result the replay does not give, closing or resolving early, paying the loser, dropping a stake, and moving a stake without its duel;
- offers on L1: anyone takes the card by paying the seller; the seller is paid in full in cells they can spend (short by one unit, payment in another token, CKB kept beyond the allowance, or odd coin data: all refused); one payment takes one offer; only the seller takes the card back unpaid; malformed args are refused;
- the sponsor pool: a grant pays the player directly and lists them; the same address gets one grant (also when it is found deep in a list of 120, past the chunk the script reads at once); the list cannot be rewritten; each pool cell serves its share of addresses; grants must be exactly as the pool says (the amount, the pool keeping enough, no data on the grant cell, no grant to the pool itself, no third output, no second input); the pool can only go back to the sponsor.

On-chain scripts in [`scripts/chain/`](../scripts/chain/):

- `deploy.mts` deploys both binaries and creates one mint cell per token.
- `deploy-result.mts` deploys the keyless result lock. `deploy-duel.mts` deploys the duel script; `duel-cleanup.mts` withdraws a wallet's open offers and settles its matches that can be settled; `duel-e2e.mts` plays a whole duel between two wallets with the game's own builders and shows the node refusing a commit for the other side (63), a copied tape (71) and a resolution paying the loser (73).
- `deploy-sponsor.mts [partitions] [CKB per pool]` deploys the sponsor lock and funds one pool cell per partition (defaults 1 and 10,000), after returning any old pool cells to the sponsor. `grant-twice.mts` takes a wallet that already had its grant and shows the node refusing a second one (52).
- `deploy-offer.mts` deploys the offer lock. `withdraw-offers.mts` withdraws all of a wallet's offers; `tidy-tokens.mts` recovers CKB stuck in oversized token cells.
- `e2e.mts` plays runs on testnet until one wins a card, opens a run that brings that card, and shows the node refusing a forged result, an over-mint and a card not held.

Built with rustc 1.97.0 and clang 18. Another toolchain may not give a byte-identical binary, so compare the data hash of your own build before relying on it.

`embers-result`, `embers-sponsor` and `embers-offer` use raw syscalls into fixed buffers and no allocator, which keeps them at 4.9 KB, 4.0 KB and 4.3 KB.

Build notes: CKB-VM has no atomic instructions, so the scripts read molecule data through readers and never clone a `bytes::Bytes` (its reference count is atomic). Script hashes are computed without the molecule library (`cells::script_hash`, checked against ckb-types in the tests). The linker drops the unwind tables (`discard.ld`), about 6 KB of capacity per script.

## Not yet

- `since` is judged by the median time of the last 37 blocks, a few minutes behind the clock: a deadline can be acted on about 5 minutes after it passes (the page waits that long).
- A deadline is enforced when someone acts on it: a player can still commit late if nobody has closed the commit window. Close it at the deadline to stop that.
- The stake cells' CKB goes to the winner with the tokens (about 170 CKB per stake). Paying only the tokens would make the winner fund a new cell for the loser's tokens.
- The seed of a solo run can be searched offline before closing. A duel gives both players the same seed and the same time, so the search is fair there.
