// Real cooking times (owner, 16 Dec 2026): the delivery time customers see uses how long the restaurant really took on its last
// delivered orders (3 or more in 30 days), not only the time typed on the menu. Fewer orders, or switched off: the menu time, as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { prepFactor } from '../src/services/core.js';

const W = await makeWorld('9569');
test.after(() => W.close());
const set = (k, v) => W.call('PUT', '/api/admin/settings', { settings: { [k]: v } }, W.admin);
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
// a delivered order that was accepted and then ready after `cook` minutes (menu: Biryani 20 min + packing 5 = 25)
const cooked = async (cook) => { const o = await W.paidOrder();
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
  const ev = W.db.prepare("INSERT INTO order_events (order_id,event_type,actor_role,created_at) VALUES (?,?,'restaurant',?)");
  ev.run(o.id, 'RESTAURANT_ACCEPTED', ago(60)); ev.run(o.id, 'FOOD_READY', ago(60 - cook)); return o; };
const shown = async () => (await W.call('GET', '/api/public/restaurants', null, W.cust)).body.restaurants.find((r) => r.id === W.rest).eta_min;
const menuPrep = async () => (await W.call('GET', `/api/public/restaurants/${W.rest}/menu`, null, W.cust)).body.items.find((i) => i.id === W.item).prep_time_min;

test('a restaurant much faster than its menu time: customers see the real, shorter time once there are 3 orders', async () => {
  const before = await shown(); assert.equal(await menuPrep(), 20);
  await cooked(6); await cooked(7);
  assert.equal(prepFactor(W.db, W.rest), null, 'two orders are not enough'); assert.equal(await shown(), before);
  await cooked(8);
  const f = prepFactor(W.db, W.rest); assert.equal(f.orders, 3); assert.ok(f.factor > 0.29 && f.factor < 0.4, JSON.stringify(f));
  assert.equal(await shown(), before - 25 + Math.max(5, Math.round(25 * f.factor)), 'restaurant list');
  assert.equal(await menuPrep(), Math.max(5, Math.round(20 * f.factor)), 'dish page');
  const q = (await W.call('POST', '/api/customer/quote', W.cart(), W.cust)).body; assert.equal(q.prep_min, Math.max(5, Math.round(25 * f.factor)), 'checkout');
  // the order's expected time uses it too
  const o = await W.paidOrder(); const left = (Date.parse(o.eta_at) - Date.now()) / 60_000;
  assert.ok(left < q.prep_min + q.delivery_min + 30 && left > q.prep_min, `${left}`);
  W.db.prepare("UPDATE orders SET status='EXPIRED' WHERE id=?").run(o.id);
  // admin report says what customers are shown
  const r = (await W.call('GET', '/api/admin/restaurant-speed?preset=7d', null, W.admin)).body; const x = r.restaurants.find((y) => y.id === W.rest);
  assert.equal(r.learn_on, true); assert.equal(x.real.orders, 3);
});

test('switched off: the menu time again; never under 5 minutes; a slow restaurant shows a longer, honest time', async () => {
  assert.equal((await set('learn_prep_on', '0')).status, 200); assert.equal(await menuPrep(), 20); assert.equal(prepFactor(W.db, W.rest), null);
  assert.equal((await set('learn_prep_on', 'x')).status, 400);
  await set('learn_prep_on', '1');
  W.db.prepare("DELETE FROM order_events WHERE event_type IN ('RESTAURANT_ACCEPTED','FOOD_READY')").run();
  for (const m of [1.5, 1.5, 1.5]) await cooked(m);
  assert.equal(await menuPrep(), 6, 'factor floors at 0.3 (20 → 6)');
  W.db.prepare("DELETE FROM order_events WHERE event_type IN ('RESTAURANT_ACCEPTED','FOOD_READY')").run();
  for (const m of [40, 45, 50, 200]) await cooked(m);      // 200 min: a forgotten "Ready" tap, left out
  const f = prepFactor(W.db, W.rest); assert.equal(f.orders, 3); assert.equal(f.factor, 1.8);
  assert.equal(await menuPrep(), 36);
  W.db.prepare('UPDATE order_items SET prep_time_min=NULL').run();      // older orders kept no cooking time: the dish's own is used
  assert.equal(prepFactor(W.db, W.rest).factor, 1.8);
  W.db.prepare("UPDATE orders SET created_at=? WHERE restaurant_id=?").run(ago(31 * 24 * 60), W.rest);
  assert.equal(prepFactor(W.db, W.rest), null, 'only the last 30 days count');
});
