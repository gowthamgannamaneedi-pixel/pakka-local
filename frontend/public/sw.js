// Makes the apps open and keep working on weak or no internet.
// Kept on the phone: the app's own files (one complete set per release), photos, and the public restaurant lists and menus.
// Never kept: anything personal (orders, addresses, payments, sign-in). Those always come from the server.
const V = 'pl-static-v244';      // change with every release (same number as PL.V in /shared/pl.js; a test checks it)
const IMG = 'pl-img-v1', DATA = 'pl-data-v1';      // photos and public data stay across releases, so an update does not download them again
const SHELL = ['/assets/logo.webp', '/assets/icon-192.png', '/assets/badge-96.png', '/shared/pl.css', '/shared/pl.js', '/shared/foodpics.js'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isCode = (p) => p === '/config.js' || /^\/(shared|user|admin|rider|restaurant|vendor)\/.+\.(js|css|json|webmanifest)$/.test(p);
const isMedia = (p) => /^\/(assets|shared|vendor)\/.+\.(png|jpe?g|webp|svg|gif|woff2|mp3)$/.test(p) || /^\/api\/files\/public\/[^/]+$/.test(p);
const isData = (p) => /^\/api\/public\/(config|restaurants(\/\d+\/menu)?|home-dishes|weather|locations)$/.test(p);
const appOf = (p) => /^\/(user|admin|rider|restaurant)(\/[^.]*)?$/.exec(p)?.[1];
const mine = (r) => { const v = r.headers.get('X-PL-V'); return !v || v === V; };      // the server says which release a file belongs to
const saved = (c, k) => c.match(k, { ignoreVary: true });
// stored with the time, so old copies can be refreshed or ignored
const put = async (c, k, r) => { const h = new Headers(r.headers); h.set('x-sw-at', String(Date.now())); h.delete('content-encoding'); h.delete('content-length'); await c.put(k, new Response(await r.blob(), { status: 200, headers: h })); };
const ageOf = (r) => Date.now() - (Number(r.headers.get('x-sw-at')) || 0);
const keep = async (c, u) => { const r = await fetch(u, { cache: 'no-cache' }); if (r.status === 200 && mine(r)) await c.put(u, r); };

self.addEventListener('install', (e) => { e.waitUntil((async () => {
  const c = await caches.open(V); await c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })));
  // the files of the apps used on this phone, taken from the previous release's set, so the first opening after an update is quick too
  const had = new Set(); for (const k of await caches.keys()) if (k.startsWith('pl-static-') && k !== V) for (const q of await (await caches.open(k)).keys()) { const u = new URL(q.url); if (!u.search && (isCode(u.pathname) || appOf(u.pathname))) had.add(u.pathname); }
  await Promise.allSettled([...had].filter((u) => !SHELL.includes(u)).map((u) => keep(c, u)));
  await self.skipWaiting(); })()); });
self.addEventListener('activate', (e) => { e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![V, IMG, DATA].includes(k)) await caches.delete(k);
  const c = await caches.open(IMG), ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - 500))) await c.delete(k);
  await self.clients.claim(); })()); });

// A page runs on ONE release: either the set kept on the phone, or (when the server already has a newer release) everything
// from the server. Never a mix of old and new files.
const fromServer = new Set();
const OFFLINE = () => new Response('<meta name=viewport content="width=device-width"><body style="font:18px sans-serif;text-align:center;padding:40px">You are offline. Reconnect to use Pakka Local.', { headers: { 'Content-Type': 'text/html' } });
let blocked = false;      // the hosting's "Checking your browser" page must be shown and finished, so then we wait for it
const openPage = async (e, app) => {
  const c = await caches.open(V), key = `/${app}/`, old = await saved(c, key);
  const net = fetch(e.request).then(async (r) => { blocked = [403, 429].includes(r.status); if (r.status === 200 && mine(r)) await c.put(key, r.clone()); return r; }); e.waitUntil(net.catch(() => {}));
  let r = await (old ? Promise.race([net.catch(() => null), wait(blocked ? 10000 : 1200)]) : net.catch(() => null));      // weak internet: open from the phone after 1.2 s
  if (old && r && r.status >= 500) r = null;
  if (r && !mine(r)) { fromServer.add(e.resultingClientId); if (fromServer.size > 50) fromServer.delete(fromServer.values().next().value); }
  return r || old || OFFLINE();
};
const code = async (e, p) => { const c = await caches.open(V);
  if (fromServer.has(e.clientId)) return fetch(e.request).catch(async () => (await saved(c, p)) || Response.error());
  const old = await saved(c, p); if (old) return old;
  const r = await fetch(e.request); if (r.status === 200 && mine(r)) e.waitUntil(c.put(p, r.clone())); return r; };
const media = async (e, p) => { const c = await caches.open(IMG), old = await saved(c, p);
  const get = async (req) => { const r = await fetch(req); if (r.status === 200) e.waitUntil(put(c, p, r.clone()).catch(() => {})); return r; };
  if (!old) return get(e.request);
  if (p.startsWith('/assets/') && ageOf(old) > 3 * 864e5) e.waitUntil(get(new Request(p, { cache: 'no-cache' })).catch(() => {}));      // a replaced photo shows up within days
  return old; };
// Restaurants and menus: from the server; when it takes over 3.5 s (or there is no internet) the last copy (at most 12 hours
// old) is shown and the page is told when the new one arrives. Prices and opening are always checked again by the server at checkout.
const late = new Set();
const data = async (e) => { const c = await caches.open(DATA), k = e.request.url, old = await saved(c, k), age = old ? ageOf(old) : Infinity;
  if (late.delete(k) && age < 15_000) return old;
  let gaveOld = false;
  const net = fetch(e.request).then(async (r) => { if (r.status === 200) { await put(c, k, r.clone()); if (gaveOld) { late.add(k); (await self.clients.get(e.clientId))?.postMessage({ type: 'fresh' }); } } return r; });
  if (age > 12 * 36e5) return net;
  e.waitUntil(net.catch(() => {}));
  const r = await Promise.race([net.catch(() => null), wait(3500)]); if (r && r.status < 500) return r;
  gaveOld = true; return old; };
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), p = u.pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') { const app = appOf(p); if (app) e.respondWith(openPage(e, app)); else if (!p.startsWith('/api/')) e.respondWith(fetch(e.request).catch(OFFLINE)); return; }
  if (e.request.headers.has('range')) return;      // sound files are streamed by the browser itself
  if (isData(p)) e.respondWith(data(e)); else if (isMedia(p)) e.respondWith(media(e, p)); else if (isCode(p)) e.respondWith(code(e, p));
});
// the first visit ran before this worker existed: the page sends what it loaded, so the second visit is already quick
self.addEventListener('message', (e) => { const m = e.data || {}; if (m.type !== 'keep' || m.v !== V || !Array.isArray(m.urls)) return;
  e.waitUntil((async () => { const [cv, ci, cd] = await Promise.all([V, IMG, DATA].map((k) => caches.open(k)));
    for (const s of m.urls.slice(0, 80)) { try { const u = new URL(s, location.origin), p = u.pathname; if (u.origin !== location.origin) continue;
      const app = appOf(p);
      if (app) { if (!(await saved(cv, `/${app}/`))) await keep(cv, `/${app}/`); } else if (isCode(p)) { if (!(await saved(cv, p))) await keep(cv, p); }
      else if (isMedia(p)) { if (!(await saved(ci, p))) { const r = await fetch(p, { cache: 'force-cache' }); if (r.status === 200) await put(ci, p, r); } }
      else if (isData(p) && !(await saved(cd, u.href))) { const r = await fetch(u.href); if (r.status === 200) await put(cd, u.href, r); } } catch { /* weak internet: kept next time */ } } })()); });
// ---------- Web Push (server-triggered; the SW is woken by the browser, never kept alive by us) ----------
const portalOf = (u) => new URL(u, self.location.origin).pathname.split('/')[1];
// iPhone/iPad (Safari, any iOS browser) cancels the notifications of a web app that receives a push without showing it
// (after about 3 such pushes the phone stops getting alerts until permission is asked again), so there every push is shown
const UA = self.navigator.userAgent || '', SAFARI = /iPhone|iPad|iPod/.test(UA) || (/Safari\//.test(UA) && !/Chrome|Chromium|Edg|OPR|Firefox|Android/.test(UA));
self.addEventListener('push', (e) => {
  let d = null; try { d = e.data.json(); } catch {}
  if (!d || !d.title) { e.waitUntil(self.registration.showNotification('Pakka Local', { body: 'You have a new update. Tap to open.', icon: '/assets/icon-192.png', badge: '/assets/badge-96.png', data: {} })); return; }
  // tell the server this phone received it (measures alert delays; same signed token as clicks; never blocks the alert)
  const seen = d.nid && d.click ? fetch(String(d.click).replace(/\/click$/, '/seen'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nid: d.nid, did: d.did, t: d.t }), keepalive: true }).catch(() => {}) : null;
  e.waitUntil((async () => {
    if (seen) e.waitUntil(seen);
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = cs.filter((c) => c.visibilityState === 'visible' && portalOf(c.url) === portalOf(d.url || '/'));
    // riders always get the phone notification too (even with the app open), so an offer or message is never missed
    if (!SAFARI && open.length && d.kind !== 'promo' && d.kind !== 'test' && d.kind !== 'daily' && d.kind !== 'admin_payment' && !['rider', 'user'].includes(portalOf(d.url || '/'))) { open.forEach((c) => c.postMessage({ type: 'push', nid: d.nid })); return; }   // the in-app popup + sound already handle it
    // an order alert sent again because this phone had not confirmed it: already on the screen = do not ring twice
    if (d.again && !SAFARI && (await self.registration.getNotifications({ tag: d.tag })).length) return;
    await self.registration.showNotification(d.title, { body: d.body, tag: d.tag, icon: '/assets/icon-192.png', badge: '/assets/badge-96.png', data: d,
      requireInteraction: !!d.urgent, renotify: !!d.urgent, vibrate: d.urgent ? [300, 120, 300, 120, 300] : [120] });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const d = e.notification.data || {};
  e.waitUntil((async () => {
    try { await fetch(d.click || '/api/push/click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nid: d.nid, t: d.t }), keepalive: true }); } catch {}
    const url = new URL(d.url || '/', self.location.origin), seg = url.pathname.split('/').filter(Boolean);
    const path = url.hash.startsWith('#/') ? url.hash.slice(1) : seg.length > 1 ? '/' + seg.slice(1).join('/') : null;
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); const c = cs.find((x) => portalOf(x.url) === seg[0]);
    if (c) { await c.focus(); if (path) c.postMessage({ type: 'goto', path }); return; }
    await self.clients.openWindow(url.href);
  })());
});
