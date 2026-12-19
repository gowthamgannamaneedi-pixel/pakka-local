import { statusNote, getSetting } from './core.js';
import { liveRoute, cachedRoute, needsRoute, forgetRoute, meters, bearing } from './liveRoute.js';
// Live rider location. Latest fix only (no history). Accepted while the rider is online (on duty) or has an active delivery;
// going offline with nothing to deliver deletes it. Customers still see it only for their own order, between pickup and delivery.
const ACTIVE = "('ACCEPTED','PREPARING','READY','PICKED_UP')";
export const LIVE_SEC = 30, STALE_SEC = 180, MIN_INTERVAL_MS = 3000, SEND_EVERY_MS = 7000, SEND_RIDING_MS = 5000;      // a little more often while the food is on the way
// GPS readings a customer must never be shown: weaker than WEAK_M (a phone mast or Wi-Fi guess, not GPS), or a jump no scooter can make.
export const WEAK_M = 150; const JUMP_M = 300, JUMP_MPS = 45, HOLD_MS = 60_000;
const jumps = new Map();      // rider -> jumps refused in a row: a second one in the same place is believed
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fail = (error, status, code) => ({ error, status, code });

// freshness is judged on SERVER receive time, so a wrong phone clock cannot make an old position look live
export const freshness = (row, now = Date.now()) => { if (!row) return { state: 'unavailable', age_sec: null };
  const age = Math.max(0, Math.round((now - Date.parse(row.received_at)) / 1000)); return { state: age <= LIVE_SEC ? 'live' : age <= STALE_SEC ? 'stale' : 'offline', age_sec: age }; };
// Backstop for the database trigger (migration p2_002): also forgets riders who were deactivated or lost approval. Run by a background job.
export const purgeLocations = (db) => db.prepare(`DELETE FROM rider_locations WHERE (rider_id NOT IN (SELECT rider_id FROM orders WHERE rider_id IS NOT NULL AND status IN ${ACTIVE}) AND rider_id NOT IN (SELECT user_id FROM riders WHERE is_online=1))
  OR rider_id NOT IN (SELECT r.user_id FROM riders r JOIN users u ON u.id=r.user_id WHERE u.active=1 AND r.verification_status NOT IN ('suspended','rejected'))`).run().changes;
const purge = purgeLocations;
// The rider's own "stop sharing". The rider id always comes from the session, so one rider can never remove another's position.
export function stopSharing(db, riderId) {
  const removed = db.prepare('DELETE FROM rider_locations WHERE rider_id=?').run(riderId).changes;
  return { ok: true, removed, active_deliveries: db.prepare(`SELECT COUNT(*) FROM orders WHERE rider_id=? AND status IN ${ACTIVE}`).pluck().get(riderId) };
}

export function recordLocation(db, riderId, b = {}, now = Date.now()) {
  const r = db.prepare('SELECT r.verification_status, r.is_online, u.active FROM riders r JOIN users u ON u.id=r.user_id WHERE r.user_id=?').get(riderId);
  // Any verification state may share location for a delivery it already holds (e.g. an agent placed under re-verification
  // mid-delivery must still be trackable); the assignment check below is the real gate. Suspended/rejected cannot.
  if (!r || !r.active || ['suspended', 'rejected'].includes(r.verification_status)) return fail('Your account cannot share location.', 403, 'NOT_ALLOWED');
  const mine = db.prepare(`SELECT id, status FROM orders WHERE rider_id=? AND status IN ${ACTIVE} ORDER BY (status='PICKED_UP') DESC, id`).all(riderId);
  if (!mine.length && !r.is_online) { db.prepare('DELETE FROM rider_locations WHERE rider_id=?').run(riderId);            // offline with nothing to deliver: stop and forget
    return fail('You are offline. Location sharing is off.', 409, 'NOT_TRACKING'); }
  let lat = num(b.lat), lng = num(b.lng);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return fail('Invalid coordinates.', 400, 'BAD_COORDS');
  const acc = num(b.accuracy); let heading = num(b.heading), speed = num(b.speed);
  if ((acc !== null && (acc < 0 || acc > 100000)) || (heading !== null && (heading < 0 || heading > 360)) || (speed !== null && (speed < 0 || speed > 100))) return fail('Invalid location details.', 400, 'BAD_FIX');
  const t = b.recorded_at == null ? now : typeof b.recorded_at === 'number' ? b.recorded_at : Date.parse(String(b.recorded_at));
  if (!Number.isFinite(t)) return fail('Invalid timestamp.', 400, 'BAD_TIME');
  if (t > now + 30_000) return fail('Location time is in the future. Check the date and time on your phone.', 400, 'BAD_TIME');
  if (t < now - 120_000) return fail('That location is too old to use.', 422, 'OLD_FIX');
  let orderId = mine[0]?.id ?? null;
  if (b.order_id != null) { if (!mine.some((o) => o.id === Number(b.order_id))) return fail('That delivery is not assigned to you.', 403, 'NOT_YOUR_ORDER'); orderId = Number(b.order_id); }
  const prev = db.prepare('SELECT * FROM rider_locations WHERE rider_id=?').get(riderId), riding = mine.some((o) => o.status === 'PICKED_UP'), nextMs = riding ? SEND_RIDING_MS : SEND_EVERY_MS;
  if (prev && now - Date.parse(prev.received_at) < MIN_INTERVAL_MS) return { ...fail('Too many location updates.', 429, 'TOO_FREQUENT'), retry_ms: MIN_INTERVAL_MS };
  if (prev && t <= Date.parse(prev.recorded_at)) return { ok: true, tracking: true, ignored: true, next_ms: nextMs };            // out-of-order fix: keep the newer one
  lat = +lat.toFixed(6); lng = +lng.toFixed(6);
  if (prev) {
    const dt = (t - Date.parse(prev.recorded_at)) / 1000, moved = meters(prev, { lat, lng }), recent = now - Date.parse(prev.received_at) < HOLD_MS;
    // a weak reading never replaces a good recent one: the map keeps the good one, and says how old it is
    if (recent && acc !== null && acc > WEAK_M && (prev.accuracy_m ?? 0) <= WEAK_M) return { ok: true, tracking: true, ignored: true, reason: 'weak_gps', next_ms: nextMs };
    const j = jumps.get(riderId);
    if (recent && moved > JUMP_M && moved / Math.max(dt, 1) > JUMP_MPS && !(j && meters(j, { lat, lng }) < JUMP_M)) { jumps.set(riderId, { lat, lng }); return { ok: true, tracking: true, ignored: true, reason: 'jump', next_ms: nextMs }; }
    jumps.delete(riderId);
    // phones often send no direction or speed at scooter pace: work them out from the last two positions; standing still keeps the last direction
    if (dt > 0 && dt <= 60) { const real = moved > Math.max(12, (acc ?? 20) * 0.6); if (heading === null) heading = real ? Math.round(bearing(prev, { lat, lng })) % 360 : prev.heading; if (speed === null && real) speed = Math.min(+(moved / dt).toFixed(1), 30); }
  }
  db.prepare(`INSERT INTO rider_locations (rider_id,order_id,lat,lng,accuracy_m,heading,speed_mps,recorded_at,received_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(rider_id) DO UPDATE SET order_id=excluded.order_id, lat=excluded.lat, lng=excluded.lng, accuracy_m=excluded.accuracy_m, heading=excluded.heading, speed_mps=excluded.speed_mps, recorded_at=excluded.recorded_at, received_at=excluded.received_at`)
    .run(riderId, orderId, lat, lng, acc, heading, speed, new Date(t).toISOString(), new Date(now).toISOString());
  // From a reasonably accurate fix (100 m): live arrival time for every screen, and "Your order is arriving" once within 300 m
  if (acc === null || acc <= 100) for (const o of db.prepare("SELECT * FROM orders WHERE rider_id=? AND status='PICKED_UP' AND dest_lat IS NOT NULL AND dest_lng IS NOT NULL").all(riderId)) {
    const to = { lat: o.dest_lat, lng: o.dest_lng }, rt = cachedRoute(o.id, { lat, lng }, to, { t, accuracy: acc, heading, speed });
    const est = liveEta(db, { lat, lng, speed_mps: speed }, to, rt?.distance_m);
    if (!needsRoute(o.id, t)) db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(new Date(now + est.minutes * 60_000).toISOString(), o.id);
    // close in a straight line AND by road (a lake, a wall or a divided road can be in between)
    if (est.straight_m <= 300 && (!rt || rt.distance_m <= 600)) statusNote(db, o, 'NEAR', 'Your order is arriving', `Your delivery partner is less than 300 m away with ${o.order_code}. Keep your delivery code ready.`);
  }
  return { ok: true, tracking: true, next_ms: nextMs };
}
// Live arrival estimate from the rider's latest position. Roads are longer than a straight line, so the straight distance
// is multiplied by 1.3; the pace is the admin's "minutes per km", blended 50/50 with the rider's own GPS speed when it is
// a realistic riding speed (14–72 km/h; slower is a turn or a stop and would make the time jump). Plus 1 minute to hand over. It is an estimate and is labelled as one.
const DETOUR = 1.3;
export function liveEta(db, from, to, roadM) {
  const R = 6371000, dLat = (to.lat - from.lat) * Math.PI / 180, dLng = (to.lng - from.lng) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(from.lat * Math.PI / 180) * Math.cos(to.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  const straight = 2 * R * Math.asin(Math.sqrt(h)), byRoad = Number.isFinite(roadM), road = byRoad ? roadM : straight * DETOUR;      // real road distance when a route is known
  let pace = Number(getSetting(db, 'minutes_per_km')) || 3;                           // minutes per km
  const v = from.speed_mps; if (v != null && v >= 4 && v <= 20) pace = (pace + 1000 / v / 60) / 2;
  const minutes = straight < 150 && (!byRoad || road < 300) ? 1 : Math.max(1, Math.ceil(road / 1000 * pace) + 1);
  return { minutes, straight_m: Math.round(straight), road_km_est: Math.round(road / 100) / 10, by_road: byRoad };
}
const pos = (row, f) => (row ? { lat: row.lat, lng: row.lng, accuracy_m: row.accuracy_m, heading: row.heading, updated_at: row.received_at, ...f } : null);

// The customer of THIS order only, and only between pickup and delivery (the same window in which the rider's identity is shown).
// the reading's details, for placing it on the route
export const fixOf = (row) => ({ t: Date.parse(row.recorded_at), accuracy: row.accuracy_m, heading: row.heading, speed: row.speed_mps });
// What the map screens get: the whole road line (left out when the screen already has it: have = its id), how far along it the rider is,
// and what is left. coords = only the part still ahead, for apps opened before this release.
export const routeOut = (rt, have) => (rt && !rt.rerouting ? { id: rt.id, full: String(have) === String(rt.id) ? undefined : rt.full, along_m: rt.along_m, total_m: rt.total_m, tail_m: rt.tail_m, on: rt.on, changed: rt.changed, distance_m: rt.distance_m, ...(have === undefined && { coords: rt.coords }) } : null);
export async function customerView(db, customerId, code, now = Date.now(), have) {
  const o = db.prepare('SELECT id,status,rider_id,dest_lat,dest_lng,dest_text FROM orders WHERE order_code=? AND customer_id=?').get(String(code), customerId);
  if (!o) return fail('Order not found.', 404);
  if (o.status !== 'PICKED_UP' || !o.rider_id) return { tracking: false, status: o.status };
  const row = db.prepare('SELECT * FROM rider_locations WHERE rider_id=?').get(o.rider_id), f = freshness(row, now);
  if (!row) forgetRoute(o.id);      // sharing was stopped: when it starts again, the route starts fresh from there
  const destination = o.dest_lat != null && o.dest_lng != null ? { lat: o.dest_lat, lng: o.dest_lng, text: o.dest_text } : null;
  // a live estimate only from a position we still trust (live or recently seen), never from an offline phone
  const weak = !!row && (row.accuracy_m ?? 0) > WEAK_M;      // only a rough area is known: no line, no distance, no time
  const trusted = row && destination && !weak && ['live', 'stale'].includes(f.state);
  const rt = trusted ? await liveRoute(o.id, { lat: row.lat, lng: row.lng }, destination, now, fixOf(row)) : null, route = rt?.rerouting ? null : rt;      // road route; null when no routing service
  const eta = trusted ? { ...liveEta(db, { lat: row.lat, lng: row.lng, speed_mps: row.speed_mps }, destination, route?.distance_m), from: f.state } : null;
  if (route && eta) db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(new Date(now + eta.minutes * 60_000).toISOString(), o.id);      // the lists and the restaurant see the same time as the map
  return { tracking: true, status: o.status, ...f, rider: pos(row), destination, eta, weak, rerouting: !!rt?.rerouting, route: routeOut(route, have),
    others: db.prepare("SELECT COUNT(*) FROM orders WHERE rider_id=? AND status='PICKED_UP' AND id<>?").pluck().get(o.rider_id, o.id) };
}
// Online riders without a delivery right now, with their latest position (admin map only).
export function adminFree(db, now = Date.now()) {
  return db.prepare(`SELECT u.id, u.name, u.phone, l.lat, l.lng, l.accuracy_m, l.heading, l.received_at FROM riders r JOIN users u ON u.id=r.user_id JOIN rider_locations l ON l.rider_id=r.user_id
    WHERE r.is_online=1 AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.rider_id=r.user_id AND o.status IN ${ACTIVE}) ORDER BY u.name`).all()
    .map((x) => ({ rider: { id: x.id, name: x.name, phone: x.phone }, ...freshness(x, now), location: pos(x) }));
}
export function adminActive(db, now = Date.now()) {
  purge(db);
  return db.prepare(`SELECT o.id,o.order_code,o.status,o.dest_lat,o.dest_lng,o.dest_text,o.eta_at,r.name AS restaurant,u.id AS rider_id,u.name AS rider_name,u.phone AS rider_phone,
      l.lat,l.lng,l.accuracy_m,l.heading,l.received_at FROM orders o JOIN restaurants r ON r.id=o.restaurant_id JOIN users u ON u.id=o.rider_id LEFT JOIN rider_locations l ON l.rider_id=o.rider_id
    WHERE o.rider_id IS NOT NULL AND o.status IN ${ACTIVE} ORDER BY o.id`).all().map((x) => ({ id: x.id, order_code: x.order_code, status: x.status, restaurant: x.restaurant, eta_at: x.eta_at,
      rider: { id: x.rider_id, name: x.rider_name, phone: x.rider_phone }, ...freshness(x.received_at ? x : null, now), location: x.received_at ? pos(x) : null,
      destination: x.dest_lat != null && x.dest_lng != null ? { lat: x.dest_lat, lng: x.dest_lng, text: x.dest_text } : { text: x.dest_text } }));
}
