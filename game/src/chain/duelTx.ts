// Duel transactions (contracts/embers-duel): builders shared by the game and the
// testnet scripts. Each builder returns an unsigned transaction; the caller adds
// the fee, signs and sends it.
import { ccc } from "@ckb-ccc/core";
import * as D from "./duelCodec";

type Dep = { txHash: string; index: number; depType: "code" };
export type DuelDeployment = {
  rulesVersion: number;
  xudt: { codeHash: string; hashType: "type"; cellDep: Dep };
  tokens: { token: number; mintLockHash: string }[];
  duel?: { codeHash: string; hashType: "data2"; cellDep: Dep; typeArgs: string };
};

export type DuelCell = { cell: ccc.Cell; duel: D.Duel };

const ZERO32 = "0x" + "00".repeat(32);
/** The most lock args a duel takes: a stake's or deposit's cell under such a lock always fits. */
export const MAX_DUEL_LOCK_ARGS = 64;
const argsLen = (lock: ccc.Script) => ccc.bytesFrom(lock.args).length;
const CKB = 100_000_000n;
/** The fee of a resolve, out of A's deposit (the script lets each side lose up to 0.01 CKB). */
export const RESOLVE_FEE = 100_000n;
const dep = (d: Dep) => ccc.CellDep.from({ outPoint: { txHash: d.txHash, index: d.index }, depType: d.depType });

export class DuelChain {
  constructor(
    public client: ccc.Client,
    public d: DuelDeployment,
  ) {
    if (!d.duel) throw new Error("the duel script is not deployed");
  }

  /** The type every duel shares the start of: the deployment's args, then the duel's own id. */
  get typePrefix() {
    return ccc.Script.from({ codeHash: this.d.duel!.codeHash, hashType: "data2", args: this.d.duel!.typeArgs });
  }
  /** A duel's type: its id is the out point of its offer transaction's first input (36 bytes). */
  duelType(id: ccc.OutPointLike) {
    return ccc.Script.from({
      codeHash: this.d.duel!.codeHash,
      hashType: "data2",
      args: ccc.hexFrom(ccc.bytesConcat(this.d.duel!.typeArgs, ccc.OutPoint.from(id).toBytes())),
    });
  }
  /**
   * The duel cell's capacity, A's deposit: what the cell takes once it holds a match (the longer data), so that
   * the accept keeps it exactly (the script requires it) and B adds no CKB to it.
   */
  duelCapacity(type: ccc.Script) {
    return ccc.CellOutput.from({ lock: this.duelLock(), type }, ccc.bytesFrom("0x" + "00".repeat(D.MATCH_LEN))).capacity;
  }
  /** The duel cell's own lock: zero args. */
  duelLock() {
    return ccc.Script.from({ codeHash: this.d.duel!.codeHash, hashType: "data2", args: ZERO32 });
  }
  /** A stake's lock: its owner and the duel it belongs to (that duel's type hash). */
  stakeLock(owner: string, duelTypeHash: string) {
    return ccc.Script.from({ codeHash: this.d.duel!.codeHash, hashType: "data2", args: ccc.hexFrom(ccc.bytesConcat(owner, duelTypeHash)) });
  }
  tokenType(t: number) {
    return ccc.Script.from({ codeHash: this.d.xudt.codeHash, hashType: "type", args: this.d.tokens[t].mintLockHash });
  }
  get deps() {
    return [dep(this.d.duel!.cellDep), dep(this.d.xudt.cellDep)];
  }

  /** Every live offer and match. */
  async list(): Promise<DuelCell[]> {
    const out: DuelCell[] = [];
    // From the chain, not the client's cache: the cache keeps outputs of this
    // page's own transactions as live, but the rival may have spent them since.
    const argsLen = ccc.bytesFrom(this.d.duel!.typeArgs).length + 36;
    for await (const cell of this.client.findCellsOnChain({ script: this.typePrefix, scriptType: "type", scriptSearchMode: "prefix", withData: true })) {
      const duel = D.decode(cell.outputData);
      // Only cells the duel script created: its own zero-owner lock, and a type with an id.
      const type = cell.cellOutput.type;
      if (duel && type && ccc.bytesFrom(type.args).length === argsLen && cell.cellOutput.lock.eq(this.duelLock())) out.push({ cell, duel });
    }
    return out;
  }

  /** Re-reads a duel cell by its out point (null once spent). */
  async get(outPoint: ccc.OutPointLike): Promise<DuelCell | null> {
    const cell = await this.client.getCellLive(outPoint, true);
    const duel = cell && D.decode(cell.outputData);
    return cell && duel ? { cell, duel } : null;
  }

  private async tokenCells(lock: ccc.Script, t: number) {
    const cells: ccc.Cell[] = [];
    for await (const c of this.client.findCellsByLock(lock, this.tokenType(t), true)) {
      // Skip dust: anyone can send a 0-amount token cell.
      if (ccc.bytesFrom(c.outputData).length >= 16 && ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16)) >= 1n) cells.push(c);
    }
    return cells;
  }

  /**
   * Spends the player's tokens: `stake` of one token into a stake cell, and one
   * token of each Ledger card brought (shown, then returned). Change goes back.
   */
  private async putUp(tx: ccc.Transaction, lock: ccc.Script, stake: { token: number; amount: bigint }, loadout: number[], stakeLock: () => ccc.Script) {
    const tokens = new Set([stake.token, ...loadout]);
    for (const t of tokens) {
      const need = t === stake.token ? stake.amount : 0n;
      let sum = 0n;
      for (const c of await this.tokenCells(lock, t)) {
        if (sum >= need && sum > 0n) break;
        tx.inputs.push(ccc.CellInput.from({ previousOutput: c.outPoint }));
        sum += ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16));
      }
      if (sum < need || sum === 0n) throw new Error(`not enough of token ${t}`);
      if (t === stake.token) {
        tx.addOutput({ lock: stakeLock(), type: this.tokenType(t) }, ccc.numLeToBytes(need, 16));
      }
      if (sum > need) tx.addOutput({ lock, type: this.tokenType(t) }, ccc.numLeToBytes(sum - need, 16));
    }
  }

  async offer(
    lock: ccc.Script,
    o: { stake: { token: number; amount: bigint }; loadout: number[]; ask: { token: number; amount: bigint }; opponent?: string; commitWindow: number; revealWindow: number },
  ) {
    if (argsLen(lock) > MAX_DUEL_LOCK_ARGS) throw new Error("this wallet's lock is too long for a duel");
    const duel = D.newOffer({
      rulesVersion: this.d.rulesVersion,
      commitWindow: o.commitWindow,
      revealWindow: o.revealWindow,
      a: { lockHash: lock.hash(), token: o.stake.token, amount: o.stake.amount, loadout: o.loadout },
      b: { lockHash: o.opponent, token: o.ask.token, amount: o.ask.amount },
    });
    const tx = ccc.Transaction.from({ cellDeps: this.deps });
    // The duel's id is the first input's out point, known once putUp picks the inputs: the
    // duel cell starts with a placeholder id of the same size (same capacity).
    const placeholder = this.duelType({ txHash: ZERO32, index: 0 });
    tx.addOutput({ lock: this.duelLock(), type: placeholder, capacity: this.duelCapacity(placeholder) }, D.encode(duel));
    const type = () => this.duelType(tx.inputs[0].previousOutput);
    await this.putUp(tx, lock, o.stake, o.loadout, () => this.stakeLock(lock.hash(), type().hash()));
    tx.outputs[0].type = type();
    return tx;
  }

  /** The stake cells holding exactly `amount` of `token` for `owner` (read from the chain: they are shared). */
  private async stakeCells(owner: string, token: number, amount: bigint, duelTypeHash: string) {
    const picked: ccc.Cell[] = [];
    let sum = 0n;
    const cells: ccc.Cell[] = [];
    for await (const c of this.client.findCellsOnChain({
      script: this.stakeLock(owner, duelTypeHash),
      scriptType: "lock",
      scriptSearchMode: "exact",
      filter: { script: this.tokenType(token) },
      withData: true,
    })) {
      cells.push(c);
    }
    const exact = cells.find((c) => ccc.numLeFromBytes(ccc.bytesFrom(c.outputData).slice(0, 16)) === amount && ccc.bytesFrom(c.outputData).length === 16);
    if (exact) return [exact];
    for (const c of cells) {
      if (ccc.bytesFrom(c.outputData).length !== 16) continue;
      const n = ccc.numLeFromBytes(ccc.bytesFrom(c.outputData));
      if (sum + n > amount) continue;
      picked.push(c);
      sum += n;
      if (sum === amount) return picked;
    }
    throw new Error("stake cells not found");
  }

  async cancel(lock: ccc.Script, dc: DuelCell) {
    const a = dc.duel.sides[0];
    const stakes = await this.stakeCells(a.lockHash, a.token, a.amount, this.typeOf(dc).hash());
    const tx = ccc.Transaction.from({ inputs: [{ previousOutput: dc.cell.outPoint }, ...stakes.map((c) => ({ previousOutput: c.outPoint }))], cellDeps: this.deps });
    tx.addOutput({ lock, type: this.tokenType(a.token) }, ccc.numLeToBytes(a.amount, 16));
    // The offer cell and the stake hold more than enough CKB, so the wallet would add
    // none of its own cells: add one, because only A's signature may withdraw.
    await this.addOwnCell(tx, lock);
    return tx;
  }

  /** Spends one plain cell of `lock`, so that its owner signs the transaction. */
  private async addOwnCell(tx: ccc.Transaction, lock: ccc.Script) {
    for await (const c of this.client.findCellsByLock(lock, null, true)) {
      if (!c.cellOutput.type && c.outputData === "0x") {
        tx.inputs.push(ccc.CellInput.from({ previousOutput: c.outPoint }));
        tx.addOutput({ lock, capacity: c.cellOutput.capacity }, "0x");
        return;
      }
    }
    throw new Error("no spendable CKB in this wallet");
  }

  /** A duel cell's own type (with its id). */
  typeOf(dc: DuelCell) {
    if (!dc.cell.cellOutput.type) throw new Error("not a duel cell");
    return dc.cell.cellOutput.type;
  }

  async accept(lock: ccc.Script, dc: DuelCell, loadout: number[]) {
    if (argsLen(lock) > MAX_DUEL_LOCK_ARGS) throw new Error("this wallet's lock is too long for a duel");
    const m = D.acceptedBy(dc.duel, lock.hash(), loadout);
    const type = this.typeOf(dc);
    // Resolve pays A's deposit (less RESOLVE_FEE) and maybe both stakes to cells under A's lock, from
    // nothing but the duel's own cells: refuse an offerer whose lock could not hold them.
    const a = dc.duel.sides[0];
    const aStakes = await this.stakeCells(a.lockHash, a.token, a.amount, type.hash());
    const aLock = await this.lockOf(a.lockHash, aStakes[0]);
    const plain = BigInt(8 + 33 + argsLen(aLock)) * CKB;
    const tokenCell = BigInt(8 + 65 + 16 + 33 + argsLen(aLock)) * CKB;
    const stakeCap = aStakes.reduce((n, c) => n + c.cellOutput.capacity, 0n);
    if (argsLen(aLock) > MAX_DUEL_LOCK_ARGS || plain > dc.cell.cellOutput.capacity - RESOLVE_FEE || tokenCell > stakeCap) {
      throw new Error("the offerer's lock could not take its cells back at the end: this duel could never be settled");
    }
    // The match keeps the offer cell's capacity exactly (the script requires it): an offer cell too small to hold
    // the match could never be accepted.
    const capacity = dc.cell.cellOutput.capacity;
    if (capacity < this.duelCapacity(type)) throw new Error("this offer's cell is too small to hold the match: it cannot be accepted");
    const tx = ccc.Transaction.from({ inputs: [{ previousOutput: dc.cell.outPoint }], cellDeps: this.deps });
    tx.addOutput({ lock: this.duelLock(), type, capacity }, D.encode(m));
    const b = dc.duel.sides[1];
    await this.putUp(tx, lock, { token: b.token, amount: b.amount }, loadout, () => this.stakeLock(lock.hash(), type.hash()));
    return tx;
  }

  /** The block that committed the match cell (the seed source until the origin is recorded). */
  async blockOf(dc: DuelCell) {
    const res = await this.client.getTransaction(dc.cell.outPoint.txHash);
    if (!res?.blockHash) throw new Error("duel cell not committed");
    return { hash: res.blockHash, header: await this.client.getHeaderByHash(res.blockHash) };
  }

  /** The seed source of a match: (block hash, out point bytes). */
  async seedOf(dc: DuelCell) {
    if (dc.duel.originSet) return { blockHash: dc.duel.originBlock, outPoint: ccc.bytesFrom(dc.duel.originOutPoint) };
    const { hash } = await this.blockOf(dc);
    return { blockHash: hash, outPoint: dc.cell.outPoint.toBytes() };
  }

  /** The match with its origin recorded, and the header the transaction must name for it. */
  private async withOrigin(dc: DuelCell): Promise<{ next: D.Duel; headerDeps: string[] }> {
    if (dc.duel.originSet) return { next: dc.duel, headerDeps: [] };
    const { hash, header } = await this.blockOf(dc);
    if (!header) throw new Error("header not found");
    return {
      next: { ...dc.duel, originSet: true, originBlock: hash, originOutPoint: ccc.hexFrom(dc.cell.outPoint.toBytes()), originMs: header.timestamp },
      headerDeps: [hash],
    };
  }

  private step(dc: DuelCell, next: D.Duel, act: string, headerDeps: string[], since = 0n) {
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: dc.cell.outPoint, since }],
      outputs: [{ lock: this.duelLock(), type: this.typeOf(dc), capacity: dc.cell.cellOutput.capacity }],
      outputsData: [D.encode(next)],
      cellDeps: this.deps,
      headerDeps,
    });
    tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ inputType: act }));
    return tx;
  }

  /** Commit: `side` posts its hash. The player must sign (add one of their cells). */
  async commit(dc: DuelCell, side: number, hash: string) {
    const { next, headerDeps } = await this.withOrigin(dc);
    const entries = [...next.entries] as [D.Entry, D.Entry];
    entries[side] = { ...entries[side], commit: hash };
    const both = D.committed(entries[0]) && D.committed(entries[1]);
    return this.step(dc, { ...next, entries, phase: both ? 1 : 0 }, D.commitAct(side, hash), headerDeps);
  }

  /** Close the commit window once it is over (anyone). */
  async close(dc: DuelCell) {
    const { next, headerDeps } = await this.withOrigin(dc);
    return this.step(dc, { ...next, phase: 1 }, D.closeAct(), headerDeps, D.sinceAfter(D.commitDeadline(next)));
  }

  /** Reveal (anyone who knows the salt and tape): `result` is the engine's replay. */
  reveal(dc: DuelCell, side: number, salt: Uint8Array, tape: Uint8Array, result: Parameters<typeof D.withReveal>[2]) {
    return this.step(dc, D.withReveal(dc.duel, side, result), D.revealAct(side, salt, tape), []);
  }

  /**
   * Resolve: both stakes to the winner (or back on a tie); A's deposit back to A, less
   * RESOLVE_FEE. It spends nothing but the duel cell and its stakes (the script refuses any
   * other input), so it needs no signature: send it as it is.
   */
  async resolve(dc: DuelCell) {
    const d = dc.duel;
    const { next, headerDeps } = await this.withOrigin(dc);
    const both = d.entries[0].revealed && d.entries[1].revealed;
    const since = both ? 0n : D.sinceAfter(D.revealDeadline(next));
    const typeHash = this.typeOf(dc).hash();
    const stakes = await Promise.all(d.sides.map((s) => this.stakeCells(s.lockHash, s.token, s.amount, typeHash)));
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: dc.cell.outPoint, since }, ...stakes.flat().map((c) => ({ previousOutput: c.outPoint }))],
      cellDeps: this.deps,
      headerDeps,
    });
    const w = D.winner(d);
    const capOf = (cells: ccc.Cell[]) => cells.reduce((s, c) => s + c.cellOutput.capacity, 0n);
    const to = await Promise.all(d.sides.map((s, i) => this.lockOf(s.lockHash, stakes[i][0])));
    for (const side of [0, 1]) {
      const owner = w === null ? side : w;
      tx.addOutput(
        { lock: to[owner], type: this.tokenType(d.sides[side].token), capacity: capOf(stakes[side]) },
        ccc.numLeToBytes(d.sides[side].amount, 16),
      );
    }
    // The duel cell's capacity is A's deposit (paid with the offer): back to A.
    tx.addOutput({ lock: to[0], capacity: dc.cell.cellOutput.capacity - RESOLVE_FEE }, "0x");
    return tx;
  }

  /**
   * A player's lock script from its hash. The duel only stores hashes; the
   * transaction that made the player's stake cell spent the player's own cells,
   * so the lock is among its inputs.
   */
  private async lockOf(lockHash: string, stake: ccc.Cell) {
    const res = await this.client.getTransaction(stake.outPoint.txHash);
    for (const input of res?.transaction.inputs ?? []) {
      const cell = await this.client.getCell(input.previousOutput);
      if (cell && cell.cellOutput.lock.hash() === lockHash) return cell.cellOutput.lock;
    }
    throw new Error(`lock ${lockHash} not found`);
  }
}
