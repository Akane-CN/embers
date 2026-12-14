/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1": simulated chain (npm run dev:mock). */
  readonly VITE_MOCK_CHAIN?: string;
  /** "1": test builds only, a private-key signer hook for end-to-end tests. */
  readonly VITE_TEST_HOOKS?: string;
  /** The hosted on-chain build, linked from pages that cannot reach the network. */
  readonly VITE_PUBLIC_URL?: string;
  /** The game coin's xUDT args, for a build against another issue (default: chain/pinned.ts). */
  readonly VITE_COIN_ARGS?: string;
  /** The game coin's name as shown (default "EMB"). */
  readonly VITE_COIN_NAME?: string;
  /** The cosmetics' xUDT args by id, comma-separated (default: chain/pinned.ts). */
  readonly VITE_COSMETIC_ARGS?: string;
  /** The skin to build with: a file name in src/skin/ without .json (default "default"; docs/RESKIN.md). */
  readonly VITE_SKIN?: string;
}
