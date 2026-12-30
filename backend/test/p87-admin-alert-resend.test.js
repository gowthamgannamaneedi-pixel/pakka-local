// Late admin order alerts (owner, 30 Dec): our server sent them in under a second, but a sleeping phone got some minutes late.
// The alert is sent again until the phone says "received"; slow payments are checked every 5 seconds until the time to pay is over.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld } from './helpers/world.js';
import { setPushSender, dispatchPush, clickToken, ADMIN_AGAIN_SEC } from '../src/services/push.js';
import { notifyAdmins } from '../src/services/core.js';
const W = await makeWorld('9687'); const sent = []; let fail = 0;
setPushSender(async (s, p) => { sent.push({ to: s.endpoint, ...JSON.parse(p) }); if (fail) throw Object.assign(new Error('x'), { statusCode: fail }); });
test.after(() => { setPushSender(null); W.close(); });
const sub = (name) => W.call('POST', '/api/push/subscribe', { endpoint: `https://push.example/${name}`, keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) }, label: name }, W.admin);
const go = async () => { sent.length = 0; await dispatchPush(W.db, { urgentOnly: true }); return sent.filter((x) => x.kind === 'admin_payment'); };
const alertOf = (o) => W.db.prepare("SELECT * FROM notifications WHERE kind='admin_payment' AND order_id=?").get(o.id);
const age = (n, sec) => W.db.prepare('UPDATE notifications SET created_at=? WHERE id=?').run(new Date(Date.now() - sec * 1000).toISOString(), n.id);
const rows = (n) => W.db.prepare('SELECT * FROM push_deliveries WHERE notification_id=? ORDER BY id').all(n.id);
const seen = (n, d) => W.call('POST', '/api/push/seen', { nid: n.id, did: d.id, t: clickToken(n.id) });

test('sent at once; again only to the device that has not received it, and it stops when it has', async () => {
  await sub('phone'); await sub('laptop');
  const o = await W.paidOrder(), n = alertOf(o);
  assert.equal((await go()).length, 2, 'both devices at once'); assert.ok(sent.every((x) => !x.again));
  const [phone, laptop] = rows(n), first = phone.sent_at; assert.equal((await seen(n, laptop)).status, 200);
  assert.equal((await go()).length, 0, 'not before 15 seconds');
  age(n, ADMIN_AGAIN_SEC[0] + 1); const r = await go();
  assert.equal(r.length, 1); assert.match(r[0].to, /phone$/); assert.equal(r[0].again, true); assert.equal(r[0].tag, n.event_id, 'replaces the first one, not a second notification'); assert.equal(r[0].title, n.title);
  assert.equal((await go()).length, 0, 'one repeat per step');
  assert.equal(rows(n)[0].sent_at, first, 'the report keeps the first time it was sent');
  fail = 503; age(n, ADMIN_AGAIN_SEC[1] + 1); assert.equal((await go()).length, 1); fail = 0; assert.equal(rows(n)[0].status, 'sent', 'a failed repeat does not undo the first one');
  age(n, ADMIN_AGAIN_SEC[2] + 1); assert.equal((await go()).length, 1);
  await seen(n, phone); age(n, ADMIN_AGAIN_SEC[5]); assert.equal((await go()).length, 0, 'received: no more');
  const h = (await W.call('GET', '/api/admin/alerts-health', null, W.admin)).body.recent.find((x) => x.id === n.id); assert.equal(h.deliveries[0].repeats, 3);
});

test('stops after the last repeat, after 20 minutes, and once the admin opened or read it', async () => {
  const o = await W.paidOrder(), n = alertOf(o); await go(); age(n, 1000); let c = 0;
  for (let i = 0; i < ADMIN_AGAIN_SEC.length + 3; i++) c += (await go()).filter((x) => /phone$/.test(x.to)).length;
  assert.equal(c, ADMIN_AGAIN_SEC.length);
  const o2 = await W.paidOrder(), n2 = alertOf(o2); await go(); age(n2, 21 * 60); assert.equal((await go()).length, 0, 'too old');
  const o3 = await W.paidOrder(), n3 = alertOf(o3); await go(); await W.call('POST', '/api/push/click', { nid: n3.id, t: clickToken(n3.id) }); age(n3, 100); assert.equal((await go()).length, 0, 'opened');
});

test('only urgent admin alerts are repeated, not the quiet ones', async () => {
  notifyAdmins(W.db, 'Quiet', 'x', null, 'quiet:1'); sent.length = 0; await dispatchPush(W.db); assert.equal(sent.filter((x) => x.title === 'Quiet').length, 2);
  W.db.prepare("UPDATE notifications SET created_at=? WHERE title='Quiet'").run(new Date(Date.now() - 100_000).toISOString());
  sent.length = 0; await dispatchPush(W.db); assert.equal(sent.filter((x) => x.title === 'Quiet').length, 0);
});

test('phone: a repeat of an alert already on the screen does not ring twice; it still says "received"', () => {
  const sw = fs.readFileSync(new URL('../../frontend/public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /if \(d\.again && !SAFARI && \(await self\.registration\.getNotifications\(\{ tag: d\.tag \}\)\)\.length\) return;/);
  assert.ok(sw.indexOf('if (seen) e.waitUntil(seen)') < sw.indexOf('d.again && !SAFARI'));
});
