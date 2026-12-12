// Deploys the sponsor pool lock and funds its pool cells, so that new players with no
// CKB can get one grant per address (see contracts/README). If a sponsor pool is already
// deployed, its pool cells are first returned to the sponsor (the lock's return shape,
// which needs no signature) and the old record is kept under `previous`.
//
//   (cd contracts/embers-sponsor && cargo build --release)
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-sponsor.mts [partitions] [CKB per pool]
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { SPONSOR_BIN, dep, loadDeployment, saveDeployment, send, setup } from "./common.mts";

const PARTITIONS = Number(process.argv[2] ?? 1);
const PER_POOL = BigInt(process.argv[3] ?? 10_000) * 100_000_000n;
const GRANT = 1_000n * 100_000_000n;
const RETURN_FEE = 100_000n;

const d = loadDeployment();
const { signer, client } = setup();
const { script: owner } = await signer.getRecommendedAddressObj();

// 1. Return the old pool cells, if any, to the sponsor.
if (d.sponsor) {
  const old = d.sponsor;
  const oldLock = ccc.Script.from({ codeHash: old.codeHash, hashType: "data2", args: old.args });
  for await (const cell of client.findCellsOnChain({ script: oldLock, scriptType: "lock", scriptSearchMode: "exact" }, "asc", 50)) {
    const back = ccc.Transaction.from({
      inputs: [{ previousOutput: cell.outPoint }],
      outputs: [{ lock: owner, capacity: cell.cellOutput.capacity - RETURN_FEE }],
      outputsData: ["0x"],
      cellDeps: [dep(old.cellDep)],
    });
    const hash = await client.sendTransaction(back);
    console.log(`returned ${ccc.fixedPointToString(cell.cellOutput.capacity)} CKB from an old pool cell: ${hash}`);
    await client.waitTransaction(hash, 0, 600_000);
  }
  d.previous = [...(d.previous ?? []), { sponsor: old }];
}

// 2. Deploy the lock.
const bin = readFileSync(SPONSOR_BIN);
const codeHash = ccc.hashCkb(bin);
console.log(`embers-sponsor ${bin.length} bytes ${codeHash}; balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);
const args = ccc.hexFrom(ccc.bytesConcat(ccc.bytesFrom(owner.hash()).slice(0, 20), ccc.numLeToBytes(GRANT, 8)));
const poolLock = ccc.Script.from({ codeHash, hashType: "data2", args });
const codeTx = ccc.Transaction.from({ outputs: [{ lock: owner }], outputsData: [ccc.hexFrom(bin)] });
await codeTx.completeInputsByCapacity(signer);
const code = await send(signer, codeTx, "deploy sponsor lock");

// 3. One pool cell per partition: data = partition ‖ partitions, then the granted list grows.
const poolTx = ccc.Transaction.from({
  outputs: Array.from({ length: PARTITIONS }, () => ({ lock: poolLock, capacity: PER_POOL })),
  outputsData: Array.from({ length: PARTITIONS }, (_, i) => ccc.hexFrom([i, PARTITIONS])),
});
await poolTx.completeInputsByCapacity(signer);
const pools = await send(signer, poolTx, `fund ${PARTITIONS} pool cell(s)`);

d.sponsor = {
  codeHash,
  hashType: "data2",
  cellDep: { txHash: code.hash, index: 0, depType: "code" },
  size: bin.length,
  args,
  grant: GRANT.toString(),
  partitions: PARTITIONS,
  fundedIn: pools.hash,
  sponsorLockHash: owner.hash(),
  deployedAt: new Date().toISOString(),
};
saveDeployment(d);
console.log("saved contracts/deployments/testnet.json");
process.exit(0);
