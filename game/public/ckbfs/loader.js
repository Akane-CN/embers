// The CKBFS loader: reads the site index from CKB, then the files the hall needs, and enters the game.
// The first files it reads are the logo and the hall's painting, so that the page becomes the game's own
// curtain as the chain delivers it: the painting burns in, the logo takes its gold, and each transaction
// read lights one jewel of the divider. The service worker serves everything else from chain.
(function () {
  "use strict";
  const { Site, readIndex, latestIndex } = window.EmbersCKBFS;
  const $ = (id) => document.getElementById(id);
  const EXPLORER = "https://testnet.explorer.nervos.org/transaction/";
  const CACHE = "embers-ckbfs-v2";
  const params = new URLSearchParams(location.search);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- words: the game's own language choice first, then the browser's ----
  let lang = "";
  try { lang = JSON.parse(localStorage.getItem("embers.offline.lang")) || ""; } catch {}
  if (!["zh", "en", "ja"].includes(lang)) {
    const n = (navigator.language || "en").toLowerCase();
    lang = n.startsWith("zh") ? "zh" : n.startsWith("ja") ? "ja" : "en";
  }
  const roman = (n) => { let s = "", v = n; for (const [k, r] of [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]) while (v >= k) { s += r; v -= k; } return s; };
  const W = {
    zh: {
      title: "EMBERS · 灰烬圣堂", word: "余烬", go: "入　局", home: "官网", hosted: "快速版本", docs: "原理", facts: "链上凭据",
      lead: "此页不含游戏本体：每一个文件都存在 CKB 测试网上，逐笔读出、校验后运行",
      find: "正于链上寻觅余烬", kindle: (p) => `燃起余火　${p}%`, ready: "余火已燃起", again: "再试一次", warm: "余温尚存",
      page: (i, b, h) => [`第 ${roman(i)} 页　区块 `, `#${b}`, `　${h}`],
      lore: ["守窗人已点亮第一盏灯", "契页自灰烬深处浮起", "讨债人仍行在来时的长路上", "每一页皆已核验其古老指纹", "长夜漫漫，余火未熄", "彩窗铭记着每一位踏入圣堂的来客", "圣骸缄默，唯有烛火作答", "不经人手，唯经区块"],
      nosw: "这个浏览器不支持 Service Worker 或 DecompressionStream。",
    },
    en: {
      title: "EMBERS · The Ashen Cathedral", word: "EMBERS", go: "Enter", home: "Website", hosted: "Quick copy", docs: "How it works", facts: "On-chain record",
      lead: "This page holds no game: every file lives on CKB testnet, read a transaction at a time, checked, then run",
      find: "Seeking the embers on chain", kindle: (p) => `Kindling　${p}%`, ready: "The embers are lit", again: "Try again", warm: "Still warm from last time",
      page: (i, b, h) => [`Page ${roman(i)} · block `, `#${b}`, ` · ${h}`],
      lore: ["The Warden lights the first lamp", "Pages rise out of the ash", "The Collector is still on the road", "Every page checked against its fingerprint", "The night is long; the fire is not out", "The rose window remembers every guest", "The relics keep silent; the candles answer", "No hand between you and the blocks"],
      nosw: "This browser lacks service workers or DecompressionStream.",
    },
    ja: {
      title: "EMBERS · 灰燼の聖堂", word: "余燼", go: "入　局", home: "公式サイト", hosted: "簡易版", docs: "仕組み", facts: "チェーン上の記録",
      lead: "このページにゲーム本体はありません。すべてのファイルは CKB テストネット上にあり、一件ずつ読み出し検証してから動かします",
      find: "チェーン上で余燼を探しています", kindle: (p) => `余火を灯す　${p}%`, ready: "余火が灯りました", again: "もう一度", warm: "前回の余熱が残っています",
      page: (i, b, h) => [`第 ${roman(i)} 頁　ブロック `, `#${b}`, `　${h}`],
      lore: ["守窓人が最初の灯をともす", "契頁が灰の底から浮かびあがる", "取り立て人はまだ来し方の途上にある", "すべての頁はその古き指紋と照合された", "夜は長くとも、火はまだ消えていない", "薔薇窓は聖堂を訪れたすべての客を覚えている", "聖骸は語らず、燭火のみが答える", "人の手を介さず、ブロックだけを通る"],
      nosw: "このブラウザは Service Worker か DecompressionStream に対応していません。",
    },
  }[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : lang;
  document.title = W.title;
  $("word").textContent = W.word;
  $("go").textContent = W.go;
  $("home").textContent = W.home;
  $("hosted").textContent = W.hosted;
  $("docs").textContent = W.docs;
  if (lang !== "zh") $("docs").href = "https://github.com/Akane-CN/embers/blob/main/docs/CKBFS.md";
  $("factsum").textContent = W.facts;
  $("lead").textContent = W.lead;
  requestAnimationFrame(() => $("black").classList.add("open"));

  // ---- the painting: burnt in from the candle outward (WebGL), then a slow push in ----
  function painting(canvas) {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, premultipliedAlpha: false });
    let img = null, start = 0, flareAt = -1e9, raf = 0, last = 0;
    const flat = (src) => { canvas.classList.add("flat"); canvas.style.backgroundImage = `url(${src})`; canvas.classList.add("on"); };
    if (!gl) return { show: (_, src) => flat(src), flare() {} };
    const vs = "attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}";
    const fs = `precision mediump float;varying vec2 v;uniform sampler2D img;uniform vec2 off,sc;uniform float t,time,ra,fl;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}
      float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s;}
      void main(){
        vec2 q=v*vec2(ra,1.);
        float g=fbm(q*2.4+vec2(0.,-time*.035));
        float d=length(q-vec2(.56*ra,.5))*.62+g*.46;
        float e=t*1.3-d;
        float a=smoothstep(0.,.035,e);
        float rim=smoothstep(.042,0.,abs(e-.012));
        float charr=smoothstep(.0,-.11,e)*0.+smoothstep(-.13,.0,e)*step(e,.0);
        vec3 c=texture2D(img,off+v*sc).rgb;
        float lum=dot(c,vec3(.3,.59,.11));
        c=mix(vec3(lum),c,.92)*vec3(1.02,.97,.9);
        vec3 hot=mix(vec3(1.,.93,.7),vec3(1.,.36,.06),smoothstep(.0,.03,abs(e-.012)));
        float vig=smoothstep(1.25,.35,length((v-vec2(.6,.5))*vec2(ra*.8,1.)));
        vec3 o=c*a*(.82+.18*vig)+vec3(.09,.035,.015)*charr*(1.-a)*(.6+.8*g)+hot*rim*(1.-a*.5)*1.45;
        o+=vec3(1.,.55,.2)*fl*a*.18;
        gl_FragColor=vec4(o*mix(.55,1.,vig),1.);
      }`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link");
    } catch { return { show: (_, src) => flat(src), flare() {} }; }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = Object.fromEntries(["img", "off", "sc", "t", "time", "ra", "fl"].map((k) => [k, gl.getUniformLocation(prog, k)]));
    function size() {
      const d = Math.min(2, devicePixelRatio || 1);
      canvas.width = innerWidth * d; canvas.height = innerHeight * d;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    addEventListener("resize", size);
    size();
    function frame(now) {
      raf = requestAnimationFrame(frame);
      const age = (now - start) / 1000;
      // After the burn, 30 frames a second is plenty for a push this slow.
      if (age > 3 && now - last < 33) return;
      last = now;
      const ra = innerWidth / innerHeight, ia = img.width / img.height;
      const zoom = 1.07 - 0.07 * Math.min(1, age / 40);
      let sx = ra > ia ? 1 : ra / ia, sy = ra > ia ? ia / ra : 1;
      sx /= zoom; sy /= zoom;
      const fx = Math.min(1 - sx / 2, Math.max(sx / 2, 0.62)), fy = 0.5;
      gl.uniform2f(U.off, fx - sx / 2, fy - sy / 2);
      gl.uniform2f(U.sc, sx, sy);
      gl.uniform1f(U.t, still ? 2 : Math.min(2, age / 2.4));
      gl.uniform1f(U.time, now / 1000);
      gl.uniform1f(U.ra, ra);
      gl.uniform1f(U.fl, Math.max(0, 1 - (now - flareAt) / 900));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    return {
      show(bitmap) {
        img = bitmap;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bitmap);
        for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
        gl.uniform1i(U.img, 0);
        start = performance.now();
        canvas.classList.add("on");
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      },
      flare() { flareAt = performance.now(); },
    };
  }

  // ---- embers in three depths: far motes, near sparks, and a few soft bokeh ----
  function embers(canvas) {
    const g = canvas.getContext("2d");
    const sprite = (stops) => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), q = x.createRadialGradient(32, 32, 0, 32, 32, 32); stops.forEach(([o, col]) => q.addColorStop(o, col)); x.fillStyle = q; x.fillRect(0, 0, 64, 64); return c; };
    const spark = [20, 28, 36, 44].map((h) => sprite([[0, `hsla(${h + 20},100%,90%,1)`], [0.18, `hsla(${h + 8},100%,66%,.75)`], [0.5, `hsla(${h},100%,48%,.18)`], [1, `hsla(${h},100%,40%,0)`]]));
    const bokeh = sprite([[0, "hsla(32,90%,70%,.35)"], [0.72, "hsla(32,90%,62%,.22)"], [0.86, "hsla(36,95%,74%,.3)"], [1, "hsla(32,90%,60%,0)"]]);
    const list = [];
    let w = 0, h = 0, last = 0;
    const fit = () => { const d = Math.min(2, devicePixelRatio || 1); w = innerWidth; h = innerHeight; canvas.width = w * d; canvas.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); };
    addEventListener("resize", fit);
    fit();
    function add(kind, x, y, power = 1) {
      const far = kind === "far", near = kind === "spark", soft = kind === "bokeh";
      const a = near && power > 1 ? Math.random() * 6.283 : -1.571 + (Math.random() - 0.5) * (near ? 1.4 : 0.6);
      const v = (near ? 0.6 + Math.random() * 2.2 * power : far ? 0.12 + Math.random() * 0.25 : 0.08 + Math.random() * 0.12);
      list.push({ kind, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: far ? 0.5 + Math.random() * 1.1 : near ? 0.9 + Math.random() * 1.9 : 10 + Math.random() * 18, life: 1, fade: near ? 0.008 + Math.random() * 0.014 : far ? 0.0016 + Math.random() * 0.0024 : 0.0012 + Math.random() * 0.0015, wob: Math.random() * 6.3, flick: 3 + Math.random() * 6, hue: Math.floor(Math.random() * 4) });
    }
    for (let i = 0; i < 60; i++) add("far", Math.random() * innerWidth, Math.random() * innerHeight);
    function frame(now) {
      requestAnimationFrame(frame);
      if (now - last < 16) return;
      const dt = Math.min(3, (now - last) / 16.7);
      last = now;
      g.clearRect(0, 0, w, h);
      if (!still) {
        if (list.length < 150 && Math.random() < 0.35) add("far", Math.random() * w, h + 6);
        if (Math.random() < 0.05) add("spark", w * (0.45 + Math.random() * 0.5), h + 6);
        if (list.filter((m) => m.kind === "bokeh").length < 7 && Math.random() < 0.01) add("bokeh", Math.random() * w, h + 30);
      }
      g.globalCompositeOperation = "lighter";
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        m.wob += 0.02 * dt;
        m.x += (m.vx + Math.sin(m.wob) * (m.kind === "far" ? 0.18 : 0.3)) * dt;
        m.y += m.vy * dt;
        if (m.kind === "spark") { m.vy -= 0.006 * dt; m.vx *= 0.995; }
        m.life -= m.fade * dt;
        if (m.life <= 0 || m.y < -40 || m.x < -40 || m.x > w + 40) { list.splice(i, 1); continue; }
        const flick = 0.72 + 0.28 * Math.sin(now / 1000 * m.flick + m.wob);
        const r = m.kind === "bokeh" ? m.r : m.r * 5 * (0.6 + 0.4 * m.life);
        g.globalAlpha = Math.min(1, m.life * 1.4) * (m.kind === "bokeh" ? 0.5 : flick);
        g.drawImage(m.kind === "bokeh" ? bokeh : spark[m.hue], m.x - r, m.y - r, r * 2, r * 2);
      }
      g.globalAlpha = 1;
    }
    requestAnimationFrame(frame);
    return { burst(x, y, n = 18, power = 1.4) { if (!still) for (let i = 0; i < n; i++) add("spark", x, y, power); } };
  }

  // ---- the divider: a gilded line with one jewel per transaction ----
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const rail = {
    x0: 40, x1: 560, nodes: [], at: 0,
    ornaments() {
      const o = $("ornaments");
      for (const [x, s] of [[40, -1], [560, 1]]) {
        o.append(el("path", { class: "orn", d: `M${x} 22 l${s * 9} -6 l${s * 9} 6 l${-s * 9} 6 z` }));
        o.append(el("path", { class: "orn", d: `M${x + s * 18} 22 q${s * 7} -9 ${s * 15} -5 M${x + s * 18} 22 q${s * 7} 9 ${s * 15} 5` }));
        o.append(el("circle", { class: "orn", cx: x + s * 36, cy: 22, r: 1.6 }));
      }
      o.append(el("path", { class: "orn", d: "M300 9 l4 4 l-4 4 l-4 -4 z" }));
    },
    build(n) {
      const g = $("nodes");
      g.replaceChildren();
      this.nodes = [];
      for (let i = 0; i < n; i++) {
        const x = 70 + (460 * (n === 1 ? 0.5 : i / (n - 1)));
        const ring = el("circle", { class: "ring", cx: x, cy: 22, r: 5 });
        const gem = el("path", { class: "node", d: `M${x} 16.5 l5.5 5.5 l-5.5 5.5 l-5.5 -5.5 z` });
        g.append(ring, gem);
        this.nodes.push({ x, gem, ring });
      }
    },
    screen(x) {
      const m = $("rail").getScreenCTM();
      return m ? [m.a * x + m.e, m.d * 22 + m.f] : [0, 0];
    },
    progress(f) {
      const len = this.x1 - this.x0;
      $("lit").setAttribute("stroke-dashoffset", String(len * (1 - f)));
      $("head").setAttribute("cx", String(this.x0 + len * f));
      $("head").style.opacity = f > 0.005 && f < 0.995 ? 1 : 0;
    },
    light() {
      const node = this.nodes[this.at++];
      if (!node) return;
      node.gem.classList.add("on");
      node.ring.classList.add("go");
      const [x, y] = this.screen(node.x);
      sky.burst(x, y, 7, 1);
    },
    flare() {
      $("rail").classList.add("flare");
      for (const n of this.nodes) { n.ring.classList.remove("go"); void n.ring.getBBox(); n.ring.classList.add("go"); const [x, y] = this.screen(n.x); sky.burst(x, y, 6, 1.6); }
    },
  };

  // ---- lore, one line at a time ----
  let loreTimer = 0;
  function lore() {
    const span = $("lore").firstElementChild;
    let i = Math.floor(Math.random() * W.lore.length);
    const show = () => { span.classList.add("out"); setTimeout(() => { span.textContent = W.lore[i++ % W.lore.length]; span.classList.remove("out"); }, 700); };
    span.textContent = W.lore[i++ % W.lore.length];
    loreTimer = setInterval(show, 4200);
  }
  function ledger(t, page) {
    const [a, b, c] = W.page(page, t.block.toLocaleString("en-US"), `${t.hash.slice(0, 8)}…${t.hash.slice(-4)}`);
    const l = $("ledger");
    const strong = document.createElement("b"); strong.textContent = b;
    const link = document.createElement("a"); link.href = EXPLORER + t.hash; link.target = "_blank"; link.rel = "noopener"; link.textContent = c.trim();
    l.replaceChildren(a, strong, c.startsWith("　") ? "　" : " · ", link);
  }

  const art = painting($("art"));
  const sky = embers($("sky"));
  rail.ornaments();
  lore();

  async function enter(app) {
    clearInterval(loreTimer);
    $("phase").textContent = W.ready;
    rail.flare();
    art.flare();
    $("logo").classList.remove("on");
    void $("logo").offsetWidth;
    $("logo").classList.add("on", "flare");
    navigator.serviceWorker.controller?.postMessage({ type: "ckbfs-prefetch", groups: ["hall", "table"] });
    await new Promise((r) => setTimeout(r, 1300));
    $("black").classList.replace("open", "close");
    await new Promise((r) => setTimeout(r, 520));
    location.assign(app);
  }

  async function main() {
    if (!("serviceWorker" in navigator) || !("DecompressionStream" in window)) throw new Error(W.nosw);
    const reg = await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    const sw = () => navigator.serviceWorker.controller || reg.active;
    const app = new URL("./app/", location.href).href;

    $("phase").textContent = W.find;
    const pinned = await fetch("./mirror.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const rpcUrl = params.get("rpc") || pinned?.rpc || "https://testnet.ckb.dev/";
    let found;
    if (params.get("id")) found = await latestIndex(rpcUrl, params.get("id"));
    else if (pinned?.v === 2) found = await readIndex(rpcUrl, pinned.index);
    else throw new Error("mirror.json names no site index (format 2)");
    const { index } = found;
    const mb = (n) => (n / 1e6).toFixed(2);

    // The service worker serves from this index from now on.
    await new Promise((resolve) => {
      const done = (e) => { if (e.data?.type === "ckbfs-adopted") { navigator.serviceWorker.removeEventListener("message", done); resolve(); } };
      navigator.serviceWorker.addEventListener("message", done);
      sw().postMessage({ type: "ckbfs-index", rpc: rpcUrl, index });
      setTimeout(resolve, 4000);
    });

    const cache = await caches.open(CACHE);
    const keyOf = (p) => new URL(p, app).href;
    const critical = Object.entries(index.files).filter(([, f]) => f.g === "critical").sort((a, b) => a[1].o - b[1].o).map(([p]) => p);
    const want = [];
    for (const p of critical) if (!(await cache.match(keyOf(p)))) want.push(p);
    let page = 0;
    const site = new Site({ rpc: rpcUrl, index, onTx: (t) => { page++; ledger(t, page); rail.light(); } });
    const txs = new Set(want.flatMap((p) => site.txsFor(index.files[p].o, index.files[p].n)));
    const total = [...txs].reduce((n, i) => n + index.txs[i].n, 0);
    rail.build(Math.max(1, txs.size || 12));
    let shown = 0;
    const tick = setInterval(() => {
      const f = total ? site.read.bytes / total : 1;
      shown += (f - shown) * 0.25;
      rail.progress(shown);
      $("phase").textContent = W.kindle(Math.min(100, Math.round(shown * 100)));
    }, 60);

    // A file as a blob URL: from the worker's cache if it is there, else read from chain and cached.
    async function take(path) {
      const hit = await cache.match(keyOf(path));
      if (hit) return hit.blob();
      const { bytes, type } = await site.file(path);
      await cache.put(keyOf(path), new Response(bytes, { headers: { "content-type": type, "content-length": String(bytes.length), "x-sha256": index.files[path].h } }));
      return new Blob([bytes], { type });
    }
    const logoPath = critical.find((p) => /^art\/logo\./.test(p));
    const paintPath = critical.find((p) => /^art\/keeper\./.test(p));
    // The logo and the painting first: the page becomes the hall's curtain as they arrive.
    const first = [
      logoPath && take(logoPath).then((b) => { const im = $("logo"); $("word").classList.add("gone"); im.onload = () => im.classList.add("on"); im.src = URL.createObjectURL(b); }),
      paintPath && take(paintPath).then(async (b) => art.show(await createImageBitmap(b), URL.createObjectURL(b))),
    ];
    if (!want.length) $("ledger").textContent = W.warm;
    await Promise.all([...first, ...want.filter((p) => p !== logoPath && p !== paintPath).map(take)]);
    clearInterval(tick);
    for (let i = rail.at; i < rail.nodes.length; i++) rail.light();
    rail.progress(1);
    $("phase").textContent = W.kindle(100);

    $("facts").textContent = [
      `CKBFS ${(index.lanes || [index.typeId]).length} files · first type id ${index.typeId}`,
      `index tx ${pinned?.v === 2 && !params.get("id") ? pinned.index.tx : "(newest on chain)"}`,
      `index sha256 ${found.sha256}${pinned?.v === 2 && !params.get("id") ? "  = mirror.json ✓" : ""}`,
      `${Object.keys(index.files).length} files · ${mb(index.length)} MB · ${index.txs.length} transactions · commit ${String(index.commit || "").slice(0, 7)}`,
      `read now: ${want.length} files in ${site.read.txs} transactions, each file checked against its sha256 ✓`,
      "",
      ...index.txs.map((t, i) => `${String(i + 1).padStart(3)}  ${t.h}  ${t.n} B`),
    ].join("\n");
    window.__ckbfs = { typeId: index.typeId, files: Object.keys(index.files).length, critical: want.length, read: site.read, sha256: found.sha256 };

    await new Promise((r) => setTimeout(r, 500));
    if (params.has("stay")) { $("phase").textContent = W.ready; $("go").classList.add("show"); $("go").onclick = () => enter(app); }
    else await enter(app);
  }

  main().catch((e) => {
    clearInterval(loreTimer);
    document.body.classList.add("bad");
    $("phase").textContent = String((e && e.message) || e);
    $("go").textContent = W.again;
    $("go").classList.add("show");
    $("go").onclick = () => location.reload();
    window.__ckbfs = { error: String((e && e.message) || e) };
  });
})();
