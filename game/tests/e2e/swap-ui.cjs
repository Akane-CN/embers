// Browser end-to-end for a card trade on the CKB testnet: the card is locked on L1, the money goes
// over Fiber. Two pages: a seller with no Fiber node (it is paid through the LSP and claims on L1),
// and a buyer who pays from their own Fiber node and then claims the card with no signature.
//
// Needs scripts/fiber/env.mts running and the test build served:
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   SELLER_KEY=… BUYER_KEY=… TOKEN=3 PRICE=80 NODE_USE_ENV_PROXY=1 node tests/e2e/swap-ui.cjs
// DEMO=1 VIDEO_DIR=… records both pages with captions.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const PLAYER_NODE = process.env.PLAYER_NODE || 'http://127.0.0.1:18247';
const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const TOKEN = Number(process.env.TOKEN || 3);
const PRICE = Number(process.env.PRICE || 80);
const DEMO = process.env.DEMO === '1';
const dir = process.env.SHOTS_DIR || 'e2e-shots/swap/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/fiber-swap.json');
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const rpc = async (url, method, params) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) });
  const b = await r.json();
  if (b.error) throw new Error(`${method}: ${b.error.message}`);
  return b.result;
};

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const v0 = Date.now();
  const marks = [];
  const open = async (who, keyFile, profile) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, ...(process.env.VIDEO_DIR ? { recordVideo: { dir: process.env.VIDEO_DIR, size: { width: 1280, height: 720 } } } : {}) });
    const p = await ctx.newPage();
    p.errs = [];
    p.on('pageerror', (e) => p.errs.push(`${who} pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push(`${who} console: ${m.text().slice(0, 200)}`); });
    p.on('response', (r) => { if (r.status() >= 400 && r.status() !== 409) p.errs.push(`${who} HTTP ${r.status()} ${r.url().slice(0, 120)}`); });
    await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
    await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.store.getState().chainStatus !== 'unknown', null, { timeout: 30000 });
    await p.evaluate((pr) => embers.game.saveProfile({ speed: 4, lang: 'zh', ...pr }), profile);
    await p.waitForFunction(() => embers.chain, null, { timeout: 10000 });
    await p.evaluate((k) => embers.chain.useKey(k), fs.readFileSync(keyFile, 'utf8').trim());
    await p.waitForFunction(() => embers.store.getState().wallet, null, { timeout: 60000 });
    if (DEMO) await p.evaluate((label) => {
      const el = document.createElement('div');
      el.textContent = label;
      el.style.cssText = 'position:fixed;right:14px;bottom:86px;z-index:99999;background:#e6a34e;color:#1b130c;font:700 18px system-ui;padding:4px 12px;border-radius:6px;pointer-events:none';
      document.body.appendChild(el);
    }, who === 'seller' ? '卖家 Seller · 没有 Fiber 节点' : '买家 Buyer · 有自己的 Fiber 节点');
    return { ctx, p, shot: (n) => p.screenshot({ path: `${dir}${who}-${n}.png` }) };
  };
  const caption = async (pages, zh, en, speed = 1) => {
    marks.push({ t: (Date.now() - v0) / 1000, speed, zh, en });
    if (!DEMO) return;
    for (const p of pages) await p.evaluate(([zh, en]) => {
      let el = document.getElementById('demo-caption');
      if (!el) { el = document.createElement('div'); el.id = 'demo-caption'; el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(10,8,6,.9);color:#f3e6cf;font:20px/1.35 system-ui,sans-serif;padding:10px 18px;border-top:2px solid #e6a34e;pointer-events:none'; document.body.appendChild(el); }
      el.innerHTML = '';
      const a = document.createElement('div'); a.textContent = zh; a.style.fontWeight = '600';
      const c = document.createElement('div'); c.textContent = en; c.style.cssText = 'font-size:15px;color:#c9bca6';
      el.append(a, c);
    }, [zh, en]).catch(() => {});
  };
  const hold = (ms) => (DEMO ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  const S = await open('seller', process.env.SELLER_KEY, { fiberNode: undefined });
  const B = await open('buyer', process.env.BUYER_KEY, { fiberNode: PLAYER_NODE });
  const both = [S.p, B.p];
  const tokens = (p) => p.evaluate(() => embers.store.getState().wallet.tokens.map(String));
  const before = { seller: await tokens(S.p), buyer: await tokens(B.p) };
  log('cards before', JSON.stringify({ seller: before.seller[TOKEN], buyer: before.buyer[TOKEN] }));

  await caption(both, '卡牌交易：卡锁在 L1，用运营方的游戏币 EMB 经 Fiber 付款。卖家没有 Fiber 节点，买家有自己的节点。', 'Card trade: the card is locked on L1, paid in the operator\'s game coin EMB over Fiber. The seller has no Fiber node; the buyer has their own.');
  for (const x of [S, B]) await x.p.locator('#market-menu').click();
  await hold(6000);

  // Seller lists the card.
  await caption(both, '卖家挂单：选一张卡、定价。挂单只是在运营方的公告板上登记，不上链、不签名。', 'The seller lists a card at a price. Listing only goes on the operator\'s board: no transaction, no signature.');
  await S.p.locator('.card-pick.small').nth(TOKEN).click();
  await S.p.locator('input[type=number]').fill(String(PRICE));
  await S.p.locator('button.sell').click();
  const offer = await S.p.waitForFunction((tok) => embers.store.getState().market.offers.find((o) => o.token === tok && o.state === 'open' && o.seller.lockHash === embers.store.getState().wallet.lockHash), TOKEN, { timeout: 120000 }).then((h) => h.jsonValue());
  check('the seller listed the card on the operator\'s board', !!offer, `offer ${offer.id}: L${TOKEN + 1} for ${PRICE} ${offer.unit || 'CKB'}`);
  await hold(4000);
  await S.shot('01-listed');

  // Buyer takes it.
  await caption(both, '买家点「经 Fiber 购买」。', 'The buyer presses Buy over Fiber.');
  await B.p.evaluate(() => embers.game.refreshMarket());
  await B.p.locator(`.offer[data-id="${offer.id}"] button.buy`).click({ timeout: 30000 });
  // The seller's page locks the card only when the seller clicks "Lock for buyer".
  await S.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'taken'), offer.id, { timeout: 120000 });
  await S.p.locator(`.offer[data-id="${offer.id}"] button.lock-for-buyer`).click({ timeout: 30000 });
  await hold(3000);
  await caption(both, '卖家的页面向 LSP 要一张收款发票（锁在卖家自己的哈希 H 上），再把卡锁进 L1 的 claim 锁：拿出 H 的原像就只能给这个买家，48 小时后只能退回卖家。卖家签名一次。（加速）', 'The seller\'s page gets an invoice from the LSP, locked by one of the seller\'s own hashes H, and locks the card on L1: with H\'s preimage it can only go to this buyer, after 48 h only back to the seller. One signature. (sped up)', 6);
  const locked = await S.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'locked'), offer.id, { timeout: 600000 }).then((h) => h.jsonValue());
  check('the seller locked the card for this buyer on L1', !!locked.lock, `${EXPLORER}${locked.lock.txHash}`);
  await S.p.evaluate(() => embers.store.getState().set({ op: null }));
  await hold(3000);
  await S.shot('02-locked');

  await caption(both, '买家的页面先在链上核对：卡在不在、锁给的是不是自己、哈希是不是发票的、退款是不是给卖家、期限够不够。都对才用自己的节点付款。（加速）', 'The buyer\'s page first checks the chain: the card is there, locked for this buyer, with the invoice\'s hash, refunding the seller, with time to spare. Only then does it pay from its own node. (sped up)', 6);
  const buyerStatus = (s) => B.p.waitForFunction(([id, s]) => (embers.store.getState().market.status[id] || '').includes(s), [offer.id, s], { timeout: 600000 });
  await buyerStatus('已付款').catch(() => undefined);
  await hold(3000);
  await B.shot('03-paid');
  await caption(both, 'LSP 扣住付款。卖家没有节点，于是 LSP 把钱锁进卖家的 L1 claim Cell；卖家的页面自动领取，这一步公开了原像。（加速）', 'The LSP holds the payment. The seller has no node, so the LSP locks the money in an L1 claim cell for the seller; the seller\'s page claims it, which reveals the preimage. (sped up)', 8);
  const done = await B.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'done'), offer.id, { timeout: 1500000 }).then((h) => h.jsonValue());
  await caption(both, '原像经 LSP 回到买家的节点，作为付款凭证。买家用它领卡：交易只花锁卡的 Cell，不用签名。成交。', 'The preimage reaches the buyer\'s node as the proof of payment. The buyer claims the card with it: the transaction spends only the lock cell, with no signature. Done.');
  check('the buyer claimed the card with the preimage', !!done.claimTx, `${EXPLORER}${done.claimTx}`);
  await B.p.evaluate(() => embers.game.refreshWallet());
  await S.p.evaluate(() => embers.game.refreshWallet());
  await hold(9000);
  await B.shot('04-done');
  await S.shot('04-done');

  // Checks on chain and on the nodes.
  const claim = (await rpc(RELAY, 'get_transaction', [done.claimTx])).transaction;
  const lockTx = (await rpc(RELAY, 'get_transaction', [locked.lock.txHash])).transaction;
  const w = claim.witnesses[0];
  check('the claim spends only the locked card and carries no signature, only the 32-byte preimage', claim.inputs.length === 1 && (w.length - 2) / 2 === 52, `${claim.inputs.length} input; witness ${(w.length - 2) / 2} bytes`);
  check('the card went to the buyer, the lock cell\'s spare CKB back to the seller', claim.outputs.length === 2 && claim.outputs[0].lock.args !== claim.outputs[1].lock.args, `outputs: ${claim.outputs.map((o) => (Number(BigInt(o.capacity)) / 1e8).toFixed(3) + ' CKB').join(', ')}`);
  const pay = await rpc(PLAYER_NODE, 'get_payment', [{ payment_hash: locked.paymentHash }]);
  check('the buyer\'s Fiber payment succeeded, and its preimage opens the lock', pay.status === 'Success' && !!pay.payment_preimage, `${pay.status}`);
  const sellerReceipt = await S.p.evaluate((h) => embers.store.getState().fiber.bounties.find((x) => x.paymentHash === h), locked.paymentHash);
  check('the seller was paid (claimed on L1 through the LSP)', !!sellerReceipt && sellerReceipt.status === 'arrived', sellerReceipt ? `${sellerReceipt.status} via path ${sellerReceipt.path}${sellerReceipt.tx ? ', ' + EXPLORER + sellerReceipt.tx : ''}` : 'no receipt');
  await new Promise((r) => setTimeout(r, 5000));
  const after = { seller: await tokens(S.p), buyer: await tokens(B.p) };
  check('the card moved from seller to buyer', BigInt(after.seller[TOKEN]) === BigInt(before.seller[TOKEN]) - 1n && BigInt(after.buyer[TOKEN]) === BigInt(before.buyer[TOKEN]) + 1n, `seller L${TOKEN + 1} ${before.seller[TOKEN]}→${after.seller[TOKEN]}, buyer ${before.buyer[TOKEN]}→${after.buyer[TOKEN]}`);
  const errs = [...S.p.errs, ...B.p.errs];
  check('no script errors on either page', errs.length === 0, errs.slice(0, 4).join(' | ') || 'none');
  marks.push({ t: (Date.now() - v0) / 1000, speed: 1, end: true });

  const report = {
    network: 'ckb-testnet', token: `L${TOKEN + 1}`, price: `${PRICE} ${offer.unit || 'CKB'}`, offer: offer.id,
    lock: EXPLORER + locked.lock.txHash, claim: EXPLORER + done.claimTx, sellerPaid: sellerReceipt?.tx ? EXPLORER + sellerReceipt.tx : undefined,
    payment: locked.paymentHash, lockCellCapacity: (Number(BigInt(lockTx.outputs[0].capacity)) / 1e8) + ' CKB',
    checks, passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  log(`${report.passed}/${checks.length} checks passed → ${REPORT}`);
  const vids = [S.p.video(), B.p.video()];
  await S.ctx.close();
  await B.ctx.close();
  if (process.env.VIDEO_DIR) {
    fs.renameSync(await vids[0].path(), path.join(process.env.VIDEO_DIR, 'swap-seller.webm'));
    fs.renameSync(await vids[1].path(), path.join(process.env.VIDEO_DIR, 'swap-buyer.webm'));
    fs.writeFileSync(path.join(process.env.VIDEO_DIR, 'swap.marks.json'), JSON.stringify(marks, null, 2));
  }
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
