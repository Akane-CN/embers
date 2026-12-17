import { describe, expect, it } from "vitest";
import { pickSetOffer } from "../src/chain/shopPick";

const SHOP = "0x" + "11".repeat(32);
const OTHER = "0x" + "22".repeat(32);
const offer = (id: string, item: number | undefined, seller: string, state = "open") => ({ id, item, state, seller: { lockHash: seller } });

describe("card set offers: the shop's first, and only the shop's over Fiber", () => {
  const offers = [offer("a", 8, OTHER), offer("b", 8, SHOP), offer("c", 9, OTHER), offer("d", 8, SHOP, "taken")];
  it("takes the shop's open offer even when another seller's is listed first", () => {
    expect(pickSetOffer(offers, 8, SHOP)?.id).toBe("b");
    expect(pickSetOffer(offers, 8, SHOP, true)?.id).toBe("b");
  });
  it("falls back to another seller's offer only when not over Fiber", () => {
    expect(pickSetOffer(offers, 9, SHOP)?.id).toBe("c");
    expect(pickSetOffer(offers, 9, SHOP, true)).toBeUndefined();
  });
  it("never picks an offer that is not open, another item, or anything for an unknown item or shop", () => {
    expect(pickSetOffer([offer("d", 8, SHOP, "taken")], 8, SHOP)).toBeUndefined();
    expect(pickSetOffer(offers, 10, SHOP)).toBeUndefined();
    expect(pickSetOffer(offers, undefined, SHOP)).toBeUndefined();
    expect(pickSetOffer(offers, 8, undefined, true)).toBeUndefined();
  });
});
