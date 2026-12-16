// Browser end-to-end for the site on CKBFS (format 2): the loader reads the index and the hall's
// critical files from CKB testnet, hands the index to the service worker, and the game runs with
// every file read from chain as it asks for it. Nothing of the game comes from the web server.
//   cd client && bun build.mjs --web && cd ../game && node tests/e2e/ckbfs-site.cjs        (serves client/web itself)
//   SITE_URL=https://akane-cn.github.io/embers/ node tests/e2e/ckbfs-site.cjs
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const shots = process.env.SHOTS_DIR || 'e2e-shots/';
fs.mkdirSync(shots, { recursive: true });
const web = path.join(__dirname, '../../../client/web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const fromServer = [];
let server = null;
async function base() {
  if (process.env.SITE_URL) return process.env.SITE_URL;
  server = http.createServer((q, s) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    fromServer.push(p);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(web, p);
    if (!f.startsWith(web) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
    s.end(fs.readFileSync(f));
  }).listen(0);
  await new Promise((r) => server.on('listening', r));
  return `http://127.0.0.1:${server.address().port}/`;
}

(async () => {
  const root = await base();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const notes = [];
  page.on('console', (m) => notes.push(m.type() + ': ' + m.text().slice(0, 200)));
  const t0 = Date.now();
  await page.goto(root + 'ckbfs/?stay', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__ckbfs, null, { timeout: 120000 }).catch(async (e) => {
    await page.screenshot({ path: shots + 'ckbfs-stuck.png' });
    console.log(JSON.stringify({ phase: await page.evaluate(() => document.querySelector('#phase')?.textContent), count: await page.evaluate(() => document.querySelector('#count')?.textContent), notes: notes.slice(-15), errors }, null, 1));
    throw e;
  });
  const loader = await page.evaluate(() => window.__ckbfs);
  if (loader.error) throw new Error('loader: ' + loader.error);
  const ready = Date.now() - t0;
  await page.screenshot({ path: shots + 'ckbfs-loader.png' });
  const mark = fromServer.length;
  await page.click('#go');
  await page.waitForURL(/\/ckbfs\/app\//, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 120000 }).catch(async (e) => {
    await page.screenshot({ path: shots + 'ckbfs-stuck.png' });
    console.log(JSON.stringify({ url: page.url(), boot: await page.evaluate(() => document.querySelector('#boot')?.innerText), notes: notes.slice(-15), errors }, null, 1));
    throw e;
  });
  const hall = Date.now() - t0;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: shots + 'ckbfs-hall.png' });
  await page.click('#hits [data-k="quick"]', { noWaitAfter: true });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: shots + 'ckbfs-table.png' });
  const cached = await page.evaluate(async () => (await (await caches.open('embers-ckbfs-v2')).keys()).length);
  const gameFromServer = fromServer.slice(mark).filter((p) => !p.startsWith('/ckbfs/') || p.startsWith('/ckbfs/app/'));
  const result = { loader, readyMs: ready, hallMs: hall, cachedFromChain: cached, gameFilesFromWebServer: gameFromServer, errors };
  console.log(JSON.stringify(result, null, 1));
  await browser.close();
  server?.close();
  const ok = !errors.length && loader.files > 0 && cached > loader.critical && (process.env.SITE_URL || gameFromServer.length === 0);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
