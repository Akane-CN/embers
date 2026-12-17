// Which open offer of a card set (a cosmetic item) the page takes. The board also shows sets that other
// wallets put up on the same offer contract, and over Fiber only the shop locks a set by itself (another
// seller would have to be online to lock it), so the shop's own offer comes first, and alone if asked.
export type PickableOffer = { item?: number; state: string; seller: { lockHash: string } };

export function pickSetOffer<O extends PickableOffer>(offers: readonly O[], item: number | undefined, shopLockHash: string | undefined, shopOnly = false): O | undefined {
  if (item === undefined) return undefined;
  const open = offers.filter((o) => o.item === item && o.state === "open");
  return open.find((o) => shopLockHash !== undefined && o.seller.lockHash === shopLockHash) ?? (shopOnly ? undefined : open[0]);
}
