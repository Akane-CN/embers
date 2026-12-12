/**
 * Duels with EMB stakes over Fiber. No cell on L1: the stakes are Fiber payments,
 * and the operator referees.
 *
 *   GET  /api/duels                    open, running and recent duels
 *   GET  /api/duels/:id                one duel
 *   POST /api/duels                    { lock, receiver_id, auth_hash, duel_auth_hash, stake, loadout, commit_window, reveal_window }
 *   POST /api/duels/:id/accept         { lock, receiver_id, auth_hash, duel_auth_hash, loadout }
 *   POST /api/duels/:id/cancel         { duel_token }                while nobody has accepted
 *   POST /api/duels/:id/commit         { duel_token, commitment }
 *   POST /api/duels/:id/reveal         { duel_token, salt, tape }
 *
 * How the stakes move. Each player is registered at the LSP, as for bounties, with
 * payment hashes whose preimages only that player's page knows.
 *
 * 1. On accept the operator asks the LSP for one invoice per player: an invoice that
 *    pays A, locked by A's hash H_A, and one that pays B, locked by H_B.
 * 2. Each player stakes by paying a hold invoice at the operator's node that is
 *    locked by the *other* player's hash: A pays one locked by H_B, B one locked by
 *    H_A. The operator cannot settle either: it does not know r_A or r_B.
 * 3. The match is played on a seed nobody knows at accept: the hash of a CKB block
 *    a few blocks ahead, and the duel's id. Each player commits to
 *    blake2b(lock hash ‖ salt ‖ tape), then reveals; the operator replays both tapes
 *    with the same Rust engine the chain uses. The rules for the winner are those of
 *    embers-duel: cleared first, then total settlement, then embers left; a side
 *    that does not reveal loses; a tie returns both stakes.
 * 4. If B wins, the operator pays the LSP's invoice for B (locked by H_B). Only B
 *    can take it: over B's channel, or from an L1 claim cell. Taking it reveals r_B,
 *    which comes back to the operator, and r_B is what settles A's stake. The
 *    operator then cancels B's own stake, which returns to B.
 *
 * So the operator can pick a winner, and every input to that choice is published
 * here (commitments, salts, tapes, the seed block) for anyone to replay; but it
 * cannot keep a stake. A stake settles only with the winner's preimage, and the
 * operator learns that only by paying the winner. If it does nothing, both stakes
 * fail back to their payers when their TLCs expire.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ccc } from "fiber-claim-cell";
import { receiverIdFor, type Coin } from "./bounty.js";

const EMB = 100_000_000n;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Limits. A stake must cover the LSP's L1 fallback (about 143 EMB) if the winner has no channel. */
export const DUEL_LIMITS = {
  minStake: 200n * EMB,
  maxStake: 100_000n * EMB,
  commitWindowS: [120, 4 * 3600] as const,
  revealWindowS: [60, 3600] as const,
  /** How long both players have to pay their stakes after accept. */
  stakeWindowMs: 10 * MINUTE,
  /**
   * final_expiry_delta of a stake invoice: how long the operator can hold a stake.
   * It must outlast the match (at most 10 min + 4 h + 1 h) plus the LSP's longest way
   * to the winner: its invoices' 24 h, of which the L1 claim takes up to 20 h.
   */
  stakeFinalExpiryMs: 36 * HOUR,
  /** Seed: the hash of the block this many blocks above the tip at accept. */
  seedBlocksAhead: 2n,
} as const;

export type DuelSide = {
  lock: { codeHash: string; hashType: string; args: string };
  lockHash: string;
  receiverId: string;
  duelAuthHash: string;
  loadout: number[];
  /** The LSP's invoice that pays this side if it wins, and its hash (this side's H). */
  winInvoice?: string;
  winHash?: string;
  /** The hold invoice this side pays to stake; locked by the opponent's H. */
  stakeInvoice?: string;
  stakeHash?: string;
  staked?: boolean;
  commitment?: string;
  reveal?: { salt: string; tape: string; status: string; fights: number; embers: number; settlement: number; atMs: number };
};

export type FiberDuel = {
  id: string;
  /** Each side's stake, in the coin's smallest unit. */
  stake: string;
  unit: string;
  commitWindowS: number;
  revealWindowS: number;
  sides: [DuelSide] | [DuelSide, DuelSide];
  state: "open" | "staking" | "playing" | "paying" | "done" | "void" | "cancelled";
  createdAtMs: number;
  acceptedAtMs?: number;
  stakeDeadlineMs?: number;
  commitDeadlineMs?: number;
  revealDeadlineMs?: number;
  seed?: { blockNumber: string; blockHash?: string };
  /** 0 or 1, or null for a draw. */
  winner?: 0 | 1 | null;
  /** How it ended, in a few words. */
  note?: string;
  payout?: { paymentHash: string; status: string; settledLoserStake?: boolean };
};

export class DuelError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type DuelDeps = {
  statePath: string;
  coin: Coin;
  /** The LSP's lsp_async_request_invoice, in the coin. */
  requestInvoice: (receiverId: string, amount: bigint, description: string, udt: ccc.ScriptLike) => Promise<{ invoice: string; paymentHash: string }>;
  /** The operator's own Fiber node. */
  node: {
    holdInvoice: (p: { paymentHash: string; amount: bigint; udt: ccc.ScriptLike; finalExpiryDeltaMs: bigint; expirySeconds: bigint; description: string }) => Promise<string>;
    invoiceStatus: (paymentHash: string) => Promise<string>;
    settle: (paymentHash: string, preimage: string) => Promise<unknown>;
    cancel: (paymentHash: string) => Promise<unknown>;
    pay: (invoice: string) => Promise<string>;
    payment: (paymentHash: string) => Promise<{ status: string; preimage?: string | null; error?: string | null }>;
  };
  chain: {
    tip: () => Promise<bigint>;
    blockHash: (n: bigint) => Promise<string | undefined>;
    /** Whether a lock holds at least one of a Ledger card (0–5) on L1. */
    holds: (lock: ccc.ScriptLike, card: number) => Promise<boolean>;
  };
  engine: {
    decodeTape: (tape: Uint8Array) => { block_hash: string; out_point: string; loadout: number[] } | { error: string };
    verifyTape: (tape: Uint8Array) => { ok: true; status: string; fights_passed: number; embers: number; total_settlement: number } | { ok: false; error: string };
  };
  now?: () => number;
  log?: (m: string) => void;
};

const HEX32 = /^0x[0-9a-f]{64}$/;
const sha256 = (s: string) => "0x" + createHash("sha256").update(s).digest("hex");
const plain = (s: ccc.Script) => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args });

function lockOf(v: unknown): ccc.Script {
  try {
    const s = ccc.Script.from(v as ccc.ScriptLike);
    if (!HEX32.test(s.codeHash) || !/^0x([0-9a-f]{2})*$/.test(s.args) || s.args.length > 2 + 2 * 64) throw new Error();
    return s;
  } catch {
    throw new DuelError(400, "a lock must be { codeHash, hashType, args }");
  }
}

function loadoutOf(v: unknown): number[] {
  const l = Array.isArray(v) ? v.map(Number) : [];
  if (l.length > 3 || l.some((c) => !Number.isInteger(c) || c < 0 || c > 5) || new Set(l).size !== l.length) {
    throw new DuelError(400, "a loadout is up to three different Ledger cards (0–5)");
  }
  return l;
}

/** What a player commits to: blake2b(lock hash ‖ salt ‖ tape), as embers-duel (duel.rs `commitment`). */
export const commitmentOf = (lockHash: string, salt: string, tape: string) => ccc.hashCkb(ccc.bytesConcat(lockHash, salt, tape));

/** The 36-byte out point a duel's seed uses with its block: the duel id, index 0. */
export const seedOutPoint = (id: string) => ccc.bytesConcat(id, ccc.numLeToBytes(0, 4));

/** The order of embers-duel: a cleared run first, then total settlement, then embers left. */
export function duelWinner(a?: DuelSide["reveal"], b?: DuelSide["reveal"]): 0 | 1 | null {
  if (!a && !b) return null;
  if (!b) return 0;
  if (!a) return 1;
  const key = (r: NonNullable<DuelSide["reveal"]>) => [r.status === "cleared" ? 1 : 0, r.settlement, r.embers];
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i] ? 0 : 1;
  return null;
}

export class Duels {
  private duels: Record<string, FiberDuel>;
  private ticking = false;

  constructor(readonly deps: DuelDeps) {
    this.duels = existsSync(deps.statePath) ? JSON.parse(readFileSync(deps.statePath, "utf8")) : {};
  }

  private now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private persist() {
    writeFileSync(this.deps.statePath + ".tmp", JSON.stringify(this.duels, null, 2));
    renameSync(this.deps.statePath + ".tmp", this.deps.statePath);
  }

  private get(id: string) {
    const d = this.duels[id];
    if (!d) throw new DuelError(404, "no such duel");
    return d;
  }

  private sideOf(d: FiberDuel, token: unknown): 0 | 1 {
    if (typeof token !== "string") throw new DuelError(403, "duel_token is required");
    const h = sha256(token);
    const i = d.sides.findIndex((s) => s.duelAuthHash === h);
    if (i < 0) throw new DuelError(403, "that token is not a player's in this duel");
    return i as 0 | 1;
  }

  /** The receiver id must be the one the LSP derives for this lock: winnings can only reach it. */
  private player(b: Record<string, unknown>): DuelSide {
    const lock = lockOf(b.lock);
    const authHash = String(b.auth_hash ?? "");
    const receiverId = String(b.receiver_id ?? "");
    if (!HEX32.test(authHash)) throw new DuelError(400, "auth_hash must be 32 bytes of hex");
    if (receiverIdFor(lock.hash(), authHash as ccc.Hex) !== receiverId) throw new DuelError(403, "this receiver is not registered with that lock");
    if (!HEX32.test(String(b.duel_auth_hash))) throw new DuelError(400, "duel_auth_hash must be 32 bytes of hex");
    return { lock: plain(lock), lockHash: lock.hash(), receiverId, duelAuthHash: String(b.duel_auth_hash), loadout: loadoutOf(b.loadout) };
  }

  private async checkLoadout(side: DuelSide) {
    for (const card of side.loadout) {
      if (!(await this.deps.chain.holds(side.lock, card))) throw new DuelError(422, `this lock holds no L${card + 1} on L1 to bring`);
    }
  }

  /** The public view: everything anyone needs to replay the referee's decision. */
  view(d: FiberDuel) {
    return { ...d, sides: d.sides.map(({ duelAuthHash: _, ...s }) => s) };
  }

  list() {
    const cutoff = this.now() - 24 * HOUR;
    return Object.values(this.duels)
      .filter((d) => !["done", "void", "cancelled"].includes(d.state) || d.createdAtMs > cutoff)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((d) => this.view(d));
  }

  async create(b: Record<string, unknown>) {
    const a = this.player(b);
    const stake = BigInt(String(b.stake ?? "0"));
    if (stake < DUEL_LIMITS.minStake || stake > DUEL_LIMITS.maxStake) {
      throw new DuelError(400, `stake must be ${DUEL_LIMITS.minStake / EMB}–${DUEL_LIMITS.maxStake / EMB} ${this.deps.coin.name}`);
    }
    const commitWindowS = Number(b.commit_window ?? 1800);
    const revealWindowS = Number(b.reveal_window ?? 600);
    const within = (v: number, [lo, hi]: readonly [number, number]) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!within(commitWindowS, DUEL_LIMITS.commitWindowS)) throw new DuelError(400, "commit_window must be 120 s – 4 h");
    if (!within(revealWindowS, DUEL_LIMITS.revealWindowS)) throw new DuelError(400, "reveal_window must be 60 s – 1 h");
    await this.checkLoadout(a);
    const id = "0x" + randomBytes(32).toString("hex");
    this.duels[id] = { id, stake: stake.toString(), unit: this.deps.coin.name, commitWindowS, revealWindowS, sides: [a], state: "open", createdAtMs: this.now() };
    this.persist();
    this.deps.log?.(`duel ${id.slice(0, 10)}… offered: ${stake / EMB} ${this.deps.coin.name} each`);
    return { id };
  }

  cancel(id: string, b: Record<string, unknown>) {
    const d = this.get(id);
    if (this.sideOf(d, b.duel_token) !== 0 || d.state !== "open") throw new DuelError(409, `only the offerer can withdraw an open duel; it is ${d.state}`);
    d.state = "cancelled";
    this.persist();
    return { state: d.state };
  }

  async accept(id: string, b: Record<string, unknown>) {
    const d = this.get(id);
    if (d.state !== "open") throw new DuelError(409, `the duel is ${d.state}`);
    const bSide = this.player(b);
    if (bSide.lockHash === d.sides[0].lockHash) throw new DuelError(400, "you cannot accept your own duel");
    await this.checkLoadout(bSide);
    // Taken before any await below can interleave with another accept.
    d.state = "staking";
    d.sides = [d.sides[0], bSide];
    const stake = BigInt(d.stake);
    const udt = this.deps.coin.script;
    try {
      // One LSP invoice per player: it pays that player if they win.
      for (const [i, s] of d.sides.entries()) {
        const w = await this.deps.requestInvoice(s.receiverId, stake, `Embers duel ${id.slice(0, 18)} winnings, side ${"AB"[i]}`, udt);
        s.winInvoice = w.invoice;
        s.winHash = w.paymentHash;
      }
      // Each stakes with a hold invoice locked by the other's hash.
      const expirySeconds = BigInt(DUEL_LIMITS.stakeWindowMs / 1000);
      for (const [i, s] of d.sides.entries()) {
        const other = d.sides[1 - i]!;
        s.stakeHash = other.winHash;
        s.stakeInvoice = await this.deps.node.holdInvoice({
          paymentHash: other.winHash!,
          amount: stake,
          udt,
          finalExpiryDeltaMs: BigInt(DUEL_LIMITS.stakeFinalExpiryMs),
          expirySeconds,
          description: `Embers duel ${id.slice(0, 18)} stake, side ${"AB"[i]}`,
        });
      }
    } catch (err) {
      for (const s of d.sides) if (s.stakeInvoice) await this.deps.node.cancel(s.stakeHash!).catch(() => undefined);
      d.state = "open";
      d.sides = [d.sides[0]];
      delete d.sides[0].winInvoice;
      delete d.sides[0].winHash;
      delete d.sides[0].stakeInvoice;
      delete d.sides[0].stakeHash;
      this.persist();
      throw new DuelError(502, `could not set up the stakes: ${(err as Error).message}`);
    }
    const now = this.now();
    d.acceptedAtMs = now;
    d.stakeDeadlineMs = now + DUEL_LIMITS.stakeWindowMs;
    d.seed = { blockNumber: ((await this.deps.chain.tip()) + DUEL_LIMITS.seedBlocksAhead).toString() };
    this.persist();
    this.deps.log?.(`duel ${id.slice(0, 10)}… accepted; seed block ${d.seed.blockNumber}`);
    return this.view(d);
  }

  commit(id: string, b: Record<string, unknown>) {
    const d = this.get(id);
    const i = this.sideOf(d, b.duel_token);
    if (d.state !== "playing") throw new DuelError(409, `the duel is ${d.state}`);
    if (this.now() > d.commitDeadlineMs!) throw new DuelError(409, "the commit window is over");
    const c = String(b.commitment ?? "");
    if (!HEX32.test(c)) throw new DuelError(400, "commitment must be 32 bytes of hex");
    if (d.sides[i]!.commitment) throw new DuelError(409, "already committed");
    d.sides[i]!.commitment = c;
    this.persist();
    return this.view(d);
  }

  private revealOpen(d: FiberDuel) {
    return d.state === "playing" && (d.sides.every((s) => s.commitment) || this.now() > d.commitDeadlineMs!) && this.now() <= d.revealDeadlineMs!;
  }

  reveal(id: string, b: Record<string, unknown>) {
    const d = this.get(id);
    const i = this.sideOf(d, b.duel_token);
    if (!this.revealOpen(d)) throw new DuelError(409, "reveals open once both have committed or the commit window is over, until the reveal window ends");
    const s = d.sides[i]!;
    if (!s.commitment) throw new DuelError(409, "this side did not commit");
    if (s.reveal) throw new DuelError(409, "already revealed");
    const salt = String(b.salt ?? "");
    const tape = String(b.tape ?? "");
    if (!HEX32.test(salt) || !/^0x([0-9a-f]{2}){1,8192}$/.test(tape)) throw new DuelError(400, "salt is 32 bytes and tape is hex");
    if (commitmentOf(s.lockHash, salt, tape) !== s.commitment) throw new DuelError(422, "the reveal does not match the commitment");
    const bytes = ccc.bytesFrom(tape);
    const head = this.deps.engine.decodeTape(bytes);
    if ("error" in head) throw new DuelError(422, `the tape does not decode: ${head.error}`);
    if ("0x" + head.block_hash !== d.seed!.blockHash || "0x" + head.out_point !== ccc.hexFrom(seedOutPoint(d.id))) throw new DuelError(422, "the tape was played on another seed");
    if (head.loadout.join() !== s.loadout.join()) throw new DuelError(422, "the tape brings other cards than this side declared");
    const r = this.deps.engine.verifyTape(bytes);
    if (!r.ok) throw new DuelError(422, `the replay rejects the tape: ${r.error}`);
    s.reveal = { salt, tape, status: r.status, fights: r.fights_passed, embers: r.embers, settlement: r.total_settlement, atMs: this.now() };
    this.persist();
    this.deps.log?.(`duel ${id.slice(0, 10)}… side ${"AB"[i]} revealed: ${r.status}, ${r.total_settlement}`);
    return this.view(d);
  }

  private async cancelStakes(d: FiberDuel, note: string, state: FiberDuel["state"] = "void") {
    for (const s of d.sides) if (s.stakeHash) await this.deps.node.cancel(s.stakeHash).catch(() => undefined);
    d.state = state;
    d.note = note;
    this.persist();
    this.deps.log?.(`duel ${d.id.slice(0, 10)}…: ${note}`);
  }

  /** Moves every duel along. Call it every few seconds. */
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const d of Object.values(this.duels)) {
        try {
          await this.step(d);
        } catch (err) {
          this.deps.log?.(`duel ${d.id.slice(0, 10)}…: ${(err as Error).message}`);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async step(d: FiberDuel) {
    const now = this.now();
    const node = this.deps.node;
    if (d.state === "staking") {
      if (d.seed && !d.seed.blockHash) {
        const h = await this.deps.chain.blockHash(BigInt(d.seed.blockNumber));
        if (h) d.seed.blockHash = h;
      }
      for (const s of d.sides) if (!s.staked) s.staked = (await node.invoiceStatus(s.stakeHash!)) === "Received";
      if (d.sides.every((s) => s.staked) && d.seed?.blockHash) {
        d.state = "playing";
        d.commitDeadlineMs = now + d.commitWindowS * 1000;
        d.revealDeadlineMs = d.commitDeadlineMs + d.revealWindowS * 1000;
        this.persist();
        this.deps.log?.(`duel ${d.id.slice(0, 10)}… both staked; playing on block ${d.seed.blockNumber}`);
      } else if (now > d.stakeDeadlineMs! + MINUTE) {
        await this.cancelStakes(d, "not both stakes arrived in time; any stake was returned");
      } else this.persist();
      return;
    }
    if (d.state === "playing") {
      const allRevealed = d.sides.every((s) => s.reveal);
      const noneCommitted = now > d.commitDeadlineMs! && d.sides.every((s) => !s.commitment);
      if (!allRevealed && !noneCommitted && now <= d.revealDeadlineMs!) return;
      const w = duelWinner(d.sides[0].reveal, d.sides[1]?.reveal);
      d.winner = w;
      if (w === null) return this.cancelStakes(d, allRevealed ? "a draw: both stakes returned" : "nobody revealed: both stakes returned", "done");
      d.state = "paying";
      this.persist();
    }
    if (d.state === "paying") {
      const w = d.winner!;
      const winner = d.sides[w]!;
      const loser = d.sides[1 - w]!;
      if (!d.payout) {
        // The LSP invoice for the winner is locked by the winner's hash, so the payment
        // is found by it: after a restart it is never sent twice.
        const sent = await node.payment(winner.winHash!).then(() => true, () => false);
        if (!sent) await node.pay(winner.winInvoice!);
        d.payout = { paymentHash: winner.winHash!, status: "Created" };
        this.persist();
        this.deps.log?.(`duel ${d.id.slice(0, 10)}… side ${"AB"[w]} wins; paying ${BigInt(d.stake) / EMB} ${d.unit} through the LSP: ${winner.winHash}`);
        return;
      }
      const p = await node.payment(d.payout.paymentHash);
      d.payout.status = p.status;
      if (p.status === "Success" && p.preimage) {
        // The winner's preimage: it opens the loser's stake, which was locked by the winner's hash.
        await node.settle(loser.stakeHash!, p.preimage).catch((e) => {
          if (!/settled|Paid/i.test(String((e as Error).message))) throw e;
        });
        d.payout.settledLoserStake = true;
        await node.cancel(winner.stakeHash!).catch(() => undefined);
        d.state = "done";
        d.note = `side ${"AB"[w]} won ${BigInt(d.stake) / EMB} ${d.unit}`;
        this.deps.log?.(`duel ${d.id.slice(0, 10)}… done: ${d.note}`);
      } else if (p.status === "Failed") {
        await this.cancelStakes(d, `could not pay the winner (${p.error ?? "failed"}): both stakes returned`);
        return;
      }
      this.persist();
    }
  }

  /** Routes /api/duels…; returns undefined for other paths. */
  async route(method: string, path: string, body: () => Promise<Record<string, unknown>>) {
    if (method === "GET" && path === "/api/duels") return { duels: this.list(), limits: { minStake: DUEL_LIMITS.minStake.toString(), maxStake: DUEL_LIMITS.maxStake.toString(), unit: this.deps.coin.name } };
    if (method === "POST" && path === "/api/duels") return this.create(await body());
    const one = path.match(/^\/api\/duels\/(0x[0-9a-f]{64})$/);
    if (method === "GET" && one) return this.view(this.get(one[1]));
    const m = path.match(/^\/api\/duels\/(0x[0-9a-f]{64})\/(accept|cancel|commit|reveal)$/);
    if (method === "POST" && m) {
      const [, id, action] = m;
      if (action === "accept") return this.accept(id, await body());
      if (action === "cancel") return this.cancel(id, await body());
      if (action === "commit") return this.commit(id, await body());
      return this.reveal(id, await body());
    }
    return undefined;
  }
}
