// Serves the game under ./app/ from the CKBFS site (format 2), a file at a time. The loader
// (./index.html) reads the index from CKB and hands it over; a file not cached yet is read from
// the transactions that carry it, checked against its sha256, cached and served. Pages under
// ./app/ hear about every transaction read ("ckbfs-tx" messages), to show it while they wait.
importScripts("./core.js");
const { Site } = self.EmbersCKBFS;
const CACHE = "embers-ckbfs-v2";
const scope = new URL(self.registration.scope);
const appRoot = new URL("app/", scope).pathname;
const META = new URL("__site.json", scope).href;
let site = null;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(Promise.all([self.clients.claim(), caches.delete("embers-ckbfs-site")])));

async function tell(message) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(message);
}

async function current() {
  if (site) return site;
  const hit = await (await caches.open(CACHE)).match(META);
  if (!hit) return null;
  const { rpc, index } = await hit.json();
  site = new Site({ rpc, index, onTx: (t) => tell({ type: "ckbfs-tx", ...t, read: { ...t.read } }) });
  return site;
}

const keyOf = (path) => new URL(path, new URL("app/", scope)).href;

async function fetchFile(s, path) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(keyOf(path));
  if (hit) return hit;
  const t0 = Date.now();
  const { bytes, type } = await s.file(path);
  const res = new Response(bytes, { headers: { "content-type": type, "content-length": String(bytes.length), "x-sha256": s.index.files[path].h } });
  await cache.put(keyOf(path), res.clone());
  tell({ type: "ckbfs-file", path, bytes: bytes.length, ms: Date.now() - t0 });
  return res;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(appRoot) || event.request.method !== "GET") return;
  event.respondWith(serve(event.request, url));
});

async function serve(request, url) {
  let path = decodeURIComponent(url.pathname.slice(appRoot.length));
  if (path === "" || path.endsWith("/")) path += "index.html";
  const s = await current();
  if (!s || !s.has(path)) {
    const hit = await (await caches.open(CACHE)).match(keyOf(path));
    if (hit) return hit;
    // No index yet (or the cache was cleared): back to the loader.
    if (request.mode === "navigate") return Response.redirect(scope.href, 302);
    return new Response("not in the CKBFS site", { status: 404 });
  }
  try {
    return await fetchFile(s, path);
  } catch (e) {
    tell({ type: "ckbfs-error", path, message: String((e && e.message) || e) });
    return new Response(String((e && e.message) || e), { status: 502 });
  }
}

self.addEventListener("message", (event) => {
  const m = event.data || {};
  if (m.type === "ckbfs-index") event.waitUntil(adopt(m));
  if (m.type === "ckbfs-prefetch") event.waitUntil(prefetch(m.groups || []));
});

/** A new index: keep the cached files whose bytes it still names, drop the rest. */
async function adopt({ rpc, index }) {
  const cache = await caches.open(CACHE);
  await cache.put(META, new Response(JSON.stringify({ rpc, index }), { headers: { "content-type": "application/json" } }));
  site = null;
  const s = await current();
  for (const req of await cache.keys()) {
    if (req.url === META) continue;
    const path = decodeURIComponent(new URL(req.url).pathname.slice(appRoot.length));
    const res = await cache.match(req);
    if (!s.has(path) || res.headers.get("x-sha256") !== s.index.files[path].h) await cache.delete(req);
  }
  tell({ type: "ckbfs-adopted" });
}

/** Reads groups ahead of time, a file at a time, so the table is ready before the first deal. */
async function prefetch(groups) {
  const s = await current();
  if (!s) return;
  for (const g of groups) for (const path of s.group(g)) await fetchFile(s, path).catch(() => {});
}
