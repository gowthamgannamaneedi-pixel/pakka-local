// Paid orders nobody takes are cancelled and refunded automatically after 60 minutes (setting auto_cancel_min):
// a restaurant that has not accepted (counted from payment), or no delivery partner accepted (counted from the restaurant accepting).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { autoCancelStale, setSetting } from '../src/services/core.js';

const W = await makeWorld('9535');
test.after(() => W.close());
const later = (min) => Date.now() + min * 60_000;
const st = (id) => W.db.prepare('SELECT status, rejection_reason FROM orders WHERE id=?').get(id);
const refund = (id) => W.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(id);

test('restaurant that does not accept within 60 minutes: order cancelled, refund started, customer and restaurant told', async () => {
  const o = await W.paidOrder();
  assert.equal(o.status, 'PLACED');
  assert.equal(autoCancelStale(W.db, later(59)), 0, 'not yet');
  assert.equal(st(o.id).status, 'PLACED');
  assert.equal(autoCancelStale(W.db, later(61)), 1);
  const s = st(o.id); assert.equal(s.status, 'CANCELLED'); assert.match(s.rejection_reason, /restaurant did not accept it within 60 minutes/);
  assert.ok(refund(o.id), 'refund started'); assert.equal(refund(o.id).amount_paise, W.db.prepare("SELECT amount_paise FROM payments WHERE order_id=? AND status='SUCCESS'").pluck().get(o.id));
  assert.ok(W.notes(W.custId, 'Order cancelled').some((n) => n.order_id === o.id), 'customer told');
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM order_events WHERE order_id=? AND event_type='AUTO_CANCELLED'").pluck().get(o.id), 1);
  assert.equal(autoCancelStale(W.db, later(120)), 0, 'never twice');
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM refunds WHERE order_id=?').pluck().get(o.id), 1, 'one refund only');
});

test('no delivery partner within 60 minutes of the restaurant accepting: cancelled and refunded; with a rider it stays', async () => {
  const a = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/restaurant/orders/${a.id}/accept`, {}, W.owner)).status, 200);
  assert.equal(autoCancelStale(W.db, later(59)), 0);
  assert.equal(autoCancelStale(W.db, later(61)), 1);
  assert.equal(st(a.id).status, 'CANCELLED'); assert.match(st(a.id).rejection_reason, /no delivery partner accepted it within 60 minutes/);
  assert.ok(refund(a.id));

  const b = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${b.id}/accept`, {}, W.owner);
  await W.call('POST', '/api/rider/online', { online: true }, W.rider);
  W.db.prepare('UPDATE orders SET rider_id=? WHERE id=?').run(W.riderId, b.id);      // a delivery partner has it
  assert.equal(autoCancelStale(W.db, later(300)), 0);
  assert.notEqual(st(b.id).status, 'CANCELLED');
});

test('the setting can switch it off; unpaid orders are never touched', async () => {
  const o = await W.paidOrder();
  setSetting(W.db, 'auto_cancel_min', '');
  assert.equal(autoCancelStale(W.db, later(500)), 0); assert.equal(st(o.id).status, 'PLACED');
  setSetting(W.db, 'auto_cancel_min', '60');
  const u = await W.call('POST', '/api/customer/orders', W.cart(), W.cust);
  const uid = W.db.prepare('SELECT id FROM orders WHERE order_code=?').pluck().get(u.body.order_code);
  autoCancelStale(W.db, later(500));
  assert.equal(st(uid).status, 'PAYMENT_PENDING', 'unpaid order is left to the payment timeout');
});
