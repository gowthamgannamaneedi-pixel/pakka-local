// Payment reminder (owner, 16 Dec 2026): one message to a customer who started an order and did not pay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { sendPayReminders } from '../src/services/payReminder.js';

const W = await makeWorld('9565');
test.after(() => W.close());
const get = async (p) => { const r = await W.call('GET', p, null, W.admin); assert.equal(r.status, 200, p + JSON.stringify(r.body)); return r.body; };
const uid = (n) => W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(W.ph(n)), ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const unpaid = async (token, min) => { const r = await W.call('POST', '/api/customer/orders', W.cart(), token); assert.equal(r.status, 201, JSON.stringify(r.body));
  W.db.prepare("UPDATE orders SET status='EXPIRED', updated_at=? WHERE order_code=?").run(ago(min), r.body.order_code); return r.body.order_code; };
const set = (k, v) => W.call('PUT', '/api/admin/settings', { settings: { [k]: v } }, W.admin);

test('payment reminder: off until turned on, once per order, only recent orders, only people who kept offers on', async () => {
  const sita = await W.customer(W.ph(403), 'Sita'), old = await W.customer(W.ph(404), 'Old'), off = await W.customer(W.ph(405), 'Off'), soon = await W.customer(W.ph(406), 'Soon');
  const code = await unpaid(sita, 12); await unpaid(old, 200); await unpaid(off, 12); await unpaid(soon, 3);
  W.db.prepare('UPDATE customers SET promo_opt_in=1').run(); W.db.prepare('UPDATE customers SET promo_opt_in=0 WHERE user_id=?').run(uid(405));
  assert.equal(sendPayReminders(W.db), 0, 'off by default'); assert.equal((await get('/api/admin/pay-reminder?preset=today')).on, false);
  assert.equal((await set('pay_reminder_min', '15')).status, 400); assert.equal((await set('pay_reminder_on', 'yes')).status, 400);
  assert.equal((await set('pay_reminder_on', '1')).status, 200);
  assert.equal(sendPayReminders(W.db), 1, 'only Sita: Old is too old, Off turned offers off, Soon is not due yet'); assert.equal(sendPayReminders(W.db), 0, 'once');
  const n = W.db.prepare("SELECT * FROM notifications WHERE kind='payrem'").get(); assert.equal(n.user_id, uid(403));
  assert.equal(n.title, 'Your order is not finished'); assert.match(n.body, /^Your Biryani from .+ was not paid, so nothing was charged\. Tap to order it again\.$/); assert.equal(n.deep_link, `/user/orders/${code}`);
  // Soon started a newer order since: no reminder for the older one when it falls due
  await unpaid(soon, 1); W.db.prepare('UPDATE orders SET updated_at=? WHERE id=(SELECT MIN(id) FROM orders WHERE customer_id=?)').run(ago(20), uid(406)); assert.equal(sendPayReminders(W.db), 0);
  // 20 minutes: Sita's next unpaid order (within 3 days) gets nothing
  await set('pay_reminder_min', '20'); await unpaid(sita, 25); assert.equal(sendPayReminders(W.db), 0, 'at most once in 3 days');
  // Sita orders after the reminder: counted as came back
  const one = await W.call('GET', '/api/customer/orders/' + code, null, sita); assert.equal(one.body.restaurant_id, W.rest, 'the order page can offer Order it again');
  await W.paidOrder({}, sita);
  const r = await get('/api/admin/pay-reminder?preset=today'); assert.deepEqual([r.on, r.min, r.sent, r.came_back], [true, 20, 1, 1]); assert.match(r.sample.body, /nothing was charged/);
  await set('pay_reminder_on', '0'); assert.equal((await get('/api/admin/pay-reminder?preset=all')).on, false);
});
