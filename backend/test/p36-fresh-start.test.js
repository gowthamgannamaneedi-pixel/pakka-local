// Fresh start before launch (owner's request 2026-12-04): all orders and money records from testing go; every login,
// restaurant, menu, address, place, coupon and setting stays; append-only records stay; preview changes nothing;
// main admin with password and typed confirmation; backup first; the app works normally afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PW } from './helpers/world.js';

const W = await makeWorld('9681');
test.after(() => W.close());
const n = (t) => W.db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();

test('fresh start wipes testing activity and keeps every account', async () => {
  await W.paidOrder(); await W.paidOrder();
  assert.ok(n('orders') >= 2 && n('payments') >= 2 && n('notifications') > 0);
  W.db.prepare("INSERT INTO push_subscriptions (user_id, endpoint, keys_json) VALUES (?, 'https://push.example/1', '{}')").run(W.custId);
  W.db.prepare("INSERT INTO notifications (event_id, user_id, category, title, body) VALUES ('t-hello', ?, 'promotional', 'Hello', 'Not about an order')").run(W.custId);
  const keep = ['users', 'customers', 'riders', 'restaurants', 'food_items', 'delivery_locations', 'customer_addresses', 'rider_verification_history', 'push_subscriptions', 'campaigns', 'support_tickets', 'operating_expenses', 'coupons'].map((t) => [t, n(t)]);
  const audits = n('audit_logs');

  const pre = await W.call('GET', '/api/admin/fresh-start', null, W.admin);
  assert.equal(pre.status, 200); assert.equal(pre.body.counts.orders, n('orders')); assert.ok(n('orders') >= 2);      // preview only
  assert.equal((await W.call('GET', '/api/admin/fresh-start', null, W.cust)).status, 403);
  assert.equal((await W.call('POST', '/api/admin/fresh-start', { reauth_password: PW }, W.admin)).status, 400);      // no typed confirmation
  assert.notEqual((await W.call('POST', '/api/admin/fresh-start', { reauth_password: 'wrong-password', confirm: 'FRESH START' }, W.admin)).status, 200);
  assert.ok(n('orders') >= 2);

  const r = await W.call('POST', '/api/admin/fresh-start', { reauth_password: PW, confirm: 'FRESH START' }, W.admin);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.backup);
  for (const t of ['orders', 'order_items', 'payments', 'platform_transactions', 'order_events', 'rider_assignments']) assert.equal(n(t), 0, t);
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM notifications WHERE order_id IS NOT NULL').pluck().get(), 0);
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM notifications WHERE title='Hello'").pluck().get(), 1);      // other notifications stay
  assert.deepEqual(keep.map(([t]) => [t, n(t)]), keep);
  assert.ok(n('audit_logs') > audits); assert.equal(W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='cleanup.fresh_start'").pluck().get(), 1);      // logged; nothing removed from the log

  // everyone still signs in and the app works from zero
  assert.equal((await W.call('GET', '/api/rider/me', null, W.rider)).status, 200);
  assert.equal((await W.call('GET', '/api/restaurant/menu', null, W.owner)).status, 200);
  await W.call('POST', '/api/rider/online', { online: true }, W.rider);
  const o = await W.paidOrder();
  assert.ok(o); assert.equal(n('orders'), 1);
});
