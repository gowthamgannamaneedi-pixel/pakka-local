// Order ID needed for every refund (owner, 29 Dec): the admin types the customer's order ID; it must be the ID of that refund,
// the order must be cancelled or rejected, and one order is refunded (or given a coupon) only once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld, PW } from './helpers/world.js';

const W = await makeWorld('9685');
test.after(() => W.close());
const refundOf = (orderId) => W.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(orderId);
const post = (id, action, body, who = W.admin) => W.call('POST', `/api/admin/refunds/${id}/${action}`, body, who);
const check = async (code, who = W.admin) => W.call('GET', `/api/admin/refunds/check?code=${encodeURIComponent(code)}`, null, who);
const rejected = async (upi = true) => { const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/reject`, { reason: 'Items unavailable' }, W.owner);
  if (upi) await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust); return { o, f: refundOf(o.id) }; };
const HAND = { method: 'upi', reference: '', note: 'Sent by PhonePe', reauth_password: PW };

test('no ID, an unknown ID or the ID of another order: refused on every way to settle a refund, nothing changes', async () => {
  const A = await rejected(), B = await rejected();
  for (const [code, status, why] of [[undefined, 400, 'ORDER_ID_REQUIRED'], ['  ', 400, 'ORDER_ID_REQUIRED'], ['PL000000ZZZZZZ', 404, 'ORDER_ID_UNKNOWN'], [B.o.order_code, 409, 'ORDER_ID_MISMATCH']]) {
    for (const [action, body] of [['approve', {}], ['coupon', {}], ['mark-paid/check', HAND]]) {
      const r = await post(A.f.id, action, { ...body, order_code: code }); assert.equal(r.status, status, `${action} ${code}`); assert.equal(r.body.code ?? why, why); }
  }
  assert.deepEqual([refundOf(A.o.id), refundOf(B.o.id)], [A.f, B.f], 'nothing changed');
  assert.equal((await post(A.f.id, 'approve', { order_code: A.o.order_code })).status, 200);
  assert.equal((await post(A.f.id, 'paid', { utr: 'UTR85000001', reauth_password: PW })).status, 400, 'the ID again when paying');
  assert.equal((await post(A.f.id, 'paid', { utr: 'UTR85000001', reauth_password: PW, order_code: B.o.order_code })).status, 409);
  assert.equal((await post(A.f.id, 'paid', { utr: 'UTR85000001', reauth_password: PW, order_code: ` #${A.o.order_code.toLowerCase()} ` })).status, 200, 'small letters, spaces and # do not matter');
  assert.match(W.db.prepare("SELECT metadata FROM audit_logs WHERE action='refund.paid' ORDER BY id DESC LIMIT 1").pluck().get(), new RegExp(A.o.order_code), 'kept in the audit log');
});

test('mark paid by hand: the ID is checked in step 1 and again in step 2', async () => {
  const { o, f } = await rejected(false), other = await rejected(false);
  const one = await post(f.id, 'mark-paid/check', { ...HAND, order_code: o.order_code }); assert.equal(one.status, 200);
  assert.equal((await post(f.id, 'mark-paid', { ...HAND, order_code: other.o.order_code, ticket: one.body.ticket })).status, 409);
  assert.equal(refundOf(o.id).stage, 'awaiting_details');
  const two = await post(f.id, 'mark-paid/check', { ...HAND, order_code: o.order_code });
  assert.equal((await post(f.id, 'mark-paid', { ...HAND, order_code: o.order_code, ticket: two.body.ticket })).status, 200);
});

test('one order is refunded only once, also when a second refund row exists', async () => {
  const { o, f } = await rejected(); await post(f.id, 'approve', { order_code: o.order_code });
  assert.equal((await post(f.id, 'paid', { utr: 'UTR85000009', reauth_password: PW, order_code: o.order_code })).status, 200);
  const id2 = W.db.prepare("INSERT INTO refunds (order_id,payment_id,merchant_refund_id,amount_paise,reason,stage) VALUES (?,?,?,?,'again','requested')").run(o.id, f.payment_id, `${o.order_code}-R2`, f.amount_paise).lastInsertRowid;
  for (const [a, b] of [['approve', {}], ['coupon', {}], ['mark-paid/check', HAND]]) { const r = await post(id2, a, { ...b, order_code: o.order_code }); assert.equal(r.status, 409, a); assert.match(r.body.error, /already paid/); }
});

test('Check an order ID: says yes only for an open refund, tells why not, and lists earlier refunds of that customer', async () => {
  for (const who of [W.cust, W.owner, W.rider]) assert.equal((await check('PL1', who)).status, 403);
  assert.equal((await check(' ')).status, 400);
  const no = (await check('PL000000ZZZZZZ')).body; assert.equal(no.found, false); assert.equal(no.can, false);
  const { o, f } = await rejected(); let r = (await check(o.order_code.toLowerCase())).body;
  assert.equal(r.can, true); assert.equal(r.refund.id, f.id); assert.equal(r.order.status, 'REJECTED');
  assert.ok(r.earlier.length >= 2, 'refunds paid in the tests above'); assert.ok(r.earlier.every((x) => x.order_code !== o.order_code));
  await post(f.id, 'coupon', { order_code: o.order_code }); r = (await check(o.order_code)).body;
  assert.equal(r.can, false); assert.equal(r.why, 'coupon'); assert.match(r.text, /Do not refund again/);
  const live = await W.paidOrder(); assert.equal((await check(live.order_code)).body.why, 'running');
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(live.id); assert.equal((await check(live.order_code)).body.why, 'delivered');
  W.db.prepare("UPDATE orders SET status='EXPIRED' WHERE id=?").run(live.id); assert.equal((await check(live.order_code)).body.why, 'no_payment');
});

test('screens: the order ID box is in all four refund forms and the check box is on the Refunds page', () => {
  const js = fs.readFileSync(new URL('../../frontend/public/admin/app.js', import.meta.url), 'utf8');
  for (const k of ['rf-ok', 'rf-coupon', 'rf-paid', 'rfq']) assert.match(js, new RegExp(`data-form="${k}" data-id="[^"]+">\\$\\{OID\\(\\)\\}`), k);
  assert.ok(js.includes('Check an order ID') && js.includes('Do not refund'));
});
