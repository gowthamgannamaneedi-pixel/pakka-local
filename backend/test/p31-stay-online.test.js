// A delivery partner who has accepted an order cannot go offline until every accepted order is delivered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9531');
test.after(() => W.close());
const online = (on) => W.call('POST', '/api/rider/online', { online: on }, W.rider);
const isOnline = () => W.db.prepare('SELECT is_online FROM riders WHERE user_id=?').pluck().get(W.riderId);

test('offline is refused while an accepted order is not delivered, and allowed again after delivery', async () => {
  assert.equal((await online(true)).status, 200);
  assert.equal((await online(false)).status, 200, 'no order: going offline is fine');
  assert.equal((await online(true)).status, 200);
  const r = await W.call('POST', '/api/customer/orders', W.cart(), W.cust); assert.equal(r.status, 201, JSON.stringify(r.body));
  await W.call('POST', `/api/customer/payments/sandbox/${r.body.order_code}/complete`, { outcome: 'success' }, W.cust);
  const o = W.db.prepare('SELECT * FROM orders WHERE order_code=?').get(r.body.order_code);
  await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.equal((await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, W.rider)).status, 200);
  for (const st of ['ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP']) {
    W.db.prepare('UPDATE orders SET status=? WHERE id=?').run(st, o.id);
    const off = await online(false);
    assert.equal(off.status, 409, st); assert.equal(off.body.code, 'ACTIVE_DELIVERY'); assert.equal(isOnline(), 1, `still online while ${st}`);
  }
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
  assert.equal((await online(false)).status, 200, 'delivered: can go offline');
  assert.equal(isOnline(), 0);
});
