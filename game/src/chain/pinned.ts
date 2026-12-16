// What this build trusts the operator to name, pinned in the page: the game coin and the
// cosmetics, as issued on testnet (scripts/fiber/coin.mts, scripts/fiber/cosmetics.mts; the
// values are in reports/embers-coin.json and reports/cosmetics.json). /api/info must name
// exactly these. A build for another issue sets VITE_COIN_ARGS and VITE_COSMETIC_ARGS
// (comma-separated, by id) at build time; nothing on the page or in the URL can change them.
import deployment from "../../../contracts/deployments/testnet.json";
import { ccc } from "fiber-claim-cell/receiver";

const COIN_ARGS = "0x2d02f9da6e2604e746ea1fd488c6e60112f88e7fabac7e994c081bd1ce701ea0";
const COSMETIC_ARGS = [
  "0x434a0b85ee92dd64abc8bb5e30fef5f1d1257d81921ca6b5fedc1cab93784a75",
  "0x06f18b8831b5fee73fa270c21b1e23569e66d6fa051d7d220e66702ea6f24851",
  "0xde70437893ac114c4bfdd002ea0e03b6d256c4c02a389f70cf03b38e757d3ca4",
  "0xfd3801098a3634dfc0c03b7281f1c999d1501f8bb0001f8d21284bcf7832f82b",
  "0x48fe77c3313de14d25ab6da51ad5ee8e106ba5c5fb2671745702114987c54a46",
  "0x0e440eb62dc5848d43c53a46fe153b9ca0b34342c24091265503dbe7c9753304",
  "0xaf9a41bf0ddbf4657734a1dd2e43357722bd8d82a5dcf4cf716d5918f68d872e",
  "0x6d00583e2b04aad9c6cfc6345a856b994be05e0ba06630ce94a3e5ce354d71b8",
  // 8–11: the 4.6 page's card sets (scripts/fiber/cosmetics.mts --args derives them; issuing mints them).
  "0x08c6c83b4085424ce77da649c487972d77e3d79fe1477b378499eb886b1025e3",
  "0xa52f21b88ca859794413611f1b5040ce97d01d1b2fbdd9c1fbd12f2ff1f9926e",
  "0x042b9b109a534ce70f62c01146eaa457028eb7a5a8c46abf73a791fd4a2db678",
  "0xe73e466779d7aadeebc9040228c1b9c2dd97e7ce1dea35f9e83175e102afbb54",
];

const xudt = (args: string) => ccc.Script.from({ codeHash: deployment.xudt.codeHash, hashType: "type", args });

/** The game coin's name, as the page shows it (never the operator's or the board's label). */
export const COIN_NAME: string = import.meta.env.VITE_COIN_NAME || "EMB";

/** The game coin's type script. */
export function pinnedCoin() {
  return xudt(import.meta.env.VITE_COIN_ARGS || COIN_ARGS);
}

/** Cosmetic `id`'s type script, or undefined for an id this build does not know. */
export function pinnedCosmetic(id: number) {
  const list = import.meta.env.VITE_COSMETIC_ARGS ? import.meta.env.VITE_COSMETIC_ARGS.split(",").map((s) => s.trim()) : COSMETIC_ARGS;
  const args = Number.isInteger(id) && id >= 0 ? list[id] : undefined;
  return args ? xudt(args) : undefined;
}

// Fee terms the page accepts from an LSP at most, whatever the LSP says. The operator's LSP
// (operator/lsp.ts) asks 0 + 0.1% on path A and 1 CKB + 0.1% on path B, at 1 EMB per CKB.
/** Proportional fee: 1%. */
export const MAX_FEE_PPM = 10_000n;
/** Fixed fee, in CKB shannons: 1 CKB. */
export const MAX_FEE_BASE = 100_000_000n;
/** The rate a CKB amount (the fixed fee, and on path B the coin cell the LSP fronts) is charged at: 1 EMB per CKB. */
export const MAX_UNITS_PER_CKB = 100_000_000n;
