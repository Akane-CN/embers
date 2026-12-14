// npx tsx --test operator/pinned.test.ts
//
// The close transaction pins the bounty's payment hashes (operator/verify.ts BOUNTY_TAG): the operator
// pays only an invoice on one of them, each at most once, so that an LSP (the operator's or a third
// party's) never chooses a hash whose preimage it could know.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ccc } from "fiber-claim-cell";
import { receiverIdFor } from "./bounty.js";
import { OperatorError, payBounty, PaymentUnknown, type OperatorDeps } from "./server.js";
import { BountyStore } from "./store.js";
import { BOUNTY_HASHES, BOUNTY_TAG, parseBountyCommit } from "./verify.js";

const RESULT =
  "0x0103c0f7887b08c6ff5cb1722949cec7fe358eb15c64fe8c6ed67a613a6c4f71e09c00d3b85e57beec9eb72ed2eab00c770f7dc3ea2de0f9a42894c6dc945e873b221700000000040009000000000700000015530000000000008abb5d168e2c5799aaa180d73cfee61cc6984419a2f6aab979355bc1b52f9311ae25dabb7aee6017e9506f7de817b7d494b00fbc6ca1eb16bcbd7cc2ef44ecb3";
const RUN = { codeHash: "0x66922202b3f8e6ea4ce1ce0167d2457e11436f45f722f69f5d87393d4f545f4a" as ccc.Hex, hashType: "data2" as const, args: "0x01" as ccc.Hex };
const CKB = 100_000_000n;
const COIN = { name: "EMB", decimals: 8, script: { codeHash: ("0x" + "aa".repeat(32)) as ccc.Hex, hashType: "type" as const, args: ("0x" + "bb".repeat(32)) as ccc.Hex }, cellDeps: [] };
const COIN_UDT = ccc.hexFrom(ccc.Script.from(COIN.script).toBytes());
const LSP_NODE = "02" + "1a".repeat(32);
const hash = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as ccc.Hex;
const PLAYER = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "c0".repeat(20) });
const TOKEN = "7e".repeat(32);
const AUTH = ("0x" + "ab".repeat(32)) as ccc.Hex;
const COMMITTED = Array.from({ length: BOUNTY_HASHES }, (_, i) => hash(0x9000 + i));
const K = `${hash(0xcd)}:0`;
const sha = (s: string) => createHash("sha256").update(s).digest();
const opStatus = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof OperatorError ? e.status : 500));

/**
 * The operator against one close transaction (its first witness's output_type is `commit`) and a fake LSP
 * whose answer `lsp` decides. The node keeps each payment's status.
 */
function world(commit: Uint8Array, lsp?: (h: string) => { invoiceHash: string; named: string } | Error) {
  const input = ccc.Cell.from({ outPoint: { txHash: hash(0xe0), index: 0 }, cellOutput: { capacity: 1000n * CKB, lock: PLAYER }, outputData: "0x" });
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: input.outPoint }],
    outputs: [{ lock: { codeHash: RUN.codeHash, hashType: "data2", args: "0x" }, type: RUN }],
    outputsData: [RESULT.slice(0, 6) + PLAYER.hash().slice(2) + RESULT.slice(70)],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ outputType: commit }).toBytes())],
  });
  const asked: string[] = [];
  const paid: string[] = [];
  const node = new Map<string, string>();
  const d: OperatorDeps = {
    client: { getTransaction: async () => ({ transaction: tx, status: "committed", blockNumber: 100n }), getCell: async () => input, getTip: async () => 110n } as unknown as ccc.Client,
    run: RUN,
    store: new BountyStore(join(mkdtempSync(join(tmpdir(), "pinned-")), "s.json")),
    lspUrl: "http://lsp",
    coin: COIN,
    requestInvoice: async (_id, amount, _d, _u, h) => {
      asked.push(h);
      const a = lsp ? lsp(h) : { invoiceHash: h, named: h };
      if (a instanceof Error) throw a;
      return { invoice: `inv:${amount}:${a.invoiceHash}`, paymentHash: a.named };
    },
    parseInvoice: async (inv) => ({ paymentHash: inv.split(":")[2], amount: BigInt(inv.split(":")[1]), udt: COIN_UDT, payee: LSP_NODE }),
    lspNode: async () => LSP_NODE,
    pay: async (inv) => {
      const h = inv.split(":")[2];
      paid.push(h);
      node.set(h, "Inflight");
      return h;
    },
    paymentStatus: async (h) => {
      const s = node.get(h);
      if (!s) throw new PaymentUnknown("Payment session not found");
      return s;
    },
    operatorNode: async () => "02" + "00".repeat(32),
    bountyFreeAttempts: 100, // these tests are about the hashes, not the retry pace
  };
  return { d, asked, paid, node };
}
const v2 = (hashes: ccc.Hex[] = COMMITTED, token = TOKEN) => ccc.bytesConcat(BOUNTY_TAG, sha(token), ...hashes);
const ask = (d: OperatorDeps) => payBounty(d, { receiver_id: receiverIdFor(PLAYER.hash(), AUTH), auth_hash: AUTH, bounty_token: TOKEN, result: { tx_hash: hash(0xcd), index: 0 } });

test("parseBountyCommit: the tag, the token's hash and BOUNTY_HASHES distinct payment hashes, nothing else", () => {
  assert.equal(BOUNTY_HASHES, 8);
  const c = parseBountyCommit(v2());
  assert.deepEqual(c, { tokenHash: ccc.hexFrom(sha(TOKEN)), paymentHashes: COMMITTED });
  assert.equal(parseBountyCommit(v2().slice(0, -1)), undefined, "a byte short");
  assert.equal(parseBountyCommit(ccc.bytesConcat(v2(), new Uint8Array(1))), undefined, "a byte over");
  assert.equal(parseBountyCommit(v2(COMMITTED.slice(0, 7))), undefined, "7 hashes");
  assert.equal(parseBountyCommit(v2([...COMMITTED.slice(0, 7), COMMITTED[0]])), undefined, "a hash twice");
  assert.equal(parseBountyCommit(ccc.bytesConcat(ccc.bytesFrom("embers-bounty/v1", "utf8"), sha(TOKEN), ...COMMITTED)), undefined, "the old tag");
});

test("refuses: a close whose commitment repeats a payment hash, or is the old v1 form (tag ‖ sha256(token), no hashes), earns nothing (403), and nothing is asked of the LSP", async () => {
  const dup = world(v2([...COMMITTED.slice(0, 7), COMMITTED[3]]));
  assert.equal(await opStatus(ask(dup.d)), 403);
  const v1 = world(ccc.bytesConcat(ccc.bytesFrom("embers-bounty/v1", "utf8"), sha(TOKEN)));
  assert.equal(await opStatus(ask(v1.d)), 403);
  // The old form under the new tag (no hashes) is no commitment either.
  const bare = world(ccc.bytesConcat(BOUNTY_TAG, sha(TOKEN)));
  assert.equal(await opStatus(ask(bare.d)), 403);
  for (const w of [dup, v1, bare]) {
    assert.deepEqual(w.asked, []);
    assert.deepEqual(w.paid, []);
    assert.equal(w.d.store.get(K), undefined);
  }
  // Control: the page's v2 form is paid, on the first committed hash.
  const ok = world(v2());
  assert.equal((await ask(ok.d)).paymentHash, COMMITTED[0]);
});

test("refuses: an LSP returning an invoice on a hash it chose (not the committed one, whether it names that hash or the committed one) being paid; the committed hash is used up and the next ask is on the next one", async () => {
  const CHOSEN = hash(0x6666); // a hash whose preimage the LSP knows
  let lie: "invoice" | "named" | false = "invoice";
  const w = world(v2(), (h) => (lie === "invoice" ? { invoiceHash: CHOSEN, named: h } : lie === "named" ? { invoiceHash: h, named: CHOSEN } : { invoiceHash: h, named: h }));
  // The invoice itself is on the LSP's hash (it names the committed one): read on the operator's node, refused.
  assert.equal(await opStatus(ask(w.d)), 502);
  // The invoice is on the committed hash but the LSP names another: refused too.
  lie = "named";
  assert.equal(await opStatus(ask(w.d)), 502);
  assert.deepEqual(w.paid, [], "nothing paid");
  const r = w.d.store.get(K)!;
  assert.equal(r.state, "FAILED");
  assert.deepEqual(r.hashesTried, COMMITTED.slice(0, 2), "both committed hashes are used up (an invoice was made on each)");
  // Control: the honest LSP; paid on the third committed hash.
  lie = false;
  const out = await ask(w.d);
  assert.equal(out.paymentHash, COMMITTED[2]);
  assert.deepEqual(w.asked, COMMITTED.slice(0, 3));
  assert.deepEqual(w.paid, [COMMITTED[2]]);
});

test("re-asks walk the committed hashes in order and never reuse one; once all 8 are tried, 410", async () => {
  const w = world(v2());
  for (let i = 0; i < BOUNTY_HASHES; i++) {
    const out = await ask(w.d);
    assert.equal(out.paymentHash, COMMITTED[i], `payment ${i + 1}`);
    // Each comes back (no route, the claim window closed): Failed at the operator's node.
    w.node.set(out.paymentHash, "Failed");
  }
  assert.deepEqual(w.paid, COMMITTED);
  assert.equal(await opStatus(ask(w.d)), 410);
  assert.equal(await opStatus(ask(w.d)), 410);
  assert.equal(w.asked.length, BOUNTY_HASHES, "nothing more is asked of the LSP");
  assert.deepEqual(w.d.store.get(K)?.hashesTried, COMMITTED);
});

test("an LSP refusal before any invoice (too many unpaid invoices, room full, down) leaves the committed hash for the next try; 'not an unused hash' uses it up", async () => {
  let answer: Error | undefined = new Error("this receiver has too many unpaid invoices; try again later");
  const w = world(v2(), (h) => answer ?? { invoiceHash: h, named: h });
  assert.equal(await opStatus(ask(w.d)), 502);
  answer = new Error("fetch failed");
  assert.equal(await opStatus(ask(w.d)), 502);
  assert.deepEqual(w.d.store.get(K)?.hashesTried ?? [], [], "not used up: the LSP made no invoice on it");
  assert.deepEqual(w.asked, [COMMITTED[0], COMMITTED[0]], "the same hash asked for again");
  // The LSP no longer has it as the receiver's unused hash (an invoice was made on it after all, or the
  // receiver never registered it): it is never asked for again.
  answer = new Error("that payment hash is not an unused hash of this receiver");
  assert.equal(await opStatus(ask(w.d)), 502);
  assert.deepEqual(w.d.store.get(K)?.hashesTried, [COMMITTED[0]]);
  answer = undefined;
  assert.equal((await ask(w.d)).paymentHash, COMMITTED[1]);
  assert.deepEqual(w.paid, [COMMITTED[1]]);
});

test("the hashes tried survive a restart (the store) and a re-ask after a known failure", async () => {
  const w = world(v2());
  const first = await ask(w.d);
  w.node.set(first.paymentHash, "Failed");
  // A new process on the same state file.
  const again = world(v2());
  again.d.store = new BountyStore((w.d.store as unknown as { path: string }).path);
  again.node.set(first.paymentHash, "Failed");
  assert.equal((await ask(again.d)).paymentHash, COMMITTED[1]);
  assert.deepEqual(again.d.store.get(K)?.hashesTried, COMMITTED.slice(0, 2));
});
