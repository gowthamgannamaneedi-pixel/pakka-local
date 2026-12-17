// Instant alerts (owner, 17 Dec 2026): a notification is sent to the phones the moment it is made, not at the next pass of the
// loops; and the admins hear about everything (every order step, failed payments, refunds, payout requests, new partners, new customers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { onNotify, adminCancel } from '../src/services/core.js';
import { setPushSender, dispatchPush } from '../src/services/push.js';

const W = await makeWorld('9570');
const sent = []; setPushSender(async (s, p) => { sent.push({ ep: s.endpoint, ...JSON.parse(p) }); });
test.after(() => { onNotify(null); setPushSender(null); W.close(); });
const adminId = W.db.prepare("SELECT id FROM users WHERE role='admin'").pluck().get();
const feed = () => W.db.prepare("SELECT title, body, order_id, deep_link FROM notifications WHERE user_id=? AND kind='admin_feed' ORDER BY id").all(adminId);
const set = (k, v) => W.call('PUT', '/api/admin/settings', { settings: { [k]: v } }, W.admin);

test('a new notification starts the sending at once: the payment alert, the restaurant ring and the customer message', async () => {
  let kicks = 0; onNotify(() => { kicks++; });
  const o = await W.paidOrder(); onNotify(null);
  assert.ok(kicks >= 3, `payment alert + restaurant + customer: ${kicks}`);
  const kinds = W.db.prepare('SELECT kind FROM notifications WHERE order_id=?').pluck().all(o.id);
  for (const k of ['admin_payment', 'restaurant_new', 'order_status']) assert.ok(kinds.includes(k), k);
});

test('admins get what needs attention (a cancelled order), not the normal steps (accepted, ready, delivered)', async () => {
  W.db.prepare("INSERT INTO push_subscriptions (user_id, endpoint, keys_json) VALUES (?, 'https://push.example/admin-phone', '{}')").run(adminId);
  const o = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner)).status, 200);
  assert.equal(feed().filter((x) => x.order_id === o.id).length, 0, 'accepted: no admin alert');
  const admin = W.db.prepare('SELECT * FROM users WHERE id=?').get(adminId);
  assert.ok(!adminCancel(W.db, admin, o.id, 'Kitchen closed early').error);
  const f = feed().filter((x) => x.order_id === o.id);
  assert.ok(f.some((x) => x.title === `Cancelled by an admin · ${o.order_code}` && /Reason: Kitchen closed early/.test(x.body)), JSON.stringify(f));
  assert.ok(f.some((x) => x.title === `Refund started · ${o.order_code}`)); assert.equal(f[0].deep_link, `/admin/#/search/${o.order_code}`);
  sent.length = 0; await dispatchPush(W.db);
  const p = sent.find((x) => x.ep === 'https://push.example/admin-phone' && x.title === `Cancelled by an admin · ${o.order_code}`);
  assert.equal(p.tag, `feed:${o.id}`, 'one notification per order'); assert.equal(p.urgent, false, 'quiet, no ringing');
  // the admin pages list it
  const r = await W.call('GET', '/api/admin/admin-feed', null, W.admin); assert.equal(r.body.on, true); assert.ok(r.body.today >= 1); assert.equal(r.body.devices, 1);
});

test('failed payments reach the admins, new customers and logins do not; switched off, nothing more', async () => {
  const r = await W.call('POST', '/api/customer/orders', W.cart(), W.cust);
  await W.call('POST', `/api/customer/payments/sandbox/${r.body.order_code}/complete`, { outcome: 'failure' }, W.cust);
  assert.ok(feed().some((x) => x.title === `Payment failed · ${r.body.order_code}`));
  const before = feed().length; await W.customer(W.ph(701), 'Kiran'); assert.equal(feed().length, before, 'no alert when a customer signs up or logs in');
  assert.ok(!feed().some((x) => /\+91|\d{10}/.test(x.body)), 'never a phone number on a locked screen');
  assert.equal((await set('admin_feed_on', '0')).status, 200); const n = feed().length;
  await W.customer(W.ph(702), 'Ravi'); const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.equal(feed().length, n, 'off: nothing new'); assert.ok(W.db.prepare("SELECT 1 FROM notifications WHERE order_id=? AND kind='admin_payment'").get(o.id), 'new paid orders still come');
  assert.equal((await set('admin_feed_on', 'x')).status, 400); await set('admin_feed_on', '1');
});
