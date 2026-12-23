import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole, requireFreshAuth, audit } from '../auth.js';
import { noCoverageWatch, noRiderWatch } from '../services/core.js';
import { riderInArea, riderNearRestaurant, soleRider, claimOrder, dismissOffer, verifyPickup, verifyDelivery, balances, requestCashout, iso, getSetting, tripInfo, nearActive, straightM, riderPayParts, pickupPay } from '../services/core.js';
import { send, parse, wrap } from './util.js';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { onlineTracker } from '../services/growthReports.js';
import { config } from '../config.js';
import { getOtpProvider } from '../otpProviders.js';
import { view, saveDraft, uploadDoc, submit, EDITABLE, ID_TYPES, VEHICLES, DOC_LABEL, missing } from '../services/riderApplication.js';
const otpLimit = rateLimit({ windowMs: 15 * 60_000, max: 20, standardHeaders: true, legacyHeaders: false, skip: () => config.isTest, message: { error: 'Too many attempts. Try again later.' } });

import * as Chat from '../services/chat.js';
export function riderRoutes(db) {
  const r = Router();
  r.use(authenticate(db), requireRole('rider'));
  const me = (req) => db.prepare('SELECT * FROM riders WHERE user_id=?').get(req.user.id);
  const online = onlineTracker(db);      // hours online, for the admin's partner report
  const touch = (req) => { if (db.prepare('UPDATE riders SET last_seen_at=? WHERE user_id=? AND is_online=1').run(iso(), req.user.id).changes) online.beat(req.user.id); };
  // Google Maps universal "directions" link to the order's own coordinates: opens the Maps app when installed, else the browser.
  // No API key and no Google API call is involved. Returns null for missing or invalid coordinates.
  const navUrl = (lat, lng) => { if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    return 'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination: `${lat},${lng}`, travelmode: 'two-wheeler', dir_action: 'navigate' }).toString(); };
  // mine=false (an open offer): no customer phone, exact address, GPS pin, maps link or instructions until the rider has accepted
  const card = (o, mine = o.rider_id != null, riderId = o.rider_id) => {
    const loc = o.delivery_location_id ? db.prepare('SELECT name, area, distance_km FROM delivery_locations WHERE id=?').get(o.delivery_location_id) : null;
    // how this payout is made up (Model A): shown on the offer before accepting. Uses the distance the order was priced on.
    const pk0 = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(o.restaurant_id);
    const dm = Number.isFinite(o.delivery_distance_m) ? o.delivery_distance_m : pk0?.lat != null && o.dest_lat != null ? straightM(pk0, { lat: o.dest_lat, lng: o.dest_lng }) : null;
    const pay_parts = dm != null && !Number(getSetting(db, 'rider_per_km_paise')) ? { ...riderPayParts(db, dm), total_paise: o.rider_payout_paise - o.rider_pickup_paise } : null;
    // pickup pay: fixed once accepted; on an offer, worked out for the partner looking at it
    const pk = mine ? (o.rider_pickup_m != null ? { m: o.rider_pickup_m, paise: o.rider_pickup_paise, missing: false } : null) : pickupPay(db, riderId, o.id, o.restaurant_id);
    return { id: o.id, order_code: o.order_code, status: o.status, fee_paise: o.rider_payout_paise + (mine ? 0 : pk?.paise || 0), pay_parts,
      pickup: pk && { m: pk.m, km: pk.m == null ? null : Math.round(pk.m / 10) / 100, paise: pk.paise, missing: pk.missing }, eta_at: o.eta_at,
      // the restaurant's saved map pin (the same point customers see and charges are measured from); navigation goes to that
      // exact point. A typed Maps link or a name search is used only when no pin has been saved.
      restaurant: (({ name, address, phone, maps_link }) => ({ name, address, phone, lat: pk0?.lat ?? null, lng: pk0?.lng ?? null, pin: navUrl(pk0?.lat, pk0?.lng) != null,
        maps_link: navUrl(pk0?.lat, pk0?.lng) || maps_link || null }))(db.prepare('SELECT name,address,phone,maps_link FROM restaurants WHERE id=?').get(o.restaurant_id) || {}),
      customer: mine ? { name: o.customer_name, phone: o.customer_phone } : { name: null, phone: null },
      destination: mine ? { text: o.dest_text, lat: o.dest_lat, lng: o.dest_lng, maps_link: o.dest_maps_link, nav_url: navUrl(o.dest_lat, o.dest_lng),
          kind: o.dest_kind, location_name: o.dest_location_name, coord_source: o.dest_coord_source, label: o.dest_label, place_name: o.dest_place_name, building: o.dest_building, block: o.dest_block, floor: o.dest_floor, room: o.dest_room,
          entrance: o.dest_entrance, landmark: o.dest_landmark, accuracy_m: o.dest_accuracy_m, captured_at: o.dest_captured_at }
        : { text: loc ? [loc.name, loc.area].filter(Boolean).join(', ') : 'Customer pinned location', area_only: true, lat: null, lng: null, maps_link: null },
      instructions: mine ? o.instructions : null, distance_km: loc?.distance_km ?? null,
      trip: (() => { const pk = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(o.restaurant_id), t = tripInfo(pk, { lat: o.dest_lat, lng: o.dest_lng }, o.delivery_route_source === 'gps_straight' ? undefined : o.delivery_distance_m ?? undefined); return t ? { km: t.km, by_road: t.byRoad } : null; })(),
      items: db.prepare('SELECT name,qty FROM order_items WHERE order_id=?').all(o.id) };
  };
  const restaurantMaps = (c) => { if (c.restaurant && !c.restaurant.maps_link) c.restaurant.maps_link = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.restaurant.name} ${c.restaurant.address || ''}`)}`; return c; };

  // "Admin as delivery partner" (owner, 10 Dec 2026): turning it on needs the partner's login password; turning it off does
  // not. Orders taken while it is on pay no rider earning: the delivery fee stays with Pakka Local. Both are in the audit log.
  const fresh = requireFreshAuth(db);
  const adminMode = (uid) => { const x = db.prepare('SELECT admin_mode, admin_mode_at FROM riders WHERE user_id=?').get(uid);
    const k = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(e.metadata,'$.rider_fee_kept_paise')),0) AS kept FROM order_events e JOIN orders o ON o.id=e.order_id WHERE e.event_type='ADMIN_MODE_DELIVERY' AND o.rider_id=?").get(uid);
    return { on: !!x?.admin_mode, since: x?.admin_mode ? x.admin_mode_at : null, deliveries: k.n, kept_paise: k.kept }; };
  r.get('/admin-mode', (req, res) => res.json(adminMode(req.user.id)));
  r.post('/admin-mode', (req, res, next) => (req.body?.on === true ? fresh(req, res, next) : next()), wrap((req, res) => {
    const d = parse(z.object({ on: z.boolean() }), req, res); if (!d) return;
    const x = me(req); if (!x) return res.status(404).json({ error: 'Profile not found.' });
    if (d.on && x.verification_status !== 'approved') return res.status(403).json({ error: 'Only an approved delivery partner can turn this on.' });
    if (!!x.admin_mode !== d.on) { db.prepare('UPDATE riders SET admin_mode=?, admin_mode_at=? WHERE user_id=?').run(d.on ? 1 : 0, iso(), req.user.id); audit(db, req, d.on ? 'rider.admin_mode_on' : 'rider.admin_mode_off', 'user', req.user.id); }
    res.json(adminMode(req.user.id));
  }));
  r.get('/me', (req, res) => { touch(req); const x = me(req); const m = missing(x);
    res.json({ rider: { verification_status: x.verification_status, is_online: x.is_online, vehicle_reg_no: x.vehicle_reg_no, vehicle_category: x.vehicle_category, can_take_orders: x.verification_status === 'approved',
      missing_count: m.length, profile_complete: !m.length, decision_note: x.decision_note, suspended_until: x.verification_status === 'suspended' ? x.suspended_until : null, correction_fields: x.correction_fields ? JSON.parse(x.correction_fields) : [] } }); });
  // the partner's current position, only to check they are inside the delivery area (one point, overwritten each time)
  r.post('/position', wrap((req, res) => {
    const d = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).passthrough(), req, res); if (!d) return;
    db.prepare('UPDATE riders SET area_lat=?, area_lng=?, area_at=? WHERE user_id=?').run(Math.round(d.lat * 1e5) / 1e5, Math.round(d.lng * 1e5) / 1e5, iso(), req.user.id);
    res.json({ area: riderInArea(db, req.user.id) });
  }));
  r.post('/online', wrap((req, res) => {
    const d = parse(z.object({ online: z.boolean() }), req, res); if (!d) return;
    if (d.online && me(req).verification_status !== 'approved') return res.status(403).json({ error: 'Your account must be approved by Pakka Local before you can go online.' });
    if (d.online) { const a = riderInArea(db, req.user.id); if (!a.ok) return res.status(403).json({ error: a.message, code: a.code }); }
    // A partner who has accepted an order stays online until every accepted order is delivered.
    if (!d.online && db.prepare("SELECT 1 FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') LIMIT 1").get(req.user.id)) {
      return res.status(409).json({ error: 'You have an order to deliver. You can go offline after you deliver it.', code: 'ACTIVE_DELIVERY' });
    }
    if (d.online) { if (!me(req).is_online) online.start(req.user.id); } else if (me(req).is_online) online.beat(req.user.id, Date.now(), true);
    db.prepare('UPDATE riders SET is_online=?, last_seen_at=? WHERE user_id=?').run(d.online ? 1 : 0, iso(), req.user.id);   // active deliveries are untouched
    if (!d.online) { try { noCoverageWatch(db); noRiderWatch(db); } catch {} }      // the last partner going offline alerts the admins at once
    if (!d.online) db.prepare("DELETE FROM rider_locations WHERE rider_id=? AND NOT EXISTS (SELECT 1 FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP'))").run(req.user.id, req.user.id);      // off duty: forget the position
    res.json({ online: d.online });
  }));
  // ?wait=N&key=K: hold the request up to N seconds (max 25) until the answer differs from K (the "key" of the previous
  // answer): a new offer reaches the phone within about half a second instead of at the next check.
  r.get('/offers', async (req, res) => {
    const cap = Number(getSetting(db, 'offers_wait_sec')), wait = Math.min(Math.max(Number(req.query.wait) || 0, 0), Number.isFinite(cap) ? cap : 20, 25), known = typeof req.query.key === 'string' ? req.query.key : null;
    try {
      let out = offersFor(req), gone = false; res.on('close', () => { gone = true; });      // the phone gave up (or the app closed)
      for (const end = Date.now() + wait * 1000; wait && known !== null && out.key === known && Date.now() < end && !gone;) { await new Promise((ok) => setTimeout(ok, 500)); out = offersFor(req); }
      if (!gone) { res.json(out); seenOffers(req.user.id, out.offers); }
    } catch { if (!res.headersSent) res.status(500).json({ error: 'Could not load offers.' }); }
  });
  // first time an offer reached this partner's phone (rider_assignments OFFERED row; Accept / Not now update the same row)
  const seenOffers = (riderId, offers) => { try { const ins = db.prepare("INSERT OR IGNORE INTO rider_assignments (order_id,rider_id,status,offered_at) VALUES (?,?,'OFFERED',?)");
    const shown = db.prepare("UPDATE rider_assignments SET pickup_m=?, pickup_shown_at=? WHERE order_id=? AND rider_id=? AND status<>'ACCEPTED'");      // the pickup distance this partner was shown
    for (const o of offers) { const at = new Date().toISOString(); ins.run(o.id, riderId, at); shown.run(o.pickup?.m ?? null, at, o.id, riderId); } } catch { /* never block offers */ } };
  const offersFor = (req) => {
    touch(req); const x = me(req), done = (o) => ({ ...o, key: [o.offers.map((y) => y.id).join(','), o.active.map((y) => `${y.id}:${y.status}`).join(','), o.out_of_area ? 'out' : '', o.sole ? 'sole' : ''].join('|') });
    // deliveries already assigned stay visible (and finishable) whatever the verification state; new offers only for approved + online
    const active = db.prepare("SELECT * FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') ORDER BY id").all(req.user.id).map((o) => card(o, true)).map(restaurantMaps);
    if (!x.is_online || x.verification_status !== 'approved') return done({ offers: [], active });
    const inA = riderInArea(db, req.user.id); if (!inA.ok) return done({ offers: [], active, out_of_area: inA });
    if (Number(getSetting(db, 'rider_offer_radius_km')) && db.prepare('SELECT area_lat FROM riders WHERE user_id=?').pluck().get(req.user.id) == null) return done({ offers: [], active, out_of_area: { ok: false, code: 'NEED_LOCATION', message: 'Share your location to receive delivery offers.' } });
    // the only partner online gets every open order, may take as many as he wants, and cannot turn them down (soleRider)
    const sole = soleRider(db), full = !sole && active.length >= Number(getSetting(db, 'max_active_per_rider'));
    // while carrying a delivery, only offers on the way (restaurant and drop-off near a current delivery) are shown, nearest first
    const offers = full ? [] : db.prepare(`SELECT * FROM orders o WHERE rider_id IS NULL AND status IN ('ACCEPTED','PREPARING','READY')
      AND (? OR NOT EXISTS (SELECT 1 FROM rider_assignments a WHERE a.order_id=o.id AND a.rider_id=? AND a.status='DISMISSED')) ORDER BY id`).all(sole ? 1 : 0, req.user.id)
      .filter((o) => riderNearRestaurant(db, req.user.id, o.restaurant_id).ok)      // only restaurants within rider_offer_radius_km of the partner
      .map((o) => ({ o, n: nearActive(db, req.user.id, o) })).filter((x) => sole || !x.n.busy || x.n.near)
      .sort((a, b) => (a.n.busy ? a.n.pickup_m + a.n.drop_m : 0) - (b.n.busy ? b.n.pickup_m + b.n.drop_m : 0) || a.o.id - b.o.id)
      .map(({ o, n }) => ({ ...restaurantMaps(card(o, false, req.user.id)), on_the_way: n.busy ? { pickup_km: Math.round(n.pickup_m / 100) / 10, drop_km: Math.round(n.drop_m / 100) / 10 } : null }));
    return done({ offers, active, sole, can_add: !full, batch_radius_km: Number(getSetting(db, 'batch_radius_km')) || 2 });
  };
  // single order (notification deep link): only if it is yours, or still genuinely open for you to take
  r.get('/orders/:id(\\d+)', (req, res) => { touch(req); const x = me(req);
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND (rider_id=? OR (rider_id IS NULL AND status IN ('ACCEPTED','PREPARING','READY')))").get(req.params.id, req.user.id);
    if (!o || (o.rider_id == null && (!x.is_online || x.verification_status !== 'approved'))) return res.status(404).json({ error: 'This delivery is no longer available.' });
    const mine = o.rider_id === req.user.id;
    const c = card(o, mine, req.user.id); if (!mine) seenOffers(req.user.id, [c]);
    res.json({ order: restaurantMaps(c), mine, chat: mine ? { open: ['ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status), unread: Chat.unreadFor(db, 'rider', o.id) } : null }); });
  // order chat with the customer of a delivery assigned to this rider
  r.get('/orders/:id(\\d+)/messages', (req, res) => send(res, Chat.list(db, req.user, req.params.id, { after: req.query.after })));
  r.post('/orders/:id(\\d+)/messages', wrap((req, res) => send(res, Chat.send(db, req.user, req.params.id, req.body?.body), 201)));
  r.get('/active', (req, res) => res.json({ active: db.prepare("SELECT * FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') ORDER BY id").all(req.user.id).map((o) => ({ ...card(o, true), unread_messages: Chat.unreadFor(db, 'rider', o.id) })).map(restaurantMaps) }));
  r.post('/orders/:id/accept', wrap((req, res) => { try { send(res, claimOrder(db, req.user.id, Number(req.params.id))); } catch (e) { if (e.rollback) return res.status(409).json({ error: 'This order is no longer available.' }); throw e; } }));
  r.post('/orders/:id/dismiss', wrap((req, res) => send(res, dismissOffer(db, req.user.id, Number(req.params.id), req.body || {}))));
  r.post('/orders/:id/pickup', wrap((req, res) => send(res, verifyPickup(db, req.user.id, Number(req.params.id), req.body?.otp))));
  r.post('/orders/:id/deliver', wrap((req, res) => send(res, verifyDelivery(db, req.user.id, Number(req.params.id), req.body?.otp))));
  // "today" is the India day (midnight IST), not the UTC day that used to start at 5:30 am
  const istToday = () => { const IST = 330 * 60_000; return new Date(Math.floor((Date.now() + IST) / 864e5) * 864e5 - IST).toISOString(); };
  r.get('/earnings', (req, res) => {
    const since = (d) => new Date(Date.now() - d * 86400_000).toISOString(), sum = (s) => db.prepare('SELECT COALESCE(SUM(amount_paise),0) FROM rider_earnings WHERE rider_id=? AND created_at>=?').pluck().get(req.user.id, s);
    res.json({ methods: getSetting(db, 'payout_methods').split(','), completed_count: db.prepare('SELECT COUNT(*) FROM rider_earnings WHERE rider_id=?').pluck().get(req.user.id), balance: balances(db, 'rider', req.user.id), today_paise: sum(istToday()), today_count: db.prepare('SELECT COUNT(*) FROM rider_earnings WHERE rider_id=? AND created_at>=?').pluck().get(req.user.id, istToday()), week_paise: sum(since(7)),
      deliveries: db.prepare('SELECT o.order_code,e.amount_paise,e.created_at,CASE WHEN e.amount_paise>0 THEN o.rider_pickup_paise ELSE 0 END AS pickup_paise,o.rider_pickup_m AS pickup_m FROM rider_earnings e JOIN orders o ON o.id=e.order_id WHERE e.rider_id=? ORDER BY e.id DESC LIMIT 100').all(req.user.id),
      cashouts: db.prepare('SELECT c.id,c.amount_paise,c.status,c.payout_method,c.reject_reason,c.created_at,p.txn_reference,p.paid_at,p.proof_path IS NOT NULL AS has_proof,(SELECT COUNT(*) FROM cashout_proof_files f WHERE f.cashout_id=c.id) AS proof_count FROM cashout_requests c LEFT JOIN cashout_proofs p ON p.cashout_id=c.id WHERE c.account_type=\'rider\' AND c.account_id=? ORDER BY c.id DESC').all(req.user.id) });
  });
  r.post('/cashouts', wrap((req, res) => send(res, requestCashout(db, 'rider', req.user.id, req.user.id, req.body || {}), 201)));
  // ---------- application (save as you go, resume any time, submit when complete) ----------
  r.get('/application', (req, res) => res.json({ application: view(db, me(req)), id_types: ID_TYPES, vehicles: VEHICLES, doc_labels: DOC_LABEL,
    history: db.prepare('SELECT status,action,note,fields,created_at FROM rider_verification_history WHERE rider_id=? ORDER BY id DESC LIMIT 20').all(req.user.id).map((h) => ({ ...h, fields: h.fields ? JSON.parse(h.fields) : null })) }));
  r.put('/application', wrap((req, res) => send(res, saveDraft(db, req.user.id, req.body))));
  r.post('/application/documents', wrap((req, res) => send(res, uploadDoc(db, req.user.id, req.body?.kind, req.body?.data))));
  r.post('/application/submit', wrap((req, res) => send(res, submit(db, req.user.id))));
  // mobile number verification (code sent through the configured OTP provider; codes are hashed and single-use)
  const otpHash = (id, otp) => crypto.createHmac('sha256', config.jwtSecret).update(`rider-phone:${id}:${otp}`).digest('hex');
  r.post('/application/phone/request', otpLimit, wrap(async (req, res) => {
    const x = me(req); if (!EDITABLE.includes(x.verification_status)) return res.status(409).json({ error: 'Your application cannot be edited right now.' });
    const last = db.prepare('SELECT created_at FROM rider_phone_otps WHERE rider_id=? ORDER BY id DESC LIMIT 1').get(req.user.id);
    if (last && Date.now() - Date.parse(last.created_at) < config.otp.resendCooldownMs) return res.status(429).json({ error: 'Please wait a few seconds before requesting another code.' });
    const prov = getOtpProvider(); let otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    if (prov.fixedFor) { otp = prov.fixedFor(req.user.phone); if (!otp) return res.status(403).json({ error: 'This number is not enabled for test codes.' }); }
    const id = db.prepare('INSERT INTO rider_phone_otps (rider_id, phone, otp_hash, expires_at) VALUES (?,?,?,?)').run(req.user.id, req.user.phone, otpHash(req.user.id, otp), new Date(Date.now() + config.otp.ttlMs).toISOString()).lastInsertRowid;
    try { await prov.send(req.user.phone, otp); } catch (e) { db.prepare('UPDATE rider_phone_otps SET used=1 WHERE id=?').run(id); console.error('OTP delivery failed:', e.message); return res.status(502).json({ error: 'We could not send the code. Please try again.' }); }
    res.json({ ok: true, sent_to: req.user.phone, resendAfterSec: config.otp.resendCooldownMs / 1000 });
  }));
  r.post('/application/phone/verify', otpLimit, wrap((req, res) => {
    const x = me(req); if (!EDITABLE.includes(x.verification_status)) return res.status(409).json({ error: 'Your application cannot be edited right now.' });
    const c = db.prepare('SELECT * FROM rider_phone_otps WHERE rider_id=? AND used=0 ORDER BY id DESC LIMIT 1').get(req.user.id);
    if (!c || Date.parse(c.expires_at) < Date.now() || c.phone !== req.user.phone) return res.status(400).json({ error: 'The code has expired. Request a new one.' });
    if (c.attempts >= config.otp.maxAttempts) { db.prepare('UPDATE rider_phone_otps SET used=1 WHERE id=?').run(c.id); return res.status(429).json({ error: 'Too many wrong attempts. Request a new code.' }); }
    const ok = /^\d{6}$/.test(String(req.body?.otp || '')) && crypto.timingSafeEqual(Buffer.from(otpHash(req.user.id, String(req.body.otp))), Buffer.from(c.otp_hash));
    if (!ok) { db.prepare('UPDATE rider_phone_otps SET attempts=attempts+1 WHERE id=?').run(c.id); return res.status(400).json({ error: 'Incorrect code.' }); }
    db.transaction(() => { db.prepare('UPDATE rider_phone_otps SET used=1 WHERE id=?').run(c.id); db.prepare('UPDATE riders SET phone_verified_at=?, application_updated_at=? WHERE user_id=?').run(iso(), iso(), req.user.id); })();
    res.json({ ok: true, application: view(db, me(req)) });
  }));
  return r;
}
