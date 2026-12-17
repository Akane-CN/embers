// The official site: three languages, embers over the hero, reveals on scroll, a lightbox, the soundtrack.
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // ---- words (Chinese is the page's own text) ----
  const EN = {
    "nav.films": "Films", "films.kicker": "Films", "films.title": "Three films: Fiber at work", "films.lede": "Start with the 69-second cut. Being paid over a channel and buying over Fiber, which a web page cannot show, are recorded in these films.", "films.short.t": "The short · 1:09 · start here", "films.short.p": "Four recordings on testnet: paid with no node, paid over a channel, the atomic swap, the shop over Fiber.", "films.short.m1": "0:07 Paid with no node, no channel, no CKB", "films.short.m2": "0:24 Paid over a channel in three seconds", "films.short.m3": "0:34 The atomic swap", "films.short.m4": "0:54 The shop refills the bounty channel", "films.main.t": "The explainer · 5:22", "films.main.p": "From the commitment and the held payment to the claim cell, the refund and the atomic swap, with recordings.", "films.main.m1": "0:58 The commitment", "films.main.m2": "1:13 The held payment", "films.main.m3": "2:01 Paid with no node", "films.main.m4": "2:27 Recorded: paid over a channel in three seconds", "films.main.m5": "3:46 The atomic swap", "films.main.m6": "4:31 Recorded: the shop over Fiber", "films.tech.t": "The mechanism · 4:31", "films.tech.p": "Step by step on a terminal: the commitment, the held payment, the claim cell, the refund, the atomic swap, the shop.", "films.tech.m1": "0:17 The commitment", "films.tech.m2": "0:38 The held payment", "films.tech.m3": "1:28 The claim cell", "films.tech.m4": "1:55 The refund", "films.tech.m5": "2:59 The atomic swap", "films.tech.m6": "3:42 The shop", "films.open": "Open in a new tab", "nav.proof": "Records", "proof.kicker": "On record", "proof.title": "Every move you make enters the ledger", "proof.lede": "These clips come from one whole night of play: a JoyID wallet, the live operator, real transactions on chain. Each leaves its transaction hash, so anyone can turn to the same page of the ledger.", "proof.record.t": "A run recorded on chain", "proof.record.p": "The wallet signs, the whole tape goes into the transaction's witness, and the run contract replays it on chain before it writes the result: nine fights cleared, 39,504.", "proof.bounty.t": "A bounty passed by candlelight", "proof.bounty.p": "The operator pays 1,000 EMB over Fiber and the LSP holds it. A player with no node claims it on chain; the claim reveals the preimage, which settles the Fiber payment.", "proof.duel.t": "A duel for cards", "proof.duel.p": "Both play the same seed; the duel contract replays every reveal against its commitment. 49,899 to 37,448: the winner takes both staked Vigil Flames.", "proof.market.t": "The midnight market", "proof.market.p": "A card is listed in an offer cell on L1. Listed at or under the shop's buy-back price, the operator's shop buys it at once, paying the seller EMB in the same transaction.", "proof.tx.record": "Record", "proof.tx.claim": "Claim", "proof.tx.settle": "Settle", "proof.tx.list": "Listing", "proof.tx.buyback": "Buy-back",
    "nav.framework": "Framework", "fw.kicker": "Framework", "fw.title": "Forge your own night from data", "fw.lede": "Embers itself is a finished game pack. Without touching the code beneath, change the numbers in its tables, replace the art, rewrite the rules in its entries, and light a game of your own.", "fw.p1.t": "Numbers and laws, written on paper", "fw.p1.p": "Starting fire, the hand table, the nine targets, costs for stoking and extra discards, interest, and auction odds: all in JSON.", "fw.p2.t": "Mechanics are a vocabulary", "fw.p2.p": "Every page is written as trigger, condition, effect. Typo a field or keyword in a rules file and the build names the page and field.", "fw.p3.t": "New paint, same bones", "fw.p3.p": "Drop in images and audio with matching file names. Trilingual copy and term overrides (e.g. “fire” → “lamp oil”) live in the pack too.", "fw.p4.t": "One command, and the rules become a game", "fw.p4.p": "Builds the engine, runs bot playtests across every difficulty, generates the site, and verifies that card text matches the rule values.", "fw.demo": "Play Lantern Fair", "fw.guide": "Read the framework guide", "fw.note": "Lantern Fair is a framework sample: about 100 lines of JSON and three images, built on Embers.",
    "nav.trailer": "Prelude", "nav.world": "Cathedral", "nav.play": "Rules", "nav.modes": "Modes", "nav.chain": "Inscribed", "nav.gallery": "Illuminations", "nav.music": "Music", "nav.faq": "FAQ",
    "cta.play": "Play", "cta.trailer": "Watch the trailer",
    "hero.kicker": "The Ashen Cathedral · a deckbuilder",
    "hero.tagline": "In the Ashen Cathedral at night's end, a single deck and a dying ember are all that stand between you and the Collector.",
    "hero.fine": "Free · opens in your browser · every move inscribed on CKB", "hero.fast": "Fast load",
    "trailer.kicker": "Prelude", "trailer.title": "Kindle the night",
    "world.kicker": "The cathedral", "world.title": "The embers are not out",
    "world.p1": "The Ashen Cathedral stands at the end of the night. The Wardens keep every stained-glass window; the Collector keeps every account.",
    "world.p2": "All you hold is a deck of fifty-two cards and a little fire. Play hands, kindle light, and pay what you owe within nine fights. Or the fire goes out.",
    "world.quote": "“The night is long; the fire is not out.”",
    "play.kicker": "How to play", "play.title": "One hand, one night",
    "play.s1.t": "Build a hand", "play.s1.p": "Pick up to five of your eight cards: a pair, a straight, a flush… The hand sets this play's base light and mult.",
    "play.s2.t": "Light × Mult", "play.s2.p": "Every card and every page adds light, shifts mult, or bends rules, and light times mult makes the hand's score. Reach the Warden's target and the fight is won.",
    "play.s3.t": "Pages bend the rules", "play.s3.p": "Choose up to three starting pages, and buy more at auction. They take effect in order, and together they rewrite how a run adds up.",
    "play.s4.t": "The midnight auction", "play.s4.p": "Plays you did not need become fire. At auction, spend it on pages and on clearing Cinder Marks before the next fight.",
    "modes.kicker": "Modes", "modes.title": "Six ways into the night",
    "modes.m1.t": "Nocturne", "modes.m1.p": "The full journey: three nights, nine fights. The Raven Hoarder’s curses, the Wardens' seals, and past the ninth, the endless night.",
    "modes.m2.t": "Classic", "modes.m2.p": "Nine fights, three Wardens, the midnight auction, ending after the ninth. Same rules as a run on chain, ready whenever you are.",
    "modes.m3.t": "Pilgrimage", "modes.m3.b": "On CKB", "modes.m3.p": "Record a run on CKB: its seed comes from a block, and anyone can replay the result.",
    "modes.m4.t": "Trial", "modes.m4.b": "PvP", "modes.m4.p": "Two players play the same seed, commit, reveal and settle on chain, with Ledger cards at stake.",
    "modes.m5.t": "Atelier", "modes.m5.p": "Garden Court, Orrery, Eclipse Ink, Gilded Silver: four card sets, with parallax holo and foil.",
    "modes.m6.t": "Tutorial", "modes.m6.p": "Learn hands, pages and Wardens step by step, and be at the table in minutes.",
    "chain.kicker": "Inscribed", "chain.title": "The whole game lives on chain",
    "chain.p1.t": "A finished run is its own proof", "chain.p1.p": "The rules engine replays your run inside a contract on chain. A score cannot be faked.",
    "chain.p2.t": "A page belongs to the hand that holds it", "chain.p2.p": "Pages and card sets are assets in your wallet, to trade, to stake in a duel, to keep.",
    "chain.p3.t": "Even what you see now was born on chain", "chain.p3.p": "Every game file lives in CKBFS. Press Play and they are read a transaction at a time, checked against their fingerprints, and run.",
    "chain.p4.t": "No wallet? Play anyway", "chain.p4.p": "Classic, Nocturne and the tutorial need no wallet.",
    "chain.note": "Running on CKB testnet for now; test coins have no value.",
    "gallery.kicker": "Illuminations", "gallery.title": "A night in the cathedral", "gallery.faces": "Fifty-two faces in four suits: Sol, Luna, Spina, Ossa.",
    "music.kicker": "Soundtrack", "music.title": "Variations on No. 12", "music.credit": "Arranged from “Fantasy Choir 2” by César da Rocha (CC0); the score moves with every scene.",
    "faq.kicker": "FAQ", "faq.title": "Before nightfall",
    "faq.q1": "Do I need a wallet?", "faq.a1": "Not for Classic, Nocturne or the tutorial. Runs on chain, duels and card sets need a CKB wallet such as JoyID or MetaMask.",
    "faq.q2": "Does it cost anything?", "faq.a2": "The game is free. It runs on CKB testnet, where coins have no value and come free from a faucet; new players can claim a starter grant too.",
    "faq.q3": "Why does it take a few seconds the first time?", "faq.a3": "The game is read from the CKB blockchain a transaction at a time, and every file's fingerprint is checked. What has been read is cached, so the next visit opens almost at once. Fast load is there too.",
    "faq.q4": "Can I play on a phone?", "faq.a4": "In landscape, yes; a desktop browser gives the best experience.",
    "faq.q5": "Is it open source?", "faq.a5": "The rules engine, the contracts and the site are open source on GitHub (Apache-2.0).",
    "final.title": "The fire is not out",
    "foot.docs": "How it lives on chain", "foot.credits": "Credits", "foot.fine": "© 2026 EMBERS · The Ashen Cathedral. Code under Apache-2.0.",
  };
  const JA = {
    "nav.films": "映像", "films.kicker": "映像", "films.title": "三巻の映像に、Fiber が映る", "films.lede": "まずは 69 秒の短編から。チャネルでの受け取りや Fiber での購入など、ウェブページでは見せられない場面を実際の記録で収めています。", "films.short.t": "短編 · 1:09　まずはここから", "films.short.p": "テストネットでの四つの記録：ノードなしの受け取り、チャネルでの受け取り、アトミックスワップ、Fiber で売る店。", "films.short.m1": "0:07 ノードもチャネルも CKB もなしで受け取る", "films.short.m2": "0:24 チャネル経由、三秒で着金", "films.short.m3": "0:34 アトミックスワップ", "films.short.m4": "0:54 店の売上が報奨金のチャネルへ", "films.main.t": "解説 · 5:22", "films.main.p": "約束と保留中の支払いから、claim セル、返金、アトミックスワップまで。実際の記録つき。", "films.main.m1": "0:58 約束", "films.main.m2": "1:13 保留される支払い", "films.main.m3": "2:01 ノードなしの受け取り", "films.main.m4": "2:27 記録：チャネル経由、三秒で着金", "films.main.m5": "3:46 アトミックスワップ", "films.main.m6": "4:31 記録：Fiber で売る店", "films.tech.t": "仕組み · 4:31", "films.tech.p": "端末画面で一歩ずつ：約束、保留される支払い、claim セル、返金、アトミックスワップ、店。", "films.tech.m1": "0:17 約束", "films.tech.m2": "0:38 保留される支払い", "films.tech.m3": "1:28 claim セル", "films.tech.m4": "1:55 返金", "films.tech.m5": "2:59 アトミックスワップ", "films.tech.m6": "3:42 店", "films.open": "新しいタブで再生", "nav.proof": "実録", "proof.kicker": "オンチェーン実録", "proof.title": "一手ごとに、この帳に記される", "proof.lede": "ここに並ぶ映像は、ひと晩を通して遊んだ記録から切り出したもの。JoyID のウォレット、稼働中の運営、チェーン上の本物の取引。どの場面にも取引ハッシュが残り、誰でもエクスプローラーで同じ帳面をめくれる。", "proof.record.t": "残巻をチェーンに記録", "proof.record.p": "ウォレットが署名すると、一局のテープがトランザクションの witness に入り、対局コントラクトがチェーン上で再生してから結果を書き込む。九戦全勝、39,504。", "proof.bounty.t": "燭火に託す報奨金", "proof.bounty.p": "運営が Fiber で 1,000 EMB を支払い、LSP が預かる。ノードのないプレイヤーはチェーン上で受け取り、そのとき公開されるプリイメージで Fiber の支払いが決済される。", "proof.duel.t": "契頁を賭けた対決", "proof.duel.p": "同じシードで一局ずつ。コミットと公開は対決コントラクトが再生して照合する。49,899 対 37,448、勝者が双方の長明の燭を受け取る。", "proof.market.t": "真夜中の競り場", "proof.market.p": "カードは L1 上の出品 Cell に置かれる。買い戻し価格以下の出品は運営のショップがすぐに買い取り、同じトランザクションで出品者に EMB が支払われる。", "proof.tx.record": "記録", "proof.tx.claim": "受け取り", "proof.tx.settle": "決着", "proof.tx.list": "出品", "proof.tx.buyback": "買い戻し",
    "nav.framework": "フレームワーク", "fw.kicker": "フレームワーク", "fw.title": "データで、自分だけの長夜を創る", "fw.lede": "『余燼』そのものが、書き上げられた一巻の「ゲームパック」。土台のコードには触れず、表の数字を変え、画稿を差し替え、項目に書かれた掟を書き直せば、あなただけの一局に灯がともる。", "fw.p1.t": "数も掟も、紙に書かれた文字", "fw.p1.p": "初期の余火、役の表、九戦の目標、添火と捨て追加の費用、利息、オークションの確率。すべて JSON に書く。", "fw.p2.t": "仕組みは語彙", "fw.p2.p": "契頁はどれも「契機・条件・効果」で書く。項目名や語彙を書き誤れば、ビルドがどの契頁のどの欄かを示す。", "fw.p3.t": "絵は替えても、骨は替えない", "fw.p3.p": "同じ名前の画像と音楽を置けば差し替わる。中・英・日の文字や用語の置き換え（「余火」を「灯油」にするなど）もパックに含まれる。", "fw.p4.t": "号令ひとつで、ルールが一局になる", "fw.p4.p": "エンジンを構築し、全難度でボット試遊を回し、ページを生成。カード表記の数値とルールの一致まで検証する。", "fw.demo": "『灯市夜話』を遊ぶ", "fw.guide": "フレームワークの手引きを読む", "fw.note": "『灯市夜話』はフレームワークの作例。約 100 行の JSON と三枚の画像で、余燼をベースに作られている。",
    "nav.trailer": "開幕", "nav.world": "聖堂", "nav.play": "戒律", "nav.modes": "モード", "nav.chain": "刻印", "nav.gallery": "絵巻", "nav.music": "聖歌", "nav.faq": "Q&A",
    "cta.play": "聖堂へ", "cta.trailer": "予告編を見る",
    "hero.kicker": "灰燼聖堂 · デッキ構築",
    "hero.tagline": "夜の果ての灰燼聖堂にて、一組の札と消えかけの余火だけが、汝と取り立て人の間に立つ。",
    "hero.fine": "無料 · 開けばすぐ遊べる · 一手ずつ CKB に刻まれる", "hero.fast": "高速版",
    "trailer.kicker": "開幕", "trailer.title": "長夜に火を",
    "world.kicker": "聖堂", "world.title": "余燼はまだ消えていない",
    "world.p1": "灰燼聖堂は夜の果てに建っている。守窓人はすべての薔薇窓を守り、取り立て人はすべての勘定を覚えている。",
    "world.p2": "手にあるのは五十二枚の札と、わずかな余火だけ。役を作り、光値を灯し、九戦のうちに借りを返せ。さもなくば火は灰へと還る。",
    "world.quote": "「夜は長くとも、火はまだ消えていない。」",
    "play.kicker": "戒律", "play.title": "ひと手、ひと夜",
    "play.s1.t": "役を成す", "play.s1.p": "八枚の手札から最大五枚を選ぶ。ワンペア、ストレート、フラッシュ……役がこの手の基本光値と倍率を決める。",
    "play.s2.t": "光値 × 倍率", "play.s2.p": "札と契頁が光値や倍率を加え、ルールを曲げ、二つを掛け合わせたものがこの手の得点。守窓人の目標に届けば勝ちとなる。",
    "play.s3.t": "契頁が戒律を書き換える", "play.s3.p": "最初に最大三枚の契頁を選び、競売でさらに加える。順に効果を発揮し、その組み合わせが一局の計算を書き換える。",
    "play.s4.t": "燼金の競売", "play.s4.p": "渡過した戦いで使わなかった手番は余火となる。競売で余火を投じて契頁を買い、燼痕を祓って次の戦いに備える。",
    "modes.kicker": "モード", "modes.title": "夜に入る六つの道",
    "modes.m1.t": "長夜の契約", "modes.m1.p": "三夜九戦の旅。鴉面の蒐集家の呪印、守窓人の封印、そして九戦の先には永夜が待つ。",
    "modes.m2.t": "クラシック", "modes.m2.p": "九戦、三人の守窓人、真夜中の競売、第九戦で終局。オンチェーン対局と同じルールで、すぐに遊べる。",
    "modes.m3.t": "巡礼", "modes.m3.b": "CKB 上", "modes.m3.p": "一局を CKB に記録する。シードはブロックから生まれ、結果は誰でも再計算できる。",
    "modes.m4.t": "神選の試練", "modes.m4.b": "PvP", "modes.m4.p": "二人が同じシードで遊び、チェーン上でコミット、公開、精算する。賭けるのは本命契頁。",
    "modes.m5.t": "カード工房", "modes.m5.p": "花庭の絵巻、星軌儀、蝕夜の絵巻、鍍金の聖銀。視差ホロと箔押しの四つのカードセット。",
    "modes.m6.t": "入夜の導き", "modes.m6.p": "役、契頁、守窓人を一歩ずつ。数分で卓につける。",
    "chain.kicker": "刻印", "chain.title": "ゲームのすべてがチェーン上に",
    "chain.p1.t": "終えた一局が、そのまま証になる", "chain.p1.p": "ルールエンジンがチェーン上のコントラクトで対局を再計算する。得点は偽れない。",
    "chain.p2.t": "契頁は、手にした者だけのもの", "chain.p2.p": "契頁とカードセットはウォレットの中のオンチェーン資産。取引も、対決の賭けも、収集もできる。",
    "chain.p3.t": "いま目にしているものさえ、チェーンから生まれた", "chain.p3.p": "ゲームファイルはすべて CKBFS にある。「聖堂へ」を押すと、一件ずつ読み出し、指紋を照合して動かす。",
    "chain.p4.t": "ウォレットなしでも遊べる", "chain.p4.p": "クラシック、長夜の契約、入夜の導きにウォレットは要らない。",
    "chain.note": "現在は CKB テストネットで稼働中。テストコインに価値はありません。",
    "gallery.kicker": "絵巻", "gallery.title": "聖堂の一夜", "gallery.faces": "五十二枚の札、四つの紋：日輪、新月、荊棘、聖骸。",
    "music.kicker": "聖歌", "music.title": "十二番の変奏", "music.credit": "César da Rocha「Fantasy Choir 2」（CC0）をもとに編曲。音楽は場面ごとに途切れなく移り変わる。",
    "faq.kicker": "Q&A", "faq.title": "夜が来る前に",
    "faq.q1": "ウォレットは必要？", "faq.a1": "クラシック、長夜の契約、入夜の導きには不要です。オンチェーン対局、対決、カードセットの購入には JoyID や MetaMask などの CKB ウォレットが必要です。",
    "faq.q2": "お金はかかる？", "faq.a2": "ゲームは無料です。CKB テストネットで動いており、テストコインに価値はなく、フォーセットで無料でもらえます。新しいプレイヤーには支援金もあります。",
    "faq.q3": "初回に数秒かかるのはなぜ？", "faq.a3": "ゲームは CKB ブロックチェーンから一件ずつ読み出され、すべてのファイルの指紋を照合しているからです。読んだファイルはキャッシュされ、次回はほぼすぐに開きます。高速版もあります。",
    "faq.q4": "スマホで遊べる？", "faq.a4": "横向きなら遊べます。最良の体験にはパソコンのブラウザをおすすめします。",
    "faq.q5": "オープンソース？", "faq.a5": "ルールエンジン、コントラクト、サイトのコードは GitHub で公開しています（Apache-2.0）。",
    "final.title": "火はまだ消えていない",
    "foot.docs": "オンチェーンの仕組み", "foot.credits": "クレジット", "foot.fine": "© 2026 EMBERS · 灰燼聖堂。コードは Apache-2.0 で公開。",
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
  const meta = { zh: ["zh-CN", "EMBERS · 灰烬圣堂"], en: ["en", "EMBERS · The Ashen Cathedral"], ja: ["ja", "EMBERS · 灰燼聖堂"] };
  let lang = "";
  try { lang = JSON.parse(localStorage.getItem("embers.offline.lang")) || ""; } catch {}
  if (!meta[lang]) { const n = (navigator.language || "en").toLowerCase(); lang = n.startsWith("zh") ? "zh" : n.startsWith("ja") ? "ja" : "en"; }
  function setLang(l) {
    lang = l;
    // The game reads the same key, so the choice carries over into it.
    try { localStorage.setItem("embers.offline.lang", JSON.stringify(l)); } catch {}
    const dict = l === "en" ? EN : l === "ja" ? JA : ZH;
    $$("[data-t]").forEach((el) => { const v = dict[el.dataset.t]; if (v != null) el.textContent = v; });
    // Links to a page that exists in Chinese and in English (the framework guide).
    $$("[data-href-en]").forEach((a) => (a.href = l === "zh" ? a.dataset.hrefZh : a.dataset.hrefEn));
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

  // ---- clips: muted loops that play while on screen ----
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || !!(navigator.connection && navigator.connection.saveData);
  const load = (v) => { if (!v.getAttribute("src")) v.src = v.dataset.src; };
  const vio = new IntersectionObserver((es) => es.forEach((e) => {
    const v = e.target;
    if (e.isIntersecting) { load(v); v.play().catch(() => {}); } else if (!v.paused) v.pause();
  }), { threshold: 0.35 });
  $$("video[data-src]").forEach((v) => {
    if (v.classList.contains("hero-video")) return;
    // Reduced motion or data saver: nothing plays by itself; the player starts it.
    if (calm) { load(v); v.controls = true; return; }
    vio.observe(v);
  });
  // The hero's background loop: wide screens only, once the page has loaded; the art shows until it plays.
  const hv = $(".hero-video");
  if (hv && !calm && matchMedia("(min-width: 900px)").matches) {
    const start = () => setTimeout(() => {
      load(hv);
      hv.addEventListener("playing", () => hv.closest(".hero").classList.add("playing"), { once: true });
      hv.play().catch(() => {});
    }, 700);
    if (document.readyState === "complete") start(); else addEventListener("load", start, { once: true });
    new IntersectionObserver(([e]) => { if (!hv.getAttribute("src")) return; if (e.isIntersecting) hv.play().catch(() => {}); else hv.pause(); }).observe(hv);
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

  // ---- films: chapter marks jump to their moment
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-seek]");
    if (!b) return;
    const v = b.closest(".film")?.querySelector("video");
    if (!v) return;
    const t = Number(b.dataset.seek);
    // With preload="none" a seek before the metadata is in is reset: load it first, then seek and play.
    const go = () => { v.currentTime = t; v.play().catch(() => {}); };
    if (v.readyState >= 1) go();
    else { v.addEventListener("loadedmetadata", go, { once: true }); v.preload = "metadata"; v.load(); }
  });
})();
