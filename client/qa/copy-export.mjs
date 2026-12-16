// Exports every text a player can read (the game, the pages and curses, the card titles, the music and
// card sets, the official site, the CKBFS loader) into one plain-text file for editing, with Chinese,
// English and Japanese side by side under a stable id, and a map from each id to where it lives.
//   cd client && node qa/copy-export.mjs ../docs/copy
import fs from 'node:fs'
import path from 'node:path'

const out = process.argv[2] || '../docs/copy'
const here = process.cwd()
const read = (f) => fs.readFileSync(path.join(here, f), 'utf8')

// ---- t(zh, en) pairs in the game's sources (the same reader as qa/lang.mjs) ----
const files = [...fs.readdirSync('src').map((f) => 'src/' + f), ...fs.readdirSync('.').filter((f) => f.endsWith('.js'))].filter((f) => f.endsWith('.js') && !f.endsWith('lang-ja.js'))
function lit(src, i) {
  const q = src[i]; if (q !== "'" && q !== '"' && q !== '`') return null
  let j = i + 1, v = ''
  while (j < src.length && src[j] !== q) { if (src[j] === '\\') { v += src[j] + src[j + 1]; j += 2; continue } if (q === '`' && src[j] === '$' && src[j + 1] === '{') return null; v += src[j]; j++ }
  return [eval(q + v + q), j + 1]
}
function arr(src, i) { if (src[i] !== '[') return null; let j = i + 1, o = []; for (;;) { while (/\s/.test(src[j])) j++; if (src[j] === ']') return [o, j + 1]; const l = lit(src, j); if (!l) return null; o.push(l[0]); j = l[1]; while (/\s/.test(src[j])) j++; if (src[j] === ',') j++ } }
function val(src, i) { while (/\s/.test(src[i])) i++; let v = lit(src, i) || arr(src, i); if (v && Array.isArray(v[0])) { let j = v[1]; if (src[j] === '[') { let d = 0; for (; j < src.length; j++) { if (src[j] === '[') d++; else if (src[j] === ']' && !--d) { j++; break } } v = [v[0], j] } } return v }
const lineOf = (src, i) => src.slice(0, i).split('\n').length
const game = new Map()
let dynamic = 0
for (const f of files) {
  const src = read(f)
  const re = /(?<![\w$.])t\(/g; let m
  while ((m = re.exec(src))) {
    const a = val(src, m.index + 2); if (!a) { dynamic++; continue }
    let k = a[1]; while (/\s/.test(src[k])) k++; if (src[k] !== ',') { dynamic++; continue }
    const b = val(src, k + 1); if (!b) { dynamic++; continue }
    const zs = [].concat(a[0]), es = [].concat(b[0])
    zs.forEach((z, i) => { const e = es[i]; if (e == null || !String(e).trim()) return; const key = e + '\u0000' + z; if (!game.has(key)) game.set(key, { zh: z, en: e, where: `${f}:${lineOf(src, m.index)}` }) })
  }
}
const { JA, JA_TITLES } = Function(read('src/lang-ja.js') + ';return {JA,JA_TITLES}')()
const ja = (e, z) => JA[e + '@' + z] ?? JA[e] ?? ''

// ---- the pages (契页), the v0.3 pages, the curses ----
const folio = read('src/folio.js')
const block = (name) => { const i = folio.indexOf(`const ${name}=[`); let d = 0, j = folio.indexOf('[', i); const s = j; for (; j < folio.length; j++) { if (folio[j] === '[') d++; else if (folio[j] === ']' && !--d) break } return folio.slice(s, j + 1) }
const rows = (src) => [...src.matchAll(/\[((?:'(?:[^'\\]|\\.)*'\s*,?\s*)+)\]/g)].map((m) => [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1].replace(/\\'/g, "'")))
const catalog = rows(block('catalog'))
const deployed = rows(block('deployed'))
const curses = rows(block('curses'))

// ---- card titles, music, card sets ----
const cards = JSON.parse(read('cards.json'))
const tunes = [...read('src/soundtrack.js').matchAll(/\['(\w+)','(12[^']*)','([^']*)'\]/g)].map((m) => [m[2], m[3]])
const sets = [...read('skins.js').matchAll(/\['([^']*)','([^']*)',\d+\]/g)].map((m) => [m[1], m[2]])

// ---- the official site and the loader ----
const site = fs.readFileSync(path.join(here, '../site/index.html'), 'utf8')
const siteJs = fs.readFileSync(path.join(here, '../site/site.js'), 'utf8')
const dict = (name) => { const i = siteJs.indexOf(`const ${name} = {`); let d = 0, j = siteJs.indexOf('{', i); const s = j; for (; j < siteJs.length; j++) { if (siteJs[j] === '{') d++; else if (siteJs[j] === '}' && !--d) break } return Function('return ' + siteJs.slice(s, j + 1))() }
const siteEn = dict('EN'), siteJa = dict('JA')
const siteZh = new Map([...site.matchAll(/data-t="([^"]+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2].replace(/&amp;/g, '&')]))
const loaderSrc = fs.readFileSync(path.join(here, '../game/public/ckbfs/loader.js'), 'utf8')
const W = Function('roman', 'const W = ' + loaderSrc.slice(loaderSrc.indexOf('const W = {') + 10, loaderSrc.indexOf('}[lang];') + 1) + '; return W')((n) => 'Ⅶ')

// ---- writing ----
const entries = []
const add = (section, id, zh, en, jaText, where) => entries.push({ section, id, zh, en, ja: jaText, where })
let n = 0
for (const p of game.values()) add('一、游戏界面', 'G' + String(++n).padStart(4, '0'), p.zh, p.en, ja(p.en, p.zh), p.where)
catalog.forEach((r, i) => { add('二、契页（长夜契约规则）', `P${String(i).padStart(2, '0')}-名`, r[0], r[1], ja(r[1]), `src/folio.js catalog ${i}`); if (r[2]) add('二、契页（长夜契约规则）', `P${String(i).padStart(2, '0')}-效`, r[2], r[3], ja(r[3]), `src/folio.js catalog ${i}`) })
deployed.forEach((r, i) => add('三、契页效果（v0.3 已部署规则）', `D${String(i).padStart(2, '0')}`, r[0], r[1], ja(r[1]), `src/folio.js deployed ${i}`))
curses.forEach((r, i) => add('四、诅咒', `C${String(i).padStart(2, '0')}`, r[0], r[1], ja(r[1]), `src/folio.js curses ${i}`))
cards.forEach((c, i) => add('五、卡牌标题（52 张）', `K${String(i).padStart(2, '0')}`, c.title, `${c.suit} ${c.rank}`, JA_TITLES[i] || '', `cards.json ${i}（英文界面显示花色与点数）`))
tunes.forEach((r, i) => add('六、配乐与卡面套装', `M${i}`, r[0], r[1], ja(r[1]), 'src/soundtrack.js'))
sets.forEach((r, i) => add('六、配乐与卡面套装', `S${i}`, r[0], r[1], ja(r[1]), 'skins.js'))
for (const [k, zh] of siteZh) add('七、官方网站', 'W-' + k, zh, siteEn[k] ?? '', siteJa[k] ?? '', 'site/index.html · site/site.js')
const flat = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => Array.isArray(v) ? v.map((x, i) => [`${pre}${k}.${i}`, x]) : typeof v === 'string' ? [[pre + k, v]] : [])
const lz = new Map(flat(W.zh)), le = new Map(flat(W.en)), lj = new Map(flat(W.ja))
for (const [k, zh] of lz) add('八、链上加载页', 'L-' + k, zh, le.get(k) ?? '', lj.get(k) ?? '', 'game/public/ckbfs/loader.js')

fs.mkdirSync(out, { recursive: true })
const head = `余烬 EMBERS · 全部文案（中 / 英 / 日）
导出时间：${new Date().toISOString().slice(0, 10)}　·　共 ${entries.length} 条

怎么改：
· 每条以 [编号] 开头，下面三行是「中：」「英：」「日：」。直接改冒号后面的文字即可。
· 请不要改动 [编号] 和「中：」「英：」「日：」这几个标记，改好后整份文件交回，程序按编号导回游戏。
· 「位置：」只是告诉你这句在哪个文件，供参考，不用改。
· 文字里的数字、符号（如 +4、×1.5、E、%）多半是规则数值，改动前请确认含义不变。
· 一句话里出现的多个空格是界面排版用的间隔（例如「本夜守窗人   ·   」），请保留。
· 带变量的句子（含数字或名字拼接）有 ${dynamic} 处没有列出，它们由程序拼成，若需修改请告诉我们。

术语表（官方用词）：光值 light · 倍率 mult · 余火 Fire (E) · 烬痕 Cinder Marks · 契页 pages · 守窗人 Warden · 拍卖行 auction
· 添火 Stoke 添火（局内核心操作，取代「燃火」与误用的「拨火」）· 增弃 Extra discard / Discard +1 捨て追加（旧称 Rake / 拨火）
· 讨债人 Collector 取り立て人（战斗对手的统称，氛围文字保留）· 鸦面藏家 Raven Hoarder 鴉面の蒐集家（拍卖行的对手，非战斗对手）
· 灰烬圣堂 The Ashen Cathedral 灰燼聖堂 · 蔷薇窗 Rose Window 薔薇窓 · 拍卖行标题（日）燼金の競売
花色：日轮 Sol · 新月 Luna · 荆棘 Spina · 圣骸 Ossa
`
let text = head, section = ''
for (const e of entries) {
  if (e.section !== section) { section = e.section; text += `\n\n==================== ${section} ====================\n` }
  text += `\n[${e.id}]　位置：${e.where}\n中：${e.zh}\n英：${e.en}\n日：${e.ja}\n`
}
fs.writeFileSync(path.join(out, 'embers-copy.txt'), text)
fs.writeFileSync(path.join(out, 'embers-copy.map.json'), JSON.stringify(entries.map(({ id, where, zh, en }) => ({ id, where, zh, en })), null, 1) + '\n')
const by = {}; for (const e of entries) by[e.section] = (by[e.section] || 0) + 1
console.log(JSON.stringify({ entries: entries.length, dynamic, by, missingJa: entries.filter((e) => !e.ja).length }, null, 1))
