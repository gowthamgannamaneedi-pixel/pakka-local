// Restaurant photos from its own dishes (owner chose designs D and H, 18 Dec 2026): the Home list and the menu page carry up to three
// of the restaurant's own dish photos, best sellers first, one per menu section before a second from the same section; sold-out
// dishes and dishes without a photo are left out; another restaurant's dishes never show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9575');
test.after(() => W.close());
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const pic = (id) => W.db.prepare('SELECT image_path FROM food_items WHERE id=?').pluck().get(id);

test('up to three own dish photos, best seller first, different sections first, sold-out and photo-less dishes left out', async () => {
  const cat = async (name) => (await W.call('POST', '/api/restaurant/categories', { name }, W.owner)).body.id;
  const burgers = await cat('Burgers'), shakes = await cat('Shakes');
  const add = async (name, o = {}) => (await W.call('POST', '/api/restaurant/menu', { name, base_price_paise: 15000, prep_time_min: 15, image: PNG, ...o }, W.owner)).body.id;
  const b1 = await add('Zinger Burger', { category_id: burgers }), b2 = await add('Veg Burger', { category_id: burgers });
  const s1 = await add('Oreo Shake', { category_id: shakes }), gone = await add('Mango Shake', { category_id: shakes });
  await add('Plain Rice');      // no photo
  W.db.prepare('UPDATE food_items SET image_path=NULL WHERE name=?').run('Plain Rice');
  await W.call('PUT', `/api/restaurant/menu/${gone}`, { name: 'Mango Shake', available: false }, W.owner);

  // the Veg Burger is the best seller (two delivered orders)
  for (let k = 0; k < 2; k++) { const o = await W.paidOrder({ items: [{ id: b2, qty: 2 }] }); W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE order_code=?").run(o.order_code); }
  const list = (await W.call('GET', '/api/public/restaurants')).body.restaurants.find((x) => x.id === W.rest);
  assert.equal(list.pics.length, 3);
  assert.equal(list.pics[0], pic(b2), 'best seller first');
  assert.ok(list.pics.includes(pic(s1)), 'a dish from another section comes before a second burger');
  assert.ok(!list.pics.includes(pic(gone)), 'sold-out dish left out');
  assert.ok(!list.pics.includes(pic(b1)), 'the second burger waits while other sections have photos');
  assert.deepEqual(list.pics, [pic(b2), pic(W.item), pic(s1)], 'one per section (Burgers, no section, Shakes); the second burger waits');
  assert.equal(new Set(list.pics).size, 3, 'no photo twice');
  const menu = (await W.call('GET', `/api/public/restaurants/${W.rest}/menu`)).body.restaurant;
  assert.deepEqual(menu.pics, list.pics, 'the menu page gets the same photos');

  // another restaurant with no dish photos gets an empty list, never this restaurant's photos
  const other = (await W.call('POST', '/api/admin/restaurants', { name: 'Empty Kitchen', commission_bps: 1000, markup_paise: 2000, admin_visible: true, approved: true }, W.admin)).body.id;
  const o2 = (await W.call('GET', '/api/public/restaurants')).body.restaurants.find((x) => x.id === other);
  if (o2) assert.deepEqual(o2.pics, []);
});
