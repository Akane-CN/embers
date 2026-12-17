// A game pack, as the page's build and tools read it (docs/FRAMEWORK.md). A pack is a folder packs/<name>/ with
//   pack.json            its name, the pack it extends (if any), the page's title and boot words
//   rules/               numbers.json, v3.json, v4.json: the rules (engine/crates/embers-pack turns them into Rust)
//   client/content.json  what the cards and the run say (catalog, deployed, curses)
//   client/strings.json  interface texts by language (ja: the whole page's Japanese; zh, en: overrides)
//   client/cards.json    the 52 playing cards: art file, titles
//   client/assets/       pictures and sound effects that replace or add to client/assets (same file names)
//   client/audio/        music that replaces client/audio (chapel, crown, vigil, march, pursuit, oath .mp3)
//   build/bridge.wasm    the engine built from this pack's rules (packs/build.mjs makes it)
// A pack that extends another takes everything from it and changes only what it gives: an object is merged key by
// key, and an object over a list ({"7": …}) replaces or merges those entries of the list.
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
export const defaultPack = path.resolve(here, '../packs/embers')
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const maybe = (f) => (fs.existsSync(f) ? json(f) : undefined)

export function over(base, top) {
  if (top === undefined) return base
  if (Array.isArray(base) && top && typeof top === 'object' && !Array.isArray(top)) {
    const a = base.slice()
    for (const [k, v] of Object.entries(top)) {
      if (!/^\d+$/.test(k)) throw Error(`expected list indexes, found "${k}"`)
      a[+k] = over(a[+k], v)
    }
    return a
  }
  if (base && typeof base === 'object' && !Array.isArray(base) && top && typeof top === 'object' && !Array.isArray(top)) {
    const o = { ...base }
    for (const [k, v] of Object.entries(top)) o[k] = over(base[k], v)
    return o
  }
  return top
}

const COVENANTS = ['None', 'Astral', 'Forge', 'Blood', 'Epitaph', 'Mirror', 'Nameless']

// What the page needs of the rules: each ruleset's numbers; v4's covenant (as an index) and rare pages by page id.
// `all` is {numbers, v3, v4}: a complete rules folder's files, or what embers-pack resolved for a pack that extends
// another (build/rules.json).
function rulesSummary(all) {
  const shared = all.numbers
  const one = (v) => {
    const r = all['v' + v]
    const numbers = over(shared, r.numbers)
    delete numbers.about
    return {
      numbers,
      covenant: r.pages.map((p) => COVENANTS.indexOf(p.covenant || 'None')),
      rare: r.pages.flatMap((p, i) => (p.auction === 'rare' ? [i] : [])),
      keys: r.pages.map((p) => p.key),
    }
  }
  return { v3: one(3), v4: one(4) }
}

export function loadPack(dir = process.env.PACK ? path.resolve(process.env.PACK) : defaultPack) {
  dir = path.resolve(dir)
  const manifest = json(path.join(dir, 'pack.json'))
  const base = manifest.extends ? loadPack(path.resolve(dir, '..', manifest.extends)) : null
  const client = (f) => path.join(dir, 'client', f)
  const has = (f) => fs.existsSync(f)
  const ownRules = has(path.join(dir, 'rules')), resolved = path.join(dir, 'build/rules.json')
  let rules
  if (ownRules && !base) {
    const r = (f) => json(path.join(dir, 'rules', f))
    rules = rulesSummary({ numbers: r('numbers.json'), v3: r('v3.json'), v4: r('v4.json') })
  } else if (ownRules) {
    if (!has(resolved)) throw Error(`${manifest.name}: its rules extend ${manifest.extends}'s; run node packs/build.mjs ${manifest.name} first (it resolves them into build/rules.json)`)
    rules = rulesSummary(json(resolved))
  } else rules = base.rules
  return {
    dir,
    name: manifest.name,
    isDefault: dir === defaultPack,
    page: over(base?.page, manifest.page),
    content: over(base?.content, maybe(client('content.json'))),
    strings: over(base?.strings, maybe(client('strings.json'))),
    cards: over(base?.cards, maybe(client('cards.json'))),
    // Overlays, base first: a later folder's file of the same name wins.
    assets: [...(base?.assets || [path.join(here, 'assets')]), ...(has(client('assets')) ? [client('assets')] : [])],
    audio: [...(base?.audio || [path.join(here, 'audio')]), ...(has(client('audio')) ? [client('audio')] : [])],
    rules,
    ownRules,
    bridge: has(path.join(dir, 'build/bridge.wasm')) ? path.join(dir, 'build/bridge.wasm') : base?.bridge,
    files: { content: client('content.json'), strings: client('strings.json'), cards: client('cards.json') },
  }
}

// Writing a pack's client files back, one entry a line (what qa/copy-import.mjs does after an edit).
const rows = (a) => '[\n' + a.map((r) => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]'
export function writeContent(file, c) {
  const head = Object.entries(c).filter(([k]) => !['catalog', 'deployed', 'curses'].includes(k)).map(([k, v]) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(v))
  const lists = ['catalog', 'deployed', 'curses'].filter((k) => c[k]).map((k) => '  ' + JSON.stringify(k) + ': ' + (Array.isArray(c[k]) ? rows(c[k]) : JSON.stringify(c[k])))
  fs.writeFileSync(file, '{\n' + [...head, ...lists].join(',\n') + '\n}\n')
}
export function writeStrings(file, s) {
  const dict = (d) => (Object.keys(d).length ? '{\n' + Object.entries(d).map(([k, v]) => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') + '\n  }' : '{}')
  const parts = Object.entries(s).map(([k, v]) => '  ' + JSON.stringify(k) + ': ' + (typeof v === 'object' ? dict(v) : JSON.stringify(v)))
  fs.writeFileSync(file, '{\n' + parts.join(',\n') + '\n}\n')
}
export function writeCards(file, cards) {
  fs.writeFileSync(file, '[\n' + cards.map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n')
}
