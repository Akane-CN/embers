# Test dependencies

`xudt_rce` is the xUDT type script from [nervosnetwork/ckb-production-scripts](https://github.com/nervosnetwork/ckb-production-scripts) (MIT License, Copyright (c) Nervos Network), byte for byte as deployed on the CKB testnet: cell `0xbf6fb538763efec2a70a6a3dcb7242787087e1030c4e7d86585bc63a9d337f5f` index 0, data hash `0x50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95`. The tests run it in CKB-VM next to the Embers scripts.

`async_claim_lock` is the claim cell lock of [fiber-claim-cell](https://github.com/Akane-CN/fiber-claim-cell) (RFC 0001, Apache License 2.0), byte for byte as deployed on the CKB testnet: cell `0xb367c3c1a9b840df3c4ea5838ec2190a1a6a16f61da9961912c38d5dd520e186` index 0, data hash `0x8db24f4dc53d59e572397ee60c9fb1783f7a15cb22908b85ce329edca71de623`. The first sponsor lock paid grants through it; the current one pays grants straight to the player's address, so no test loads it any more. It is kept for reference.
