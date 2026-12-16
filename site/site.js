// The official site: three languages, embers over the hero, reveals on scroll, a lightbox, the soundtrack.
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // ---- words (Chinese is the page's own text) ----
  const EN = {
    "nav.trailer": "Trailer", "nav.world": "World", "nav.play": "How to play", "nav.modes": "Modes", "nav.chain": "On chain", "nav.gallery": "Gallery", "nav.music": "Music", "nav.faq": "FAQ",
    "cta.play": "Play", "cta.trailer": "Watch the trailer",
    "hero.kicker": "The Ashen Cathedral · a deckbuilder",
    "hero.tagline": "In the Ashen Cathedral at night's end, a single deck and a dying ember are all that stand between you and the Collector.",
    "hero.fine": "Free · in your browser · the game is read from the CKB blockchain", "hero.fast": "Quick copy",
    "trailer.kicker": "Trailer", "trailer.title": "Kindle the night",
    "world.kicker": "The world", "world.title": "The embers are not out",
    "world.p1": "The Ashen Cathedral stands at the end of the night. The Wardens keep every stained-glass window; the Collector keeps every account.",
    "world.p2": "All you hold is a deck of fifty-two cards and a little fire. Play hands, kindle light, and pay what you owe within nine fights. Or the fire goes out.",
    "world.quote": "“The night is long; the fire is not out.”",
    "play.kicker": "How to play", "play.title": "One hand, one night",
    "play.s1.t": "Build a hand", "play.s1.p": "Pick up to five of your eight cards: a pair, a straight, a flush… The hand sets this play's base light and mult.",
    "play.s2.t": "Light × Mult", "play.s2.p": "Every card and every page adds light or mult, and the two multiply into the hand's score. Reach the Warden's target and the fight is won.",
    "play.s3.t": "Pages bend the rules", "play.s3.p": "Choose three pages to start, and buy more at auction. They take effect in order, and together they rewrite how a run adds up.",
    "play.s4.t": "The midnight auction", "play.s4.p": "Plays you did not need become fire. At auction, spend it on pages and on clearing Cinder Marks before the next fight.",
    "modes.kicker": "Modes", "modes.title": "Six ways into the night",
    "modes.m1.t": "Nocturne", "modes.m1.p": "The full journey: three nights, nine fights. Curses, the Raven Collector, the Wardens' seals, and past the ninth, the endless night.",
    "modes.m2.t": "Classic", "modes.m2.p": "Nine fights, three Wardens, the midnight auction. The same rules as a run on chain, ready whenever you are.",
    "modes.m3.t": "Pilgrimage · CKB", "modes.m3.p": "Record a run on CKB: its seed comes from a block, and anyone can replay the result.",
    "modes.m4.t": "Trial · PvP", "modes.m4.p": "Two players play the same seed, commit, reveal and settle on chain, with cards at stake.",
    "modes.m5.t": "Atelier", "modes.m5.p": "Garden Court, Orrery, Eclipse Ink, Gilded Silver: four card sets, with parallax holo and foil.",
    "modes.m6.t": "Tutorial", "modes.m6.p": "Learn hands, pages and Wardens step by step, and be at the table in minutes.",
    "chain.kicker": "On chain", "chain.title": "The whole game lives on chain",
    "chain.p1.t": "Every run can be checked", "chain.p1.p": "The rules engine replays your run inside a contract on chain. A score cannot be faked.",
    "chain.p2.t": "Your pages are yours", "chain.p2.p": "Pages and card sets are assets in your wallet, to trade, to stake in a duel, to keep.",
    "chain.p3.t": "The site itself is on chain", "chain.p3.p": "All 274 files live in CKBFS. Press Play and they are read block by block, checked against their fingerprints, and run.",
    "chain.p4.t": "No wallet? Play anyway", "chain.p4.p": "Practice, Nocturne and the tutorial need no wallet.",
    "chain.note": "Running on CKB testnet for now; test coins have no value.",
    "gallery.kicker": "Gallery", "gallery.title": "A night in the cathedral", "gallery.faces": "Fifty-two faces in four suits: Sol, Luna, Spina, Ossa.",
    "music.kicker": "Soundtrack", "music.title": "Variations on No. 12", "music.credit": "Arranged from “Fantasy Choir 2” by César da Rocha (CC0); the score moves with every scene.",
    "faq.kicker": "FAQ", "faq.title": "Before nightfall",
    "faq.q1": "Do I need a wallet?", "faq.a1": "Not for practice, Nocturne or the tutorial. Runs on chain, duels and card sets need a CKB wallet such as JoyID or MetaMask.",
    "faq.q2": "Does it cost anything?", "faq.a2": "The game is free. It runs on CKB testnet, where coins have no value and come free from a faucet; new players can claim a starter grant too.",
    "faq.q3": "Why does it take a few seconds the first time?", "faq.a3": "The game is read from the CKB blockchain a transaction at a time, and every file's fingerprint is checked. What has been read is cached, so the next visit opens almost at once. The quick copy is there too.",
    "faq.q4": "Can I play on a phone?", "faq.a4": "In landscape, yes; a desktop browser gives the best experience.",
    "faq.q5": "Is it open source?", "faq.a5": "The rules engine, the contracts and the site are open source on GitHub (Apache-2.0).",
    "final.title": "The fire is not out",
    "foot.docs": "How it lives on chain", "foot.credits": "Credits", "foot.fine": "© 2026 EMBERS · The Ashen Cathedral. Code under Apache-2.0.",
  };
  const JA = {
    "nav.trailer": "予告編", "nav.world": "世界", "nav.play": "戒律", "nav.modes": "モード", "nav.chain": "オンチェーン", "nav.gallery": "ギャラリー", "nav.music": "聖歌", "nav.faq": "Q&A",
    "cta.play": "聖堂へ", "cta.trailer": "予告編を見る",
    "hero.kicker": "灰燼の聖堂 · デッキ構築",
    "hero.tagline": "夜の果ての灰燼聖堂にて、一組の札と消えかけの余火だけが、汝と取り立て人の間に立つ。",
    "hero.fine": "無料 · ブラウザで遊べる · ゲームは CKB ブロックチェーンから読み込まれます", "hero.fast": "簡易版",
    "trailer.kicker": "予告編", "trailer.title": "長夜に火を",
    "world.kicker": "世界", "world.title": "余燼はまだ消えていない",
    "world.p1": "灰燼の聖堂は夜の果てに建っている。守窓人はすべての薔薇窓を守り、取り立て人はすべての勘定を覚えている。",
    "world.p2": "手にあるのは五十二枚の札と、わずかな余火だけ。役を作り、光値を灯し、九戦のうちに借りを返せ。さもなくば火は灰へと還る。",
    "world.quote": "「夜は長くとも、火はまだ消えていない。」",
    "play.kicker": "戒律", "play.title": "ひと手、ひと夜",
    "play.s1.t": "役を成す", "play.s1.p": "八枚の手札から最大五枚を選ぶ。ペア、ストレート、フラッシュ……役がこの手の基礎光値と倍率を決める。",
    "play.s2.t": "光値 × 倍率", "play.s2.p": "札と契頁が光値や倍率を加え、二つを掛け合わせたものがこの手の得点。守窓人の目標に届けば勝ちとなる。",
    "play.s3.t": "契頁が戒律を書き換える", "play.s3.p": "最初に三枚の契頁を選び、競売でさらに加える。順に効果を発揮し、その組み合わせが一局の計算を書き換える。",
    "play.s4.t": "真夜中の競売", "play.s4.p": "使わなかった手番は余火となる。競売で余火を投じて契頁を買い、燼痕を祓って次の戦いに備えよ。",
    "modes.kicker": "モード", "modes.title": "夜に入る六つの道",
    "modes.m1.t": "長夜の契約", "modes.m1.p": "三夜九戦の旅。呪印、仮面の収集家、守窓人の封印、そして九戦の先には永夜が待つ。",
    "modes.m2.t": "クラシック", "modes.m2.p": "九戦、三人の守窓人、真夜中の競売。オンチェーン対局と同じルールで、すぐに遊べる。",
    "modes.m3.t": "巡礼 · CKB", "modes.m3.p": "一局を CKB に記録する。シードはブロックから生まれ、結果は誰でも再計算できる。",
    "modes.m4.t": "神選の試練 · PvP", "modes.m4.p": "二人が同じシードで遊び、チェーン上でコミット、公開、精算する。賭けるのは札。",
    "modes.m5.t": "カード工房", "modes.m5.p": "花庭の絵巻、星軌儀、蝕夜の絵巻、鍍金の聖銀。視差ホロと箔押しの四つのカードセット。",
    "modes.m6.t": "入夜の導き", "modes.m6.p": "役、契頁、守窓人を一歩ずつ。数分で卓につける。",
    "chain.kicker": "オンチェーン", "chain.title": "ゲームのすべてがチェーン上に",
    "chain.p1.t": "すべての対局を検証できる", "chain.p1.p": "ルールエンジンがチェーン上のコントラクトで対局を再計算する。得点は偽れない。",
    "chain.p2.t": "契頁はあなたのもの", "chain.p2.p": "契頁とカードセットはウォレットの中のオンチェーン資産。交換も、対決の賭けも、収集もできる。",
    "chain.p3.t": "サイトそのものもチェーン上に", "chain.p3.p": "274 個のファイルすべてが CKBFS にある。「聖堂へ」を押すと、ブロックから一件ずつ読み出し、指紋を照合して動かす。",
    "chain.p4.t": "ウォレットなしでも遊べる", "chain.p4.p": "練習、長夜の契約、入夜の導きにウォレットは要らない。",
    "chain.note": "現在は CKB テストネットで稼働中。テストコインに価値はありません。",
    "gallery.kicker": "ギャラリー", "gallery.title": "聖堂の一夜", "gallery.faces": "五十二枚の札、四つの紋：日輪、新月、荊棘、聖骸。",
    "music.kicker": "聖歌", "music.title": "十二番の変奏", "music.credit": "César da Rocha「Fantasy Choir 2」（CC0）をもとに編曲。音楽は場面ごとに途切れなく移り変わる。",
    "faq.kicker": "Q&A", "faq.title": "夜が来る前に",
    "faq.q1": "ウォレットは必要？", "faq.a1": "練習、長夜の契約、入夜の導きには不要です。オンチェーン対局、対決、カードセットの購入には JoyID や MetaMask などの CKB ウォレットが必要です。",
    "faq.q2": "お金はかかる？", "faq.a2": "ゲームは無料です。CKB テストネットで動いており、テストコインに価値はなく、フォーセットで無料でもらえます。新しいプレイヤーには支援金もあります。",
    "faq.q3": "初回に数秒かかるのはなぜ？", "faq.a3": "ゲームは CKB ブロックチェーンから一件ずつ読み出され、すべてのファイルの指紋を照合しているからです。読んだファイルはキャッシュされ、次回はほぼすぐに開きます。簡易版もあります。",
    "faq.q4": "スマホで遊べる？", "faq.a4": "横向きなら遊べます。最良の体験にはパソコンのブラウザをおすすめします。",
    "faq.q5": "オープンソース？", "faq.a5": "ルールエンジン、コントラクト、サイトのコードは GitHub で公開しています（Apache-2.0）。",
    "final.title": "火はまだ消えていない",
    "foot.docs": "オンチェーンの仕組み", "foot.credits": "クレジット", "foot.fine": "© 2026 EMBERS · 灰燼の聖堂。コードは Apache-2.0 で公開。",
  };
  const TRACKS = [
    ["chapel", "12A", "空王座", "The Vacant Throne", "空の玉座"],
    ["march", "12B", "王旗进军", "Banner of Ash", "灰の軍旗"],
    ["pursuit", "12C", "赤鬃疾驰", "Scarlet Pursuit", "緋の疾走"],
    ["crown", "12D", "焚冠之战", "Crown in Flames", "焔の冠"],
    ["vigil", "12E", "余烬挽歌", "Vigil by the Fire", "余燼の挽歌"],
    ["oath", "12", "Fantasy Choir 2", "Fantasy Choir 2", "Fantasy Choir 2"],
  ];
  const ZH = {};
  $$("[data-t]").forEach((el) => (ZH[el.dataset.t] = el.textContent));
  const meta = { zh: ["zh-CN", "EMBERS · 灰烬圣堂"], en: ["en", "EMBERS · The Ashen Cathedral"], ja: ["ja", "EMBERS · 灰燼の聖堂"] };
  let lang = "";
  try { lang = JSON.parse(localStorage.getItem("embers.offline.lang")) || ""; } catch {}
  if (!meta[lang]) { const n = (navigator.language || "en").toLowerCase(); lang = n.startsWith("zh") ? "zh" : n.startsWith("ja") ? "ja" : "en"; }
  function setLang(l) {
    lang = l;
    // The game reads the same key, so the choice carries over into it.
    try { localStorage.setItem("embers.offline.lang", JSON.stringify(l)); } catch {}
    const dict = l === "en" ? EN : l === "ja" ? JA : ZH;
    $$("[data-t]").forEach((el) => { const v = dict[el.dataset.t]; if (v != null) el.textContent = v; });
    document.documentElement.lang = meta[l][0];
    document.title = meta[l][1];
    $$(".langs button").forEach((b) => b.classList.toggle("on", b.dataset.lang === l));
    renderTracks();
  }
  $$(".langs button").forEach((b) => (b.onclick = () => setLang(b.dataset.lang)));

  // ---- the header turns solid once the hero scrolls away ----
  const bar = $("#bar");
  const onScroll = () => bar.classList.toggle("solid", scrollY > innerHeight * 0.6);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // ---- reveal on scroll ----
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  $$(".reveal").forEach((el) => io.observe(el));

  // ---- card faces ----
  const faces = $("#faces");
  for (const i of [10, 5, 2, 17, 24, 21, 35, 28, 37, 46, 50, 49]) {
    const im = document.createElement("img");
    im.loading = "lazy"; im.alt = ""; im.src = `media/art/deck${i}.webp`; im.dataset.full = im.src;
    faces.append(im);
  }

  // ---- lightbox ----
  const box = $("#lightbox");
  document.addEventListener("click", (e) => {
    const im = e.target.closest("img[data-full]");
    if (im) { box.firstElementChild.src = im.dataset.full; box.hidden = false; return; }
    if (e.target.closest("#lightbox")) box.hidden = true;
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape") box.hidden = true; });

  // ---- soundtrack: one track at a time, fetched only when played ----
  const audio = new Audio();
  audio.preload = "none";
  let playing = "";
  function renderTracks() {
    const ol = $("#tracks");
    ol.replaceChildren(...TRACKS.map(([id, code, zh, en, ja]) => {
      const li = document.createElement("li");
      li.dataset.id = id;
      li.className = playing === id ? "on" : "";
      li.innerHTML = `<span class="play">${playing === id && !audio.paused ? "❚❚" : "▶"}</span><span class="code">${code}</span><span class="name"></span><span class="bar2"><i></i></span>`;
      li.querySelector(".name").textContent = lang === "en" ? en : lang === "ja" ? ja : zh;
      li.onclick = () => {
        if (playing === id) { audio.paused ? audio.play() : audio.pause(); }
        else { playing = id; audio.src = `media/audio/${id}.mp3`; audio.play(); }
        renderTracks();
      };
      return li;
    }));
  }
  audio.addEventListener("timeupdate", () => { const i = $(`#tracks li[data-id="${playing}"] .bar2 i`); if (i && audio.duration) i.style.width = (100 * audio.currentTime / audio.duration) + "%"; });
  audio.addEventListener("ended", () => { playing = ""; renderTracks(); });
  $("#video").addEventListener("play", () => { audio.pause(); renderTracks(); });

  // ---- embers over the hero ----
  const canvas = $("#embers"), g = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sprite = (h) => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), q = x.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, `hsla(${h + 20},100%,90%,1)`); q.addColorStop(0.18, `hsla(${h + 8},100%,66%,.75)`); q.addColorStop(0.5, `hsla(${h},100%,48%,.18)`); q.addColorStop(1, `hsla(${h},100%,40%,0)`); x.fillStyle = q; x.fillRect(0, 0, 64, 64); return c; };
  const S = [20, 28, 36, 44].map(sprite), L = [];
  let w = 0, h = 0, last = 0, visible = true;
  const fit = () => { const d = Math.min(2, devicePixelRatio || 1); w = canvas.clientWidth; h = canvas.clientHeight; canvas.width = w * d; canvas.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); };
  addEventListener("resize", fit); fit();
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(canvas);
  const add = (y) => L.push({ x: w * (0.25 + Math.random() * 0.75), y: y ?? h + 10, vx: (Math.random() - 0.5) * 0.3, vy: -(0.3 + Math.random() * 1.1), r: 0.8 + Math.random() * 2.2, life: 1, f: 0.0018 + Math.random() * 0.003, hue: Math.floor(Math.random() * 4), wob: Math.random() * 6 });
  for (let i = 0; i < 50; i++) add(Math.random() * h);
  function frame(t) {
    requestAnimationFrame(frame);
    if (!visible || still || t - last < 30) return;
    last = t;
    g.clearRect(0, 0, w, h);
    if (L.length < 110 && Math.random() < 0.45) add();
    g.globalCompositeOperation = "lighter";
    for (let i = L.length - 1; i >= 0; i--) {
      const m = L[i];
      m.wob += 0.04; m.x += m.vx * 2 + Math.sin(m.wob) * 0.4; m.y += m.vy * 2; m.life -= m.f * 2;
      if (m.life <= 0 || m.y < -20) { L.splice(i, 1); continue; }
      const r = m.r * 5;
      g.globalAlpha = m.life * (0.7 + 0.3 * Math.sin(t / 220 + m.wob));
      g.drawImage(S[m.hue], m.x - r, m.y - r, r * 2, r * 2);
    }
    g.globalAlpha = 1;
  }
  requestAnimationFrame(frame);

  setLang(lang);
})();
