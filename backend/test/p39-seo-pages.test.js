// Search engines: the customer app page carries readable text and the sitemap lists the app and policy pages.
// The separate restaurant / area web pages were removed on the owner's request (2026-12-06); old links open the app.
// Hidden restaurants never appear. A Search Console file can be served from GOOGLE_SITE_VERIFICATION.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { makeWorld } from './helpers/world.js';
import { siteRoutes, userHomeSeo, publicRestaurants } from '../src/routes/site.js';

const W = await makeWorld('9639');
const app = express(); app.use(siteRoutes(W.db, { googleVerify: 'google0a1b2c3d.html' })); const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.close(); W.close(); });
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };

test('restaurant and area web pages are gone (owner, 6 Dec 2026): old links open the app; the sitemap lists only the app and policies', async () => {
  const rest = publicRestaurants(W.db).find((x) => x.id === W.rest); assert.ok(rest?.slug);
  const go = async (p) => { const r = await fetch(base + p, { redirect: 'manual' }); return { status: r.status, to: r.headers.get('location') }; };
  assert.deepEqual(await go(`/restaurants/${rest.slug}`), { status: 301, to: `/user/#/r/${W.rest}` });
  assert.deepEqual(await go('/restaurants'), { status: 301, to: '/user/' });
  assert.deepEqual(await go('/food-delivery/anywhere'), { status: 301, to: '/user/' });
  const sm = await get('/sitemap.xml'); assert.match(sm.type, /xml/); assert.ok(sm.text.includes('https://pakkalocal.online/user/</loc>'));
  assert.ok(!sm.text.includes('/restaurants') && !sm.text.includes('/food-delivery'));
  assert.ok(userHomeSeo(W.db).includes(`/user/#/r/${W.rest}`)); assert.ok(!userHomeSeo(W.db).includes('/restaurants/'));
  assert.ok(!(await get('/contact')).text.includes('href="/restaurants"'));
});

test('hidden restaurants are left out of the home text', async () => {
  W.db.prepare('UPDATE restaurants SET admin_visible=0 WHERE id=?').run(W.rest);
  try {
    const name = W.db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(W.rest);
    assert.equal(publicRestaurants(W.db).some((x) => x.id === W.rest), false);
    assert.ok(!userHomeSeo(W.db).includes(name));
  } finally { W.db.prepare('UPDATE restaurants SET admin_visible=1 WHERE id=?').run(W.rest); }
});

test('Search Console HTML-file check is served only for the configured file name', async () => {
  const g = await get('/google0a1b2c3d.html'); assert.equal(g.status, 200); assert.equal(g.text, 'google-site-verification: google0a1b2c3d.html');
  assert.equal((await get('/google99999.html')).status, 404);
});
