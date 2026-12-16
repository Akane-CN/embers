// Records which files of the built page (client/web) each stage asks for, in order, and writes
// order.json: the order publish-site.mts lays files out on chain, so that a stage's files sit in
// neighbouring transactions. Paths lose their content hash (art/court.*.webp), so the order stays
// valid across builds. Run after `bun build.mjs --web`:  node scripts/ckbfs/order.mjs
import { createRequire } from 'node:module'
import http from 'node:http'
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const { chromium } = createRequire(import.meta.url)('playwright')
const web = join(here, '../../client/web')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.json': 'application/json', '.css': 'text/css' }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (p.endsWith('/')) p += 'index.html'
  const f = join(web, p)
  if (!f.startsWith(web) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
  res.end(readFileSync(f))
}).listen(0)
const base = `http://127.0.0.1:${server.address().port}/`
const pattern = (path) => path.replace(/\.[0-9a-f]{10}(\.\w+)$/, '.*$1')

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const seen = new Map()
let stage = 'boot'
page.on('request', (r) => {
  const u = new URL(r.url())
  if (!u.href.startsWith(base)) return
  const p = pattern(u.pathname.slice(1) || 'index.html')
  if (!seen.has(p)) seen.set(p, stage)
})
const press = async (k) => {
  await page.waitForSelector(`#hits [data-k="${k}"]`, { timeout: 15000 })
  await page.click(`#hits [data-k="${k}"]`)
  await page.waitForTimeout(600)
}
await page.goto(base)
await page.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 60000 })
await page.waitForTimeout(6000)
stage = 'table'
await press('vlaunch'); await press('vbook2'); await press('vstart')
await page.waitForTimeout(6000)
await page.keyboard.press('1'); await page.keyboard.press('Enter')
await page.waitForTimeout(5000)
await browser.close(); server.close()

const order = [...seen].map(([path, stage]) => ({ path, stage }))
writeFileSync(join(here, 'order.json'), JSON.stringify(order, null, 1) + '\n')
const count = (s) => order.filter((o) => o.stage === s).length
console.log(`boot ${count('boot')} files, table ${count('table')} files → scripts/ckbfs/order.json`)
