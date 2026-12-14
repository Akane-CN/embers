// Performance and cost budget, in a real browser: what the page downloads before it can be played, how long that
// takes, and how many requests it keeps making to the CKB RPC, the operator and the LSP while it sits idle.
// Every number here is something a player (bytes, time) or an operator (requests to serve) pays for.
//
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   node tests/e2e/perf.cjs                                   load + idle without Fiber
//   OPERATOR=http://127.0.0.1:18400 RELAY=http://127.0.0.1:18114/ TESTNET_KEY_FILE=… node tests/e2e/perf.cjs
//                                                             also idle with a wallet and Fiber (scripts/fiber/env.mts running)
//
// IDLE_S (default 60) sets each idle window. BUDGET=1 fails the run when a number is over its budget (BUDGETS below).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const OUT_DIR = process.env.OUT_DIR || path.join(__dirname, '../../dist-test');
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/perf.json');
const IDLE_S = Number(process.env.IDLE_S || 60);
const OPERATOR = process.env.OPERATOR;
const RELAY = process.env.RELAY;
const KEY_FILE = process.env.TESTNET_KEY_FILE;

/**
 * Budgets: the page's first load (gzip, as a static host such as GitHub Pages serves it) and the requests per
 * minute it makes while idle. Lowered as optimizations land; a change that goes over them fails with BUDGET=1.
 */
const BUDGETS = {
  // Before the optimization rounds (2026-12-14): 2556 KB, JS 634 KB, 0, 15 and 45 a minute. The first load includes
  // the battle board's chunk, fetched while the title screen is up.
  firstLoadGzipKB: Number(process.env.BUDGET_FIRST_LOAD_KB || 640),
  firstLoadJsGzipKB: Number(process.env.BUDGET_FIRST_JS_KB || 460),
  idleNoWalletPerMin: Number(process.env.BUDGET_IDLE_PER_MIN || 1),
  idleWalletPerMin: Number(process.env.BUDGET_IDLE_WALLET_PER_MIN || 4),
  idleFiberPerMin: Number(process.env.BUDGET_IDLE_FIBER_PER_MIN || 10),
};

const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const kb = (n) => Math.round(n / 102.4) / 10;

/** What a request is, for the totals. */
function kind(url, mime) {
  if (/\.wasm(\?|$)/.test(url)) return 'wasm';
  if (/javascript/.test(mime) || /\.m?js(\?|$)/.test(url)) return 'js';
  if (/font|woff2?/.test(mime) || /\.woff2?(\?|$)/.test(url)) return 'font';
  if (/image/.test(mime)) return 'image';
  if (/css/.test(mime)) return 'css';
  if (/audio/.test(mime) || /\.(ogg|mp3|wav)(\?|$)/.test(url)) return 'audio';
  return 'other';
}

/** The gzip size of a file the page loaded from the build, as a static host would send it. */
function gzipOf(url) {
  try {
    const u = new URL(url);
    if (!PAGE.startsWith(u.origin)) return undefined;
    const file = path.join(OUT_DIR, decodeURIComponent(u.pathname.replace(new URL(PAGE).pathname, '/')));
    const data = fs.readFileSync(file);
    // Already-compressed formats are sent as they are.
    return /\.(png|woff2?|ogg|mp3|jpe?g|webp)$/.test(file) ? data.length : zlib.gzipSync(data, { level: 9 }).length;
  } catch {
    return undefined;
  }
}

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  /** Every request since the last reset: url, kind, bytes on the wire, and its gzip size if it is ours. */
  let reqs = new Map();
  cdp.on('Network.responseReceived', (e) => reqs.set(e.requestId, { url: e.response.url, kind: kind(e.response.url, e.response.mimeType), wire: 0 }));
  cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) r.wire = e.encodedDataLength; });
  // The CKB client speaks JSON-RPC over a WebSocket: each frame the page sends is one request to the node.
  const sockets = new Map();
  let frames = 0;
  cdp.on('Network.webSocketCreated', (e) => sockets.set(e.requestId, e.url));
  cdp.on('Network.webSocketFrameSent', (e) => reqs.set(`ws-${e.requestId}-${frames++}`, { url: sockets.get(e.requestId) || 'ws://unknown', kind: 'rpc', wire: e.response.payloadData.length }));
  const reset = () => { const all = [...reqs.values()]; reqs = new Map(); return all; };
  const byHost = (list) => {
    const out = {};
    for (const r of list) {
      let h;
      try { const u = new URL(r.url); h = u.port ? `${u.hostname}:${u.port}` : u.hostname; } catch { h = 'other'; }
      out[h] = (out[h] || 0) + 1;
    }
    return out;
  };
  const state = () => p.evaluate(() => { const s = embers.store.getState(); return { screen: s.screen, chain: s.chainStatus, wallet: !!s.wallet, fiber: s.fiber && s.fiber.state }; });
  const waitFor = async (pred, ms, label) => { const s0 = Date.now(); while (Date.now() - s0 < ms) { const s = await state().catch(() => ({})); if (pred(s)) return s; await p.waitForTimeout(200); } throw new Error('timeout: ' + label); };
  const report = { page: PAGE, idleSeconds: IDLE_S, budgets: BUDGETS };

  // 1. First load, cold: everything until the title screen is up and the chain answered.
  reset();
  const start = Date.now();
  await p.goto(PAGE);
  await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title', null, { timeout: 60000 });
  const titleMs = Date.now() - start;
  await waitFor((s) => s.chain && s.chain !== 'unknown', 60000, 'chain status');
  const readyMs = Date.now() - start;
  await p.waitForLoadState('networkidle').catch(() => undefined);
  const nav = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const fcp = performance.getEntriesByName('first-contentful-paint')[0]; return { domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: fcp ? Math.round(fcp.startTime) : null }; });
  const first = reset();
  const totals = {};
  for (const r of first) {
    const t = (totals[r.kind] ||= { requests: 0, wireKB: 0, gzipKB: 0 });
    t.requests++;
    t.wireKB += r.wire / 1024;
    t.gzipKB += (gzipOf(r.url) ?? r.wire) / 1024;
  }
  for (const t of Object.values(totals)) { t.wireKB = Math.round(t.wireKB); t.gzipKB = Math.round(t.gzipKB); }
  const gzipTotal = Object.values(totals).reduce((a, t) => a + t.gzipKB, 0);
  const jsGzip = totals.js ? totals.js.gzipKB : 0;
  const biggest = first.map((r) => ({ url: r.url.replace(PAGE, ''), kind: r.kind, gzipKB: kb(gzipOf(r.url) ?? r.wire) })).sort((a, b2) => b2.gzipKB - a.gzipKB).slice(0, 12);
  report.firstLoad = { titleMs, chainReadyMs: readyMs, ...nav, requests: first.length, gzipKB: gzipTotal, byKind: totals, biggest };
  check('first load: title screen', true, `${titleMs} ms to title, ${readyMs} ms to chain status; FCP ${nav.fcp} ms`);
  check('first load: bytes (gzip)', !process.env.BUDGET || gzipTotal <= BUDGETS.firstLoadGzipKB, `${first.length} requests, ${gzipTotal} KB (JS ${jsGzip} KB) — budget ${BUDGETS.firstLoadGzipKB} KB`);
  check('first load: JS (gzip)', !process.env.BUDGET || jsGzip <= BUDGETS.firstLoadJsGzipKB, `${jsGzip} KB — budget ${BUDGETS.firstLoadJsGzipKB} KB`);

  // 2. Idle on the title screen, no wallet.
  await p.waitForTimeout(IDLE_S * 1000);
  const idle = reset();
  const idlePerMin = Math.round((idle.length * 60) / IDLE_S);
  report.idleNoWallet = { requests: idle.length, perMinute: idlePerMin, byHost: byHost(idle) };
  check('idle, no wallet: requests per minute', !process.env.BUDGET || idlePerMin <= BUDGETS.idleNoWalletPerMin, `${idlePerMin}/min ${JSON.stringify(byHost(idle))}`);

  // 3. With a wallet and the operator's Fiber service: idle on the title screen, then on the Fiber screen.
  if (OPERATOR && RELAY && KEY_FILE) {
    const key = fs.readFileSync(KEY_FILE, 'utf8').trim();
    await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
    await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.chain, null, { timeout: 60000 });
    reset();
    const connectAt = Date.now();
    await p.evaluate((k) => embers.chain.useKey(k), key);
    await waitFor((s) => s.wallet, 60000, 'wallet');
    const walletMs = Date.now() - connectAt;
    await p.waitForTimeout(3000);
    const conn = reset();
    report.walletConnect = { ms: walletMs, requests: conn.length, byHost: byHost(conn) };
    check('connecting a wallet: requests until the wallet is shown', true, `${walletMs} ms, ${conn.length} requests ${JSON.stringify(byHost(conn))}`);
    await p.waitForTimeout(IDLE_S * 1000);
    const w = reset();
    const wPerMin = Math.round((w.length * 60) / IDLE_S);
    report.idleWallet = { requests: w.length, perMinute: wPerMin, byHost: byHost(w) };
    check('idle with a wallet (title): requests per minute', !process.env.BUDGET || wPerMin <= BUDGETS.idleWalletPerMin, `${wPerMin}/min ${JSON.stringify(byHost(w))}`);

    // Register with the LSP (the test signer signs the seed message by itself), then sit on the title again.
    await p.evaluate(() => embers.game.connectFiber('user'));
    await waitFor((s) => s.fiber === 'ready', 120000, 'fiber ready');
    await p.waitForTimeout(3000);
    reset();
    await p.waitForTimeout(IDLE_S * 1000);
    const f = reset();
    const fPerMin = Math.round((f.length * 60) / IDLE_S);
    report.idleFiber = { requests: f.length, perMinute: fPerMin, byHost: byHost(f) };
    check('idle with Fiber registered: requests per minute', !process.env.BUDGET || fPerMin <= BUDGETS.idleFiberPerMin, `${fPerMin}/min ${JSON.stringify(byHost(f))}`);

    // A hidden tab: what keeps running while the player looks elsewhere.
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(3000);
    reset();
    await p.waitForTimeout(IDLE_S * 1000);
    const hdn = reset();
    const hPerMin = Math.round((hdn.length * 60) / IDLE_S);
    report.idleHidden = { requests: hdn.length, perMinute: hPerMin, byHost: byHost(hdn) };
    check('hidden tab with Fiber registered: requests per minute', true, `${hPerMin}/min ${JSON.stringify(byHost(hdn))}`);
  } else {
    log('skip: wallet and Fiber idle (set OPERATOR, RELAY and TESTNET_KEY_FILE)');
  }

  check('no script errors on the page', errs.length === 0, errs.slice(0, 3).join(' | ') || 'none');
  report.checks = checks;
  report.at = new Date().toISOString();
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  const failed = checks.filter((c) => !c.ok).length;
  log(`${checks.length - failed}/${checks.length} checks passed → ${REPORT}`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
