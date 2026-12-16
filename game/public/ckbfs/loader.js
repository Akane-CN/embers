// The CKBFS loader: reads the site index from CKB, then the files the hall needs, a transaction at a
// time, and enters the game. The service worker serves everything else from chain as the game asks.
(function () {
  "use strict";
  const { Site, readIndex, latestIndex } = window.EmbersCKBFS;
  const $ = (id) => document.getElementById(id);
  const EXPLORER = "https://testnet.explorer.nervos.org/transaction/";
  const CACHE = "embers-ckbfs-v2";
  const params = new URLSearchParams(location.search);

  // ---- words: the game's own language choice first, then the browser's ----
  let lang = "en";
  try { lang = JSON.parse(localStorage.getItem("embers.offline.lang")) || ""; } catch {}
  if (!["zh", "en", "ja"].includes(lang)) {
    const n = (navigator.language || "en").toLowerCase();
    lang = n.startsWith("zh") ? "zh" : n.startsWith("ja") ? "ja" : "en";
  }
  const W = {
    zh: {
      title: "EMBERS · 从链上燃起", glyph: "余烬", sub: "EMBERS", go: "入局", hosted: "GitHub Pages 上的常规版本", docs: "原理说明", facts: "校验详情",
      lead: "这个页面不含游戏本体。游戏的每一个文件都存在 CKB 测试网上，一笔一笔读出、校验后在你的浏览器里运行。",
      find: "正在 CKB 上寻找余烬的索引…", index: (n, mb, b) => `索引在区块 #${b}：${n} 个文件、${mb} MB，全部在链上`,
      read: "从区块里拾起余火", ready: "余火已燃起", enter: "正在入局…", again: "再试一次",
      count: (a, b, x, y) => `${a} / ${b} 笔交易 · ${x} / ${y} MB`, cached: "上次读过的余火还在：直接入局",
      lines: ["守窗人点亮第一盏灯", "契页从区块深处浮起", "每一个字节都对过 sha256", "灰烬里还有火", "不经服务器，只经链"],
      nosw: "这个浏览器不支持 Service Worker 或 DecompressionStream。",
    },
    en: {
      title: "EMBERS · kindled from chain", glyph: "Embers", sub: "ON CKB", go: "Enter", hosted: "The usual copy on GitHub Pages", docs: "How this works", facts: "Checks",
      lead: "This page holds no game. Every file of the game lives on CKB testnet; it is read a transaction at a time, checked, and run in your browser.",
      find: "Looking for the Embers index on CKB…", index: (n, mb, b) => `Index in block #${b}: ${n} files, ${mb} MB, all on chain`,
      read: "Gathering embers from the blocks", ready: "The embers are lit", enter: "Entering…", again: "Try again",
      count: (a, b, x, y) => `${a} / ${b} transactions · ${x} / ${y} MB`, cached: "Embers from last time are still warm: entering",
      lines: ["The Warden lights the first lamp", "Pages rise from deep in the blocks", "Every byte checked against its sha256", "There is still fire in the ash", "No server, only the chain"],
      nosw: "This browser lacks service workers or DecompressionStream.",
    },
    ja: {
      title: "EMBERS · 鎖から灯す", glyph: "余燼", sub: "EMBERS", go: "入場", hosted: "GitHub Pages の通常版", docs: "仕組み", facts: "検証の詳細",
      lead: "このページにゲーム本体はありません。ゲームのすべてのファイルは CKB テストネット上にあり、一件ずつ読み出して検証し、ブラウザで動かします。",
      find: "CKB 上で余燼の索引を探しています…", index: (n, mb, b) => `索引はブロック #${b}：${n} ファイル、${mb} MB、すべてチェーン上`,
      read: "ブロックから余火を拾い集めています", ready: "余火が灯りました", enter: "入場しています…", again: "もう一度",
      count: (a, b, x, y) => `${a} / ${b} トランザクション · ${x} / ${y} MB`, cached: "前回の余火がまだ温かい：そのまま入場",
      lines: ["守窓人が最初の灯をともす", "契頁がブロックの奥から浮かぶ", "すべてのバイトを sha256 で照合", "灰の中にまだ火がある", "サーバーを通さず、チェーンだけ"],
      nosw: "このブラウザは Service Worker か DecompressionStream に対応していません。",
    },
  }[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : lang;
  document.title = W.title;
  $("glyph").textContent = W.glyph;
  if (lang === "en") $("glyph").classList.add("latin");
  $("sub").textContent = W.sub;
  $("go").textContent = W.go;
  $("hosted").textContent = W.hosted;
  $("docs").textContent = W.docs;
  if (lang !== "zh") $("docs").href = "https://github.com/Akane-CN/embers/blob/main/docs/CKBFS.md";
  $("factsum").textContent = W.facts;
  $("lead").textContent = W.lead;

  // ---- the sky: embers rising, and a burst wherever a transaction lands ----
  const sky = $("sky"), g = sky.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dpr = 1, wide = 0, high = 0, progress = 0, shown = 0, flare = 0;
  const motes = [];
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    wide = innerWidth; high = innerHeight;
    sky.width = wide * dpr; sky.height = high * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener("resize", size);
  size();
  const mote = (x, y, burst) => {
    const a = burst ? Math.random() * Math.PI * 2 : -Math.PI / 2 + (Math.random() - 0.5) * 0.7;
    const v = burst ? 1.2 + Math.random() * 3.2 : 0.25 + Math.random() * 0.7;
    motes.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: burst ? 0.8 + Math.random() * 1.8 : 0.6 + Math.random() * 2.2, life: 1, fade: burst ? 0.012 + Math.random() * 0.02 : 0.0025 + Math.random() * 0.004, hue: 22 + Math.random() * 22, wob: Math.random() * 6.28 });
  };
  const ringAt = () => {
    const r = document.querySelector(".ring").getBoundingClientRect();
    const a = -Math.PI / 2 + shown * Math.PI * 2;
    const rad = (r.width / 2) * (112 / 150);
    return [r.left + r.width / 2 + Math.cos(a) * rad, r.top + r.height / 2 + Math.sin(a) * rad, r];
  };
  function burst(n = 26) {
    const [x, y] = ringAt();
    for (let i = 0; i < n; i++) mote(x, y, true);
  }
  function frame() {
    shown += (progress - shown) * 0.08;
    const arc = $("arc"), head = $("head");
    arc.setAttribute("stroke-dashoffset", String(703.7 * (1 - shown)));
    const a = -Math.PI / 2 + shown * Math.PI * 2;
    head.setAttribute("cx", String(Math.cos(a) * 112));
    head.setAttribute("cy", String(Math.sin(a) * 112));
    head.setAttribute("opacity", shown > 0.004 && shown < 0.999 ? "1" : "0");
    $("pct").textContent = Math.round(shown * 100) + "%";
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#07060b";
    g.fillRect(0, 0, wide, high);
    const glow = g.createRadialGradient(wide / 2, high * 0.42, 0, wide / 2, high * 0.42, Math.max(wide, high) * 0.6);
    glow.addColorStop(0, `rgba(120,52,18,${0.22 + flare * 0.5})`);
    glow.addColorStop(1, "rgba(7,6,11,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, wide, high);
    if (!still && motes.length < 170 && Math.random() < 0.7) mote(Math.random() * wide, high + 10, false);
    if (!still && shown > 0.004 && shown < 0.999 && Math.random() < 0.5) { const [x, y] = ringAt(); mote(x, y, true); motes[motes.length - 1].fade *= 2.4; }
    g.globalCompositeOperation = "lighter";
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i];
      m.wob += 0.03;
      m.x += m.vx + Math.sin(m.wob) * 0.25;
      m.y += m.vy;
      m.vy -= 0.004;
      m.life -= m.fade;
      if (m.life <= 0 || m.y < -20) { motes.splice(i, 1); continue; }
      const r = m.r * (0.6 + m.life * 0.6);
      const grd = g.createRadialGradient(m.x, m.y, 0, m.x, m.y, r * 5);
      grd.addColorStop(0, `hsla(${m.hue + 18},100%,82%,${m.life})`);
      grd.addColorStop(0.25, `hsla(${m.hue},100%,58%,${m.life * 0.55})`);
      grd.addColorStop(1, `hsla(${m.hue},100%,40%,0)`);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(m.x, m.y, r * 5, 0, Math.PI * 2);
      g.fill();
    }
    flare *= 0.95;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- words while waiting ----
  const phase = (text) => { $("phase").textContent = text; };
  let lineAt = 0, lineTimer = 0;
  function murmur(base) {
    clearInterval(lineTimer);
    phase(base);
    lineTimer = setInterval(() => phase(`${base} · ${W.lines[lineAt++ % W.lines.length]}`), 2600);
  }
  const short = (h) => h.slice(0, 8) + "…" + h.slice(-4);
  const feed = (t) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = EXPLORER + t.hash; a.target = "_blank"; a.rel = "noopener"; a.textContent = short(t.hash);
    const b = document.createElement("b"); b.textContent = "#" + t.block.toLocaleString("en-US");
    const kb = document.createElement("span"); kb.textContent = Math.round(t.bytes / 1024) + " KB";
    const ok = document.createElement("i"); ok.textContent = "✓";
    li.append(b, a, kb, ok);
    $("feed").prepend(li);
    while ($("feed").children.length > 6) $("feed").lastChild.remove();
  };

  async function enter(app) {
    clearInterval(lineTimer);
    phase(W.enter);
    flare = 1;
    burst(80);
    navigator.serviceWorker.controller?.postMessage({ type: "ckbfs-prefetch", groups: ["hall", "table"] });
    await new Promise((r) => setTimeout(r, 700));
    $("veil").classList.add("on");
    await new Promise((r) => setTimeout(r, 800));
    location.assign(app);
  }

  async function main() {
    if (!("serviceWorker" in navigator) || !("DecompressionStream" in window)) throw new Error(W.nosw);
    const reg = await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    const sw = () => navigator.serviceWorker.controller || reg.active;
    const app = new URL("./app/", location.href).href;

    murmur(W.find);
    const pinned = await fetch("./mirror.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const rpcUrl = params.get("rpc") || pinned?.rpc || "https://testnet.ckb.dev/";
    let found;
    if (params.get("id")) found = await latestIndex(rpcUrl, params.get("id"));
    else if (pinned?.v === 2) found = await readIndex(rpcUrl, pinned.index);
    else throw new Error("mirror.json names no site index (format 2)");
    const { index } = found;
    const mb = (n) => (n / 1e6).toFixed(2);
    progress = 0.04;
    burst(18);
    phase(W.index(Object.keys(index.files).length, mb(index.length), found.block.toLocaleString("en-US")));

    // The service worker serves from this index from now on.
    await new Promise((resolve) => {
      const done = (e) => { if (e.data?.type === "ckbfs-adopted") { navigator.serviceWorker.removeEventListener("message", done); resolve(); } };
      navigator.serviceWorker.addEventListener("message", done);
      sw().postMessage({ type: "ckbfs-index", rpc: rpcUrl, index });
      setTimeout(resolve, 4000);
    });

    // The hall's critical files, read here (to show each transaction) into the worker's cache.
    const site = new Site({ rpc: rpcUrl, index, onTx: (t) => { feed(t); burst(); } });
    const cache = await caches.open(CACHE);
    const keyOf = (p) => new URL(p, app).href;
    const want = [];
    for (const p of site.group("critical")) if (!(await cache.match(keyOf(p)))) want.push(p);
    const txs = new Set(want.flatMap((p) => site.txsFor(index.files[p].o, index.files[p].n)));
    const total = [...txs].reduce((n, i) => n + index.txs[i].n, 0);
    const counter = () => { $("count").textContent = W.count(site.read.txs, txs.size, mb(site.read.bytes), mb(total)); };
    counter();
    if (want.length) murmur(W.read);
    else phase(W.cached);
    const tick = setInterval(() => { counter(); progress = 0.04 + 0.96 * (total ? site.read.bytes / total : 1); }, 120);
    await Promise.all(want.map(async (p) => {
      const { bytes, type } = await site.file(p);
      await cache.put(keyOf(p), new Response(bytes, { headers: { "content-type": type, "content-length": String(bytes.length), "x-sha256": index.files[p].h } }));
    }));
    clearInterval(tick);
    counter();
    progress = 1;
    clearInterval(lineTimer);
    phase(W.ready);

    $("facts").textContent = [
      `CKBFS type id ${index.typeId}`,
      `index tx ${pinned?.v === 2 && !params.get("id") ? pinned.index.tx : "(latest on chain)"} · sha256 ${found.sha256}${pinned?.v === 2 && !params.get("id") ? " = mirror.json ✓" : ""}`,
      `${Object.keys(index.files).length} files · ${mb(index.length)} MB · ${index.txs.length} transactions · commit ${String(index.commit || "").slice(0, 7)}`,
      `critical: ${want.length} files read now, each checked against its sha256 ✓`,
      "",
      ...index.txs.map((t, i) => `${String(i + 1).padStart(3)} ${t.h}  ${t.n} B`),
    ].join("\n");
    window.__ckbfs = { typeId: index.typeId, files: Object.keys(index.files).length, critical: want.length, read: site.read, sha256: found.sha256 };

    if (params.has("stay")) { $("go").classList.add("show"); $("go").onclick = () => enter(app); }
    else await enter(app);
  }

  main().catch((e) => {
    clearInterval(lineTimer);
    document.body.classList.add("bad");
    phase(String((e && e.message) || e));
    $("go").textContent = W.again;
    $("go").classList.add("show");
    $("go").onclick = () => location.reload();
    window.__ckbfs = { error: String((e && e.message) || e) };
  });
})();
