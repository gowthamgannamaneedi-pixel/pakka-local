// Coupon instead of a refund for every order that was not delivered (owner, 22 Dec): restaurant rejected, cancelled
// automatically (no restaurant or no delivery partner in time), cancelled by admin, or paid after the order had expired.
// One coupon per refund, for that customer only, used once; the payment kept is booked once; never for a delivered order.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld, PW } from './helpers/world.js';
import { autoCancelStale, settlePayment } from '../src/services/core.js';

const W = await makeWorld('9683');
test.after(() => W.close());
const later = (min) => Date.now() + min * 60_000;
const refundOf = (orderId) => W.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(orderId);
const kept = (orderId) => W.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_paise),0) AS paise FROM platform_transactions WHERE kind='kept_payment' AND order_id=?").get(orderId);
const idOf = (id) => W.db.prepare('SELECT o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id WHERE f.id=?').pluck().get(id);
const give = (id, body = {}, who = W.admin) => W.call('POST', `/api/admin/refunds/${id}/coupon`, { order_code: idOf(id), ...body }, who);
const listed = async (id) => (await W.call('GET', '/api/admin/refunds', null, W.admin)).body.refunds.find((x) => x.id === id);
let auto;      // the auto-cancelled order and its coupon, used again by the checkout test

test('no delivery partner within 60 minutes: cancelled automatically, and the admin can give a coupon instead of the refund', async () => {
  const o = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner)).status, 200);
  assert.equal(autoCancelStale(W.db, later(61)), 1);
  const f = refundOf(o.id); assert.ok(f); assert.equal(f.stage, 'awaiting_details');
  const row = await listed(f.id);
  assert.equal(row.order_status, 'CANCELLED'); assert.match(row.rejection_reason, /no delivery partner accepted it within 60 minutes/);
  const overview = async () => (await W.call('GET', '/api/admin/overview', null, W.admin)).body.money.refunds_paise || 0;
  const refundedBefore = await overview();

  for (const who of [W.cust, W.owner, W.rider]) assert.equal((await give(f.id, {}, who)).status, 403, 'only admins');
  const r = await give(f.id, { days: 60, note: 'Sorry for the wait' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.coupon, 'BACK' + o.order_code.slice(-6).toUpperCase());

  const c = W.db.prepare('SELECT * FROM coupons WHERE code=?').get(r.body.coupon);
  assert.equal(c.discount_type, 'flat'); assert.equal(c.value, f.amount_paise); assert.equal(c.max_uses, 1); assert.equal(c.per_customer_limit, 1);
  assert.deepEqual(JSON.parse(c.only_phones), [W.db.prepare('SELECT phone FROM users WHERE id=?').pluck().get(W.custId)]);
  const days = (Date.parse(c.ends_at) - Date.now()) / 864e5; assert.ok(days > 59 && days <= 60, 'valid for the days chosen');

  const g = refundOf(o.id);
  assert.equal(g.stage, 'completed'); assert.equal(g.status, 'REFUND_COMPLETED'); assert.equal(g.coupon_id, c.id); assert.equal(g.admin_note, 'Sorry for the wait'); assert.equal(g.utr, null);
  assert.deepEqual(kept(o.id), { n: 1, paise: f.amount_paise }, 'the payment kept is booked once');
  assert.equal(await overview(), refundedBefore - f.amount_paise, 'once given as a coupon it is no longer counted as refunded money');
  assert.ok(W.notes(W.custId, 'refund').some((n) => n.order_id === o.id && n.body.includes(r.body.coupon)), 'customer told the code');
  assert.ok(W.db.prepare("SELECT 1 FROM order_events WHERE order_id=? AND event_type='REFUND_COUPON'").get(o.id));
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='refund.coupon' AND target_id=?").get(String(f.id)) || W.db.prepare("SELECT 1 FROM audit_logs WHERE action='refund.coupon' AND target_id=?").get(f.id), 'audit log');

  // customer: sees the coupon, can no longer ask for money
  const v = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal(v.refund_detail.coupon_code, r.body.coupon); assert.equal(v.refund_detail.can_edit, false); assert.equal(v.refund_detail.stage_text, 'Given as a coupon');
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust)).status, 409);
  // admin: no second coupon, no approval or payment afterwards
  assert.equal((await give(f.id)).status, 409);
  assert.equal((await W.call('POST', `/api/admin/refunds/${f.id}/approve`, { order_code: idOf(f.id) }, W.admin)).status, 409);
  assert.equal((await W.call('POST', `/api/admin/refunds/${f.id}/paid`, { order_code: idOf(f.id), utr: 'UTR999888', reauth_password: PW }, W.admin)).status, 409);
  assert.equal((await listed(f.id)).coupon_code, r.body.coupon);
  assert.deepEqual(kept(o.id), { n: 1, paise: f.amount_paise });
  auto = { o, code: r.body.coupon };
});

test('the coupon works at checkout only for that customer, and only once', async () => {
  const other = await W.customer(W.ph(377), 'Other');
  assert.match((await W.call('POST', '/api/customer/quote', W.cart({ coupon: auto.code }), other)).body.coupon_error || '', /./, 'someone else cannot use it');
  const q = (await W.call('POST', '/api/customer/quote', W.cart({ coupon: auto.code.toLowerCase() }), W.cust)).body;
  assert.ok(!q.coupon_error, q.coupon_error); assert.ok(q.discount_paise > 0);
  const n = await W.paidOrder({ coupon: auto.code });
  assert.equal(n.coupon_code, auto.code); assert.ok(n.discount_paise > 0);
  assert.match((await W.call('POST', '/api/customer/quote', W.cart({ coupon: auto.code }), W.cust)).body.coupon_error || '', /./, 'used once');
});

test('restaurant does not accept in time, or admin cancels: coupon allowed', async () => {
  const a = await W.paidOrder();
  assert.ok(autoCancelStale(W.db, later(61)) >= 1);      // the order paid with the coupon above is cancelled too
  assert.equal(W.db.prepare('SELECT status FROM orders WHERE id=?').pluck().get(a.id), 'CANCELLED');
  assert.equal((await give(refundOf(a.id).id)).status, 200);

  const b = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/admin/orders/${b.id}/cancel`, { reason: 'Kitchen closed early', reauth_password: PW }, W.admin)).status, 200);
  const fb = refundOf(b.id);
  // the customer already gave a UPI ID: a coupon can still be given before the admin approves the money
  assert.equal((await W.call('POST', `/api/customer/orders/${b.order_code}/refund-upi`, { upi_id: 'asha@okaxis' }, W.cust)).status, 200);
  const r = await give(fb.id, { new_code: 'sorry-b1' });
  assert.equal(r.status, 400, 'bad code refused'); assert.equal(refundOf(b.id).stage, 'requested', 'nothing changed');
  assert.equal((await give(fb.id, { new_code: 'sorryb1' })).body.coupon, 'SORRYB1');
  assert.equal(refundOf(b.id).stage, 'completed');
});

test('approved for payment: first mark it failed; already paid: never', async () => {
  const o = await W.paidOrder();
  await W.call('POST', `/api/admin/orders/${o.id}/cancel`, { reason: 'Rain', reauth_password: PW }, W.admin);
  const f = refundOf(o.id);
  await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@okaxis' }, W.cust);
  await W.call('POST', `/api/admin/refunds/${f.id}/approve`, { order_code: idOf(f.id) }, W.admin);
  assert.equal((await give(f.id)).status, 409);
  await W.call('POST', `/api/admin/refunds/${f.id}/failed`, { note: 'UPI ID closed' }, W.admin);
  assert.equal((await give(f.id)).status, 200);

  const p = await W.paidOrder();
  await W.call('POST', `/api/admin/orders/${p.id}/cancel`, { reason: 'Rain', reauth_password: PW }, W.admin);
  const fp = refundOf(p.id);
  await W.call('POST', `/api/customer/orders/${p.order_code}/refund-upi`, { upi_id: 'asha@okaxis' }, W.cust);
  await W.call('POST', `/api/admin/refunds/${fp.id}/approve`, { order_code: idOf(fp.id) }, W.admin);
  assert.equal((await W.call('POST', `/api/admin/refunds/${fp.id}/paid`, { order_code: idOf(fp.id), utr: 'UTR55554444', reauth_password: PW }, W.admin)).status, 200);
  assert.equal((await give(fp.id)).status, 409, 'paid money is never also given as a coupon');
  assert.equal(kept(p.id).n, 0);
});

test('payment that arrived after the order expired: coupon allowed', async () => {
  const r = await W.call('POST', '/api/customer/orders', W.cart(), W.cust);
  const o = W.db.prepare('SELECT * FROM orders WHERE order_code=?').get(r.body.order_code);
  W.db.prepare("UPDATE orders SET status='EXPIRED' WHERE id=?").run(o.id);
  const m = W.db.prepare('SELECT merchant_order_id FROM payments WHERE order_id=?').pluck().get(o.id);
  assert.ok(settlePayment(W.db, m, 'SUCCESS', 'TXN-LATE-1').ok);
  const f = refundOf(o.id); assert.match(f.reason, /Late payment/);
  assert.equal((await give(f.id)).status, 200);
  assert.deepEqual(kept(o.id), { n: 1, paise: f.amount_paise });
});

test('never for a delivered or running order, even if a refund row exists', async () => {
  for (const status of ['DELIVERED', 'PICKED_UP', 'PLACED']) {
    const o = await W.paidOrder();
    W.db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, o.id);
    const pid = W.db.prepare('SELECT id FROM payments WHERE order_id=?').pluck().get(o.id);
    const id = W.db.prepare("INSERT INTO refunds (order_id,payment_id,merchant_refund_id,amount_paise,reason) VALUES (?,?,?,?,'test')").run(o.id, pid, `${o.order_code}-RX`, o.total_paise).lastInsertRowid;
    const coupons = W.db.prepare('SELECT COUNT(*) FROM coupons').pluck().get();
    assert.equal((await give(id)).status, 409, status);
    assert.equal(W.db.prepare('SELECT COUNT(*) FROM coupons').pluck().get(), coupons, 'no coupon made');
    assert.equal(kept(o.id).n, 0); assert.equal(refundOf(o.id).stage, 'awaiting_details');
  }
  assert.equal((await give(999999)).status, 404);
});

test('two clicks at once: one coupon, booked once', async () => {
  const o = await W.paidOrder();
  await W.call('POST', `/api/admin/orders/${o.id}/cancel`, { reason: 'Double click check', reauth_password: PW }, W.admin);
  const f = refundOf(o.id);
  const res = await Promise.all([give(f.id), give(f.id), give(f.id)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 409, 409]);
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM coupons WHERE code=?').pluck().get('BACK' + o.order_code.slice(-6).toUpperCase()), 1);
  assert.deepEqual(kept(o.id), { n: 1, paise: f.amount_paise });
});

test('screens: admin button for rejected and cancelled orders; customer is told about the coupon, not a refund', () => {
  const admin = fs.readFileSync(new URL('../../frontend/public/admin/app.js', import.meta.url), 'utf8');
  const btn = admin.slice(admin.lastIndexOf("['REJECTED', 'CANCELLED'", admin.indexOf('Give coupon instead')), admin.indexOf('Give coupon instead'));
  assert.ok(btn.includes("'CANCELLED'") && btn.includes("'EXPIRED'"), 'button shown for cancelled orders');
  assert.ok(admin.includes('This order was cancelled.'));
  const user = fs.readFileSync(new URL('../../frontend/public/user/app.js', import.meta.url), 'utf8');
  assert.equal((user.match(/You got a coupon instead of a refund\./g) || []).length, 2);
});
