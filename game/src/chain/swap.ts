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
 *
 * Listing puts the card in an offer cell on L1 (contracts/embers-offer), so it can
 * also be bought with the coin a player holds on L1, in one transaction: whoever pays
 * the seller the price in that same transaction takes the card. A Fiber buyer instead
 * takes the offer, and the seller's page moves the card from the offer cell into the
 * claim lock above (the seller's signature releases an offer cell for anything).
 */
import deployment from "../../../contracts/deployments/testnet.json";
import { ccc, client, getSigner, submitTx, submitTxChangeTo, tokenType, type Progress } from "./chain";
import * as Locks from "./locks";
import { argsTooLong } from "./locks";
import * as O from "./offerTx";
import { claimLock, decodeClaimArgs, encodeClaimArgs, FEE_CAP, FEE_RESERVE, KNOWN_DEPLOYMENTS, lockDep, lockHash20, minimalCapacity } from "fiber-claim-cell/receiver";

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

/** The seller's token cells holding at least `amount` of `token`. */
async function cardCells(seller: ccc.Script, token: number, amount: bigint) {
  const type = tokenType(token);
  const cells: ccc.Cell[] = [];
  let have = 0n;
  for await (const c of client.findCellsOnChain({ script: seller, scriptType: "lock", scriptSearchMode: "exact", filter: { script: type } }, "asc", 50)) {
    // Skip dust: anyone can send a 0-amount token cell.
    if (amountOf(c.outputData) < 1n) continue;
    cells.push(c);
    have += amountOf(c.outputData);
    if (have >= amount) break;
  }
  if (have < amount) throw new Error("this wallet does not hold that card");
  return { type, cells, have };
}

// ------------------------------------------------------------------ offers on L1

type OfferDeployment = { codeHash: string; cellDep: { txHash: string; index: number } };
const OFFER = (deployment as { offer?: OfferDeployment }).offer ?? null;
/** Whether offers on L1 are deployed: a card can then be bought with the coin a player holds on L1. */
export const offersOnL1 = () => !!OFFER;
const offerDep = () => ccc.CellDep.from({ outPoint: OFFER!.cellDep, depType: "code" });
export { ALLOWANCE, decodeOffer, type OfferTerms } from "./offerTx";
export const offerLock = (t: O.OfferTerms) => O.offerLock(OFFER!.codeHash, t);

/**
 * The offer lock trusts an input of the seller's lock to mean the seller signed, so a seller whose lock
 * anyone can unlock must not list (the wallet is also refused at connect, see chain.setSigner).
 */
export const anyoneCanUnlock = (lock: ccc.Script) => Locks.anyoneCanUnlock(client, lock);

/** Seller: puts `amount` of card `token` in an offer cell at `price` of the coin. One signature. */
export async function listCard(p: { token: number; amount: bigint; price: bigint; coin: ccc.ScriptLike; progress: Progress }) {
  const signer = getSigner();
  if (!signer || !OFFER) throw new Error("no wallet, or offers are not deployed");
  p.progress("build");
  const seller = (await signer.getRecommendedAddressObj()).script;
  if (await anyoneCanUnlock(seller)) throw new Error("this wallet's lock lets anyone spend its cells (anyone-can-pay): an offer from it could be taken unpaid");
  const { cells } = await cardCells(seller, p.token, p.amount);
  const tx = O.listingTx({ offerCodeHash: OFFER.codeHash, seller, cards: cells, amount: p.amount, price: p.price, coin: p.coin, cellDeps: [xudtDep] });
  const { hash } = await submitTx(tx, p.progress);
  return { txHash: hash, index: 0 };
}

/** Reads an offer cell back from the chain and checks it against what the board says. */
export async function readOffer(p: { offer: SwapLock; sellerLock: ccc.ScriptLike; coin: ccc.ScriptLike; price: bigint; token: number; amount: bigint; type?: ccc.ScriptLike }) {
  if (p.amount < 1n) throw new Error("the offer does not hold the card");
  const cell = await client.getCellLive({ txHash: p.offer.txHash, index: p.offer.index }, true);
  if (!cell) throw new Error("this offer is no longer on chain");
  const lock = cell.cellOutput.lock;
  if (!OFFER || lock.codeHash !== OFFER.codeHash || lock.hashType !== "data2") throw new Error("not an offer cell");
  const t = O.decodeOffer(lock.args);
  if (t.sellerLockHash !== ccc.Script.from(p.sellerLock).hash()) throw new Error("the offer pays someone else than the seller");
  if (t.coinTypeHash !== ccc.Script.from(p.coin).hash()) throw new Error("the offer asks for another coin");
  if (t.price !== p.price) throw new Error("the offer's price is not the listed price");
  if (!cell.cellOutput.type?.eq(p.type ? ccc.Script.from(p.type) : tokenType(p.token)) || amountOf(cell.outputData) < p.amount) throw new Error("the offer does not hold the card");
  return { cell, terms: t };
}

/** Buyer: takes an offer by paying the seller with the coin this wallet holds on L1. One signature. */
export async function buyOnL1(p: { offer: SwapLock; sellerLock: ccc.ScriptLike; coin: { script: ccc.ScriptLike; cellDeps: ccc.CellDepLike[] }; price: bigint; token: number; amount: bigint; type?: ccc.ScriptLike; progress: Progress }) {
  const signer = getSigner();
  if (!signer) throw new Error("no wallet");
  p.progress("build");
  if (argsTooLong(p.sellerLock)) throw new Error("the seller's lock is too long");
  const { cell, terms } = await readOffer({ ...p, coin: p.coin.script });
  const buyer = (await signer.getRecommendedAddressObj()).script;
  const coinType = ccc.Script.from(p.coin.script);
  const coins: ccc.Cell[] = [];
  let have = 0n;
  for await (const c of client.findCellsOnChain({ script: buyer, scriptType: "lock", scriptSearchMode: "exact", filter: { script: coinType } }, "asc", 50)) {
    coins.push(c);
    have += amountOf(c.outputData);
    if (have >= terms.price) break;
  }
  if (have < terms.price) throw new Error("not enough of the coin on L1 in this wallet");
  const tx = O.purchaseTx({ offer: cell, buyer, sellerLock: ccc.Script.from(p.sellerLock), coin: coinType, coins, cellDeps: [offerDep(), xudtDep, ...p.coin.cellDeps] });
  // The rest of the offer cell's CKB, less the fee, stays in the buyer's card cell.
  return submitTxChangeTo(tx, p.progress, O.PURCHASE_CARD_OUTPUT);
}

/** Seller: takes the card back out of an offer cell. One signature. */
export async function withdrawOffer(p: { offer: SwapLock; progress: Progress }) {
  const signer = getSigner();
  if (!signer) throw new Error("no wallet");
  p.progress("build");
  const cell = await client.getCellLive({ txHash: p.offer.txHash, index: p.offer.index }, true);
  if (!cell) throw new Error("this offer is no longer on chain");
  const seller = (await signer.getRecommendedAddressObj()).script;
  // Only an offer cell that names this wallet as its seller: the signature would release any cell.
  myOffer(cell, seller);
  const tx = O.withdrawalTx({ offer: cell, seller, cellDeps: [offerDep(), xudtDep] });
  // An input of the seller's own lock is what lets the offer cell go.
  return submitTxChangeTo(tx, p.progress, "new", true);
}

/** The terms of an offer cell whose seller is `seller`; throws for any other cell. */
function myOffer(cell: ccc.Cell, seller: ccc.Script) {
  const lock = cell.cellOutput.lock;
  if (!OFFER || lock.codeHash !== OFFER.codeHash || lock.hashType !== "data2") throw new Error("not an offer cell");
  const t = O.decodeOffer(lock.args);
  if (t.sellerLockHash !== seller.hash()) throw new Error("this offer cell is not this wallet's");
  return t;
}

// ------------------------------------------------------------------ Fiber buyers

/**
 * Seller: moves `amount` of card `token` from this wallet's offer cell `from` into a lock for
 * `buyerLock`, payable with the preimage of `paymentHash`. The offer cell must name this wallet as
 * seller and ask `price` of `coin`, the terms it was listed at. The seller's own input releases it.
 * One signature.
 */
export async function lockCard(p: { token: number; amount: bigint; price: bigint; coin: ccc.ScriptLike; buyerLock: ccc.ScriptLike; paymentHash: ccc.Hex; progress: Progress; from: SwapLock; type?: ccc.ScriptLike }) {
  const signer = getSigner();
  if (!signer) throw new Error("no wallet");
  if (!p.from) throw new Error("only a card in this wallet's offer cell is locked for a buyer");
  if (p.amount < 1n) throw new Error("nothing to lock");
  p.progress("build");
  const seller = (await signer.getRecommendedAddressObj()).script;
  if (ccc.Script.from(p.buyerLock).hash() === seller.hash()) throw new Error("the buyer is this wallet");
  if (argsTooLong(p.buyerLock)) throw new Error("the buyer's lock is too long");
  const type = p.type ? ccc.Script.from(p.type) : tokenType(p.token);
  const offer = await client.getCellLive({ txHash: p.from.txHash, index: p.from.index }, true);
  if (!offer) throw new Error("the offer cell is gone");
  const t = myOffer(offer, seller);
  if (t.price !== p.price) throw new Error("the offer cell's price is not the listed price");
  if (t.coinTypeHash !== ccc.Script.from(p.coin).hash()) throw new Error("the offer cell asks for another coin");
  // The buyer's cell comes out of the offer's allowance: a lock that needs more would take the seller's CKB.
  if (tokenCellCapacity(p.buyerLock) > t.allowance) throw new Error("the buyer's lock needs more CKB than the offer allows");
  const cells = [offer];
  const have = amountOf(offer.outputData);
  if (have < p.amount || !offer.cellOutput.type?.eq(type)) throw new Error("the offer cell does not hold that card");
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
  // The offer cell's spare CKB comes back to the seller, and the seller's own input releases it.
  tx.cellDeps.push(offerDep());
  tx.outputs.push(ccc.CellOutput.from({ lock: seller }, "0x"));
  tx.outputsData.push("0x");
  const { hash } = await submitTxChangeTo(tx, p.progress, tx.outputs.length - 1, true);
  return { txHash: hash, index: 0, expirySeconds };
}

/** What a claim of a lock cell leaves for the seller: the surplus over the buyer's cell, less the fee, or nothing when the surplus is only the fee. */
const claimChange = (capacity: bigint, receiverCapacity: bigint) => (capacity - receiverCapacity > FEE_CAP ? capacity - receiverCapacity - FEE_RESERVE : 0n);

/**
 * Buyer: reads the locked card back from the chain and checks every term before paying, including that
 * a claim can actually be built: the cell pays the buyer's cell, the fee, and a change cell the
 * seller's lock can hold. With `from`, the lock transaction must also have spent that offer cell.
 */
export async function verifyLockedCard(p: { lock: SwapLock; token: number; amount: bigint; buyerLock: ccc.ScriptLike; sellerLock: ccc.ScriptLike; paymentHash: string; from?: SwapLock; minConfirmations?: bigint; type?: ccc.ScriptLike }) {
  if (p.amount < 1n) throw new Error("the cell does not hold the card");
  const got = await client.getTransaction(p.lock.txHash);
  if (!got?.transaction || got.status !== "committed" || got.blockNumber === undefined) throw new NotYet("the card is not locked on chain yet");
  const tip = await client.getTip();
  if (tip - got.blockNumber + 1n < (p.minConfirmations ?? 3n)) throw new NotYet("waiting for confirmations");
  if (p.from && !got.transaction.inputs?.some((i) => i.previousOutput.txHash === p.from!.txHash && Number(i.previousOutput.index) === p.from!.index)) {
    throw new Error("the card was not locked from the offer this page took");
  }
  const live = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!live) throw new Error("the locked card was already spent");
  const out = live.cellOutput;
  if (out.lock.codeHash !== CLAIM.codeHash || out.lock.hashType !== "data2") throw new Error("not locked by the claim lock");
  const args = decodeClaimArgs(out.lock.args);
  const need = sizes(p.buyerLock, { codeHash: out.lock.codeHash, hashType: "data2", args: "0x" + "00".repeat(20) });
  if (args.paymentHash !== p.paymentHash) throw new Error("the lock's payment hash is not the invoice's");
  if (args.hashAlgorithm !== "ckb_hash") throw new Error("unexpected hash algorithm");
  if (args.receiverLockHash !== lockHash20(p.buyerLock)) throw new Error("the card is not locked for this buyer");
  if (args.refundLockHash !== lockHash20(p.sellerLock)) throw new Error("the refund does not go to the seller");
  if (args.receiverCapacity < need.receiverCapacity) throw new Error("too little capacity for the buyer's cell");
  // The claim's shape, as sizes() makes it: the buyer's cell, then either nothing but the fee, or the fee and a change cell.
  const surplus = out.capacity - args.receiverCapacity;
  if (surplus < FEE_RESERVE) throw new Error("the cell holds less than it promises the buyer");
  const change = claimChange(out.capacity, args.receiverCapacity);
  if (change > 0n && change < minimalCapacity(p.sellerLock)) throw new Error("the cell's change is too small to form a cell, so no claim is possible");
  if (!out.type?.eq(p.type ? ccc.Script.from(p.type) : tokenType(p.token)) || amountOf(live.outputData) < p.amount) throw new Error("the cell does not hold the card");
  const left = args.expirySeconds - BigInt(Math.floor(Date.now() / 1000));
  if (left < CLAIM_MARGIN_SECONDS + 3n * 3600n) throw new Error("the lock expires too soon to pay safely");
  if (left > LOCK_SECONDS + 3600n) throw new Error("the lock expires too far ahead");
  return { expirySeconds: args.expirySeconds, capacity: out.capacity, args, cell: live };
}

/** Buyer: claims the card with the preimage its payment revealed. No signature. */
export async function claimCard(p: { lock: SwapLock; preimage: ccc.Hex; buyerLock: ccc.ScriptLike; sellerLock: ccc.ScriptLike }) {
  const cell = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!cell) throw new Error("the locked card is gone");
  const args = decodeClaimArgs(cell.cellOutput.lock.args);
  // The change must go to the lock the refund names, or the claim is invalid.
  if (lockHash20(p.sellerLock) !== args.refundLockHash) throw new Error("the seller's lock is not the one the lock cell refunds to");
  const change = claimChange(cell.cellOutput.capacity, args.receiverCapacity);
  const tx = ccc.Transaction.from({
    cellDeps: [lockDep(CLAIM), xudtDep],
    inputs: [{ previousOutput: cell.outPoint, since: 0n }],
    outputs: [{ lock: p.buyerLock, type: cell.cellOutput.type, capacity: args.receiverCapacity }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(cell.outputData), 16))],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({ lock: p.preimage }).toBytes())],
  });
  if (change > 0n) {
    tx.outputs.push(ccc.CellOutput.from({ lock: p.sellerLock, capacity: change }));
    tx.outputsData.push("0x");
  }
  return client.sendTransaction(tx);
}

/** Anyone, after expiry: the card goes back to the seller. No signature. */
export async function refundCard(p: { lock: SwapLock; sellerLock: ccc.ScriptLike }) {
  const cell = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!cell) throw new Error("the locked card is gone");
  const out = cell.cellOutput;
  if (out.lock.codeHash !== CLAIM.codeHash || out.lock.hashType !== "data2") throw new Error("not locked by the claim lock");
  const args = decodeClaimArgs(out.lock.args);
  if (args.refundLockHash !== lockHash20(p.sellerLock)) throw new Error("this lock refunds to someone else");
  const tx = ccc.Transaction.from({
    cellDeps: [lockDep(CLAIM), xudtDep],
    inputs: [{ previousOutput: cell.outPoint, since: (1n << 62n) | args.expirySeconds }],
    outputs: [{ lock: p.sellerLock, type: cell.cellOutput.type, capacity: cell.cellOutput.capacity - FEE_RESERVE }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(cell.outputData), 16))],
    witnesses: ["0x"],
  });
  return client.sendTransaction(tx);
}

/**
 * Seller: the card of an expired lock back, if the lock is live, refunds to `sellerLock` and its
 * expiry (with a margin for the chain's median time) has passed. `gone`: the lock is no longer live.
 */
export async function refundIfExpired(p: { lock: SwapLock; sellerLock: ccc.ScriptLike }): Promise<{ refundTx?: string; gone?: boolean }> {
  const cell = await client.getCellLive({ txHash: p.lock.txHash, index: p.lock.index }, true);
  if (!cell) return { gone: true };
  const out = cell.cellOutput;
  if (out.lock.codeHash !== CLAIM.codeHash || out.lock.hashType !== "data2") return {};
  const args = decodeClaimArgs(out.lock.args);
  if (args.refundLockHash !== lockHash20(p.sellerLock)) return {};
  if (BigInt(Math.floor(Date.now() / 1000)) < args.expirySeconds + REFUND_MARGIN_SECONDS) return {};
  return { refundTx: await refundCard(p) };
}
/** The chain judges a timestamp `since` by its median time, some minutes behind the clock. */
export const REFUND_MARGIN_SECONDS = 15n * 60n;

export { encodeClaimArgs };
