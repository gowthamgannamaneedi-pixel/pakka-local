// Anupama 3rd-order offer: the customer's 3rd order from the restaurant, with only 1 Chicken Biryani Single in the cart,
// costs ₹39 plus the normal delivery fee. Once per customer. The money goes to Pakka Local: the restaurant is paid ₹0 for it
// (owner, 2026-12-06); the delivery partner is paid as normal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setSetting } from '../src/services/core.js';

const W = await makeWorld('9440');
test.after(() => W.close());
const quote = async (o, t = W.cust) => (await W.call('POST', '/api/customer/quote', W.cart(o), t)).body;
const deliverAll = (cid) => W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE customer_id=? AND status<>'DELIVERED'").run(cid);
const custId = () => W.db.prepare('SELECT customer_id FROM orders ORDER BY id DESC LIMIT 1').pluck().get();

test('3rd order with only the biryani costs ₹39 plus delivery fee, once', async () => {
  setSetting(W.db, 'offer3_restaurant_id', W.rest); setSetting(W.db, 'offer3_item_id', W.item);
  const plain = await quote();
  assert.equal(plain.offer, null, 'first order: no offer');
  await W.paidOrder(); const cid = custId(); deliverAll(cid);
  assert.equal((await quote()).offer, null, 'second order: no offer');
  await W.paidOrder(); deliverAll(cid);
  const q = await quote();
  const fee = plain.delivery_paise + plain.surge_paise + plain.tax_paise; assert.ok(plain.delivery_paise > 0);
  assert.equal(q.total_paise, 3900 + fee); assert.equal(q.offer.code, 'ANUPAMA39'); assert.equal(q.discount_paise, plain.items_paise - 3900);
  const two = await quote({ items: [{ id: W.item, qty: 2 }] });
  assert.equal(two.offer, null); assert.match(two.offer_hint, /3rd order offer/); assert.equal(two.discount_paise, 0);
  const withCoupon = await quote({ coupon: 'NOPE' });
  assert.equal(withCoupon.total_paise, 3900 + fee, 'offer replaces any coupon'); assert.equal(withCoupon.coupon_error, null);
  const o = await W.paidOrder();
  assert.equal(o.total_paise, 3900 + fee); assert.equal(o.coupon_code, 'ANUPAMA39');
  assert.equal(W.db.prepare('SELECT amount_paise FROM payments WHERE order_id=?').pluck().get(o.id), 3900 + fee);
  const ref = W.db.prepare("SELECT restaurant_payout_paise, rider_payout_paise FROM orders WHERE customer_id=? AND coupon_code IS NULL LIMIT 1").get(cid);
  assert.equal(o.restaurant_payout_paise, 0, 'owner: the offer order pays the restaurant nothing');
  assert.equal(o.commission_paise, o.items_base_paise, 'the food amount goes to Pakka Local');
  assert.equal(o.rider_payout_paise, ref.rider_payout_paise, 'delivery partner paid as normal');
  const rv = (await W.call('GET', `/api/restaurant/orders/${o.id}`, null, W.owner)).body; const ro = rv.order || rv; assert.equal(ro.payout_paise, 0); assert.equal(ro.pl_offer, true);
  assert.equal((await quote()).offer, null, 'not again while that order is on its way');
  deliverAll(cid);
  assert.equal((await quote()).offer, null, 'not on the 4th order');
});

test('another restaurant or a customer with fewer orders gets normal prices', async () => {
  const b = await W.customer(W.ph(401), 'B');
  assert.equal((await quote({}, b)).offer, null);
  setSetting(W.db, 'offer3_restaurant_id', W.rest + 999);
  const c = await W.customer(W.ph(402), 'C');
  await W.paidOrder({}, c); await W.paidOrder({}, c); deliverAll(custId());
  assert.equal((await quote({}, c)).offer, null);
});

test('offer card: guests and customers with 0-2 orders see it; hidden once used or past the 3rd order', async () => {
  setSetting(W.db, 'offer3_restaurant_id', W.rest); setSetting(W.db, 'offer3_item_id', W.item);
  const card = async (t) => (await W.call('GET', t ? '/api/customer/offers/third' : '/api/public/offers/third', null, t)).body.offer;
  const g = await card(); assert.equal(g.show, true); assert.equal(g.guest, true); assert.equal(g.price_paise, 3900);
  const f = W.db.prepare('SELECT f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise, 0) AS p, f.image_path FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.id=?').get(W.item);
  assert.equal(g.was_paise, f.p > 3900 ? f.p : null, 'the card shows the usual price struck out'); assert.equal(g.image_path, f.image_path || null);
  const n = await W.customer(W.ph(410), 'N');
  let s = await card(n); assert.equal(s.show, true); assert.equal(s.left, 2); assert.equal(s.ready, false);
  await W.paidOrder({}, n); const cid = custId(); deliverAll(cid);
  s = await card(n); assert.equal(s.left, 1);
  await W.paidOrder({}, n); deliverAll(cid);
  s = await card(n); assert.equal(s.ready, true);
  const o = await W.paidOrder({}, n); assert.equal(o.coupon_code, 'ANUPAMA39');
  assert.equal((await card(n)).show, false, 'hidden once the offer order is placed');
  const m = await W.customer(W.ph(411), 'M');
  for (let k = 0; k < 3; k++) { await W.paidOrder({ items: [{ id: W.item, qty: 2 }] }, m); deliverAll(custId()); }
  assert.equal((await card(m)).show, false, 'hidden after a 3rd order without the offer');
});

test('veg option: the 3rd order can be 1 Chicken OR 1 Veg Biryani Single, never both', async () => {
  const cols = W.db.prepare('PRAGMA table_info(food_items)').all().map((c) => c.name).filter((c) => c !== 'id');
  const vegId = W.db.prepare(`INSERT INTO food_items (${cols.join(',')}) SELECT ${cols.map((c) => (c === 'name' ? "'Veg Biryani Single'" : c)).join(',')} FROM food_items WHERE id=?`).run(W.item).lastInsertRowid;
  W.db.prepare("UPDATE food_items SET name='Chicken Biryani Single' WHERE id=?").run(W.item);
  setSetting(W.db, 'offer3_restaurant_id', W.rest); setSetting(W.db, 'offer3_item_id', `${W.item},${vegId}`);
  const card = (await W.call('GET', '/api/public/offers/third')).body.offer;
  assert.equal(card.item_name, 'Chicken or Veg Biryani Single'); assert.deepEqual(card.item_ids, [W.item, Number(vegId)]);
  const v = await W.customer(W.ph(420), 'V');
  for (let k = 0; k < 2; k++) { await W.paidOrder({ items: [{ id: Number(vegId), qty: 1 }] }, v); deliverAll(custId()); }
  const both = (await W.call('POST', '/api/customer/quote', W.cart({ items: [{ id: W.item, qty: 1 }, { id: Number(vegId), qty: 1 }] }), v)).body;
  assert.equal(both.offer, null, 'chicken + veg together: normal prices');
  const veg = (await W.call('POST', '/api/customer/quote', W.cart({ items: [{ id: Number(vegId), qty: 1 }] }), v)).body;
  assert.equal(veg.offer.code, 'ANUPAMA39'); assert.equal(veg.items_paise - veg.discount_paise, 3900);
});
