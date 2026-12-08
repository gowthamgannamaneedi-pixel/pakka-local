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
  assert.ok(a[0].title.includes(`₹${p.amount_paise / 100}`) && a[0].title.includes('Test Kitchen'), a[0].title);
  assert.ok(a[0].body.includes(o.order_code) && a[0].body.includes('1× Biryani'), a[0].body);
  const full = W.db.prepare('SELECT customer_phone FROM orders WHERE id=?').pluck().get(o.id); assert.ok(!JSON.stringify(a[0]).includes(full.slice(-10)));
});

test('failed payments alert nobody; a payment on an expired order says the refund started', async () => {
  const n = alerts().length, o = await W.paidOrder(); assert.equal(alerts().length, n + 1);
  const set = (st) => { W.db.prepare("UPDATE payments SET status='PENDING' WHERE order_id=?").run(o.id); W.db.prepare('UPDATE orders SET status=? WHERE id=?').run(st, o.id); W.db.prepare("DELETE FROM notifications WHERE kind='admin_payment' AND order_id=?").run(o.id); };
  const mid = W.db.prepare('SELECT merchant_order_id FROM payments WHERE order_id=?').pluck().get(o.id);
  set('PAYMENT_PENDING'); settlePayment(W.db, mid, 'FAILED'); assert.equal(alerts().length, n);
  set('EXPIRED'); settlePayment(W.db, mid, 'SUCCESS', 'late'); assert.match(alerts().at(-1).body, /refund started/);
});
