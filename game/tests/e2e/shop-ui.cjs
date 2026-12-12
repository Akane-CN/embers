// Browser end-to-end for the operator's shop and the cosmetics, on the CKB testnet:
// 1. a player sells a card to the operator at its buy-back price; the shop buys it on L1 by itself;
// 2. the shop lists that card again at its selling price (its stock is only what it bought);
// 3. the player buys a cosmetic from the shop with EMB on L1, equips it, and plays with it.
//
// Needs scripts/fiber/env.mts running with SHOP=1 (and scripts/fiber/cosmetics.mts run once), and the test build:
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   PLAYER_KEY=… TOKEN=3 COSMETIC=0 NODE_USE_ENV_PROXY=1 node tests/e2e/shop-ui.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const TOKEN = Number(process.env.TOKEN || 3);
const COSMETIC = Number(process.env.COSMETIC || 0);
const dir = process.env.SHOTS_DIR || 'e2e-shots/shop/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/shop.json');
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const rpc = async (method, params) => (await (await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) })).json()).result;
const le128 = (hex) => BigInt('0x' + Buffer.from(hex.slice(2, 34), 'hex').reverse().toString('hex'));

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const shot = (n) => p.screenshot({ path: `${dir}${n}.png` });
  await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
  await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.store.getState().chainStatus !== 'unknown', null, { timeout: 30000 });
  await p.evaluate(() => embers.game.saveProfile({ speed: 4, lang: 'zh', cosmetics: {} }));
  await p.evaluate((k) => embers.chain.useKey(k), fs.readFileSync(process.env.PLAYER_KEY, 'utf8').trim());
  await p.waitForFunction(() => embers.store.getState().wallet, null, { timeout: 60000 });
  const shop = (await (await fetch(`${OPERATOR}/api/market`)).json()).shop;
  check('the operator\'s shop is on the board, with its prices', !!shop, shop ? `buy-back ${shop.buyBack.map((x) => Number(BigInt(x) / 100000000n)).join('/')}; sell ${shop.sell.map((x) => Number(BigInt(x) / 100000000n)).join('/')}` : 'no shop');
  const tokens = () => p.evaluate(() => embers.game.refreshWallet().then(() => embers.store.getState().wallet.tokens.map(String)));
  const before = await tokens();
  await p.locator('#market-menu').click();
  await p.waitForTimeout(3000);

  // 1. Sell to the operator.
  const known = await p.evaluate(() => embers.store.getState().market.offers.map((o) => o.id));
  await p.locator('.card-pick.small').nth(TOKEN).click();
  await p.locator('button.sell-to-shop').click();
  const mine = await p.waitForFunction(([tok, known]) => { const s = embers.store.getState(); if (s.op && s.op.error) return { error: s.op.error }; return s.market.offers.find((o) => o.token === tok && o.seller.lockHash === s.wallet.lockHash && !known.includes(o.id)); }, [TOKEN, known], { timeout: 900000, polling: 2000 }).then((h) => h.jsonValue());
  if (mine.error) throw new Error('listing failed: ' + mine.error);
  await shot('01-listed-for-shop');
  const sold = await p.waitForFunction((id) => embers.store.getState().market.offers.find((o) => o.id === id && o.state === 'done'), mine.id, { timeout: 600000, polling: 3000 }).then((h) => h.jsonValue());
  const tx = (await rpc('get_transaction', [sold.claimTx])).transaction;
  const card = tx.outputs[0];
  const paid = tx.outputs.find((o, i) => o.type && le128(tx.outputs_data[i]) === BigInt(shop.buyBack[TOKEN]));
  check('the shop bought the card on L1 at its buy-back price, in one transaction', card.lock && paid && sold.paidVia === 'L1', `${EXPLORER}${sold.claimTx}`);
  await shot('02-sold-to-shop');

  // 2. The shop lists what it bought.
  const resale = await p.waitForFunction(([tok, shopHash]) => embers.store.getState().market.offers.find((o) => o.token === tok && o.seller.lockHash === shopHash && o.state === 'open'), [TOKEN, shop.lockHash], { timeout: 300000, polling: 3000 }).then((h) => h.jsonValue());
  check('the shop lists that card again at its selling price', BigInt(resale.price) === BigInt(shop.sell[TOKEN]), `offer ${resale.id}: ${Number(BigInt(resale.price) / 100000000n)} EMB`);

  // 3. Buy a cosmetic on L1 and equip it.
  const item = await p.waitForFunction(([id, shopHash]) => embers.store.getState().market.offers.find((o) => o.item === id && o.seller.lockHash === shopHash && o.state === 'open'), [COSMETIC, shop.lockHash], { timeout: 300000, polling: 3000 }).then((h) => h.jsonValue());
  await p.locator(`.offer[data-id="${item.id}"] button.buy-l1`).click({ timeout: 30000 });
  const bought = await p.waitForFunction(() => { const o = embers.store.getState().op; return o && (o.done || o.error); }, null, { timeout: 600000 }).then((h) => h.jsonValue());
  if (bought.error) throw new Error('cosmetic purchase failed: ' + bought.error);
  await p.evaluate(() => embers.store.getState().set({ op: null }));
  await p.evaluate(() => embers.game.refreshCosmetics());
  const owned = await p.waitForFunction((id) => embers.store.getState().ownedCosmetics.includes(id), COSMETIC, { timeout: 60000 }).then(() => true, () => false);
  check('the cosmetic is in the wallet', owned, `cosmetic ${COSMETIC}`);
  await p.locator(`button.equip[data-id="${COSMETIC}"]`).click();
  const equipped = await p.evaluate(() => embers.store.getState().profile.cosmetics);
  check('equipped', Object.values(equipped || {}).includes(COSMETIC), JSON.stringify(equipped));
  await shot('03-cosmetic-equipped');
  // A practice run shows it: the ember motes take the cosmetic's colour.
  await p.evaluate(() => embers.store.getState().go('title'));
  await p.evaluate(() => embers.game.newRun([]));
  await p.waitForFunction(() => embers.store.getState().screen === 'game', null, { timeout: 30000 });
  await p.waitForTimeout(6000);
  await shot('04-run-with-cosmetic');

  const after = await tokens();
  check('the card left the player\'s wallet', BigInt(after[TOKEN]) === BigInt(before[TOKEN]) - 1n, `L${TOKEN + 1} ${before[TOKEN]}→${after[TOKEN]}`);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | ') || 'none');
  const report = { network: 'ckb-testnet', shop, soldToShop: EXPLORER + sold.claimTx, resale: resale.id, cosmetic: COSMETIC, checks, passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, finishedAt: new Date().toISOString() };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  log(`${report.passed}/${checks.length} checks passed → ${REPORT}`);
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
