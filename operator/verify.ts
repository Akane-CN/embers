/** Reads a result cell back from the chain and checks that embers-run made it. */
import { ccc } from "fiber-claim-cell";
import { decodeResult, type ResultFacts } from "./bounty.js";

export type RunScript = { codeHash: ccc.Hex; hashType: "data2"; args: ccc.Hex };

export class NotARecordedRun extends Error {}

/**
 * The tag before a bounty commitment. The page puts `BOUNTY_TAG ‖ sha256(token)` in the
 * `output_type` of the witness of the close transaction's first input under the player's own lock:
 * the player's signature covers that witness, so only the player can have put it there. Whoever
 * asks for the run's bounty must show the token. A receiver id alone proves nothing: anyone can
 * register a receiver at the LSP under someone else's lock.
 */
export const BOUNTY_TAG = ccc.bytesFrom("embers-bounty/v1", "utf8");

/** The bounty commitment in a close transaction (sha256 of the player's token), if it has one. */
export async function bountyCommitOf(client: ccc.Client, tx: ccc.Transaction, playerLockHash: string): Promise<ccc.Hex | undefined> {
  for (let i = 0; i < tx.inputs.length && i < 64; i++) {
    const cell = await client.getCell(tx.inputs[i].previousOutput);
    if (cell?.cellOutput.lock.hash() !== playerLockHash) continue;
    // The first input under the player's lock: its witness is the one the signature covers whole.
    const w = tx.getWitnessArgsAt(i);
    const out = w?.outputType ? ccc.bytesFrom(w.outputType) : undefined;
    if (!out || out.length !== BOUNTY_TAG.length + 32) return undefined;
    if (ccc.hexFrom(out.slice(0, BOUNTY_TAG.length)) !== ccc.hexFrom(BOUNTY_TAG)) return undefined;
    return ccc.hexFrom(out.slice(BOUNTY_TAG.length));
  }
  return undefined;
}

export async function verifyResult(
  client: ccc.Client,
  run: RunScript,
  outPoint: { txHash: ccc.Hex; index: number },
  minConfirmations: bigint,
): Promise<ResultFacts & { blockNumber: bigint; bountyCommit?: ccc.Hex }> {
  const got = await client.getTransaction(outPoint.txHash);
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
  let bountyCommit: ccc.Hex | undefined;
  try {
    bountyCommit = await bountyCommitOf(client, ccc.Transaction.from(got.transaction), facts.playerLockHash);
  } catch {
    // Unreadable witnesses or inputs: no commitment, so no bounty.
  }
  return { ...facts, blockNumber: got.blockNumber, bountyCommit };
}
