// npx tsx --test operator/operator.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { bountyFor, decodeResult, DEFAULT_POLICY, receiverIdFor } from "./bounty.js";
import { createOperatorServer, OperatorError, payBounty, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";
import { BOUNTY_TAG } from "./verify.js";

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

// The player, and its result: the real cell with the player's lock hash in it (bytes 2..34).
const PLAYER = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "c0".repeat(20) });
const lockHash = PLAYER.hash();
const TOKEN = "7e".repeat(32);
/** The payment hashes the close commits to (the player's; the operator pays only on these). */
const HASHES = Array.from({ length: 8 }, (_, i) => ("0x" + (0xd0 + i).toString(16).repeat(32)) as ccc.Hex);

/** The close transaction: the witness of its first input (the player's) commits to sha256(token). */
function closeTx(token = TOKEN) {
  const input = ccc.Cell.from({ outPoint: { txHash: "0x" + "e0".repeat(32), index: 0 }, cellOutput: { capacity: 1000n * EMB, lock: PLAYER }, outputData: "0x" });
  const commit = ccc.bytesConcat(BOUNTY_TAG, createHash("sha256").update(token).digest(), ...HASHES);
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: input.outPoint }],
    outputs: [{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }],
    outputsData: [RESULT.slice(0, 6) + lockHash.slice(2) + RESULT.slice(70)],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ outputType: commit }).toBytes())],
  });
  return { tx, input };
}

function deps(overrides: Partial<OperatorDeps> = {}) {
  const paid: string[] = [];
  const { tx, input } = closeTx();
  const client = {
    getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }),
    getCell: async () => input,
    getTip: async () => 110n,
  } as unknown as ccc.Client;
  const d: OperatorDeps = {
    client,
    run: RUN,
    store: new BountyStore(join(mkdtempSync(join(tmpdir(), "op-")), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (id, amount, _d, _u, hash) => ({ invoice: `inv:${id}:${amount}:${hash}`, paymentHash: hash }),
    pay: async (invoice) => (paid.push(invoice), "0x" + "22".repeat(32)),
    // The operator's node reads the LSP's invoice: here, the honest LSP's.
    parseInvoice: async (invoice) => ({ paymentHash: invoice.split(":")[3], amount: BigInt(invoice.split(":")[2]), udt: ccc.hexFrom(ccc.Script.from(COIN.script).toBytes()), payee: "02" + "15".repeat(32) }),
    lspNode: async () => "02" + "15".repeat(32),
    paymentStatus: async () => "Success",
    operatorNode: async () => "02" + "00".repeat(32),
    ...overrides,
  };
  return { d, paid };
}
const auth = ("0x" + "ab".repeat(32)) as ccc.Hex;
const body = (receiver = receiverIdFor(lockHash, auth), index = 0, token = TOKEN) => ({ receiver_id: receiver, auth_hash: auth, bounty_token: token, result: { tx_hash: "0x" + "cd".repeat(32), index } });
const status = async (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : 500));

test("pays once, to the player who played the run", async () => {
  const { d, paid } = deps();
  assert.equal(await status(payBounty(d, { ...body(), bounty_token: undefined })), 400, "the token is required");
  assert.equal(await status(payBounty(d, body(undefined, 0, "00".repeat(32)))), 403, "a token the close tx does not commit to is refused");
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
  // fnn records a payment it could not route as Failed. Since adversarial5 a pay() error leaves the
  // bounty SENDING until the node says what became of it (here: Failed), then it is paid again.
  let nodeSays = "Failed";
  const { d } = deps({
    pay: async () => {
      if (fail) throw new Error("no route");
      nodeSays = "Success";
      return "0x" + "33".repeat(32);
    },
    paymentStatus: async () => nodeSays,
  });
  assert.equal(await status(payBounty(d, body())), 502);
  fail = false;
  assert.equal(await status(payBounty(d, body())), 200);
});

test("the CORS preflight answer may be cached: a page's JSON POSTs are not preflighted every time", async () => {
  const { d } = deps();
  const server = createOperatorServer(d);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/api/bounty`, { method: "OPTIONS", headers: { origin: "https://game.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    assert.equal(res.status, 204);
    assert.ok(Number(res.headers.get("access-control-max-age")) >= 7200);
  } finally {
    server.close();
  }
});

test("GET answers carry an ETag: an unchanged board or info is a 304 with no body; /api/info asks the node at most once a minute", async () => {
  let asked = 0;
  const { d } = deps({ operatorNode: async () => (asked++, "02" + "00".repeat(32)) });
  const server = createOperatorServer(d);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}/api/info`;
    const first = await fetch(url);
    assert.equal(first.status, 200);
    const etag = first.headers.get("etag")!;
    assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
    assert.equal(first.headers.get("cache-control"), "no-cache");
    const again = await fetch(url, { headers: { "if-none-match": etag } });
    assert.equal(again.status, 304);
    assert.equal((await again.text()).length, 0);
    for (let i = 0; i < 5; i++) await (await fetch(url)).text();
    assert.equal(asked, 1, "the node key is reused for a minute");
    // A changed answer has another ETag.
    const other = await fetch(url, { headers: { "if-none-match": '"stale"' } });
    assert.equal(other.status, 200);
  } finally {
    server.close();
  }
});
