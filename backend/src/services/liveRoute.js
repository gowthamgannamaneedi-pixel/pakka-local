// Road route from the delivery partner to the drop-off, for the live tracking maps and the arrival time.
// Providers: our own road map in the app (services/roads.js, the normal one: nothing leaves the server), with a self-hosted OSRM (OSRM_URL)
// as the next choice outside its area. OpenRouteService (ORS_API_KEY) only when ROAD_MAP=off. With none of them, no route is returned
// and the maps draw no line (a straight line looked like a "random" route, so it is never shown as one).
// Where the rider is ON the route is worked out from each new GPS reading (nearest point on the road line, not the nearest bend), so the
// distance is always what is left to ride. Rules that keep it honest:
//  - off the line (more than about 40 m, or more when the phone's GPS is weak) twice in a row: they took another road -> new route
//  - moving back along the line, or facing the other way, twice in a row: they are riding the other way -> new route from where they are
//  - one bad reading changes nothing; while a new route is being found no distance is given (never the old one)
//  - a route that starts or ends far from the real points (off the map data) is not used
// Lookups are kept low: only for a new order or the cases above, never more often than RETRY_MS per order, and at most
// ORS_DAILY_LIMIT a day (ORS free tier: 2,000).
import { config } from '../config.js';
import { findRoute } from './roads.js';

const R = 6371000, rad = (x) => (x * Math.PI) / 180;
export const meters = (a, b) => { const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);                      // smallest angle between two directions (0-180)
export const bearing = (a, b) => { const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat)), x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng)); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; };
const cache = new Map();                      // orderId -> { to, route, tried, busy, off, back, why, why_at }
let orsWait = 0, day = '', used = 0, seq = Date.now() % 1e9;
const ll = (c) => ({ lat: c[0], lng: c[1] });

export const routeProvider = () => (config.routing.ownRoads ? 'own' : config.routing.orsKey ? 'ors' : config.routing.osrmUrl ? 'osrm' : 'none');
let fetcher = null; export const setRouteFetcher = (fn) => { fetcher = fn; cache.clear(); used = 0; orsWait = 0; };
const retryMs = () => (routeProvider() === 'ors' ? 20_000 : 6_000);      // our own engine (or a test) can be asked sooner than the free web service

async function lookup(from, to, heading) {
  if (fetcher) return fetcher(from, to, heading);
  const own = routeProvider() === 'own'; if (own) { const r = findRoute(from, to, heading); if (r || !config.routing.osrmUrl) return r; }
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), routeProvider() === 'ors' ? 6000 : config.routing.timeoutMs || 3000);
  try {
    if (routeProvider() === 'ors') {
      // only two map points leave the server: no names, phones or order numbers, and the customer's point is rounded (about 11 m), never the exact door
      if (Date.now() < orsWait) return null;
      const r = await fetch(`${config.routing.orsUrl}/directions/${config.routing.orsProfile}?start=${from.lng.toFixed(5)},${from.lat.toFixed(5)}&end=${to.lng.toFixed(4)},${to.lat.toFixed(4)}`,
        { signal: ctl.signal, headers: { Authorization: config.routing.orsKey, Accept: 'application/geo+json' } });
      // refused: stop asking for a while (too many a minute: 1 min; day limit used up, wrong key or moved address: 15 min). The map goes on without a line.
      if ([401, 403, 410, 429].includes(r.status)) { orsWait = Date.now() + (r.status === 429 ? 60_000 : 900_000); console.warn(`[route] OpenRouteService refused the lookup (HTTP ${r.status}); no road line for ${r.status === 429 ? 1 : 15} min`); return null; }
      const j = await r.json().catch(() => null); const f = j?.features?.[0];
      if (!r.ok || !f?.geometry?.coordinates?.length) return null;
      return f.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    }
    const base = config.routing.osrmUrl.replace(/\/$/, '');
    const ask = async (extra) => { const r = await fetch(`${base}/route/v1/${config.routing.profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false${extra}`,
      { signal: ctl.signal, headers: { Accept: 'application/json', ...(config.routing.apiKey && { 'X-Routing-Key': config.routing.apiKey }) } });
      const j = await r.json().catch(() => null); if (!r.ok || j?.code !== 'Ok' || !j.routes?.[0]?.geometry?.coordinates?.length) return null;
      return { m: j.routes[0].distance, pts: j.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]) }; };
    // also ask for the way that starts in the direction they are riding (picks the right side of a divided road). When that is much longer
    // they can simply turn round here, so the plain route is the true one.
    const [plain, ahead] = await Promise.all([ask(''), heading == null ? null : ask(`&bearings=${Math.round(heading) % 360},60;`).catch(() => null)]);
    return (ahead && (!plain || ahead.m - plain.m <= 400) ? ahead : plain)?.pts ?? null;
  } catch { return null; } finally { clearTimeout(t); }
}

// A looked-up road line with the running distance to each of its points. Not used when it does not really join the two places.
function makeRoute(coords, from, to) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const pts = coords.filter((c, i) => !i || c[0] !== coords[i - 1][0] || c[1] !== coords[i - 1][1]); if (pts.length < 2) return null;
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + meters(ll(pts[i - 1]), ll(pts[i])));
  const gap = meters(from, ll(pts[0])), tail = meters(to, ll(pts.at(-1)));
  if (gap > 400 || tail > 600) return null;
  return { id: ++seq, pts, cum, total: cum.at(-1), tail, gap, along: 0, best: 0 };
}
// Nearest point on the line: how far off it, how far along it, and the line's direction there. Where the line passes the same spot twice,
// the pass closest to where they last were is taken, so the distance never skips ahead.
function project(r, at, hint) {
  const kx = rad(1) * R * Math.cos(rad(at.lat)), ky = rad(1) * R, all = []; let min = Infinity;
  for (let i = 1; i < r.pts.length; i++) {
    const ax = (r.pts[i - 1][1] - at.lng) * kx, ay = (r.pts[i - 1][0] - at.lat) * ky, dx = (r.pts[i][1] - r.pts[i - 1][1]) * kx, dy = (r.pts[i][0] - r.pts[i - 1][0]) * ky;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(ax + t * dx, ay + t * dy);
    all.push({ i, t, off, along: r.cum[i - 1] + t * (r.cum[i] - r.cum[i - 1]) }); if (off < min) min = off;
  }
  const p = all.filter((x) => x.off <= min + 15).reduce((a, b) => (Math.abs(b.along - hint) < Math.abs(a.along - hint) ? b : a)), a = r.pts[p.i - 1], b = r.pts[p.i];
  return { ...p, lat: a[0] + p.t * (b[0] - a[0]), lng: a[1] + p.t * (b[1] - a[1]), brg: bearing(ll(a), ll(b)) };
}
// One new GPS reading: where they are on the line, and whether a new route is needed. The same reading counts once, however often it is read.
function follow(c, at, fix = {}) {
  const r = c.route; if (!r) return null;
  const key = `${at.lat},${at.lng},${fix.t ?? ''}`; if (c.key === key) return c.pos;
  c.key = key; const p = project(r, at, r.along), acc = Math.min(Math.max(fix.accuracy || 0, 0), 80);
  const lim = Math.max(40, acc, r.gap + 25), isOff = p.off > lim;
  const against = !isOff && fix.heading != null && (fix.speed ?? 0) >= 2 && turn(fix.heading, p.brg) > 120, behind = r.best - p.along > 30 + acc / 2;
  c.off = isOff ? (c.off || 0) + 1 : 0; c.back = !isOff && (against || behind) ? (c.back || 0) + 1 : 0;
  if (!isOff) { r.along = p.along; if (p.along > r.best) r.best = p.along; }
  if (c.off >= 2 || p.off > 250) c.need = p.along < 1 ? 'other_way' : 'other_road'; else if (c.back >= 2) c.need = 'other_way';
  if (c.need && c.need_t == null) c.need_t = fix.t ?? 0;
  return (c.pos = { ...p, isOff });
}
// What is left, from the rider: road still ahead + the last steps from the road to the door (+ the way back to the line when off it)
function left(c, at) {
  const r = c.route, p = c.pos, on = p.off <= Math.max(35, r.gap + 5), stray = p.off > 30 ? p.off : 0;
  const start = on && p.off > 0.5 ? [+p.lat.toFixed(6), +p.lng.toFixed(6)] : [at.lat, at.lng];
  return { id: r.id, full: r.pts, along_m: Math.round(p.along), total_m: Math.round(r.total), tail_m: Math.round(r.tail), on,
    coords: [start, ...r.pts.slice(p.i)], distance_m: Math.round(r.total - p.along + r.tail + stray), bearing: Math.round(p.brg) };
}
const sameTo = (c, to) => c && c.to.lat === to.lat && c.to.lng === to.lng;

// Stored route only (no network): used for the arrival time on each location update. null = no route, or a new one is needed.
// they left the line just now and the new one is not here yet. Only for a moment: with no map open nobody asks for the new route, and the
// arrival time must keep moving (then from the straight distance)
export const needsRoute = (orderId, t) => { const c = cache.get(orderId); return !!c?.need && t - c.need_t < 15_000; };
export function cachedRoute(orderId, at, to, fix) {
  const c = cache.get(orderId); if (!sameTo(c, to) || !c.route) return null;
  follow(c, at, fix); return c.need ? null : left(c, at);
}

// Route for the maps. { rerouting: true } = they left the line and the new one is not here yet; null = no routing service or no road found.
// fix = { t, accuracy, heading, speed } of the reading, all optional.
export async function liveRoute(orderId, at, to, now = Date.now(), fix = {}) {
  if (routeProvider() === 'none' && !fetcher) return null;
  let c = cache.get(orderId); if (!sameTo(c, to)) { c = { to, tried: 0 }; cache.set(orderId, c); }
  follow(c, at, fix);
  if ((!c.route || c.need) && !c.busy && now - c.tried >= retryMs()) {
    const d = new Date(now).toISOString().slice(0, 10); if (d !== day) { day = d; used = 0; }
    if (used < config.routing.orsDailyLimit || routeProvider() !== 'ors') {
      used++; c.tried = now; const moving = fix.heading != null && (fix.speed ?? 0) >= 2.5 ? fix.heading : null;
      c.busy = Promise.resolve(lookup(at, to, moving)).catch(() => null).then((pts) => { const r = makeRoute(pts, at, to), why = c.need; c.busy = null; if (!r) return;
        c.route = r; c.key = null; c.off = c.back = 0; c.need = null; c.need_t = null;
        // turned back towards the customer (the new way is shorter than what was left): nothing to explain any more
        const was = c.last ?? Infinity, is = r.total + r.tail; c.why = why === 'other_way' && is < was - 40 ? null : why || null; c.why_at = now; });
    }
  }
  if (c.busy) await c.busy;                      // two screens open at once share one lookup
  if (!c.route) return null;
  follow(c, at, fix);
  if (c.need) return { rerouting: true };
  const out = left(c, at); c.last = out.distance_m; if (c.route.along > 120) c.why = null;      // well on their way on the new line
  return { ...out, changed: c.why && now - c.why_at < 40_000 ? c.why : null };
}
export const forgetRoute = (orderId) => cache.delete(orderId);
// drop routes of orders that are no longer being delivered (called with the active order ids)
export const pruneRoutes = (activeIds) => { for (const k of cache.keys()) if (!activeIds.has(k)) cache.delete(k); };
