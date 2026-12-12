/**
 * Card trades: the card stays on L1, the payment goes over Fiber, and neither
 * happens without the other.
 *
 * 1. The buyer takes an offer. The seller asks its LSP for an invoice of the price.
 *    That invoice is locked by one of the seller's own payment hashes H, whose
 *    preimage r only the seller holds.
 * 2. The seller locks the card on L1 in an async-claim-lock cell (fiber-claim-cell,
 *    RFC 0001): with r it can only go to the buyer's lock; after the expiry it can
 *    only go back to the seller. No signature either way.
 * 3. The buyer reads that cell back from the chain and checks it. Only then does it
 *    pay the invoice over Fiber, from its own node.
 * 4. The seller is paid (over its channel, or by claiming on L1). Being paid reveals
 *    r, and r reaches the buyer's node as the proof of payment. The buyer claims the
 *    card with r.
 *
 * If the buyer never pays, the card returns to the seller at expiry. If the seller
 * never takes the money, the buyer's payment fails back. The buyer's TLC is limited
 * to expire 12 hours before the card's lock does, so the buyer always has time to
 * claim the card once it has paid.
 */
import deployment from "../../../contracts/deployments/testnet.json";
import { ccc, client, getSigner, submitTx, tokenType, type Progress } from "./chain";
import { claimLock, decodeClaimArgs, encodeClaimArgs, FEE_CAP, FEE_RESERVE, KNOWN_DEPLOYMENTS, lockDep, lockHash20 } from "fiber-claim-cell/receiver";

const CLAIM = KNOWN_DEPLOYMENTS.testnet!;
const CKB = 100_000_000n;
const xudtDep = ccc.CellDep.from({ outPoint: { txHash: deployment.xudt.cellDep.txHash, index: deployment.xudt.cellDep.index }, depType: "code" });
/** How long the seller's card waits for the buyer's payment. */
export const LOCK_SECONDS = 48n * 3600n;
/** The buyer's payment must be settled or failed this long before the card's lock expires. */
export const CLAIM_MARGIN_SECONDS = 12n * 3600n;

const tokenCellCapacity = (lock: ccc.ScriptLike) => BigInt(8 + 65 + 16 + 33 + ccc.bytesFrom(ccc.Script.from(lock).args).length) * CKB;
const plainCapacity = (lock: ccc.ScriptLike) => BigInt(8 + 33 + ccc.bytesFrom(ccc.Script.from(lock).args).length) * CKB;
const amountOf = (data: ccc.HexLike) => ccc.numLeFromBytes(ccc.bytesFrom(data).slice(0, 16));

/** Sizes the locked card cell: the buyer's token cell, the seller's change, and the claim fee. */
function sizes(buyerLock: ccc.ScriptLike, sellerLock: ccc.ScriptLike) {
  const receiverCapacity = tokenCellCapacity(buyerLock);
  const occupied = BigInt(8 + 65 + 16 + 33 + 89) * CKB;
  let change = occupied > receiverCapacity ? occupied - receiverCapacity : 0n;
  if (change > 0n && change < plainCapacity(sellerLock)) change = plainCapacity(sellerLock);
  return { receiverCapacity, change, total: receiverCapacity + change + FEE_RESERVE };
}

export type SwapLock = { txHash: string; index: number };

/** Not an error: the chain has not caught up yet. Try again on the next tick. */
export class NotYet extends Error {}

/** Seller: locks `amount` of card `token` for `buyerLock`, payable with the preimage of `paymentHash`. One signature. */
export async function lockCard(p: { token: number; amount: bigint; buyerLock: ccc.ScriptLike; paymentHash: ccc.Hex; progress: Progress }) {
  const signer = getSigner();
  if (!signer) throw new Error("no wallet");
  p.progress("build");
  const seller = (await signer.getRecommendedAddressObj()).script;
  const type = tokenType(p.token);
  const cells: ccc.Cell[] = [];
  let have = 0n;
  for await (const c of client.findCellsOnChain({ script: seller, scriptType: "lock", scriptSearchMode: "exact", filter: { script: type } }, "asc", 50)) {
    cells.push(c);
    have += amountOf(c.outputData);
    if (have >= p.amount) break;
  }
  if (have < p.amount) throw new Error("this wallet does not hold that card");
  const expirySeconds = BigInt(Math.floor(Date.now() / 1000)) + LOCK_SECONDS;
  const { receiverCapacity, total } = sizes(p.buyerLock, seller);
  const lock = claimLock(CLAIM, {
    hashAlgorithm: "ckb_hash",
    paymentHash: p.paymentHash,
    receiverLockHash: lockHash20(p.buyerLock),
    refundLockHash: lockHash20(seller),
    expirySeconds,
    receiverCapacity,
  });
  const tx = ccc.Transaction.from({
    inputs: cells.map((c) => ({ previousOutput: c.outPoint })),
    outputs: [{ lock, type, capacity: total }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(p.amount, 16))],
    cellDeps: [xudtDep],
  });
  if (have > p.amount) {
    tx.outputs.push(ccc.CellOutput.from({ lock: seller, type }, "0x"));
    tx.outputsData.push(ccc.hexFrom(ccc.numLeToBytes(have - p.amount, 16)));
  }
  const { hash } = await submitTx(tx, p.progress);
  return { txHash: hash, index: 0, expirySeconds };
}

/** Buyer: reads the locked card back from the chain and checks every term before paying. */
export async function verifyLockedCard(p: { lock: SwapLock; token: number; amount: bigint; buyerLock: ccc.ScriptLike; sellerLockHash: string; paymentHash: string; minConfirmations?: bigint }) {
  const got = await client.getTransaction(p.lock.txHash);
  if (!got?.transaction || got.status !== "committed" || got.blockNumber === undefined) throw new NotYet("the card is not locked on chain yet");
  const tip = await client.getTip();
  if (tip - got.blockNumber + 1n < (p.minConfirmations ?? 3n)) throw new NotYet("waiting for confirmations");
  const live = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!live) throw new Error("the locked card was already spent");
  const out = live.cellOutput;
  if (out.lock.codeHash !== CLAIM.codeHash || out.lock.hashType !== "data2") throw new Error("not locked by the claim lock");
  const args = decodeClaimArgs(out.lock.args);
  const need = sizes(p.buyerLock, { codeHash: out.lock.codeHash, hashType: "data2", args: "0x" + "00".repeat(20) });
  if (args.paymentHash !== p.paymentHash) throw new Error("the lock's payment hash is not the invoice's");
  if (args.hashAlgorithm !== "ckb_hash") throw new Error("unexpected hash algorithm");
  if (args.receiverLockHash !== lockHash20(p.buyerLock)) throw new Error("the card is not locked for this buyer");
  if (args.refundLockHash !== p.sellerLockHash.slice(0, 42)) throw new Error("the refund does not go to the seller");
  if (args.receiverCapacity < need.receiverCapacity) throw new Error("too little capacity for the buyer's cell");
  if (!out.type?.eq(tokenType(p.token)) || amountOf(live.outputData) < p.amount) throw new Error("the cell does not hold the card");
  const left = args.expirySeconds - BigInt(Math.floor(Date.now() / 1000));
  if (left < CLAIM_MARGIN_SECONDS + 3n * 3600n) throw new Error("the lock expires too soon to pay safely");
  return { expirySeconds: args.expirySeconds, capacity: out.capacity, args, cell: live };
}

/** Buyer: claims the card with the preimage its payment revealed. No signature. */
export async function claimCard(p: { lock: SwapLock; preimage: ccc.Hex; buyerLock: ccc.ScriptLike; sellerLock: ccc.ScriptLike }) {
  const cell = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!cell) throw new Error("the locked card is gone");
  const args = decodeClaimArgs(cell.cellOutput.lock.args);
  const change = cell.cellOutput.capacity - args.receiverCapacity - FEE_RESERVE;
  const tx = ccc.Transaction.from({
    cellDeps: [lockDep(CLAIM), xudtDep],
    inputs: [{ previousOutput: cell.outPoint, since: 0n }],
    outputs: [{ lock: p.buyerLock, type: cell.cellOutput.type, capacity: args.receiverCapacity }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(cell.outputData), 16))],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ lock: p.preimage }).toBytes())],
  });
  if (change > FEE_CAP) {
    tx.outputs.push(ccc.CellOutput.from({ lock: p.sellerLock, capacity: change }));
    tx.outputsData.push("0x");
  }
  return client.sendTransaction(tx);
}

/** Anyone, after expiry: the card goes back to the seller. No signature. */
export async function refundCard(p: { lock: SwapLock; sellerLock: ccc.ScriptLike }) {
  const cell = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!cell) throw new Error("the locked card is gone");
  const args = decodeClaimArgs(cell.cellOutput.lock.args);
  const tx = ccc.Transaction.from({
    cellDeps: [lockDep(CLAIM), xudtDep],
    inputs: [{ previousOutput: cell.outPoint, since: (1n << 62n) | args.expirySeconds }],
    outputs: [{ lock: p.sellerLock, type: cell.cellOutput.type, capacity: cell.cellOutput.capacity - FEE_RESERVE }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(cell.outputData), 16))],
    witnesses: ["0x"],
  });
  return client.sendTransaction(tx);
}

export { encodeClaimArgs };
