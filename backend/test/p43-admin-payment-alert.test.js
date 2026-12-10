// Every successful payment alerts every active admin (owner, 2026-12-08): amount and order details, no phone or address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { settlePayment } from '../src/services/core.js';
import { setPushSender, dispatchPush } from '../src/services/push.js';

const W = await makeWorld('9443'); const sent = [];
setPushSender(async (s, p) => { sent.push({ endpoint: s.endpoint, ...JSON.parse(p) }); });
test.after(() => { setPushSender(null); W.close(); });
const alerts = () => W.db.prepare("SELECT * FROM notifications WHERE kind='admin_payment' ORDER BY id").all();

test('a successful payment is pushed once to the admin with the amount and order details', async () => {
  assert.equal((await W.call('POST', '/api/push/subscribe', { endpoint: 'https://push.example/adm', keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) } }, W.admin)).status, 201);
  const o = await W.paidOrder(), p = W.db.prepare('SELECT * FROM payments WHERE order_id=?').get(o.id);
  settlePayment(W.db, p.merchant_order_id, 'SUCCESS', 'again');                        // a repeated confirmation
  await dispatchPush(W.db); await dispatchPush(W.db);
  const a = sent.filter((x) => x.kind === 'admin_payment'); assert.equal(a.length, 1);
  assert.equal(a[0].endpoint, 'https://push.example/adm'); assert.equal(a[0].urgent, true); assert.equal(a[0].url, '/admin/#/orders');
  assert.ok(a[0].title.includes(`₹${p.amount_paise / 100}`), a[0].title);      // short title: amount first (9 Dec 2026)
  assert.ok(a[0].body.includes('Test Kitchen') && a[0].body.includes('1× Biryani'), a[0].body);
  const full = W.db.prepare('SELECT customer_phone FROM orders WHERE id=?').pluck().get(o.id); assert.ok(!JSON.stringify(a[0]).includes(full.slice(-10)));
});

test('failed payments alert nobody; a payment on an expired order says the refund started', async () => {
  const n = alerts().length, o = await W.paidOrder(); assert.equal(alerts().length, n + 1);
  const set = (st) => { W.db.prepare("UPDATE payments SET status='PENDING' WHERE order_id=?").run(o.id); W.db.prepare('UPDATE orders SET status=? WHERE id=?').run(st, o.id); W.db.prepare("DELETE FROM notifications WHERE kind='admin_payment' AND order_id=?").run(o.id); };
  const mid = W.db.prepare('SELECT merchant_order_id FROM payments WHERE order_id=?').pluck().get(o.id);
  set('PAYMENT_PENDING'); settlePayment(W.db, mid, 'FAILED'); assert.equal(alerts().length, n);
  set('EXPIRED'); settlePayment(W.db, mid, 'SUCCESS', 'late'); assert.match(alerts().at(-1).body, /refund started/);
});

test('a phone that never answers and a waiting batch of other messages do not hold up the payment alert', async () => {
  const ins = W.db.prepare("INSERT INTO notifications (event_id,user_id,category,title,body,kind) VALUES (?,?,'transactional','x','x','order_update')");
  const uid = W.db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").pluck().get();
  const dead = W.db.prepare("SELECT id FROM users WHERE role='customer' LIMIT 1").pluck().get();
  W.db.prepare("INSERT INTO push_subscriptions (user_id,endpoint,keys_json) VALUES (?,?,'{}')").run(dead, 'https://push.example/dead');
  await dispatchPush(W.db); sent.length = 0;
  for (let i = 0; i < 150; i++) ins.run(`bulk:${i}`, dead);
  let free; const stuck = new Promise((r) => { free = r; });
  setPushSender(async (s, p) => { if (s.endpoint.endsWith('/dead')) await stuck; sent.push({ endpoint: s.endpoint, ...JSON.parse(p) }); });
  const slow = dispatchPush(W.db);                                   // stuck on the dead phone
  W.db.prepare("INSERT INTO notifications (event_id,user_id,category,title,body,kind) VALUES ('pay:t',?,'transactional','paid','paid','admin_payment')").run(uid);
  await dispatchPush(W.db, { urgentOnly: true });
  assert.deepEqual(sent.map((x) => x.title), ['paid']);
  await dispatchPush(W.db, { urgentOnly: true }); assert.equal(sent.length, 1);      // sent once
  free(); await slow;
});
