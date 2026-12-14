// Fast, offline browser end-to-end on the simulated chain (VITE_MOCK_CHAIN=1): the wallet, the
// transactions and the blocks are pretend, in the page, so this needs no network and no key. Every
// request to a host other than localhost is aborted and counted: the mock build must make none.
// The page's random numbers are seeded (SEED), so the run seeds, the mock hashes and so the runs the
// bot plays are the same each time. A regression gate to run after every refactor (well under 3 min).
//   npm run sync && VITE_MOCK_CHAIN=1 VITE_TEST_HOOKS=1 npx vite build --outDir dist-mock
//   npx vite preview --outDir dist-mock --port 4175 --strictPort --bypass-lock   # --bypass-lock: another preview may run
//   node tests/e2e/mock-flows.cjs
// Covers: boot; mock wallet connect / disconnect / reset; the starter grant; a run opened on chain,
// played (hands through the store/game API), recorded and claimed keylessly, shown in the tapes;
// an offline practice run; every secondary screen; duels (offer, withdraw, matched by the mock
// rival, play, commit, reveal, settle); a reload that keeps the history, the profile and the run
// record. The card market needs the operator (VITE_OPERATOR_URL) and has no mock: it is skipped.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PAGE = process.env.PAGE_URL || 'http://localhost:4175/';
const dir = process.env.SHOTS_DIR || 'e2e-shots/mock-flows/';
const REPORT = process.env.REPORT || path.join(__dirname, '../../../reports/mock-flows.json');
const SEED = Number(process.env.SEED || 7);
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(path.dirname(REPORT), { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const checks = [];
const steps = [];
const skipped = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); log(ok ? 'ok  ' : 'FAIL', name, '—', detail); };
const skip = (name, why) => { skipped.push({ name, why }); log('skip', name, '—', why); };

/** Seeded random numbers for the page (crypto.getRandomValues and Math.random): same seeds, same runs. */
const seedScript = (seed) => {
  let s = (seed >>> 0) || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const orig = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = (a) => {
    if (!a || typeof a.length !== 'number') return orig(a);
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff;
    return a;
  };
  Math.random = () => next() / 4294967296;
};

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const external = [];
  const local = (host) => host === 'localhost' || host === '127.0.0.1';
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (local(u.hostname)) return route.continue();
    external.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  // WebSockets bypass route(): ccc's public client talks to the testnet over wss.
  await ctx.routeWebSocket(/.*/, (ws) => {
    const u = new URL(ws.url());
    if (local(u.hostname)) return ws.connectToServer();
    external.push(ws.url());
    ws.close({ code: 1008, reason: 'blocked by the test' });
  });
  await ctx.addInitScript(seedScript, SEED);
  const p = await ctx.newPage();
  const errs = [];
  const consoleErrs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => m.type() === 'error' && consoleErrs.push(m.text().slice(0, 300)));

  const state = () =>
    p.evaluate(() => {
      const s = embers.store.getState();
      const w = s.wallet;
      return {
        screen: s.screen,
        chain: s.chainStatus,
        busy: s.busy,
        wallet: w && { address: w.address, ckb: String(w.ckb), tokens: w.tokens.map(String), openRuns: w.openRuns.length, results: w.results.length },
        op: s.op && { title: s.op.title, done: !!s.op.done, error: s.op.error || null },
        history: s.history.length,
      };
    });
  const until = async (pred, ms, label) => {
    const s0 = Date.now();
    let s;
    while (Date.now() - s0 < ms) {
      s = await state();
      if (pred(s)) return s;
      await p.waitForTimeout(100);
    }
    throw new Error(`timeout (${ms} ms): ${label} — ${JSON.stringify(s)}`);
  };
  const btn = (name, exact = false) => p.getByRole('button', { name, exact });
  const shot = (n) => p.screenshot({ path: path.join(dir, n + '.png') }).catch(() => {});
  /** Clicks, waits for the chain op it starts to finish, closes its panel; returns the op. */
  const op = async (label, click, ms = 20000) => {
    await click();
    const s = await until((x) => x.op && (x.op.done || x.op.error), ms, label);
    if (s.op.error) throw new Error(`${label}: ${s.op.error}`);
    await btn('Close', true).click();
    await until((x) => !x.op, 3000, label + ' panel closed');
    return s.op;
  };
  const backToTitle = async () => {
    await btn('Back', true).click();
    await until((s) => s.screen === 'title', 3000, 'title');
  };
  const ckbOf = (s) => BigInt(s.wallet.ckb) / 100000000n;
  const CKB = (n) => BigInt(n);

  /** Plays the run in progress with a simple bot through the store/game API (cards: toggleSelect, then play). */
  const playRun = async ({ untilFights = 99, maxHands = 400 } = {}) => {
    let hands = 0, discards = 0, auctions = 0;
    for (let i = 0; i < 2000; i++) {
      const r = await p.evaluate(async (untilFights) => {
        const s = embers.store.getState();
        if (s.screen !== 'game' || !s.state || s.state.phase === 'ended') return 'done';
        if (s.busy) return 'busy';
        const st = s.state;
        if (st.fights_passed >= untilFights) return 'enough';
        const g = embers.game;
        if (st.phase === 'auction') {
          const i = st.offers.findIndex((o) => o && o.kind === 'page' && o.price <= st.embers - 8 && st.pages.length < 5);
          await g.act(i >= 0 ? [0x10, i] : [0x15]);
          return 'auction';
        }
        if (st.phase !== 'fight') return st.phase;
        let best = null;
        for (let m = 1; m < 1 << st.hand.length; m++) {
          let n = 0;
          for (let i = 0; i < 8; i++) if (m & (1 << i)) n++;
          if (n > 5) continue;
          const pv = g.previewMask(m);
          if (pv && (!best || pv.settlement > best.s)) best = { m, s: pv.settlement, scoring: pv.scoring };
        }
        const need = st.due - st.settled;
        if (best && best.s < need && st.hands_left === 1 && st.pending_stokes < 3 && st.embers >= st.stoke_cost + 4) {
          await g.act([3]);
          return 'stoke';
        }
        const select = (m) => {
          g.clearSelection();
          for (let i = 0; i < st.hand.length; i++) if (m & (1 << i)) g.toggleSelect(i);
        };
        if (best && best.s * st.hands_left < need && st.discards_left > 0 && st.hands_left > 1) {
          const keep = new Set(best.scoring || []);
          let dm = 0, k = 0;
          st.hand.forEach((c, i) => { if (!keep.has(c.id) && k < 4) { dm |= 1 << i; k++; } });
          if (dm) {
            select(dm);
            await g.discard();
            return 'discard';
          }
        }
        select(best ? best.m : 1);
        await g.play();
        return 'play';
      }, untilFights);
      if (r === 'done' || r === 'enough') break;
      if (r === 'busy') await p.waitForTimeout(50);
      if (r === 'play') hands++;
      if (r === 'discard') discards++;
      if (r === 'auction') auctions++;
      if (hands >= maxHands) break;
    }
    const st = await p.evaluate(() => { const s = embers.store.getState().state; return s && { phase: s.phase, fights: s.fights_passed, embers: s.embers }; });
    return { hands, discards, auctions, state: st };
  };
  /** Ends the run in progress (concede, if it has not ended) and waits for the result screen. */
  const toResult = async () => {
    const ph = await p.evaluate(() => embers.store.getState().state?.phase);
    if (ph !== 'ended') await p.evaluate(() => embers.game.concede());
    await until((s) => s.screen === 'result', 15000, 'result screen');
    return p.evaluate(() => { const r = embers.store.getState().result; return { id: r.id, status: r.status, fights: r.fights_passed, payout: r.payout, chain: r.chain ? { openTx: r.chain.openTx, closeTx: r.chain.closeTx, claimTx: r.chain.claimTx, payout: r.chain.payout } : null, duel: r.duel || null }; });
  };

  const ctxData = {};
  const step = async (name, f) => {
    const s0 = Date.now();
    let ok = true, error;
    try {
      await f();
    } catch (e) {
      ok = false;
      error = String(e.message || e).slice(0, 600);
      check(`${name}: completed`, false, error);
      await shot('fail-' + name.replace(/\W+/g, '-'));
      // Leave nothing open for the next step.
      await p.evaluate(() => embers.store.getState().set({ op: null, modal: null })).catch(() => {});
    }
    const ms = Date.now() - s0;
    steps.push({ name, ms, ok, ...(error ? { error } : {}) });
    log(`step ${name}: ${ms} ms`);
  };

  // ---------------------------------------------------------------- 1. boot
  await step('1 boot', async () => {
    await p.goto(PAGE);
    const s = await until((s) => s.screen === 'title' && s.chain !== 'unknown', 30000, 'title screen');
    await p.evaluate(() => embers.game.saveProfile({ speed: 4, lang: 'en' }));
    check('boot: title screen reached', s.screen === 'title', s.screen);
    check('boot: chainStatus is ready (simulated chain)', s.chain === 'ready', s.chain);
    check('boot: the MOCK CHAIN tag is shown', (await p.getByText('MOCK CHAIN', { exact: true }).count()) === 1, 'tag');
    check('boot: Fiber bounties is hidden without an operator URL', (await p.locator('#fiber-menu').count()) === 0 && (await btn('Fiber bounties').count()) === 0, '#fiber-menu absent');
    check('boot: Market is hidden without an operator URL', (await p.locator('#market-menu').count()) === 0, '#market-menu absent');
    check('boot: no page errors', errs.length === 0, errs.join(' | ') || 'none');
    check('boot: no non-local network requests', external.length === 0, external.join(' ') || 'none');
    await shot('1-title');
  });

  // ---------------------------------------------------------------- 2. wallet
  await step('2 wallet', async () => {
    await btn('Connect mock wallet').click();
    let s = await until((s) => s.wallet, 5000, 'connected');
    check('wallet: connect shows the mock address', /^ckt1qmock/.test(s.wallet.address) && (await btn(/ckt1qmock.*CKB/).count()) === 1, s.wallet.address);
    await btn(/ckt1qmock.*CKB/).click();
    s = await until((s) => !s.wallet, 5000, 'disconnected');
    check('wallet: disconnect', !s.wallet && (await btn('Connect mock wallet').count()) === 1, 'connect button back');
    await btn('Connect mock wallet').click();
    await until((s) => s.wallet, 5000, 'connected again');
    await p.evaluate(() => embers.game.saveProfile({ speed: 4 }));
    await btn('↺', true).click();
    s = await until((s) => !s.wallet, 5000, 'reset');
    const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('embers:mockchain') || '{}'));
    check('wallet: reset clears the mock chain (disconnected, 0 CKB, no tokens)', !s.wallet && stored.connected === false && stored.ckb === '0' && stored.tokens.every((t) => t === '0'), JSON.stringify(stored));
    await btn('Connect mock wallet').click();
    s = await until((s) => s.wallet, 5000, 'connected after reset');
    check('wallet: reconnected after reset with 0 CKB', s.wallet.ckb === '0', s.wallet.ckb);
  });

  // ---------------------------------------------------------------- 3. grant
  await step('3 starter grant', async () => {
    await btn('Start a run').click();
    await until((s) => s.screen === 'ledger', 3000, 'ledger');
    const before = await state();
    check('grant: Open on chain is disabled with low funds', await btn('Open on chain').isDisabled(), 'disabled');
    const o = await op('grant', () => btn(/starter grant/).click());
    const after = await until((s) => s.wallet && s.wallet.ckb !== before.wallet.ckb, 5000, 'balance');
    check('grant: the op finishes', o.done && /Starter grant/.test(o.title), o.title);
    check('grant: wallet CKB increases (+1000 in the mock)', ckbOf(after) - ckbOf(before) === CKB(1000), `${ckbOf(before)} → ${ckbOf(after)} CKB`);
    ctxData.afterGrant = after.wallet;
    await shot('3-grant');
  });

  // ---------------------------------------------------------------- 4. run on chain
  await step('4 run on chain', async () => {
    const before = await state();
    // newChainRun clears its own panel once the run cell is made, and starts the run.
    await btn('Open on chain').click();
    await until((s) => s.screen === 'game' || (s.op && s.op.error), 15000, 'game screen');
    let s = await until((s) => (s.op && s.op.error) || (s.screen === 'game' && s.wallet && s.wallet.openRuns === 1), 5000, 'run cell in the wallet');
    if (s.op && s.op.error) throw new Error('open: ' + s.op.error);
    check('run: opened on chain (−200 CKB, one open run cell)', s.wallet.openRuns === 1 && ckbOf(before) - ckbOf(s) === CKB(200), `${ckbOf(before)} → ${ckbOf(s)} CKB, openRuns ${s.wallet.openRuns}`);
    const chainRun = await p.evaluate(() => embers.store.getState().run.chain);
    check('run: the run carries its chain record', !!(chainRun && chainRun.openTx && chainRun.blockHash), chainRun && chainRun.openTx.slice(0, 18));
    const played = await playRun({ untilFights: 3 });
    log('played', JSON.stringify(played));
    check('run: several hands played through the game API', played.hands >= 3, `${played.hands} hands, ${played.discards} discards, ${played.auctions} auction actions → ${JSON.stringify(played.state)}`);
    await shot('4-game');
    const res = await toResult();
    ctxData.run = res;
    check('run: result screen reached', true, `${res.status}, ${res.fights}/9 fights, payout ${JSON.stringify(res.chain && res.chain.payout)}`);
    check('run: at least one fight passed', res.fights >= 1, `${res.fights} fights`);
    await shot('4-result');
    const pre = await state();
    const label = await btn(/Record/).first().innerText();
    check('run: the Record button asks for one signature', res.chain.payout ? /one signature/.test(label) : /Record on chain/.test(label), label);
    await btn(/Record/).first().click();
    s = await until((x) => x.op && (x.op.error || (x.op.done && /no signature/.test(x.op.title))), 20000, 'record and claim');
    check('run: recorded and claimed keylessly (no signature)', !s.op.error, s.op.error || s.op.title);
    await btn('Close', true).click();
    const rec = await p.evaluate(() => { const r = embers.store.getState().result; return r.chain; });
    check('run: the record has its close and claim transactions', !!rec.closeTx && (!rec.payout || !!rec.claimTx), `close ${String(rec.closeTx).slice(0, 18)} claim ${String(rec.claimTx).slice(0, 18)}`);
    check('run: the result screen shows the run recorded (no Record button left)', (await btn(/Record/).count()) === 0, 'no Record button');
    const after = await until((x) => x.wallet && x.wallet.ckb !== pre.wallet.ckb, 5000, 'wallet after claim');
    const pay = rec.payout;
    const tokDiff = after.wallet.tokens.map((t, i) => Number(BigInt(t) - BigInt(pre.wallet.tokens[i])));
    const want = [0, 0, 0, 0, 0, 0, 0];
    if (pay) want[pay.token] = Number(pay.amount);
    // The mock: close −115 CKB; a claim +315 −142; a claim of nothing returns nothing.
    const ckbWant = pay ? CKB(-115 + 315 - 142) : CKB(-115);
    check('run: wallet tokens change by the payout', JSON.stringify(tokDiff) === JSON.stringify(want), `diff ${JSON.stringify(tokDiff)}, payout ${JSON.stringify(pay)}`);
    check('run: wallet CKB and cells change as the mock models it', ckbOf(after) - ckbOf(pre) === ckbWant && after.wallet.openRuns === 0 && after.wallet.results === (pay ? 0 : 1), `${ckbOf(pre)} → ${ckbOf(after)} CKB, openRuns ${after.wallet.openRuns}, results ${after.wallet.results}`);
    await shot('4-recorded');
    await btn('Title', true).click();
    await until((x) => x.screen === 'title', 3000, 'title');
    await btn('Tapes', true).click();
    await until((x) => x.screen === 'history', 3000, 'history');
    const row = p.locator('tr').filter({ hasText: `${res.fights}/9` }).first();
    const rowText = await row.innerText();
    check('run: the tapes screen shows it as recorded', /claimed|recorded/.test(rowText) && (await row.getByRole('button', { name: 'Record' }).count()) === 0, rowText.replace(/\s+/g, ' ').slice(0, 160));
    await shot('4-history');
    await backToTitle();
  });

  // ---------------------------------------------------------------- 5. practice
  await step('5 practice run', async () => {
    await btn(/ckt1qmock.*CKB/).click(); // disconnect: practice needs no wallet
    await until((s) => !s.wallet, 5000, 'disconnected');
    const histBefore = (await state()).history;
    await btn('Start a run').click();
    await until((s) => s.screen === 'ledger', 3000, 'ledger');
    await btn('Practice', true).click();
    await btn('Begin', true).click();
    await until((s) => s.screen === 'game', 5000, 'game');
    const chainRun = await p.evaluate(() => embers.store.getState().run.chain || null);
    const played = await playRun({ maxHands: 3 });
    const res = await toResult();
    check('practice: played without a wallet and off chain', chainRun === null && !res.chain && played.hands >= 1, `${played.hands} hands`);
    check('practice: result screen reached', (await p.getByText(/^Practice:/).count()) === 1, `${res.status}, ${res.fights}/9`);
    const s = await state();
    check('practice: the tape is added to the history', s.history === histBefore + 1, `${histBefore} → ${s.history}`);
    await shot('5-practice');
    await btn('Title', true).click();
    await until((x) => x.screen === 'title', 3000, 'title');
    await btn('Connect mock wallet').click();
    await until((s) => s.wallet, 5000, 'reconnected');
  });

  // ---------------------------------------------------------------- 6. screens
  await step('6 secondary screens', async () => {
    const errs0 = errs.length;
    const visit = async (menu, screen, back = 'Back') => {
      await btn(menu, true).click();
      await until((s) => s.screen === screen, 3000, screen);
      await p.waitForTimeout(150);
      const failed = await p.getByText('This screen failed').count();
      await btn(back, true).click();
      const s = await until((s) => s.screen === 'title', 3000, 'title from ' + screen);
      check(`screens: ${screen} opens and closes`, !failed && s.screen === 'title', failed ? 'screen boundary caught an error' : 'ok');
    };
    await visit('Start a run', 'ledger');
    await visit('How to play', 'codex');
    await visit('How it works', 'logic');
    await visit('Tapes', 'history');
    await visit('Settings', 'settings');
    await visit('Duels', 'duel');
    check('screens: Fiber screen is hidden (no operator URL)', (await btn('Fiber bounties').count()) === 0, 'no entry on the title');
    check('screens: no page errors while visiting', errs.length === errs0, errs.slice(errs0).join(' | ') || 'none');
  });

  // ---------------------------------------------------------------- 7. market
  await step('7 market', async () => {
    const hidden = (await p.locator('#market-menu').count()) === 0;
    check('market: the Market entry is hidden without an operator URL', hidden, '#market-menu absent');
    skip('market: list / own listing / withdraw', 'not supported in mock mode: the market lives on the operator\'s board (fiber.ts, VITE_OPERATOR_URL) and builds real L1 offer cells; mock.ts has no market model and the Title hides the entry without an operator');
  });

  // ---------------------------------------------------------------- 8. duels
  await step('8 duels', async () => {
    const shards = Number((await state()).wallet.tokens[6]);
    if (shards < 1) return skip('duels: offer / withdraw / play', `the mock wallet holds ${shards} Ash shards; an offer stakes one (the run in step 4 paid none with SEED=${SEED})`);
    await btn('Duels', true).click();
    await until((s) => s.screen === 'duel', 3000, 'duel');
    await p.waitForFunction(() => embers.store.getState().duels !== null && !embers.store.getState().duelsLoading);
    check('duels: the mock rival\'s challenge is listed', (await p.getByText('Open challenges').count()) === 1 && (await btn(/Not enough|Accept and play/).count()) >= 1, 'open challenge row');
    let s0 = await state();
    await op('offer', () => btn('Offer (one signature)').click());
    let s = await until((x) => x.wallet.tokens[6] !== s0.wallet.tokens[6], 3000, 'stake taken');
    check('duels: offer stakes one shard and shows in My duels', Number(s0.wallet.tokens[6]) - Number(s.wallet.tokens[6]) === 1 && (await p.getByText('waiting for a taker').count()) === 1, `shards ${s0.wallet.tokens[6]} → ${s.wallet.tokens[6]}`);
    await op('withdraw', () => btn('Withdraw', true).click());
    s = await until((x) => x.wallet.tokens[6] === s0.wallet.tokens[6], 3000, 'stake back');
    check('duels: withdraw returns the stake and removes the offer', (await p.getByText('waiting for a taker').count()) === 0, `shards back to ${s.wallet.tokens[6]}`);
    await op('offer 2', () => btn('Offer (one signature)').click());
    await p.waitForTimeout(4300); // the mock rival takes an offer 4 s after it is made
    await btn('Refresh', true).click();
    await btn('Play', true).waitFor({ timeout: 5000 });
    check('duels: the mock rival accepts the offer', true, 'Play shown');
    await btn('Play', true).click();
    await until((x) => x.screen === 'game', 10000, 'duel game');
    const played = await playRun({ maxHands: 2 });
    const res = await toResult();
    check('duels: the duel run reaches the result screen', !!res.duel, `${played.hands} hands, ${res.status}`);
    await op('commit', () => btn('Commit', true).click());
    await btn('Open Duels', true).click();
    await until((x) => x.screen === 'duel', 3000, 'duel');
    await btn('Reveal', true).waitFor({ timeout: 5000 });
    await op('reveal', () => btn('Reveal', true).click());
    const settle = btn(/I won: collect|Settle \(they won\)|Tie: take back/);
    await settle.waitFor({ timeout: 5000 });
    const settleText = await settle.innerText();
    s0 = await state();
    await op('settle', () => settle.click());
    s = await until((x) => x.wallet.ckb !== s0.wallet.ckb, 3000, 'settled');
    check('duels: settled and the match leaves My duels', (await p.getByText('None yet.').count()) === 1, `${settleText}; shards ${s0.wallet.tokens[6]} → ${s.wallet.tokens[6]}, ${ckbOf(s0)} → ${ckbOf(s)} CKB`);
    await shot('8-duels');
    await backToTitle();
  });

  // ---------------------------------------------------------------- 9. reload
  await step('9 reload', async () => {
    const before = await p.evaluate(() => { const s = embers.store.getState(); return { history: s.history.map((h) => ({ id: h.id, closeTx: h.chain && h.chain.closeTx, claimTx: h.chain && h.chain.claimTx })), profile: { lang: s.profile.lang, speed: s.profile.speed }, wallet: s.wallet && s.wallet.tokens.map(String) }; });
    await p.reload();
    await until((s) => s.screen === 'title' && s.chain === 'ready' && s.wallet, 30000, 'title after reload');
    const after = await p.evaluate(() => { const s = embers.store.getState(); return { history: s.history.map((h) => ({ id: h.id, closeTx: h.chain && h.chain.closeTx, claimTx: h.chain && h.chain.claimTx })), profile: { lang: s.profile.lang, speed: s.profile.speed }, wallet: s.wallet && s.wallet.tokens.map(String) }; });
    check('reload: the history is kept (IndexedDB)', JSON.stringify(after.history) === JSON.stringify(before.history) && after.history.length >= 2, `${after.history.length} tapes`);
    check('reload: the profile is kept', after.profile.lang === 'en' && after.profile.speed === 4, JSON.stringify(after.profile));
    const run = ctxData.run && after.history.find((h) => h.id === ctxData.run.id);
    check('reload: the on-chain run record survives with its close and claim', !!(run && run.closeTx), run ? `close ${String(run.closeTx).slice(0, 18)} claim ${String(run.claimTx).slice(0, 18)}` : 'missing');
    check('reload: the mock wallet is kept (localStorage)', JSON.stringify(after.wallet) === JSON.stringify(before.wallet), JSON.stringify(after.wallet));
    await btn('Tapes', true).click();
    await until((x) => x.screen === 'history', 3000, 'history');
    const rows = await p.locator('tr').count();
    check('reload: the tapes screen lists them', rows === after.history.length, `${rows} rows`);
    await backToTitle();
  });

  check('no page errors in the whole run', errs.length === 0, errs.join(' | ') || 'none');
  check('no console errors in the whole run', consoleErrs.length === 0, consoleErrs.join(' | ') || 'none');
  check('no non-local network requests in the whole run', external.length === 0, external.length ? `${external.length}: ${[...new Set(external)].slice(0, 5).join(' ')}` : 'none');

  const wallMs = Date.now() - t0;
  const report = {
    network: 'none (simulated chain)',
    page: PAGE,
    seed: SEED,
    wallMs,
    steps,
    skipped,
    externalRequests: external,
    pageErrors: errs,
    consoleErrors: consoleErrs,
    checks,
    passed: checks.filter((c) => c.ok).length,
    failed: checks.filter((c) => !c.ok).length,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  log(`${report.passed}/${checks.length} checks passed, ${skipped.length} skipped, ${(wallMs / 1000).toFixed(1)} s → ${REPORT}`);
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.stack || e.message); process.exit(1); });
