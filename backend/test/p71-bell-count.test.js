// Customer bell (owner, 17 Dec 2026): the number on the bell counts only unread messages from the last 7 days, so customers are not
// greeted by "9+" from old order updates. Older unread messages stay in the list; nothing is deleted or marked read. Staff count all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9571');
test.after(() => W.close());
const add = (uid, title, daysAgo) => W.db.prepare("INSERT INTO notifications (event_id,user_id,category,title,body,kind,created_at) VALUES (?,?,'transactional',?,'x','order',?)")
  .run(`t71:${uid}:${title}`, uid, title, new Date(Date.now() - daysAgo * 864e5).toISOString()).lastInsertRowid;

test('customer bell: only the last 7 days count; old unread ones stay in the list', async () => {
  const c = await W.customer(W.ph(710), 'Bell');
  const uid = W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(W.ph(710));
  const before = (await W.call('GET', '/api/push/inbox', null, c)).body.unread;
  add(uid, 'old one', 10); add(uid, 'old two', 30); const fresh = add(uid, 'fresh', 1);
  const d = (await W.call('GET', '/api/push/inbox', null, c)).body;
  assert.equal(d.unread, before + 1, 'only the fresh one adds to the count');
  assert.ok(['old one', 'old two', 'fresh'].every((t) => d.notifications.some((n) => n.title === t)), 'old ones are still listed');
  const r = (await W.call('POST', `/api/push/inbox/${fresh}/read`, {}, c)).body;
  assert.equal(r.unread, before, 'reading the fresh one brings the count back');
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at IS NULL AND title LIKE ?').pluck().get(uid, 'old%'), 2, 'old ones untouched');
});

test('admin bell still counts every unread message', async () => {
  const aid = W.db.prepare("SELECT id FROM users WHERE role='admin'").pluck().get();
  const before = (await W.call('GET', '/api/push/inbox', null, W.admin)).body.unread;
  add(aid, 'old admin', 20);
  assert.equal((await W.call('GET', '/api/push/inbox', null, W.admin)).body.unread, before + 1);
});
