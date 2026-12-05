// Anupama 3rd-order offer: the customer's 3rd order from the restaurant, with only 1 Chicken Biryani Single in the cart,
// costs ₹39 in total including delivery. Once per customer, Pakka Local pays (restaurant and rider payouts unchanged).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setSetting } from '../src/services/core.js';

const W = await makeWorld('9440');
test.after(() => W.close());
const quote = async (o, t = W.cust) => (await W.call('POST', '/api/customer/quote', W.cart(o), t)).body;
const deliverAll = (cid) => W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE customer_id=? AND status<>'DELIVERED'").run(cid);
const custId = () => W.db.prepare('SELECT customer_id FROM orders ORDER BY id DESC LIMIT 1').pluck().get();

test('3rd order with only the biryani costs ₹39 including delivery, once', async () => {
  setSetting(W.db, 'offer3_restaurant_id', W.rest); setSetting(W.db, 'offer3_item_id', W.item);
  const plain = await quote();
  assert.equal(plain.offer, null, 'first order: no offer');
  await W.paidOrder(); const cid = custId(); deliverAll(cid);
  assert.equal((await quote()).offer, null, 'second order: no offer');
  await W.paidOrder(); deliverAll(cid);
  const q = await quote();
  assert.equal(q.total_paise, 3900); assert.equal(q.offer.code, 'ANUPAMA39'); assert.equal(q.discount_paise, plain.total_paise - 3900);
  const two = await quote({ items: [{ id: W.item, qty: 2 }] });
  assert.equal(two.offer, null); assert.match(two.offer_hint, /3rd order offer/); assert.equal(two.discount_paise, 0);
  const withCoupon = await quote({ coupon: 'NOPE' });
  assert.equal(withCoupon.total_paise, 3900, 'offer replaces any coupon'); assert.equal(withCoupon.coupon_error, null);
  const o = await W.paidOrder();
  assert.equal(o.total_paise, 3900); assert.equal(o.coupon_code, 'ANUPAMA39');
  assert.equal(W.db.prepare('SELECT amount_paise FROM payments WHERE order_id=?').pluck().get(o.id), 3900);
  const ref = W.db.prepare("SELECT restaurant_payout_paise, rider_payout_paise FROM orders WHERE customer_id=? AND coupon_code IS NULL LIMIT 1").get(cid);
  assert.deepEqual({ r: o.restaurant_payout_paise, d: o.rider_payout_paise }, { r: ref.restaurant_payout_paise, d: ref.rider_payout_paise }, 'payouts unchanged');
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
