// Customer home rows: "Meals on a budget" (dishes up to Rs 199 at open kitchens) and "Most ordered this week" (real paid
// orders of the last 7 days, at least 2 orders per dish). Unpaid or old orders never count; hidden dishes never show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9532');
test.after(() => W.close());
const get = async () => (await W.call('GET', '/api/public/home-dishes')).body;
const price = () => W.db.prepare('SELECT f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.id=?').pluck().get(W.item);

test('budget lists open-kitchen dishes up to Rs 199, cheapest first; dearer dishes are left out', async () => {
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(9000, W.item);
  let d = await get(); const mine = d.budget.find((x) => x.id === W.item);
  assert.ok(mine, 'cheap dish listed'); assert.equal(mine.price_paise, price()); assert.equal(mine.restaurant_id, W.rest);
  const ps = d.budget.map((x) => x.price_paise); assert.deepEqual(ps, [...ps].sort((a, b) => a - b));
  assert.ok(d.budget.every((x) => x.price_paise <= 19900));
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(25000, W.item);
  d = await get(); assert.ok(!d.budget.some((x) => x.id === W.item), 'over Rs 199');
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(9000, W.item);
  assert.ok(!('base_price_paise' in (await get()).budget[0]), 'only the customer price is sent');
});

test('most ordered counts paid orders of the last 7 days (2 or more), not unpaid, failed or older ones', async () => {
  assert.equal((await get()).popular.length, 0, 'no orders yet');
  await W.paidOrder();
  assert.equal((await get()).popular.length, 0, 'one order is not a ranking');
  await W.call('POST', '/api/customer/orders', W.cart(), W.cust);      // created but never paid
  assert.equal((await get()).popular.length, 0, 'unpaid order does not count');
  await W.paidOrder();
  let p = (await get()).popular; assert.equal(p.length, 1); assert.equal(p[0].id, W.item); assert.equal(p[0].orders_7d, 2);
  W.db.prepare("UPDATE orders SET created_at=? WHERE status!='PAYMENT_PENDING'").run(new Date(Date.now() - 8 * 864e5).toISOString());
  assert.equal((await get()).popular.length, 0, 'older than 7 days');
  W.db.prepare("UPDATE orders SET created_at=?").run(new Date().toISOString());
  W.db.prepare('UPDATE food_items SET available=0 WHERE id=?').run(W.item);
  p = (await get()); assert.equal(p.popular.length, 0, 'sold out dish is not offered'); assert.ok(!p.budget.some((x) => x.id === W.item));
  W.db.prepare('UPDATE food_items SET available=1 WHERE id=?').run(W.item);
});

test('restaurants list says how many veg dishes each kitchen has (for Veg mode)', async () => {
  const r = (await W.call('GET', '/api/public/restaurants')).body.restaurants.find((x) => x.id === W.rest);
  assert.equal(typeof r.veg_count, 'number');
  assert.equal(r.veg_count, W.db.prepare("SELECT COUNT(*) FROM food_items WHERE restaurant_id=? AND deleted=0 AND available=1 AND diet='veg'").pluck().get(W.rest));
});
