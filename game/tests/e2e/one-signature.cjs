// Browser end-to-end on the CKB testnet: recording a run and claiming its reward takes one
// signature. The result cell goes under the keyless result lock, and the page sends the claim
// by itself, with no signature.
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   TESTNET_KEY_FILE=… node tests/e2e/one-signature.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const dir = process.env.SHOTS_DIR || 'e2e-shots/one-signature/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/one-signature.json');
const RPC = 'https://testnet.ckb.dev/';
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
const deployment = require('../../../contracts/deployments/testnet.json');
fs.mkdirSync(dir, { recursive: true });
const key = fs.readFileSync(process.env.TESTNET_KEY_FILE, 'utf8').trim();
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const rpc = async (method, params) => (await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) })).json()).result;

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  const state = () => p.evaluate(() => { const s = embers.store.getState(); return { screen: s.screen, wallet: s.wallet && { openRuns: s.wallet.openRuns.length }, op: s.op && { title: s.op.title, error: s.op.error, done: s.op.done } }; });
  const waitFor = async (pred, ms, label) => { const s0 = Date.now(); while (Date.now() - s0 < ms) { const s = await state(); if (pred(s)) return s; await p.waitForTimeout(1500); } throw new Error('timeout: ' + label); };

  await p.goto(PAGE);
  await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.store.getState().chainStatus !== 'unknown', null, { timeout: 30000 });
  await p.evaluate(() => embers.game.saveProfile({ speed: 4, lang: 'zh' }));
  await p.waitForFunction(() => embers.chain, null, { timeout: 10000 });
  await p.evaluate((k) => embers.chain.useKey(k), key);
  await waitFor((s) => s.wallet, 60000, 'wallet');
  // Count every signature the wallet is asked for.
  await p.evaluate(() => { const s = embers.chain.getSigner(); window.__signs = 0; const orig = s.signTransaction.bind(s); s.signTransaction = async (tx) => { window.__signs++; return orig(tx); }; });

  await p.locator('button.menu').filter({ hasText: '开始一局' }).click();
  await p.waitForTimeout(1500);
  if ((await state()).wallet.openRuns > 0) {
    await p.locator('button').filter({ hasText: '继续' }).first().click();
  } else {
    await p.locator('button').filter({ hasText: '链上开局' }).click();
  }
  const s2 = await waitFor((s) => s.screen === 'game' || (s.op && s.op.error), 900000, 'open');
  if (s2.op && s2.op.error) throw new Error('open failed: ' + s2.op.error);
  const afterOpen = await p.evaluate(() => window.__signs);
  for (let step = 0; step < 800; step++) {
    const r = await p.evaluate(async () => {
      const s = embers.store.getState();
      if (s.screen !== 'game') return 'done';
      if (s.busy) return 'busy';
      const st = s.state;
      if (st.phase === 'auction') {
        const i = st.offers.findIndex((o) => o && o.kind === 'page' && o.price <= st.embers - 8 && st.pages.length < 5);
        await embers.game.act(i >= 0 ? [0x10, i] : [0x15]);
        return 'auction';
      }
      if (st.phase !== 'fight') return st.phase;
      let best = null;
      for (let m = 1; m < 1 << st.hand.length; m++) {
        let n = 0; for (let i = 0; i < 8; i++) if (m & (1 << i)) n++;
        if (n > 5) continue;
        const pv = embers.game.previewMask(m);
        if (pv && (!best || pv.settlement > best.s)) best = { m, s: pv.settlement, scoring: pv.scoring };
      }
      const need = st.due - st.settled;
      if (best && best.s < need && st.hands_left === 1 && st.pending_stokes < 3 && st.embers >= st.stoke_cost + 4) { await embers.game.act([3]); return 'stoke'; }
      if (best && best.s * st.hands_left < need && st.discards_left > 0 && st.hands_left > 1) {
        const keep = new Set(best.scoring); let dm = 0, k = 0;
        st.hand.forEach((c, i) => { if (!keep.has(c.id) && k < 4) { dm |= 1 << i; k++; } });
        if (dm) { await embers.game.act([2, dm]); return 'discard'; }
      }
      await embers.game.act([1, best ? best.m : 1]);
      return 'play';
    });
    if (r === 'done') break;
    if (r === 'busy') await p.waitForTimeout(80);
  }
  await waitFor((s) => s.screen === 'result', 60000, 'result');
  const rec = await p.evaluate(() => { const r = embers.store.getState().result; return { status: r.status, fights: r.fights_passed, payout: r.chain && r.chain.payout }; });
  log('run', JSON.stringify(rec));
  const label = await p.locator('.panel button.orange').first().innerText();
  check('the button asks for one signature', rec.payout ? /签名一次|one signature/.test(label) : /记上链|Record/.test(label), label);
  await p.locator('.panel button.orange').first().click();
  const done = await waitFor((s) => s.op && (s.op.error || (s.op.done && /无需签名|no signature/.test(s.op.title))), 1800000, 'record and claim');
  await p.screenshot({ path: dir + 'claimed.png' });
  if (done.op.error) throw new Error('failed: ' + done.op.error);
  const chainRec = await p.evaluate(() => embers.store.getState().result.chain);
  const signs = (await p.evaluate(() => window.__signs)) - afterOpen;
  check('recording and claiming took one signature', signs === 1, `${signs} signature(s) after the run was opened`);

  const close = (await rpc('get_transaction', [chainRec.closeTx])).transaction;
  check('the result cell is under the keyless result lock', close.outputs[0].lock.code_hash === deployment.result.codeHash, EXPLORER + chainRec.closeTx);
  const claim = (await rpc('get_transaction', [chainRec.claimTx])).transaction;
  const noSig = claim.witnesses.every((w) => w === '0x' || w.length < 40);
  check('the claim carries no signature', noSig && claim.inputs.length <= 2, `${claim.inputs.length} inputs (mint cell and result cell), witnesses: ${JSON.stringify(claim.witnesses)} — ${EXPLORER + chainRec.claimTx}`);
  if (rec.payout) {
    const minted = claim.outputs.findIndex((o) => o.type && o.type.args === deployment.tokens[rec.payout.token].mintLockHash);
    check('the reward was minted to the player', minted >= 0, `token ${rec.payout.token} × ${rec.payout.amount}`);
  }
  check('no script errors on the page', errs.length === 0, errs.join(' | ') || 'none');
  const report = { network: 'ckb-testnet', run: rec, closeTx: EXPLORER + chainRec.closeTx, claimTx: EXPLORER + chainRec.claimTx, resultLock: deployment.result, checks, passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, finishedAt: new Date().toISOString() };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  log(`${report.passed}/${checks.length} checks passed → ${REPORT}`);
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
