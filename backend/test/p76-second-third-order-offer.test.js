// Second 3rd-order offer (owner, 19 Dec 2026): at 10x Shawarma the customer's 3rd order is any ONE of Chicken Shawarma with Salad or
// Veg Paneer Shawarma for ₹69 plus the delivery fee. Same rules as Anupama's ₹39 offer, counted separately; admin can change both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setSetting } from '../src/services/core.js';

const W = await makeWorld('9476');
test.after(() => W.close());
const copy = (table, id, over) => { const cols = W.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).filter((c) => c !== 'id');
  return Number(W.db.prepare(`INSERT INTO ${table} (${cols.join(',')}) SELECT ${cols.map((c) => (c in over ? '?' : c)).join(',')} FROM ${table} WHERE id=?`).run(...cols.filter((c) => c in over).map((c) => over[c]), id).lastInsertRowid); };
const R2 = copy('restaurants', W.rest, { name: '10x Shawarma' });
W.db.prepare('INSERT INTO restaurant_operating_status (restaurant_id,is_open) VALUES (?,1) ON CONFLICT(restaurant_id) DO UPDATE SET is_open=1').run(R2);
const chicken = copy('food_items', W.item, { restaurant_id: R2, name: 'Chicken Shawarma with Salad' }), veg = copy('food_items', W.item, { restaurant_id: R2, name: 'Veg Paneer Shawarma', diet: 'veg' });
setSetting(W.db, 'offer3_restaurant_id', W.rest); setSetting(W.db, 'offer3_item_id', W.item);
setSetting(W.db, 'offer3b_restaurant_id', R2); setSetting(W.db, 'offer3b_item_id', `${chicken},${veg}`);
const at2 = (id, o = {}) => ({ restaurant_id: R2, items: [{ id, qty: 1 }], ...o });
const quote = async (o, t) => (await W.call('POST', '/api/customer/quote', W.cart(o), t)).body;
const done = (id) => W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(id);
const offers = async (t) => (await W.call('GET', t ? '/api/customer/offers/third' : '/api/public/offers/third', null, t)).body;

test('guests get both cards, and the old "offer" field is still Anupama', async () => {
  const g = await offers(); assert.deepEqual(g.offers.map((o) => [o.code, o.price_paise]), [['ANUPAMA39', 3900], ['SHAWARMA69', 6900]]);
  assert.equal(g.offer.code, 'ANUPAMA39'); assert.equal(g.offers[1].word, 'shawarma'); assert.equal(g.offers[1].restaurant_name, '10x Shawarma');
  assert.equal(g.offers[1].item_name, 'Chicken Shawarma with Salad or Veg Paneer Shawarma'); assert.equal(g.offers[1].was_paise, 16000);
});

test('3rd shawarma order is ₹69 plus delivery, once, for chicken or veg; each restaurant counts its own orders', async () => {
  const c = await W.customer(W.ph(501), 'S'), first = await W.paidOrder(at2(chicken), c); done(first.id);
  done((await W.paidOrder({}, c)).id);      // an order from the other restaurant does not count here
  assert.equal((await quote(at2(chicken), c)).offer, null, '2nd shawarma order: normal price');
  done((await W.paidOrder(at2(veg), c)).id);
  const s = await offers(c); assert.equal(s.offers[0].code, 'SHAWARMA69', 'the ready offer comes first'); assert.equal(s.offers[0].ready, true); assert.equal(s.offers[1].left, 1); assert.equal(s.offer.code, 'ANUPAMA39');
  for (const id of [chicken, veg]) { const q = await quote(at2(id), c); assert.equal(q.offer.code, 'SHAWARMA69'); assert.equal(q.offer.word, 'shawarma'); assert.equal(q.items_paise - q.discount_paise, 6900);
    assert.ok(q.delivery_paise > 0); assert.equal(q.total_paise, 6900 + q.delivery_paise + q.surge_paise + q.tax_paise, 'delivery is extra'); }
  const two = await quote({ restaurant_id: R2, items: [{ id: chicken, qty: 1 }, { id: veg, qty: 1 }] }, c); assert.equal(two.offer, null); assert.match(two.offer_hint, /₹69 \+ delivery fee/); assert.equal(two.offer_hint_price_paise, 6900);
  assert.equal((await quote({}, c)).offer, null, 'Anupama offer is not ready after 1 order there');
  const o = await W.paidOrder(at2(veg), c);
  assert.equal(o.coupon_code, 'SHAWARMA69'); assert.equal(o.coupon_name, '10x Shawarma 3rd-order offer'); assert.match(o.coupon_rule, /for ₹69 on the 3rd 10x Shawarma order/); assert.equal(o.coupon_scope, '10x Shawarma');
  assert.equal(o.restaurant_payout_paise, 0); assert.equal(o.rider_payout_paise, first.rider_payout_paise, 'delivery partner paid as normal');
  assert.equal((await quote(at2(chicken), c)).offer, null, 'once only'); assert.deepEqual((await offers(c)).offers.map((x) => x.code), ['ANUPAMA39']);
});

test('admin changes price and dishes and switches it off; only admin, only real dishes, and it is audited', async () => {
  const put = (b, t = W.admin) => W.call('PUT', '/api/admin/third-offers/SHAWARMA69', b, t), ok = { on: true, price_paise: 7900, item_ids: [chicken] };
  assert.equal((await put(ok, W.owner)).status, 403); assert.equal((await W.call('GET', '/api/admin/third-offers', null, W.cust)).status, 403);
  const list = (await W.call('GET', '/api/admin/third-offers', null, W.admin)).body.offers; assert.equal(list.length, 2); assert.equal(list[1].used, 1); assert.ok(list[1].given_paise > 0); assert.equal(list[1].menu.length, 2);
  for (const bad of [{ ...ok, price_paise: 50 }, { ...ok, item_ids: [] }, { ...ok, item_ids: [W.item] }, { ...ok, price_paise: 16000 }]) assert.equal((await put(bad)).status, 400);
  assert.equal((await W.call('PUT', '/api/admin/third-offers/NOPE', ok, W.admin)).status, 404);
  assert.equal((await put(ok)).status, 200); const s = (await offers()).offers[1]; assert.equal(s.price_paise, 7900); assert.equal(s.item_name, 'Chicken Shawarma with Salad');
  assert.equal((await put({ ...ok, on: false })).status, 200); assert.deepEqual((await offers()).offers.map((x) => x.code), ['ANUPAMA39']);
  assert.ok(W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='offer3.update'").pluck().get() >= 2);
});
