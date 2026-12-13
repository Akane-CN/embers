// The sponsor pool's grant (contracts/embers-sponsor): pure transaction building, shared by
// the page and the testnet scripts. A pool cell's data is partition ‖ partitions ‖ the first
// 20 bytes of each granted lock hash; a grant pays the receiver directly and appends it.
import { ccc } from "@ckb-ccc/core";

export type SponsorPool = { codeHash: string; args: string; grant: string; cellDep: { txHash: string; index: number }; partitions?: number };

/** What a grant may leave as fee (the lock allows 0.01 CKB). */
export const GRANT_FEE = 100_000n;
const ENTRY = 20;

export const poolLockOf = (s: SponsorPool) => ccc.Script.from({ codeHash: s.codeHash, hashType: "data2", args: s.args });

/** Which pool cell serves this lock: the first byte of its hash, modulo the partitions. */
export function partitionOf(lock: ccc.ScriptLike, partitions: number) {
  return ccc.bytesFrom(ccc.Script.from(lock).hash())[0] % partitions;
}

/** Whether a pool cell's data already lists this lock. */
export function alreadyGranted(poolData: ccc.HexLike, lock: ccc.ScriptLike) {
  const d = ccc.bytesFrom(poolData);
  const me = ccc.hexFrom(ccc.bytesFrom(ccc.Script.from(lock).hash()).slice(0, ENTRY));
  for (let at = 2; at + ENTRY <= d.length; at += ENTRY) if (ccc.hexFrom(d.slice(at, at + ENTRY)) === me) return true;
  return false;
}

/** The least a pool cell keeps after a grant, besides what its own cell occupies (a margin for the next ones). */
export const POOL_FLOOR = 200n * 100_000_000n;

/**
 * Whether a grant from this pool cell can be valid: the pool cell it gives back, with one more entry,
 * must still hold its own lock and data (and the floor), after the grant and the fee are paid out.
 */
export function canGrant(s: SponsorPool, pool: ccc.Cell) {
  const left = pool.cellOutput.capacity - BigInt(s.grant) - GRANT_FEE;
  const occupied = BigInt(8 + 32 + 1 + ccc.bytesFrom(pool.cellOutput.lock.args).length + ccc.bytesFrom(pool.outputData).length + ENTRY) * 100_000_000n;
  return left >= occupied && left >= POOL_FLOOR;
}

/** The grant: the pool cell in; the pool back with the receiver listed, and the grant to the receiver. */
export function grantTx(s: SponsorPool, pool: ccc.Cell, receiver: ccc.ScriptLike) {
  const grant = BigInt(s.grant);
  const lock = ccc.Script.from(receiver);
  const data = ccc.bytesConcat(pool.outputData, ccc.bytesFrom(lock.hash()).slice(0, ENTRY));
  return ccc.Transaction.from({
    inputs: [{ previousOutput: pool.outPoint }],
    outputs: [
      { lock: pool.cellOutput.lock, capacity: pool.cellOutput.capacity - grant - GRANT_FEE },
      { lock, capacity: grant },
    ],
    outputsData: [ccc.hexFrom(data), "0x"],
    cellDeps: [{ outPoint: s.cellDep, depType: "code" }],
  });
}
