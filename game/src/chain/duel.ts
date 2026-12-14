// Duels for the game: lists the duel cells, sends duel transactions with the
// connected wallet, and keeps each player's salt and tape on this device until
// they are revealed. With the simulated chain, a mock rival plays the other side.

import { ccc } from "@ckb-ccc/connector-react";
import deployment from "../../../contracts/deployments/testnet.json";
import { checkedSigner, client, MOCK, mock, settledBlockOf, submitTx, type Progress } from "./chain";
import * as D from "./duelCodec";
import { DuelChain, type DuelCell } from "./duelTx";

export { D };
export type { DuelCell };

const real = (deployment as { duel?: unknown }).duel ? new DuelChain(client as never, deployment as never) : null;
/** Duels are available: the script is deployed, or the chain is simulated. */
export const DUELS = MOCK || !!real;

/** A match is named by the transaction that accepted it (its origin out point); an offer by its out point. */
export function duelId(dc: DuelCell) {
  if (dc.duel.matched && dc.duel.originSet) return dc.duel.originOutPoint.slice(0, 66);
  return dc.cell.outPoint.txHash;
}

/** Which side the wallet plays (0 offered, 1 accepted), or null. */
export const sideOf = (d: D.Duel, lockHash: string): 0 | 1 | null => (d.sides[0].lockHash === lockHash ? 0 : d.sides[1].lockHash === lockHash ? 1 : null);

export type Offer = {
  stake: { token: number; amount: bigint };
  loadout: number[];
  ask: { token: number; amount: bigint };
  opponent?: string;
  commitWindow: number;
  revealWindow: number;
};

/** The wallet's lock, its account judged again first (a silent switch is checked before anything is built). */
async function lock() {
  return (await (await checkedSigner()).getRecommendedAddressObj()).script;
}

/** The lock hash of a CKB address, to name an opponent. */
export async function lockHashOf(address: string) {
  return (await ccc.Address.fromString(address.trim(), client)).script.hash();
}

export async function list(): Promise<DuelCell[]> {
  if (MOCK) return mockDuels.list();
  return real!.list();
}

export async function offer(o: Offer, progress: Progress) {
  if (MOCK) return mockDuels.offer(o, progress);
  return (await submitTx(await real!.offer(await lock(), o), progress)).hash;
}

export async function cancel(dc: DuelCell, progress: Progress) {
  if (MOCK) return mockDuels.cancel(dc, progress);
  return (await submitTx(await real!.cancel(await lock(), dc), progress)).hash;
}

export async function accept(dc: DuelCell, loadout: number[], progress: Progress) {
  if (MOCK) return mockDuels.accept(dc, loadout, progress);
  return (await submitTx(await real!.accept(await lock(), dc, loadout), progress)).hash;
}

/**
 * The seed both players play: the block that committed the match and its out
 * point. Waits until that block is settled, as for runs.
 */
export async function seedOf(dc: DuelCell): Promise<{ blockHash: string; outPoint: Uint8Array }> {
  if (MOCK) return mockDuels.seedOf(dc);
  if (!dc.duel.originSet) await settledBlockOf(dc.cell.outPoint.txHash);
  return real!.seedOf(dc);
}

export async function commit(dc: DuelCell, side: number, hash: string, progress: Progress) {
  if (MOCK) return mockDuels.step(dc, progress, (d) => mockDuels.committed(d, side, hash));
  await checkedSigner();
  return (await submitTx(await real!.commit(dc, side, hash), progress)).hash;
}

export async function close(dc: DuelCell, progress: Progress) {
  if (MOCK) return mockDuels.step(dc, progress, (d) => ({ ...d, phase: 1 }));
  await checkedSigner();
  return (await submitTx(await real!.close(dc), progress)).hash;
}

export async function reveal(dc: DuelCell, side: number, salt: Uint8Array, tape: Uint8Array, result: Parameters<typeof D.withReveal>[2], progress: Progress) {
  if (MOCK) return mockDuels.step(dc, progress, (d) => mockDuels.revealed(D.withReveal(d, side, result)));
  await checkedSigner();
  return (await submitTx(real!.reveal(dc, side, salt, tape, result), progress)).hash;
}

/**
 * Resolve: the transaction spends only the duel cell and its stakes and pays its fee out of
 * A's deposit, so nobody signs it. Anyone may send it once the duel can resolve.
 */
export async function resolve(dc: DuelCell, progress: Progress) {
  if (MOCK) return mockDuels.resolve(dc, progress);
  progress("build");
  const tx = await real!.resolve(dc);
  progress("send");
  const hash = await client.sendTransaction(tx);
  progress("commit", { hash });
  await client.waitTransaction(hash, 0, 900_000, 3000);
  return hash;
}

// ------------------------------------------------------------------ simulated duels

const MOCK_KEY = "embers:mockduels";
const RIVAL = "0x" + "52".repeat(32);
type MockDuel = { txHash: string; data: string; block: string; createdMs: number };

function cellOf(m: MockDuel): DuelCell {
  const cell = ccc.Cell.from({
    outPoint: { txHash: m.txHash, index: 0 },
    cellOutput: { capacity: 491n * 100_000_000n, lock: { codeHash: "0x" + "00".repeat(32), hashType: "data2", args: "0x" } },
    outputData: m.data,
  });
  return { cell, duel: D.decode(m.data)! };
}

const mockDuels = {
  load(): MockDuel[] {
    try {
      const saved = JSON.parse(localStorage.getItem(MOCK_KEY) ?? "null") as MockDuel[] | null;
      if (saved) return saved;
    } catch {
      /* fresh */
    }
    // A rival's open offer, so there is something to accept.
    const rival = D.newOffer({
      rulesVersion: deployment.rulesVersion,
      commitWindow: 900,
      revealWindow: 900,
      a: { lockHash: RIVAL, token: 4, amount: 1n, loadout: [2] },
      b: { token: 6, amount: 2n },
    });
    return [{ txHash: "0x" + "a1".repeat(32), data: D.encode(rival), block: "0x" + "b1".repeat(32), createdMs: Date.now() }];
  },
  save(ds: MockDuel[]) {
    try {
      localStorage.setItem(MOCK_KEY, JSON.stringify(ds));
    } catch {
      /* memory only */
    }
  },
  async list() {
    const ds = this.load();
    // The rival accepts your offers a few seconds after you make them, and plays its side.
    let changed = false;
    for (const m of ds) {
      const d = D.decode(m.data)!;
      if (!d.matched && d.sides[0].lockHash === mock.lockHash && Date.now() - m.createdMs > 4000) {
        m.data = D.encode(this.rivalPlays(D.acceptedBy(d, RIVAL, [0]), m));
        changed = true;
      }
    }
    if (changed) this.save(ds);
    return ds.map(cellOf);
  },
  /** The rival commits at once, and reveals as soon as the reveal phase opens. */
  rivalPlays(d: D.Duel, m: MockDuel): D.Duel {
    const side = d.sides[0].lockHash === RIVAL ? 0 : 1;
    const out = { ...d, originSet: true, originBlock: m.block, originOutPoint: m.txHash + "00000000", originMs: BigInt(m.createdMs) };
    return this.committed(out, side, "0x" + "c0".repeat(32));
  },
  committed(d: D.Duel, side: number, hash: string): D.Duel {
    const entries = [...d.entries] as [D.Entry, D.Entry];
    entries[side] = { ...entries[side], commit: hash };
    const both = D.committed(entries[0]) && D.committed(entries[1]);
    return this.revealed({ ...d, entries, phase: both ? 1 : d.phase });
  },
  revealed(d: D.Duel): D.Duel {
    const side = d.sides[0].lockHash === RIVAL ? 0 : 1;
    if (d.phase !== 1 || d.entries[side].revealed) return d;
    return D.withReveal(d, side, { status: "extinguished", fights_passed: 7, embers: 0, total_settlement: 9000 });
  },
  async offer(o: Offer, progress: Progress) {
    mock.adjust(o.stake.token, -o.stake.amount, -650n);
    const h = await mock.fakeTx(progress);
    const d = D.newOffer({ rulesVersion: deployment.rulesVersion, ...o, a: { lockHash: mock.lockHash, ...o.stake, loadout: o.loadout }, b: { lockHash: o.opponent, ...o.ask } });
    this.save([...this.load(), { txHash: h, data: D.encode(d), block: ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))), createdMs: Date.now() }]);
    return h;
  },
  async cancel(dc: DuelCell, progress: Progress) {
    const h = await mock.fakeTx(progress);
    mock.adjust(dc.duel.sides[0].token, dc.duel.sides[0].amount, 640n);
    this.save(this.load().filter((m) => m.txHash !== dc.cell.outPoint.txHash));
    return h;
  },
  async accept(dc: DuelCell, loadout: number[], progress: Progress) {
    mock.adjust(dc.duel.sides[1].token, -dc.duel.sides[1].amount, -155n);
    const h = await mock.fakeTx(progress);
    const ds = this.load().filter((m) => m.txHash !== dc.cell.outPoint.txHash);
    const m: MockDuel = { txHash: h, data: "", block: ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))), createdMs: Date.now() };
    m.data = D.encode(this.rivalPlays(D.acceptedBy(dc.duel, mock.lockHash, loadout), m));
    this.save([...ds, m]);
    return h;
  },
  async seedOf(dc: DuelCell) {
    const m = this.load().find((x) => x.txHash === duelId(dc) || x.txHash === dc.cell.outPoint.txHash)!;
    return { blockHash: m.block, outPoint: ccc.bytesFrom(m.txHash + "00000000") };
  },
  async step(dc: DuelCell, progress: Progress, f: (d: D.Duel) => D.Duel) {
    const h = await mock.fakeTx(progress);
    const ds = this.load();
    const m = ds.find((x) => x.txHash === dc.cell.outPoint.txHash)!;
    m.data = D.encode(f(D.decode(m.data)!));
    this.save(ds);
    return h;
  },
  async resolve(dc: DuelCell, progress: Progress) {
    const h = await mock.fakeTx(progress);
    const d = dc.duel;
    const me = sideOf(d, mock.lockHash);
    const w = D.winner(d);
    for (const side of [0, 1] as const) {
      const owner = w === null ? side : w;
      if (owner === me) mock.adjust(d.sides[side].token, d.sides[side].amount, 140n);
    }
    // The duel cell's capacity is A's deposit, paid with the offer.
    if (me === 0) mock.adjust(null, 0n, 490n);
    this.save(this.load().filter((m) => m.txHash !== dc.cell.outPoint.txHash));
    return h;
  },
};

/** Clears the simulated duels (with the mock wallet's reset). */
export const resetMockDuels = () => localStorage.removeItem(MOCK_KEY);
