// Admin "Mark as delivered" (owner, 22 Dec): for a running order, or a cancelled one whose refund is not paid or given as a
// coupon (the refund is then closed). The admin's password is checked twice in two separate requests: step 1 gives a
// one-time ticket (5 minutes, that admin and that order); step 2 needs the password again plus the ticket. The restaurant
// is paid as usual; the whole delivery fee stays with Pakka Local (no partner earning). 5 wrong passwords lock it 15 minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld, PW } from './helpers/world.js';
import { autoCancelStale } from '../src/services/core.js';

const W = await makeWorld('9684');
test.after(() => W.close());
const later = (min) => Date.now() + min * 60_000;
const row = (id) => W.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const refundOf = (id) => W.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(id);
const ledger = (id) => Object.fromEntries(W.db.prepare('SELECT kind, SUM(amount_paise) AS v FROM platform_transactions WHERE order_id=? GROUP BY kind').all(id).map((x) => [x.kind, x.v]));
const check = (id, body = {}, who = W.admin) => W.call('POST', `/api/admin/orders/${id}/mark-delivered/check`, { reason: 'Delivered offline by our team', reauth_password: PW, ...body }, who);
const mark = (id, ticket, body = {}, who = W.admin) => W.call('POST', `/api/admin/orders/${id}/mark-delivered`, { reason: 'Delivered offline by our team', reauth_password: PW, ticket, ...body }, who);
const both = async (id) => { const a = await check(id); assert.equal(a.status, 200, JSON.stringify(a.body)); return mark(id, a.body.ticket); };
const pickedUp = async () => {
  const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.equal((await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, W.rider)).status, 200);
  await W.call('POST', `/api/restaurant/orders/${o.id}/ready`, {}, W.owner);
  const otp = (await W.call('GET', `/api/restaurant/orders/${o.id}`, null, W.owner)).body.order.pickup_otp;
  assert.equal((await W.call('POST', `/api/rider/orders/${o.id}/pickup`, { otp }, W.rider)).status, 200);
  return row(o.id);
};

test('running order: password twice, then delivered; restaurant paid, delivery fee kept by Pakka Local', async () => {
  const o = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  for (const who of [W.cust, W.owner, W.rider]) {
    assert.equal((await check(o.id, {}, who)).status, 403, 'admins only');
    assert.equal((await mark(o.id, 'x', {}, who)).status, 403);
  }
  assert.equal((await check(o.id, { reauth_password: undefined })).status, 401, 'password needed');
  assert.equal((await check(o.id, { reauth_password: 'wrong-pass-1' })).status, 401, 'wrong password');
  assert.equal((await check(o.id, { reason: 'ok' })).status, 400, 'a reason is needed');
  assert.equal((await mark(o.id, undefined)).status, 403, 'step 2 alone is refused');
  assert.equal(row(o.id).status, 'ACCEPTED');

  const a = await check(o.id);
  assert.equal(a.status, 200); assert.ok(a.body.ticket.length >= 30); assert.equal(a.body.expires_in_sec, 300);
  assert.deepEqual(a.body.preview, { order_code: o.order_code, was: 'ACCEPTED', total_paise: o.total_paise, restaurant_payout_paise: o.restaurant_payout_paise,
    delivery_fee_kept_paise: o.delivery_paise, rider_name: null, refund_closed_paise: 0 });
  assert.equal(row(o.id).status, 'ACCEPTED', 'step 1 changes nothing');
  assert.equal((await mark(o.id, a.body.ticket, { reauth_password: undefined })).status, 401, 'step 2 needs the password again');
  assert.equal((await mark(o.id, a.body.ticket, { reauth_password: 'wrong-pass-2' })).status, 401);
  assert.equal((await mark(o.id, a.body.ticket, { reason: 'ok' })).status, 400, 'reason checked again');
  assert.equal((await mark(o.id, a.body.ticket)).status, 403, 'the ticket was used by the refused try');

  const b = await check(o.id), r = await mark(o.id, b.body.ticket);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const x = row(o.id);
  assert.equal(x.status, 'DELIVERED'); assert.equal(x.rider_payout_paise, 0);
  const l = ledger(o.id);
  assert.equal(l.restaurant_payout, o.restaurant_payout_paise); assert.equal(l.delivery_margin, o.delivery_paise, 'whole delivery fee to Pakka Local');
  assert.equal(l.rider_earning, undefined); assert.equal(W.db.prepare('SELECT COUNT(*) FROM rider_earnings WHERE order_id=?').pluck().get(o.id), 0);
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM restaurant_commissions WHERE order_id=?').pluck().get(o.id), 1);
  const ev = W.db.prepare('SELECT event_type, metadata FROM order_events WHERE order_id=?').all(o.id), md = ev.find((e) => e.event_type === 'ADMIN_MARKED_DELIVERED');
  assert.ok(md && ev.some((e) => e.event_type === 'DELIVERED'));
  assert.equal(JSON.parse(md.metadata).was, 'ACCEPTED'); assert.equal(JSON.parse(md.metadata).reason, 'Delivered offline by our team');
  const au = W.db.prepare("SELECT action FROM audit_logs WHERE target_type='order' AND target_id=?").pluck().all(String(o.id));
  assert.ok(au.includes('order.mark_delivered_check') && au.includes('order.mark_delivered'));
  assert.ok(W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='auth.reauth_failed'").pluck().get() >= 2, 'wrong passwords are logged');
  assert.ok(W.notes(W.custId, 'transactional').length + W.db.prepare("SELECT COUNT(*) FROM notifications WHERE user_id=? AND order_id=? AND title LIKE 'Delivered%'").pluck().get(W.custId, o.id) > 0);
  assert.equal((await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body.status, 'DELIVERED');

  assert.equal((await mark(o.id, b.body.ticket)).status, 403, 'a ticket works once');
  assert.equal((await check(o.id)).status, 409, 'already delivered');
});

test('picked up by a partner: partner gets nothing for it and is told; tracking ends', async () => {
  const o = await pickedUp();
  const a = await check(o.id); assert.equal(a.body.preview.was, 'PICKED_UP'); assert.ok(a.body.preview.rider_name);
  assert.equal((await mark(o.id, a.body.ticket)).status, 200);
  assert.equal(row(o.id).status, 'DELIVERED'); assert.equal(row(o.id).rider_payout_paise, 0);
  assert.equal(ledger(o.id).rider_earning, undefined); assert.equal(ledger(o.id).delivery_margin, o.delivery_paise);
  assert.equal(JSON.parse(W.db.prepare("SELECT metadata FROM order_events WHERE order_id=? AND event_type='ADMIN_MARKED_DELIVERED'").pluck().get(o.id)).rider_fee_kept_paise, o.rider_payout_paise);
  assert.ok(W.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND order_id=? AND title='Order closed'").get(W.riderId, o.id), 'partner told');
});

test('cancelled automatically but delivered offline: refund closed (kept), customer told, no refund or coupon afterwards', async () => {
  const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.ok(autoCancelStale(W.db, later(61)) >= 1); assert.equal(row(o.id).status, 'CANCELLED');
  const f = refundOf(o.id); assert.equal(f.stage, 'awaiting_details');
  await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust);      // customer already asked for the money
  const ov = async () => { const b = (await W.call('GET', '/api/admin/overview', null, W.admin)).body; return { ...b.money, pending_refunds: b.pending_refunds }; };
  const at = async () => (await W.call('GET', '/api/admin/all-time', null, W.admin)).body;
  const before = await ov(), atBefore = await at();

  const a = await check(o.id); assert.equal(a.body.preview.was, 'CANCELLED'); assert.equal(a.body.preview.refund_closed_paise, f.amount_paise);
  assert.equal((await mark(o.id, a.body.ticket)).status, 200);
  const x = row(o.id); assert.equal(x.status, 'DELIVERED'); assert.equal(x.rejection_reason, null);
  const g = refundOf(o.id);
  assert.ok(g.closed_at); assert.equal(g.stage, 'rejected'); assert.equal(g.status, 'REFUND_FAILED'); assert.equal(g.utr, null); assert.equal(g.coupon_id, null);
  assert.equal(g.upi_id, 'asha@oksbi', 'nothing deleted'); assert.match(g.admin_note, /marked delivered/);
  assert.ok(W.db.prepare("SELECT 1 FROM refund_events WHERE refund_id=? AND note LIKE 'Closed:%'").get(f.id));
  assert.equal(ledger(o.id).kept_payment, undefined); assert.equal(ledger(o.id).restaurant_payout, o.restaurant_payout_paise);

  const after = await ov(); assert.equal((before.refunds_paise || 0) - (after.refunds_paise || 0), f.amount_paise, 'no longer counted as refunded');
  assert.equal(after.pending_refunds, before.pending_refunds - 1);
  const atAfter = await at(); assert.equal((atBefore.not_delivered.refunded_paise || 0) - (atAfter.not_delivered.refunded_paise || 0), f.amount_paise);
  assert.equal(Object.values(atAfter.delivered.split).reduce((s, v) => s + v, 0), atAfter.delivered.collected_paise, 'delivered money still adds up');

  const v = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal(v.status, 'DELIVERED'); assert.equal(v.refund_detail, null); assert.equal(v.refund, null);
  assert.ok(W.notes(W.custId, 'refund').some((n) => n.order_id === o.id && /refund is closed/.test(n.body)), 'customer told');
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@okaxis' }, W.cust)).status, 404);
  for (const act of ['approve', 'coupon']) assert.equal((await W.call('POST', `/api/admin/refunds/${f.id}/${act}`, { note: 'x' }, W.admin)).status, 409, act);
  const listed = (await W.call('GET', '/api/admin/refunds', null, W.admin)).body.refunds.find((y) => y.id === f.id);
  assert.ok(listed.closed_at, 'still listed for admin, marked closed');
});

test('cancelled with the refund approved, paid or given as a coupon: refused', async () => {
  const cancel = async () => { const o = await W.paidOrder(); assert.equal((await W.call('POST', `/api/admin/orders/${o.id}/cancel`, { reason: 'Rain', reauth_password: PW }, W.admin)).status, 200); return { o, f: refundOf(o.id) }; };
  const A = await cancel();
  await W.call('POST', `/api/customer/orders/${A.o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust);
  await W.call('POST', `/api/admin/refunds/${A.f.id}/approve`, { order_code: A.o.order_code }, W.admin);
  assert.equal((await check(A.o.id)).status, 409, 'approved for payment');
  await W.call('POST', `/api/admin/refunds/${A.f.id}/failed`, { note: 'Wrong UPI ID' }, W.admin);
  assert.equal((await both(A.o.id)).status, 200, 'after the payment failed it can be marked');

  const B = await cancel();
  await W.call('POST', `/api/customer/orders/${B.o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust);
  await W.call('POST', `/api/admin/refunds/${B.f.id}/approve`, { order_code: B.o.order_code }, W.admin);
  await W.call('POST', `/api/admin/refunds/${B.f.id}/paid`, { order_code: B.o.order_code, utr: 'UTR77776666', reauth_password: PW }, W.admin);
  assert.equal((await check(B.o.id)).status, 409, 'money already sent');

  const C = await cancel();
  assert.equal((await W.call('POST', `/api/admin/refunds/${C.f.id}/coupon`, { order_code: C.o.order_code }, W.admin)).status, 200);
  assert.equal((await check(C.o.id)).status, 409, 'coupon already given');

  // the refund gets paid between step 1 and step 2: step 2 is refused and nothing changes
  const D = await cancel(), t = await check(D.o.id); assert.equal(t.status, 200);
  await W.call('POST', `/api/admin/refunds/${D.f.id}/coupon`, { order_code: D.o.order_code }, W.admin);
  assert.equal((await mark(D.o.id, t.body.ticket)).status, 409); assert.equal(row(D.o.id).status, 'CANCELLED');
});

test('never for unpaid, rejected, delivered or unknown orders; a ticket is for one order and one admin', async () => {
  const u = await W.call('POST', '/api/customer/orders', W.cart(), W.cust);
  const unpaid = W.db.prepare('SELECT id FROM orders WHERE order_code=?').pluck().get(u.body.order_code);
  assert.equal((await check(unpaid)).status, 409);
  const rj = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${rj.id}/reject`, { reason: 'Items unavailable' }, W.owner);
  assert.equal((await check(rj.id)).status, 409, 'rejected by the restaurant: refund or coupon only');
  assert.equal((await check(999999)).status, 404);

  const p = await W.paidOrder(), q = await W.paidOrder();
  const t = await check(p.id);
  assert.equal((await mark(q.id, t.body.ticket)).status, 403, 'ticket of another order');
  W.db.prepare('INSERT INTO users (role,phone,name,password_hash) VALUES (?,?,?,?)').run('admin', W.ph(9), 'Second Admin', W.db.prepare('SELECT password_hash FROM users WHERE phone=?').pluck().get(W.ph(1)));
  const second = await W.staff('admin', W.ph(9)); assert.ok(second, 'second admin signed in');
  assert.equal((await mark(p.id, t.body.ticket, {}, second)).status, 403, 'ticket of another admin');
  // two clicks at once with one ticket: delivered once
  const t2 = await check(p.id);
  const res = await Promise.all([mark(p.id, t2.body.ticket), mark(p.id, t2.body.ticket)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 403]);
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM platform_transactions WHERE order_id=? AND kind='restaurant_payout'").pluck().get(p.id), 1);
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM order_events WHERE order_id=? AND event_type='DELIVERED'").pluck().get(p.id), 1);
});

test('a step-1 ticket lasts 5 minutes', async () => {
  const o = await W.paidOrder(), t = await check(o.id), real = Date.now;
  Date.now = () => real() + 5 * 60_000 + 1000;
  try { const r = await mark(o.id, t.body.ticket); assert.equal(r.status, 403); assert.equal(r.body.code, 'STEP1_REQUIRED'); } finally { Date.now = real; }
  assert.equal(row(o.id).status, 'PLACED');
});

test('screens: admin order page has the button and both password steps', () => {
  const js = fs.readFileSync(new URL('../../frontend/public/admin/app.js', import.meta.url), 'utf8');
  assert.ok(js.includes('data-act="odeliver"') && js.includes('Step 1 of 2: enter your password') && js.includes('Step 2 of 2: enter your password again'));
  assert.ok(js.includes('/mark-delivered/check') && js.includes('ticket: one.ticket'));
});

test('5 wrong passwords lock both steps for 15 minutes, even with the right password', async () => {
  const o = await W.paidOrder();
  const used = W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='auth.reauth_failed' AND metadata LIKE '%/mark-delivered%' AND created_at>=?").pluck().get(new Date(Date.now() - 15 * 60_000).toISOString());
  for (let i = used; i < 5; i++) assert.equal((await check(o.id, { reauth_password: 'nope-' + i })).status, 401);
  const r = await check(o.id); assert.equal(r.status, 429); assert.equal(r.body.code, 'REAUTH_LOCKED');
  assert.equal((await mark(o.id, 'anything')).status, 429);
  assert.equal(row(o.id).status, 'PLACED');
  // other admin actions with a password still work
  assert.equal((await W.call('POST', `/api/admin/orders/${o.id}/cancel`, { reason: 'Customer asked', reauth_password: PW }, W.admin)).status, 200);
});
