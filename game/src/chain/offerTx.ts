// Offers on L1 (contracts/embers-offer): pure transaction building, shared by the page and the
// operator's shop. An offer cell holds a card; whoever pays the seller its price in the coin, in
// the same transaction, takes the card. The seller's own input releases it for anything else.
import { ccc } from "@ckb-ccc/core";
import { claimLock, decodeClaimArgs, FEE_RESERVE, lockDep, lockHash20, type Deployment } from "fiber-claim-cell/receiver";

const CKB = 100_000_000n;
/** What a buyer may keep of the offer cell's CKB: enough for the card's token cell under any usual lock. */
export const ALLOWANCE = 150n * CKB;

export type OfferTerms = { sellerLockHash: ccc.Hex; coinTypeHash: ccc.Hex; price: bigint; allowance: bigint };

export const amountOf = (data: ccc.HexLike) => ccc.numLeFromBytes(ccc.bytesFrom(data).slice(0, 16));
/** A token cell's occupied capacity under `lock` (xUDT type, 16-byte data). */
export const tokenCellCapacity = (lock: ccc.ScriptLike) => BigInt(8 + 65 + 16 + 33 + ccc.bytesFrom(ccc.Script.from(lock).args).length) * CKB;

/** Cell deps without repeats: the coin and the cards share the xUDT code cell, and a repeat is refused. */
export function uniqueDeps(deps: ccc.CellDepLike[]) {
  const seen = new Set<string>();
  return deps.map((d) => ccc.CellDep.from(d)).filter((d) => {
    const k = `${d.outPoint.txHash}:${d.outPoint.index}:${d.depType}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function offerLock(codeHash: ccc.HexLike, t: OfferTerms) {
  return ccc.Script.from({
    codeHash,
    hashType: "data2",
    args: ccc.hexFrom(ccc.bytesConcat(t.sellerLockHash, t.coinTypeHash, ccc.numLeToBytes(t.price, 16), ccc.numLeToBytes(t.allowance, 8))),
  });
}

export function decodeOffer(args: ccc.HexLike): OfferTerms {
  const a = ccc.bytesFrom(args);
  if (a.length !== 88) throw new Error("not an offer");
  return { sellerLockHash: ccc.hexFrom(a.slice(0, 32)), coinTypeHash: ccc.hexFrom(a.slice(32, 64)), price: ccc.numLeFromBytes(a.slice(64, 80)), allowance: ccc.numLeFromBytes(a.slice(80, 88)) };
}

/**
 * A listing: `cards` (token cells of the seller holding at least `amount`) into one offer cell.
 * The offer cell funds both cells of a sale: the card's for the buyer (the allowance) and the coin's for the seller.
 */
export function listingTx(p: { offerCodeHash: ccc.HexLike; seller: ccc.Script; cards: ccc.Cell[]; amount: bigint; price: bigint; coin: ccc.ScriptLike; cellDeps: ccc.CellDepLike[] }) {
  const type = p.cards[0].cellOutput.type!;
  const have = p.cards.reduce((n, c) => n + amountOf(c.outputData), 0n);
  const lock = offerLock(p.offerCodeHash, { sellerLockHash: p.seller.hash(), coinTypeHash: ccc.Script.from(p.coin).hash(), price: p.price, allowance: ALLOWANCE });
  const tx = ccc.Transaction.from({
    inputs: p.cards.map((c) => ({ previousOutput: c.outPoint })),
    outputs: [{ lock, type, capacity: tokenCellCapacity(p.seller) + ALLOWANCE }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(p.amount, 16))],
    cellDeps: uniqueDeps(p.cellDeps),
  });
  if (have > p.amount) {
    tx.outputs.push(ccc.CellOutput.from({ lock: p.seller, type }, "0x"));
    tx.outputsData.push(ccc.hexFrom(ccc.numLeToBytes(have - p.amount, 16)));
  }
  return tx;
}

/**
 * A purchase on L1: the offer cell and the buyer's coin cells in; the card to the buyer, the price to
 * the seller (with the CKB the offer lock asks back), the coin's change to the buyer. Complete it
 * with the buyer's fee, change into output 0 (the card cell).
 */
/** In a purchase, the output that holds the card (and the buyer's change). */
export const PURCHASE_CARD_OUTPUT = 1;

export function purchaseTx(p: { offer: ccc.Cell; buyer: ccc.Script; sellerLock: ccc.Script; coin: ccc.ScriptLike; coins: ccc.Cell[]; cellDeps: ccc.CellDepLike[] }) {
  const terms = decodeOffer(p.offer.cellOutput.lock.args);
  if (p.sellerLock.hash() !== terms.sellerLockHash) throw new Error("that is not this offer's seller");
  const coinType = ccc.Script.from(p.coin);
  const have = p.coins.reduce((n, c) => n + amountOf(c.outputData), 0n);
  if (have < terms.price) throw new Error("not enough of the coin");
  // The seller's coin cell is what the offer cell holds beyond the allowance. A seller lock that needs
  // more (or an allowance above the capacity) would make the buyer pay the difference in CKB.
  const owed = p.offer.cellOutput.capacity - terms.allowance;
  if (owed < 0n || tokenCellCapacity(p.sellerLock) > owed) throw new Error("the seller's lock needs more CKB than the offer cell holds for it");
  const sellerCap = owed;
  // The offer is input 0, so the lock looks for the seller's payment at output 0: one coin
  // cell at the offer's own index (no payment can count for two offers). The card is output 1
  // (PURCHASE_CARD_OUTPUT), which also takes the change.
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: p.offer.outPoint }, ...p.coins.map((c) => ({ previousOutput: c.outPoint }))],
    outputs: [
      { lock: p.sellerLock, type: coinType, capacity: sellerCap },
      { lock: p.buyer, type: p.offer.cellOutput.type, capacity: tokenCellCapacity(p.buyer) },
    ],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(terms.price, 16)), ccc.hexFrom(ccc.numLeToBytes(amountOf(p.offer.outputData), 16))],
    cellDeps: uniqueDeps(p.cellDeps),
  });
  if (have > terms.price) {
    tx.outputs.push(ccc.CellOutput.from({ lock: p.buyer, type: coinType, capacity: tokenCellCapacity(p.buyer) }));
    tx.outputsData.push(ccc.hexFrom(ccc.numLeToBytes(have - terms.price, 16)));
  }
  return tx;
}

/** A withdrawal: the card back to the seller. Needs one more input of the seller's own lock, and the fee. */
export function withdrawalTx(p: { offer: ccc.Cell; seller: ccc.Script; cellDeps: ccc.CellDepLike[] }) {
  return ccc.Transaction.from({
    inputs: [{ previousOutput: p.offer.outPoint }],
    outputs: [{ lock: p.seller, type: p.offer.cellOutput.type, capacity: tokenCellCapacity(p.seller) }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(p.offer.outputData), 16))],
    cellDeps: uniqueDeps(p.cellDeps),
  });
}

// ------------------------------------------------------------------ a card locked for a Fiber buyer

/** How long a card locked for a Fiber buyer waits for the payment before it may go back to the seller. */
export const LOCK_SECONDS = 48n * 3600n;
const plainCapacity = (lock: ccc.ScriptLike) => BigInt(8 + 33 + ccc.bytesFrom(ccc.Script.from(lock).args).length) * CKB;

/** Sizes the locked card cell: the buyer's token cell, the seller's change, and the claim fee. */
export function lockedCellSizes(buyerLock: ccc.ScriptLike, sellerLock: ccc.ScriptLike) {
  const receiverCapacity = tokenCellCapacity(buyerLock);
  const occupied = BigInt(8 + 65 + 16 + 33 + 89) * CKB;
  let change = occupied > receiverCapacity ? occupied - receiverCapacity : 0n;
  if (change > 0n && change < plainCapacity(sellerLock)) change = plainCapacity(sellerLock);
  return { receiverCapacity, change, total: receiverCapacity + change + FEE_RESERVE };
}

/**
 * The seller moves `amount` of the card in `offer` (its offer cell) into an async-claim-lock cell (output 0):
 * with the preimage of `paymentHash` (ckb_hash) it can only go to `buyerLock`; after `expirySeconds` only back
 * to the seller; neither needs a signature. Any rest of the card goes back to the seller, and the last output is
 * a plain cell of the seller's for the change: the seller adds one of its own inputs, which releases the offer
 * cell, and completes the fee into that output. Shared by the page (swap.ts) and the operator's shop.
 */
export function lockForBuyerTx(p: {
  offer: ccc.Cell;
  seller: ccc.Script;
  buyerLock: ccc.ScriptLike;
  type: ccc.Script;
  amount: bigint;
  paymentHash: ccc.Hex;
  expirySeconds: bigint;
  claim: Deployment;
  cellDeps: ccc.CellDepLike[];
}) {
  const have = amountOf(p.offer.outputData);
  if (p.amount < 1n || have < p.amount || !p.offer.cellOutput.type?.eq(p.type)) throw new Error("the offer cell does not hold that card");
  const { receiverCapacity, total } = lockedCellSizes(p.buyerLock, p.seller);
  const lock = claimLock(p.claim, {
    hashAlgorithm: "ckb_hash",
    paymentHash: p.paymentHash,
    receiverLockHash: lockHash20(p.buyerLock),
    refundLockHash: lockHash20(p.seller),
    expirySeconds: p.expirySeconds,
    receiverCapacity,
  });
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: p.offer.outPoint }],
    outputs: [{ lock, type: p.type, capacity: total }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(p.amount, 16))],
    cellDeps: uniqueDeps(p.cellDeps),
  });
  if (have > p.amount) {
    tx.outputs.push(ccc.CellOutput.from({ lock: p.seller, type: p.type }, "0x"));
    tx.outputsData.push(ccc.hexFrom(ccc.numLeToBytes(have - p.amount, 16)));
  }
  tx.outputs.push(ccc.CellOutput.from({ lock: p.seller }, "0x"));
  tx.outputsData.push("0x");
  return tx;
}

/** The card of an expired lock back to its seller: spends only the lock cell, after its expiry, with no signature. */
export function refundLockTx(p: { cell: ccc.Cell; sellerLock: ccc.ScriptLike; claim: Deployment; cellDeps: ccc.CellDepLike[] }) {
  const out = p.cell.cellOutput;
  if (out.lock.codeHash !== p.claim.codeHash || out.lock.hashType !== "data2") throw new Error("not locked by the claim lock");
  const args = decodeClaimArgs(out.lock.args);
  if (args.refundLockHash !== lockHash20(p.sellerLock)) throw new Error("this lock refunds to someone else");
  return ccc.Transaction.from({
    cellDeps: uniqueDeps([lockDep(p.claim), ...p.cellDeps]),
    inputs: [{ previousOutput: p.cell.outPoint, since: (1n << 62n) | args.expirySeconds }],
    outputs: [{ lock: p.sellerLock, type: out.type, capacity: out.capacity - FEE_RESERVE }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(amountOf(p.cell.outputData), 16))],
    witnesses: ["0x"],
  });
}
