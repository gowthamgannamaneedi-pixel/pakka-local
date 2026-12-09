// Admin: live order board, search, period summary with comparison, and the orders report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { liveBoard, findAll, summary, ordersCsv } from '../src/services/adminInsights.js';
const W = await makeWorld('9446'); test.after(() => W.close());
const at = (min) => Date.now() + min * 60_000;

test('board: stages, waiting time and alerts', async () => {
  const o = await W.paidOrder(), get = (now) => liveBoard(W.db, now).orders.find((x) => x.id === o.id);
  let x = get(at(0)); assert.equal(x.stage, 'new'); assert.deepEqual(x.alerts, []); assert.match(x.items, /1× Biryani/);
  assert.deepEqual(get(at(6)).alerts.map((a) => a.key), ['not_accepted']);
  W.db.prepare("UPDATE orders SET status='ACCEPTED', eta_at=? WHERE id=?").run(new Date(at(30)).toISOString(), o.id);
  W.db.prepare("INSERT INTO order_events (order_id,event_type) VALUES (?,'RESTAURANT_ACCEPTED')").run(o.id);
  x = get(at(6)); assert.equal(x.stage, 'cooking'); assert.deepEqual(x.alerts.map((a) => a.key), ['no_rider']);
  assert.deepEqual(get(at(40)).alerts.map((a) => a.key), ['no_rider', 'late']);
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id); assert.equal(get(at(0)), undefined);
});

test('board, search and report are for admins only', async () => {
  for (const p of ['/board', '/find?q=ab', '/report']) { assert.equal((await W.call('GET', '/api/admin' + p)).status, 401); assert.equal((await W.call('GET', '/api/admin' + p, undefined, W.admin)).status, 200); }
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='report.download'").get());
});

test('search finds orders and restaurants; short or wildcard text does not match everything', async () => {
  const o = await W.paidOrder(); assert.equal(findAll(W.db, o.order_code.slice(-6)).orders[0].order_code, o.order_code);
  assert.equal(findAll(W.db, 'test kit').restaurants[0].name, 'Test Kitchen');
  for (const q of ['', 'a', '%%', '__']) { const f = findAll(W.db, q); assert.equal(f.orders.length + f.customers.length + f.riders.length + f.restaurants.length, 0, q); }
});

test('summary: same point in time for the comparison, new and returning customers, top dishes', async () => {
  W.db.prepare("UPDATE orders SET status='CANCELLED'").run();
  const a = await W.paidOrder(), b = await W.paidOrder(), t = (s) => `2026-03-${s}.000Z`;
  const set = (o, when, p) => W.db.prepare("UPDATE orders SET status='DELIVERED', updated_at=?, total_paise=? WHERE id=?").run(when, p, o.id);
  set(a, t('01T06:00:00'), 10000); set(b, t('02T06:00:00'), 15000);
  const day = (now) => summary(W.db, t('02T00:00:00'), t('03T00:00:00'), Date.parse(t(now)));
  const s = day('02T08:00:00'); assert.equal(s.now.sales_paise, 15000); assert.equal(s.before.sales_paise, 10000); assert.equal(s.now.average_paise, 15000);
  assert.equal(day('02T05:00:00').before.sales_paise, 0);                              // yesterday's 06:00 order is not counted yet at 05:00
  assert.equal(day('09T00:00:00').before.sales_paise, 10000);                         // a finished period: the whole day before
  assert.deepEqual(s.customers, { total: 1, new: 0, returning: 1 }); assert.equal(s.top_dishes[0].name, 'Biryani');
  assert.deepEqual(summary(W.db, t('01T00:00:00'), t('02T00:00:00')).customers, { total: 1, new: 1, returning: 0 });
});

test('report: one row per order, safe in a spreadsheet, no phone numbers', async () => {
  const o = await W.paidOrder(); W.db.prepare("UPDATE orders SET customer_name='=HYPERLINK(\"x\"), Ravi' WHERE id=?").run(o.id);
  const r = ordersCsv(W.db, '2000', '2100'), line = r.csv.split('\r\n').find((l) => l.startsWith(o.order_code));
  assert.ok(line.includes('"\'=HYPERLINK(""x""), Ravi"'), line);
  assert.equal(r.csv.trim().split('\r\n').length, r.rows + 1);
  const ph = W.db.prepare('SELECT customer_phone FROM orders WHERE id=?').pluck().get(o.id); assert.ok(!r.csv.includes(ph.slice(-10)));
});
