// Manual UPI refunds: started by the system only, customer adds UPI, admin approves -> pays (UTR, fresh password) -> completed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PW } from './helpers/world.js';

const W = await makeWorld('9420');
test.after(() => W.close());
let o, rid;
const idOf = (id) => W.db.prepare('SELECT o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id WHERE f.id=?').pluck().get(id);

test('restaurant rejects: refund starts, customer is asked for a UPI ID', async () => {
  o = await W.paidOrder();
  assert.equal((await W.call('POST', `/api/restaurant/orders/${o.id}/reject`, { reason: 'Items unavailable' }, W.owner)).status, 200);
  const v = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal(v.refund_detail.stage, 'awaiting_details'); assert.equal(v.refund_detail.amount_paise, o.total_paise); assert.equal(v.refund_detail.can_edit, true);
  rid = v.refund_detail.id;
  assert.equal(W.notes(W.custId, 'refund').length, 1);
});

test('customer UPI: validated, only for own order, can be corrected before approval', async () => {
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'not a upi' }, W.cust)).status, 400);
  const other = await W.customer(W.ph(302), 'Other');
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'x@okaxis' }, other)).status, 404, 'someone else cannot add a UPI ID');
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha@oksbi' }, W.cust)).status, 200);
  const r = await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'asha.k@okaxis', upi_name: 'Asha K' }, W.cust);
  assert.equal(r.body.refund.stage, 'requested'); assert.equal(r.body.refund.upi_id, 'asha.k@okaxis');
});

test('admin: sees the full UPI ID; customers and restaurants cannot see refunds', async () => {
  const list = (await W.call('GET', '/api/admin/refunds', null, W.admin)).body.refunds;
  const f = list.find((x) => x.id === rid); assert.equal(f.upi_id, 'asha.k@okaxis'); assert.equal(f.stage, 'requested');
  assert.equal((await W.call('GET', '/api/admin/refunds', null, W.cust)).status, 403);
  assert.equal((await W.call('GET', '/api/admin/refunds', null, W.owner)).status, 403);
});

test('admin workflow: cannot pay before approval; pay needs password + UTR; no double payment; customer told', async () => {
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/paid`, { order_code: idOf(rid), utr: 'UTR123456', reauth_password: PW }, W.admin)).status, 409, 'approve first');
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/approve`, { order_code: idOf(rid) }, W.admin)).status, 200);
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/refund-upi`, { upi_id: 'late@oksbi' }, W.cust)).status, 409, 'locked after approval');
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/paid`, { order_code: idOf(rid), utr: 'UTR123456' }, W.admin)).status, 401, 'fresh password needed');
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/paid`, { order_code: idOf(rid), utr: '12', reauth_password: PW }, W.admin)).status, 400);
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/paid`, { order_code: idOf(rid), utr: 'UTR123456', reauth_password: PW }, W.admin)).status, 200);
  assert.equal((await W.call('POST', `/api/admin/refunds/${rid}/paid`, { order_code: idOf(rid), utr: 'UTR123456', reauth_password: PW }, W.admin)).status, 409, 'not paid twice');
  const v = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal(v.refund_detail.stage, 'completed'); assert.equal(v.refund_detail.reference, 'UTR123456'); assert.equal(v.refund, 'REFUND_COMPLETED');
  assert.deepEqual(v.refund_detail.history.map((h) => h.stage), ['awaiting_details', 'requested', 'approved', 'completed']);
  assert.ok(W.notes(W.custId, 'Refund paid').length === 1);
});

test('failed payment goes back to the customer to fix; reject needs a reason', async () => {
  const o2 = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o2.id}/reject`, { reason: 'Restaurant too busy' }, W.owner);
  await W.call('POST', `/api/customer/orders/${o2.order_code}/refund-upi`, { upi_id: 'asha@ybl' }, W.cust);
  const id2 = W.db.prepare('SELECT id FROM refunds WHERE order_id=?').pluck().get(o2.id);
  assert.equal((await W.call('POST', `/api/admin/refunds/${id2}/reject`, {}, W.admin)).status, 400);
  await W.call('POST', `/api/admin/refunds/${id2}/approve`, { order_code: idOf(id2) }, W.admin);
  assert.equal((await W.call('POST', `/api/admin/refunds/${id2}/failed`, { note: 'UPI ID does not exist' }, W.admin)).status, 200);
  assert.equal((await W.call('POST', `/api/customer/orders/${o2.order_code}/refund-upi`, { upi_id: 'asha@okhdfcbank' }, W.cust)).body.refund.stage, 'requested');
  assert.equal((await W.call('POST', `/api/admin/refunds/${id2}/paid`, { order_code: idOf(id2), utr: 'UTR123456', reauth_password: PW }, W.admin)).status, 409);
});

test('coupon instead of a refund: one-time coupon for that customer only, payment kept counts as revenue once; or link a coupon already given', async () => {
  const rev = () => W.db.prepare("SELECT COALESCE(SUM(amount_paise),0) FROM platform_transactions WHERE account_type='platform' AND kind='kept_payment'").pluck().get();
  const o3 = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o3.id}/reject`, { reason: 'Technical issue' }, W.owner);
  const id3 = W.db.prepare('SELECT id FROM refunds WHERE order_id=?').pluck().get(o3.id), before = rev();
  assert.equal((await W.call('POST', `/api/admin/refunds/${id3}/coupon`, { order_code: idOf(id3) }, W.cust)).status, 403);
  const r = await W.call('POST', `/api/admin/refunds/${id3}/coupon`, { order_code: idOf(id3), days: 30 }, W.admin);
  assert.equal(r.status, 200); assert.match(r.body.coupon, /^BACK/);
  assert.equal(rev() - before, o3.total_paise);
  const c = W.db.prepare('SELECT * FROM coupons WHERE code=?').get(r.body.coupon);
  assert.equal(c.discount_type, 'flat'); assert.equal(c.value, o3.total_paise); assert.equal(c.max_uses, 1);
  assert.deepEqual(JSON.parse(c.only_phones), [W.db.prepare('SELECT phone FROM users WHERE id=?').pluck().get(W.custId)]);
  const v = (await W.call('GET', `/api/customer/orders/${o3.order_code}`, null, W.cust)).body.refund_detail;
  assert.equal(v.coupon_code, r.body.coupon); assert.equal(v.can_edit, false); assert.equal(v.stage, 'completed');
  assert.equal((await W.call('POST', `/api/admin/refunds/${id3}/coupon`, { order_code: idOf(id3) }, W.admin)).status, 409, 'not twice');
  assert.equal(rev() - before, o3.total_paise, 'revenue booked once');
  // a refund already rejected because a coupon was given by hand: link that coupon
  const o4 = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o4.id}/reject`, { reason: 'Technical issue' }, W.owner);
  const id4 = W.db.prepare('SELECT id FROM refunds WHERE order_id=?').pluck().get(o4.id);
  await W.call('POST', `/api/admin/refunds/${id4}/reject`, { note: 'Coupon code' }, W.admin);
  assert.equal((await W.call('POST', `/api/admin/refunds/${id4}/coupon`, { order_code: idOf(id4), code: 'NOPE404' }, W.admin)).status, 404);
  assert.equal((await W.call('POST', `/api/admin/refunds/${id4}/coupon`, { order_code: idOf(id4), code: r.body.coupon.toLowerCase() }, W.admin)).status, 200);
  assert.equal(rev() - before, o3.total_paise + o4.total_paise);
  const ov = (await W.call('GET', '/api/admin/overview', null, W.admin)).body.money;
  assert.ok(ov.kept_payment_paise >= o3.total_paise + o4.total_paise);
});

test('coupon only for restaurant-rejected orders; code is filled in (or chosen); coupons are not counted as refunded money', async () => {
  const before = (await W.call('GET', '/api/admin/overview', null, W.admin)).body.money.refunds_paise || 0;
  const o5 = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o5.id}/reject`, { reason: 'Technical issue' }, W.owner);
  const id5 = W.db.prepare('SELECT id FROM refunds WHERE order_id=?').pluck().get(o5.id);
  assert.equal((await W.call('POST', `/api/admin/refunds/${id5}/coupon`, { order_code: idOf(id5), new_code: 'no!' }, W.admin)).status, 400);
  const r = await W.call('POST', `/api/admin/refunds/${id5}/coupon`, { order_code: idOf(id5), new_code: 'sorry55' }, W.admin);
  assert.equal(r.status, 200); assert.equal(r.body.coupon, 'SORRY55');
  const mine = (await W.call('GET', `/api/admin/refunds/${id5}/coupons`, null, W.admin)).body.coupons;
  assert.ok(mine.some((c) => c.code === 'SORRY55'));
  assert.equal((await W.call('GET', '/api/admin/overview', null, W.admin)).body.money.refunds_paise || 0, before, 'a coupon is not refunded money');
  // cancelled by admin (not rejected by the restaurant): a coupon can be given too (owner, 22 Dec); a delivered order never
  const o6 = await W.paidOrder();
  W.db.prepare("UPDATE orders SET status='CANCELLED' WHERE id=?").run(o6.id);
  const pid = W.db.prepare('SELECT id FROM payments WHERE order_id=?').pluck().get(o6.id);
  const id6 = W.db.prepare("INSERT INTO refunds (order_id,payment_id,merchant_refund_id,amount_paise,reason) VALUES (?,?,?,?,'Cancelled by admin')").run(o6.id, pid, 'MR-T6', o6.total_paise).lastInsertRowid;
  assert.equal((await W.call('POST', `/api/admin/refunds/${id6}/coupon`, { order_code: idOf(id6) }, W.admin)).status, 200);
});
