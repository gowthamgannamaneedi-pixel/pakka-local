// Growth reports (owner, 12 Dec 2026): lost customers, offers for one hostel, restaurant speed, partner report, searches, nightly summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { onlineTracker, partnerReport, logSearch, sendAdminSummary, daySummary } from '../src/services/growthReports.js';
import { audienceUsers } from '../src/services/push.js';

const W = await makeWorld('9564');
// these tests are not about the place check (p73): their test addresses use made-up GPS points far from the places
W.db.prepare("INSERT INTO app_settings (key,value,updated_at) VALUES ('place_check_m','0','t')").run();
test.after(() => W.close());
const get = async (p) => { const r = await W.call('GET', '/api/admin' + p, null, W.admin); assert.equal(r.status, 200, p + JSON.stringify(r.body)); return r.body; };
const uid = (n) => W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(W.ph(n)), ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const unpaid = async (token) => { const r = await W.call('POST', '/api/customer/orders', W.cart(), token); assert.equal(r.status, 201, JSON.stringify(r.body)); W.db.prepare("UPDATE orders SET status='EXPIRED' WHERE order_code=?").run(r.body.order_code); return r.body.order_code; };

let esha;
test('lost customers: steps, people who did not pay, people who paid later, people who never tried', async () => {
  const b = await W.customer(W.ph(302), 'Bala'), c = await W.customer(W.ph(303), 'Chitra'); await W.customer(W.ph(304), 'Dev');
  W.db.prepare("INSERT INTO customer_addresses (customer_id,kind,label,place_name,delivery_location_id) VALUES (?,'listed','pg','Sunrise Hostel',?)").run(uid(304), W.loc); esha = await W.customer(W.ph(305), 'Esha');
  await unpaid(b); const last = await unpaid(b); await unpaid(c); await W.paidOrder({}, c); await W.paidOrder(); await W.paidOrder();
  const d = await get('/lost-customers?preset=today');
  assert.deepEqual(d.steps, { signed_up: 5, address: 4, tried: 3, paid: 2, again: 1 });
  assert.deepEqual([d.unpaid.orders, d.unpaid.people, d.unpaid.paid_later, d.unpaid.lost_people], [3, 2, 1, 1]);
  const x = d.unpaid.list[0]; assert.deepEqual([x.name, x.order_code, x.tries, x.ordered_before, x.items], ['Bala', last, 2, false, '1 x Biryani']); assert.equal(d.unpaid.lost_paise, x.total_paise);
  assert.deepEqual(d.address_only.list.map((y) => [y.name, y.place]), [['Dev', 'Sunrise Hostel']]); assert.deepEqual(d.signed_only.list.map((y) => y.name), ['Esha']);
  assert.equal((await get('/lost-customers?preset=yesterday')).steps.signed_up, 0); assert.equal((await get('/lost-customers?preset=all')).steps.signed_up, 5);
  assert.deepEqual(audienceUsers(W.db, 'unpaid', 7), [uid(302)]); assert.deepEqual(audienceUsers(W.db, 'never_ordered').sort(), [302, 304, 305].map(uid).sort());
});

test('an offer for one hostel: goes to its customers, the coupon works only for delivery there', async () => {
  const info = await get('/place-offer?id=' + W.loc); assert.equal(info.get_message, 4, 'ordered there or saved it'); assert.equal(info.on_phone, 0);
  W.db.prepare('UPDATE delivery_locations SET lat=17.386, lng=78.487 WHERE id=?').run(W.loc);
  const post = (b) => W.call('POST', '/api/admin/place-offer', b, W.admin), coupon = { code: 'SUNRISE20', discount_type: 'percent', value: 2000, per_customer_limit: 1 };
  assert.equal((await post({ place_id: W.loc, title: 'Hi', body: 'x', coupon: { ...coupon, value: 0 } })).status, 400); assert.equal(W.db.prepare('SELECT COUNT(*) FROM campaigns').pluck().get(), 0, 'nothing is sent when the coupon is wrong');
  const r = await post({ place_id: W.loc, title: 'For your hostel', body: '20% off today.', coupon }); assert.equal(r.status, 201, JSON.stringify(r.body)); assert.deepEqual([r.body.sent_to, r.body.code], [4, 'SUNRISE20']);
  assert.equal(W.db.prepare("SELECT body FROM notifications WHERE user_id=? AND kind='promo'").pluck().get(uid(304)), '20% off today. Use code SUNRISE20.'); assert.equal(W.db.prepare("SELECT COUNT(*) FROM notifications WHERE user_id=? AND kind='promo'").pluck().get(uid(305)), 0);
  const other = (await W.call('POST', '/api/admin/locations', { name: 'Moon Hostel', address: 'Uppal Road', delivery_fee_paise: 4000, distance_km: 2 }, W.admin)).body.id; W.db.prepare('UPDATE delivery_locations SET lat=17.39, lng=78.49 WHERE id=?').run(other);
  const q = async (o) => (await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'SUNRISE20', ...o }), W.cust)).body;
  assert.ok((await q({})).discount_paise > 0); const no = await q({ location_id: other }); assert.match(no.coupon_error, /only for delivery to Sunrise Hostel/); assert.ok(!no.discount_paise);
  const seen = async (t) => (await W.call('GET', '/api/customer/coupons?restaurant_id=' + W.rest, null, t)).body.coupons.map((c) => c.code); assert.deepEqual(await seen(W.cust), ['SUNRISE20']);
  assert.deepEqual(await seen(esha), [], 'others do not see it');
  const o = await W.paidOrder({ coupon: 'SUNRISE20' }); assert.ok(o.discount_paise > 0); assert.match(o.coupon_scope, /delivery to Sunrise Hostel/);
  const c = (await get('/coupons')).coupons[0]; assert.deepEqual([c.only_places, c.places, c.restaurant], [[W.loc], 'Sunrise Hostel', null]);
  await W.call('PUT', '/api/admin/coupons/' + c.id, { ...c, only_places: undefined, active: true }, W.admin); assert.deepEqual((await get('/coupons')).coupons[0].only_places, [W.loc], 'kept when left out');
});

test('restaurant speed: usual accept and cooking time, late orders', async () => {
  const at = (id, type, min) => { W.db.prepare('DELETE FROM order_events WHERE order_id=? AND event_type=?').run(id, type); W.db.prepare('INSERT INTO order_events (order_id,event_type,created_at) VALUES (?,?,?)').run(id, type, ago(min)); };
  const ids = W.db.prepare("SELECT id FROM orders WHERE status='PLACED' ORDER BY id").pluck().all(); assert.ok(ids.length >= 3);
  [[60, 58, 40], [60, 56, 6], [60, 50, 35]].forEach(([p, a, r], i) => { at(ids[i], 'PAYMENT_SUCCESS', p); at(ids[i], 'RESTAURANT_ACCEPTED', a); at(ids[i], 'FOOD_READY', r); });
  const pack = W.db.prepare('SELECT packing_buffer_min FROM restaurants WHERE id=?').pluck().get(W.rest) || 0, x = (await get('/restaurant-speed?preset=all')).restaurants[0];
  assert.deepEqual([x.accept_min, x.slowest_accept_min, x.cook_min, x.timed, x.late, x.plan_min], [4, 10, 18, 3, 1, 20 + pack]); assert.equal(x.late_by_min, 30 - pack);
});

test('partner report: online time counts only while the app checks in; hours with too few partners', async () => {
  W.db.prepare('DELETE FROM rider_online_log').run(); const t = onlineTracker(W.db), now = Date.now() - 2 * 3600_000; t.start(W.riderId, now);
  for (let s = 5; s <= 600; s += 5) t.beat(W.riderId, now + s * 1000); t.beat(W.riderId, now + 3600_000); t.beat(W.riderId, now + 3600_000 + 60_000, true);      // a 50 minute gap is not counted
  const d = partnerReport(W.db), x = d.riders.find((y) => y.id === W.riderId); assert.equal(x.online_min, 11); assert.equal(x.delivered, 0); assert.ok(d.counted_from);
  const h = d.hours.reduce((s, y) => s + y.orders, 0); assert.ok(h >= 4); assert.ok(d.hours.every((y) => y.partners >= 0 && y.partners <= 1));
  const r = await get('/partner-report?preset=today'); assert.equal(r.riders.find((y) => y.id === W.riderId).name, x.name);
});

test('searches: words and counts only, missing ones first, phone numbers never kept', async () => {
  const s = (q, found) => W.call('POST', '/api/public/searched', { q, found });
  await s('Pizza', false); await s(' pizza ', false); await s('biryani', true); await s('momos', false); await s('9876543210', false); await s('<b>', false); await s({ a: 1 }, false); assert.equal((await s('ab', false)).status, 200);
  const d = await get('/searches?preset=today'); assert.deepEqual([d.searches, d.not_found], [4, 3]); assert.deepEqual(d.missing.map((x) => [x.q, x.n, x.on_menu_now]), [['pizza', 2, false], ['momos', 1, false]]); assert.deepEqual(d.top, [{ q: 'biryani', n: 1 }]);
  assert.deepEqual(W.db.prepare('SELECT * FROM search_log LIMIT 1').all().map((x) => Object.keys(x))[0], ['day', 'q', 'n', 'misses']); assert.equal(logSearch(W.db, 'చికెన్ బిర్యానీ', true), true);
});

test('nightly summary: once a night at the chosen time, also after midnight, can be switched off', async () => {
  const day = '2026-12-20', at = (hm, d = day) => Date.parse(`${d}T${hm}:00.000Z`) - 330 * 60_000, n = () => W.db.prepare("SELECT COUNT(*) FROM notifications WHERE event_id LIKE 'daysum:%'").pluck().get();
  assert.equal(sendAdminSummary(W.db, at('22:29')), 0); assert.equal(sendAdminSummary(W.db, at('22:31')), 1); assert.equal(sendAdminSummary(W.db, at('23:50')), 0); assert.equal(n(), 1);
  assert.equal(sendAdminSummary(W.db, at('01:00', '2026-12-21')), 0, 'that night was already sent'); assert.equal(sendAdminSummary(W.db, at('01:00', '2026-12-22')), 1, 'late, for the 21st'); assert.ok(W.db.prepare("SELECT 1 FROM notifications WHERE event_id LIKE 'daysum:2026-12-21:%'").get());
  assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { admin_summary_at: '22:17' } }, W.admin)).status, 400); assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { admin_summary_at: '21:00', admin_summary_on: '0' } }, W.admin)).status, 200);
  assert.equal(sendAdminSummary(W.db, at('23:00', '2026-12-23')), 0); const s = daySummary(W.db, new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)); assert.match(s.body, /did not finish paying/); assert.equal((await get('/day-summary')).on, false);
});

test('only admins can open the reports', async () => {
  for (const p of ['lost-customers', 'restaurant-speed', 'partner-report', 'searches', 'day-summary', 'place-offer?id=1']) for (const t of [W.owner, W.rider, W.cust]) assert.equal((await W.call('GET', '/api/admin/' + p, null, t)).status, 403);
});
