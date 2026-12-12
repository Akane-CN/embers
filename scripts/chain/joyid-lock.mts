// Checks that the on-chain JoyID lock accepts Embers transactions laid out exactly
// as the browser builds them, without the JoyID web app.
//
// JoyID's popup cannot be automated today (it rejects the WebAuthn credential of a
// virtual authenticator by its AAGUID; see light-dapp-kit's e2e/joyid.spec.ts), so
// this script does what a JoyID native key does: it holds a P-256 key and signs the
// transaction's JoyID challenge as a WebAuthn assertion (authenticatorData ‖
// clientDataJSON), in the witness format of @joyid/ckb's buildSignedTx. The real
// JoyID lock on testnet then accepts or rejects:
//
//   starter grant to a JoyID address (no signature, once per address) → open a run → play →
//   close (signature in witness 0, tape in witness 1, same lock group) → claim.
//
//   TESTNET_KEY_FILE=…  (only to read the deployment; it signs nothing here)
//   JOYID_TEST_KEY_FILE=…  (P-256 key in PKCS#8 PEM; created if missing)
//   NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/joyid-lock.mts
import { ccc } from "@ckb-ccc/core";
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alreadyGranted, grantTx, partitionOf, poolLockOf } from "../../game/src/chain/grant.ts";
import { A, Engine } from "../../game/src/engine.ts";
import { EXPLORER, allDeps, dep, loadDeployment, mintLock, root, runType, tokenType } from "./common.mts";

const JOYID = {
  codeHash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hashType: "type" as const,
};
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const d = loadDeployment();
const client = new ccc.ClientPublicTestnet();
const engine = Engine.fromBytes(readFileSync(join(root, "game/public/embers.wasm")));
const report: Record<string, unknown> = { steps: [] as unknown[] };
const step = (name: string, hash: string) => {
  console.log(`${name}: ${EXPLORER}/transaction/${hash}`);
  (report.steps as unknown[]).push({ name, tx: hash });
};

// ------------------------------------------------------------------ the key
const keyFile = process.env.JOYID_TEST_KEY_FILE!;
if (!existsSync(keyFile)) writeFileSync(keyFile, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const key = createPrivateKey(readFileSync(keyFile));
const jwk = key.export({ format: "jwk" }) as { x: string; y: string };
const pubkey = ccc.bytesConcat(Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url"));
const lock = ccc.Script.from({ codeHash: JOYID.codeHash, hashType: JOYID.hashType, args: ccc.hexFrom(ccc.bytesConcat([0, 1], ccc.hashCkb(pubkey).slice(0, 42))) });
const address = ccc.Address.fromScript(lock, client).toString();
const reader = new ccc.SignerCkbScriptReadonly(client, lock);
console.log(`JoyID test address ${address}`);
report.address = address;

// ------------------------------------------------------------------ JoyID signing
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const u64le = (n: number) => ccc.numLeToBytes(n, 8);

/** Signs as a JoyID native (main) key would, over every input locked by `lock`. */
async function signJoyId(tx: ccc.Transaction) {
  const idx: number[] = [];
  for (let i = 0; i < tx.inputs.length; i++) {
    const cell = await tx.inputs[i].getCell(client);
    if (cell.cellOutput.lock.eq(lock)) idx.push(i);
  }
  while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push("0x");
  const first = tx.getWitnessArgsAt(idx[0]) ?? ccc.WitnessArgs.from({});
  // The challenge (calculateChallenge in @joyid/ckb): the first witness with a 129-byte zero lock.
  const empty = ccc.WitnessArgs.from({ ...first, lock: ccc.hexFrom(new Uint8Array(129)) }).toBytes();
  const h = new ccc.HasherCkb();
  h.update(tx.hash());
  h.update(u64le(empty.length));
  h.update(empty);
  for (const i of idx.slice(1)) {
    const w = ccc.bytesFrom(tx.witnesses[i]);
    h.update(u64le(w.length));
    h.update(w);
  }
  for (const w of tx.witnesses.slice(tx.inputs.length)) {
    const b = ccc.bytesFrom(w);
    h.update(u64le(b.length));
    h.update(b);
  }
  const challenge = h.digest().slice(2);
  // The WebAuthn assertion: authenticatorData (37 bytes: rpIdHash, flags UP|UV, counter) and clientDataJSON.
  const authData = ccc.bytesConcat(createHash("sha256").update("testnet.joyid.dev").digest(), [0x05], [0, 0, 0, 1]);
  const clientData = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(challenge, "utf8").toString("base64url"), origin: "https://testnet.joyid.dev", crossOrigin: false }),
  );
  const base = ccc.bytesConcat(authData, createHash("sha256").update(clientData).digest());
  const raw = sign("sha256", base, { key, dsaEncoding: "ieee-p1363" });
  let s = BigInt("0x" + raw.subarray(32).toString("hex"));
  if (s > N / 2n) s = N - s; // low-S
  const sig = ccc.bytesConcat(raw.subarray(0, 32), ccc.numBeToBytes(s, 32));
  first.lock = ccc.hexFrom(ccc.bytesConcat([1], pubkey, sig, authData, clientData));
  tx.setWitnessArgsAt(idx[0], first);
  return tx;
}

async function submit(name: string, tx: ccc.Transaction, signJoy = true) {
  if (signJoy) await signJoyId(tx);
  const hash = await client.sendTransaction(tx);
  step(name, hash);
  await client.waitTransaction(hash, 0, 900_000, 3000);
  return hash;
}

async function plainCell() {
  for await (const c of client.findCellsByLock(lock, null, true)) if (c.outputData === "0x" && !c.cellOutput.type) return c;
  throw new Error("no plain cell");
}

/** Fee completion for a JoyID-signed tx: inputs and change from the JoyID address; a fee rate that covers the witness added later. */
async function complete(tx: ccc.Transaction) {
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.JoyId);
  await tx.completeInputsByCapacity(reader);
  await tx.completeFeeBy(reader, 6000);
}

// ------------------------------------------------------------------ 1. grant (no signature)
const sponsor = d.sponsor!;
let balance = await reader.getBalance();
if (balance < 700n * 100_000_000n) {
  // One grant per address, paid straight to it: the pool cell serving this address, back with it listed.
  const partitions = sponsor.partitions ?? 1;
  let pool: ccc.Cell | undefined;
  for await (const c of client.findCellsByLock(poolLockOf(sponsor), null, true)) {
    const data = ccc.bytesFrom(c.outputData);
    if (data.length >= 2 && data[0] === partitionOf(lock, partitions) && data[1] === partitions) pool = c;
  }
  if (!pool) throw new Error("no pool cell serves this address");
  if (alreadyGranted(pool.outputData, lock)) throw new Error("this JoyID address has had its grant; fund it from the faucet");
  await submit("grant (pool → this JoyID address)", grantTx(sponsor, pool, lock), false);
  balance = await reader.getBalance();
}
console.log(`balance ${ccc.fixedPointToString(balance)} CKB`);

// ------------------------------------------------------------------ 2. open (JoyID signs)
const runData = ccc.bytesConcat([0, d.rulesVersion], lock.hash(), [0]);
const open = ccc.Transaction.from({ outputs: [{ lock, type: runType(d) }], outputsData: [ccc.hexFrom(runData)], cellDeps: allDeps(d) });
await complete(open);
const openHash = await submit("open a run (JoyID signature)", open);
const blockHash = (await client.getTransaction(openHash))!.blockHash!;

// ------------------------------------------------------------------ 3. play
const outPoint = ccc.bytesConcat(openHash, [0, 0, 0, 0]);
const h = engine.newRun(ccc.bytesFrom(blockHash), outPoint, []);
for (let i = 0; i < 600 && engine.state(h).phase !== "ended"; i++) {
  const s = engine.state(h);
  if (s.phase === "auction") {
    engine.apply(h, A.leave());
    continue;
  }
  let best = { m: 1, v: -1 };
  for (let m = 1; m < 1 << s.hand.length; m++) {
    const p = engine.preview(h, m);
    if (p && p.settlement > best.v) best = { m, v: p.settlement };
  }
  engine.apply(h, A.play(best.m));
}
const tape = engine.tape(h);
const rc = engine.resultCell(runData, outPoint, tape);
if ("error" in rc) throw new Error(rc.error);
const r = engine.result(h)!;
console.log(`played: ${r.status}, ${r.fights_passed}/9`);
report.result = { status: r.status, fights: r.fights_passed, debt: r.debt };

// ------------------------------------------------------------------ 4. close, browser layout
const close = ccc.Transaction.from({
  inputs: [{ previousOutput: (await plainCell()).outPoint }, { previousOutput: { txHash: openHash, index: 0 } }],
  outputs: [{ lock, type: runType(d) }],
  outputsData: ["0x" + rc.data],
  cellDeps: allDeps(d),
  headerDeps: [blockHash],
});
close.setWitnessArgsAt(1, ccc.WitnessArgs.from({ inputType: ccc.hexFrom(tape) }));
await complete(close);
const closeHash = await submit("close: signature in witness 0, tape in witness 1 (JoyID signature)", close);

// ------------------------------------------------------------------ 5. claim, browser layout
const pay = engine.payout(ccc.bytesFrom("0x" + rc.data));
if (pay && !("error" in pay)) {
  const mLock = mintLock(d, pay.token);
  let mint: ccc.Cell | undefined;
  for await (const c of client.findCellsByLock(mLock, null, true)) {
    mint = c;
    break;
  }
  const claim = ccc.Transaction.from({
    inputs: [{ previousOutput: (await plainCell()).outPoint }, { previousOutput: { txHash: closeHash, index: 0 } }, { previousOutput: mint!.outPoint }],
    outputs: [{ lock: mLock, capacity: mint!.cellOutput.capacity }, { lock, type: tokenType(d, pay.token) }],
    outputsData: ["0x", ccc.hexFrom(ccc.numLeToBytes(pay.amount, 16))],
    cellDeps: allDeps(d),
  });
  await complete(claim);
  await submit(`claim ${pay.amount} of token ${pay.token} (JoyID signature)`, claim);
  report.payout = pay;
} else console.log("pays nothing");

writeFileSync(join(root, "reports/chain-joyid-lock.json"), JSON.stringify(report, null, 2) + "\n");
console.log("JoyID lock accepted every transaction; wrote reports/chain-joyid-lock.json");
process.exit(0);
