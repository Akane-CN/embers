// Browser end-to-end for the card market on the CKB testnet, in one of two modes:
//   MODE=L1     the buyer pays with EMB it holds on L1: one transaction takes the card and pays the
//               seller, with no step from the seller; then the seller lists another card and withdraws it.
//   MODE=Fiber  the buyer pays with EMB in its node's channel: the seller clicks "Lock for buyer" and its page
//               moves the card from the offer cell into a claim lock for that buyer, the buyer pays over Fiber, claims with the preimage.
//
// Needs scripts/fiber/env.mts running and the test build served:
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   MODE=L1 SELLER_KEY=… BUYER_KEY=… TOKEN=0 PRICE=250 NODE_USE_ENV_PROXY=1 node tests/e2e/market-ui.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const MODE = process.env.MODE || 'L1';
const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const PLAYER_NODE = process.env.PLAYER_NODE || 'http://127.0.0.1:18247';
const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const TOKEN = Number(process.env.TOKEN || 0);
// The card of the second listing (L1 mode lists and withdraws one more): another one the seller holds.
const SECOND_TOKEN = Number(process.env.SECOND_TOKEN ?? TOKEN);
const PRICE = Number(process.env.PRICE || 250);
const dir = process.env.SHOTS_DIR || 'e2e-shots/market/';
const REPORT = process.env.REPORT || path.join(__dirname, `../../../reports/market-${MODE.toLowerCase()}.json`);
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
const deployment = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../contracts/deployments/testnet.json'), 'utf8'));
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const rpc = async (method, params) => {
  const r = await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) });
  return (await r.json()).result;
};

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const open = async (who, keyFile, profile) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await ctx.newPage();
    p.errs = [];
    p.on('pageerror', (e) => p.errs.push(`${who} pageerror: ${e.message}`));
    await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
    await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.store.getState().chainStatus !== 'unknown', null, { timeout: 30000 });
    await p.evaluate((pr) => embers.game.saveProfile({ speed: 4, lang: 'zh', ...pr }), profile);
    await p.waitForFunction(() => embers.chain, null, { timeout: 10000 });
    await p.evaluate((k) => embers.chain.useKey(k), fs.readFileSync(keyFile, 'utf8').trim());
    await p.waitForFunction(() => embers.store.getState().wallet, null, { timeout: 60000 });
    await p.evaluate(() => {
      const s = embers.chain.getSigner();
      window.__signs = 0;
      const tx = s.signTransaction.bind(s);
      s.signTransaction = async (t) => { window.__signs++; return tx(t); };
    });
    return { ctx, p, shot: (n) => p.screenshot({ path: `${dir}${MODE}-${who}-${n}.png` }) };
  };
  const opDone = (p, ms = 600000) => p.waitForFunction(() => { const o = embers.store.getState().op; return o && (o.done || o.error); }, null, { timeout: ms }).then((h) => h.jsonValue());
  const signs = (p) => p.evaluate(() => window.__signs);
  const tokens = (p) => p.evaluate(() => embers.game.refreshWallet().then(() => embers.store.getState().wallet.tokens.map(String)));

  const S = await open('seller', process.env.SELLER_KEY, { fiberNode: undefined });
  const B = await open('buyer', process.env.BUYER_KEY, { fiberNode: MODE === 'Fiber' ? PLAYER_NODE : undefined });
  const before = { seller: await tokens(S.p), buyer: await tokens(B.p) };
  // Listings left open by earlier runs stay on the board; this run lists its own.
  for (const x of [S, B]) await x.p.locator('#market-menu').click();

  // List: the card goes into an offer cell on L1. The page clears its progress panel once the
  // offer is posted, so wait for the new offer on the board (or an error).
  const listNew = async (token = TOKEN) => {
    const known = await S.p.evaluate(() => embers.game.refreshMarket().then(() => embers.store.getState().market.offers.map((o) => o.id)));
    await S.p.locator('.card-pick.small').nth(token).click();
    await S.p.locator('input[type=number]').fill(String(PRICE));
    await S.p.locator('button.sell').click();
    const h = await S.p.waitForFunction(([tok, known]) => {
      const s = embers.store.getState();
      if (s.op && s.op.error) return { error: s.op.error };
      return s.market.offers.find((o) => o.token === tok && o.state === 'open' && o.seller.lockHash === s.wallet.lockHash && o.l1 && !known.includes(o.id));
    }, [token, known], { timeout: 900000, polling: 2000 });
    const o = await h.jsonValue();
    if (o.error) throw new Error('listing failed: ' + o.error);
    return o;
  };
  const offer = await listNew();
  const cell = (await rpc('get_live_cell', [{ tx_hash: offer.l1.txHash, index: '0x' + offer.l1.index.toString(16) }, false])).cell;
  const args = cell.output.lock.args.slice(2);
  const price = BigInt('0x' + Buffer.from(args.slice(128, 160), 'hex').reverse().toString('hex'));
  check('the card is listed in an offer cell on L1, at the listed price', cell.output.lock.code_hash === deployment.offer.codeHash && price === BigInt(PRICE) * 100000000n, `${EXPLORER}${offer.l1.txHash}; ${Number(BigInt(cell.output.capacity)) / 1e8} CKB`);
  const sellerSignsAfterListing = await signs(S.p);
  await S.shot('01-listed');

  let report = { mode: MODE, network: 'ckb-testnet', token: `L${TOKEN + 1}`, price: `${PRICE} EMB`, offer: offer.id, offerCell: EXPLORER + offer.l1.txHash };
  await B.p.evaluate(() => embers.game.refreshMarket());
  await B.p.waitForSelector(`.offer[data-id="${offer.id}"]`, { timeout: 30000 });
  await B.p.waitForTimeout(3000); // the page reads the buyer's funds
  await B.shot('02-offer');

  if (MODE === 'L1') {
    await B.p.locator(`.offer[data-id="${offer.id}"] button.buy-l1`).click({ timeout: 30000 });
    const bought = await opDone(B.p);
    if (bought.error) throw new Error('purchase failed: ' + bought.error);
    const done = await B.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'done'), offer.id, { timeout: 120000 }).then((h) => h.jsonValue());
    const tx = (await rpc('get_transaction', [done.claimTx])).transaction;
    const coinHash = JSON.parse(fs.readFileSync('/home/user/.fiber-e2e/embers-coin.json', 'utf8')).script.args;
    const pays = tx.outputs.findIndex((o, i) => o.type && o.type.args === coinHash && BigInt('0x' + Buffer.from(tx.outputs_data[i].slice(2, 34), 'hex').reverse().toString('hex')) === BigInt(PRICE) * 100000000n);
    check('one L1 transaction took the card from the offer cell and paid the seller the price', tx.inputs[0].previous_output.tx_hash === offer.l1.txHash && pays >= 0 && done.paidVia === 'L1', `${EXPLORER}${done.claimTx}`);
    check('the seller did nothing for the sale; the buyer signed once', (await signs(S.p)) === sellerSignsAfterListing && (await signs(B.p)) === 1, `seller signatures after listing: ${(await signs(S.p)) - sellerSignsAfterListing}; buyer: ${await signs(B.p)}`);
    report = { ...report, purchase: EXPLORER + done.claimTx };
    await B.shot('03-bought');

    // List a second card and withdraw it.
    await S.p.evaluate(() => embers.game.refreshWallet());
    const second = await listNew(SECOND_TOKEN);
    await S.p.locator(`.offer[data-id="${second.id}"] button`).filter({ hasText: '撤下' }).click();
    let gone = false;
    for (let i = 0; i < 120 && !gone; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      gone = (await rpc('get_live_cell', [{ tx_hash: second.l1.txHash, index: '0x' + second.l1.index.toString(16) }, false])).status !== 'live';
    }
    const err = await S.p.evaluate(() => embers.store.getState().op?.error);
    check('the seller withdrew a second listing and took the card back', gone && !err, err || `${EXPLORER}${second.l1.txHash} spent`);
    report = { ...report, withdrawnOffer: EXPLORER + second.l1.txHash };
  } else {
    await B.p.locator(`.offer[data-id="${offer.id}"] button.buy`).click({ timeout: 30000 });
    // The seller's page locks the card only when the seller clicks "Lock for buyer".
    await S.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'taken'), offer.id, { timeout: 120000 });
    await S.p.locator(`.offer[data-id="${offer.id}"] button.lock-for-buyer`).click({ timeout: 30000 });
    // "locked" may last less than one refresh of the seller's page when the buyer pays and claims fast:
    // a done offer with its lock recorded counts too.
    const locked = await S.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.lock && (o.state === 'locked' || o.state === 'done')), offer.id, { timeout: 900000 }).then((h) => h.jsonValue());
    await S.p.evaluate(() => embers.store.getState().set({ op: null }));
    const lockTx = (await rpc('get_transaction', [locked.lock.txHash])).transaction;
    check('the seller\'s page moved the card from the offer cell into a claim lock for this buyer', lockTx.inputs.some((i) => i.previous_output.tx_hash === offer.l1.txHash), `${EXPLORER}${locked.lock.txHash}`);
    const done = await B.p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'done'), offer.id, { timeout: 1800000 }).then((h) => h.jsonValue());
    check('the buyer paid over Fiber and claimed the card with the preimage', done.paidVia === 'Fiber' && !!done.claimTx, `${EXPLORER}${done.claimTx}`);
    report = { ...report, lock: EXPLORER + locked.lock.txHash, claim: EXPLORER + done.claimTx, payment: locked.paymentHash };
    await B.shot('03-bought');
  }

  // The wallets' views follow the indexer, a few seconds behind the chain: look for up to a minute.
  let after;
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    after = { seller: await tokens(S.p), buyer: await tokens(B.p) };
    if (BigInt(after.buyer[TOKEN]) === BigInt(before.buyer[TOKEN]) + 1n) break;
  }
  check('the card moved from seller to buyer', BigInt(after.seller[TOKEN]) === BigInt(before.seller[TOKEN]) - 1n && BigInt(after.buyer[TOKEN]) === BigInt(before.buyer[TOKEN]) + 1n, `seller L${TOKEN + 1} ${before.seller[TOKEN]}→${after.seller[TOKEN]}, buyer ${before.buyer[TOKEN]}→${after.buyer[TOKEN]}`);
  const errs = [...S.p.errs, ...B.p.errs];
  check('no script errors on either page', errs.length === 0, errs.slice(0, 4).join(' | ') || 'none');
  report = { ...report, checks, passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, finishedAt: new Date().toISOString() };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  log(`${report.passed}/${checks.length} checks passed → ${REPORT}`);
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
