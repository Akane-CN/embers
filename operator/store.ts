/** Which results have been paid a bounty: one bounty per result cell, ever. */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/**
 * SENDING: reserved; the invoice is being asked for or paid (or the process stopped there).
 * SENT: the operator's node started the payment; it may still fail (no route, the LSP returns it).
 * PAID: the node reports the payment succeeded. Final.
 * FAILED: the payment never started or is known to have failed (`paymentFailed`); the player may
 *   ask again. A FAILED record with a payment hash and no `paymentFailed` (one from before the
 *   SENDING rule for pay() errors, say) is not known to have failed: it is reconciled like SENT and
 *   counts toward the player's day until the node says Failed (see `unresolved`).
 */
export type BountyState = "SENDING" | "SENT" | "PAID" | "FAILED";

export type BountyRecord = {
  result: string;
  receiverId: string;
  playerLockHash: string;
  amount: string;
  state: BountyState;
  paymentHash?: string;
  error?: string;
  atMs: number;
  /** Payments started for this result, each on its own invoice (see paymentsTried). */
  attempts?: number;
  /** The operator's Fiber node (its pubkey) that this attempt was paid from. */
  node?: string;
  /** FAILED, and the node said so (or the payment never reached the node): safe to pay again. */
  paymentFailed?: boolean;
  /** The committed payment hashes already asked for (each is asked for and paid on at most once). */
  hashesTried?: string[];
};

/**
 * Whether the record's payment may still be going out: SENDING, SENT, or FAILED on a payment hash
 * the node has not said failed. Such a record holds its result and counts toward the player's day.
 */
export const unresolved = (r: BountyRecord) =>
  r.state === "SENDING" || r.state === "SENT" || (r.state === "FAILED" && !!r.paymentHash && !r.paymentFailed);

/** The daily cap's window: a rolling 24 hours. */
export const DAY_MS = 86_400_000;

/** Payments started for a result so far (older records have no count: one if a payment hash is recorded). */
export const paymentsTried = (r: BountyRecord) => r.attempts ?? (r.paymentHash ? 1 : 0);

export class BountyStore {
  private records: Record<string, BountyRecord>;

  constructor(private readonly path: string) {
    this.records = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  }

  get(result: string): BountyRecord | undefined {
    return Object.hasOwn(this.records, result) ? this.records[result] : undefined;
  }

  /** Records whose payment is not settled either way (see `unresolved`). */
  unsettled(): BountyRecord[] {
    return Object.values(this.records).filter(unresolved);
  }

  /** This player's records of the last 24 hours (rolling: "today" is the last DAY_MS). */
  today(playerLockHash: string, nowMs = Date.now()): BountyRecord[] {
    return Object.values(this.records).filter((r) => r.playerLockHash === playerLockHash && r.atMs > nowMs - DAY_MS);
  }

  /**
   * Paid, or possibly being paid, to this player in the last 24 hours: PAID and every unresolved
   * record. A payment that never started, or that the node says failed, does not count.
   */
  countToday(playerLockHash: string, nowMs = Date.now()): number {
    return this.today(playerLockHash, nowMs).filter((r) => r.state === "PAID" || unresolved(r)).length;
  }

  /** This player's records whose payment may still be going out, whenever made (other than `except`). */
  inFlight(playerLockHash: string, except?: string): BountyRecord[] {
    return Object.values(this.records).filter((r) => r.playerLockHash === playerLockHash && r.result !== except && unresolved(r));
  }

  /** Claims the result for this payout; false if it already has one (anything but a FAILED record known to have failed). */
  reserve(record: Omit<BountyRecord, "state" | "atMs" | "attempts" | "paymentFailed">): boolean {
    const existing = this.get(record.result);
    if (existing && (existing.state !== "FAILED" || unresolved(existing))) return false;
    const attempts = existing ? paymentsTried(existing) : 0;
    // The hashes tried before stay tried, whatever the caller passed.
    const hashesTried = [...new Set([...(existing?.hashesTried ?? []), ...(record.hashesTried ?? [])])];
    this.records[record.result] = { ...record, state: "SENDING", atMs: Date.now(), ...(attempts > 0 ? { attempts } : {}), ...(hashesTried.length ? { hashesTried } : { hashesTried: undefined }) };
    this.persist();
    return true;
  }

  update(result: string, patch: Partial<BountyRecord>) {
    this.records[result] = { ...this.records[result], ...patch };
    this.persist();
  }

  /**
   * Applies `patch` only if the record is still in the state, on the payment hash and of the
   * attempt it was read in (another request may have moved it on meanwhile). Returns whether it did.
   */
  transition(result: string, expect: Pick<BountyRecord, "state" | "paymentHash" | "atMs">, patch: Partial<BountyRecord>): boolean {
    const r = this.get(result);
    if (!r || r.state !== expect.state || r.paymentHash !== expect.paymentHash || r.atMs !== expect.atMs) return false;
    this.update(result, patch);
    return true;
  }

  private persist() {
    writeFileSync(this.path + ".tmp", JSON.stringify(this.records, null, 2));
    renameSync(this.path + ".tmp", this.path);
  }
}
