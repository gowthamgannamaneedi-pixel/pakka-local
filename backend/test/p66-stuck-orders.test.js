// Stuck-order alerts (owner, 16 Dec 2026): an urgent alert to admins when a paid order stops moving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { stuckWatch } from '../src/services/stuckOrders.js';

const W = await makeWorld('9566');
test.after(() => W.close());
const NOW = Date.now(), ago = (min) => new Date(NOW - min * 60_000).toISOString(), later = (min) => NOW + min * 60_000;
const admin = () => W.db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id").pluck().get();
const alerts = (id) => W.db.prepare("SELECT title, body, deep_link, kind, event_id FROM notifications WHERE user_id=? AND order_id=? AND event_id LIKE 'stuck:%' ORDER BY id").all(admin(), id);
const at = (id, type, min) => { W.db.prepare('DELETE FROM order_events WHERE order_id=? AND event_type=?').run(id, type); W.db.prepare('INSERT INTO order_events (order_id,event_type,created_at) VALUES (?,?,?)').run(id, type, ago(min)); };
const order = async (status, set = {}) => { const o = await W.paidOrder(); W.db.prepare(`UPDATE orders SET status=?${Object.keys(set).map((k) => `, ${k}=?`).join('')} WHERE id=?`).run(status, ...Object.values(set), o.id); return o; };
const clear = () => W.db.prepare("DELETE FROM notifications WHERE event_id LIKE 'stuck:%'").run();

test('restaurant has not accepted: alert after 5 minutes, again every 10 minutes, at most 3 times', async () => {
  const o = await order('PLACED'); at(o.id, 'PAYMENT_SUCCESS', 4);
  assert.equal(stuckWatch(W.db, NOW), 0, 'not yet');
  at(o.id, 'PAYMENT_SUCCESS', 6); assert.equal(stuckWatch(W.db, NOW), 1);
  const a = alerts(o.id); assert.equal(a.length, 1); assert.equal(a[0].kind, 'admin_alert', 'urgent: rings and pops up');
  assert.equal(a[0].title, 'Restaurant has not accepted'); assert.match(a[0].body, new RegExp(`^${o.order_code}, ₹\\d+, was paid 6 min ago and .+ has not accepted it\\. Call `)); assert.equal(a[0].deep_link, `/admin/#/search/${o.order_code}`);
  assert.equal(stuckWatch(W.db, NOW), 0, 'not again at once'); assert.equal(stuckWatch(W.db, later(5)), 0);
  W.db.prepare("UPDATE notifications SET created_at=? WHERE event_id LIKE 'stuck:%'").run(ago(11)); assert.equal(stuckWatch(W.db, NOW), 1);
  W.db.prepare("UPDATE notifications SET created_at=? WHERE event_id LIKE 'stuck:%'").run(ago(11)); assert.equal(stuckWatch(W.db, NOW), 1);
  W.db.prepare("UPDATE notifications SET created_at=? WHERE event_id LIKE 'stuck:%'").run(ago(11)); assert.equal(stuckWatch(W.db, NOW), 0, 'at most 3');
  assert.deepEqual(alerts(o.id).map((x) => x.event_id.split(':')[3]), ['1', '2', '3']);
  W.db.prepare("UPDATE orders SET status='CANCELLED' WHERE id=?").run(o.id); clear();
});

test('food late at the restaurant, ready but not picked up, delivery late', async () => {
  const pack = W.db.prepare('SELECT packing_buffer_min FROM restaurants WHERE id=?').pluck().get(W.rest) || 0, plan = W.db.prepare('SELECT MAX(prep_time_min) FROM order_items').pluck().get() + pack;
  const c = await order('ACCEPTED'); at(c.id, 'RESTAURANT_ACCEPTED', plan + 14); assert.equal(stuckWatch(W.db, NOW), 0, '15 minutes late is the default');
  at(c.id, 'RESTAURANT_ACCEPTED', plan + 16); assert.equal(stuckWatch(W.db, NOW), 1); assert.equal(alerts(c.id)[0].title, 'Food is late at the restaurant'); assert.match(alerts(c.id)[0].body, new RegExp(`cooking time ${plan} min`));
  const r = await order('READY', { rider_id: W.riderId }); at(r.id, 'FOOD_READY', 11); assert.equal(stuckWatch(W.db, NOW), 1);
  assert.equal(alerts(r.id)[0].title, 'Food ready, not picked up'); assert.match(alerts(r.id)[0].body, /took it but has not picked it up/);
  const d = await order('PICKED_UP', { rider_id: W.riderId, eta_at: ago(16) }); at(d.id, 'PICKED_UP', 30); assert.equal(stuckWatch(W.db, NOW), 1);
  assert.equal(alerts(d.id)[0].title, 'Delivery is late'); assert.match(alerts(d.id)[0].body, /picked up 30 min ago and is 16 min past the expected time/);
  const old = await order('PICKED_UP', { eta_at: ago(500), created_at: ago(7 * 60) }); assert.equal(stuckWatch(W.db, NOW), 0, 'orders older than 6 hours are left alone'); assert.equal(alerts(old.id).length, 0);
  for (const x of [c, r, d]) W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(x.id); clear();
});

test('admin settings: on/off and minutes; only listed values', async () => {
  const set = (k, v) => W.call('PUT', '/api/admin/settings', { settings: { [k]: v } }, W.admin);
  const g = (await W.call('GET', '/api/admin/stuck-alerts', null, W.admin)).body; assert.deepEqual([g.on, g.stuck_accept_min, g.stuck_pickup_min, g.stuck_late_min], [true, 5, 10, 15]);
  assert.equal((await set('stuck_accept_min', '7')).status, 400); assert.equal((await set('stuck_alerts_on', 'maybe')).status, 400);
  assert.equal((await set('stuck_accept_min', '10')).status, 200);
  const o = await order('PLACED'); at(o.id, 'PAYMENT_SUCCESS', 6); assert.equal(stuckWatch(W.db, NOW), 0, 'now 10 minutes');
  at(o.id, 'PAYMENT_SUCCESS', 11); assert.equal((await set('stuck_alerts_on', '0')).status, 200); assert.equal(stuckWatch(W.db, NOW), 0, 'switched off');
  await set('stuck_alerts_on', '1'); assert.equal(stuckWatch(W.db, NOW), 1);
  assert.equal((await W.call('GET', '/api/admin/stuck-alerts', null, W.admin)).body.sent_today, 1);
});
