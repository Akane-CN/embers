// Builds a game pack (docs/FRAMEWORK.md): its rules into an engine, the bots over them if asked, then its page.
//   node packs/build.mjs <name>               packs/<name>/dist/output/<file>.html, one file for offline play
//   node packs/build.mjs <name> --web         packs/<name>/dist/web/, the hosted site
//   node packs/build.mjs <name> --sim [runs]  also play the bots under its rules (each Rate) and print clear rates
//   node packs/build.mjs <name> --rules       only the rules and the engine (no page)
// Needs Rust (with the wasm32-unknown-unknown target) for a pack with rules of its own, and Bun for the page.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const [name, ...flags] = process.argv.slice(2)
if (!name) {
  console.error('usage: node packs/build.mjs <name> [--web] [--sim [runs]] [--rules]')
  process.exit(2)
}
const dir = path.join(here, name), engine = path.join(here, '../engine'), client = path.join(here, '../client')
if (!fs.existsSync(path.join(dir, 'pack.json'))) throw Error(`no pack at ${dir} (it needs a pack.json)`)
const run = (cmd, args, cwd, env = {}) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } })
const build = path.join(dir, 'build'), target = path.join(build, 'target'), generated = path.join(build, 'generated.rs')

if (fs.existsSync(path.join(dir, 'rules'))) {
  // The rules: checked and resolved (with what the pack extends) by embers-pack, then the engine built from them.
  fs.mkdirSync(build, { recursive: true })
  run('cargo', ['run', '-q', '--release', '-p', 'embers-pack', '--target-dir', target, '--', dir, '--out', generated, '--json', path.join(build, 'rules.json')], engine)
  const rules = JSON.parse(fs.readFileSync(path.join(build, 'rules.json'), 'utf8'))
  // The page lays out the cards by id: the deployed slot has 14 pages and the Long Night 41 (6 Ledger cards, 30
  // Borrowed pages, 5 legendary). A pack changes what they are and do, not how many there are.
  const want = { v3: 14, v4: 41 }
  for (const [v, n] of Object.entries(want)) {
    if (rules[v].pages.length !== n) throw Error(`${name}: rules ${v} has ${rules[v].pages.length} pages; the page needs ${n}`)
  }
  run('cargo', ['build', '-q', '--release', '-p', 'embers-bridge', '--target', 'wasm32-unknown-unknown', '--target-dir', target], engine, { EMBERS_RULES: generated })
  fs.copyFileSync(path.join(target, 'wasm32-unknown-unknown/release/embers_bridge.wasm'), path.join(build, 'bridge.wasm'))
  console.log(`${name}: rules → ${path.relative(process.cwd(), generated)}, engine → ${path.relative(process.cwd(), path.join(build, 'bridge.wasm'))}`)
  const sim = flags.indexOf('--sim')
  if (sim >= 0) {
    const runs = /^\d+$/.test(flags[sim + 1] || '') ? flags[sim + 1] : '400'
    for (let rate = 0; rate < rules.v4.rates.length; rate++) {
      console.log(`\n${name}: Long Night rules, Rate ${rate}, the builder bot`)
      run('cargo', ['run', '-q', '--release', '-p', 'embers-sim', '--bin', 'embers-sim', '--target-dir', target, '--', runs], engine, { EMBERS_RULES: generated, RULES: '4', RATE: String(rate), BOTS: 'builder' })
    }
  }
}
if (!flags.includes('--rules')) {
  run('bun', ['build.mjs', ...(flags.includes('--web') ? ['--web'] : [])], client, { PACK: dir })
  console.log(`${name}: page → ${path.relative(process.cwd(), path.join(dir, 'dist'))}`)
}
