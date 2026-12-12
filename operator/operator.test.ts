// npx tsx --test operator/operator.test.ts
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { bountyFor, decodeResult, DEFAULT_POLICY, receiverIdFor } from "./bounty.js";
import { OperatorError, payBounty, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";

// A real result cell: a cleared run recorded on testnet today (close tx 0xae87bb4b…, output 0).
const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const EMB = 100_000_000n;
const COIN = { name: "EMB", decimals: 8, script: { codeHash: ("0x" + "aa".repeat(32)) as ccc.Hex, hashType: "type" as const, args: ("0x" + "bb".repeat(32)) as ccc.Hex }, cellDeps: [] };
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };

test("decodes a real result cell", () => {
  const r = decodeResult(RESULT);
  assert.equal(r.playerLockHash, "0xc0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c");
  assert.equal(r.status, "cleared");
  assert.equal(r.fightsPassed, 9);
  assert.throws(() => decodeResult(RESULT.slice(0, -2)), /length/);
  assert.throws(() => decodeResult("0x00" + RESULT.slice(4)), /not a result/);
});

test("bounty table, in EMB", () => {
  const base = decodeResult(RESULT);
  assert.equal(bountyFor(base), 1000n * EMB);
  assert.equal(bountyFor({ ...base, status: "extinguished", fightsPassed: 8 }), 600n * EMB);
  assert.equal(bountyFor({ ...base, status: "extinguished", fightsPassed: 2 }), 300n * EMB);
  assert.equal(bountyFor({ ...base, status: "extinguished", fightsPassed: 0 }), 0n);
  assert.equal(bountyFor({ ...base, status: "abandoned", fightsPassed: 9 }), 0n);
});

function deps(overrides: Partial<OperatorDeps> = {}) {
  const paid: string[] = [];
  const tx = ccc.Transaction.from({ outputs: [{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }], outputsData: [RESULT] });
  const client = {
    getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }),
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  const d: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(join(mkdtempSync(join(tmpdir(), "op-")), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount) => ({ invoice: `inv:${id}:${amount}`, paymentHash: "0x" + "11".repeat(32) }),
    pay: async (invoice) => (paid.push(invoice), "0x" + "22".repeat(32)),
    paymentStatus: async () => "Success",
    operatorNode: async () => "02" + "00".repeat(32),
    ...overrides,
  };
  return { d, paid };
}
const lockHash = "0xc0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c" as ccc.Hex;
const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;
const body = (receiver = receiverIdFor(lockHash, auth), index = 0) => ({ receiver_id: receiver, auth_hash: auth, result: { tx_hash: "0x" + "cd".repeat(32), index } });
const status = async (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : 500));

test("pays once, to the player who played the run", async () => {
  const { d, paid } = deps();
  const out = await payBounty(d, body());
  assert.equal(out.amount, (1000n * EMB).toString());
  assert.equal(out.unit, "EMB");
  assert.equal(paid.length, 1);
  assert.equal(await status(payBounty(d, body())), 409, "the same result is paid once");
  assert.equal(await status(payBounty(d, body("00".repeat(16)))), 403, "a receiver of another lock is refused");
  assert.equal(await status(payBounty(d, body(undefined, 1))), 422, "an output that is not a result cell is refused");
  assert.equal(paid.length, 1);
});

test("waits for confirmations, and caps bounties per player per day", async () => {
  const young = deps({ minConfirmations: 20n });
  assert.equal(await status(payBounty(young.d, body())), 422);
  const { d } = deps({ policy: { ...DEFAULT_POLICY, perPlayerPerDay: 0 } });
  assert.equal(await status(payBounty(d, body())), 429);
});

test("a failed payment can be retried", async () => {
  let fail = true;
  const { d } = deps({ pay: async () => { if (fail) throw new Error("no route"); return "0x" + "33".repeat(32); } });
  assert.equal(await status(payBounty(d, body())), 502);
  fail = false;
  assert.equal(await status(payBounty(d, body())), 200);
});
