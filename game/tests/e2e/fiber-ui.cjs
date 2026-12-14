// Browser end-to-end for Fiber bounties on the CKB testnet, through the real game page:
// play a run on chain, record it, collect its bounty, and follow the bounty to the end.
//
//   SCENARIO=B       no Fiber node: the LSP locks the bounty on L1, the player claims it (no signature)
//   SCENARIO=A       the player's Fiber node is reachable: the LSP forwards it over their channel
//   SCENARIO=refund  nobody claims (run scripts/fiber/env.mts with CLAIM_EXPIRY_SECONDS=150): it returns
//
// Needs scripts/fiber/env.mts running, and the test build served:
//   npm run build:test && npx vite preview --outDir dist-test --port 4174
//   SCENARIO=B TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 HTTPS_PROXY=… node tests/e2e/fiber-ui.cjs
// VIDEO_DIR=… records the page. DEMO=1 adds captions and a live balance readout over it, slows down
// at the key moments, and writes the caption timeline (for scripts/fiber/stitch.mjs) next to the video.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SCENARIO = process.env.SCENARIO || 'B';
const OPERATOR = process.env.OPERATOR_URL || 'http://127.0.0.1:18400';
const RELAY = process.env.RPC_RELAY || 'http://127.0.0.1:18114/';
const PLAYER_NODE = process.env.PLAYER_NODE || 'http://127.0.0.1:18247';
const LSP_NODE = process.env.LSP_NODE || 'http://127.0.0.1:18237';
const OPERATOR_NODE = process.env.OPERATOR_NODE || 'http://127.0.0.1:18227';
const PAGE = process.env.PAGE_URL || 'http://localhost:4174/';
const dir = process.env.SHOTS_DIR || `e2e-shots/fiber-${SCENARIO}/`;
const REPORT = process.env.REPORT || path.join(__dirname, `../../../reports/fiber-bounty-${SCENARIO}.json`);
const EXPLORER = 'https://testnet.explorer.nervos.org/transaction/';
fs.mkdirSync(dir, { recursive: true });
const key = fs.readFileSync(process.env.TESTNET_KEY_FILE, 'utf8').trim();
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
// The channels a bounty moves through: the ones funded in the operator's coin, or the plain CKB ones.
let COIN_ARGS = null;
const channelWith = async (nodeUrl, peer) => {
  const { channels } = await rpc(nodeUrl, 'list_channels', [{ pubkey: peer }]);
  return channels
    .filter((c) => /READY/i.test(c.state.state_name) && (c.funding_udt_type_script ? c.funding_udt_type_script.args : null) === COIN_ARGS)
    .reduce((n, c) => n + BigInt(c.local_balance), 0n);
};
const ckb = (n) => (Number(n) / 1e8).toFixed(4);

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const ctx = await b.newContext({
    viewport: { width: 1280, height: 720 },
    ...(process.env.VIDEO_DIR ? { recordVideo: { dir: process.env.VIDEO_DIR, size: { width: 1280, height: 720 } } } : {}),
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  // What the page tells the player (toasts) and warns about: shown in the log, so a stalled step says why.
  p.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && log('console', m.type(), m.text().slice(0, 300)));
  await p.exposeFunction('__toast', (kind, text) => log('toast', kind, String(text).slice(0, 300)));
  await p.addInitScript(() => {
    const t = setInterval(() => {
      if (!window.embers) return;
      clearInterval(t);
      const seen = new Set();
      embers.store.subscribe((s) => { const x = s.toast; if (x && !seen.has(x.id)) { seen.add(x.id); window.__toast(x.kind, x.text); } });
    }, 200);
  });
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); });
  const shot = (n) => p.screenshot({ path: dir + n + '.png' });
  const state = () => p.evaluate(() => { const s = embers.store.getState(); return { screen: s.screen, chainStatus: s.chainStatus, wallet: s.wallet && { address: s.wallet.address, lockHash: s.wallet.lockHash, openRuns: s.wallet.openRuns.length, tokens: s.wallet.tokens.map(String) }, op: s.op && { title: s.op.title, error: s.op.error, done: s.op.done }, fiber: { state: s.fiber.state, receiverId: s.fiber.receiverId, node: s.fiber.node, error: s.fiber.error, bounties: s.fiber.bounties.map((x) => ({ ...x, amount: String(x.amount), net: x.net === undefined ? undefined : String(x.net) })) } }; });
  const waitFor = async (pred, ms, label) => { const s0 = Date.now(); while (Date.now() - s0 < ms) { const s = await state(); if (pred(s)) return s; await p.waitForTimeout(1500); } throw new Error('timeout: ' + label + ' ' + JSON.stringify(await state())); };

  // Demo mode: captions and a readout drawn over the page by this script (not part of the game).
  const DEMO = process.env.DEMO === '1';
  const v0 = Date.now();
  const marks = [];
  const caption = async (zh, en, speed = 1) => {
    marks.push({ t: (Date.now() - v0) / 1000, speed, zh, en });
    if (!DEMO) return;
    await p.evaluate(([zh, en]) => {
      let el = document.getElementById('demo-caption');
      if (!el) {
        el = document.createElement('div');
        el.id = 'demo-caption';
        el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(10,8,6,.88);color:#f3e6cf;font:20px/1.35 system-ui,sans-serif;padding:10px 18px;border-top:2px solid #e6a34e;pointer-events:none';
        document.body.appendChild(el);
      }
      el.innerHTML = '';
      const a = document.createElement('div'); a.textContent = zh; a.style.fontWeight = '600';
      const b = document.createElement('div'); b.textContent = en; b.style.cssText = 'font-size:15px;color:#c9bca6';
      el.append(a, b);
    }, [zh, en]).catch(() => {});
  };
  const hold = (ms) => (DEMO ? p.waitForTimeout(ms) : Promise.resolve());
  let readoutTimer;
  const readout = async (lspPk, playerLockHash) => {
    if (!DEMO) return;
    const tick = async () => {
      try {
        const op = await channelWith(OPERATOR_NODE, lspPk);
        const { channels } = await rpc(OPERATOR_NODE, 'list_channels', [{ pubkey: lspPk }]);
        const inflight = channels.flatMap((c) => c.pending_tlcs || []).reduce((n, t) => n + BigInt(t.amount), 0n);
                const pl = await channelWith(PLAYER_NODE, lspPk);
        const l1 = await p.evaluate(async () => { const s = embers.chain.getSigner(); if (!s) return null; return String(await s.getBalance()); });
        const coinL1 = info.coin ? await p.evaluate(async (coin) => { const s = embers.chain.getSigner(); if (!s) return null; const lock = (await s.getRecommendedAddressObj()).script; let n = 0n; for await (const c of s.client.findCellsOnChain({ script: lock, scriptType: 'lock', scriptSearchMode: 'exact', filter: { script: coin.script } })) n += BigInt('0x' + c.outputData.slice(2, 34).match(/../g).reverse().join('')); return String(n); }, info.coin) : null;
        const text = `运营方 → LSP 通道：运营方侧 ${ckb(op)} ${UNIT}${inflight ? `（在途 ${ckb(inflight)}）` : ''}　·　LSP → 玩家节点：玩家侧 ${ckb(pl)} ${UNIT}　·　玩家 L1：${info.coin ? `${ckb(BigInt(coinL1 || 0))} ${UNIT} / ` : ''}${l1 ? ckb(BigInt(l1)) : '—'} CKB`;
        await p.evaluate((t) => {
          let el = document.getElementById('demo-readout');
          if (!el) {
            el = document.createElement('div');
            el.id = 'demo-readout';
            el.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99999;background:rgba(10,8,6,.8);color:#e6a34e;font:14px/1.4 ui-monospace,monospace;padding:4px 12px;pointer-events:none';
            document.body.appendChild(el);
          }
          el.textContent = t;
        }, text);
      } catch {}
    };
    await tick();
    readoutTimer = setInterval(() => void tick(), 2500);
  };

  const info = await (await fetch(OPERATOR + '/api/info')).json();
  const operatorNode = info.operatorNode;
  const UNIT = info.coin ? info.coin.name : 'CKB';
  COIN_ARGS = info.coin ? info.coin.script.args : null;
  const lspNode = (await rpc(LSP_NODE, 'node_info', [])).pubkey;
  const playerNode = (await rpc(PLAYER_NODE, 'node_info', [])).pubkey;
  const before = { operator: await channelWith(OPERATOR_NODE, lspNode), player: await channelWith(PLAYER_NODE, lspNode) };
  log('channels before', JSON.stringify({ operatorToLsp: ckb(before.operator), playerFromLsp: ckb(before.player) }));

  await p.goto(`${PAGE}?operator=${encodeURIComponent(OPERATOR)}&rpc=${encodeURIComponent(RELAY)}`);
  await waitFor((s) => s.screen === 'title' && s.chainStatus !== 'unknown', 30000, 'boot');
  await p.evaluate((node) => embers.game.saveProfile({ speed: 4, lang: 'zh', fiberNode: node }), SCENARIO === 'A' ? PLAYER_NODE : undefined);
  await p.evaluate((k) => embers.chain.useKey(k), key);
  const w = (await waitFor((s) => s.wallet, 60000, 'wallet')).wallet;
  log('wallet', w.address);
  await readout(lspNode);
  const intro = {
    B: ['场景 B：玩家没有 Fiber 节点。赏金经 LSP 锁到 L1 上，玩家不用签名、不用 CKB 就能领。', 'Scenario B: the player has no Fiber node. The bounty is locked on L1 by the LSP; claiming needs no signature and no CKB.'],
    A: ['场景 A：玩家有自己的 Fiber 节点，与 LSP 有通道。赏金经 LSP 直接转进玩家的通道。', 'Scenario A: the player runs a Fiber node with a channel to the LSP. The bounty is forwarded into that channel.'],
    refund: ['场景 C：没人领取。claim Cell 过期后由 LSP 收回，付款原路退回运营方。（演示把领取期限缩短到 150 秒）', 'Scenario C: nobody claims. The LSP takes the expired claim cell back and the payment returns to the operator. (Claim window shortened to 150 s for this demo.)'],
  }[SCENARIO];
  await caption(intro[0], intro[1]);
  await hold(6000);
  await shot('01-title');

  // Register with the LSP from the Fiber screen (one signature).
  await caption('第一步：在「Fiber 赏金」页登记收款。钱包签名一次，页面据此推导出一批支付哈希交给 LSP，原像只留在玩家这里。', 'Step 1: register on the Fiber page. One wallet signature; the page derives payment hashes for the LSP and keeps the preimages.');
  await p.locator('#fiber-menu').click();
  const reg = await waitFor((s) => s.fiber.state === 'ready' || s.fiber.state === 'error', 60000, 'register');
  check('the page registered this wallet with the LSP', reg.fiber.state === 'ready', `receiver ${reg.fiber.receiverId}${reg.fiber.node ? `, with node ${reg.fiber.node.slice(0, 16)}…` : ', no node'}${reg.fiber.error ? ' ' + reg.fiber.error : ''}`);
  if (SCENARIO === 'A') check('the registration names the player\'s own node', reg.fiber.node === playerNode, reg.fiber.node);
  await p.waitForTimeout(1500);
  await hold(5000);
  await shot('02-fiber-registered');
  const known = new Set(reg.fiber.bounties.map((x) => x.paymentHash));

  // A run on chain, played by a simple bot through the page's own controller.
  await p.evaluate(() => embers.store.getState().go('title'));
  await p.waitForTimeout(500);
  await caption('第二步：链上开局。种子来自区块哈希，要等区块确认。（加速）', 'Step 2: open a run on chain; its seed comes from the block, so we wait for confirmations. (sped up)', 12);
  await p.locator('button.menu').filter({ hasText: '开始一局' }).click();
  await p.waitForTimeout(1500);
  const wl = (await state()).wallet;
  if (wl.openRuns > 0) {
    await p.locator('button').filter({ hasText: '继续' }).first().click();
    await waitFor((s) => s.screen === 'game', 120000, 'resume');
  } else {
    await p.locator('button').filter({ hasText: '链上开局' }).click();
    const s2 = await waitFor((s) => s.screen === 'game' || (s.op && s.op.error), 900000, 'open');
    if (s2.op && s2.op.error) throw new Error('open failed: ' + s2.op.error);
  }
  await shot('03-game');
  await caption('机器人代打一局，游戏完全在浏览器里运行。（加速）', 'A bot plays the run; the game runs entirely in the browser. (sped up)', 8);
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
  await caption('结算页：这一局应得的账本卡或碎片照旧在 L1 铸出。', 'Result: the Ledger card or shards this run earns are still minted on L1, as before.');
  await hold(4000);
  await shot('04-result');
  await caption('第三步：把结果记上链。embers-run 在链上重放磁带，铸币 lock 铸出奖励。（加速）', 'Step 3: record the result. embers-run replays the tape on chain; the mint lock mints the reward. (sped up)', 10);

  // Record (and claim the card or shards on L1), as before.
  await p.locator('.panel button.orange').first().click();
  const done = await waitFor((s) => s.op && (s.op.error || (s.op.done && (s.op.title.includes('领取') || !rec.payout))), 1800000, 'record/claim');
  if (done.op.error) throw new Error('record failed: ' + done.op.error);
  await p.waitForTimeout(1500);
  await p.evaluate(() => embers.store.getState().set({ op: null }));
  const closeTx = await p.evaluate(() => embers.store.getState().result.chain.closeTx);
  check('the run is recorded on chain (embers-run replayed its tape)', !!closeTx, EXPLORER + closeTx);
  await p.waitForTimeout(1000);
  await caption('结果上链后，结算页多了一个按钮：通过 Fiber 领取赏金。', 'Once the result is on chain, the result screen offers the Fiber bounty.');
  await hold(5000);
  await shot('05-recorded');
  await caption('第四步：运营方服务在链上核对结果和玩家身份，然后用运营方的 Fiber 节点付款，锁在玩家登记的一个哈希上。', 'Step 4: the operator checks the result and the player on chain, then pays from its Fiber node, locked by one of the player\'s hashes.');

  // Collect the bounty over Fiber.
  await p.locator('button.gold').filter({ hasText: 'Fiber' }).click();
  const sent = await p.waitForFunction(() => embers.store.getState().result.chain.bounty, null, { timeout: 300000 }).then((h) => h.jsonValue());
  check('the operator paid the bounty over Fiber', /^0x[0-9a-f]{64}$/.test(sent.paymentHash), `${ckb(sent.amount)} ${UNIT}, payment ${sent.paymentHash}`);
  // The payment hash is one the close transaction committed to (witness 0's output_type: tag ‖ sha256(token) ‖ 8 hashes),
  // not one the LSP chose.
  {
    const got = await rpc('https://testnet.ckb.dev/', 'get_transaction', [closeTx]);
    const w = Buffer.from(got.transaction.witnesses[0].slice(2), 'hex');
    const off = (i) => w.readUInt32LE(4 + 4 * i);
    const field = w.subarray(off(2), w.readUInt32LE(0)); // WitnessArgs { lock, input_type, output_type }: the last field
    const out = field.length ? field.subarray(4, 4 + field.readUInt32LE(0)) : Buffer.alloc(0);
    const tag = out.subarray(0, 16).toString('utf8');
    const hashes = [];
    for (let i = 0; i < 8; i++) hashes.push('0x' + out.subarray(48 + 32 * i, 80 + 32 * i).toString('hex'));
    check('the bounty is paid on a payment hash the close committed to (not one the LSP chose)', tag === 'embers-bounty/v2' && out.length === 16 + 32 * 9 && hashes.includes(sent.paymentHash), `${tag}; hash #${hashes.indexOf(sent.paymentHash)} of ${hashes.length}`);
  }
  await p.waitForTimeout(2000);
  await hold(4000);
  await shot('06-bounty-sent');
  const hash = sent.paymentHash;
  const bounty = (s) => s.fiber.bounties.find((x) => x.paymentHash === hash);

  await p.evaluate(() => embers.store.getState().go('fiber'));
  const seen = [];
  const follow = (until, ms) => waitFor((s) => {
    const x = bounty(s);
    if (x && seen[seen.length - 1] !== x.status + (x.path ? '/' + x.path : '')) { seen.push(x.status + (x.path ? '/' + x.path : '')); log('bounty', seen[seen.length - 1]); }
    return x && until.includes(x.status);
  }, ms, until.join('|'));

  const report = { scenario: SCENARIO, network: 'ckb-testnet', unit: UNIT, wallet: w.address, run: rec, closeTx: EXPLORER + closeTx, payment: hash, amount: sent.amount };
  if (SCENARIO === 'A') {
    await caption('LSP 扣住付款，看到玩家节点在线：页面让玩家节点用同一个哈希开发票，LSP 经通道转过去。', 'The LSP holds the payment; the player\'s node is online, so the page has it invoice the same hash and the LSP forwards over the channel.');
    const fin = bounty(await follow(['arrived', 'ready', 'returned', 'error'], 600000));
    await caption('几秒内到账，进了玩家的 Fiber 通道（顶部读数）。原像沿通道回到 LSP，再回到运营方，付款完成。', 'Arrived in seconds, in the player\'s Fiber channel (see the readout). The preimage flows back through the LSP to the operator: payment complete.');
    await hold(8000);
    await shot('07-arrived');
    check('the bounty arrived over the player\'s channel (path A)', fin.status === 'arrived' && fin.path === 'A', `${fin.status} via path ${fin.path}`);
    await p.waitForTimeout(3000);
    const after = await channelWith(PLAYER_NODE, lspNode);
    check('the player\'s channel balance grew by the bounty less the LSP fee', after - before.player === BigInt(fin.net), `${ckb(before.player)} → ${ckb(after)} ${UNIT} (+${ckb(after - before.player)})`);
    report.playerChannel = { before: ckb(before.player), after: ckb(after) };
  } else if (SCENARIO === 'B') {
    await caption('LSP 扣住付款；玩家没有节点，于是 LSP 把赏金锁进 L1 上的 claim Cell，等几个区块确认。（加速）', 'The LSP holds the payment; with no player node, it locks the bounty in an L1 claim cell and waits for confirmations. (sped up)', 8);
    const ready = bounty(await follow(['ready', 'returned', 'error', 'arrived'], 900000));
    await caption('待领取：页面从链上核对过这个 claim Cell，它只能付给玩家自己的地址。', 'Ready: the page checked the claim cell on chain; it can only pay the player\'s own address.');
    await hold(6000);
    await shot('07-ready');
    check('the bounty waits on L1 in a claim cell (path B)', ready.status === 'ready' && ready.path === 'B', `${ready.status}; cell ${ready.tx}; ${ready.left} s to claim`);
    report.claimCell = EXPLORER + ready.tx;
    await caption('点「领取」：交易只花这个 claim Cell，手续费从它自己出，不需要签名。（加速）', 'Claim: the transaction spends only the claim cell and pays its own fee; no signature. (sped up)', 6);
    await p.locator(`.bounty[data-hash="${hash}"] button.claim`).click();
    const fin = bounty(await follow(['arrived', 'returned', 'error'], 600000));
    await p.waitForTimeout(2000);
    await caption('到账：赏金进了玩家的 L1 地址（顶部读数）。领取交易公开了原像，LSP 读到后向运营方结算。', 'Arrived in the player\'s L1 address (see the readout). The claim revealed the preimage; the LSP read it and settled with the operator.');
    await hold(8000);
    await shot('08-arrived');
    check('claiming lands the bounty in the player\'s L1 address', fin.status === 'arrived' && fin.path === 'B', `${fin.status}, claim ${fin.tx}`);
    const tx = await rpc(RELAY, 'get_transaction', [fin.tx]);
    const t = tx.transaction;
    const coinOut = info.coin && t.outputs[0].type ? BigInt('0x' + t.outputs_data[0].slice(2, 34).match(/../g).reverse().join('')) : null;
    check('the claim spends only the claim cell: no signature, no CKB of the player\'s own', t.inputs.length === 1 && (!info.coin || (t.outputs[0].type && t.outputs[0].type.args === COIN_ARGS)), `${t.inputs.length} input; output 0: ${ckb(BigInt(t.outputs[0].capacity))} CKB${coinOut !== null ? ` holding ${ckb(coinOut)} ${UNIT}` : ''}${t.outputs[1] ? `; ${ckb(BigInt(t.outputs[1].capacity))} CKB back to the LSP` : ''}`);
    report.claimOutput = coinOut !== null ? `${ckb(coinOut)} ${UNIT} in a ${ckb(BigInt(t.outputs[0].capacity))} CKB cell` : `${ckb(BigInt(t.outputs[0].capacity))} CKB`;
    report.claim = EXPLORER + fin.tx;
  } else {
    await caption('玩家没有领取。离期限太近时，页面也不会再去领，避免和退回抢跑。（加速）', 'The player does not claim. Close to expiry the page will not try either, so it never races the refund. (sped up)', 20);
    const fin = bounty(await follow(['returned'], 1800000));
    await caption('已退回：LSP 收回过期的 claim Cell，取消扣住的付款，运营方通道余额恢复原值（顶部读数）。', 'Returned: the LSP took the expired claim cell back and cancelled the held payment; the operator\'s channel balance is restored (see the readout).');
    await hold(8000);
    await shot('07-returned');
    check('unclaimed, the bounty went back (claim cell refunded, payment cancelled)', fin.status === 'returned', seen.join(' → '));
  }

  // The operator's side of the payment.
  let final = await rpc(OPERATOR_NODE, 'get_payment', [{ payment_hash: hash }]);
  for (let i = 0; i < 60 && final.status !== 'Success' && final.status !== 'Failed'; i++) { await p.waitForTimeout(3000); final = await rpc(OPERATOR_NODE, 'get_payment', [{ payment_hash: hash }]); }
  const after = await channelWith(OPERATOR_NODE, lspNode);
  if (SCENARIO === 'refund') {
    check('the operator\'s payment failed cleanly and its channel balance is back', final.status === 'Failed' && after === before.operator, `${final.status}; ${ckb(before.operator)} → ${ckb(after)} ${UNIT}`);
  } else {
    check('the operator\'s payment completed (the preimage reached it)', final.status === 'Success', `${final.status}; operator channel ${ckb(before.operator)} → ${ckb(after)} ${UNIT}`);
  }
  report.operatorPayment = final.status;
  report.timeline = seen;
  check('no script errors on the page', errs.length === 0, errs.slice(0, 5).join(' | ') || 'none');
  report.checks = checks;
  report.passed = checks.filter((c) => c.ok).length;
  report.failed = checks.filter((c) => !c.ok).length;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');
  clearInterval(readoutTimer);
  marks.push({ t: (Date.now() - v0) / 1000, speed: 1, end: true });
  log(`${report.passed}/${checks.length} checks passed → ${REPORT}`);
  const video = p.video();
  await ctx.close();
  if (video) {
    const out = path.join(process.env.VIDEO_DIR, `fiber-${SCENARIO}`);
    fs.renameSync(await video.path(), out + '.webm');
    fs.writeFileSync(out + '.marks.json', JSON.stringify(marks, null, 2));
    log('video', out + '.webm');
  }
  await b.close();
  process.exit(report.failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
