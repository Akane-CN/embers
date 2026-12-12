English | [中文](README.zh-CN.md)

# Embers · on-chain scripts

Four CKB scripts; `embers-run`, `embers-mint` and `embers-duel` are built from the same Rust rules engine the browser runs as WebAssembly:

- **`embers-run`** (type script) replays a run's tape on chain and certifies the result in a cell. It also checks, when a run opens, that the player holds the Ledger cards the run brings.
- **`embers-mint`** (lock) guards the token mints. Each Ledger card and the Ash shards are xUDT tokens whose owner is this lock. Anyone can spend a mint cell without a signature, but only to mint exactly what the result cells burned in the same transaction earn. No operator holds a key that can mint.
- **`embers-duel`** (type and lock) runs same-seed duels with staked Ledger cards: commit, reveal (replayed on chain), and the winner takes both stakes (see [below](#duels-same-seed-staked-ledger-cards)).
- **`embers-sponsor`** (lock) holds a sponsor's pool of testnet CKB, so that a player with none can start: anyone can turn a pool cell into a fixed grant paid through a fiber-claim-cell claim cell (see [below](#new-players-with-no-ckb-the-sponsor-pool)).

## Deployed on testnet

| | Code hash (data hash of the binary) | Cell dep | Size |
| --- | --- | --- | --- |
| `embers-run` | `0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a` | `0x43a00903…1d8d` index 0 | 46,120 B |
| `embers-mint` | `0xc78c1ff741e4912cd1a3dc0e33ac788d5e42624700600b988916738564f171a3` | `0x43a00903…1d8d` index 1 | 26,320 B |
| `embers-duel` | `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5` | `0x412b0fd2…4792` index 0 | 60,344 B |
| `embers-result` | `0x744a46cf39411a1d445fe5b8779148e8c4b7f07833254989997ab9a06743653e` | `0xb0d74bdb…5460` index 0 | 4,912 B |
| xUDT (standard, by type id) | `0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb` | `0xbf6fb538…7f5f` index 0 | |

Both scripts use `hash_type = data2` (CKB-VM v2) and are referenced by data hash, not type id: a code hash names exactly one binary and ruleset, and nobody can swap it. A new ruleset is a new deployment. The full record, including every token's type hash and its mint lock args, is in [deployments/testnet.json](deployments/testnet.json); it also keeps the first deployment (v1, without tokens) under `previous`.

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

A player who holds no CKB at all can still play on chain and be paid. **`embers-sponsor`** is a lock for pool cells funded by a sponsor. It works with fiber-claim-cell's **async-claim-lock** (RFC 0001), the claim cell from Chest Hunt, already deployed on testnet:

1. **Grant.** Anyone, with no signature, turns a pool cell into the pool cell back plus a claim cell. The claim cell pays exactly the grant (1,000 testnet CKB) to the new player, and can be refunded only to the sponsor, after an expiry at most 30 days away. The pool cell must be the transaction's only input, and the fee comes out of the pool, at most 0.01 CKB.
2. **Claim.** The page claims the claim cell into the player's wallet with a preimage only it knows. The claim lock takes the fee out of the cell itself, so the player needs no CKB and signs nothing.
3. The player now plays like anyone else: open, record, claim. If nobody claims a grant, the claim cell goes back to the sponsor after its expiry.

The pool can also be returned whole to the sponsor, by anyone, in a transaction with one output to the sponsor's lock.

| | |
| --- | --- |
| `embers-sponsor` code hash | `0x1289ce237f2f1a7a5467de2f46f835b3debdaa2fd63b1d1bcc16e55d3eb8d52a` (`data2`, 17,592 B) |
| Cell dep | `0x31e0eda8…6fda` index 0 |
| Pool cells | 3 × 10,000 testnet CKB ([funding tx](https://testnet.explorer.nervos.org/transaction/0x0035c6d5683a6d2c2dbba25eeee3ae194ef75c260c37ff02e886945c5f668e58)) |
| async-claim-lock | `0x8db24f4d…e623` (`data2`), cell dep `0xb367c3c1…e186` index 0, from [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) |
| Grant | 1,000 CKB per claim cell, refundable to the sponsor after 7 days (the script allows at most 30) |

Pool args (68 bytes): claim lock code hash ‖ the sponsor's lock hash, first 20 bytes ‖ grant (u64 LE, shannons) ‖ maximum window in seconds (u64 LE). The expiry is bounded by the header in `header_deps[0]`: an old header only brings the refund earlier, which favours the sponsor.

| Code | Meaning |
| --- | --- |
| 40 | bad args |
| 41 | the pool cell is not the only input |
| 42 | wrong number of outputs |
| 43 | the pool is not given back, or keeps too little |
| 44 | output 1 is not an async-claim-lock claim cell |
| 45 | the claim cell refunds to someone other than the sponsor |
| 46 | the claim cell does not pay exactly the grant |
| 47 | expiry not an absolute timestamp, or too late |
| 48 | no header in `header_deps` |
| 49 | type or data where none is allowed |
| 50 | a return that does not go to the sponsor |

Anyone can draw grants, and there is no per-player limit: that is fine on testnet, where the sponsor refills the pool from the faucet. Mainnet would need a limit, for example one grant per run cell.

## Duels: same seed, staked Ledger cards

**`embers-duel`** is one binary with two roles. As the **type** of a duel cell (args: run type code hash ‖ run type args, 97 bytes) it runs the duel; as the **lock** of a stake cell (args: the staker's lock hash) it lets the stake move only in a transaction that spends a duel cell, whose type then checks every stake in it. Layouts and ranking: [`embers-core/src/duel.rs`](../engine/crates/embers-core/src/duel.rs).

1. **Offer.** A creates a duel cell and one stake cell holding exactly the staked tokens, and names the stake B must put up (and, if A wants, who B is). A signs and must hold every Ledger card A brings. A can **withdraw** (cancel) until someone accepts.
2. **Accept.** B turns the offer into a *match*: same terms, B's lock hash and the cards B brings, and B's own stake cell. B signs and must hold the cards. The match's seed is the block that commits it and its out point (RULES §12): neither side knows it before.
3. **Commit.** Each player plays the seed and posts `blake2b(lock hash ‖ salt ‖ tape)`. The first commit (or close) records the seed source from `header_deps`, so nobody can choose it.
4. **Close.** If one side has not committed when the commit window ends, anyone can close it (the duel cell's `since` must be at least the deadline, an absolute timestamp).
5. **Reveal.** Once both committed (or the window closed), anyone holding a player's salt and tape reveals it; the script checks the commitment and the seed, replays the whole tape and records the result in the match.
6. **Resolve.** Once both revealed, or after the reveal window: the winner takes **both stake cells** (the tokens and the CKB holding them). Ranking: cleared, then total settlement, then Embers left. A tie, or nobody revealed, returns each stake. Only one revealed: that player wins. The duel cell's capacity is A's deposit and always goes back to A.

Deployed: code hash `0x5d9688c7209a3ca4b958e956a339c5c334eca24fb5769e59a9703997d2880fd5`, cell dep `0x412b0fd2…4792` index 0, 60,344 B. End-to-end on testnet, with the game's own transaction builders and two wallets: [reports/chain-duel-e2e.json](../reports/chain-duel-e2e.json).

## Exit codes

| Code | Script | Meaning |
| --- | --- | --- |
| 1 | both | syscall error (for example, the opening block missing from `header_deps`) |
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

## Cost

A whole run replays in about 0.6–1.2 M cycles in the tests, and a claim takes about 0.11 M. A duel reveal (one replay) takes about 1.1 M and a resolution about 0.4 M. On testnet, closing a cleared 9-fight run took 2.71 M cycles including the signature check. The earlier TypeScript engine needed about 30 M cycles in ckb-js-vm for the replay alone.

## Build and test

```bash
(cd embers-run && cargo build --release)    # needs clang and the riscv64imac-unknown-none-elf target
(cd embers-mint && cargo build --release)
(cd embers-duel && cargo build --release)
(cd embers-sponsor && cargo build --release)
(cd embers-result && cargo build --release)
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
- a whole duel (offer, accept, commit, reveal, resolve), and each way to cheat it: staking less, bringing a card not held, offering or cancelling in someone else's name, accepting as someone not named, changing the terms, committing for the other side or twice, faking the seed source, revealing a copied tape or one on another seed, recording a result the replay does not give, closing or resolving early, paying the loser, dropping a stake, and moving a stake without its duel.

On-chain scripts in [`scripts/chain/`](../scripts/chain/):

- `deploy.mts` deploys both binaries and creates one mint cell per token.
- `deploy-result.mts` deploys the keyless result lock. `deploy-duel.mts` deploys the duel script; `duel-cleanup.mts` withdraws a wallet's open offers and settles its matches that can be settled; `duel-e2e.mts` plays a whole duel between two wallets with the game's own builders and shows the node refusing a commit for the other side (63), a copied tape (71) and a resolution paying the loser (73).
- `e2e.mts` plays runs on testnet until one wins a card, opens a run that brings that card, and shows the node refusing a forged result, an over-mint and a card not held.

Built with rustc 1.97.0 and clang 18. Another toolchain may not give a byte-identical binary, so compare the data hash of your own build before relying on it.

`embers-result` uses raw syscalls into fixed buffers and no allocator, which keeps it at 4.9 KB.

Build notes: CKB-VM has no atomic instructions, so the scripts read molecule data through readers and never clone a `bytes::Bytes` (its reference count is atomic). Script hashes are computed without the molecule library (`cells::script_hash`, checked against ckb-types in the tests). The linker drops the unwind tables (`discard.ld`), about 6 KB of capacity per script.

## Not yet

- `since` is judged by the median time of the last 37 blocks, a few minutes behind the clock: a deadline can be acted on about 5 minutes after it passes (the page waits that long).
- A deadline is enforced when someone acts on it: a player can still commit late if nobody has closed the commit window. Close it at the deadline to stop that.
- The stake cells' CKB goes to the winner with the tokens (about 170 CKB per stake). Paying only the tokens would make the winner fund a new cell for the loser's tokens.
- The seed of a solo run can be searched offline before closing. A duel gives both players the same seed and the same time, so the search is fair there.
