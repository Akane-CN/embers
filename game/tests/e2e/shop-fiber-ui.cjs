// Browser end-to-end for the shop selling over Fiber, through the 4.6 page (client/) on CKB testnet:
// 1. the page sets the player's own Fiber node (the wallet's node dialog: Test, then Save);
// 2. "Over Fiber" on the shop's card: the shop locks it for this buyer in a claim lock on L1 by itself;
// 3. the page checks the lock and pays from the player's node; the shop collects (path A over the operator's
//    node by default) and that reveals the preimage; the page claims the card with it, with no signature;
// 4. a card set from the atelier, "Pay over Fiber", the same way; the atelier equips it.
//
// Needs scripts/fiber/env.mts running with SHOP=1 (the shop holding a card and a card set), and the 4.6 page's
// test build served (it signs with a JoyID test key):
//   cd client && VITE_TEST_HOOKS=1 VITE_OPERATOR_URL=http://127.0.0.1:18400 bun build.mjs --web
//   (cd web && python3 -m http.server 4182)
//   PEM=<JoyID test key, PEM> node game/tests/e2e/shop-fiber-ui.cjs
// A fresh wallet per run: the board allows one open take per buyer, three takes per client in 15 minutes.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PAGE = process.env.PAGE_URL || 'http://127.0.0.1:4182/';
const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const NODE = process.env.NODE_URL || 'http://127.0.0.1:18247';
const SET = Number(process.env.SET || 1);
const PEM = process.env.PEM;
const dir = process.env.SHOTS_DIR || 'e2e-shots/shop-fiber/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/shop-fiber.json');
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
const CLAIM_LOCK = '0x8db24f4dc53d59e572397ee60c9fb1783f7a15cb22908b85ce329edca71de623';
if (!PEM) throw new Error('set PEM to a JoyID test key (PEM file)');
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const rpc = async (method, params) => (await (await fetch(RELAY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) })).json()).result;
const board = async () => (await fetch(OPERATOR + '/api/market')).json();
async function until(fn, ms, label, every = 1000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, every)); } throw new Error('timeout: ' + label); }
const keys = (p) => p.$$eval('#hits [data-k]', (els) => els.map((e) => e.dataset.k));
async function click(p, k, wait = 1500) { const el = await p.$(`#hits [data-k="${k}"]`); if (!el) throw new Error('no hotspot ' + k); await el.click(); await p.waitForTimeout(wait); }

(async () => {
  const report = { at: new Date().toISOString(), page: PAGE, operator: OPERATOR, txs: {} };
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'en-US' });
  await ctx.addInitScript(() => localStorage.setItem('embers.offline.lang', '"en"'));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => log('pageerror', e.message.slice(0, 200)));
  try {
    const m0 = await board();
    check('the shop sells over Fiber (shop.fiber on the board)', m0.shop?.fiber === true, JSON.stringify({ fiber: m0.shop?.fiber }));
    const card = m0.offers.find((o) => o.seller.lockHash === m0.shop.lockHash && o.state === 'open' && o.token >= 0);
    if (!card) throw new Error('the shop has no card on sale');
    report.card = { offer: card.id, token: card.token, price: card.price };

    await p.goto(PAGE);
    await p.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 180000 });
    await p.waitForTimeout(1500);
    await click(p, 'relics', 4000);
    await p.waitForFunction(() => !!window.embersChain, null, { timeout: 120000 });
    await p.evaluate((k) => embersChain.test.useJoyIdKey(k), fs.readFileSync(PEM, 'utf8'));
    await until(() => p.evaluate(() => !!embersChain.state().wallet), 90000, 'wallet');
    const held0 = await p.evaluate((t) => String(embersChain.state().wallet.tokens[t]), card.token);

    // 1. The node, through the dialog.
    await click(p, 'p:node', 1500);
    await p.locator('dialog.nightcode input').fill(NODE);
    await p.locator('dialog.nightcode button', { hasText: 'Test' }).click();
    await until(() => p.locator('dialog.nightcode p.ok').count(), 20000, 'node test');
    check('the node dialog reaches the player node', true, await p.locator('dialog.nightcode p.ok').innerText());
    await p.locator('dialog.nightcode button', { hasText: 'Save' }).click();
    await p.waitForTimeout(3000);
    check('the page saved the node', (await p.evaluate(() => embersChain.state().fiberNode)) === NODE, NODE);

    // 2–3. The card over Fiber.
    await until(async () => (await keys(p)).includes('p:fbuy:' + card.id), 60000, 'Over Fiber on the shop row', 2000);
    await click(p, 'p:fbuy:' + card.id, 2000);
    const locked = await until(async () => (await board()).offers.find((o) => o.id === card.id && o.state === 'locked' && o.lock), 300000, 'the shop locks', 2000);
    report.txs.lock = locked.lock.txHash;
    const lockTx = (await rpc('get_transaction', [locked.lock.txHash])).transaction;
    const out = lockTx.outputs[locked.lock.index ?? 0];
    check('the shop locked the card in a claim lock on L1', out.lock.code_hash === CLAIM_LOCK && !!out.type, EXPLORER + locked.lock.txHash);
    await until(() => p.evaluate((t) => /yours/i.test(Object.values(embersChain.state().market.status).join(' ')) || String(embersChain.state().wallet.tokens[t]) !== '0', card.token), 600000, 'card claimed', 2000);
    await p.waitForTimeout(3000);
    await p.evaluate(() => embersChain.refresh()).catch(() => {});
    await p.waitForTimeout(3000);
    const held1 = await p.evaluate((t) => String(embersChain.state().wallet.tokens[t]), card.token);
    check('the card is in the wallet', BigInt(held1) === BigInt(held0) + 1n, `${held0} → ${held1}`);
    const done = await until(async () => (await board()).offers.find((o) => o.id === card.id && o.state === 'done'), 120000, 'board done', 2000);
    check('the board records the sale as paid over Fiber', done.paidVia === 'Fiber', done.paidVia);
    if (done.claimTx) {
      report.txs.claim = done.claimTx;
      const claim = (await rpc('get_transaction', [done.claimTx])).transaction;
      const w = claim.witnesses[0] || '0x';
      check('the claim spends the lock with the 32-byte preimage, no signature', claim.inputs.some((i) => i.previous_output.tx_hash === locked.lock.txHash) && w.length >= 66, EXPLORER + done.claimTx);
    }
    await p.screenshot({ path: dir + 'card.png' });

    // 4. A card set from the atelier.
    await click(p, 'home', 2500);
    await click(p, 'collection', 4000);
    await p.locator('#books button').nth(SET).click(); await p.waitForTimeout(2500);
    await p.locator('#applySet').click(); await p.waitForTimeout(2500);
    check('the order dialog offers Pay over Fiber', !(await p.locator('#buyFiber').evaluate((e) => e.hidden)), await p.locator('#orderPrice').innerText());
    await p.locator('#buyFiber').click();
    const lic = await until(async () => { const t = await p.locator('#license').innerText(); return /Equipped|Bought over Fiber/.test(t) ? t : null; }, 600000, 'set bought', 2000);
    check('the card set arrived and is equipped', true, lic);
    const held = await p.evaluate(() => embersChain.cardSets.held());
    check('the wallet holds the set', held.includes(SET), JSON.stringify(held));
    await p.screenshot({ path: dir + 'set.png' });
  } catch (e) {
    check('flow completed', false, e.message);
  }
  report.checks = checks;
  report.passed = checks.filter((c) => c.ok).length + '/' + checks.length;
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  log('report', REPORT, report.passed);
  await browser.close();
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
})();
