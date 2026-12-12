// npx tsx --test operator/duel.test.ts
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { A, Engine } from "../game/src/engine.js";
import { playBot } from "../scripts/chain/bot.mjs";
import { receiverIdFor } from "./bounty.js";
import { commitmentOf, DUEL_LIMITS, DuelError, duelWinner, Duels, seedOutPoint, type DuelDeps } from "./duel.js";

const EMB = 100_000_000n;
const engine = Engine.fromBytes(readFileSync(new URL("../game/public/embers.wasm", import.meta.url)));
const COIN = { name: "EMB", decimals: 8, script: { codeHash: ("0x" + "aa".repeat(32)) as ccc.Hex, hashType: "type" as const, args: ("0x" + "bb".repeat(32)) as ccc.Hex }, cellDeps: [] };
const SEED_BLOCK = "0x" + "5e".repeat(32);
const sha256 = (s: string) => "0x" + createHash("sha256").update(s).digest("hex");
const hex = (b: Uint8Array) => ccc.hexFrom(b);

/** A player: a lock, a receiver registered at the "LSP", and a duel token. */
function player(n: number) {
  const lock = { codeHash: ("0x" + "9b".repeat(32)) as ccc.Hex, hashType: "type" as const, args: ("0x" + n.toString(16).padStart(2, "0").repeat(20)) as ccc.Hex };
  const authHash = ("0x" + (n + 16).toString(16).repeat(64)).slice(0, 66);
  const token = `duel-token-${n}`;
  const lockHash = ccc.Script.from(lock).hash();
  return { lock, lockHash, token, body: { lock, auth_hash: authHash, receiver_id: receiverIdFor(lockHash, authHash as ccc.Hex), duel_auth_hash: sha256(token) } };
}

/** A fake operator node and LSP: invoices, holds and payments, with preimages known only to the "LSP". */
function world() {
  const preimages = new Map<string, string>(); // hash → preimage (the winners' side)
  const invoices = new Map<string, { status: string; amount: bigint; settledWith?: string }>(); // operator's hold invoices
  const payments = new Map<string, { status: string; preimage?: string }>();
  const log: string[] = [];
  let now = 1_000_000;
  let tip = 100n;
  let paid = 0;
  const deps: DuelDeps = {
    statePath: join(mkdtempSync(join(tmpdir(), "duel-")), "duels.json"),
    coin: COIN,
    requestInvoice: async (receiverId, amount) => {
      const r = hex(randomBytes(32));
      const h = ccc.hashCkb(r);
      preimages.set(h, r);
      return { invoice: `lsp:${receiverId}:${amount}:${h}`, paymentHash: h };
    },
    node: {
      holdInvoice: async (p) => {
        invoices.set(p.paymentHash, { status: "Open", amount: p.amount });
        return `hold:${p.paymentHash}`;
      },
      invoiceStatus: async (h) => invoices.get(h)!.status,
      settle: async (h, r) => {
        assert.equal(ccc.hashCkb(r), h, "settled with the preimage of its hash");
        invoices.get(h)!.status = "Paid";
        invoices.get(h)!.settledWith = r;
      },
      cancel: async (h) => {
        if (invoices.get(h)!.status !== "Paid") invoices.get(h)!.status = "Cancelled";
      },
      pay: async (invoice) => {
        paid++;
        const h = invoice.split(":")[3];
        payments.set(h, { status: "Success", preimage: preimages.get(h) });
        return h;
      },
      payment: async (h) => {
        const p = payments.get(h);
        if (!p) throw new Error("payment not found");
        return p;
      },
    },
    chain: { tip: async () => tip, blockHash: async (n) => (n <= tip ? SEED_BLOCK : undefined), holds: async (_lock, card) => card !== 5 },
    engine: { decodeTape: (t) => engine.decodeTape(t) as never, verifyTape: (t) => engine.verifyTape(t) },
    now: () => now,
    log: (m) => log.push(m),
  };
  return {
    deps,
    invoices,
    payments,
    log,
    paid: () => paid,
    advance: (ms: number) => (now += ms),
    mine: (n: bigint) => (tip += n),
  };
}

/** Plays a run on the duel's seed: the bot, or a run conceded at once. */
function tape(id: string, loadout: number[], strong: boolean) {
  const h = strong ? playBot(engine, SEED_BLOCK, seedOutPoint(id), loadout) : engine.newRun(ccc.bytesFrom(SEED_BLOCK), seedOutPoint(id), loadout);
  if (!strong) engine.apply(h, A.concede());
  return hex(engine.tape(h));
}

const status = async (p: Promise<unknown> | (() => unknown)) =>
  (typeof p === "function" ? Promise.resolve().then(p) : p).then(
    () => 200,
    (e) => (e instanceof DuelError ? e.status : 500),
  );

async function started(loadoutA: number[] = [0], loadoutB: number[] = []) {
  const w = world();
  const duels = new Duels(w.deps);
  const a = player(1);
  const b = player(2);
  const { id } = await duels.create({ ...a.body, stake: (500n * EMB).toString(), loadout: loadoutA, commit_window: 600, reveal_window: 300 });
  await duels.accept(id, { ...b.body, loadout: loadoutB });
  return { w, duels, a, b, id };
}

async function staked(loadoutA: number[] = [0], loadoutB: number[] = []) {
  const s = await started(loadoutA, loadoutB);
  const d = s.duels.view(s.duels["duels" as never][s.id]);
  for (const side of d.sides) s.w.invoices.get(side.stakeHash!)!.status = "Received";
  s.w.mine(3n);
  await s.duels.tick();
  return s;
}

const duelOf = (duels: Duels, id: string) => duels.list().find((d) => d.id === id)!;

test("create checks the stake, the windows, the receiver and the cards brought", async () => {
  const w = world();
  const duels = new Duels(w.deps);
  const a = player(1);
  const ok = { ...a.body, stake: (500n * EMB).toString(), loadout: [0], commit_window: 600, reveal_window: 300 };
  assert.equal(await status(duels.create(ok)), 200);
  assert.equal(await status(duels.create({ ...ok, stake: (100n * EMB).toString() })), 400, "below the L1 fallback's cost");
  assert.equal(await status(duels.create({ ...ok, commit_window: 30 })), 400);
  assert.equal(await status(duels.create({ ...ok, receiver_id: "00".repeat(16) })), 403, "a receiver of another lock");
  assert.equal(await status(duels.create({ ...ok, loadout: [5] })), 422, "a card this lock does not hold");
  assert.equal(await status(duels.create({ ...ok, loadout: [1, 1] })), 400);
});

test("each player stakes with a hold invoice locked by the other's hash", async () => {
  const { w, duels, id } = await started();
  const d = duelOf(duels, id);
  assert.equal(d.state, "staking");
  const [sa, sb] = d.sides as [NonNullable<(typeof d.sides)[0]>, NonNullable<(typeof d.sides)[0]>];
  assert.equal(sa.stakeHash, sb.winHash, "A's stake opens only with B's preimage");
  assert.equal(sb.stakeHash, sa.winHash, "B's stake opens only with A's preimage");
  assert.equal(w.invoices.get(sa.stakeHash!)!.amount, 500n * EMB);
  assert.equal(BigInt(d.seed!.blockNumber), 100n + DUEL_LIMITS.seedBlocksAhead, "the seed block is not mined yet");
  assert.equal(await status(duels.accept(id, { ...player(3).body, loadout: [] })), 409, "one accept only");
});

test("the winner is paid through the LSP; its preimage settles the loser's stake; the winner's own stake returns", async () => {
  const { w, duels, a, b, id } = await staked([0], []);
  let d = duelOf(duels, id);
  assert.equal(d.state, "playing");
  assert.equal(d.seed!.blockHash, SEED_BLOCK);
  const ta = tape(id, [0], true);
  const tb = tape(id, [], false);
  const salt = (n: number) => "0x" + n.toString(16).repeat(64).slice(0, 64);
  assert.equal(await status(() => duels.reveal(id, { duel_token: a.token, salt: salt(1), tape: ta })), 409, "no reveal before both commit");
  duels.commit(id, { duel_token: a.token, commitment: commitmentOf(a.lockHash, salt(1), ta) });
  duels.commit(id, { duel_token: b.token, commitment: commitmentOf(b.lockHash, salt(2), tb) });
  assert.equal(await status(() => duels.commit(id, { duel_token: "nobody", commitment: "0x" + "00".repeat(32) })), 403);
  assert.equal(await status(() => duels.reveal(id, { duel_token: a.token, salt: salt(9), tape: ta })), 422, "a reveal must match the commitment");
  duels.reveal(id, { duel_token: a.token, salt: salt(1), tape: ta });
  duels.reveal(id, { duel_token: b.token, salt: salt(2), tape: tb });
  await duels.tick(); // decides and pays
  await duels.tick(); // learns the preimage, settles
  d = duelOf(duels, id);
  assert.equal(d.winner, 0);
  assert.equal(d.state, "done");
  const [sa, sb] = d.sides as [NonNullable<(typeof d.sides)[0]>, NonNullable<(typeof d.sides)[0]>];
  assert.equal(w.invoices.get(sb.stakeHash!)!.status, "Paid", "the loser's stake is settled");
  assert.equal(w.invoices.get(sb.stakeHash!)!.settledWith, w.payments.get(sa.winHash!)!.preimage, "…with the preimage the winner revealed");
  assert.equal(w.invoices.get(sa.stakeHash!)!.status, "Cancelled", "the winner's own stake goes back");
  assert.equal(w.paid(), 1);
});

test("a tape played on another seed, or with other cards, is refused", async () => {
  const salt = "0x" + "11".repeat(32);
  for (const other of [{ seed: "0x" + "77".repeat(32), loadout: [0] }, { seed: "", loadout: [1] }]) {
    const { w, duels, a, id } = await staked([0], []);
    const t = tape(other.seed || id, other.loadout, false);
    duels.commit(id, { duel_token: a.token, commitment: commitmentOf(a.lockHash, salt, t) });
    w.advance(601_000);
    assert.equal(await status(() => duels.reveal(id, { duel_token: a.token, salt, tape: t })), 422);
  }
});

test("a restart while paying the winner never pays twice", async () => {
  const { w, duels, a, b, id } = await staked([], []);
  const ta = tape(id, [], true);
  const tb = tape(id, [], false);
  const salt = "0x" + "55".repeat(32);
  duels.commit(id, { duel_token: a.token, commitment: commitmentOf(a.lockHash, salt, ta) });
  duels.commit(id, { duel_token: b.token, commitment: commitmentOf(b.lockHash, salt, tb) });
  duels.reveal(id, { duel_token: a.token, salt, tape: ta });
  duels.reveal(id, { duel_token: b.token, salt, tape: tb });
  await duels.tick();
  assert.equal(w.paid(), 1);
  const again = new Duels(w.deps);
  await again.tick();
  await again.tick();
  assert.equal(duelOf(again, id).state, "done");
  assert.equal(w.paid(), 1);
});

test("the side that does not reveal loses", async () => {
  const { w, duels, a, b, id } = await staked([], []);
  const tb = tape(id, [], false);
  const salt = "0x" + "22".repeat(32);
  duels.commit(id, { duel_token: a.token, commitment: "0x" + "33".repeat(32) });
  duels.commit(id, { duel_token: b.token, commitment: commitmentOf(b.lockHash, salt, tb) });
  duels.reveal(id, { duel_token: b.token, salt, tape: tb });
  await duels.tick();
  assert.equal(duelOf(duels, id).state, "playing", "A may still reveal");
  w.advance(601_000 + 301_000);
  await duels.tick();
  await duels.tick();
  const d = duelOf(duels, id);
  assert.equal(d.winner, 1);
  assert.equal(d.state, "done");
});

test("a draw, or nobody playing, returns both stakes", async () => {
  const draw = await staked([], []);
  const t = tape(draw.id, [], false);
  const salt = "0x" + "44".repeat(32);
  for (const p of [draw.a, draw.b]) draw.duels.commit(draw.id, { duel_token: p.token, commitment: commitmentOf(p.lockHash, salt, t) });
  for (const p of [draw.a, draw.b]) draw.duels.reveal(draw.id, { duel_token: p.token, salt, tape: t });
  await draw.duels.tick();
  let d = duelOf(draw.duels, draw.id);
  assert.equal(d.winner, null);
  assert.equal(d.state, "done");
  for (const s of d.sides) assert.equal(draw.w.invoices.get(s!.stakeHash!)!.status, "Cancelled");
  assert.equal(draw.w.paid(), 0);

  const idle = await staked([], []);
  idle.w.advance(601_000);
  await idle.duels.tick();
  d = duelOf(idle.duels, idle.id);
  assert.equal(d.state, "done");
  assert.match(d.note!, /nobody/);
});

test("a stake that never arrives voids the duel and returns the other stake", async () => {
  const { w, duels, id } = await started();
  const d0 = duelOf(duels, id);
  w.invoices.get(d0.sides[0]!.stakeHash!)!.status = "Received";
  w.mine(3n);
  await duels.tick();
  assert.equal(duelOf(duels, id).state, "staking");
  w.advance(DUEL_LIMITS.stakeWindowMs + 61_000);
  await duels.tick();
  const d = duelOf(duels, id);
  assert.equal(d.state, "void");
  assert.equal(w.invoices.get(d.sides[0]!.stakeHash!)!.status, "Cancelled");
});

test("the referee's order is embers-duel's", () => {
  const r = (status: string, settlement: number, embers: number) => ({ salt: "", tape: "", status, fights: 0, embers, settlement, atMs: 0 });
  assert.equal(duelWinner(r("cleared", 10, 0), r("extinguished", 99_999, 50)), 0, "cleared beats a higher score");
  assert.equal(duelWinner(r("extinguished", 10, 0), r("extinguished", 11, 0)), 1);
  assert.equal(duelWinner(r("cleared", 10, 3), r("cleared", 10, 2)), 0, "then embers left");
  assert.equal(duelWinner(r("cleared", 10, 3), r("cleared", 10, 3)), null);
  assert.equal(duelWinner(undefined, r("conceded", 0, 0)), 1);
});
