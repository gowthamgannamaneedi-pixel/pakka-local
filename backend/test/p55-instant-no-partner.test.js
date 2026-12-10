// The last delivery partner going offline while restaurants are open alerts the admins at once (owner, 10 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9555');
test.after(() => W.close());
const alerts = () => W.db.prepare("SELECT * FROM notifications WHERE kind='admin_alert' AND event_id LIKE 'nocover:%'").all();

test('the last partner going offline: urgent admin alert in the same request', async () => {
  for (let d = 0; d < 7; d++) W.db.prepare('INSERT OR REPLACE INTO restaurant_hours (restaurant_id,dow,closed,open_min,close_min) VALUES (?,?,0,0,1439)').run(W.rest, d);
  W.db.prepare('UPDATE riders SET is_online=0 WHERE user_id<>?').run(W.riderId);
  assert.equal(alerts().length, 0);
  assert.equal((await W.call('POST', '/api/rider/online', { online: false }, W.rider)).status, 200);
  const a = alerts(); assert.ok(a.length >= 1, 'alert right away'); assert.match(a[0].body, /Test Kitchen/); assert.equal(a[0].deep_link, '/admin/#/riders');
});
