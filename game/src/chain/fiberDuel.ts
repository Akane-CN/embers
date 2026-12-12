/**
 * Duels with EMB stakes over Fiber (see operator/duel.ts for the referee).
 *
 * Nothing goes on L1 and nothing is signed. Each player stakes from their own
 * Fiber node by paying a hold invoice at the operator's node; before paying, this
 * page checks that the invoice is for the stake, in the coin, and locked by a hash
 * the LSP says belongs to the opponent. Such a payment settles only with the
 * opponent's preimage, which the operator learns only by paying the opponent their
 * winnings. Winnings arrive like a bounty: over the channel, or as an L1 claim cell.
 */
import { ccc } from "@ckb-ccc/core";
import { OPERATOR_URL, operatorInfo, parseInvoiceAt, payFromNode, type Receiver } from "./fiber";

export type FiberDuelSide = {
  lock: { codeHash: string; hashType: string; args: string };
  lockHash: string;
  receiverId: string;
  loadout: number[];
  winInvoice?: string;
  winHash?: string;
  stakeInvoice?: string;
  stakeHash?: string;
  staked?: boolean;
  commitment?: string;
  reveal?: { salt: string; tape: string; status: string; fights: number; embers: number; settlement: number; atMs: number };
};

export type FiberDuel = {
  id: string;
  stake: string;
  unit: string;
  commitWindowS: number;
  revealWindowS: number;
  sides: FiberDuelSide[];
  state: "open" | "staking" | "playing" | "paying" | "done" | "void" | "cancelled";
  createdAtMs: number;
  stakeDeadlineMs?: number;
  commitDeadlineMs?: number;
  revealDeadlineMs?: number;
  seed?: { blockNumber: string; blockHash?: string };
  winner?: 0 | 1 | null;
  note?: string;
  payout?: { paymentHash: string; status: string; settledLoserStake?: boolean };
};

/**
 * How far out the stake's TLC may expire: the operator holds it up to 36 h
 * (operator/duel.ts DUEL_LIMITS.stakeFinalExpiryMs), the LSP adds its 4 h forwarding
 * delta, and the node adds a random offset. With 40 h the testnet route is not found.
 */
const STAKE_TLC_LIMIT_MS = 48n * 3_600_000n;

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${OPERATOR_URL}${path}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(out.error ?? `HTTP ${response.status}`);
  return out;
}

export const list = () => api<{ duels: FiberDuel[]; limits: { minStake: string; maxStake: string; unit: string } }>("/api/duels");
export const get = (id: string) => api<FiberDuel>(`/api/duels/${id}`);

/** What identifies this player to the operator: the LSP receiver (for winnings) and a duel token. */
function who(r: Receiver) {
  const auth = r.duelAuth();
  return {
    body: { lock: { codeHash: r.lock.codeHash, hashType: r.lock.hashType, args: r.lock.args }, receiver_id: r.receiverId, auth_hash: r.authHash, duel_auth_hash: auth.authHash },
    token: auth.token,
  };
}

export const create = (r: Receiver, o: { stake: bigint; loadout: number[]; commitWindowS: number; revealWindowS: number }) =>
  api<{ id: string }>("/api/duels", { ...who(r).body, stake: o.stake.toString(), loadout: o.loadout, commit_window: o.commitWindowS, reveal_window: o.revealWindowS });
export const accept = (r: Receiver, id: string, loadout: number[]) => api<FiberDuel>(`/api/duels/${id}/accept`, { ...who(r).body, loadout });
export const cancel = (r: Receiver, id: string) => api(`/api/duels/${id}/cancel`, { duel_token: who(r).token });
export const commit = (r: Receiver, id: string, commitment: string) => api<FiberDuel>(`/api/duels/${id}/commit`, { duel_token: who(r).token, commitment });
export const reveal = (r: Receiver, id: string, salt: string, tape: string) => api<FiberDuel>(`/api/duels/${id}/reveal`, { duel_token: who(r).token, salt, tape });

export const sideOf = (d: FiberDuel, lockHash: string): 0 | 1 | null => {
  const i = d.sides.findIndex((s) => s.lockHash === lockHash);
  return i < 0 ? null : (i as 0 | 1);
};

/** The seed of a duel's runs: the seed block's hash and the duel id as an out point. */
export const seedOf = (d: FiberDuel) => ({ blockHash: d.seed!.blockHash!, outPoint: ccc.bytesConcat(d.id, ccc.numLeToBytes(0, 4)) });

/** What a player commits to: blake2b(lock hash ‖ salt ‖ tape), as embers-duel does. */
export const commitmentOf = (lockHash: string, salt: string, tape: string) => ccc.hashCkb(ccc.bytesConcat(lockHash, salt, tape));

export const revealOpen = (d: FiberDuel, now = Date.now()) =>
  d.state === "playing" && (d.sides.every((s) => s.commitment) || now > d.commitDeadlineMs!) && now <= d.revealDeadlineMs!;

/** Thrown when a stake invoice is not what it must be: nothing was paid. */
export class StakeRejected extends Error {}

/**
 * Pays this side's stake from the player's node, after checking the invoice: the
 * stake's amount, in the coin, locked by a hash that the LSP says the opponent
 * registered. Returns the payment hash.
 */
export async function payStake(r: Receiver, d: FiberDuel, side: 0 | 1) {
  if (!r.node) throw new StakeRejected("staking needs your own Fiber node");
  const mine = d.sides[side];
  const other = d.sides[1 - side];
  if (!mine.stakeInvoice || !mine.stakeHash || !other) throw new StakeRejected("this duel has no stake invoice yet");
  const coin = (await operatorInfo()).coin;
  const inv = await parseInvoiceAt(r.node.url, mine.stakeInvoice);
  if (inv.amount !== BigInt(d.stake)) throw new StakeRejected("the stake invoice is for another amount");
  if (inv.udt !== ccc.hexFrom(ccc.Script.from(coin.script).toBytes())) throw new StakeRejected("the stake invoice is not in the game coin");
  if (inv.paymentHash !== mine.stakeHash) throw new StakeRejected("the stake invoice has another hash than the duel shows");
  // The check that matters: whose preimage settles this payment. Not the operator's.
  const owner = await r.paymentOwner(inv.paymentHash);
  if (owner.lockHash !== other.lockHash) throw new StakeRejected("the stake is not locked by your opponent's hash: not paying");
  // A node that just joined may not have the whole channel graph yet: retry a route
  // that is not found. A payment that was sent and failed for another reason is not retried.
  for (let attempt = 1; ; attempt++) {
    try {
      return (await payFromNode(r.node.url, mine.stakeInvoice, STAKE_TLC_LIMIT_MS)).payment_hash;
    } catch (err) {
      if (attempt >= 6 || !/no path found/i.test(String((err as Error).message))) throw err;
      await new Promise((ok) => setTimeout(ok, 5000));
    }
  }
}
