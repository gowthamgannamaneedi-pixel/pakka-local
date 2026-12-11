// Admin alerts (owner, 9 Dec 2026): a paid order says who ordered what; no delivery partner online is an urgent alert (at
// payment, every 10 minutes while orders wait, and when restaurants are open with nobody online); the open admin page gets
// them at once; read alerts leave Recent alerts for that admin only; the alert report shows devices and delays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PW } from './helpers/world.js';
import { noRiderWatch, noCoverageWatch } from '../src/services/core.js';
import { setPushSender, dispatchPush, clickToken } from '../src/services/push.js';
import bcrypt from 'bcryptjs';

const W = await makeWorld('9552'); const sent = [];
setPushSender(async (s, p) => { sent.push(JSON.parse(p)); });
test.after(() => { setPushSender(null); W.close(); });
const offline = () => W.db.prepare('UPDATE riders SET is_online=0').run();
const online = () => W.db.prepare('UPDATE riders SET is_online=1, last_seen_at=? WHERE user_id=?').run(new Date().toISOString(), W.riderId);
const adminAlerts = (like) => W.db.prepare("SELECT * FROM notifications WHERE kind='admin_alert' AND event_id LIKE ? ORDER BY id").all(like);

test('paid order alert: who ordered what, and the open admin page sees it at once', async () => {
  const first = (await W.call('GET', '/api/admin/new-paid', null, W.admin)).body;
  assert.deepEqual(first.items, []);
  const o = await W.paidOrder();
  const r = (await W.call('GET', `/api/admin/new-paid?after=${first.latest}`, null, W.admin)).body;      // first.latest can be 0
  assert.equal(r.items.length, 1); assert.match(r.items[0].title, /^(🧪 Test order|🛍️ New order) · ₹\d+$/); assert.ok(r.items[0].body.endsWith(' · Test Kitchen'), r.items[0].body);
  assert.match(r.items[0].body, / · 1× Biryani · /); assert.equal(r.items[0].order.order_code, o.order_code); assert.equal(r.items[0].order.dishes[0].qty, 1); assert.equal(r.items[0].order.restaurant, 'Test Kitchen'); assert.ok(!('customer_phone' in r.items[0].order));
  assert.equal(adminAlerts('noriders:%').length, 0, 'a partner is online: no no-partner alert');
});

test('no delivery partner online: urgent alert at payment, again only after 10 minutes', async () => {
  const o = await W.paidOrder();                       // orders are refused while nobody is online, so the partner leaves after payment
  offline();
  try {
  assert.equal(adminAlerts(`noriders:${o.id}:%`).length, 0);
  noRiderWatch(W.db);
  const a = adminAlerts(`noriders:${o.id}:%`); assert.ok(a.length >= 1); assert.match(a[0].body, new RegExp(o.order_code)); assert.equal(a[0].deep_link, '/admin/#/live');
  const n = a.length; noRiderWatch(W.db); assert.equal(adminAlerts(`noriders:${o.id}:%`).length, n, 'not again within 10 minutes');
  noRiderWatch(W.db, Date.now() + 11 * 60_000); assert.ok(adminAlerts(`noriders:${o.id}:%`).length > n, 'again after 10 minutes');
  assert.equal((await W.call('POST', '/api/push/subscribe', { endpoint: 'https://push.example/a1', keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) } }, W.admin)).status, 201);
  sent.length = 0; noRiderWatch(W.db, Date.now() + 22 * 60_000); await dispatchPush(W.db, { urgentOnly: true });
  const p = sent.find((x) => x.kind === 'admin_alert'); assert.ok(p); assert.equal(p.urgent, true);
  const feed = (await W.call('GET', '/api/admin/new-paid?after=1', null, W.admin)).body; assert.ok(feed.items.some((x) => x.kind === 'admin_alert'));
  } finally { online(); }
});

test('restaurants open with nobody online: alert at once, then every 30 minutes; all closed: none', async () => {
  offline();
  try {
  for (let d = 0; d < 7; d++) W.db.prepare('INSERT OR REPLACE INTO restaurant_hours (restaurant_id,dow,closed,open_min,close_min) VALUES (?,?,0,0,1439)').run(W.rest, d);
  const t0 = Date.now();
  assert.equal(noCoverageWatch(W.db, t0), true, 'alert as soon as the gap starts');
  assert.equal(noCoverageWatch(W.db, t0 + 3 * 60_000), false, 'not twice for the same gap');
  assert.match(adminAlerts('nocover:%').at(-1).body, /Test Kitchen/);
  assert.equal(noCoverageWatch(W.db, t0 + 10 * 60_000), false, 'not again within 30 minutes');
  W.db.prepare('UPDATE restaurant_operating_status SET is_open=0 WHERE restaurant_id=?').run(W.rest);
  const n = adminAlerts('nocover:%').length;
  assert.equal(noCoverageWatch(W.db, t0 + 40 * 60_000), false, 'all restaurants closed: no alert');
  assert.equal(noCoverageWatch(W.db, t0 + 80 * 60_000), false); assert.equal(adminAlerts('nocover:%').length, n);
  W.db.prepare('UPDATE restaurant_operating_status SET is_open=1 WHERE restaurant_id=?').run(W.rest);
  W.db.prepare('DELETE FROM restaurant_hours WHERE restaurant_id=?').run(W.rest);
  } finally { online(); }
});

test('Recent alerts: read ones disappear for that admin only; alert report and phone-received time', async () => {
  W.db.prepare("INSERT INTO users (role,phone,name,password_hash) VALUES ('admin',?,'Second admin',?)").run(W.ph(2), bcrypt.hashSync(PW, 4));
  const second = await W.staff('admin', W.ph(2));
  await W.paidOrder();
  const mine = (await W.call('GET', '/api/admin/notifications', null, W.admin)).body.notifications;
  assert.ok(mine.length > 0);
  assert.equal((await W.call('POST', '/api/push/inbox/read', {}, W.admin)).status, 200);
  assert.equal((await W.call('GET', '/api/admin/notifications', null, W.admin)).body.notifications.length, 0);
  assert.ok((await W.call('GET', '/api/admin/notifications', null, second)).body.notifications.length > 0, 'the other admin still sees theirs');
  const nid = W.db.prepare("SELECT id FROM notifications WHERE kind='admin_payment' ORDER BY id DESC LIMIT 1").pluck().get();
  assert.equal((await W.call('POST', '/api/push/seen', { nid, t: 'bad' })).status, 400);
  const did = W.db.prepare('SELECT id FROM push_deliveries WHERE notification_id=? LIMIT 1').pluck().get(nid);
  assert.equal((await W.call('POST', '/api/push/seen', { nid, did, t: clickToken(nid) })).status, 200);
  if (did) assert.ok(W.db.prepare('SELECT seen_at FROM push_deliveries WHERE id=?').pluck().get(did), 'each device reports when it got the alert');
  const other = W.db.prepare('SELECT id FROM push_deliveries WHERE notification_id<>? LIMIT 1').pluck().get(nid);
  if (other) { await W.call('POST', '/api/push/seen', { nid, did: other, t: clickToken(nid) }); assert.equal(W.db.prepare('SELECT seen_at FROM push_deliveries WHERE id=?').pluck().get(other), null, 'a token for one alert cannot mark another'); }
  const h = (await W.call('GET', '/api/admin/alerts-health', null, W.admin)).body;
  assert.ok(Array.isArray(h.devices) && h.devices.length >= 1); assert.ok(h.admins.some((a) => a.me));
  assert.ok(h.recent.length >= 1 && 'deliveries' in h.recent[0]);
});
