// All-time money (owner, 18 Dec 2026): every rupee since the first order on one admin page. The delivered money must split
// exactly into restaurants + partners + Pakka Local + tax; revenue must match the dashboard's all-time figure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { restaurantStep, verifyPickup, verifyDelivery, deliveryCodeFor, derivedOtp } from '../src/services/core.js';

const W = await makeWorld('9574');
W.db.prepare("INSERT INTO app_settings (key,value,updated_at) VALUES ('place_check_m','0','t')").run();
test.after(() => W.close());
const admin = { id: 0, role: 'admin' }, row = (id) => W.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const get = async (p, t = W.admin) => W.call('GET', '/api/admin' + p, null, t);
const delivered = async () => { const o = await W.paidOrder(); assert.ok(restaurantStep(W.db, admin, W.rest, o.id, 'accept').ok);
  await W.call('POST', '/api/rider/position', { lat: 17.386, lng: 78.487 }, W.rider);
  const a = await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, W.rider); assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.ok(restaurantStep(W.db, admin, W.rest, o.id, 'ready').ok); const x = row(o.id);
  assert.ok(verifyPickup(W.db, W.riderId, o.id, derivedOtp('pickup', x.order_code)).ok); assert.ok(verifyDelivery(W.db, W.riderId, o.id, deliveryCodeFor(W.db, x)).ok); return row(o.id); };

test('all-time money: everything adds up and matches the dashboard', async () => {
  const empty = (await get('/all-time')).body; assert.equal(empty.delivered.orders, 0); assert.equal(empty.since, null); assert.deepEqual(empty.months, []);
  const a = await delivered(), b = await delivered();
  const cancelled = await W.paidOrder(); W.db.prepare("UPDATE orders SET status='CANCELLED' WHERE id=?").run(cancelled.id);
  const live = await W.paidOrder();
  W.db.prepare("INSERT INTO app_settings (key,value,updated_at) VALUES ('gateway_fee_bps','200','t') ON CONFLICT(key) DO UPDATE SET value='200'").run();
  assert.equal((await W.call('POST', '/api/admin/expenses', { spent_on: '2026-12-01', category: 'Ads', amount_paise: 5000 }, W.admin)).status, 201);

  const r = await get('/all-time'); assert.equal(r.status, 200, JSON.stringify(r.body)); const d = r.body, D = d.delivered;
  assert.equal(D.orders, 2); assert.equal(D.collected_paise, a.total_paise + b.total_paise);
  assert.equal(Object.values(D.bill).reduce((s, v) => s + v, 0), D.collected_paise, 'the bill parts add up to what was collected');
  assert.equal(Object.values(D.split).reduce((s, v) => s + v, 0), D.collected_paise, 'restaurants + partners + Pakka Local + tax = collected');
  assert.equal(D.split.restaurants_paise, a.restaurant_payout_paise + b.restaurant_payout_paise);
  assert.equal(D.split.pakka_local_paise, d.revenue.total_paise - d.revenue.kept_payments_paise, 'Pakka Local share = its ledger revenue from these orders');
  const ov = (await get('/overview?preset=today')).body; assert.equal(d.revenue.total_paise, ov.money.all_time_revenue_paise);
  assert.equal(d.costs.expenses_paise, 5000); assert.equal(d.costs.gateway_fee_estimate_paise, Math.round(D.collected_paise * 0.02));
  assert.equal(d.net_profit_paise, d.revenue.total_paise - d.costs.gateway_fee_estimate_paise - 5000);
  assert.deepEqual([d.not_delivered.n, d.not_delivered.paise], [1, cancelled.total_paise]); assert.deepEqual([d.in_progress.n, d.in_progress.paise], [1, live.total_paise]);
  assert.deepEqual([d.customers_paid.n, d.customers_paid.paise], [4, a.total_paise + b.total_paise + cancelled.total_paise + live.total_paise]);
  assert.equal(d.restaurants.earned_paise, D.split.restaurants_paise); assert.equal(d.restaurants.owed_paise, D.split.restaurants_paise, 'nothing paid out yet');
  assert.equal(d.partners.earned_paise, D.split.partners_paise);
  const now = d.months.find((m) => m.orders === 2); assert.ok(now, JSON.stringify(d.months)); assert.equal(now.collected_paise, D.collected_paise);
  assert.equal(d.months.reduce((s, m) => s + m.expenses_paise, 0), 5000); assert.ok(d.since);
});

test('only admins can see it', async () => {
  assert.equal((await get('/all-time', W.cust)).status, 403); assert.equal((await W.call('GET', '/api/admin/all-time')).status, 401);
});
