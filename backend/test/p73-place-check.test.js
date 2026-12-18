// p73: a place from the list (PG, hostel, college) counts only when the customer's phone is within place_check_m (100 m by
// default) of it: when saving the place with GPS, and again when placing the order. Farther away = a new location.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9573');
after(() => W.close());
const P = { lat: 17.39, lng: 78.49 };                                                   // the listed place's map point
const at = (dLat, acc = 15) => ({ lat: P.lat + dLat, lng: P.lng, accuracy_m: acc, captured_at: new Date().toISOString() });   // 0.001 lat ≈ 111 m
const place = (await W.call('POST', '/api/admin/locations', { name: 'Yashoda Test PG', address: 'Main Road', delivery_fee_paise: 2000, lat: P.lat, lng: P.lng }, W.admin)).body.id;
const listed = async (gps) => W.call('POST', '/api/customer/addresses', { kind: 'listed', label: 'pg', delivery_location_id: place, room: '210', ...(gps ? { ...gps, confirm: true } : {}) }, W.cust);
const order = (address_id, here) => W.call('POST', '/api/customer/orders', { restaurant_id: W.rest, items: [{ id: W.item, qty: 1 }], address_id, confirm_destination: true, ...(here ? { here } : {}) }, W.cust);

test('saving a listed place with GPS: accepted within 100 m, refused farther away', async () => {
  const far = await listed(at(0.005));                                                  // about 556 m away
  assert.equal(far.status, 409); assert.equal(far.body.code, 'NOT_AT_PLACE'); assert.equal(far.body.limit_m, 100); assert.ok(far.body.distance_m > 500);
  assert.match(far.body.error, /Yashoda Test PG/);
  const near = await listed(at(0.0005));                                                // about 56 m away
  assert.equal(near.status, 201);
  const edit = await W.call('PUT', `/api/customer/addresses/${near.body.address.id}`, { ...at(0.004), confirm: true }, W.cust);
  assert.equal(edit.status, 409, 'a new reading far from the place is refused too');
});

test('placing an order to a listed place checks where the phone is now', async () => {
  const id = (await listed()).body.address.id;                                          // saved without GPS: the place's own point
  assert.equal((await order(id)).body.code, 'HERE_REQUIRED');
  const far = await order(id, at(0.006));
  assert.equal(far.status, 409); assert.equal(far.body.code, 'NOT_AT_PLACE'); assert.equal(far.body.place, 'Yashoda Test PG');
  assert.equal((await order(id, at(0.006, 400))).body.code, 'WEAK_GPS', 'a rough reading far away asks to try again');
  assert.equal((await order(id, { ...at(0), captured_at: new Date(Date.now() - 10 * 60_000).toISOString() })).body.code, 'HERE_STALE');
  const ok = await order(id, at(0.0004, 22));
  assert.equal(ok.status, 201);
  const o = W.db.prepare('SELECT dest_here_m, dest_here_acc_m, dest_kind FROM orders WHERE order_code=?').get(ok.body.order_code);
  assert.equal(o.dest_kind, 'listed'); assert.ok(o.dest_here_m > 30 && o.dest_here_m < 60); assert.equal(o.dest_here_acc_m, 22);
  const adm = (await W.call('GET', `/api/admin/orders/search/${ok.body.order_code}`, null, W.admin)).body.order;
  assert.equal(adm.dest_here_m, o.dest_here_m, 'admin sees how far the phone was');
});

test('an old saved reading far from the place is ignored: the order goes to the place itself', async () => {
  const id = (await listed()).body.address.id;
  W.db.prepare('UPDATE customer_addresses SET lat=?, lng=?, accuracy_m=10, captured_at=? WHERE id=?').run(P.lat + 0.005, P.lng, new Date().toISOString(), id);
  const ok = await order(id, at(0.0002));
  assert.equal(ok.status, 201);
  const o = W.db.prepare('SELECT dest_lat, dest_coord_source FROM orders WHERE order_code=?').get(ok.body.order_code);
  assert.equal(o.dest_coord_source, 'location'); assert.equal(o.dest_lat, P.lat);
});

test('GPS addresses are not checked; admin can change the distance or switch the check off', async () => {
  const g = (await W.call('POST', '/api/customer/addresses', { label: 'other', place_name: 'Friend room', room: '4', ...at(0.02), confirm: true }, W.cust)).body.address.id;
  assert.equal((await order(g)).status, 201, 'a GPS address needs no phone check');
  assert.equal((await W.call('GET', '/api/admin/locations', null, W.admin)).body.place_check_m, '100');
  for (const bad of ['10', '5000', 'abc']) assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { place_check_m: bad } }, W.admin)).status, 400);
  const id = (await listed()).body.address.id;
  assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { place_check_m: '1000' } }, W.admin)).status, 200);
  assert.equal((await order(id, at(0.006))).status, 201, '667 m is fine with a 1000 m check');
  assert.equal((await W.call('PUT', '/api/admin/settings', { settings: { place_check_m: '0' } }, W.admin)).status, 200);
  assert.equal((await order(id)).status, 201, 'check off: no phone location needed');
  assert.equal((await W.call('GET', '/api/customer/addresses', null, W.cust)).body.place_check_m, 0);
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='settings.update' AND metadata LIKE '%place_check_m%'").get(), 'the change is in the audit log');
});
