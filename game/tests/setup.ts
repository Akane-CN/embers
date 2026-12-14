// Every unit test runs offline. The Fiber receiver's chain client (src/chain/rpc.ts) is replaced by one whose every
// call fails at once: a test that needs answers from the chain sets them on the client it is given (each receiver
// gets its own), and none waits on, or depends on, a real node. Before this, receivers read the real testnet in unit
// tests, and a slow answer made tests fail at random.
import { vi } from "vitest";

export function offlineClient(): object {
  return new Proxy({} as Record<string | symbol, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop];
      // Not a promise (awaiting the client must not wait on it).
      if (prop === "then") return undefined;
      return () => Promise.reject(new Error(`offline in unit tests: client.${String(prop)}`));
    },
  });
}

vi.mock("../src/chain/rpc", () => ({ receiverClient: () => offlineClient() }));
