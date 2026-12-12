/**
 * What a recorded run earns in Fiber bounty, and the checks behind it.
 *
 * The bounty is the operator's own policy, paid in CKB over Fiber. The Ledger
 * card or shards a run earns stay on L1 and are minted by the keyless mint lock
 * as before; the bounty comes on top.
 */
import { createHash } from "node:crypto";
import { ccc } from "fiber-claim-cell";

const CKB = 100_000_000n;

export type ResultFacts = {
  playerLockHash: ccc.Hex;
  status: "cleared" | "extinguished" | "abandoned";
  fightsPassed: number;
  embers: number;
  debt: number;
  settlement: bigint;
};

/** Decodes result cell data (engine/crates/embers-core/src/cells.rs). */
export function decodeResult(data: ccc.HexLike): ResultFacts {
  const d = ccc.bytesFrom(data);
  if (d[0] !== 1) throw new Error("not a result cell");
  const n = d[34];
  if (d.length !== 35 + n + 119) throw new Error("result cell has the wrong length");
  const tail = 35 + n;
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const status = d[tail + 37];
  if (status > 2) throw new Error("result cell has a bad status");
  return {
    playerLockHash: ccc.hexFrom(d.slice(2, 34)),
    status: (["cleared", "extinguished", "abandoned"] as const)[status],
    fightsPassed: d[tail + 38],
    embers: view.getUint32(tail + 39, true),
    debt: view.getUint32(tail + 43, true),
    settlement: view.getBigUint64(tail + 47, true),
  };
}

export type Policy = {
  /** Paid for a cleared run (all nine fights). */
  cleared: bigint;
  /** Paid for a run that was not cleared: base, plus per Night passed. */
  base: bigint;
  perNight: bigint;
  /** A run must pass at least this many fights to earn anything. */
  minFights: number;
  /** Bounties per player per UTC day. */
  perPlayerPerDay: number;
};

export const DEFAULT_POLICY: Policy = {
  cleared: 300n * CKB,
  base: 100n * CKB,
  perNight: 50n * CKB,
  minFights: 1,
  perPlayerPerDay: 5,
};

/**
 * The same table in the operator's game coin (EMB, 8 decimals). The coin has no
 * CKB value, so a bounty cannot drain the operator's CKB. On path B the LSP keeps
 * about 143 EMB for fronting the player's coin cell (at 1 EMB per CKB).
 */
export const COIN_POLICY: Policy = {
  cleared: 1000n * CKB,
  base: 300n * CKB,
  perNight: 150n * CKB,
  minFights: 1,
  perPlayerPerDay: 5,
};

/** The operator's coin: an xUDT it issues. */
export type Coin = { name: string; decimals: number; script: ccc.ScriptLike; cellDeps: ccc.CellDepLike[] };

/** The bounty for a result, or 0n. Abandoned runs earn nothing. */
export function bountyFor(r: ResultFacts, p: Policy = DEFAULT_POLICY): bigint {
  if (r.status === "abandoned" || r.fightsPassed < p.minFights) return 0n;
  if (r.status === "cleared") return p.cleared;
  return p.base + p.perNight * BigInt(Math.floor(r.fightsPassed / 3));
}

/**
 * The LSP derives a receiver's id from the lock it registered and the hash of
 * the receiver's own token (fiber-claim-cell, lsp.ts `register`). Recomputing
 * it from the result's player lock proves that this receiver id can only pay
 * that player: on L1 (path B) the claim cell pays the registered lock, and on a
 * channel (path A) only the node that lock's owner registered.
 */
export function receiverIdFor(playerLockHash: ccc.Hex, authHash: ccc.Hex): string {
  return createHash("sha256").update(playerLockHash).update(authHash).digest("hex").slice(0, 32);
}
