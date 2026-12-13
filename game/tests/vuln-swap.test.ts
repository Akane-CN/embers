// Adversarial checks of the buyer's side of a card trade over Fiber (swap.ts):
// verifyLockedCard is what the buyer's page relies on before it pays from the
// player's node, and claimCard is how the card comes out after paying.
// The chain is a fake client that returns the cells an attacker would create.
// Tests named "refuses:" are regression tests for attacks an adversarial review found.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { claimLock, decodeClaimArgs, FEE_CAP, KNOWN_DEPLOYMENTS, lockHash20 } from "fiber-claim-cell/receiver";
import deployment from "../../contracts/deployments/testnet.json";

const fake = vi.hoisted(() => ({
  cells: new Map<string, unknown>(),
  sent: [] as unknown[],
  /** The inputs of the transaction getTransaction returns. */
  inputs: undefined as unknown,
  signer: null as unknown,
}));

vi.mock("../src/chain/chain", async () => {
  const { ccc } = await import("@ckb-ccc/core");
  const dep = (await import("../../contracts/deployments/testnet.json")).default;
  const tokenType = (t: number) => ccc.Script.from({ codeHash: dep.xudt.codeHash, hashType: "type", args: dep.tokens[t].mintLockHash });
  const client = {
    getTransaction: async () => ({ transaction: { inputs: fake.inputs }, status: "committed", blockNumber: 100n }),
    getTip: async () => 200n,
    getCellLive: async (op: { txHash: string; index: number }) => fake.cells.get(`${op.txHash}:${Number(op.index)}`) ?? undefined,
    // The real table of known testnet scripts (no network): anyone-can-pay, omnilock, …
    getKnownScript: (k: ccc.KnownScript) => new ccc.ClientPublicTestnet().getKnownScript(k),
    sendTransaction: async (tx: unknown) => {
      fake.sent.push(tx);
      return "0x" + "ee".repeat(32);
    },
  };
  return { ccc, client, tokenType, getSigner: () => fake.signer, submitTx: vi.fn(), submitTxChangeTo: vi.fn(async () => ({ hash: "0x" + "ab".repeat(32) })) };
});

import * as swap from "../src/chain/swap";

const CKB = 100_000_000n;
const secp = (b: string) => ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + b.repeat(20) });
const buyer = secp("bb");
const seller = secp("5e");
const preimage = ("0x" + "42".repeat(32)) as ccc.Hex;
const paymentHash = ccc.hashCkb(preimage);
const tokenType = (t: number) => ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: deployment.tokens[t].mintLockHash });
const LOCK = { txHash: "0x" + "1c".repeat(32), index: 0 };

/** A claim-lock cell on chain, as a seller could create it with its own code. */
function lockCell(o: { receiverCapacity: bigint; capacity: bigint; amount: bigint; refund?: ccc.Script; hoursLeft?: bigint }) {
  const lock = claimLock(KNOWN_DEPLOYMENTS.testnet!, {
    hashAlgorithm: "ckb_hash",
    paymentHash,
    receiverLockHash: lockHash20(buyer),
    refundLockHash: lockHash20(o.refund ?? seller),
    expirySeconds: BigInt(Math.floor(Date.now() / 1000)) + (o.hoursLeft ?? 40n) * 3600n,
    receiverCapacity: o.receiverCapacity,
  });
  const cell = ccc.Cell.from({
    outPoint: LOCK,
    cellOutput: { lock, type: tokenType(0), capacity: o.capacity },
    outputData: ccc.hexFrom(ccc.numLeToBytes(o.amount, 16)),
  });
  fake.cells.set(`${LOCK.txHash}:0`, cell);
  return cell;
}

const verify = (amount = 1n, from?: { txHash: string; index: number }) => swap.verifyLockedCard({ lock: LOCK, token: 0, amount, buyerLock: buyer, sellerLock: seller, paymentHash, from });
const minCapacity = (lock: ccc.Script) => BigInt(8 + 32 + 1 + ccc.bytesFrom(lock.args).length) * CKB;
const outSum = (tx: ccc.Transaction) => tx.outputs.reduce((n, o) => n + o.capacity, 0n);

describe("buyer over Fiber: verifyLockedCard / claimCard", () => {
  it("control: an honest lock cell passes and its claim balances", async () => {
    // What swap.lockCard itself builds: 142 CKB for the buyer, 69 CKB change, the fee reserve.
    const cell = lockCell({ receiverCapacity: 142n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n });
    await expect(verify()).resolves.toBeTruthy();
    fake.sent.length = 0;
    await swap.claimCard({ lock: LOCK, preimage, buyerLock: buyer, sellerLock: seller });
    const tx = fake.sent[0] as ccc.Transaction;
    expect(outSum(tx)).toBeLessThanOrEqual(cell.cellOutput.capacity);
    expect(tx.outputs[1].capacity).toBeGreaterThanOrEqual(minCapacity(seller));
  });

  it("refuses: a lock cell whose receiverCapacity is more than the cell holds, so the card could never be claimed", async () => {
    // The seller writes receiverCapacity = 10,000 CKB into the args of a 211 CKB cell. No claim can be
    // valid (async-claim-lock: ReceiverCapacityExceedsCell); after 48 h the seller would refund the card
    // and keep the money too. The page refuses before paying.
    lockCell({ receiverCapacity: 10_000n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n });
    await expect(verify()).rejects.toThrow(/less than it promises/);
  });

  it("refuses: a lock cell whose surplus is too small to form the change cell the lock demands", async () => {
    // receiverCapacity 181 CKB leaves a surplus of 30 CKB: more than FEE_CAP, so async-claim-lock requires
    // an output 1 to the refund lock, but 30 CKB cannot hold a 61 CKB cell.
    const cell = lockCell({ receiverCapacity: 181n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n });
    expect(cell.cellOutput.capacity - 181n * CKB).toBeGreaterThan(FEE_CAP);
    await expect(verify()).rejects.toThrow(/change is too small/);
  });

  it("refuses: an amount of 0, so a lock cell holding no card never passes", async () => {
    lockCell({ receiverCapacity: 142n * CKB, capacity: 211n * CKB + 100_000n, amount: 0n });
    await expect(verify(0n)).rejects.toThrow(/does not hold the card/);
    await expect(verify(1n)).rejects.toThrow(/does not hold the card/);
  });

  it("refuses: a lock that expires much later than the 48 h a seller's page sets", async () => {
    lockCell({ receiverCapacity: 142n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n, hoursLeft: 400n });
    await expect(verify()).rejects.toThrow(/too far ahead/);
  });

  it("refuses: a lock transaction that did not spend the offer cell the buyer took", async () => {
    lockCell({ receiverCapacity: 142n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n });
    const offer = { txHash: "0x" + "0f".repeat(32), index: 0 };
    fake.inputs = [{ previousOutput: { txHash: "0x" + "99".repeat(32), index: 0n } }];
    await expect(verify(1n, offer)).rejects.toThrow(/not locked from the offer/);
    fake.inputs = [{ previousOutput: { txHash: offer.txHash, index: 0n } }];
    await expect(verify(1n, offer)).resolves.toBeTruthy();
    fake.inputs = undefined;
  });

  it("refuses: claimCard with a seller lock that is not the one the refund hash names (the claim would fail on chain)", async () => {
    const cell = lockCell({ receiverCapacity: 142n * CKB, capacity: 211n * CKB + 100_000n, amount: 1n });
    await expect(verify()).resolves.toBeTruthy();
    // The buyer's page checks the seller against the lock cell's refund hash, so a mismatched pair is refused.
    await expect(swap.verifyLockedCard({ lock: LOCK, token: 0, amount: 1n, buyerLock: buyer, sellerLock: secp("0f"), paymentHash })).rejects.toThrow(/refund does not go to the seller/);
    fake.sent.length = 0;
    await expect(swap.claimCard({ lock: LOCK, preimage, buyerLock: buyer, sellerLock: secp("0f") })).rejects.toThrow(/refunds to/);
    expect(fake.sent).toHaveLength(0);
    expect(decodeClaimArgs(cell.cellOutput.lock.args).refundLockHash).toBe(lockHash20(seller));
  });

  it("refuses: buying on L1 an offer cell holding 0 of the card, even when the board says amount \"0\"", async () => {
    const coin = ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: "0x" + "e0".repeat(32) });
    const lock = swap.offerLock({ sellerLockHash: seller.hash(), coinTypeHash: coin.hash(), price: 300n * CKB, allowance: swap.ALLOWANCE });
    const OFFER = { txHash: "0x" + "0f".repeat(32), index: 0 };
    fake.cells.set(`${OFFER.txHash}:0`, ccc.Cell.from({ outPoint: OFFER, cellOutput: { lock, type: tokenType(0), capacity: 292n * CKB }, outputData: ccc.hexFrom(ccc.numLeToBytes(0n, 16)) }));
    const read = (amount: bigint) => swap.readOffer({ offer: OFFER, sellerLock: seller, coin, price: 300n * CKB, token: 0, amount });
    await expect(read(0n)).rejects.toThrow(/does not hold the card/);
    await expect(read(1n)).rejects.toThrow(/does not hold the card/);
  });
});

describe("seller: lockCard / withdrawOffer only touch this wallet's own offer cells", () => {
  const coin = ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args: "0x" + "e0".repeat(32) });
  const OFFER = { txHash: "0x" + "0e".repeat(32), index: 0 };
  const offerCell = (owner: ccc.Script, price: bigint) =>
    fake.cells.set(
      `${OFFER.txHash}:0`,
      ccc.Cell.from({
        outPoint: OFFER,
        cellOutput: { lock: swap.offerLock({ sellerLockHash: owner.hash(), coinTypeHash: coin.hash(), price, allowance: swap.ALLOWANCE }), type: tokenType(0), capacity: 292n * CKB },
        outputData: ccc.hexFrom(ccc.numLeToBytes(1n, 16)),
      }),
    );
  const lock = (price: bigint, from: typeof OFFER | undefined = OFFER) =>
    swap.lockCard({ token: 0, amount: 1n, price, coin, buyerLock: buyer, paymentHash, progress: vi.fn(), from: from! });
  beforeAll(() => {
    fake.signer = { getRecommendedAddressObj: async () => ({ script: seller }) };
  });

  it("control: the seller's own offer cell at the listed price is locked for the buyer", async () => {
    offerCell(seller, 300n * CKB);
    await expect(lock(300n * CKB)).resolves.toMatchObject({ index: 0 });
  });

  it("refuses: an offer cell of another seller (the board names it, the wallet's signature would release it)", async () => {
    offerCell(secp("a7"), 300n * CKB);
    await expect(lock(300n * CKB)).rejects.toThrow(/not this wallet's/);
    await expect(swap.withdrawOffer({ offer: OFFER, progress: vi.fn() })).rejects.toThrow(/not this wallet's/);
  });

  it("refuses: the seller's offer cell at another price than the one it listed", async () => {
    offerCell(seller, 1n);
    await expect(lock(300n * CKB)).rejects.toThrow(/price/);
  });

  it("refuses: locking from the wallet's loose token cells (no offer cell)", async () => {
    await expect(lock(300n * CKB, undefined)).rejects.toThrow(/offer cell/);
  });

  it("refuses: withdrawing a cell that is not an offer cell", async () => {
    fake.cells.set(`${OFFER.txHash}:0`, ccc.Cell.from({ outPoint: OFFER, cellOutput: { lock: seller, type: tokenType(0), capacity: 142n * CKB }, outputData: ccc.hexFrom(ccc.numLeToBytes(1n, 16)) }));
    await expect(swap.withdrawOffer({ offer: OFFER, progress: vi.fn() })).rejects.toThrow(/not an offer cell/);
  });
});

describe("a seller whose lock anyone can unlock", () => {
  it("refuses: listing from the anyone-can-pay lock, or omnilock in its anyone-can-pay mode", async () => {
    const t = new ccc.ClientPublicTestnet();
    const acp = await t.getKnownScript(ccc.KnownScript.AnyoneCanPay);
    const omni = await t.getKnownScript(ccc.KnownScript.OmniLock);
    const secp = await t.getKnownScript(ccc.KnownScript.Secp256k1Blake160);
    const lock = (s: { codeHash: ccc.Hex; hashType: ccc.HashType }, args: string) => ccc.Script.from({ codeHash: s.codeHash, hashType: s.hashType, args });
    // The offer lock's seller path trusts an input of the seller's lock to mean the seller signed.
    expect(await swap.anyoneCanUnlock(lock(acp, "0x" + "5e".repeat(20)))).toBe(true);
    expect(await swap.anyoneCanUnlock(lock(omni, "0x00" + "5e".repeat(20) + "02"))).toBe(true);
    // Control: the usual signature locks.
    expect(await swap.anyoneCanUnlock(lock(omni, "0x00" + "5e".repeat(20) + "00"))).toBe(false);
    expect(await swap.anyoneCanUnlock(lock(secp, "0x" + "5e".repeat(20)))).toBe(false);
  });
});
