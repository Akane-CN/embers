// Duel cell data, byte for byte as `embers_core::duel` (engine/crates/embers-core/src/duel.rs).
// Pure functions: shared by the game and the testnet scripts.
import { ccc } from "@ckb-ccc/core";

export const KIND_OFFER = 0x10;
export const KIND_MATCH = 0x11;
export const ACT_COMMIT = 1;
export const ACT_CLOSE = 2;
export const ACT_REVEAL = 3;
export const MIN_WINDOW = 60;
export const MAX_WINDOW = 7 * 24 * 3600;
const SIDE_LEN = 53;
export const OFFER_LEN = 10 + 2 * SIDE_LEN;
const ENTRY_LEN = 47;
/** A match's data: the offer's, then the origin (block, out point, time), the phase and both entries. */
export const MATCH_LEN = OFFER_LEN + 172;
const ZERO32 = "0x" + "00".repeat(32);
/** `since` for "not before this unix time" (absolute timestamp, seconds). */
export const sinceAfter = (secs: number | bigint) => (0x40n << 56n) | BigInt(secs);

export type Side = { lockHash: string; token: number; amount: bigint; loadout: number[] };
export type Entry = { commit: string; revealed: boolean; status: number; fights: number; embers: number; settlement: bigint };
export type Duel = {
  matched: boolean;
  rulesVersion: number;
  commitWindow: number;
  revealWindow: number;
  sides: [Side, Side];
  originSet: boolean;
  originBlock: string;
  originOutPoint: string;
  originMs: bigint;
  phase: number;
  entries: [Entry, Entry];
};

const emptyEntry = (): Entry => ({ commit: ZERO32, revealed: false, status: 0, fights: 0, embers: 0, settlement: 0n });
export const committed = (e: Entry) => e.commit !== ZERO32;

export function newOffer(o: {
  rulesVersion: number;
  commitWindow: number;
  revealWindow: number;
  a: Side;
  b: { lockHash?: string; token: number; amount: bigint };
}): Duel {
  return {
    matched: false,
    rulesVersion: o.rulesVersion,
    commitWindow: o.commitWindow,
    revealWindow: o.revealWindow,
    sides: [o.a, { lockHash: o.b.lockHash ?? ZERO32, token: o.b.token, amount: o.b.amount, loadout: [] }],
    originSet: false,
    originBlock: ZERO32,
    originOutPoint: "0x" + "00".repeat(36),
    originMs: 0n,
    phase: 0,
    entries: [emptyEntry(), emptyEntry()],
  };
}

export const acceptedBy = (d: Duel, lockHash: string, loadout: number[]): Duel => ({
  ...d,
  matched: true,
  sides: [d.sides[0], { ...d.sides[1], lockHash, loadout }],
});

function sideBytes(s: Side) {
  const l = new Uint8Array(3);
  l.set(s.loadout);
  return ccc.bytesConcat(s.lockHash, [s.token], ccc.numLeToBytes(s.amount, 16), [s.loadout.length], l);
}

function entryBytes(e: Entry) {
  return ccc.bytesConcat(e.commit, [e.revealed ? 1 : 0, e.status, e.fights], ccc.numLeToBytes(e.embers, 4), ccc.numLeToBytes(e.settlement, 8));
}

export function encode(d: Duel): string {
  const head = ccc.bytesConcat(
    [d.matched ? KIND_MATCH : KIND_OFFER, d.rulesVersion],
    ccc.numLeToBytes(d.commitWindow, 4),
    ccc.numLeToBytes(d.revealWindow, 4),
    sideBytes(d.sides[0]),
    sideBytes(d.sides[1]),
  );
  if (!d.matched) return ccc.hexFrom(head);
  return ccc.hexFrom(
    ccc.bytesConcat(
      head,
      [d.originSet ? 1 : 0],
      d.originBlock,
      d.originOutPoint,
      ccc.numLeToBytes(d.originMs, 8),
      [d.phase],
      entryBytes(d.entries[0]),
      entryBytes(d.entries[1]),
    ),
  );
}

/** Parses duel cell data; null if it is not an offer or a match. */
export function decode(hex: string): Duel | null {
  const b = ccc.bytesFrom(hex);
  if (b[0] !== KIND_OFFER && b[0] !== KIND_MATCH) return null;
  const matched = b[0] === KIND_MATCH;
  if (b.length !== (matched ? MATCH_LEN : OFFER_LEN)) return null;
  const u32 = (i: number) => Number(ccc.numLeFromBytes(b.slice(i, i + 4)));
  const side = (at: number): Side => ({
    lockHash: ccc.hexFrom(b.slice(at, at + 32)),
    token: b[at + 32],
    amount: ccc.numLeFromBytes(b.slice(at + 33, at + 49)),
    loadout: Array.from(b.slice(at + 50, at + 50 + Math.min(3, b[at + 49]))),
  });
  const entry = (at: number): Entry => ({
    commit: ccc.hexFrom(b.slice(at, at + 32)),
    revealed: b[at + 32] === 1,
    status: b[at + 33],
    fights: b[at + 34],
    embers: Number(ccc.numLeFromBytes(b.slice(at + 35, at + 39))),
    settlement: ccc.numLeFromBytes(b.slice(at + 39, at + 47)),
  });
  const d: Duel = {
    ...newOffer({ rulesVersion: b[1], commitWindow: u32(2), revealWindow: u32(6), a: side(10), b: side(63) }),
    sides: [side(10), side(63)],
    matched,
  };
  if (!matched) return d;
  const m = OFFER_LEN;
  d.originSet = b[m] === 1;
  d.originBlock = ccc.hexFrom(b.slice(m + 1, m + 33));
  d.originOutPoint = ccc.hexFrom(b.slice(m + 33, m + 69));
  d.originMs = ccc.numLeFromBytes(b.slice(m + 69, m + 77));
  d.phase = b[m + 77];
  d.entries = [entry(m + 78), entry(m + 78 + ENTRY_LEN)];
  return d;
}

/** `blake2b(player lock hash ‖ salt ‖ tape)`: what a player commits to. */
export const commitment = (lockHash: string, salt: Uint8Array, tape: Uint8Array) => ccc.hashCkb(ccc.bytesConcat(lockHash, salt, tape));

export const commitAct = (side: number, hash: string) => ccc.hexFrom(ccc.bytesConcat([ACT_COMMIT, side], hash));
export const closeAct = () => ccc.hexFrom([ACT_CLOSE]);
export const revealAct = (side: number, salt: Uint8Array, tape: Uint8Array) => ccc.hexFrom(ccc.bytesConcat([ACT_REVEAL, side], salt, tape));

/** End of the commit window, unix seconds (origin set). */
export const commitDeadline = (d: Duel) => Number(d.originMs / 1000n) + d.commitWindow;
export const revealDeadline = (d: Duel) => commitDeadline(d) + d.revealWindow;

/** Ranking: cleared, then total settlement, then Embers. 0 or 1, or null for a tie / nobody revealed. */
export function winner(d: Duel): 0 | 1 | null {
  const [a, b] = d.entries;
  if (a.revealed !== b.revealed) return a.revealed ? 0 : 1;
  if (!a.revealed) return null;
  const key = (e: Entry) => [e.status === 0 ? 1n : 0n, e.settlement, BigInt(e.embers)];
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i] ? 0 : 1;
  return null;
}

/** Records a revealed result, as the script does after its replay. */
export function withReveal(d: Duel, side: number, r: { status: string; fights_passed: number; embers: number; total_settlement: number | bigint }): Duel {
  const entries = [...d.entries] as [Entry, Entry];
  entries[side] = {
    ...entries[side],
    revealed: true,
    status: r.status === "cleared" ? 0 : r.status === "extinguished" ? 1 : 2,
    fights: r.fights_passed,
    embers: r.embers,
    settlement: BigInt(r.total_settlement),
  };
  return { ...d, entries };
}
