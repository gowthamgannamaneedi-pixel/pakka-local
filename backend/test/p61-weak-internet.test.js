// Loading on weak internet: unchanged files are not downloaded again, every photo has a small copy, and nothing personal is
// ever kept by the service worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { staticFiles } from '../src/services/staticFiles.js';

const root = fileURLToPath(new URL('../../frontend/public', import.meta.url));
const read = (f) => fs.readFileSync(`${root}/${f}`, 'utf8');
const app = express(), files = staticFiles(root, { precompress: false }); app.use(...files.handlers); app.use((req, res) => res.status(404).end());
const srv = app.listen(0); test.after(() => srv.close());
const get = (p, h = {}) => fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers: h });

// like a browser: fetch() in Node adds "no-cache", which always gets the whole file
const again = (p, tag) => new Promise((ok, no) => http.get({ port: srv.address().port, path: p, headers: { 'If-None-Match': tag } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));

test('files carry the release and a content tag; an unchanged file answers 304', async () => {
  const r = await get('/shared/pl.js'); assert.equal(r.status, 200); assert.equal(r.headers.get('x-pl-v'), files.version); assert.match(files.version, /^pl-static-v\d+$/);
  assert.equal(r.headers.get('last-modified'), null); const tag = r.headers.get('etag'); await r.text();
  assert.equal(await again('/shared/pl.js', tag), 304);
  fs.utimesSync(`${root}/shared/pl.js`, new Date(), new Date());      // a new release changes every file's date: the tag must not change
  assert.equal(await again('/shared/pl.js', tag), 304);
});
test('the compressed copy is the same file', async () => {
  await (await get('/user/app.js', { 'Accept-Encoding': 'br' })).text(); let r; for (let i = 0; i < 100; i++) { r = await get('/user/app.js', { 'Accept-Encoding': 'br' }); if (r.headers.get('content-encoding') === 'br') break; await r.text(); await new Promise((z) => setTimeout(z, 100)); }
  assert.equal(r.headers.get('content-encoding'), 'br'); assert.match(r.headers.get('content-type'), /javascript/); assert.equal(await r.text(), read('user/app.js'));
});
test('sw.js is always checked again, fonts are kept, and files outside the folder are not reachable', async () => {
  assert.equal((await get('/sw.js')).headers.get('cache-control'), 'no-cache');
  assert.match((await get('/assets/fonts/dm-sans-v17-latin.woff2')).headers.get('cache-control'), /immutable/);
  assert.equal((await get('/..%2f..%2fbackend%2fpackage.json', { 'Accept-Encoding': 'br' })).status >= 400, true);
});
test('old .jpg photo links still work', async () => { const r = await get('/assets/food/biryani.jpg'); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/webp'); assert.equal((await get('/assets/food/nothing.jpg')).status, 404); });
test('every dish and category photo exists, with its small copy', () => {
  const src = read('shared/foodpics.js'), dishes = /DPIC = new Set\('([^']+)'/.exec(src)[1].split(' '); assert.ok(dishes.length > 200);
  const missing = []; for (const k of [...dishes.map((d) => 'dish/' + d), 'biryani', 'dosa', 'thali', 'pizza', 'momos']) for (const p of [k, 't/' + k]) if (!fs.existsSync(`${root}/assets/food/${p}.webp`)) missing.push(p);
  assert.deepEqual(missing, []);
});
test('the service worker keeps public lists only, never personal answers', () => {
  const sw = read('sw.js'), isData = new RegExp(/const isData = \(p\) => \/(.+)\/\.test\(p\);/.exec(sw)[1]), isMedia = (p) => /^\/api\/files\/public\//.test(p);
  for (const p of ['/api/public/restaurants', '/api/public/restaurants/3/menu', '/api/public/config']) assert.ok(isData.test(p), p);
  for (const p of ['/api/customer/orders', '/api/customer/me', '/api/customer/home-dishes', '/api/customer/addresses', '/api/auth/me', '/api/admin/orders', '/api/rider/me', '/api/files/rider-doc/1/photo', '/api/public/offers/third']) assert.ok(!isData.test(p) && !isMedia(p), p);
});
test('pages load nothing from other websites before they can be shown', () => { for (const p of ['user', 'admin', 'rider', 'restaurant']) { const h = read(`${p}/index.html`); assert.ok(!/fonts\.g|leaflet\.js/.test(h), p); assert.ok(h.includes('pl-splash'), p); } });
