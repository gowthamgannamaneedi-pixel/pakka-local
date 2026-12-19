// Live route (owner, 19 Dec 2026): the customer's map must never show a false place, distance or line. Where the rider is on the road line,
// riding the other way, taking another road, weak GPS, impossible jumps, and a road that does not really join the two places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { liveRoute, cachedRoute, setRouteFetcher, forgetRoute, needsRoute, meters } from '../src/services/liveRoute.js';
import { config } from '../src/config.js';
import { recordLocation, customerView, WEAK_M } from '../src/services/tracking.js';

const O = { lat: 17.33, lng: 78.29 }, M = 1 / 111195, at = (north, east = 0) => ({ lat: O.lat + north * M, lng: O.lng + east * M / Math.cos(O.lat * Math.PI / 180) }), pt = (n, e) => { const p = at(n, e); return [p.lat, p.lng]; };
const near = (a, b, d, msg) => assert.ok(Math.abs(a - b) <= d, `${msg || ''} ${a} should be about ${b}`);
test.after(() => setRouteFetcher(null));

test('distance left is measured along the road, also between two far-apart bends', async () => {
  let calls = 0; setRouteFetcher(async () => { calls++; return [pt(0), pt(2000), pt(2000, 500)]; });      // 2 km straight with no point in between, then 500 m east
  const to = at(2000, 500); let r = await liveRoute(1, at(0), to, 1e6, { t: 1 }); near(r.distance_m, 2500, 5);
  r = await liveRoute(1, at(900, 6), to, 1e6 + 5000, { t: 2 }); near(r.distance_m, 1600, 8, 'halfway between bends'); assert.equal(r.on, true); near(r.coords[0][1], O.lng, 1e-5, 'drawn on the road, not beside it');
  assert.equal(calls, 1, 'no new lookup while on the line');
});

test('riding the other way: one reading changes nothing, the second gives a new route from where they are', async () => {
  let calls = 0; const seen = []; setRouteFetcher(async (from, to, heading) => { calls++; seen.push(heading); return [[from.lat, from.lng], [to.lat, to.lng]]; });
  const to = at(3000); await liveRoute(2, at(0), to, 1e6, { t: 1 }); const there = await liveRoute(2, at(1000), to, 1.01e6, { t: 2, heading: 0, speed: 8 }); near(there.distance_m, 2000, 5);
  const one = await liveRoute(2, at(940), to, 1.02e6, { t: 3, heading: 180, speed: 8 }); assert.equal(calls, 1); near(one.distance_m, 2060, 5, 'already counts up');
  const again = await liveRoute(2, at(940), to, 1.021e6, { t: 3, heading: 180, speed: 8 }); assert.equal(calls, 1, 'the same reading seen by a second screen is not counted twice'); near(again.distance_m, 2060, 5);
  const two = await liveRoute(2, at(880), to, 1.03e6, { t: 4, heading: 180, speed: 8 }); assert.equal(calls, 2); assert.equal(seen[1], 180, 'their direction is passed on'); assert.equal(two.changed, 'other_way'); near(two.distance_m, 2120, 5);
  assert.notEqual(two.id, one.id);
  await liveRoute(2, at(860), to, 1.04e6, { t: 5, heading: 180, speed: 8 }); await liveRoute(2, at(900), to, 1.05e6, { t: 6, heading: 0, speed: 8 });
  const back = await liveRoute(2, at(1010), to, 1.06e6, { t: 7, heading: 0, speed: 8 }); assert.equal(back.changed, null, 'the note goes away once they ride towards the customer again'); near(back.distance_m, 1990, 8);
});

test('another road: no distance while the new route is being found, then the new one; a single stray reading is ignored', async () => {
  let ok = true, calls = 0; setRouteFetcher(async (from, to) => { calls++; return ok ? [[from.lat, from.lng], [to.lat, to.lng]] : null; });
  const to = at(3000); await liveRoute(3, at(0), to, 1e6, { t: 1 });
  let r = await liveRoute(3, at(500, 90), to, 1.01e6, { t: 2 }); assert.equal(calls, 1); assert.ok(r.distance_m, 'one stray reading');
  r = await liveRoute(3, at(560), to, 1.02e6, { t: 3 }); near(r.distance_m, 2440, 5); assert.equal(calls, 1);
  ok = false; await liveRoute(3, at(600, 90), to, 1.03e6, { t: 4 }); r = await liveRoute(3, at(600, 150), to, 1.04e6, { t: 5 });
  assert.deepEqual(r, { rerouting: true }, 'never the old distance'); assert.equal(cachedRoute(3, at(600, 150), to, { t: 5 }), null);
  assert.equal(needsRoute(3, 6), true); assert.equal(needsRoute(3, 60_000), false, 'with no map open the arrival time goes on from the straight distance');
  ok = true; const n = calls; r = await liveRoute(3, at(600, 150), to, 1.042e6, { t: 5 }); assert.equal(calls, n, 'not asked again straight away'); r = await liveRoute(3, at(600, 160), to, 1.05e6, { t: 6 }); assert.equal(r.changed, 'other_road'); near(r.distance_m, meters(at(600, 160), to), 5);
});

test('a road line that does not reach the two places is not used', async () => {
  setRouteFetcher(async () => [pt(0), pt(1000)]); assert.equal(await liveRoute(4, at(0), at(9000), 1e6, { t: 1 }), null);
  setRouteFetcher(async () => [pt(5000), pt(9000)]); assert.equal(await liveRoute(5, at(0), at(9000), 1e6, { t: 1 }), null); forgetRoute(5);
  setRouteFetcher(async () => { throw new Error('down'); }); assert.equal(await liveRoute(6, at(0), at(900), 1e6, { t: 1 }), null);
});

test('customer screen: bad GPS never moves the rider; weak-only GPS gives no distance; the line is sent once', async () => {
  setRouteFetcher(async (from, to) => [[from.lat, from.lng], [(from.lat + to.lat) / 2, from.lng], [to.lat, to.lng]]);
  const W = await makeWorld('9477'); try {
    const o = await W.paidOrder(); await W.call('POST', `/api/restaurant/orders/${o.id}/accept`, {}, W.owner); await W.call('POST', `/api/rider/orders/${o.id}/accept`, {}, W.rider); await W.call('POST', `/api/restaurant/orders/${o.id}/ready`, {}, W.owner);
    const otp = (await W.call('GET', `/api/restaurant/orders/${o.id}`, null, W.owner)).body.order.pickup_otp; await W.call('POST', `/api/rider/orders/${o.id}/pickup`, { otp }, W.rider);
    const d = W.db.prepare('SELECT dest_lat AS lat, dest_lng AS lng FROM orders WHERE id=?').get(o.id), go = (n, e = 0) => ({ lat: d.lat - n * M, lng: d.lng + e * M }), t0 = Date.now() + 120_000;
    const rec = (p, s, more) => recordLocation(W.db, W.riderId, { ...p, accuracy: 10, ...more }, t0 + s * 1000), view = (s, have) => customerView(W.db, W.custId, o.order_code, t0 + s * 1000, have);
    assert.equal(rec(go(2000), 0).next_ms, 5000, 'a little more often while the food is on the way');
    let v = await view(1, '0'); near(v.route.distance_m, 2000, 10); assert.ok(v.route.full.length >= 3); assert.equal(v.route.coords, undefined); const id = v.route.id;
    assert.equal(rec(go(1960), 5).ignored, undefined); v = await view(6, String(id)); assert.equal(v.route.full, undefined, 'the line is not sent again'); near(v.route.distance_m, 1960, 10); assert.ok(v.rider.heading != null && (v.rider.heading < 10 || v.rider.heading > 350), 'direction worked out from the movement');
    assert.ok((await view(6)).route.coords.length >= 2, 'apps opened before the release still get the part ahead');
    assert.equal(rec(go(-3000, 900), 10).reason, 'jump'); near((await view(11)).route.distance_m, 1960, 10, 'an impossible jump is not shown');
    assert.equal(rec(go(1900), 15).ignored, undefined); assert.equal(rec(go(1200), 20, { accuracy: WEAK_M + 500 }).reason, 'weak_gps'); near((await view(21)).route.distance_m, 1900, 10, 'a weak reading is not shown');
    rec(go(5900), 25); assert.equal(rec(go(5880), 30).ignored, undefined, 'the same new place twice is believed'); near((await view(31)).route.distance_m, 5880, 60);
    rec(go(5000), 120, { accuracy: 900 }); v = await view(121); assert.equal(v.weak, true); assert.equal(v.route, null); assert.equal(v.eta, null, 'only a rough area: no distance and no time');
    const card = async () => (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body.eta_live; W.db.prepare('UPDATE rider_locations SET received_at=? WHERE rider_id=?').run(new Date().toISOString(), W.riderId); assert.equal(await card(), false, 'weak GPS is not called live');
    W.db.prepare('UPDATE rider_locations SET accuracy_m=10 WHERE rider_id=?').run(W.riderId); assert.equal(await card(), true); W.db.prepare('UPDATE rider_locations SET accuracy_m=900 WHERE rider_id=?').run(W.riderId);
    const a = (await W.call('GET', `/api/tracking/admin/orders/${o.id}`, null, W.admin)).body; assert.equal(a.tracking, true); assert.equal(a.track, null);
    W.db.prepare('DELETE FROM rider_locations WHERE rider_id=?').run(W.riderId); v = await view(130); assert.equal(v.rider, null); assert.equal(v.route, null); assert.equal(v.eta, null); assert.equal(cachedRoute(o.id, go(5000), { lat: d.lat, lng: d.lng }), null, 'sharing stopped: the old line is forgotten');
  } finally { W.close(); setRouteFetcher(null); }
});

test('OpenRouteService: the current address, the key only in the header, a rounded home point, credit on the map, and a pause when refused', async () => {
  const real = globalThis.fetch, keep = { ...config.routing }, urls = [], W = await makeWorld('9479'); let status = 200; setRouteFetcher(null); config.routing.orsKey = 'test-key';
  globalThis.fetch = async (u, o) => { if (!String(u).includes('heigit')) return real(u, o); urls.push([String(u), o.headers.Authorization]); return new Response(JSON.stringify(status === 200 ? { features: [{ geometry: { coordinates: [[78.29, 17.33], [78.29, 17.34]] } }] } : { error: 'no' }), { status }); };
  try {
    const from = { lat: 17.330001, lng: 78.290001 }, to = { lat: 17.3400123, lng: 78.2900456 }, r = await liveRoute(90, from, to, 1e6, { t: 1 }); near(r.distance_m, 1112, 12);
    assert.equal(urls[0][0], 'https://api.heigit.org/openrouteservice/v2/directions/driving-car?start=78.29000,17.33000&end=78.2900,17.3400'); assert.equal(urls[0][1], 'test-key'); assert.ok(!urls[0][0].includes('test-key'));
    assert.match((await W.call('GET', '/api/tracking/config', null, W.cust)).body.attribution, /OpenStreetMap.*openrouteservice by HeiGIT/); assert.ok(!JSON.stringify((await W.call('GET', '/api/tracking/config', null, W.cust)).body).includes('test-key'));
    status = 403; assert.equal(await liveRoute(91, from, to, 1e6, { t: 1 }), null); const n = urls.length; assert.equal(await liveRoute(92, from, to, 1e6, { t: 1 }), null); assert.equal(urls.length, n, 'not asked again while refused');
  } finally { globalThis.fetch = real; Object.assign(config.routing, keep); setRouteFetcher(null); W.close(); }
  assert.ok(!/HeiGIT/.test(config.map.attribution));
});

test('"arriving" needs the road to be short too, not only the straight line', async () => {
  const W = await makeWorld('9478'); try {
    const o = await W.paidOrder(); W.db.prepare("UPDATE orders SET status='PICKED_UP', rider_id=? WHERE id=?").run(W.riderId, o.id); const d = W.db.prepare('SELECT dest_lat AS lat, dest_lng AS lng FROM orders WHERE id=?').get(o.id);
    const p = { lat: d.lat - 120 * M, lng: d.lng }; setRouteFetcher(async (f) => [[f.lat, f.lng], [f.lat, f.lng + 0.01], [d.lat, d.lng + 0.01], [d.lat, d.lng]]);      // 120 m apart across a lake, 2.2 km by road
    const n = () => W.notes(W.custId, 'Your order is arriving').length, t0 = Date.now() + 120_000;
    await liveRoute(o.id, p, { lat: d.lat, lng: d.lng }, t0, { t: t0 }); recordLocation(W.db, W.riderId, { ...p, accuracy: 8 }, t0 + 100); assert.equal(n(), 0); const v = await customerView(W.db, W.custId, o.order_code, t0 + 200); assert.ok(v.eta.minutes > 4, `minutes ${v.eta.minutes}`);
  } finally { W.close(); setRouteFetcher(null); }
});
