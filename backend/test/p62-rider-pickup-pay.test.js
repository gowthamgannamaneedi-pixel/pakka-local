// Pickup pay (owner, 12 Dec 2026): the partner is also paid for the distance from where they are to the restaurant:
// Rs 5 per km, rounded up to the rupee, set by the admin. Pakka Local pays it; the customer's bill does not change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { restaurantStep, verifyPickup, verifyDelivery, deliveryCodeFor, derivedOtp, setSetting, adminUnassign, pickupPaise } from '../src/services/core.js';

const W = await makeWorld('9560');
test.after(() => W.close());
const R = { lat: 17.385, lng: 78.4867 }, admin = { id: 0, role: 'admin' }, north = (km) => ({ lat: R.lat + km / 111.195, lng: R.lng });
const pos = (km, t = W.rider) => W.call('POST', '/api/rider/position', north(km), t);
const row = (id) => W.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const open = async () => { const o = await W.paidOrder(); assert.ok(restaurantStep(W.db, admin, W.rest, o.id, 'accept').ok); return row(o.id); };
const offer = async (id, t = W.rider) => (await W.call('GET', '/api/rider/offers', null, t)).body.offers.find((x) => x.id === id);
const accept = async (id, t = W.rider) => { const r = await W.call('POST', `/api/rider/orders/${id}/accept`, {}, t); assert.equal(r.status, 200, JSON.stringify(r.body)); return row(id); };
const deliver = (id, rider = W.riderId) => { assert.ok(restaurantStep(W.db, admin, W.rest, id, 'ready').ok); const o = row(id);
  assert.ok(verifyPickup(W.db, rider, id, derivedOtp('pickup', o.order_code)).ok); assert.ok(verifyDelivery(W.db, rider, id, deliveryCodeFor(W.db, o)).ok); return row(id); };
const ledger = (id, kind) => W.db.prepare('SELECT COALESCE(SUM(amount_paise),0) FROM platform_transactions WHERE order_id=? AND kind=?').pluck().get(id, kind);
const set = (settings) => W.call('PUT', '/api/admin/settings', { settings }, W.admin);

test('Rs 5 per km, rounded up to the rupee', () => {
  for (const [m, rs] of [[0, 0], [20, 1], [200, 1], [201, 2], [500, 3], [1000, 5], [1200, 6], [3300, 17]]) assert.equal(pickupPaise(W.db, m), rs * 100, `${m} m`);
});

test('0.5 km away: the offer shows Rs 3 more, accepting pays it, the customer pays nothing extra', async () => {
  await pos(0.5); const o = await open(), base = o.rider_payout_paise, f = await offer(o.id);
  assert.equal(f.pickup.km, 0.5); assert.equal(f.pickup.paise, 300); assert.equal(f.fee_paise, base + 300); assert.equal(f.pay_parts.total_paise, base);
  assert.equal(row(o.id).rider_payout_paise, base, 'an offer changes nothing on the order');
  const a = await accept(o.id); assert.equal(a.rider_pickup_paise, 300); assert.equal(a.rider_payout_paise, base + 300);
  assert.deepEqual([a.total_paise, a.delivery_paise], [o.total_paise, o.delivery_paise]);
  const act = (await W.call('GET', '/api/rider/offers', null, W.rider)).body.active[0]; assert.equal(act.fee_paise, base + 300); assert.equal(act.pickup.paise, 300);
  const d = deliver(o.id); assert.equal(ledger(d.id, 'rider_earning'), base + 300); assert.equal(ledger(d.id, 'delivery_margin'), d.delivery_paise - base - 300);
  const e = (await W.call('GET', '/api/rider/earnings', null, W.rider)).body.deliveries[0]; assert.deepEqual([e.amount_paise, e.pickup_paise], [base + 300, 300]);
});

test('the amount shown is the amount paid, even when the partner moves before accepting', async () => {
  await pos(2); const o = await open(), f = await offer(o.id); assert.equal(f.pickup.paise, 1000);
  await pos(2.1); assert.equal((await offer(o.id)).fee_paise, f.fee_paise, 'small movements do not change the offer');
  await pos(0.3); assert.equal((await accept(o.id)).rider_payout_paise, f.fee_paise); deliver(o.id);
});

test('a second order from the same restaurant is not paid the same trip twice', async () => {
  await pos(1); const a = await open(), b = await open(); await offer(a.id);
  assert.equal((await accept(a.id)).rider_pickup_paise, 500);
  const f = await offer(b.id); assert.equal(f.pickup.paise, 0); assert.equal((await accept(b.id)).rider_pickup_paise, 0); deliver(a.id); deliver(b.id);
});

test('taken off a partner: the next one gets pay for their own distance', async () => {
  const two = await W.addRider(260); await pos(1); await pos(3, two.token);
  const o = await open(), base = o.rider_payout_paise; assert.equal((await accept(o.id)).rider_payout_paise, base + 500);
  assert.ok(adminUnassign(W.db, { id: W.db.prepare("SELECT id FROM users WHERE role='admin'").pluck().get(), role: 'admin' }, o.id, 'bike problem').ok);
  assert.deepEqual([row(o.id).rider_payout_paise, row(o.id).rider_pickup_paise, row(o.id).rider_pickup_m], [base, 0, null]);
  assert.equal((await accept(o.id, two.token)).rider_payout_paise, base + 1500); deliver(o.id, two.id);
  W.db.prepare('UPDATE riders SET is_online=0 WHERE user_id=?').run(two.id);
});

test('no recent position: normal pay, and the app is told', async () => {
  const o = await open(); W.db.prepare("UPDATE riders SET area_at='2026-01-01T00:00:00.000Z' WHERE user_id=?").run(W.riderId);
  const f = await offer(o.id); assert.deepEqual([f.pickup.missing, f.pickup.paise, f.fee_paise], [true, 0, o.rider_payout_paise]);
  assert.equal((await accept(o.id)).rider_payout_paise, o.rider_payout_paise); deliver(o.id);
});

test('admin: rate, longest paid distance, on/off; wrong values refused; admin mode gets none', async () => {
  await pos(4); for (const bad of [{ rider_pickup_km_paise: '0' }, { rider_pickup_km_paise: '9999' }, { rider_pickup_km_paise: 'x' }, { rider_pickup_max_km: '-1' }, { rider_pickup_on: '2' }]) assert.equal((await set(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { rider_pickup_km_paise: '900' } }, W.rider)).status, 403);
  const o = await open(); assert.equal((await offer(o.id)).pickup.paise, 2000);
  assert.equal((await set({ rider_pickup_km_paise: '750' })).status, 200); assert.equal((await offer(o.id)).pickup.paise, 3000);
  assert.equal((await set({ rider_pickup_max_km: '2.5' })).status, 200); assert.equal((await offer(o.id)).pickup.paise, 1900);
  W.db.prepare('UPDATE riders SET admin_mode=1 WHERE user_id=?').run(W.riderId); assert.equal((await offer(o.id)).pickup, null); W.db.prepare('UPDATE riders SET admin_mode=0 WHERE user_id=?').run(W.riderId);
  assert.equal((await set({ rider_pickup_on: '0' })).status, 200); const f = await offer(o.id); assert.equal(f.pickup, null); assert.equal(f.fee_paise, o.rider_payout_paise);
  assert.equal((await accept(o.id)).rider_payout_paise, o.rider_payout_paise); deliver(o.id);
  assert.ok(W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='settings.update' AND metadata LIKE '%rider_pickup%'").pluck().get() >= 3, 'changes are in the audit log');
  setSetting(W.db, 'rider_pickup_on', '1');
});
