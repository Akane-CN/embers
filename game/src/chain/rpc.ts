// The RPC client a Fiber receiver reads the chain with (claim cells, its own claims). In a file of its own so that
// unit tests run it offline (tests/setup.ts): no unit test reaches a real node.
import { ccc } from "fiber-claim-cell/receiver";

/**
 * One node, no silent fallbacks (R4-P2): a lagging fallback's answer would have a claim sent again, or a payment
 * misread, after the primary had taken it.
 */
export function receiverClient(url?: string): ccc.Client {
  return new ccc.ClientPublicTestnet(url ? { url, fallbacks: [] } : { fallbacks: [] });
}
