// Checks on lock scripts the page meets: the wallet's own, and the ones the board or a rival names.
import { ccc } from "@ckb-ccc/core";

/** The most lock args the page accepts from anyone: every standard lock fits, and so does a cell under it. */
export const MAX_LOCK_ARGS = 64;
export const argsTooLong = (lock: ccc.ScriptLike) => ccc.bytesFrom(ccc.Script.from(lock).args).length > MAX_LOCK_ARGS;

/**
 * Whether a lock lets anyone spend its cells without the owner's signature: the anyone-can-pay
 * lock, or omnilock in its anyone-can-pay mode. Every flow takes a wallet input as the owner's
 * consent (offers, duel cancel and commit, runs), so such a wallet is refused.
 */
export async function anyoneCanUnlock(client: { getKnownScript(k: ccc.KnownScript): Promise<ccc.ScriptInfoLike> }, lock: ccc.Script) {
  const acp = await client.getKnownScript(ccc.KnownScript.AnyoneCanPay);
  if (lock.codeHash === acp.codeHash && lock.hashType === acp.hashType) return true;
  const omni = await client.getKnownScript(ccc.KnownScript.OmniLock);
  if (lock.codeHash === omni.codeHash && lock.hashType === omni.hashType) {
    const args = ccc.bytesFrom(lock.args);
    return args.length > 21 && (args[21] & 0x02) !== 0;
  }
  return false;
}
