// One-click "Biryanis out of stock" (owner, 17 Dec 2026): every biryani dish (by name or category) goes sold out in one click and
// comes back in one click; a dish the restaurant had already marked sold out by hand stays sold out; other dishes never change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9572');
test.after(() => W.close());
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const av = (id) => W.db.prepare('SELECT available FROM food_items WHERE id=?').pluck().get(id);

test('biryanis off and back on in one click each, from the restaurant portal and from admin', async () => {
  const cat = (await W.call('POST', '/api/restaurant/categories', { name: 'Veg Biryanis' }, W.owner)).body.id;
  const add = async (name, o = {}) => (await W.call('POST', '/api/restaurant/menu', { name, base_price_paise: 15000, prep_time_min: 15, image: PNG, ...o }, W.owner)).body.id;
  const veg = await add('Paneer Dum', { category_id: cat }), egg = await add('Egg Biryani Single'), handOff = await add('Mushroom Biryani Single'), curry = await add('Chicken Curry');
  await W.call('PUT', `/api/restaurant/menu/${handOff}`, { name: 'Mushroom Biryani Single', available: false }, W.owner);

  let r = await W.call('POST', '/api/restaurant/menu/group-available', { word: 'biryani', available: false }, W.owner);
  assert.equal(r.status, 200); assert.equal(r.body.changed, 3, 'W.item "Biryani" + Egg Biryani + Paneer Dum (in Veg Biryanis)');
  for (const id of [W.item, veg, egg, handOff]) assert.equal(av(id), 0);
  assert.equal(av(curry), 1, 'other dishes untouched');
  const menu = (await W.call('GET', '/api/restaurant/menu', null, W.owner)).body.items;
  assert.equal(menu.find((i) => i.id === egg).bulk_off, 1); assert.equal(menu.find((i) => i.id === handOff).bulk_off, 0);
  assert.ok(!(await W.call('GET', `/api/public/restaurants/${W.rest}/menu`)).body.items.some((i) => /biryani/i.test(i.name) && i.available), 'customers cannot order them');

  r = await W.call('POST', `/api/admin/restaurants/${W.rest}/menu/group-available`, { word: 'biryani', available: true }, W.admin);
  assert.equal(r.status, 200); assert.equal(r.body.changed, 3);
  for (const id of [W.item, veg, egg]) assert.equal(av(id), 1);
  assert.equal(av(handOff), 0, 'the dish sold out by hand stays sold out');
  await new Promise((ok) => setTimeout(ok, 20));
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='menu.post' AND target_id=? AND metadata LIKE '%group-available%'").get(String(W.rest)), 'admin use is audited');
});

test('a dish switched by hand leaves the section switch; bad input is refused; other restaurants are never touched', async () => {
  await W.call('POST', '/api/restaurant/menu/group-available', { word: 'biryani', available: false }, W.owner);
  await W.call('PUT', `/api/restaurant/menu/${W.item}`, { name: 'Biryani', available: true }, W.owner);
  assert.equal(W.db.prepare('SELECT bulk_off FROM food_items WHERE id=?').pluck().get(W.item), 0);
  assert.equal((await W.call('POST', '/api/restaurant/menu/group-available', { word: 'bi', available: false }, W.owner)).status, 400);
  assert.equal((await W.call('POST', '/api/restaurant/menu/group-available', { word: "x' OR 1=1 --", available: false }, W.owner)).status, 400);
  const oc = await W.call('POST', '/api/admin/restaurants', { name: 'Other Kitchen', commission_bps: 1000, markup_paise: 2000, admin_visible: true, approved: true }, W.admin);
  assert.equal(oc.status, 201); const other = oc.body.id;
  const oi = (await W.call('POST', `/api/admin/restaurants/${other}/menu`, { name: 'Other Biryani', base_price_paise: 9000, prep_time_min: 10, image: PNG }, W.admin)).body.id;
  await W.call('POST', '/api/restaurant/menu/group-available', { word: 'biryani', available: true }, W.owner);
  await W.call('POST', '/api/restaurant/menu/group-available', { word: 'biryani', available: false }, W.owner);
  assert.equal(av(oi), 1, "another restaurant's biryani is not touched");
});
