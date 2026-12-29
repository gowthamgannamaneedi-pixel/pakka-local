// "Mark refund as paid" (owner, 22 Dec): the admin sent the money by hand (UPI to the customer's number, bank, cash...),
// even before the customer gave a UPI ID. Password twice in two separate requests (step 1 ticket: 5 minutes, that admin,
// that action, that refund). Only for an open refund of an order that was not delivered; the reference, when given, is
// checked and never reused. 5 wrong passwords lock it for 15 minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld, PW } from './helpers/world.js';
import { autoCancelStale } from '../src/services/core.js';

const W = await makeWorld('9685');
test.after(() => W.close());
const later = (min) => Date.now() + min * 60_000;
const refundOf = (orderId) => W.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(orderId);
const PAY = { method: 'upi', reference: '', note: 'Sent by PhonePe to the customer number' };
const idOf = (id) => W.db.prepare('SELECT o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id WHERE f.id=?').pluck().get(id);
const check = (id, body = {}, who = W.admin) => W.call('POST', `/api/admin/refunds/${id}/mark-paid/check`, { ...PAY, order_code: idOf(id), reauth_password: PW, ...body }, who);
const paid = (id, ticket, body = {}, who = W.admin) => W.call('POST', `/api/admin/refunds/${id}/mark-paid`, { ...PAY, order_code: idOf(id), reauth_password: PW, ticket, ...body }, who);
const both = async (id, body = {}) => { const a = await check(id, body); if (a.status !== 200) return a; return paid(id, a.body.ticket, body); };
const cancelled = async () => { const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.ok(autoCancelStale(W.db, later(61)) >= 1); return { o, f: refundOf(o.id) }; };

test('no UPI ID from the customer: password twice, then the refund is paid and the customer told', async () => {
  const { o, f } = await cancelled();
  assert.equal(f.stage, 'awaiting_details'); assert.equal(f.upi_id, null);
  for (const who of [W.cust, W.owner, W.rider]) { assert.equal((await check(f.id, {}, who)).status, 403); assert.equal((await paid(f.id, 'x', {}, who)).status, 403); }
  assert.equal((await check(f.id, { reauth_password: undefined })).status, 401);
  assert.equal((await check(f.id, { reauth_password: 'wrong-pass-1' })).status, 401);
  assert.equal((await check(f.id, { method: 'gold' })).status, 400, 'how it was paid');
  assert.equal((await check(f.id, { note: 'ok' })).status, 400, 'a note');
  assert.equal((await check(f.id, { reference: 'bad ref!' })).status, 400, 'reference shape');
  assert.equal((await paid(f.id, undefined)).status, 403, 'step 2 alone is refused');

  const a = await check(f.id, { reference: 'UTR4455667788' });
  assert.equal(a.status, 200); assert.equal(a.body.expires_in_sec, 300);
  assert.equal(a.body.preview.order_code, o.order_code); assert.equal(a.body.preview.amount_paise, f.amount_paise); assert.equal(a.body.preview.upi_id, null);
  assert.equal(a.body.preview.method, 'UPI'); assert.equal(a.body.preview.reference, 'UTR4455667788'); assert.equal(a.body.preview.customer_name, 'Asha');
  assert.equal(refundOf(o.id).stage, 'awaiting_details', 'step 1 changes nothing');
  assert.equal((await paid(f.id, a.body.ticket, { reference: 'UTR4455667788', reauth_password: 'wrong-pass-2' })).status, 401);
  const before = (await W.call('GET', '/api/admin/overview', null, W.admin)).body;
  const r = await paid(f.id, a.body.ticket, { reference: 'UTR4455667788' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const g = refundOf(o.id);
  assert.equal(g.stage, 'completed'); assert.equal(g.status, 'REFUND_COMPLETED'); assert.equal(g.utr, 'UTR4455667788'); assert.ok(g.processed_at);
  assert.match(g.admin_note, /Paid by hand \(UPI · ref UTR4455667788\): Sent by PhonePe/); assert.equal(g.coupon_id, null); assert.equal(g.closed_at, null);
  assert.ok(W.db.prepare("SELECT 1 FROM refund_events WHERE refund_id=? AND stage='completed' AND note LIKE '%no UPI ID%'").get(f.id));
  assert.ok(W.db.prepare("SELECT 1 FROM order_events WHERE order_id=? AND event_type='REFUND_COMPLETED'").get(o.id));
  const au = W.db.prepare("SELECT action FROM audit_logs WHERE target_type='refund' AND target_id=?").pluck().all(String(f.id));
  assert.ok(au.includes('refund.mark_paid_check') && au.includes('refund.mark_paid'));
  assert.ok(W.notes(W.custId, 'refund').some((n) => n.order_id === o.id && /was sent \(UPI, reference UTR4455667788\)/.test(n.body)), 'customer told');
  const after = (await W.call('GET', '/api/admin/overview', null, W.admin)).body;
  assert.equal(after.pending_refunds, before.pending_refunds - 1);
  assert.equal(after.money.refunds_paise, before.money.refunds_paise, 'still counted as refunded money');

  const v = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body.refund_detail;
  assert.equal(v.stage, 'completed'); assert.equal(v.reference, 'UTR4455667788'); assert.equal(v.can_edit, false); assert.equal(v.upi_id, null);
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust)).status, 409, 'no UPI ID after it is paid');
  for (const act of ['approve', 'coupon']) assert.equal((await W.call('POST', `/api/admin/refunds/${f.id}/${act}`, { order_code: o.order_code }, W.admin)).status, 409, act);
  assert.equal((await W.call('POST', `/api/admin/orders/${o.id}/mark-delivered/check`, { reason: 'Delivered offline', reauth_password: PW }, W.admin)).status, 409, 'paid refund: not delivered later');
  assert.equal((await paid(f.id, a.body.ticket)).status, 403, 'a ticket works once');
  assert.equal((await check(f.id)).status, 409, 'already paid');
});

test('with a UPI ID given, after a failed payment, after a rejection, or cash without a reference: allowed', async () => {
  const A = await cancelled();
  await W.call('POST', `/api/customer/orders/${A.o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust);
  const a = await check(A.f.id); assert.equal(a.body.preview.upi_id, 'asha@oksbi');
  assert.equal((await paid(A.f.id, a.body.ticket)).status, 200);
  assert.equal(refundOf(A.o.id).utr, null, 'no reference given');

  const B = await cancelled();
  await W.call('POST', `/api/customer/orders/${B.o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust);
  await W.call('POST', `/api/admin/refunds/${B.f.id}/approve`, { order_code: B.o.order_code }, W.admin);
  assert.equal((await W.call('POST', `/api/admin/refunds/${B.f.id}/failed`, { note: 'UPI ID closed' }, W.admin)).status, 200);
  assert.equal((await both(B.f.id, { method: 'bank', reference: 'NEFT20261222' })).status, 200);

  const C = await cancelled();
  await W.call('POST', `/api/admin/refunds/${C.f.id}/reject`, { note: 'Wrong number' }, W.admin);
  assert.equal((await both(C.f.id, { method: 'cash', note: 'Handed over at the hostel gate' })).status, 200);
  assert.match(refundOf(C.o.id).admin_note, /^Paid by hand \(Cash\)/);

  const R = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${R.id}/reject`, { reason: 'Items unavailable' }, W.owner);
  assert.equal((await both(refundOf(R.id).id, { method: 'other', note: 'Paid back from the shop counter' })).status, 200, 'restaurant rejected');
});

test('refused: already paid, coupon given, closed, delivered order, a reference used before; nothing changes', async () => {
  const used = await cancelled(); assert.equal((await both(used.f.id, { reference: 'UTR9990001112' })).status, 200);
  const D = await cancelled();
  assert.equal((await check(D.f.id, { reference: 'UTR9990001112' })).status, 409, 'reference already used');
  assert.equal(refundOf(D.o.id).stage, 'awaiting_details');

  const E = await cancelled();
  assert.equal((await W.call('POST', `/api/admin/refunds/${E.f.id}/coupon`, { order_code: E.o.order_code }, W.admin)).status, 200);
  assert.equal((await check(E.f.id)).status, 409, 'coupon given');

  const F = await cancelled();
  const t = await W.call('POST', `/api/admin/orders/${F.o.id}/mark-delivered/check`, { reason: 'Delivered offline', reauth_password: PW }, W.admin);
  assert.equal((await W.call('POST', `/api/admin/orders/${F.o.id}/mark-delivered`, { reason: 'Delivered offline', reauth_password: PW, ticket: t.body.ticket }, W.admin)).status, 200);
  assert.equal((await check(F.f.id)).status, 409, 'closed: the order was delivered');

  const G = await W.paidOrder(); W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(G.id);
  const pid = W.db.prepare('SELECT id FROM payments WHERE order_id=?').pluck().get(G.id);
  const gid = W.db.prepare("INSERT INTO refunds (order_id,payment_id,merchant_refund_id,amount_paise,reason) VALUES (?,?,?,?,'test')").run(G.id, pid, `${G.order_code}-RX`, G.total_paise).lastInsertRowid;
  assert.equal((await check(gid)).status, 409, 'delivered order');
  assert.equal((await check(999999)).status, 404);

  // coupon given between step 1 and step 2: step 2 refused, still a coupon
  const H = await cancelled(), h = await check(H.f.id); assert.equal(h.status, 200);
  await W.call('POST', `/api/admin/refunds/${H.f.id}/coupon`, { order_code: H.o.order_code }, W.admin);
  assert.equal((await paid(H.f.id, h.body.ticket)).status, 409); assert.equal(refundOf(H.o.id).utr, null);
});

test('a ticket is for one refund, one admin and one action; lasts 5 minutes; two clicks pay once', async () => {
  const A = await cancelled(), B = await cancelled();
  const t = await check(A.f.id);
  assert.equal((await paid(B.f.id, t.body.ticket)).status, 403, 'another refund');
  W.db.prepare('INSERT INTO users (role,phone,name,password_hash) VALUES (?,?,?,?)').run('admin', W.ph(9), 'Second Admin', W.db.prepare('SELECT password_hash FROM users WHERE phone=?').pluck().get(W.ph(1)));
  const second = await W.staff('admin', W.ph(9)); assert.ok(second);
  assert.equal((await paid(A.f.id, t.body.ticket, {}, second)).status, 403, 'another admin');
  const md = await W.call('POST', `/api/admin/orders/${A.o.id}/mark-delivered/check`, { reason: 'Delivered offline', reauth_password: PW }, W.admin);
  assert.equal((await paid(A.f.id, md.body.ticket)).status, 403, 'a Mark as delivered ticket does not pay a refund');

  const t2 = await check(A.f.id), real = Date.now;
  Date.now = () => real() + 5 * 60_000 + 1000;
  try { const r = await paid(A.f.id, t2.body.ticket); assert.equal(r.status, 403); assert.equal(r.body.code, 'STEP1_REQUIRED'); } finally { Date.now = real; }

  const t3 = await check(A.f.id);
  const res = await Promise.all([paid(A.f.id, t3.body.ticket), paid(A.f.id, t3.body.ticket)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 403]);
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM refund_events WHERE refund_id=? AND stage='completed'").pluck().get(A.f.id), 1);
});

test('screens: Mark refund as paid on the Refunds page and the order page, with both password steps; customer text without UPI', () => {
  const js = fs.readFileSync(new URL('../../frontend/public/admin/app.js', import.meta.url), 'utf8');
  assert.equal((js.match(/data-act="rfq"/g) || []).length, 2, 'Refunds card and order page');
  assert.ok(!js.includes('data-path="/refunds">Refund money'), 'the old button that only opened the list is gone');
  assert.ok(js.includes('/mark-paid/check') && js.includes('Step 2 of 2: mark the refund as paid?'));
  const user = fs.readFileSync(new URL('../../frontend/public/user/app.js', import.meta.url), 'utf8');
  assert.ok(user.includes('Pakka Local sent your refund of'));
  assert.ok(user.includes("rf.coupon_code || (rf.stage === 'completed' && !rf.upi_id) ? ''"), 'no UPI steps for a refund paid by hand without a UPI ID');
});

test('5 wrong passwords lock Mark refund as paid for 15 minutes; other password actions still work', async () => {
  const { f } = await cancelled();
  for (let i = 0; i < 5; i++) await check(f.id, { reauth_password: 'nope-' + i });
  const r = await check(f.id); assert.equal(r.status, 429); assert.equal(r.body.code, 'REAUTH_LOCKED');
  assert.equal((await paid(f.id, 'anything')).status, 429);
  assert.equal(refundOf(f.order_id).stage, 'awaiting_details');
  const o = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/admin/orders/${o.id}/mark-delivered/check`, { reason: 'Delivered offline', reauth_password: PW }, W.admin)).status, 200, 'Mark as delivered is not locked by it');
});
