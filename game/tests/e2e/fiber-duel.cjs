// Browser end-to-end for a duel with EMB stakes over Fiber, on the CKB testnet's Fiber network:
// two players, each with their own Fiber node; nothing goes on L1 and nothing is signed.
//
// Needs scripts/fiber/env.mts running with SECOND_PLAYER=1, and the test build served:
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   KEY_A=… KEY_B=… STAKE=500 [STRONG=B] NODE_USE_ENV_PROXY=1 node tests/e2e/fiber-duel.cjs
// DEMO=1 VIDEO_DIR=… records both pages with captions.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const LSP = process.env.LSP_URL || 'http://127.0.0.1:18300';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const NODE_A = process.env.NODE_A || 'http://127.0.0.1:18247';
const NODE_B = process.env.NODE_B || 'http://127.0.0.1:18257';
const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const STAKE = Number(process.env.STAKE || 500);
/** Which player plays the stronger bot (and so most likely wins): A or B. */
const STRONG = process.env.STRONG || 'A';
const EMB = 100_000_000n;
const DEMO = process.env.DEMO === '1';
const dir = process.env.SHOTS_DIR || 'e2e-shots/fiber-duel/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/fiber-duel.json');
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
const coin = async () => (await (await fetch(`${OPERATOR}/api/info`)).json()).coin;
/** A node's side of its EMB channels. */
const embOn = async (node, c) => {
  const { channels } = await rpc(node, 'list_channels', [{}]);
  return channels.filter((x) => x.funding_udt_type_script && x.funding_udt_type_script.args === c.script.args && /READY/i.test(x.state.state_name)).reduce((n, x) => n + BigInt(x.local_balance), 0n);
};
const fmt = (v) => (Number(v) / 1e8).toFixed(3);

/** Plays the current run: `strong` also discards and stokes, otherwise it only plays its best hand. */
async function play(p, strong) {
  await p.waitForFunction(() => embers.store.getState().screen === 'game', null, { timeout: 60000 });
  for (let step = 0; step < 800; step++) {
    const r = await p.evaluate(async (strong) => {
      const s = embers.store.getState();
      if (s.screen !== 'game') return 'done';
      if (s.busy) return 'busy';
      const st = s.state;
      if (st.phase === 'auction') {
        const i = strong ? st.offers.findIndex((o) => o && o.kind === 'page' && o.price <= st.embers - 8 && st.pages.length < 5) : -1;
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
      if (strong && best && best.s < need && st.hands_left === 1 && st.pending_stokes < 3 && st.embers >= st.stoke_cost + 4) { await embers.game.act([3]); return 'stoke'; }
      if (strong && best && best.s * st.hands_left < need && st.discards_left > 0 && st.hands_left > 1) {
        const keep = new Set(best.scoring); let dm = 0, k = 0;
        st.hand.forEach((c, i) => { if (!keep.has(c.id) && k < 4) { dm |= 1 << i; k++; } });
        if (dm) { await embers.game.act([2, dm]); return 'discard'; }
      }
      await embers.game.act([1, best ? best.m : 1]);
      return 'play';
    }, strong);
    if (r === 'done') break;
    if (r === 'busy') await p.waitForTimeout(60);
  }
  await p.waitForFunction(() => embers.store.getState().screen === 'result', null, { timeout: 60000 });
  return p.evaluate(() => { const r = embers.store.getState().result; return { status: r.status, fights: r.fights_passed, settlement: r.total_settlement, embers: r.embers }; });
}

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const v0 = Date.now();
  const marks = [];
  const open = async (who, keyFile, node, label) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, ...(process.env.VIDEO_DIR ? { recordVideo: { dir: process.env.VIDEO_DIR, size: { width: 1280, height: 720 } } } : {}) });
    const p = await ctx.newPage();
    p.errs = [];
    p.on('pageerror', (e) => p.errs.push(`${who} pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push(`${who} console: ${m.text().slice(0, 200)}`); });
    await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
    await p.waitForFunction(() => window.embers && embers.store.getState().screen === 'title' && embers.store.getState().chainStatus !== 'unknown', null, { timeout: 30000 });
    await p.evaluate((node) => embers.game.saveProfile({ speed: 4, lang: 'zh', fiberNode: node }), node);
    await p.waitForFunction(() => embers.chain, null, { timeout: 10000 });
    await p.evaluate((k) => embers.chain.useKey(k), fs.readFileSync(keyFile, 'utf8').trim());
    await p.waitForFunction(() => embers.store.getState().wallet, null, { timeout: 60000 });
    // Count every signature the wallet is asked for: transactions and messages.
    await p.evaluate(() => {
      const s = embers.chain.getSigner();
      window.__signs = { tx: 0, msg: 0 };
      const tx = s.signTransaction.bind(s);
      const msg = s.signMessage.bind(s);
      s.signTransaction = async (t) => { window.__signs.tx++; return tx(t); };
      s.signMessage = async (m) => { window.__signs.msg++; return msg(m); };
    });
    if (DEMO) await p.evaluate((label) => {
      const el = document.createElement('div');
      el.textContent = label;
      el.style.cssText = 'position:fixed;right:14px;bottom:86px;z-index:99999;background:#e6a34e;color:#1b130c;font:700 18px system-ui;padding:4px 12px;border-radius:6px;pointer-events:none';
      document.body.appendChild(el);
    }, label);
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

  const c = await coin();
  const before = { A: await embOn(NODE_A, c), B: await embOn(NODE_B, c) };
  log('EMB in channels before', fmt(before.A), fmt(before.B));
  const A = await open('A', process.env.KEY_A, NODE_A, '玩家 A · 自己的 Fiber 节点');
  const B = await open('B', process.env.KEY_B, NODE_B, '玩家 B · 自己的 Fiber 节点');
  const both = [A.p, B.p];

  await caption(both, '对决押 EMB，赌注走 Fiber：不上 L1，不用 CKB，不签名。两位玩家各有自己的 Fiber 节点。', 'A duel for EMB, staked over Fiber: nothing on L1, no CKB, no signature. Each player has their own Fiber node.');
  for (const x of [A, B]) await x.p.locator('#duel-menu').click();
  await hold(3000);
  for (const x of [A, B]) {
    await x.p.locator('#fduel-connect').click();
    await x.p.waitForFunction(() => embers.store.getState().fiber.state === 'ready', null, { timeout: 120000 });
  }
  await hold(3000);

  await caption(both, 'A 发起：每方押 ' + STAKE + ' EMB。只是在运营方那里登记，不签名。', `A offers a duel: ${STAKE} EMB each. It is only registered with the operator; no signature.`);
  await A.p.locator('#fduel-stake').fill(String(STAKE));
  await A.p.locator('#fduel-offer').click();
  const offered = await A.p.waitForFunction(() => { const s = embers.store.getState(); return s.fiberDuels.list.find((d) => d.state === 'open' && d.sides[0].lockHash === s.wallet.lockHash); }, null, { timeout: 60000 }).then((h) => h.jsonValue());
  const id = offered.id;
  check('A offered a duel with the operator', !!id, `${id.slice(0, 18)}…, ${STAKE} EMB each`);
  await hold(3000);
  await A.shot('01-offered');

  await caption(both, 'B 接受。运营方向 LSP 为两人各要一张「赢了付给你」的发票，再为两人各开一张押注发票：A 的押注锁在 B 的哈希上，B 的锁在 A 的哈希上。B 的页面先问 LSP「这个哈希是谁的」，确认是 A 的才付款。', 'B accepts. The operator gets from the LSP one "pays you if you win" invoice per player, and opens one stake invoice per player: A\'s stake is locked by B\'s hash, B\'s by A\'s. B\'s page first asks the LSP whose hash it is, and pays only once it is A\'s.');
  await B.p.waitForFunction((id) => embers.store.getState().fiberDuels.list.some((d) => d.id === id), id, { timeout: 30000 });
  await B.p.locator(`.fduel-open[data-id="${id}"] .fduel-accept`).click({ timeout: 30000 });
  await B.p.waitForFunction((id) => { const d = embers.store.getState().fiberDuels.list.find((d) => d.id === id); return d && d.sides[1] && d.sides[1].staked; }, id, { timeout: 120000 });
  check('B accepted and staked from its own node', true, 'B\'s stake held at the operator\'s node');
  await hold(3000);
  await B.shot('02-b-staked');

  await caption(both, 'A 也付押注（同样先核对哈希）。两份押注都被运营方的节点扣住：它不知道任何一个原像，结算不了。', 'A stakes too, after the same check. Both stakes are held at the operator\'s node, which knows neither preimage and cannot settle them.');
  await A.p.waitForFunction(() => embers.store.getState().fiberDuels.list.length > 0, null);
  await A.p.locator(`.fduel-mine[data-id="${id}"] .fduel-pay`).click({ timeout: 60000 });
  const playing = await A.p.waitForFunction((id) => embers.store.getState().fiberDuels.list.find((d) => d.id === id && d.state === 'playing'), id, { timeout: 300000 }).then((h) => h.jsonValue());
  check('both stakes held; the seed block was mined after the accept', !!playing.seed.blockHash, `seed block ${playing.seed.blockNumber}`);
  await hold(3000);
  await A.shot('03-playing');

  await caption(both, '开打：同一个种子（接受之后才出的一个 CKB 区块的哈希 + 对决 id）。两人各打一局。（加速）', 'Play: one seed for both, the hash of a CKB block mined after the accept plus the duel\'s id. Each plays one run. (sped up)', 8);
  for (const x of [A, B]) await x.p.waitForFunction((id) => embers.store.getState().fiberDuels.list.some((d) => d.id === id && d.state === 'playing'), id, { timeout: 60000 });
  await A.p.locator(`.fduel-mine[data-id="${id}"] .fduel-play`).click();
  await B.p.locator(`.fduel-mine[data-id="${id}"] .fduel-play`).click();
  const [ra, rb] = await Promise.all([play(A.p, STRONG === 'A'), play(B.p, STRONG === 'B')]);
  log('A', JSON.stringify(ra), 'B', JSON.stringify(rb));
  await hold(3000);
  await A.shot('04-result');

  await caption(both, '打完，页面自动把承诺（一个哈希）交给运营方；两人都承诺后自动揭示盐值和磁带，运营方用同一个 Rust 引擎重放。', 'Done: each page sends the operator its commitment, a hash. Once both have committed, each reveals its salt and tape, and the operator replays them with the same Rust engine.');
  for (const x of [A, B]) await x.p.evaluate(() => embers.store.getState().go('duel'));
  const end = await A.p.waitForFunction((id) => embers.store.getState().fiberDuels.list.find((d) => d.id === id && (d.state === 'done' || d.state === 'void')), id, { timeout: 900000 }).then((h) => h.jsonValue());
  const w = end.winner;
  check('the operator replayed both tapes and named a winner', end.state === 'done' && (w === 0 || w === 1), `winner ${w === 0 ? 'A' : w === 1 ? 'B' : 'none'}: A ${end.sides[0].reveal && end.sides[0].reveal.settlement}, B ${end.sides[1].reveal && end.sides[1].reveal.settlement}`);
  await hold(2000);
  await caption(both, '运营方付给赢家（经 LSP，走赢家的通道）。赢家收款时交出原像，运营方用它结算输家的押注；赢家自己的押注退回。', 'The operator pays the winner through the LSP, over the winner\'s channel. Taking it reveals the winner\'s preimage, which settles the loser\'s stake; the winner\'s own stake is returned.', 4);

  // The winner's page forwards over its channel (path A); wait for the coins to land.
  const winnerNode = w === 0 ? NODE_A : NODE_B;
  const loserNode = w === 0 ? NODE_B : NODE_A;
  const t1 = Date.now();
  let after = { A: before.A, B: before.B };
  while (Date.now() - t1 < 300000) {
    after = { A: await embOn(NODE_A, c), B: await embOn(NODE_B, c) };
    const win = w === 0 ? after.A - before.A : after.B - before.B;
    if (win > 0n) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  const gain = w === 0 ? after.A - before.A : after.B - before.B;
  const loss = w === 0 ? before.B - after.B : before.A - after.A;
  const stake = BigInt(STAKE) * EMB;
  check('the winner\'s channel gained the stake, less the LSP\'s 0.1% fee', gain >= stake - stake / 500n && gain <= stake, `+${fmt(gain)} EMB on ${winnerNode}`);
  check('the loser\'s channel paid the stake (plus a routing fee)', loss >= stake && loss <= stake + stake / 100n, `-${fmt(loss)} EMB on ${loserNode}`);
  await hold(6000);
  await A.shot('05-done');
  await B.shot('05-done');

  // The record anyone can replay, and the lock on each stake.
  const d = await (await fetch(`${OPERATOR}/api/duels/${id}`)).json();
  check('each stake was locked by the other player\'s hash', d.sides[0].stakeHash === d.sides[1].winHash && d.sides[1].stakeHash === d.sides[0].winHash, 'A stake ← H_B, B stake ← H_A');
  const owner = await rpc(LSP, 'lsp_async_payment_owner', { payment_hash: d.sides[1 - w].stakeHash });
  check('the LSP says the loser\'s stake hash is the winner\'s', owner.lockHash === d.sides[w].lockHash, owner.receiverId);
  check('the loser\'s stake was settled with the preimage from the winner\'s payment', !!(d.payout && d.payout.settledLoserStake && d.payout.status === 'Success'), d.payout && d.payout.paymentHash);
  const signs = await Promise.all([A.p, B.p].map((p) => p.evaluate(() => window.__signs)));
  check('no transaction signed; one message each, to register with the LSP', signs.every((s) => s.tx === 0 && s.msg <= 1), JSON.stringify(signs));
  const errs = [...A.p.errs, ...B.p.errs];
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | ') || 'none');

  const report = {
    scenario: 'duel for EMB, stakes over Fiber, refereed by the operator',
    network: 'ckb-testnet (Fiber)',
    duel: id,
    stake: `${STAKE} EMB each`,
    seedBlock: d.seed,
    sides: d.sides.map((s, i) => ({ side: 'AB'[i], lockHash: s.lockHash, stakeHash: s.stakeHash, winHash: s.winHash, commitment: s.commitment, reveal: s.reveal && { status: s.reveal.status, fights: s.reveal.fights, settlement: s.reveal.settlement, embers: s.reveal.embers, salt: s.reveal.salt, tapeBytes: (s.reveal.tape.length - 2) / 2 } })),
    winner: 'AB'[w],
    payout: d.payout,
    channels: { before: { A: fmt(before.A), B: fmt(before.B) }, after: { A: fmt(after.A), B: fmt(after.B) } },
    signatures: signs,
    checks,
    passed: checks.filter((x) => x.ok).length + '/' + checks.length,
    marks,
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  log('report', REPORT, report.passed);
  marks.push({ t: (Date.now() - v0) / 1000, speed: 1, end: true });
  const vids = [A.p.video(), B.p.video()];
  for (const x of [A, B]) await x.ctx.close();
  if (process.env.VIDEO_DIR) {
    fs.renameSync(await vids[0].path(), path.join(process.env.VIDEO_DIR, 'duel-A.webm'));
    fs.renameSync(await vids[1].path(), path.join(process.env.VIDEO_DIR, 'duel-B.webm'));
    fs.writeFileSync(path.join(process.env.VIDEO_DIR, 'duel.marks.json'), JSON.stringify(marks, null, 2));
  }
  await b.close();
  process.exit(checks.every((x) => x.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
