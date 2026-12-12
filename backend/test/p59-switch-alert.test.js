// Admin gets a notification whenever a restaurant's Open switch goes off or on (owner, 12 Dec 2026), with who did it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { reopenDueRestaurants } from '../src/jobs.js';

const W = await makeWorld('9559');
test.after(() => W.close());
const list = () => W.db.prepare("SELECT n.* FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.role='admin' AND n.event_id LIKE 'rsw:%' ORDER BY n.id").all();
const set = (body, who = W.owner) => W.call('POST', who === W.admin ? `/api/admin/restaurants/${W.rest}/status` : '/api/restaurant/status', body, who);

test('the restaurant switches off and on: every admin is told once per change', async () => {
  const n = list().length;
  assert.equal((await set({ open: false, mode: 'manual' })).status, 200);
  let a = list(); assert.equal(a.length, n + 1); assert.equal(a.at(-1).title, 'Test Kitchen switched OFF');
  assert.equal(a.at(-1).body, 'By the restaurant. It stays off until someone switches it on.'); assert.equal(a.at(-1).deep_link, '/admin/#/restaurants');
  await set({ open: false, mode: 'manual' }); assert.equal(list().length, n + 1, 'already off: no second alert');
  await set({ open: true }); a = list(); assert.equal(a.length, n + 2); assert.equal(a.at(-1).title, 'Test Kitchen switched ON'); assert.equal(a.at(-1).body, 'By the restaurant. Customers can order now.');
});

test('an admin uses the switch: the alert names the admin; timed closing says when it comes back, and the automatic opening is told too', async () => {
  await set({ open: false, mode: 'auto', hours: 2 }, W.admin);
  assert.match(list().at(-1).body, /^By admin Admin\. It switches on by itself at .*\d{1,2}:\d\d/);
  const n = list().length;
  assert.equal(reopenDueRestaurants(W.db), 0); assert.equal(list().length, n);
  assert.equal(reopenDueRestaurants(W.db, new Date(Date.now() + 3 * 3600_000)), 1);
  assert.equal(list().length, n + 1); assert.equal(list().at(-1).title, 'Test Kitchen switched ON'); assert.match(list().at(-1).body, /^Automatically/);
});
