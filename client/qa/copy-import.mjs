// Brings an edited copy file (from qa/copy-export.mjs) back into the sources. Each entry is matched by its id
// against the export it was edited from (the base), so an entry that was not touched changes nothing, and every
// changed text is written where that text lives: the t(zh, en) pairs, the Japanese dictionary, the pages and
// curses, the card titles, the official site and the CKBFS loader. Numbers in a changed text must stay the same.
//   cd client && node qa/copy-import.mjs edited.txt [../docs/copy/embers-copy.txt] [--allow ID,…]  (then re-run copy-export)
// The game's texts are written where they live: the t(zh, en) pairs in the code; the cards' texts, the Japanese and
// the card titles in the pack (PACK, default packs/embers: client/content.json, strings.json, cards.json).
import fs from 'node:fs'
import path from 'node:path'
import { loadPack, writeCards, writeContent, writeStrings } from '../pack.mjs'
// The pack the edit goes into (PACK, default packs/embers): its own client files are rewritten.
const P = loadPack(), own = (f, empty) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : empty)

// --allow ID,ID: entries whose numbers may change (a count in a sentence, not a rule's number).
const argv = process.argv.slice(2), at = argv.indexOf('--allow')
const allowed = new Set(at >= 0 ? argv.splice(at, 2)[1].split(',') : [])
const [edited, baseFile = '../docs/copy/embers-copy.txt'] = argv
if (!edited) { console.error('usage: node qa/copy-import.mjs edited.txt [base.txt]'); process.exit(2) }
const parse = (f) => {
  const d = new Map(); let cur = null
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\[([A-Z][^\]\s]*)\]/); if (m) { cur = { id: m[1] }; d.set(m[1], cur); continue }
    const k = { '中：': 'zh', '英：': 'en', '日：': 'ja' }[line.slice(0, 2)]
    if (cur && k) cur[k] = line.slice(2).replace(/\r$/, '')
  }
  return d
}
const base = parse(baseFile), next = parse(edited)
const problems = []
const nums = (s) => (s || '').match(/[+\-−×x]?\d+(?:\.\d+)?%?/g)?.sort().join(' ') || ''
const changes = []
for (const [id, b] of base) {
  const e = next.get(id); if (!e) { problems.push(`${id}: missing from the edited file`); continue }
  const c = { id, old: b, now: { zh: e.zh ?? b.zh, en: e.en ?? b.en, ja: e.ja ?? b.ja } }
  if (['zh', 'en', 'ja'].every((f) => c.now[f] === b[f])) continue
  for (const f of ['zh', 'en', 'ja']) if (c.now[f] !== b[f] && nums(c.now[f]) !== nums(b[f]) && !allowed.has(id)) problems.push(`${id} ${f}: numbers changed (${b[f]} → ${c.now[f]})`)
  changes.push(c)
}
for (const id of next.keys()) if (!base.has(id)) problems.push(`${id}: not in the base export`)
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }

// ---- edits by position, applied per file from the end ----
const edits = new Map()
const src = (f) => fs.readFileSync(f, 'utf8')
const edit = (f, start, end, text) => { if (!edits.has(f)) edits.set(f, []); edits.get(f).push([start, end, text]) }
const quote = (q, s) => q + s.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), '\\' + q).replace(/\n/g, '\\n') + q
const done = new Set(), miss = (c, why) => problems.push(`${c.id}: ${why}`)

// Literals with their positions (the reader of qa/copy-export.mjs, keeping where each string sits).
function lit(s, i) {
  const q = s[i]; if (q !== "'" && q !== '"' && q !== '`') return null
  let j = i + 1, v = ''
  while (j < s.length && s[j] !== q) { if (s[j] === '\\') { v += s[j] + s[j + 1]; j += 2; continue } if (q === '`' && s[j] === '$' && s[j + 1] === '{') return null; v += s[j]; j++ }
  return { v: eval(q + v + q), q, start: i, end: j + 1 }
}
function vals(s, i) {
  while (/\s/.test(s[i])) i++
  const l = lit(s, i); if (l) return { list: [l], end: l.end }
  if (s[i] !== '[') return null
  let j = i + 1; const list = []
  for (;;) {
   while (/\s/.test(s[j])) j++
   if (s[j] === ']') { j++; if (s[j] === '[') { let d = 0; for (; j < s.length; j++) { if (s[j] === '[') d++; else if (s[j] === ']' && !--d) { j++; break } } } return { list, end: j } }
   const x = lit(s, j); if (!x) return null; list.push(x); j = x.end; while (/\s/.test(s[j])) j++; if (s[j] === ',') j++
  }
}

// G: every t(zh, en) whose pair at some index is the entry's (zh, en); a changed English is renamed in each of them
// (and its Japanese key follows below).
const games = new Map(changes.filter((c) => c.id[0] === 'G').map((c) => [c.old.en + '\0' + c.old.zh, c]))
const files = [...fs.readdirSync('src').map((f) => 'src/' + f), ...fs.readdirSync('.').filter((f) => f.endsWith('.js'))].filter((f) => f.endsWith('.js'))
for (const f of files) {
  const s = src(f), re = /(?<![\w$.])t\(/g; let m
  while ((m = re.exec(s))) {
    const a = vals(s, m.index + 2); if (!a) continue
    let k = a.end; while (/\s/.test(s[k])) k++; if (s[k] !== ',') continue
    const b = vals(s, k + 1); if (!b) continue
    a.list.forEach((z, i) => {
      const e = b.list[i], c = e && games.get(e.v + '\0' + z.v); if (!c) return
      if (c.now.zh !== c.old.zh) edit(f, z.start, z.end, quote(z.q, c.now.zh))
      if (c.now.en !== c.old.en) edit(f, e.start, e.end, quote(e.q, c.now.en))
      done.add(c.id)
    })
  }
}

// P, D, C: rows of the pack's client/content.json, by index; a P row is [zh name, en name, zh effect, en effect].
const content = own(P.files.content, {})
const lists = { P: 'catalog', D: 'deployed', C: 'curses' }
for (const c of changes.filter((c) => 'PDC'.includes(c.id[0]))) {
  const [, n, part] = c.id.match(/^[PDC](\d+)(?:-(.))?/), list = lists[c.id[0]], row = P.content[list]?.[+n]
  const at = c.id[0] === 'P' && part === '效' ? 2 : 0
  if (!row || row[at] !== c.old.zh || row[at + 1] !== c.old.en) { miss(c, `row ${n} of ${list} no longer matches`); continue }
  const next = row.slice(); next[at] = c.now.zh; next[at + 1] = c.now.en
  // A pack's own full list is edited in place; a pack that patches its base's list gets this row in its patch.
  if (Array.isArray(content[list])) content[list][+n] = next
  else content[list] = { ...(content[list] || {}), [n]: next }
  done.add(c.id)
}

// K, M, S: the card titles, music and card sets; none of their Chinese or English is edited here yet.
for (const c of changes.filter((c) => 'KMS'.includes(c.id[0]))) {
  if (c.now.zh !== c.old.zh || (c.id[0] !== 'K' && c.now.en !== c.old.en)) { miss(c, 'card titles, music and card sets are edited by hand'); continue }
  if (c.id[0] !== 'K') done.add(c.id)
}

// Japanese: keyed by English, so it follows a renamed English text; card titles by card id. The pack's own
// client/strings.json "ja", kept in its order (a new key goes first).
const strings = own(P.files.strings, { zh: {}, en: {}, ja: {} })
let ja = Object.entries(strings.ja || {})
const keyAt = { has: (k) => ja.some(([x]) => x === k) }
const renameKey = (from, to) => { ja = ja.map(([k, v]) => [k === from ? to : k, v]) }
const dropKey = (k) => { ja = ja.filter(([x]) => x !== k) }
// Entries that share an English text share its Japanese; where the edit gives one of them its own, that one gets
// an "English@Chinese" key (main.js looks that up first).
const groups = new Map()
for (const b of base.values()) {
  if ('KWL'.includes(b.id[0])) continue
  const c = changes.find((c) => c.id === b.id), now = c ? c.now : b
  if (!groups.has(now.en)) groups.set(now.en, []); groups.get(now.en).push({ b, c, now })
}
const setKey = (key, value) => {
  if (keyAt.has(key)) ja = ja.map(([k, v]) => [k, k === key ? value : v])
  else ja = [[key, value], ...ja]
}
for (const [en, list] of groups) {
  if (!list.some((x) => x.c && (x.c.now.ja !== x.c.old.ja || x.c.now.en !== x.c.old.en || x.c.now.zh !== x.c.old.zh))) continue
  const plain = list[0].now.ja
  const renamed = list.find((x) => x.c && x.c.old.en !== en)
  if (renamed && !keyAt.has(en) && keyAt.has(renamed.c.old.en) && !groups.has(renamed.c.old.en)) renameKey(renamed.c.old.en, en)
  if (plain) setKey(en, plain)
  for (const x of list) {
    const ctx = en + '@' + x.now.zh, old = en + '@' + (x.c ? x.c.old.zh : x.now.zh)
    if (old !== ctx && keyAt.has(old)) renameKey(old, ctx)
    if (x.now.ja !== plain && x.now.ja) setKey(ctx, x.now.ja)
    else if (keyAt.has(ctx)) dropKey(ctx)
  }
}
// Card titles: the pack's client/cards.json ("ja" of each card).
const titles = changes.filter((c) => c.id[0] === 'K' && c.now.ja !== c.old.ja)
const cards = own(P.files.cards, null)
for (const c of titles) {
  const i = +c.id.slice(1)
  if (Array.isArray(cards)) cards[i] = { ...cards[i], ja: c.now.ja }
  else miss(c, 'this pack has no cards.json of its own to write the title into')
}
for (const c of changes.filter((c) => c.id[0] === 'K')) done.add(c.id)

// W: the official site; Chinese in index.html (data-t), English and Japanese in site.js.
const site = '../site/index.html', siteJs = '../site/site.js', html = src(site), sj = src(siteJs)
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const dictAt = (s, head) => { const i = s.indexOf(head); let d = 0, j = s.indexOf('{', i); const from = j; for (; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && !--d) break } return [from, j] }
const once = (s, [from, to], needle) => { const a = s.indexOf(needle, from); return a < 0 || a > to || (s.indexOf(needle, a + 1) >= 0 && s.indexOf(needle, a + 1) < to) ? -1 : a }
const siteDicts = { en: dictAt(sj, 'const EN = {'), ja: dictAt(sj, 'const JA = {') }
for (const c of changes.filter((c) => c.id[0] === 'W')) {
  const k = c.id.slice(2)
  if (c.now.zh !== c.old.zh) {
    const re = new RegExp(`data-t="${k.replace(/\./g, '\\.')}"[^>]*>`, 'g'); let m, hits = 0
    while ((m = re.exec(html))) { const at = m.index + m[0].length; if (html.startsWith(esc(c.old.zh) + '<', at)) { edit(site, at, at + esc(c.old.zh).length, esc(c.now.zh)); hits++ } }
    if (!hits) { miss(c, 'Chinese not found in site/index.html'); continue }
  }
  let ok = true
  for (const f of ['en', 'ja']) {
    if (c.now[f] === c.old[f]) continue
    const needle = JSON.stringify(k) + ': ' + JSON.stringify(c.old[f]), a = once(sj, siteDicts[f], needle)
    if (a < 0) { miss(c, `${f} not found once in site/site.js`); ok = false; continue }
    edit(siteJs, a, a + needle.length, JSON.stringify(k) + ': ' + JSON.stringify(c.now[f]))
  }
  if (ok) done.add(c.id)
}

// L: the CKBFS loader's words, one dictionary per language.
const loader = '../game/public/ckbfs/loader.js', ls = src(loader), lw = dictAt(ls, 'const W = {')
const langAt = (l) => { const i = ls.indexOf(`    ${l}: {`, lw[0]); return [i, ls.indexOf('\n    },', i)] }
for (const c of changes.filter((c) => c.id[0] === 'L')) {
  let ok = true
  for (const f of ['zh', 'en', 'ja']) {
    if (c.now[f] === c.old[f]) continue
    const r = langAt(f), a = once(ls, r, JSON.stringify(c.old[f]))
    if (a < 0) { miss(c, `${f} not found once in the loader`); ok = false; continue }
    edit(loader, a, a + JSON.stringify(c.old[f]).length, JSON.stringify(c.now[f]))
  }
  if (ok) done.add(c.id)
}

for (const c of changes) if (!done.has(c.id) && !problems.some((p) => p.startsWith(c.id + ':'))) miss(c, 'not found in the sources')
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
for (const [f, list] of edits) {
  let s = src(f)
  list.sort((a, b) => b[0] - a[0]).forEach(([a, b, text], i) => { if (i && b > list[i - 1][0]) throw new Error('overlapping edits in ' + f); s = s.slice(0, a) + text + s.slice(b) })
  fs.writeFileSync(f, s)
}
// A renamed English text leaves its old Japanese key behind; drop it when no text and no source literal uses it.
const after = new Set([...groups.keys()]), sources = files.map(src).join('\n')
for (const c of changes) {
  const was = c.old.en
  if (was === c.now.en || after.has(was) || !keyAt.has(was) || sources.includes(JSON.stringify(was)) || sources.includes(quote("'", was))) continue
  dropKey(was)
}
const written = [...edits.keys()].map((f) => path.normalize(f))
if (changes.some((c) => 'PDC'.includes(c.id[0]))) { writeContent(P.files.content, content); written.push(P.files.content) }
strings.ja = Object.fromEntries(ja)
writeStrings(P.files.strings, strings); written.push(P.files.strings)
if (titles.length && cards) { writeCards(P.files.cards, cards); written.push(P.files.cards) }
const by = {}; for (const c of changes) by[c.id[0]] = (by[c.id[0]] || 0) + 1
console.log(JSON.stringify({ changed: changes.length, by, files: written.map((f) => path.relative(process.cwd(), f)) }))
