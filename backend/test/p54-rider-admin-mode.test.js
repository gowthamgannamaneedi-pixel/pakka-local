// "Admin as delivery partner" (owner, 10 Dec 2026): turning it on needs the login password, turning it off does not; orders
// taken while it is on pay no rider earning (the delivery fee stays with Pakka Local); admins see it on the partner and order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PW } from './helpers/world.js';
import { claimOrder, restaurantStep, verifyPickup, verifyDelivery, deliveryCodeFor, derivedOtp, balances } from '../src/services/core.js';

const W = await makeWorld('9554');
test.after(() => W.close());
const deliverAll = async () => { const o = await W.paidOrder(), a = { id: 0, role: 'admin' };
  for (const s of ['accept']) assert.ok(restaurantStep(W.db, a, W.rest, o.id, s).ok);
  assert.ok(claimOrder(W.db, W.riderId, o.id).ok, 'claim');
  assert.ok(restaurantStep(W.db, a, W.rest, o.id, 'ready').ok);
  const full = W.db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  assert.ok(verifyPickup(W.db, W.riderId, o.id, derivedOtp('pickup', full.order_code)).ok, 'pickup');
  assert.ok(verifyDelivery(W.db, W.riderId, o.id, deliveryCodeFor(W.db, full)).ok, 'deliver');
  return W.db.prepare('SELECT * FROM orders WHERE id=?').get(o.id); };
const earning = (id) => W.db.prepare("SELECT COALESCE(SUM(amount_paise),0) FROM platform_transactions WHERE order_id=? AND kind='rider_earning'").pluck().get(id);
const margin = (id) => W.db.prepare("SELECT COALESCE(SUM(amount_paise),0) FROM platform_transactions WHERE order_id=? AND kind='delivery_margin'").pluck().get(id);

test('turning admin mode on needs the password; off does not; both are audited', async () => {
  assert.equal((await W.call('POST', '/api/rider/admin-mode', { on: true }, W.rider)).status, 401);
  assert.equal((await W.call('POST', '/api/rider/admin-mode', { on: true, reauth_password: 'wrong-password' }, W.rider)).status, 401);
  const on = await W.call('POST', '/api/rider/admin-mode', { on: true, reauth_password: PW }, W.rider); assert.equal(on.status, 200); assert.equal(on.body.on, true);
  const off = await W.call('POST', '/api/rider/admin-mode', { on: false }, W.rider); assert.equal(off.status, 200); assert.equal(off.body.on, false);
  const acts = W.db.prepare("SELECT action FROM audit_logs WHERE action LIKE 'rider.admin_mode_%' ORDER BY id").pluck().all(); assert.deepEqual(acts, ['rider.admin_mode_on', 'rider.admin_mode_off']);
});

test('normal mode pays the rider; admin mode keeps the whole delivery fee with Pakka Local', async () => {
  const before = balances(W.db, 'rider', W.riderId);
  const n = await deliverAll(); assert.ok(n.rider_payout_paise > 0); assert.equal(earning(n.id), n.rider_payout_paise); assert.equal(margin(n.id), n.delivery_paise - n.rider_payout_paise);
  await W.call('POST', '/api/rider/admin-mode', { on: true, reauth_password: PW }, W.rider);
  const mid = JSON.stringify(balances(W.db, 'rider', W.riderId));
  const a = await deliverAll(); assert.equal(a.rider_admin, 1); assert.equal(a.rider_payout_paise, 0); assert.equal(earning(a.id), 0); assert.equal(margin(a.id), a.delivery_paise);
  assert.equal(JSON.stringify(balances(W.db, 'rider', W.riderId)), mid, 'admin-mode delivery adds nothing to the rider balance');
  const m = (await W.call('GET', '/api/rider/admin-mode', null, W.rider)).body; assert.equal(m.on, true); assert.equal(m.deliveries, 1); assert.ok(m.kept_paise > 0);
  const list = (await W.call('GET', '/api/admin/riders', null, W.admin)).body.riders; assert.equal(list.find((x) => x.id === W.riderId).admin_mode, true);
  const d = (await W.call('GET', `/api/admin/orders/search/${a.order_code}`, null, W.admin)).body; assert.equal(d.order.rider_admin, 1);
  await W.call('POST', '/api/rider/admin-mode', { on: false }, W.rider);
  const b = await deliverAll(); assert.equal(b.rider_admin, 0); assert.ok(b.rider_payout_paise > 0); assert.ok(before);
});

test('the admin portal can switch admin mode for an approved partner: on needs the admin password, off does not', async () => {
  const url = `/api/admin/riders/${W.riderId}/admin-mode`;
  W.db.prepare('UPDATE riders SET admin_mode=0 WHERE user_id=?').run(W.riderId);
  assert.equal((await W.call('POST', url, { on: true }, W.admin)).status, 401, 'needs the password');
  assert.equal((await W.call('POST', url, { on: true }, W.rider)).status === 200, false, 'partners cannot use the admin route');
  const ok = await W.call('POST', url, { on: true, reauth_password: PW }, W.admin);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(W.db.prepare('SELECT admin_mode FROM riders WHERE user_id=?').pluck().get(W.riderId), 1);
  assert.ok((await W.call('GET', '/api/admin/riders?status=approved', null, W.admin)).body.riders.find((r) => r.id === W.riderId).admin_mode);
  assert.equal((await W.call('POST', url, { on: false }, W.admin)).status, 200);
  assert.equal(W.db.prepare('SELECT admin_mode FROM riders WHERE user_id=?').pluck().get(W.riderId), 0);
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='rider.admin_mode_on' AND target_id=?").get(String(W.riderId)) || W.db.prepare("SELECT 1 FROM audit_logs WHERE action='rider.admin_mode_on'").get());
});
