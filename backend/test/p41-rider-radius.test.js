// Delivery partners get an order only when its restaurant is within rider_offer_radius_km (owner: 7 km) of where they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setSetting } from '../src/services/core.js';

const W = await makeWorld('9450');
test.after(() => W.close());
const pos = (t, lat, lng) => W.call('POST', '/api/rider/position', { lat, lng }, t);
const offers = async (t) => (await W.call('GET', '/api/rider/offers', null, t)).body;

test('only partners within 7 km of the restaurant see, get alerted for and can accept the order', async () => {
  setSetting(W.db, 'rider_offer_radius_km', '7');
  const far = await W.addRider(220);
  await pos(far.token, 17.50, 78.49);                 // ~12.7 km north of the kitchen (17.385, 78.4867)
  await pos(W.rider, 17.42, 78.49);                   // ~3.9 km
  const o = await W.paidOrder();
  await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner);
  assert.ok((await offers(W.rider)).offers.some((x) => x.id === o.id), 'near partner sees it');
  assert.ok(!(await offers(far.token)).offers.some((x) => x.id === o.id), 'far partner does not');
  assert.equal(W.notes(far.id, 'rider_offer').length, 0, 'far partner gets no alert');
  const r = await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, far.token);
  assert.equal(r.status, 409); assert.match(r.body.error, /within 7 km/);
  assert.equal((await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, W.rider)).status, 200);
});

test('no partner within 7 km: the customer is told before paying', async () => {
  setSetting(W.db, 'rider_offer_radius_km', '7');
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE rider_id=?").run(W.riderId);
  W.db.prepare('UPDATE riders SET area_lat=17.60, area_lng=78.49').run();      // everyone ~24 km away
  const q = await W.call('POST', '/api/customer/quote', W.cart(), W.cust);
  assert.equal(q.status, 409); assert.equal(q.body.code, 'NO_RIDERS'); assert.match(q.body.error, /near/);
  setSetting(W.db, 'rider_offer_radius_km', '');
  assert.equal((await W.call('POST', '/api/customer/quote', W.cart(), W.cust)).status, 200, 'empty = no limit');
});
