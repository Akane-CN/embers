/**
 * The shop as a seller over Fiber: what a player's page does for its own sale (game/src/game.ts lockForBuyer,
 * game/src/chain/fiber.ts requestOwnInvoice), done by the operator for the shop's offers.
 *
 * A buyer takes one of the shop's offers on the board. The shop then
 *   1. draws a random preimage r for that sale and keeps it in this file (only the shop knows it), registers its
 *      hash H with the LSP under the shop's receiver, and asks for an invoice of the price on H;
 *   2. moves the card from the offer cell into an async-claim-lock cell: with r it can only go to that buyer, after
 *      48 hours only back to the shop (shop.ts does this step: it spends the shop's own cells);
 *   3. is paid when the buyer pays the invoice: over path A, the LSP forwards the payment to the operator's own
 *      Fiber node, which holds an invoice on H with r and settles it; or over path B, the LSP locks the price in
 *      an L1 claim cell for the shop, which this file claims with r. Either way r becomes public and reaches the
 *      buyer, who claims the card with it;
 *   4. takes the card back if the buyer never pays, once the lock has expired (no signature).
 *
 * Nothing here trusts the LSP with the shop's money: the invoice is read on the operator's node (the LSP's node,
 * H, the price, the coin, ckb_hash), the path-A invoice is the operator node's own, and a claim cell is read back
 * from the chain and checked before r goes out. The worst an LSP can do is not pay: then the card comes back.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { buildClaimForVerifiedCell, callLsp, ccc, ClaimCellRejected, deriveAuth, FiberRpc, hashPreimage, KNOWN_DEPLOYMENTS, udtCellCapacity, verifyClaimCell, type Hex } from "fiber-claim-cell";
import { refundLockTx } from "../game/src/chain/offerTx.js";
import type { Coin } from "./bounty.js";
import { transactionFromNode } from "./verify.js";

const CLAIM = KNOWN_DEPLOYMENTS.testnet!;
/** The fee caps the page also applies to an LSP's terms (game/src/chain/pinned.ts). */
const MAX_FEE_BASE = 100_000_000n;
const MAX_FEE_PPM = 10_000n;
const MAX_UNITS_PER_CKB = 100_000_000n;
/** A claim cell is claimed only this long before its expiry at the latest; a lock is refunded only this long after its own. */
const MIN_MARGIN_SECONDS = 3600n;
const REFUND_MARGIN_SECONDS = 15n * 60n;
/** A sale that never got its lock on chain is given up after this long (the board lapses a take after 15 min). */
const ABANDON_MS = 30 * 60_000;
/** Ended sales are kept this long, then dropped from the file. */
const KEEP_ENDED_MS = 30 * 24 * 3600_000;
const cap = (x: bigint, max: bigint) => (x < 0n ? 0n : x > max ? max : x);

type Plain = { codeHash: string; hashType: string; args: string };
const plain = (s: ccc.ScriptLike) => {
  const x = ccc.Script.from(s);
  return { codeHash: x.codeHash, hashType: x.hashType, args: x.args };
};

export type ShopSale = {
  offerId: string;
  /** The offer cell the card was listed in: "txHash:index". */
  offer: string;
  token: number;
  item?: number;
  amount: string;
  price: string;
  buyerLock: Plain;
  buyerLockHash: string;
  receiverId: string;
  lsp: string;
  paymentHash: Hex;
  preimage: Hex;
  invoice?: string;
  /** The lock transaction, recorded before it is sent (so that a crash in between cannot lose the card's lock). */
  lockTx?: Hex;
  lock?: { txHash: string; index: number };
  expirySeconds?: string;
  /**
   * invoiced: asked for an invoice, nothing locked; locking: the lock transaction is out; locked: the card waits for
   * the payment; paid: the shop was paid (r is out); refunded: the card came back; abandoned: never locked.
   */
  state: "invoiced" | "locking" | "locked" | "paid" | "refunded" | "abandoned";
  via?: "A" | "B";
  /** Path A: the operator's node invoices H (the LSP was handed that invoice). */
  handed?: boolean;
  /** Path B: the claim, recorded before it is sent (once sent, r is public and the claim must not be lost). */
  claimTx?: Hex;
  claimBytes?: Hex;
  refundTx?: Hex;
  /** The LSP's last word on the payment. */
  lspState?: string;
  note?: string;
  createdAtMs: number;
  endedAtMs?: number;
};

type Receiver = { id: string; lsp: string; scope: string; node?: string };
type State = { v: 1; seed?: Hex; receivers: Receiver[]; sales: Record<string, ShopSale> };

type LspInfo = {
  claimLock: { codeHash: string };
  nodePubkey: string;
  refundLock: ccc.ScriptLike;
  network: string;
  feePathA: { base: string; ppm: string };
  feePathB: { base: string; ppm: string };
  deltaMarginMs: string;
  minConfirmations: number;
  udts?: { script: ccc.ScriptLike; unitsPerCkb: string }[];
};
type LspPayment = { paymentHash: Hex; amount: string; udt?: ccc.ScriptLike; state: string; cell?: { txHash: Hex; index: number; expirySeconds: string } };

export type ShopFiberDeps = {
  statePath: string;
  lspUrl: string;
  client: ccc.Client;
  coin: Coin;
  /** The shop's L1 lock: the receiver of its sales, and the refund lock of its locked cards. */
  lock: () => Promise<ccc.Script>;
  /** The operator's own Fiber node: reads every invoice, and receives over path A when `receiveOnNode`. */
  node: FiberRpc;
  /** Register the operator's node with the LSP, so sales are paid over its channel (path A). Default true. */
  receiveOnNode?: boolean;
  log?: (m: string) => void;
};

export class ShopReceiver {
  private state: State;
  private info?: Promise<LspInfo>;
  private nodeKey?: Promise<string>;
  private polling = false;

  constructor(private readonly deps: ShopFiberDeps) {
    this.state = existsSync(deps.statePath) ? (JSON.parse(readFileSync(deps.statePath, "utf8")) as State) : { v: 1, receivers: [], sales: {} };
    this.state.receivers ??= [];
    this.state.sales ??= {};
  }

  /** Written atomically, readable by the operator only: it holds the sales' preimages and the receiver's seed. */
  private persist() {
    const tmp = this.deps.statePath + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.state, null, 1) + "\n", { mode: 0o600 });
    renameSync(tmp, this.deps.statePath);
  }

  private lspInfo() {
    this.info ??= callLsp<LspInfo>(this.deps.lspUrl, "lsp_async_get_info", {}).then(
      (i) => {
        if (i.network !== "testnet") throw new Error(`the LSP says it is on ${i.network}`);
        if (i.claimLock?.codeHash !== CLAIM.codeHash) throw new Error("the LSP uses a claim lock this shop does not know");
        if (!/^0[23][0-9a-f]{64}$/.test(i.nodePubkey)) throw new Error("the LSP's node key is not a node key");
        return i;
      },
      (e) => {
        this.info = undefined;
        throw e;
      },
    );
    return this.info;
  }

  private operatorNode() {
    this.nodeKey ??= this.deps.node.nodeInfo().then(
      (i) => i.pubkey,
      (e) => {
        this.nodeKey = undefined;
        throw e;
      },
    );
    return this.nodeKey;
  }

  private auth(r: Receiver) {
    return deriveAuth(this.state.seed!, r.scope);
  }

  /** The shop's receiver at the current LSP (registered on first use, with `firstHash`), with the operator's node if set. */
  private async receiver(firstHash: Hex): Promise<{ r: Receiver; fresh: boolean }> {
    const info = await this.lspInfo();
    const node = this.deps.receiveOnNode !== false ? await this.operatorNode() : undefined;
    const scope = `embers-shop/${info.nodePubkey}:${node ?? "none"}`;
    const had = this.state.receivers.find((r) => r.lsp === this.deps.lspUrl && r.scope === scope);
    if (had) return { r: had, fresh: false };
    if (!this.state.seed) {
      this.state.seed = ccc.hexFrom(randomBytes(32));
      this.persist();
    }
    const lock = await this.deps.lock();
    const auth = deriveAuth(this.state.seed, scope);
    const reg = await callLsp<{ receiverId: string }>(this.deps.lspUrl, "lsp_async_register", {
      lock: plain(lock),
      hash_algorithm: "ckb_hash",
      hashes: [firstHash],
      auth_hash: auth.authHash,
      ...(node ? { node_pubkey: node } : {}),
    });
    const r: Receiver = { id: reg.receiverId, lsp: this.deps.lspUrl, scope, node };
    this.state.receivers.push(r);
    this.persist();
    this.deps.log?.(`shop: registered receiver ${r.id} at ${r.lsp}${node ? " (paid over the operator's node)" : " (paid on L1)"}`);
    return { r, fresh: true };
  }

  /** A sale under way for this offer cell and buyer: asked again (the lock failed, say), it is the same sale. */
  saleFor(offer: string, buyerLockHash: string) {
    return Object.values(this.state.sales).find((s) => s.offer === offer && s.buyerLockHash === buyerLockHash && (s.state === "invoiced" || s.state === "locking" || s.state === "locked"));
  }

  /** Whether the card of an offer cell is being sold over Fiber right now (to any buyer). */
  busyWith(offer: string) {
    return Object.values(this.state.sales).some((s) => s.offer === offer && (s.state === "locking" || s.state === "locked"));
  }

  /**
   * Step 1 for a taken offer: the sale's own hash and the LSP's invoice of the price on it, read on the operator's
   * node. Recorded before the LSP is asked, so a crash never leaves an invoice whose preimage is lost.
   */
  async invoiceFor(p: { offerId: string; offer: string; token: number; item?: number; amount: bigint; price: bigint; buyerLock: ccc.ScriptLike; description: string }) {
    const buyerLockHash = ccc.Script.from(p.buyerLock).hash();
    let sale = this.saleFor(p.offer, buyerLockHash);
    if (sale?.invoice) return sale;
    if (!sale) {
      const preimage = ccc.hexFrom(randomBytes(32)) as Hex;
      const paymentHash = hashPreimage("ckb_hash", preimage) as Hex;
      const { r, fresh } = await this.receiver(paymentHash);
      sale = {
        offerId: p.offerId,
        offer: p.offer,
        token: p.token,
        item: p.item,
        amount: p.amount.toString(),
        price: p.price.toString(),
        buyerLock: plain(p.buyerLock),
        buyerLockHash,
        receiverId: r.id,
        lsp: r.lsp,
        paymentHash,
        preimage,
        state: "invoiced",
        createdAtMs: Date.now(),
      };
      this.state.sales[paymentHash] = sale;
      this.persist();
      // A receiver registered just now already holds this hash.
      if (!fresh) await callLsp(r.lsp, "lsp_async_add_hashes", { receiver_id: r.id, hashes: [paymentHash] }, this.auth(r).token);
    }
    const r = this.state.receivers.find((x) => x.id === sale!.receiverId && x.lsp === sale!.lsp)!;
    const coin = ccc.Script.from(this.deps.coin.script);
    const got = await callLsp<{ invoice: string; paymentHash: Hex }>(
      r.lsp,
      "lsp_async_request_invoice",
      { receiver_id: r.id, amount: p.price.toString(), description: p.description, udt: plain(coin), payment_hash: sale.paymentHash },
      this.auth(r).token,
    );
    if (got.paymentHash !== sale.paymentHash) throw new Error("the LSP's invoice is not on the sale's payment hash");
    const inv = await this.deps.node.parseInvoice(got.invoice);
    const attr = (name: string) => inv.invoice.data.attrs.find((a: Record<string, unknown>) => name in a)?.[name] as string | undefined;
    const udt = attr("udt_script");
    if (
      inv.invoice.data.payment_hash !== sale.paymentHash ||
      BigInt(inv.invoice.amount ?? "0x0") !== p.price ||
      !udt ||
      ccc.Script.fromBytes(udt).hash() !== coin.hash() ||
      attr("payee_public_key") !== (await this.lspInfo()).nodePubkey ||
      (attr("hash_algorithm") ?? "ckb_hash") !== "ckb_hash"
    ) {
      throw new Error("the LSP's invoice is not for this sale");
    }
    sale.invoice = got.invoice;
    this.persist();
    return sale;
  }

  /** Step 2, before the lock transaction is sent: its hash, so that the lock can always be found again. */
  locking(paymentHash: string, lockTx: Hex, expirySeconds: bigint) {
    const s = this.state.sales[paymentHash];
    s.state = "locking";
    s.lockTx = lockTx;
    s.lock = { txHash: lockTx, index: 0 };
    s.expirySeconds = expirySeconds.toString();
    this.persist();
  }

  /** The lock transaction is committed: the card waits for the buyer's payment. */
  locked(paymentHash: string) {
    const s = this.state.sales[paymentHash];
    if (s.state === "locking") s.state = "locked";
    this.persist();
  }

  /** The lock transaction never made it (refused when sent): the sale is back to having only its invoice. */
  lockFailed(paymentHash: string, note: string) {
    const s = this.state.sales[paymentHash];
    if (s.state === "locking") {
      s.state = "invoiced";
      delete s.lockTx;
      delete s.lock;
      delete s.expirySeconds;
      s.note = note;
      this.persist();
    }
  }

  /** What the shop is selling over Fiber, for the board and the logs. */
  sales() {
    return Object.values(this.state.sales);
  }

  /** A payment's net after a path's fee, in the coin: the LSP's rule, with its terms capped as the page caps them. */
  private async net(s: ShopSale, path: "A" | "B") {
    const info = await this.lspInfo();
    const coin = ccc.Script.from(this.deps.coin.script);
    const u = (info.udts ?? []).find((x) => ccc.Script.from(x.script).eq(coin));
    if (!u) throw new Error("the LSP does not list the game coin");
    const unitsPerCkb = cap(BigInt(u.unitsPerCkb), MAX_UNITS_PER_CKB);
    const toUdt = (shannons: bigint) => (shannons * unitsPerCkb + 99_999_999n) / 100_000_000n;
    const f = path === "A" ? info.feePathA : info.feePathB;
    const amount = BigInt(s.price);
    const net = amount - toUdt(cap(BigInt(f.base), MAX_FEE_BASE)) - (amount * cap(BigInt(f.ppm), MAX_FEE_PPM)) / 1_000_000n;
    return path === "A" ? net : net - toUdt(udtCellCapacity(await this.deps.lock(), coin));
  }

  /**
   * Steps 3 and 4, every few seconds: hands held payments to the operator's node (path A), claims claim cells
   * (path B), records what was paid, and takes back cards whose buyer never paid. It spends no cell of the shop's
   * wallet (a claim spends only the claim cell, a refund only the lock cell), so it runs beside the shop's tick.
   */
  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const open = Object.values(this.state.sales).filter((s) => s.state === "locking" || s.state === "locked" || s.state === "invoiced");
      if (!open.length) return;
      for (const r of this.state.receivers) {
        if (!open.some((s) => s.receiverId === r.id && s.lsp === r.lsp)) continue;
        let payments: LspPayment[];
        try {
          payments = (await callLsp<{ payments: LspPayment[] }>(r.lsp, "lsp_async_list_payments", { receiver_id: r.id }, this.auth(r).token)).payments;
        } catch (e) {
          this.deps.log?.(`shop: LSP ${r.lsp}: ${(e as Error).message}`);
          continue;
        }
        for (const p of payments) {
          const s = this.state.sales[p.paymentHash];
          if (!s || s.receiverId !== r.id || s.state === "paid" || s.state === "refunded" || s.state === "abandoned") continue;
          try {
            await this.follow(r, s, p);
          } catch (e) {
            s.note = (e as Error).message;
            this.persist();
            this.deps.log?.(`shop: sale ${s.offerId}: ${s.note}`);
          }
        }
      }
      for (const s of open) {
        try {
          await this.settleLock(s);
        } catch (e) {
          this.deps.log?.(`shop: sale ${s.offerId}: ${(e as Error).message}`);
        }
      }
      this.prune();
    } finally {
      this.polling = false;
    }
  }

  private async follow(r: Receiver, s: ShopSale, p: LspPayment) {
    if (s.lspState !== p.state) {
      s.lspState = p.state;
      this.persist();
    }
    const coin = ccc.Script.from(this.deps.coin.script);
    // Only a payment in the coin, for the sale's price.
    if (!p.udt || !ccc.Script.from(p.udt).eq(coin) || BigInt(p.amount) !== BigInt(s.price)) throw new Error("the LSP reports a payment that is not this sale's price in the coin");
    if (s.state !== "locked" && s.state !== "locking") return; // nothing is locked for the buyer yet: r must not go out
    if (p.state === "HELD" && !p.cell && r.node && !s.handed) {
      // Path A: the operator's node invoices H with r, for the price less the LSP's capped fee.
      const net = await this.net(s, "A");
      if (net <= 0n) throw new Error("the LSP's fee would take the whole price");
      s.handed = true;
      this.persist();
      try {
        const { invoice_address } = await this.deps.node.call<{ invoice_address: string }>("new_invoice", {
          amount: "0x" + net.toString(16),
          currency: "Fibt",
          payment_preimage: s.preimage,
          hash_algorithm: "ckb_hash",
          allow_mpp: false,
          udt_type_script: { code_hash: coin.codeHash, hash_type: coin.hashType, args: coin.args },
        });
        await callLsp(r.lsp, "lsp_async_receive", { receiver_id: r.id, payment_hash: s.paymentHash, invoice: invoice_address }, this.auth(r).token);
        this.deps.log?.(`shop: sale ${s.offerId}: payment handed to the operator's node (path A)`);
      } catch (e) {
        // The LSP goes on to path B by itself: nothing is lost.
        this.deps.log?.(`shop: sale ${s.offerId}: path A: ${(e as Error).message}`);
      }
      return;
    }
    if ((p.state === "SETTLED" || p.state === "CLAIMED") && !p.cell) {
      // Path A: paid only on the operator node's own word.
      const st = await this.deps.node.invoiceStatus(s.paymentHash).catch(() => undefined);
      if (st === "Paid") this.paid(s, "A");
      return;
    }
    if (p.cell && (p.state === "CELL_LIVE" || p.state === "SETTLED" || p.state === "CLAIMED")) {
      if (s.claimTx) {
        const sent = await transactionFromNode(this.deps.client, s.claimTx).catch(() => undefined);
        if (sent?.status === "committed") return this.paid(s, "B");
        if ((!sent || sent.status === "unknown" || sent.status === "rejected") && s.claimBytes) {
          const ok = await this.deps.client.sendTransaction(ccc.Transaction.fromBytes(s.claimBytes)).then(
            () => true,
            () => false,
          );
          if (!ok && p.state === "CELL_LIVE") {
            // Refused again: built afresh on the next poll.
            delete s.claimTx;
            delete s.claimBytes;
            this.persist();
          }
        }
        return;
      }
      if (p.state !== "CELL_LIVE") return;
      const info = await this.lspInfo();
      const margin = BigInt(info.deltaMarginMs) / 1000n > MIN_MARGIN_SECONDS ? BigInt(info.deltaMarginMs) / 1000n : MIN_MARGIN_SECONDS;
      const minAmount = await this.net(s, "B");
      if (minAmount <= 0n) throw new Error("the LSP's fees would take the whole price");
      let cell: Awaited<ReturnType<typeof verifyClaimCell>>;
      try {
        cell = await verifyClaimCell({
          client: this.deps.client,
          deployment: CLAIM,
          outPoint: { txHash: p.cell.txHash, index: p.cell.index },
          entry: { preimage: s.preimage, hash: s.paymentHash },
          hashAlgorithm: "ckb_hash",
          receiverLock: await this.deps.lock(),
          minReceiverCapacity: 0n,
          udt: { script: this.deps.coin.script, minAmount, cellDeps: this.deps.coin.cellDeps },
          minConfirmations: BigInt(Math.max(info.minConfirmations, 3)),
          marginSeconds: margin,
        });
      } catch (e) {
        if (e instanceof ClaimCellRejected && /confirmations/.test((e as Error).message)) return; // next poll
        throw e;
      }
      const tx = buildClaimForVerifiedCell({ deployment: CLAIM, cell, preimage: s.preimage, receiverLock: await this.deps.lock(), refundLock: info.refundLock });
      // Recorded before it is sent: once sent, r is public, and the claim must be kept until it is in.
      s.claimTx = tx.hash() as Hex;
      s.claimBytes = ccc.hexFrom(tx.toBytes()) as Hex;
      s.via = "B";
      this.persist();
      try {
        await this.deps.client.sendTransaction(tx);
        this.deps.log?.(`shop: sale ${s.offerId}: claimed on L1 (path B): ${s.claimTx}`);
      } catch (e) {
        delete s.claimTx;
        delete s.claimBytes;
        this.persist();
        throw e;
      }
    }
  }

  private paid(s: ShopSale, via: "A" | "B") {
    s.state = "paid";
    s.via = via;
    s.endedAtMs = Date.now();
    delete s.note;
    this.persist();
    this.deps.log?.(`shop: sold L${s.token + 1}${s.item !== undefined ? ` (cosmetic ${s.item})` : ""} over Fiber for ${BigInt(s.price) / 100_000_000n} ${this.deps.coin.name} (path ${via})`);
  }

  /** The lock's own fate: confirmed, or never sent; refunded once expired and unpaid; claimed by the buyer. */
  private async settleLock(s: ShopSale) {
    if (s.state === "invoiced") {
      if (Date.now() - s.createdAtMs > ABANDON_MS) {
        s.state = "abandoned";
        s.endedAtMs = Date.now();
        this.persist();
      }
      return;
    }
    if (!s.lock) return;
    if (s.state === "locking") {
      const got = await transactionFromNode(this.deps.client, s.lock.txHash as Hex).catch(() => undefined);
      if (got?.status === "committed") this.locked(s.paymentHash);
      else if ((!got || got.status === "unknown" || got.status === "rejected") && Date.now() - s.createdAtMs > ABANDON_MS) this.lockFailed(s.paymentHash, `the lock transaction was ${got?.status ?? "not found"}`);
      return;
    }
    // Locked: refunded after its expiry if the buyer never paid. If the cell is gone, the buyer claimed it with r.
    const cell = await this.deps.client.getCellLive({ txHash: s.lock.txHash as Hex, index: s.lock.index }, true);
    if (!cell) {
      if (!s.refundTx) this.paid(s, s.via ?? "A");
      return;
    }
    if (s.state !== "locked" || BigInt(Math.floor(Date.now() / 1000)) < BigInt(s.expirySeconds ?? "0") + REFUND_MARGIN_SECONDS) return;
    // Paid after all (r is out): the card is the buyer's to claim, even after the lock's expiry.
    if (s.handed && (await this.deps.node.invoiceStatus(s.paymentHash).catch(() => undefined)) === "Paid") return this.paid(s, "A");
    if (s.claimTx && (await transactionFromNode(this.deps.client, s.claimTx).catch(() => undefined))?.status === "committed") return this.paid(s, "B");
    const tx = refundLockTx({ cell, sellerLock: await this.deps.lock(), claim: CLAIM, cellDeps: this.deps.coin.cellDeps });
    s.refundTx = tx.hash() as Hex;
    this.persist();
    await this.deps.client.sendTransaction(tx);
    s.state = "refunded";
    s.endedAtMs = Date.now();
    this.persist();
    this.deps.log?.(`shop: sale ${s.offerId}: the buyer never paid; the card is back: ${s.refundTx}`);
  }

  private prune() {
    let changed = false;
    for (const [h, s] of Object.entries(this.state.sales)) {
      if (s.endedAtMs !== undefined && Date.now() - s.endedAtMs > KEEP_ENDED_MS) {
        delete this.state.sales[h];
        changed = true;
      }
    }
    if (changed) this.persist();
  }
}
