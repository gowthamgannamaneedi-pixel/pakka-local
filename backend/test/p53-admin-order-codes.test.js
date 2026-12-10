// Admin sees the delivery OTP and pickup code of every paid order, and the account that placed it (owner, 10 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { deliveryCodeFor, derivedOtp } from '../src/services/core.js';

const W = await makeWorld('9553');
test.after(() => W.close());

test('orders list and order page show the delivery OTP, pickup code and the ordering account', async () => {
  const o = await W.paidOrder(), full = W.db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  const list = (await W.call('GET', '/api/admin/orders', null, W.admin)).body.orders, row = list.find((x) => x.order_code === full.order_code);
  assert.equal(row.delivery_otp, deliveryCodeFor(W.db, full)); assert.match(row.delivery_otp, /^\d{4}$/); assert.ok(!('id' in row));
  const d = (await W.call('GET', `/api/admin/orders/search/${full.order_code}`, null, W.admin)).body;
  assert.equal(d.codes.delivery, deliveryCodeFor(W.db, full)); assert.equal(d.codes.pickup, derivedOtp('pickup', full.order_code));
  assert.equal(d.account.id, full.customer_id); assert.ok(d.account.orders >= 1); assert.ok(!('password_hash' in d.account));
});

test('unpaid orders show no codes; customers and restaurants cannot use the admin order routes', async () => {
  W.db.prepare("UPDATE orders SET status='PAYMENT_FAILED' WHERE id=(SELECT MAX(id) FROM orders)").run();
  const code = W.db.prepare('SELECT order_code FROM orders WHERE id=(SELECT MAX(id) FROM orders)').pluck().get();
  assert.equal((await W.call('GET', `/api/admin/orders/search/${code}`, null, W.admin)).body.codes, null);
  for (const who of [W.cust, W.rest].filter(Boolean)) assert.ok([401, 403].includes((await W.call('GET', '/api/admin/orders', null, who)).status));
});
