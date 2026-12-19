import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requireRole } from '../auth.js';
import { config } from '../config.js';
import { recordLocation, customerView, adminActive, adminFree, stopSharing, routeOut, fixOf, WEAK_M, LIVE_SEC, STALE_SEC, SEND_EVERY_MS } from '../services/tracking.js';
import { send, wrap, wrapA } from './util.js';
import { liveRoute, routeProvider } from '../services/liveRoute.js';

// Mounted at /api/tracking. Kept in its own router so Priority 2 does not touch the rider / customer / admin route files.
export function trackingRoutes(db) {
  const r = Router(), auth = authenticate(db);
  const lim = rateLimit({ windowMs: 60_000, max: config.isTest ? 100000 : 40, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `trk:${req.user?.id ?? req.ip}`, message: { error: 'Too many location updates.', code: 'TOO_FREQUENT' } });
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store, private'); res.set('Pragma', 'no-cache'); next(); });      // positions must never be cached by browsers or proxies (also applies to 401/403 replies)
  r.get('/config', auth, (req, res) => res.json({ tile_url: config.map.tileUrl || null, attribution: config.map.attribution + (routeProvider() === 'ors' ? ' | &copy; openrouteservice by HeiGIT' : ''), live_sec: LIVE_SEC, stale_sec: STALE_SEC, send_every_ms: SEND_EVERY_MS }));
  // the rider's own position; ownership comes from the session, never from the request body
  r.post('/rider/location', auth, requireRole('rider'), lim, wrap((req, res) => { const out = recordLocation(db, req.user.id, req.body || {}); out.error ? res.status(out.status).json({ error: out.error, code: out.code, tracking: out.code === 'NOT_TRACKING' ? false : undefined, retry_ms: out.retry_ms }) : res.json(out); }));
  r.post('/rider/stop', auth, requireRole('rider'), wrap((req, res) => res.json(stopSharing(db, req.user.id))));
  r.get('/orders/:code', auth, requireRole('customer'), wrapA(async (req, res) => send(res, await customerView(db, req.user.id, req.params.code, Date.now(), req.query.have))));
  // the reading behind an admin row (same one the customer map uses, so both show the same line and distance)
  const routeFor = (x) => { const row = db.prepare('SELECT * FROM rider_locations WHERE rider_id=?').get(x.rider.id);
    return row && (row.accuracy_m ?? 0) <= WEAK_M ? liveRoute(x.id, { lat: row.lat, lng: row.lng }, { lat: x.destination.lat, lng: x.destination.lng }, Date.now(), fixOf(row)) : null; };
  r.get('/admin/active', auth, requireRole('admin'), wrapA(async (req, res) => { const list = adminActive(db);
    // road route for each delivery on its way to the customer (same cache as the customer map, so no extra lookups per viewer)
    for (const x of list) if (x.status === 'PICKED_UP' && x.location && x.destination?.lat != null && ['live', 'stale'].includes(x.state)) { const rt = await routeFor(x); x.route = rt?.coords || null; }
    res.json({ deliveries: list, free: adminFree(db), live_sec: LIVE_SEC, stale_sec: STALE_SEC }); }));
  // one order (admin order page): where its delivery partner is now, the restaurant and the drop-off
  r.get('/admin/orders/:id', auth, requireRole('admin'), wrapA(async (req, res) => { const id = Number(req.params.id);
    const x = Number.isInteger(id) ? adminActive(db).find((o) => o.id === id) : null; if (!x) return res.json({ tracking: false });
    const p = db.prepare('SELECT r.pickup_lat AS lat, r.pickup_lng AS lng FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.id=?').get(id);
    if (x.status === 'PICKED_UP' && x.location && x.destination?.lat != null && ['live', 'stale'].includes(x.state)) { const rt = await routeFor(x); x.route = rt?.coords || null; x.track = routeOut(rt, req.query.have); x.rerouting = !!rt?.rerouting; }
    res.json({ tracking: true, ...x, pickup: p && p.lat != null ? { lat: p.lat, lng: p.lng } : null }); }));
  return r;
}
