// Checks a pack's card texts against its rules: every number a page's text states must be one its rule has (a price,
// a Mult, ×1.5, a 1-in-6 chance…). A number the rule does not have means the text was not updated with the rule.
//   cd client && node qa/pack-check.mjs            the Embers pack
//   PACK=../packs/x node qa/pack-check.mjs         another (after node packs/build.mjs x, for a pack that extends)
import fs from 'node:fs'
import path from 'node:path'
import { loadPack } from '../pack.mjs'

const P = loadPack()
const resolved = path.join(P.dir, 'build/rules.json')
const rulesOf = () => {
  if (fs.existsSync(resolved)) return JSON.parse(fs.readFileSync(resolved, 'utf8'))
  let d = P.dir
  for (;;) {
    if (fs.existsSync(path.join(d, 'rules/v4.json')) && !JSON.parse(fs.readFileSync(path.join(d, 'pack.json'), 'utf8')).extends) break
    const m = JSON.parse(fs.readFileSync(path.join(d, 'pack.json'), 'utf8'))
    if (!m.extends) throw Error('no rules found')
    d = path.resolve(d, '..', m.extends)
  }
  const r = (f) => JSON.parse(fs.readFileSync(path.join(d, 'rules', f), 'utf8'))
  return { v3: r('v3.json'), v4: r('v4.json') }
}
const rules = rulesOf()
// The numbers a page's rule has, as a text could write them: whole numbers, hundredths as multipliers (130 → 1.3,
// and what they add above 1: 0.3), and what an amount's fraction reads as.
function numbersOf(page) {
  const out = new Set()
  const add = (n) => out.add(String(+Math.abs(+n).toFixed(2)))
  const walk = (v, k) => {
    if (typeof v === 'number') {
      add(v)
      if (k === 'Times' || k === 'TimesAmount' || (k === 'base' && v >= 100)) { add(v / 100); add(v / 100 - 1) }
      return
    }
    if (v === 'GainDiscard' || v === 'LevelPlayedHand') return add(1)
    if (Array.isArray(v)) return v.forEach((x) => walk(x, k))
    if (v && typeof v === 'object') {
      // An amount that grows: num (1 if not written) per den of something; ×Mult amounts are in hundredths.
      if (typeof v.per === 'string') {
        const num = v.num ?? 1, den = v.den ?? 1
        add(num); add(num / den); add(den)
        if (k === 'TimesAmount') add(num / den / 100)
      }
      if (v.OverkillEmbers) add(25)
      for (const [kk, x] of Object.entries(v)) walk(x, kk)
    }
  }
  walk(page)
  if ((page.hand_rules || []).includes('FourCards')) add(4)
  return out
}
const textNumbers = (s) => (s.match(/\d+(?:\.\d+)?/g) || []).map((n) => String(+n))
const problems = []
const check = (slot, i, texts) => {
  const page = rules[slot].pages[i]
  if (!page) return
  const have = numbersOf(page)
  for (const [lang, s] of texts) {
    if (!s) continue
    const odd = textNumbers(s).filter((n) => !have.has(n))
    if (odd.length) problems.push(`${slot} page ${i} (${page.key}) ${lang}: ${odd.join(', ')} not in its rule — "${s}"`)
  }
}
P.content.catalog.slice(0, rules.v4.pages.length).forEach((r, i) => check('v4', i, [['zh', r[2]], ['en', r[3]]]))
P.content.deployed.forEach((r, i) => check('v3', i, [['zh', r[0]], ['en', r[1]]]))
const shown = problems
console.log(shown.length ? shown.join('\n') : `${P.name}: every number in the cards' texts is one of their rules'`)
process.exitCode = shown.length ? 1 : 0
