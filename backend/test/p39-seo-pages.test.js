// Search engines (owner's request 2026-12-05): each visible restaurant has a real page with its menu and prices,
// a restaurants list, a sitemap built from the live data, and the customer app page carries readable text.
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

test('a visible restaurant has a page with its dishes, prices and structured data; the list and sitemap link it', async () => {
  const rest = publicRestaurants(W.db).find((x) => x.id === W.rest); assert.ok(rest?.slug);
  const p = await get(`/restaurants/${rest.slug}`); assert.equal(p.status, 200);
  assert.ok(p.text.includes(`<h1>${rest.name.replace(/&/g, '&amp;')}</h1>`));
  assert.ok(p.text.includes('₹160'), 'menu price (base + markup) shown');
  assert.ok(p.text.includes(`/user/#/r/${W.rest}`), 'order link into the app');
  const ld = JSON.parse(p.text.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld['@type'], 'Restaurant'); assert.equal(ld.hasMenu.hasMenuSection[0].hasMenuItem[0].offers.priceCurrency, 'INR');
  assert.ok((await get('/restaurants')).text.includes(`/restaurants/${rest.slug}`));
  const sm = await get('/sitemap.xml'); assert.match(sm.type, /xml/); assert.ok(sm.text.includes(`https://pakkalocal.online/restaurants/${rest.slug}</loc>`)); assert.ok(sm.text.includes('https://pakkalocal.online/user/</loc>'));
  assert.ok(userHomeSeo(W.db).includes(`/restaurants/${rest.slug}`));
});

test('hidden restaurants have no page and are left out of the list, sitemap and home text', async () => {
  W.db.prepare('UPDATE restaurants SET admin_visible=0 WHERE id=?').run(W.rest);
  try {
    const name = W.db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(W.rest);
    assert.equal(publicRestaurants(W.db).some((x) => x.id === W.rest), false);
    assert.equal((await get('/restaurants/' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))).status, 404);
    assert.ok(!(await get('/sitemap.xml')).text.includes('/restaurants/' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-')));
    assert.ok(!userHomeSeo(W.db).includes(name));
  } finally { W.db.prepare('UPDATE restaurants SET admin_visible=1 WHERE id=?').run(W.rest); }
});

test('Search Console HTML-file check is served only for the configured file name', async () => {
  const g = await get('/google0a1b2c3d.html'); assert.equal(g.status, 200); assert.equal(g.text, 'google-site-verification: google0a1b2c3d.html');
  assert.equal((await get('/google99999.html')).status, 404);
});

test('each served area gets a clean "Food delivery in <area>" page, linked from the sitemap and home text', async () => {
  const ins = W.db.prepare("INSERT INTO delivery_locations (name, kind, address, area, active) VALUES (?, 'college', 'x', ?, 1)");
  const a = ins.run('Test College', 'College Testpur').lastInsertRowid, b = ins.run('Test School', 'NEAR IITA testpur').lastInsertRowid;
  try {
    const p = await get('/food-delivery/testpur'); assert.equal(p.status, 200);
    assert.ok(p.text.includes('<h1>Food delivery in Testpur</h1>')); assert.ok(!p.text.includes('College Testpur'));
    const sm = (await get('/sitemap.xml')).text; assert.equal(sm.split('/food-delivery/testpur<').length - 1, 1, 'one entry, duplicates merged');
    assert.ok(userHomeSeo(W.db).includes('/food-delivery/testpur'));
    assert.equal((await get('/food-delivery/nowhere')).status, 404);
  } finally { W.db.prepare('DELETE FROM delivery_locations WHERE id IN (?, ?)').run(a, b); }
});
