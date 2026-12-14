/** Reads a result cell back from the chain and checks that embers-run made it. */
import { ccc } from "fiber-claim-cell";
import { decodeResult, type ResultFacts } from "./bounty.js";

export type RunScript = { codeHash: ccc.Hex; hashType: "data2"; args: ccc.Hex };

export class NotARecordedRun extends Error {}

/**
 * A transaction as the node itself reports it, never as ccc's cache remembers it (as
 * fiber-claim-cell's transactionFromNode). ccc's `Client.getTransaction` answers from its cache
 * whenever the node returns `transaction: null` (dropped from the pool, reorged out, never seen,
 * rejected): sendTransaction records "sent", and every earlier answer is kept ("committed"
 * included). Wherever a decision rests on whether the node knows a transaction (committed, given
 * up, reorged out), it is read here: `getTransactionNoCache` (every ccc client has it) when the
 * client offers it, and "sent", which only the cache gives, is taken as unknown.
 */
export async function transactionFromNode(client: ccc.Client, txHash: ccc.HexLike): Promise<ccc.ClientTransactionResponse | undefined> {
  const noCache = (client as { getTransactionNoCache?: (h: ccc.HexLike) => Promise<ccc.ClientTransactionResponse | undefined> }).getTransactionNoCache;
  const res = typeof noCache === "function" ? await noCache.call(client, txHash) : await client.getTransaction(txHash);
  return !res || res.status === "sent" ? undefined : res;
}

/**
 * The tag before a bounty commitment. The page puts
 * `BOUNTY_TAG ‖ sha256(token) ‖ h_0 ‖ … ‖ h_{BOUNTY_HASHES-1}` in the `output_type` of the witness of
 * the close transaction's first input under the player's own lock: the player's signature covers that
 * witness, so only the player can have put it there.
 *
 * - The token: whoever asks for the run's bounty must show it. A receiver id alone proves nothing:
 *   anyone can register a receiver at the LSP under someone else's lock.
 * - The payment hashes (ckb_hash of preimages drawn on the player's device): the operator pays the
 *   bounty only on an invoice for one of them, each at most once. The LSP never chooses the hash, so
 *   neither it nor anyone between the operator and it can know the preimage: an LSP can refuse a
 *   bounty (the payment then comes back), never settle it itself.
 */
export const BOUNTY_TAG = ccc.bytesFrom("embers-bounty/v2", "utf8");
/** How many payment hashes a close commits to: one per payment of the bounty (a failed one is paid again on the next). */
export const BOUNTY_HASHES = 8;

export type BountyCommit = { tokenHash: ccc.Hex; paymentHashes: ccc.Hex[] };

/** Reads a commitment's bytes (see BOUNTY_TAG); undefined if they are not one. */
export function parseBountyCommit(bytes: ccc.BytesLike): BountyCommit | undefined {
  const out = ccc.bytesFrom(bytes);
  if (out.length !== BOUNTY_TAG.length + 32 * (1 + BOUNTY_HASHES)) return undefined;
  if (ccc.hexFrom(out.slice(0, BOUNTY_TAG.length)) !== ccc.hexFrom(BOUNTY_TAG)) return undefined;
  const at = (i: number) => ccc.hexFrom(out.slice(BOUNTY_TAG.length + 32 * i, BOUNTY_TAG.length + 32 * (i + 1)));
  const paymentHashes = Array.from({ length: BOUNTY_HASHES }, (_, i) => at(i + 1));
  // Each hash once: a hash paid twice would have its preimage known from the first payment.
  if (new Set(paymentHashes).size !== paymentHashes.length) return undefined;
  return { tokenHash: at(0), paymentHashes };
}

/** The bounty commitment in a close transaction, if it has one. */
export async function bountyCommitOf(client: ccc.Client, tx: ccc.Transaction, playerLockHash: string): Promise<BountyCommit | undefined> {
  for (let i = 0; i < tx.inputs.length && i < 64; i++) {
    const cell = await client.getCell(tx.inputs[i].previousOutput);
    if (cell?.cellOutput.lock.hash() !== playerLockHash) continue;
    // The first input under the player's lock: its witness is the one the signature covers whole.
    const w = tx.getWitnessArgsAt(i);
    return w?.outputType ? parseBountyCommit(w.outputType) : undefined;
  }
  return undefined;
}

export async function verifyResult(
  client: ccc.Client,
  run: RunScript,
  outPoint: { txHash: ccc.Hex; index: number },
  minConfirmations: bigint,
): Promise<ResultFacts & { blockNumber: bigint; bountyCommit?: BountyCommit }> {
  // The node's own answer: ccc's cache would still call a close that a reorg took out committed.
  const got = await transactionFromNode(client, outPoint.txHash);
  if (!got?.transaction || got.status !== "committed" || got.blockNumber === undefined) {
    throw new NotARecordedRun("that transaction is not on chain");
  }
  const tip = await client.getTip();
  if (tip - got.blockNumber + 1n < minConfirmations) {
    throw new NotARecordedRun(`wait for ${minConfirmations} confirmations`);
  }
  const output = got.transaction.outputs[outPoint.index];
  const data = got.transaction.outputsData[outPoint.index];
  const type = output?.type;
  // The embers-run type script checked every byte of this cell when it was made.
  if (!type || type.codeHash !== run.codeHash || type.hashType !== run.hashType || type.args !== run.args) {
    throw new NotARecordedRun("that output is not an Embers result cell");
  }
  const facts = decodeResult(data);
  let bountyCommit: BountyCommit | undefined;
  try {
    bountyCommit = await bountyCommitOf(client, ccc.Transaction.from(got.transaction), facts.playerLockHash);
  } catch {
    // Unreadable witnesses or inputs: no commitment, so no bounty.
  }
  return { ...facts, blockNumber: got.blockNumber, bountyCommit };
}
