import { getConfig as getDistanceConfig, priceFor, orStraight } from './distancePricing.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import * as Coupons from './coupons.js';
import { availability } from './hours.js';

export const NO_RIDER_MSG = 'Sorry, we are not currently accepting orders as delivery partners are not available. Please check after some time.';
export const iso = () => new Date().toISOString();
const PLrs = (p) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

// ---------- settings ----------
const DEFAULTS = { tax_bps: '0', gps_delivery_fee_paise: '4000', rider_payout_paise: '3000', delivery_otp_mode: 'per_order',
  fixed_delivery_otp: '', minutes_per_km: '4', rider_to_restaurant_min: '8', default_delivery_min: '12', gateway_fee_bps: '200',
  max_active_per_rider: '2', rider_online_ttl_sec: '120', payment_timeout_min: '10', promo_daily_cap: '2', payout_methods: 'upi,bank', offer_expiry_min: '15', restaurant_repeat_alerts: '10', restaurant_repeat_sec: '60',
  // Restaurant response timer shown on new orders. Empty = not set (no countdown). Informational only: nothing is auto-rejected.
  restaurant_accept_timeout_min: '',
  // Paid orders nobody takes are cancelled and refunded automatically after this many minutes: a restaurant that has not
  // accepted (counted from payment), or no delivery partner accepted (counted from the restaurant accepting). Empty = off.
  auto_cancel_min: '60',
  // Customer GPS capture. gps_accuracy_warn_m empty = no limit set: accuracy is always shown, never called exact; when set, a
  // reading worse than it needs an explicit "use anyway". Timeout is how long the phone may take; max age is how old a reading may be when saved.
  gps_accuracy_warn_m: '', gps_capture_timeout_sec: '20', gps_fix_max_age_min: '10',
  // Distance-based delivery charges (off by default; ranges live in distance_fee_bands). Empty = not set: no maximum,
  // no minimum, and no fallback (an order whose road distance cannot be worked out is refused rather than guessed).
  distance_pricing_enabled: '0', distance_max_km: '', distance_min_fee_paise: '', distance_fallback_fee_paise: '', route_cache_days: '30',
  // GPS addresses not on the list: charge per km from the restaurant, every metre counted, then rounded off to the nearest rupee (1000 = ₹10 per km: 1.234 km = ₹12).
  // Empty = off: the fixed GPS charge (gps_delivery_fee_paise) applies. Optional minimum charge and maximum distance.
  gps_per_km_paise: '', gps_min_fee_paise: '', gps_max_km: '',
  // delivery offers for every restaurant on the item total (empty = off): half the delivery charge from one amount, free from another
  delivery_half_above_paise: '', delivery_free_above_paise: '',
  // '1' brings back the older fixed prices (each listed place's own charge, a fixed GPS charge). Off: everything by distance.
  fixed_place_fees: '0',
  // A place from the list is accepted only when the customer's phone is within this many metres of it (when saving the
  // place with GPS, and again when placing the order). Farther away = a new location (a GPS address). '' or '0' = no check.
  place_check_m: '100',
  // one personalised notification a day for each customer ('0' switches it off)
  daily_notify_enabled: '1', notify_per_day: '3', notify_rain: '1', rider_notify_enabled: '1',
  // nightly summary to every admin (bell and phone, no ringing) at this time, India time
  admin_summary_on: '1', admin_summary_at: '22:30',
  pay_reminder_on: '0', pay_reminder_min: '10',
  stuck_alerts_on: '1', stuck_accept_min: '5', stuck_pickup_min: '10', stuck_late_min: '15',
  late_notice_on: '0', chat_report_on: '1',

  learn_prep_on: '1', admin_feed_on: '1',
  // 1 = delivery partners must be inside the service area to go online / get offers; 0 (on hold) = partners work from anywhere
  rider_area_required: '0',
  test_orders_everyone: '0',
  maintenance_mode: '0',
  // how the customer help assistant talks: 'genz' (casual, light slang, emoji) or 'standard' (plain and polite)
  assistant_tone: 'genz',
  main_admin_phone: '',
  // service area: orders only to delivery points within service_radius_km of this centre (empty radius = no area limit)
  service_center_name: '', service_center_lat: '', service_center_lng: '', service_radius_km: '',               // the one admin who adds / turns off other admins (empty = any admin may)              // 1 = customers see a maintenance screen and cannot place new orders; orders in progress, restaurants and riders carry on
  maintenance_message: '',            // optional text shown to customers while maintenance is on          // staging only: 1 = every signed-in customer may place test-payment orders, not just SANDBOX_PAYMENT_PHONES
  // Rider pay per delivery by distance (restaurant -> customer, every metre, rounded off to the rupee). Empty = same rate as the
  // GPS per-km charge; if that is empty too, the fixed rider_payout_paise applies. Optional minimum per delivery.
  rider_per_km_paise: '', rider_min_payout_paise: '',
  // Delivery partner payout plan (Model A, Nov 2026): the higher of the minimum (default ₹20) or (₹7/km Base Delivery Payout +
  // ₹2.50/km Route Support Allowance) x one-way distance, rounded UP to the rupee. The allowance is called SRSA up to and including
  // rider_route_switch_km (5) and ERA above it: same rate, never both. rider_per_km_paise, when set, overrides with the older flat rate.
  rider_base_km_paise: '700', rider_route_km_paise: '250', rider_route_switch_km: '5',
  // Short trips: the minimum covers the first rider_min_cover_km (1 km); after that the short-trip pay grows by
  // rider_short_km_paise (Rs 4/km, i.e. Rs 1 every 250 m) until the per-km formula above pays more (about 2.9 km). So 1.25 km pays Rs 21,
  // 1.5 km Rs 22, 2 km Rs 24 instead of a flat Rs 20. Set rider_short_km_paise to 0 for the plan's flat Rs 20 minimum.
  rider_min_cover_km: '1', rider_short_km_paise: '400',
  // Pickup pay (owner, 12 Dec 2026): on top of the pay above, the partner's own distance to the restaurant x this rate (Rs 5/km),
  // rounded UP to the rupee (0.5 km = Rs 2.50 -> Rs 3). Paid by Pakka Local, never added to the customer's bill, because the
  // partner is known only after the customer has paid. Max km: distance beyond it is not paid (empty = all of it).
  rider_pickup_on: '1', rider_pickup_km_paise: '500', rider_pickup_max_km: '',
  // from this many turn-downs in a day (India time), each further turn-down alerts admin and the partner is listed for review
  rider_reject_alert: '2',
  // how long the rider app's offer check may wait for a change on the server (seconds; 0 = answer at once)
  offers_wait_sec: '20',
  // the customer's delivery charge is never below the delivery partner's pay for that trip (Pakka Local pays no delivery cost)
  // (on by default; the automated price tests of the per-km / place / distance charges switch it on only where they check it)
  delivery_covers_rider: process.env.NODE_ENV === 'test' ? '0' : '1',
  // A rider already carrying a delivery is offered (and may accept) another one only when its restaurant AND its drop-off are
  // within this many km of one of their current deliveries. max_active_per_rider still caps how many at once.
  batch_radius_km: '2',
  // delivery partners get an order only when its restaurant is within this many km of where they are (empty = no limit)
  rider_offer_radius_km: '' };
export const SETTING_KEYS = Object.keys(DEFAULTS);
export const getSetting = (db, k) => db.prepare('SELECT value FROM app_settings WHERE key = ?').pluck().get(k) ?? DEFAULTS[k];
export const allSettings = (db) => Object.fromEntries(SETTING_KEYS.map(k => [k, getSetting(db, k)]));
export const setSetting = (db, k, v) => db.prepare('INSERT INTO app_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at').run(k, String(v), iso());

// ---------- helpers ----------
const hmac = (s) => crypto.createHmac('sha256', config.jwtSecret).update(s).digest('hex');
export const derivedOtp = (label, key) => String(parseInt(hmac(`${label}:${key}`).slice(0, 8), 16) % 10000).padStart(4, '0');
const otpHash = (otp) => hmac(`otp:${otp}`);
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const mapsLink = (lat, lng, text) => lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}`
  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text || '')}`;
export const logEvent = (db, orderId, type, actor, meta) => { const r = logEventRow(db, orderId, type, actor, meta); if (FEED[type]) orderFeed(db, orderId, type, meta); return r; };
const logEventRow = (db, orderId, type, actor, meta) => db.prepare('INSERT INTO order_events (order_id,event_type,actor_user_id,actor_role,metadata) VALUES (?,?,?,?,?)')
  .run(orderId, type, actor?.id ?? null, actor?.role ?? 'system', meta ? JSON.stringify(meta) : null);
// a new notification is sent to the phones at once (jobs.js sets the hook; it runs right after the current database work, outside it)
let pushKick = null;
export const onNotify = (fn) => { pushKick = fn; };
export const notify = (db, userId, category, title, body, deepLink, orderId, key, kind = 'order_status') => {
  const r = db.prepare('INSERT OR IGNORE INTO notifications (event_id,user_id,category,title,body,deep_link,order_id,kind) VALUES (?,?,?,?,?,?,?,?)')
    .run(key, userId, category, title, body, deepLink ?? null, orderId ?? null, kind);
  if (r.changes && pushKick) pushKick();
  return r; };
// ---------- everything that happens, to the admins (admin_feed_on, on by default) ----------
// Cancellations, failed payments, refunds, payout requests and new delivery partner applications; not routine order steps, sign-ups or logins.
// Quiet (no ringing); on the phone one notification per order that updates. Locked screens: names only, never a phone number.
export const adminNews = (db, key, title, body, link, orderId = null) => {
  if (getSetting(db, 'admin_feed_on') !== '1') return;
  notifyAdmins(db, title, body, orderId, `feed:${key}`, 'admin_feed', link);
};
const FEED = {
  // only what needs attention (owner, 17 Dec): routine steps (accepted, ready, picked up, delivered) are not sent
  AUTO_CANCELLED: (x, m) => [`Cancelled · ${x.code}`, `${m?.reason === 'restaurant_timeout' ? `${x.rest} did not answer` : 'No delivery partner took it'}, so it was cancelled automatically. Refund of ${x.amt} started.`],
  ADMIN_MARKED_DELIVERED: (x, m) => [`Marked delivered by an admin · ${x.code}`, `${x.rest}, ${x.amt}.${m?.was === 'CANCELLED' ? ' It had been cancelled; the refund was closed.' : ''}${m?.reason ? ` Reason: ${String(m.reason).slice(0, 120)}` : ''}`],
  ADMIN_CANCELLED: (x, m) => [`Cancelled by an admin · ${x.code}`, `${x.rest}, ${x.amt}.${m?.reason ? ` Reason: ${String(m.reason).slice(0, 120)}` : ''}`],
  PAYMENT_FAILED: (x) => [`Payment failed · ${x.code}`, `${x.amt} at ${x.rest} did not go through.`],
  REFUND_REQUESTED: (x) => [`Refund started · ${x.code}`, `${x.amt} for the order from ${x.rest}.`],
};
function orderFeed(db, orderId, type, meta) {
  if (getSetting(db, 'admin_feed_on') !== '1') return;
  const o = db.prepare(`SELECT o.order_code, o.total_paise, o.dest_location_name, o.created_at, r.name AS rest, u.name AS rider,
      (SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='PAYMENT_SUCCESS' ORDER BY e.id LIMIT 1) AS paid
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN users u ON u.id=o.rider_id WHERE o.id=?`).get(orderId); if (!o) return;
  const x = { code: o.order_code, rest: o.rest, amt: PLrs(o.total_paise), rider: o.rider ? String(o.rider).trim() : '', place: o.dest_location_name || '',
    mins: o.paid ? Math.max(1, Math.round((Date.now() - Date.parse(o.paid)) / 60_000)) : 0 };
  const [title, body] = FEED[type](x, meta);
  adminNews(db, `${orderId}:${type}`, title, body, `/admin/#/search/${o.order_code}`, orderId);
}
// kind 'admin_alert' = urgent: rings on the phone, stays on screen and pops up on the open admin page
export const notifyAdmins = (db, title, body, orderId, key, kind = 'order_status', link = null) => {
  for (const id of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").pluck().all()) notify(db, id, 'transactional', title, body, link, orderId, `${key}:${id}`, kind);
};
// Paid orders that no delivery partner can take because nobody is online: alert the admins at once (at payment) and again
// every 10 minutes while it stays that way, so someone can call a partner.
// Partners switched "Online" whose phone has not checked in within rider_online_ttl_sec (app closed or stopped by battery
// saver, no internet): they cannot get orders, so they do not count, but the alert names them so the admin knows whom to call.
const unreachable = (db, now = Date.now()) => db.prepare(`SELECT COALESCE(NULLIF(r.legal_name,''),u.name) AS name, r.last_seen_at FROM riders r JOIN users u ON u.id=r.user_id
  WHERE u.active=1 AND r.verification_status='approved' AND r.is_online=1 AND (r.last_seen_at IS NULL OR r.last_seen_at <= ?) ORDER BY r.last_seen_at DESC`)
  .all(new Date(now - Number(getSetting(db, 'rider_online_ttl_sec')) * 1000).toISOString());
const mins = (t, now) => { const m = Math.max(1, Math.round((now - Date.parse(t || 0)) / 60000)); return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`; };
const whyNone = (db, now = Date.now()) => { const u = unreachable(db, now); if (!u.length) return { title: 'No delivery partner online', text: 'no delivery partner is online', call: 'Call a partner to go online.' };
  const list = u.slice(0, 3).map((x) => `${String(x.name).trim().split(/\s+/)[0]} (${x.last_seen_at ? `${mins(x.last_seen_at, now)} ago` : 'never'})`).join(', ') + (u.length > 3 ? ` and ${u.length - 3} more` : '');
  return { title: 'No delivery partner reachable', text: `no delivery partner can get orders: ${list} ${u.length > 1 ? 'are' : 'is'} switched online but the phone stopped checking in (app closed, battery saver or no internet)`, call: `Call ${u.length > 1 ? 'them' : String(u[0].name).trim().split(/\s+/)[0]} to open the Pakka Rider app.` }; };
export function noRiderAlert(db, o, now = Date.now()) {
  if (eligibleRiderCount(db) > 0) return false;
  const recent = db.prepare("SELECT 1 FROM notifications WHERE order_id=? AND kind='admin_alert' AND event_id LIKE 'noriders:%' AND created_at > ?").get(o.id, new Date(now - 10 * 60_000).toISOString());
  if (recent) return false;
  const rest = db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(o.restaurant_id) || 'the restaurant';
  const w = whyNone(db, now);
  notifyAdmins(db, w.title, `${o.order_code} from ${rest} is paid and waiting, but ${w.text}. ${w.call}`, o.id, `noriders:${o.id}:${now}`, 'admin_alert', '/admin/#/live');
  return true;
}
// Restaurants open but no delivery partner online (owner, 9 Dec 2026): alert the admins even before any order comes in.
// At once when the gap starts (10 Dec 2026: no 2-minute wait; a phone briefly losing signal already counts as online for
// rider_online_ttl_sec), then every 30 minutes while it lasts; a new gap soon after the last alert waits 5 minutes, so a
// partner flicking online and offline does not flood the admins. All restaurants closed: no alert.
let gapSince = null;
export function noCoverageWatch(db, now = Date.now()) {
  const open = db.prepare('SELECT id, name FROM restaurants WHERE approved=1 AND admin_visible=1 ORDER BY name').all()
    .filter((r) => availability(db, r.id, now).open).map((r) => r.name);      // open right now, as customers see it (hours, paused, location)
  if (!open.length || eligibleRiderCount(db) > 0) { gapSince = null; return false; }
  if (gapSince == null) gapSince = now;
  const last = Date.parse(db.prepare("SELECT MAX(created_at) FROM notifications WHERE kind='admin_alert' AND event_id LIKE 'nocover:%'").pluck().get() || '') || 0;
  if (now - last < (last >= gapSince ? 30 : 5) * 60_000) return false;
  const names = open.length > 3 ? `${open.slice(0, 3).join(', ')} and ${open.length - 3} more` : open.join(', ');
  const w = whyNone(db, now);
  notifyAdmins(db, w.title, `${open.length} restaurant${open.length > 1 ? 's are' : ' is'} open (${names}) but ${w.text}, so new orders can’t be delivered. ${w.call}`,
    null, `nocover:${now}`, 'admin_alert', '/admin/#/riders');
  return true;
}
export function noRiderWatch(db, now = Date.now()) {
  if (eligibleRiderCount(db) > 0) return 0;
  let n = 0;
  for (const o of db.prepare("SELECT id, order_code, restaurant_id FROM orders WHERE rider_id IS NULL AND status IN ('PLACED','ACCEPTED','PREPARING','READY')").all()) if (noRiderAlert(db, o, now)) n++;
  return n;
}

// ---------- uploads (magic-byte validated; client mime is ignored) ----------
const sniff = (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png' : b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg'
  : (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') ? 'webp' : b.subarray(0, 4).toString() === '%PDF' ? 'pdf' : null;
// ---------- payout proof files (owner, 23 Dec): up to 15 per payout; every file is checked before any is saved ----------
export const PROOF_MAX = 15, PROOF_IMG_BYTES = 700_000, PROOF_PDF_BYTES = 2_000_000;
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
function checkProofs(list, known = new Set()) {
  if (!Array.isArray(list) || !list.length) throw bad('Upload the payment screenshot.');
  if (list.length > PROOF_MAX) throw bad(`Up to ${PROOF_MAX} proof files per payout.`);
  const out = [], seen = new Set(known);
  list.forEach((b64, i) => {
    if (typeof b64 !== 'string' || !b64) throw bad(`File ${i + 1}: no file received.`);
    const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64'), ext = sniff(buf);
    if (!buf.length || !ext) throw bad(`File ${i + 1}: allowed file types are png, jpg, webp and pdf.`);
    const pdf = ext === 'pdf', max = pdf ? PROOF_PDF_BYTES : PROOF_IMG_BYTES;
    if (buf.length > max) throw bad(`File ${i + 1} is too big (${pdf ? 'a PDF can be up to 2 MB' : 'an image can be up to 700 KB; it is made smaller in the browser before upload'}).`);
    const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
    if (seen.has(sha1)) return;      // the same file twice: stored once
    seen.add(sha1); out.push({ buf, ext, sha1, kind: pdf ? 'pdf' : 'image' });
  });
  return out;
}
function storeProofs(db, cashoutId, files, adminId) {
  const dir = path.join(config.uploadDir, 'private'); fs.mkdirSync(dir, { recursive: true });
  return files.map((f) => { const name = `${crypto.randomUUID()}.${f.ext}`; fs.writeFileSync(path.join(dir, name), f.buf);
    db.prepare('INSERT INTO cashout_proof_files (cashout_id,path,kind,bytes,sha1,uploaded_by) VALUES (?,?,?,?,?,?)').run(cashoutId, name, f.kind, f.buf.length, f.sha1, adminId); return name; });
}
const proofList = (b) => (Array.isArray(b.proofs) ? b.proofs : b.proof ? [b.proof] : []);
// More proof for a payout already marked paid (still at most 15 in all)
export function addCashoutProofs(db, admin, id, b = {}) {
  return db.transaction(() => {
    const c = db.prepare('SELECT status FROM cashout_requests WHERE id=?').get(id);
    if (!c) return { error: 'Request not found.', status: 404 };
    if (c.status !== 'PAID') return { error: 'Add proof after the payout is marked paid.', status: 409 };
    const have = db.prepare('SELECT sha1 FROM cashout_proof_files WHERE cashout_id=?').pluck().all(id);
    const files = checkProofs(proofList(b), new Set(have.filter(Boolean)));
    if (!files.length) return { error: 'These files are already added.', status: 409 };
    if (have.length + files.length > PROOF_MAX) return { error: `Up to ${PROOF_MAX} proof files per payout (${have.length} already added).`, status: 400 };
    storeProofs(db, id, files, admin.id);
    return { ok: true, added: files.length, total: have.length + files.length };
  })();
}
export function saveUpload(base64, { scope, allow = ['png', 'jpg', 'webp'], maxBytes = 3_000_000 }) {
  if (typeof base64 !== 'string') throw Object.assign(new Error('No file received.'), { status: 400 });
  const buf = Buffer.from(base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length || buf.length > maxBytes) throw Object.assign(new Error(`File must be under ${Math.floor(maxBytes / 1e6)} MB.`), { status: 400 });
  const ext = sniff(buf);
  if (!ext || !allow.includes(ext)) throw Object.assign(new Error(`Allowed file types: ${allow.join(', ')}.`), { status: 400 });
  const dir = path.join(config.uploadDir, scope); fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return name;
}

// ---------- availability ----------
export const eligibleRiderCount = (db) => db.prepare(`SELECT COUNT(*) FROM riders r JOIN users u ON u.id=r.user_id
  WHERE u.active=1 AND r.verification_status='approved' AND r.is_online=1 AND r.last_seen_at > ?`)
  .pluck().get(new Date(Date.now() - Number(getSetting(db, 'rider_online_ttl_sec')) * 1000).toISOString());
// The only delivery partner online (owner's rule): he cannot turn an order down, every open order is offered to him (also ones
// he turned down earlier or that are not on his way), and he can take as many at once as he wants. Otherwise orders would wait
// with nobody to deliver them.
export const soleRider = (db) => eligibleRiderCount(db) <= 1;
// Every admin hears when a restaurant's Open switch goes off or on, and who did it (owner, 12 Dec 2026): the restaurant,
// another admin, or the automatic reopening. An ordinary notification (bell and phone); it does not ring like an urgent alert.
const istTime = (t) => { const d = new Date(t), o = { timeZone: 'Asia/Kolkata' }, day = (x) => x.toLocaleDateString('en-IN', { ...o, day: 'numeric', month: 'short' });
  return `${day(d) === day(new Date()) ? '' : `${day(d)}, `}${d.toLocaleTimeString('en-IN', { ...o, hour: 'numeric', minute: '2-digit' })}`; };
export function switchAlert(db, rid, by, now = Date.now()) {
  const r = db.prepare('SELECT r.name, s.is_open, s.reopen_at FROM restaurants r JOIN restaurant_operating_status s ON s.restaurant_id=r.id WHERE r.id=?').get(rid); if (!r) return;
  const a = availability(db, rid, now);
  const then = !r.is_open ? (r.reopen_at ? `It switches on by itself at ${istTime(r.reopen_at)}.` : 'It stays off until someone switches it on.')
    : a.open ? 'Customers can order now.' : a.reason === 'hidden' ? 'Customers can’t see this restaurant yet.' : a.next_open_at ? `Customers can order from ${istTime(a.next_open_at)} (opening hours).` : 'Customers can’t order right now.';
  notifyAdmins(db, `${r.name} switched ${r.is_open ? 'ON' : 'OFF'}`, `${by}. ${then}`, null, `rsw:${rid}:${now}`, 'order_status', '/admin/#/restaurants');
}
export const reopenDue = (db, at = iso()) => db.transaction(() => {
  const due = db.prepare("SELECT restaurant_id FROM restaurant_operating_status WHERE is_open=0 AND reopen_mode='auto' AND reopen_at IS NOT NULL AND reopen_at <= ?").pluck().all(at);
  for (const id of due) { db.prepare('UPDATE restaurant_operating_status SET is_open=1, reopen_mode=NULL, reopen_at=NULL, updated_at=? WHERE restaurant_id=?').run(at, id); switchAlert(db, id, 'Automatically, the closing time is over'); }
  return due.length; })();

// ---------- pricing (server is the only authority) ----------
// Where the order goes: the saved address's map point (customer GPS, or the listed place's point when the customer has none).
const okPoint = (la, ln) => Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0);
export const placeCheckM = (db) => { const m = Number(getSetting(db, 'place_check_m')); return Number.isFinite(m) && m > 0 ? m : 0; };
// metres between a phone reading and a listed place's map point (null when the place has no point)
export const gapToPlace = (loc, p) => (loc && okPoint(loc.lat, loc.lng) && p && okPoint(p.lat, p.lng) ? Math.round(straightM(loc, p)) : null);
export function addressPoint(db, a) {
  if (!a) return { error: 'Choose a delivery address before ordering.', status: 400, code: 'ADDRESS_REQUIRED' };
  let loc = null, point = null, coordSource = null;
  if (a.kind === 'listed') {
    loc = db.prepare('SELECT * FROM delivery_locations WHERE id=? AND active=1').get(a.delivery_location_id);
    if (!loc) return { error: 'The place on this address is no longer on Pakka Local’s list. Choose another place or use your GPS location.', status: 409, code: 'LOCATION_UNAVAILABLE' };
    // the customer's own GPS is used only when it is at the place (an older saved reading taken far away is ignored: the place's point is used)
    const lim = placeCheckM(db), gap = gapToPlace(loc, a);
    const near = okPoint(a.lat, a.lng) && (!lim || gap == null || gap <= lim);
    if (near) { point = { lat: a.lat, lng: a.lng }; coordSource = 'customer_gps'; } else if (okPoint(loc.lat, loc.lng)) { point = { lat: loc.lat, lng: loc.lng }; coordSource = 'location'; }
    if (!point) return { error: 'This place has no map point yet. Edit the address and capture your GPS location so the delivery partner can find you.', status: 400, code: 'NO_MAP_POINT' };
  } else {
    if (!okPoint(a.lat, a.lng)) return { error: 'Add a delivery address with your GPS location before ordering.', status: 400, code: 'ADDRESS_REQUIRED' };
    point = { lat: a.lat, lng: a.lng }; coordSource = 'customer_gps';
  }
  return { loc, point, coordSource };
}
export function quote(db, input) {
  reopenDue(db);
  const r = db.prepare('SELECT * FROM restaurants WHERE id=?').get(input.restaurantId);
  if (!r || !r.approved || !r.admin_visible) return { error: 'This restaurant is not available right now.', status: 409 };
  // new orders only: the owner's Open switch, today's opening hours (Asia/Kolkata) and a confirmed location. Orders already placed are never touched.
  const av = availability(db, r.id);
  if (!av.open) return { error: av.reason === 'no_location' ? 'This restaurant is not taking orders yet.' : av.reason === 'outside_hours' ? 'This restaurant is closed right now (outside its opening hours).' : 'This restaurant is currently closed.', status: 409, code: 'RESTAURANT_CLOSED', reason: av.reason, next_open_at: av.next_open_at ?? null };
  if (eligibleRiderCount(db) === 0) return { error: NO_RIDER_MSG, status: 409, code: 'NO_RIDERS' };
  if (nearRiderCount(db, r.id) === 0) return { error: `No delivery partner is near ${r.name} right now. Please try again in a few minutes.`, status: 409, code: 'NO_RIDERS', reason: 'none_nearby' };
  const want = new Map();
  for (const it of Array.isArray(input.items) ? input.items : []) {
    const id = Number(it.id), q = Number(it.qty);
    if (!Number.isInteger(id) || !Number.isInteger(q) || q < 1 || q > 20) return { error: 'Invalid cart.', status: 400 };
    want.set(id, (want.get(id) || 0) + q);
  }
  if (!want.size || want.size > 30) return { error: 'Your cart is empty.', status: 400 };
  const lines = []; let base = 0, markup = 0, prep = 0;
  for (const [id, qty] of want) {
    const f = db.prepare('SELECT * FROM food_items WHERE id=? AND restaurant_id=? AND deleted=0').get(id, r.id);
    if (!f || !f.available) return { error: `${f ? f.name : 'An item'} is not available.`, status: 409 };
    const mk = f.markup_paise ?? r.markup_paise;      // the dish's own markup, else the restaurant's (admin-only)
    lines.push({ food_item_id: id, name: f.name, qty, base: f.base_price_paise, price: f.base_price_paise + mk, prep: f.prep_time_min });
    base += f.base_price_paise * qty; markup += mk * qty; prep = Math.max(prep, f.prep_time_min);
  }
  // Destination = the customer's saved address: GPS coordinates captured on their phone at the delivery point + written details.
  // Every order needs one. If the address is linked to an admin delivery area, that area's fee and surge rules apply exactly as
  // before; otherwise the GPS delivery fee applies (also unchanged).
  // Two kinds of address (decided by the server from the stored address, never by the browser):
  //   listed -> the chosen PG/hostel/college must still be active; ITS delivery charge applies; map point = the customer's own
  //             GPS if they captured one, otherwise the place's map point.
  //   gps    -> not on the list; the fixed GPS-address charge (setting gps_delivery_fee_paise) applies; map point = customer's GPS.
  const a = input.address, ap = addressPoint(db, a); if (ap.error) return ap;
  const { loc, point, coordSource } = ap;
  const words = [loc ? loc.name : a.place_name, a.building, a.block && `Block ${a.block}`, a.floor && `Floor ${a.floor}`, a.room && `Room ${a.room}`].filter(Boolean).join(', ') || 'Saved location';
  const dest = { text: words.slice(0, 200), lat: point.lat, lng: point.lng, link: mapsLink(point.lat, point.lng), kind: loc ? 'listed' : 'gps', locationName: loc?.name ?? null, coordSource };
  const out = outsideArea(db, point); if (out) return { error: out.message, status: 409, code: 'OUTSIDE_AREA', distance_km: out.km };
  if (r.min_order_paise && base + markup < r.min_order_paise) return { error: `Minimum order for this restaurant is ${PLrs(r.min_order_paise)}.`, status: 400, code: 'MIN_ORDER' };
  // Charge: distance-based when the admin has switched it on (for every order: listed places and GPS addresses alike),
  // otherwise the listed place's own charge or the fixed GPS-address charge. The road distance was looked up beforehand
  // (async) by the caller and is passed in as input.route; it is never taken from the browser.
  const dcfg = getDistanceConfig(db); let fee, pricing, priced = null;
  if (dcfg.enabled) {
    if (input.route === undefined) return { error: 'Delivery distance was not calculated.', status: 500 };
    // no road distance (routing engine not set up or not answering): the straight distance between the two saved points, labelled as such
    priced = priceFor(dcfg, orStraight(input.route, r.pickup_lat != null ? { lat: r.pickup_lat, lng: r.pickup_lng } : null, point)); if (priced.error) return priced;
    fee = priced.fee; pricing = priced.pricing;
  } else if (getSetting(db, 'fixed_place_fees') === '1' && (loc || !Number(getSetting(db, 'gps_per_km_paise')))) {
    // older rule, only if switched back on: each listed place's own charge; unlisted GPS addresses the fixed GPS charge
    fee = loc ? loc.delivery_fee_paise : Number(getSetting(db, 'gps_delivery_fee_paise')); pricing = loc ? 'listed' : 'gps_fixed';
  } else {
    // Every address is charged by distance (no fixed place prices): restaurant's saved point -> the delivery point (the
    // customer's GPS, or the listed PG/hostel/college's own point). Road distance when a routing service measured it,
    // otherwise the straight distance. Every metre counts, then rounded to the rupee. No rate set = ₹10 per km.
    const pk = r.pickup_lat != null ? { lat: r.pickup_lat, lng: r.pickup_lng } : null; if (!pk) return { error: 'This restaurant is not taking orders yet.', status: 409, code: 'RESTAURANT_CLOSED', reason: 'no_location' };
    const road = Number.isFinite(input.route?.distance_m), m = Math.round(road ? input.route.distance_m : straightM(pk, point)), rate = perKmRate(db);
    const maxKm = Number(getSetting(db, 'gps_max_km')) || null, minFee = Number(getSetting(db, 'gps_min_fee_paise')) || rate, km = m / 1000;      // the first km is always charged in full (₹10 for 100 m too)
    if (maxKm && km > maxKm) return { error: `This address is ${km.toFixed(1)} km from the restaurant. Pakka Local delivers up to ${maxKm} km.`, status: 409, code: 'OUT_OF_RANGE' };
    fee = Math.max(Math.round(m * rate / 1000 / 100) * 100, minFee); pricing = 'gps_per_km';      // rounded off to the nearest whole rupee (₹23.40 -> ₹23, ₹23.50 -> ₹24)
    priced = { distance_m: m, band: `${km.toFixed(2)} km × ${PLrs(rate)}/km${road ? ' by road' : ' (straight distance)'}${fee === minFee && minFee ? ` · minimum ${PLrs(minFee)}${minFee === rate ? ' (first km)' : ''}` : ''}`, source: road ? input.route.source : 'gps_straight', pricing };
  }
  // The customer's delivery charge always covers what the delivery partner is paid for this trip: Pakka Local does not pay
  // any part of the delivery. (e.g. 1 km: ₹10/km charge -> ₹20, the partner's minimum.)
  const riderPayout = riderPay(db, r, point, priced?.distance_m ?? input.route?.distance_m);
  if (getSetting(db, 'delivery_covers_rider') !== '0' && fee < riderPayout) { fee = riderPayout; if (priced) priced.band = `${priced.band} · covers delivery partner pay ${PLrs(riderPayout)}`; }
  // offers on the item total: the restaurant's own free-delivery rule, and Pakka Local's offers for every restaurant
  // (free from one amount, half the charge from a lower one, rounded off to the rupee). The delivery partner's pay is unchanged.
  const sub = base + markup, freeAll = Number(getSetting(db, 'delivery_free_above_paise')) || 0, halfAll = Number(getSetting(db, 'delivery_half_above_paise')) || 0;
  let delivery = fee, deliveryOffer = null;
  if (r.free_delivery_above_paise && sub >= r.free_delivery_above_paise) { delivery = 0; deliveryOffer = 'restaurant_free'; }
  else if (freeAll && sub >= freeAll) { delivery = 0; deliveryOffer = 'free'; }
  else if (halfAll && sub >= halfAll) { delivery = Math.round(fee / 2 / 100) * 100; deliveryOffer = 'half'; }
  const now = iso();
  let surge = 0;
  for (const s of db.prepare(`SELECT * FROM surge_charge_rules WHERE active=1 AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>=?)
      AND (location_id IS NULL OR location_id=?)`).all(now, now, loc?.id ?? -1)) surge += s.kind === 'fixed' ? s.value : Math.round((base + markup) * s.value / 10000);
  const tax = Math.round((base + markup) * Number(getSetting(db, 'tax_bps')) / 10000);
  let commission = Math.round(base * r.commission_bps / 10000);
  let total = base + markup + delivery + surge + tax;
  // Coupon (Pakka Local pays): only the customer's total goes down; commission and both payouts stay as calculated above.
  let discount = 0, coupon = null, couponError = null;
  if (input.coupon) {
    const ev = Coupons.evaluate(db, input.coupon, { customerId: input.customerId, restaurantId: r.id, subtotal: base + markup, dest: { id: loc?.id ?? null, lat: point.lat, lng: point.lng } });
    if (ev.error) couponError = ev.error; else { coupon = ev.coupon; discount = ev.discount; total -= discount; }
  }
  // 3rd-order offers (Pakka Local pays, like a coupon): the customer's 3rd order from that restaurant, when the cart is just one
  // offer dish: it costs the offer price (Anupama biryani ₹39, 10x shawarma ₹69), plus the normal delivery fee. Once per customer; replaces any coupon.
  const offer = thirdOrderOffer(db, input.customerId, r.id, want);
  let offerCode = null;
  if (offer.eligible && base + markup > offer.price) { total += discount; discount = base + markup - offer.price; total -= discount; coupon = null; couponError = null; offerCode = offer.code;
    commission = base; }      // owner's rule: the offer order's money goes to Pakka Local; the restaurant is paid ₹0 for it
  const perKm = Number(getSetting(db, 'minutes_per_km'));
  // estimate from the restaurant's saved location to this delivery point (road distance when routing measured it)
  // only a measured road distance counts as "by road"; a straight distance used for the charge is recomputed as straight
  const roadM = Number.isFinite(input.route?.distance_m) ? input.route.distance_m : priced?.pricing === 'distance' && priced.source !== 'gps_straight' ? priced.distance_m : undefined;
  const trip = tripInfo(r.pickup_lat != null ? { lat: r.pickup_lat, lng: r.pickup_lng } : null, point, roadM);
  const deliveryMin = trip ? tripMinutes(db, trip) : loc?.distance_km ? Math.round(loc.distance_km * perKm) + 3 : Number(getSetting(db, 'default_delivery_min'));
  return { restaurant: r, lines, dest, locationId: loc?.id ?? null, feeSource: loc ? 'listed' : 'gps', baseDeliveryFee: fee, pricing,
    distanceM: priced?.distance_m ?? null, band: priced?.band ?? null, routeSource: priced ? (priced.pricing === 'distance' || priced.pricing === 'gps_per_km' ? priced.source : `none:${priced.reason}`) : null, base, markup, delivery, deliveryOffer, surge, tax, total, discount, coupon, couponError, offerCode, offer3: offerCode ? offer : null, offerHint: offer.hint, offerHintPrice: offer.hintPrice ?? null, commissionBps: r.commission_bps, commission,
    restaurantPayout: base - commission, riderPayout, prepMin: realPrep(db, r.id, prep + r.packing_buffer_min), deliveryMin, trip };
}
// ---- 3rd-order offers ----
// The customer's 3rd order from that restaurant, with only one of the offer dishes in the cart, costs the offer price plus the normal
// delivery fee; once per customer per offer. Each offer counts only its own restaurant's orders. Admin changes them on the Coupons page;
// they are kept as app_settings: <key>_restaurant_id, <key>_item_id (one id or a comma list: the customer picks any ONE of them, e.g.
// chicken or veg), <key>_price_paise and <key>_off ('1' = switched off). The code is saved on the order like a coupon code.
export const OFFERS3 = [
  { code: 'ANUPAMA39', key: 'offer3', rid: 1, price: 3900, items: '5,17', name: 'Anupama 3rd-order offer' },
  { code: 'SHAWARMA69', key: 'offer3b', rid: 12, price: 6900, items: '369,368', name: '10x Shawarma 3rd-order offer' }];      // owner, 19 Dec: chicken with salad, or veg paneer
export const isOffer3 = (code) => OFFERS3.some((o) => o.code === code);
const OFFER3_LIVE = ['PLACED', 'RESTAURANT_ACCEPTED', 'ACCEPTED', 'PREPARING', 'READY', 'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'PICKED_UP', 'DELIVERED', 'ADMIN_INTERVENTION'];
export const offer3Cfg = (db, o) => {
  const rid = Number(getSetting(db, `${o.key}_restaurant_id`) ?? o.rid), price = Number(getSetting(db, `${o.key}_price_paise`) ?? o.price), on = getSetting(db, `${o.key}_off`) !== '1';
  const ids = String(getSetting(db, `${o.key}_item_id`) ?? o.items).split(',').map((x) => Number(x.trim())).filter(Number.isInteger);
  const items = ids.map((id) => db.prepare(`SELECT f.id, f.name, f.diet, f.image_path, f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise, 0) AS price_paise
    FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.id=? AND f.restaurant_id=? AND f.deleted=0 AND f.available=1`).get(id, rid)).filter(Boolean);
  const word = ['biryani', 'shawarma'].find((w) => items.length && items.every((i) => i.name.toLowerCase().includes(w))) || 'dish';      // "your 3rd shawarma"
  return { code: o.code, name: o.name, rid, price, on, ids, items, word, live: on && price > 0 && items.length > 0, label: offer3Label(items.map((i) => i.name)) };
};
// "Chicken Biryani Single" + "Veg Biryani Single" -> "Chicken or Veg Biryani Single"
const offer3Label = (names) => { if (names.length < 2) return names[0] || '';
  const rest = names.map((n) => n.split(' ').slice(1).join(' '));
  return rest.every((x) => x && x === rest[0]) ? `${names.map((n) => n.split(' ')[0]).join(' or ')} ${rest[0]}` : names.join(' or '); };
const offer3Progress = (db, customerId, c) => ({
  done: db.prepare("SELECT COUNT(*) FROM orders WHERE customer_id=? AND restaurant_id=? AND status='DELIVERED' AND COALESCE(coupon_code,'')<>?").pluck().get(customerId, c.rid, c.code),
  used: !!db.prepare(`SELECT 1 FROM orders WHERE customer_id=? AND coupon_code=? AND status IN (${OFFER3_LIVE.map(() => '?').join(',')})`).get(customerId, c.code, ...OFFER3_LIVE) });
export function thirdOrderOffer(db, customerId, restaurantId, want) {
  const c = customerId && OFFERS3.map((o) => offer3Cfg(db, o)).find((x) => x.live && x.rid === restaurantId);
  if (!c) return { eligible: false };
  const pr = offer3Progress(db, customerId, c); if (pr.done !== 2 || pr.used) return { eligible: false };
  const one = want && want.size === 1 && [...want.values()][0] === 1 && c.items.some((i) => want.has(i.id));
  return one ? { eligible: true, price: c.price, code: c.code, name: c.name, word: c.word, label: c.label }
    : { eligible: false, hintPrice: c.price, hint: `Your 3rd order offer: 1 ${c.label} for ₹${c.price / 100} + delivery fee. Keep only that in your cart to get it.` };
}
// What a customer (or a guest, customerId null) is told about one offer: shown to guests and to customers with 0, 1 or 2
// delivered orders from the restaurant; hidden once the offer order is placed (paid) or they are past their 3rd order.
export function thirdOrderStatus(db, customerId, o = OFFERS3[0]) {
  const c = offer3Cfg(db, o), r = db.prepare('SELECT id, name FROM restaurants WHERE id=? AND approved=1 AND admin_visible=1').get(c.rid);
  if (!c.live || !r) return { show: false };
  // the card shows the usual price struck out (the dearest of the offer dishes, e.g. Chicken ₹160 / Veg ₹150) and the dish's own photo
  const was = Math.max(0, ...c.items.map((x) => x.price_paise));
  const base = { show: true, code: c.code, word: c.word, restaurant_id: r.id, restaurant_name: r.name, item_id: c.items[0].id, item_ids: c.items.map((i) => i.id), item_name: c.label, items: c.items, price_paise: c.price,
    was_paise: was > c.price ? was : null, image_path: c.items.find((x) => x.image_path)?.image_path || null };
  if (!customerId) return { ...base, done: 0, left: 2, ready: false, guest: true };
  const pr = offer3Progress(db, customerId, c);
  if (pr.used || pr.done > 2) return { show: false };
  return { ...base, done: pr.done, left: 2 - pr.done, ready: pr.done === 2 };
}
// every offer this customer can see, the ones ready to use first; 'offer' (the first one only) is for apps opened before the update
export const thirdOrderOffers = (db, customerId) => { const all = OFFERS3.map((o) => thirdOrderStatus(db, customerId, o));
  return { offer: all[0], offers: all.filter((x) => x.show).sort((a, b) => b.ready - a.ready) }; };
// What the rider earns for one delivery: distance from the restaurant to the customer (road when measured, else the straight GPS
// distance) x the rider rate per km, rounded off to the nearest rupee; never below the optional minimum. Without a rate: fixed pay.
export const perKmRate = (db) => Number(getSetting(db, 'gps_per_km_paise')) || 1000;      // delivery charge per km (default ₹10)
export function riderPay(db, r, point, roadM) {
  const flat = Number(getSetting(db, 'rider_per_km_paise'));
  if (r.pickup_lat == null || !point || (!flat && getSetting(db, 'fixed_place_fees') === '1')) return Number(getSetting(db, 'rider_payout_paise'));      // older fixed place prices keep the fixed rider pay
  const m = Number.isFinite(roadM) ? roadM : straightM({ lat: r.pickup_lat, lng: r.pickup_lng }, point);
  if (flat) return Math.max(Math.round(m * flat / 1000 / 100) * 100, Number(getSetting(db, 'rider_min_payout_paise')) || flat);      // older flat rate (admin override)
  return riderPayParts(db, m).total_paise;
}
// The payout and how it is made up, for the rider's offer card and statements (amounts in paise).
export function riderPayParts(db, distanceM) {
  const km = Math.max(0, Number(distanceM) || 0) / 1000, base = Number(getSetting(db, 'rider_base_km_paise')) || 700, route = Number(getSetting(db, 'rider_route_km_paise')) || 250;
  const min = Number(getSetting(db, 'rider_min_payout_paise')) || 2000, sw = Number(getSetting(db, 'rider_route_switch_km')) || 5;
  const cover = Number(getSetting(db, 'rider_min_cover_km') ?? 1) || 0, step = Number(getSetting(db, 'rider_short_km_paise')) || 0;
  const byKm = Math.ceil(((base + route) * km) / 100) * 100, short = Math.ceil((min + Math.max(0, km - cover) * step) / 100) * 100, total = Math.max(min, short, byKm);
  return { km: Math.round(km * 100) / 100, base_paise: Math.round(base * km), route_paise: Math.round(route * km), base_rate_paise: base, route_rate_paise: route,
    route_label: km <= sw ? 'SRSA' : 'ERA', route_name: km <= sw ? 'Short Route Support Allowance' : 'Extended Route Allowance', minimum_paise: min, minimum_applied: total > byKm, total_paise: total };
}
// Pickup pay for one partner and one order: { m, paise, missing } or null when it does not apply (switched off, admin mode, or
// the restaurant has no map pin). Straight GPS distance from the partner's latest position (at most 30 minutes old). A restaurant
// they are already riding to counts as a starting point too, so two orders from the same place are not paid for twice.
// The distance shown on an offer is kept for it (small movements do not change the amount) and is what accepting it pays.
const PICKUP_POS_MS = 30 * 60_000, PICKUP_SHOWN_MS = 3 * 60_000;
export const pickupPaise = (db, m) => { const max = Number(getSetting(db, 'rider_pickup_max_km')) || 0;
  return Math.ceil(Math.round((max ? Math.min(m, max * 1000) : m) * Number(getSetting(db, 'rider_pickup_km_paise')) / 1000) / 100) * 100; };
export function pickupPay(db, riderId, orderId, restaurantId, accepting = false) {
  if (getSetting(db, 'rider_pickup_on') !== '1' || !Number(getSetting(db, 'rider_pickup_km_paise'))) return null;
  const to = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(restaurantId), r = db.prepare('SELECT admin_mode, area_lat, area_lng, area_at FROM riders WHERE user_id=?').get(riderId);
  if (to?.lat == null || !r || r.admin_mode) return null;
  const a = db.prepare('SELECT pickup_m AS m, pickup_shown_at AS at FROM rider_assignments WHERE order_id=? AND rider_id=?').get(orderId, riderId);
  const shown = a?.m != null && a.at && Date.now() - Date.parse(a.at) < PICKUP_SHOWN_MS ? a.m : null, out = (m) => ({ m, paise: pickupPaise(db, m), missing: false });
  if (accepting && shown != null) return out(shown);
  const live = db.prepare('SELECT lat, lng, received_at AS at FROM rider_locations WHERE rider_id=?').get(riderId);
  const pos = [live, { lat: r.area_lat, lng: r.area_lng, at: r.area_at }].filter((p) => p?.lat != null && p.at && Date.now() - Date.parse(p.at) < PICKUP_POS_MS).sort((x, y) => Date.parse(y.at) - Date.parse(x.at))[0];
  if (!pos) return { m: null, paise: 0, missing: true };
  const going = db.prepare("SELECT r.pickup_lat AS lat, r.pickup_lng AS lng FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.rider_id=? AND o.id<>? AND o.status IN ('ACCEPTED','PREPARING','READY') AND r.pickup_lat IS NOT NULL").all(riderId, orderId);
  const m = Math.round(Math.min(...[pos, ...going].map((p) => straightM(p, to))));
  return out(shown != null && Math.abs(shown - m) < 200 ? shown : m);
}
// Is this order on the way for a rider who already has deliveries? Restaurant and drop-off both within batch_radius_km of one of them.
export function nearActive(db, riderId, o) {
  const act = db.prepare("SELECT o.dest_lat, o.dest_lng, r.pickup_lat, r.pickup_lng FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.rider_id=? AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') AND o.id<>?").all(riderId, o.id);
  if (!act.length) return { busy: false, near: true };
  const me = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(o.restaurant_id), R = (Number(getSetting(db, 'batch_radius_km')) || 2) * 1000;
  const ok = (a, b) => a && b && a.lat != null && b.lat != null && straightM(a, b) <= R;
  let best = null;
  for (const a of act) {
    const dp = ok(me, { lat: a.pickup_lat, lng: a.pickup_lng }) ? straightM(me, { lat: a.pickup_lat, lng: a.pickup_lng }) : null, dd = ok({ lat: o.dest_lat, lng: o.dest_lng }, { lat: a.dest_lat, lng: a.dest_lng }) ? straightM({ lat: o.dest_lat, lng: o.dest_lng }, { lat: a.dest_lat, lng: a.dest_lng }) : null;
    if (dp != null && dd != null && (!best || dp + dd < best.pickup_m + best.drop_m)) best = { pickup_m: Math.round(dp), drop_m: Math.round(dd) };
  }
  return { busy: true, near: !!best, ...(best || {}) };
}
// ---------- real cooking time ----------
// How fast the restaurant really cooks: Accept to Ready on its last delivered orders (30 days, at most 15), against the time set on the dishes
// plus packing. With 3 or more, delivery times use what really happens: the slower side of usual (3 out of 4 orders were ready by then),
// kept between 0.3x and 2.5x of the set time and never under 5 minutes. Fewer orders, or switched off (learn_prep_on): the set time, as before.
export function prepFactor(db, rid) {
  if (getSetting(db, 'learn_prep_on') !== '1') return null;
  const rows = db.prepare(`SELECT (SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='RESTAURANT_ACCEPTED' ORDER BY e.id LIMIT 1) AS acc,
      (SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='FOOD_READY' ORDER BY e.id LIMIT 1) AS ready,
      (SELECT MAX(COALESCE(i.prep_time_min, f.prep_time_min)) FROM order_items i LEFT JOIN food_items f ON f.id=i.food_item_id WHERE i.order_id=o.id) + COALESCE(r.packing_buffer_min,0) AS plan
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.restaurant_id=? AND o.status='DELIVERED' AND o.created_at >= ? ORDER BY o.id DESC LIMIT 15`)
    .all(rid, new Date(Date.now() - 30 * 86_400_000).toISOString());
  const r = rows.map((x) => { const m = x.acc && x.ready ? (Date.parse(x.ready) - Date.parse(x.acc)) / 60_000 : NaN; return x.plan > 0 && m >= 1 && m <= 180 ? m / x.plan : null; })
    .filter((x) => x != null).sort((a, b) => a - b);
  if (r.length < 3) return null;
  return { factor: Math.round(Math.min(2.5, Math.max(0.3, r[Math.floor((r.length - 1) * 0.75)])) * 100) / 100, orders: r.length };
}
export const realPrep = (db, rid, plan, f = prepFactor(db, rid)) => (f && plan > 0 ? Math.max(5, Math.round(plan * f.factor)) : plan);
const etaFrom = (db, prepMin, deliveryMin, stage) => {
  const rider = Number(getSetting(db, 'rider_to_restaurant_min'));
  const mins = stage === 'PICKED_UP' ? deliveryMin : stage === 'READY' ? rider + deliveryMin : prepMin + rider + deliveryMin;
  return new Date(Date.now() + mins * 60_000).toISOString();
};
// Restaurant -> customer trip: the road distance when a routing service measured it, otherwise the straight-line distance
// between the two saved points (labelled as such; never invented). null when either point is missing.
const R_EARTH = 6371000, rad = (x) => (x * Math.PI) / 180;
// Service area (admin setting): a centre point and a radius. Delivery points farther than that cannot order.
export const serviceArea = (db) => { const km = Number(getSetting(db, 'service_radius_km')), lat = Number(getSetting(db, 'service_center_lat')), lng = Number(getSetting(db, 'service_center_lng'));
  if (!(km > 0) || !Number.isFinite(lat) || !Number.isFinite(lng) || getSetting(db, 'service_center_lat') === '' || getSetting(db, 'service_center_lng') === '') return null;
  return { lat, lng, km, name: getSetting(db, 'service_center_name') || 'our area' }; };
export function outsideArea(db, point) { const a = serviceArea(db); if (!a || !point || point.lat == null || point.lng == null) return null;
  const km = straightM(a, point) / 1000; if (km <= a.km) return null;
  return { km: Math.round(km * 10) / 10, message: 'Sorry, we don’t deliver to this address yet. Please choose a nearby address.' }; }
// Is this delivery partner inside the service area? Their last position (sent by the app when going online and every few
// minutes while online) must be inside the circle. No area set = everyone qualifies. Unknown position = not inside.
// Is this partner close enough to the restaurant to be offered its order? Straight distance from the partner's last shared
// position (the rider app sends it every 2 minutes while online) to the restaurant's pickup point.
export function riderNearRestaurant(db, riderId, restaurantId) {
  const km = Number(getSetting(db, 'rider_offer_radius_km')); if (!km) return { ok: true };
  const pk = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(restaurantId); if (!pk || pk.lat == null) return { ok: true };
  const p = db.prepare('SELECT area_lat AS lat, area_lng AS lng FROM riders WHERE user_id=?').get(riderId);
  if (!p || p.lat == null) return { ok: false, code: 'NEED_LOCATION', message: 'Share your location to receive delivery offers.' };
  const d = straightM(p, pk) / 1000;
  return d <= km ? { ok: true, km: d } : { ok: false, code: 'TOO_FAR', km: Math.round(d * 10) / 10, message: `This restaurant is ${Math.round(d * 10) / 10} km from you. Orders are offered only to partners within ${km} km.` };
}
const nearRiderCount = (db, restaurantId) => db.prepare(`SELECT r.user_id FROM riders r JOIN users u ON u.id=r.user_id
  WHERE u.active=1 AND r.verification_status='approved' AND r.is_online=1 AND r.last_seen_at > ?`).pluck().all(new Date(Date.now() - Number(getSetting(db, 'rider_online_ttl_sec')) * 1000).toISOString())
  .filter((id) => riderNearRestaurant(db, id, restaurantId).ok).length;
export function riderInArea(db, riderId) {
  const a = serviceArea(db); if (!a || getSetting(db, 'rider_area_required') !== '1') return { ok: true };
  const p = db.prepare('SELECT area_lat AS lat, area_lng AS lng, area_at FROM riders WHERE user_id=?').get(riderId);
  if (!p || p.lat == null) return { ok: false, code: 'NEED_LOCATION', message: 'Share your location to receive delivery offers.' };
  const km = straightM(a, p) / 1000;
  return km <= a.km ? { ok: true, km } : { ok: false, code: 'OUT_OF_AREA', km: Math.round(km * 10) / 10, message: `You are ${(Math.round(km * 10) / 10)} km from ${a.name}. Offers are only for partners within ${a.km} km.` };
}
export const straightM = (a, b) => { const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2; return 2 * R_EARTH * Math.asin(Math.sqrt(h)); };
export function tripInfo(from, to, roadM) {
  if (Number.isFinite(roadM)) return { km: Math.round(roadM / 100) / 10, byRoad: true };
  if (!from || from.lat == null || from.lng == null || !to || to.lat == null || to.lng == null) return null;
  return { km: Math.round(straightM(from, to) / 100) / 10, byRoad: false };
}
// travel minutes for a trip: admin "minutes per km" over the road distance; a straight line is ~30% shorter than the road, so it is scaled
const tripMinutes = (db, t) => Math.max(1, Math.round((t.byRoad ? t.km : t.km * 1.3) * Number(getSetting(db, 'minutes_per_km')))) + 3;
const orderMins = (db, o) => {
  const prep = db.prepare('SELECT MAX(prep_time_min) FROM order_items WHERE order_id=?').pluck().get(o.id) || 15;
  const buf = db.prepare('SELECT packing_buffer_min FROM restaurants WHERE id=?').pluck().get(o.restaurant_id);
  const km = o.delivery_location_id ? db.prepare('SELECT distance_km FROM delivery_locations WHERE id=?').pluck().get(o.delivery_location_id) : null;
  const pk = db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=?').get(o.restaurant_id);
  const trip = tripInfo(pk, { lat: o.dest_lat, lng: o.dest_lng }, o.delivery_route_source === 'gps_straight' ? undefined : o.delivery_distance_m ?? undefined);
  return { prep: realPrep(db, o.restaurant_id, prep + buf), del: trip ? tripMinutes(db, trip) : km ? Math.round(km * Number(getSetting(db, 'minutes_per_km'))) + 3 : Number(getSetting(db, 'default_delivery_min')) };
};
const refreshEta = (db, o, stage) => { const m = orderMins(db, o); db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(etaFrom(db, m.prep, m.del, stage), o.id); };

// ---------- order creation / payment ----------
export function createOrder(db, customer, input) {
  const q = quote(db, { ...input, customerId: customer.id });
  if (q.error) return q;
  if (q.couponError) return { error: q.couponError, status: 409, code: 'COUPON_INVALID' };
  const a = input.address;
  const instructions = [a.instructions, input.instructions].map((x) => (x ? String(x).trim() : '')).filter(Boolean).join(' · ').slice(0, 300) || null;
  return db.transaction(() => {
    // Re-check the coupon inside the transaction: SQLite runs one write transaction at a time, so two orders can never both take the last use.
    if (q.coupon) {
      const again = Coupons.evaluate(db, q.coupon.code, { customerId: customer.id, restaurantId: q.restaurant.id, subtotal: q.base + q.markup, dest: { id: q.dest.kind === 'listed' ? a.delivery_location_id : null, lat: q.dest.lat, lng: q.dest.lng } });
      if (again.error || again.discount !== q.discount) return { error: again.error || 'This coupon changed. Please check your bill again.', status: 409, code: 'COUPON_INVALID' };
    }
    let code, tries = 0;
    do { code = `PL${new Date().toISOString().slice(0, 10).replace(/-/g, '')}${crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase()}`; }
    while (db.prepare('SELECT 1 FROM orders WHERE order_code=?').get(code) && ++tries < 5);
    // immutable destination snapshot: a copy of the address as confirmed now (trigger trg_order_destination_frozen locks it after payment starts)
    const id = db.prepare(`INSERT INTO orders (order_code,customer_id,restaurant_id,status,delivery_location_id,dest_text,dest_lat,dest_lng,dest_maps_link,instructions,
      customer_name,customer_phone,items_base_paise,markup_paise,delivery_paise,surge_paise,tax_paise,total_paise,commission_bps,commission_paise,restaurant_payout_paise,rider_payout_paise,
      dest_address_id,dest_label,dest_place_name,dest_building,dest_block,dest_floor,dest_room,dest_entrance,dest_landmark,dest_accuracy_m,dest_captured_at,dest_confirmed_at,
      dest_kind,dest_location_name,dest_coord_source,delivery_pricing,delivery_distance_m,delivery_band,delivery_route_source,discount_paise,coupon_code,coupon_id,coupon_name,coupon_rule,coupon_scope)
      VALUES (?,?,?,'PAYMENT_PENDING',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, customer.id, q.restaurant.id, q.locationId, q.dest.text, q.dest.lat, q.dest.lng, q.dest.link,
      instructions, customer.name, customer.phone, q.base, q.markup, q.delivery, q.surge, q.tax, q.total, q.commissionBps, q.commission, q.restaurantPayout, q.riderPayout,
      a.id, a.label, q.dest.locationName || a.place_name, a.building, a.block, a.floor, a.room, a.entrance, a.landmark,
      q.dest.coordSource === 'customer_gps' ? a.accuracy_m : null, q.dest.coordSource === 'customer_gps' ? a.captured_at : null, iso(),
      q.dest.kind, q.dest.locationName, q.dest.coordSource, q.pricing, q.distanceM, q.band, q.routeSource, q.discount, q.coupon?.code ?? q.offerCode ?? null,
      // a copy of the coupon as it was when ordered (kept even if the coupon is later edited or deleted)
      q.coupon?.id ?? null, q.coupon ? q.coupon.description || null : q.offer3 ? q.offer3.name : null,
      q.coupon ? Coupons.ruleOf(q.coupon) : q.offer3 ? `${q.offer3.label} for ₹${q.offer3.price / 100} on the 3rd ${q.restaurant.name} order` : null,
      q.coupon ? Coupons.scopeOf(db, q.coupon) : q.offerCode ? q.restaurant.name : null).lastInsertRowid;
    if (q.coupon) Coupons.reserve(db, q.coupon.id, id, customer.id, q.discount);
    for (const l of q.lines) db.prepare('INSERT INTO order_items (order_id,food_item_id,name,qty,base_price_paise,customer_price_paise,prep_time_min) VALUES (?,?,?,?,?,?,?)').run(id, l.food_item_id, l.name, l.qty, l.base, l.price, l.prep);
    db.prepare('INSERT INTO payments (order_id,provider,merchant_order_id,amount_paise) VALUES (?,?,?,?)').run(id, config.paymentProvider, code, q.total);
    const mode = getSetting(db, 'delivery_otp_mode') === 'fixed' && getSetting(db, 'fixed_delivery_otp') ? 'fixed' : 'per_order';
    db.prepare('INSERT INTO delivery_verifications (order_id,mode) VALUES (?,?)').run(id, mode);
    logEvent(db, id, 'ORDER_CREATED', { id: customer.id, role: 'customer' }, { total_paise: q.total });
    return { order: db.prepare('SELECT * FROM orders WHERE id=?').get(id) };
  })();
}

// Every successful payment is sent to every active admin's devices: amount, restaurant, order code, dishes and customer name.
// It can show on a locked screen, so never the customer's phone number or address.
function paymentAlert(db, o, p, test) {
  const rest = db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(o.restaurant_id) || 'Restaurant';
  const items = db.prepare('SELECT qty, name FROM order_items WHERE order_id=?').all(o.id).map((i) => `${i.qty}× ${i.name}`).join(', ');
  const late = o.status !== 'PAYMENT_PENDING' ? 'Paid after the order expired: refund started. ' : '';
  for (const id of db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").pluck().all())
    notify(db, id, 'transactional', `${test ? '🧪 Test order' : '🛍️ New order'} · ${PLrs(p.amount_paise)}`, `${late}${o.customer_name || 'A customer'} · ${items.length > 160 ? items.slice(0, 159) + '…' : items} · ${rest}`,
      '/admin/#/orders', o.id, `pay:${p.id}:${id}`, 'admin_payment');
}

export function settlePayment(db, merchantOrderId, outcome, providerTxn, raw) {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM payments WHERE merchant_order_id=?').get(merchantOrderId);
    if (!p) return { error: 'Payment not found.', status: 404 };
    if (p.status !== 'PENDING') return { ok: true, duplicate: true };                       // idempotent
    const next = outcome === 'SUCCESS' ? 'SUCCESS' : outcome === 'EXPIRED' ? 'EXPIRED' : 'FAILED';
    db.prepare('UPDATE payments SET status=?, provider_txn_id=?, raw_response=?, updated_at=? WHERE id=? AND status=\'PENDING\'').run(next, providerTxn ?? null, raw ? JSON.stringify(raw).slice(0, 2000) : null, iso(), p.id);
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(p.order_id);
    if (next === 'SUCCESS') {
      paymentAlert(db, o, p, !!raw?.sandbox);
      if (o.status === 'PAYMENT_PENDING') {
        db.prepare("UPDATE orders SET status='PLACED', updated_at=? WHERE id=?").run(iso(), o.id);
        Coupons.markUsed(db, o.id);
        refreshEta(db, o, 'PLACED');
        logEvent(db, o.id, 'PAYMENT_SUCCESS', null, { provider_txn: providerTxn });
        notify(db, o.customer_id, 'transactional', 'Order placed ✅', `${db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(o.restaurant_id) || 'The restaurant'} got your order: ${dishList(db, o.id)}. Paid ${PLrs(p.amount_paise)}.`, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:PLACED`);
        for (const u of db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(o.restaurant_id))
          notify(db, u, 'transactional', 'New order', `New order ${o.order_code}`, `/restaurant/#/order/${o.id}`, o.id, `new:${o.id}:${u}`, 'restaurant_new');
        noRiderAlert(db, o);
      } else startRefund(db, o, 'Late payment on an expired order');
    } else if (o.status === 'PAYMENT_PENDING') {
      db.prepare('UPDATE orders SET status=?, updated_at=? WHERE id=?').run(next === 'EXPIRED' ? 'EXPIRED' : 'PAYMENT_FAILED', iso(), o.id);
      Coupons.release(db, o.id);                                                             // the use goes back to the pool
      logEvent(db, o.id, next === 'EXPIRED' ? 'PAYMENT_EXPIRED' : 'PAYMENT_FAILED');
    }
    return { ok: true };
  })();
}

export function startRefund(db, o, reason) {
  const p = db.prepare("SELECT * FROM payments WHERE order_id=? AND status='SUCCESS'").get(o.id);
  if (!p || db.prepare('SELECT 1 FROM refunds WHERE payment_id=?').get(p.id)) return;
  db.prepare('INSERT INTO refunds (order_id,payment_id,merchant_refund_id,amount_paise,reason) VALUES (?,?,?,?,?)').run(o.id, p.id, `${o.order_code}-R1`, p.amount_paise, reason);
  logEvent(db, o.id, 'REFUND_REQUESTED', null, { reason });
  const rid = db.prepare('SELECT id FROM refunds WHERE payment_id=?').pluck().get(p.id);
  db.prepare("INSERT INTO refund_events (refund_id,stage,note) VALUES (?,'awaiting_details',?)").run(rid, reason || null);
  notify(db, o.customer_id, 'transactional', 'Refund started', `${o.order_code}: add your UPI ID in the app so we can send your refund.`, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:REFUND_INITIATED`, 'refund');
}
export function settleRefund(db, refundId, ok) {
  return db.transaction(() => {
    const r = db.prepare('SELECT * FROM refunds WHERE id=?').get(refundId);
    if (!r) return { error: 'Refund not found.', status: 404 };
    if (r.status !== 'REFUND_INITIATED') return { ok: true, duplicate: true };
    db.prepare('UPDATE refunds SET status=?, stage=?, updated_at=? WHERE id=?').run(ok ? 'REFUND_COMPLETED' : 'REFUND_FAILED', ok ? 'completed' : 'failed', iso(), r.id);
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(r.order_id);
    logEvent(db, o.id, ok ? 'REFUND_COMPLETED' : 'REFUND_FAILED');
    if (ok) notify(db, o.customer_id, 'transactional', 'Refund completed', `Refund for ${o.order_code} is complete.`, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:REFUND_COMPLETED`);
    return { ok: true };
  })();
}
export function expireStalePayments(db) {
  const cutoff = new Date(Date.now() - Number(getSetting(db, 'payment_timeout_min')) * 60_000).toISOString();
  // PhonePe payments are checked with PhonePe first (services/phonepe.js reconcileDue); only simulated / other ones time out here
  const rows = db.prepare("SELECT p.merchant_order_id FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.status='PENDING' AND o.status='PAYMENT_PENDING' AND p.provider NOT IN ('phonepe','razorpay') AND p.created_at < ?").pluck().all(cutoff);
  // With a live gateway, query its Order Status API here first; sandbox payments simply time out.
  for (const m of rows) settlePayment(db, m, 'EXPIRED');
  return rows.length;
}

// ---------- restaurant actions ----------
let offerHook = () => {}; export const setOfferHook = (fn) => { offerHook = fn; };
const RS = (db, restId, id) => db.prepare('SELECT * FROM orders WHERE id=? AND restaurant_id=?').get(id, restId);
function move(db, id, from, to, extra = '', params = []) {
  return db.prepare(`UPDATE orders SET status=?, updated_at=?${extra} WHERE id=? AND status IN (${from.map(() => '?').join(',')})`).run(to, iso(), ...params, id, ...from).changes === 1;
}
// order updates for the customer, in plain words with the restaurant's name (shown on the phone even with the app closed)
const FRIENDLY = { ACCEPTED: ['Order accepted 👍', '{r} accepted your order and will start cooking now.'], PREPARING: ['Your food is being prepared 🍳', '{r} is cooking your order.'],
  READY: ['Food is packed 📦', 'Your order from {r} is packed. A delivery partner is picking it up.'], RIDER_ASSIGNED: ['Delivery partner assigned', 'A delivery partner is heading to {r} for your order.'],
  PICKED_UP: ['On the way! 🛵', '{p} picked up your order from {r}.{eta}'], DELIVERED: ['Delivered. Enjoy your meal! 😋', 'How was your food from {r}? Tap to rate.'] };
// "2× Chicken Biryani, 1× Coke" (shortened when long), for customer and admin notifications
const dishList = (db, orderId) => { const s = db.prepare('SELECT qty, name FROM order_items WHERE order_id=? ORDER BY id').all(orderId).map((i) => `${i.qty}× ${i.name}`).join(', '); return s.length > 120 ? s.slice(0, 119) + '…' : s; };
export const statusNote = (db, o, key, title, body) => { const f = FRIENDLY[key], r = f && db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(o.restaurant_id);
  // after pickup only: the delivery partner's first name (never a phone number) and the arrival time when the order has one
  const cur = f && db.prepare('SELECT rider_id, eta_at FROM orders WHERE id=?').get(o.id), full = cur?.rider_id && db.prepare('SELECT name FROM users WHERE id=?').pluck().get(cur.rider_id);
  const p = full ? String(full).trim().split(/\s+/)[0] : 'Your delivery partner', m = cur?.eta_at ? Math.round((Date.parse(cur.eta_at) - Date.now()) / 60000) : 0;
  const text = f && f[1].replace('{r}', r || 'the restaurant').replace('{p}', p).replace('{eta}', m > 1 ? ` Arriving in about ${m} min.` : '').replace(/^the /, 'The ');
  return notify(db, o.customer_id, 'transactional', f ? f[0] : title, f ? text : body, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:${key}`); };
export function restaurantStep(db, actor, restId, id, step, body = {}) {
  return db.transaction(() => {
    const o = RS(db, restId, id);
    if (!o) return { error: 'Order not found.', status: 404 };
    const bad = { error: 'This order can no longer be changed that way.', status: 409 };
    if (step === 'accept') {
      if (!move(db, id, ['PLACED'], 'ACCEPTED')) return bad;
      refreshEta(db, o, 'ACCEPTED'); logEvent(db, id, 'RESTAURANT_ACCEPTED', actor); offerHook(db, id); statusNote(db, o, 'ACCEPTED', 'Restaurant accepted', `${o.order_code} was accepted.`);
    } else if (step === 'preparing') {
      if (!move(db, id, ['ACCEPTED'], 'PREPARING')) return bad;
      logEvent(db, id, 'PREPARING_STARTED', actor); statusNote(db, o, 'PREPARING', 'Preparing your food', `${o.order_code} is being prepared.`);
    } else if (step === 'ready') {
      if (!move(db, id, ['ACCEPTED', 'PREPARING'], 'READY')) return bad;
      db.prepare('INSERT OR IGNORE INTO pickup_otps (order_id, otp_hash) VALUES (?,?)').run(id, otpHash(derivedOtp('pickup', o.order_code)));
      refreshEta(db, o, 'READY'); logEvent(db, id, 'FOOD_READY', actor); statusNote(db, o, 'READY', 'Ready for pickup', `${o.order_code} is ready for pickup.`);
    } else if (step === 'reject') {
      const reasons = ['Items unavailable', 'Restaurant too busy', 'Restaurant temporarily closed', 'Technical issue', 'Other'];
      if (!reasons.includes(body.reason)) return { error: 'Please choose a rejection reason.', status: 400 };
      if (!move(db, id, ['PLACED'], 'REJECTED', ', rejection_reason=?, rejection_note=?', [body.reason, body.note ? String(body.note).slice(0, 300) : null])) return bad;
      logEvent(db, id, 'RESTAURANT_REJECTED', actor, { reason: body.reason, note: body.note });
      startRefund(db, o, `Rejected: ${body.reason}`);
      statusNote(db, o, 'REJECTED', 'Order rejected', `${o.order_code} was rejected: ${body.reason}. Your refund has been initiated.`);
      notifyAdmins(db, 'Order rejected', `${o.order_code} rejected by restaurant: ${body.reason}`, o.id, `rej:${o.id}`);
    }
    return { ok: true };
  })();
}

// ---------- rider actions ----------
const riderRow = (db, id) => db.prepare('SELECT r.*, u.active FROM riders r JOIN users u ON u.id=r.user_id WHERE r.user_id=?').get(id);
export function claimOrder(db, riderId, orderId) {
  return db.transaction(() => {
    const r = riderRow(db, riderId);
    // a repeated accept (double tap, or the pop-up after accepting from the list) for an order this rider already holds is a success, not an error
    if (db.prepare("SELECT 1 FROM orders WHERE id=? AND rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP')").get(orderId, riderId)) return { ok: true, already: true };
    if (!r || !r.active || r.verification_status !== 'approved' || !r.is_online) return { error: 'You must be online and approved to accept deliveries.', status: 403 };
    const inA = riderInArea(db, riderId); if (!inA.ok) return { error: inA.message, status: 403, code: inA.code };
    const active = db.prepare("SELECT COUNT(*) FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP')").pluck().get(riderId), sole = soleRider(db);
    const rid0 = db.prepare('SELECT restaurant_id FROM orders WHERE id=?').pluck().get(orderId), near = rid0 ? riderNearRestaurant(db, riderId, rid0) : { ok: true };
    if (!near.ok) return { error: near.message, status: 409, code: near.code };
    if (!sole && active >= Number(getSetting(db, 'max_active_per_rider'))) return { error: 'Finish your current deliveries first.', status: 409 };
    if (!sole && active > 0) { const o0 = db.prepare('SELECT id, restaurant_id, dest_lat, dest_lng FROM orders WHERE id=?').get(orderId);
      if (o0 && !nearActive(db, riderId, o0).near) return { error: `You can add an order only when its restaurant and drop-off are within ${Number(getSetting(db, 'batch_radius_km')) || 2} km of your current delivery. Finish your current delivery first.`, status: 409, code: 'NOT_NEARBY' }; }
    const gone = { error: 'This order is no longer available.', status: 409 };
    const c = db.prepare("UPDATE orders SET rider_id=?, updated_at=? WHERE id=? AND rider_id IS NULL AND status IN ('ACCEPTED','PREPARING','READY')").run(riderId, iso(), orderId);
    if (c.changes !== 1) return gone;
    db.prepare('UPDATE orders SET rider_admin=(SELECT admin_mode FROM riders WHERE user_id=?) WHERE id=?').run(riderId, orderId);      // admin as delivery partner: fee stays with Pakka Local
    try { db.prepare("INSERT INTO rider_assignments (order_id,rider_id,status,responded_at) VALUES (?,?,'ACCEPTED',?) ON CONFLICT(order_id,rider_id) DO UPDATE SET status='ACCEPTED', responded_at=excluded.responded_at").run(orderId, riderId, iso()); }
    catch { throw Object.assign(new Error('race'), { rollback: true }); }
    const pk = pickupPay(db, riderId, orderId, rid0, true);
    if (pk) db.prepare('UPDATE orders SET rider_pickup_m=?, rider_pickup_paise=?, rider_payout_paise=rider_payout_paise+? WHERE id=?').run(pk.m, pk.paise, pk.paise, orderId);
    db.prepare("UPDATE rider_assignments SET pickup_shown_at=NULL WHERE rider_id=? AND status='OFFERED'").run(riderId);      // other offers: measured again, now also from this restaurant
    logEvent(db, orderId, 'RIDER_ACCEPTED', { id: riderId, role: 'rider' }, pk ? { pickup_m: pk.m, pickup_paise: pk.paise } : undefined);
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);      // the rider's name is shown to the customer only after pickup
    statusNote(db, o, 'RIDER_ASSIGNED', 'Delivery partner assigned', `A delivery partner is heading to the restaurant for ${o.order_code}.`);
    return { ok: true };
  })();
}
// "Not now" on an offer: the rider picks a reason (kept with the offer and shown to admin). The Reject button on the phone's
// ringing alert sends no reason; it is recorded as such. Admin is told when a rider keeps turning offers down, and when
// every online rider has turned an order down (so someone can call a partner or offer it again).
export const DISMISS_REASONS = { too_far: 'Too far', low_pay: 'Payout too low', busy: 'Busy with another order', break: 'Taking a break', vehicle: 'Vehicle or fuel problem', weather: 'Bad weather / unsafe', other: 'Other' };
const istDayStart = () => { const IST = 330 * 60_000, d = new Date(Date.now() + IST); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - IST).toISOString(); };
export function offerCounts(db, riderId, since) {
  const q = (st) => db.prepare(`SELECT COUNT(*) FROM rider_assignments WHERE rider_id=? AND responded_at>=? AND ${st}`).pluck().get(riderId, since);
  return { accepted: q("status='ACCEPTED'"), rejected: q('reason IS NOT NULL') };
}
export function dismissOffer(db, riderId, orderId, body = {}) {
  const code = body.reason == null ? null : String(body.reason), note = String(body.note || '').trim().slice(0, 200);
  // Every turn-down needs a reason. A request without one (the Reject button on an older app's ringing alert, or a page that
  // has not reloaded since the update) is not recorded: the offer stays, and the app asks for the reason when opened.
  if (code === null) return { ok: true, recorded: false, need_reason: true };
  if (!DISMISS_REASONS[code]) return { error: 'Choose a reason.', status: 400 };
  if (code === 'other' && note.length < 3) return { error: 'Tell us the reason (a few words).', status: 400 };
  const text = code === 'other' ? `Other: ${note}` : DISMISS_REASONS[code] + (note ? ` (${note})` : '');
  const o = db.prepare('SELECT id, order_code, status, rider_id FROM orders WHERE id=?').get(orderId);
  if (!o) return { error: 'Order not found.', status: 404 };
  if (o.rider_id == null && ['ACCEPTED', 'PREPARING', 'READY'].includes(o.status) && soleRider(db))
    return { error: 'You are the only delivery partner online, so this order cannot be turned down. Please accept it.', status: 409, code: 'ONLY_RIDER' };
  db.prepare(`INSERT INTO rider_assignments (order_id,rider_id,status,responded_at,reason) VALUES (?,?,'DISMISSED',?,?)
    ON CONFLICT(order_id,rider_id) DO UPDATE SET status='DISMISSED', responded_at=excluded.responded_at, reason=excluded.reason WHERE rider_assignments.status<>'ACCEPTED'`).run(orderId, riderId, iso(), text);
  try { offerAlerts(db, riderId, o, text); } catch (e) { console.error('offer alerts:', e.message); }
  return { ok: true };
}
function offerAlerts(db, riderId, o, text) {
  const name = db.prepare('SELECT name FROM users WHERE id=?').pluck().get(riderId) || 'A delivery partner', since = istDayStart(), c = offerCounts(db, riderId, since);
  const from = Number(getSetting(db, 'rider_reject_alert')) || 2;      // from the 2nd turn-down in a day, every one goes to admin
  if (c.rejected >= from)
    notifyAdmins(db, `Review ${name}: turned down ${c.rejected} offers today`, `Accepted ${c.accepted}, turned down ${c.rejected} today. Latest: ${o.order_code} – ${text}. Open Delivery agents → Turn-downs to review.`, o.id, `rejn:${riderId}:${since.slice(0, 10)}:${c.rejected}`);
  // nobody left: every approved, online partner has turned this order down
  if (o.rider_id || !['ACCEPTED', 'PREPARING', 'READY'].includes(o.status)) return;
  const left = db.prepare(`SELECT r.user_id FROM riders r JOIN users u ON u.id=r.user_id WHERE r.verification_status='approved' AND r.is_online=1 AND u.active=1 AND r.last_seen_at>?
    AND NOT EXISTS (SELECT 1 FROM rider_assignments a WHERE a.order_id=? AND a.rider_id=r.user_id AND a.status='DISMISSED')`).pluck().all(new Date(Date.now() - Number(getSetting(db, 'rider_online_ttl_sec')) * 1000).toISOString(), o.id)
    .filter((id) => riderInArea(db, id).ok && riderNearRestaurant(db, id, o.restaurant_id).ok).length;
  if (left > 0) return;
  const why = db.prepare("SELECT u.name, a.reason FROM rider_assignments a JOIN users u ON u.id=a.rider_id WHERE a.order_id=? AND a.status='DISMISSED' AND a.reason IS NOT NULL ORDER BY a.id").all(o.id)
    .map((x) => `${x.name}: ${x.reason}`).join('; ');
  notifyAdmins(db, `No delivery partner for ${o.order_code}`, `Every online partner turned it down${why ? ` (${why.slice(0, 300)})` : ''}. Call a partner, then use “Offer again” on the order.`, o.id, `norider:${o.id}:${Date.now()}`, 'admin_alert', '/admin/#/live');
}
// admin: show the order again to the partners who turned it down (their reasons stay on record)
export function adminReoffer(db, admin, orderId) {
  const o = db.prepare('SELECT id, order_code, status, rider_id FROM orders WHERE id=?').get(orderId);
  if (!o) return { error: 'Order not found.', status: 404 };
  if (o.rider_id || !['ACCEPTED', 'PREPARING', 'READY'].includes(o.status)) return { error: 'This order already has a delivery partner or is finished.', status: 409 };
  const n = db.prepare("UPDATE rider_assignments SET status='EXPIRED' WHERE order_id=? AND status='DISMISSED'").run(orderId).changes;
  logEvent(db, orderId, 'ADMIN_INTERVENTION', admin, { action: 'reoffer', riders: n });
  offerHook(db, orderId, 0);
  return { ok: true, riders: n };
}
// timed suspensions end on their own; the partner can go online again
export function endSuspensions(db) {
  const due = db.prepare("SELECT user_id FROM riders WHERE verification_status='suspended' AND suspended_until IS NOT NULL AND suspended_until<=?").pluck().all(iso());
  for (const id of due) db.transaction(() => {
    db.prepare("UPDATE riders SET verification_status='approved', suspended_until=NULL WHERE user_id=? AND verification_status='suspended'").run(id);
    db.prepare("INSERT INTO rider_verification_history (rider_id,status,action,note,admin_id,fields) VALUES (?, 'approved', 'suspension_ended', 'Suspension period ended', NULL, NULL)").run(id);
    notify(db, id, 'transactional', 'You can deliver again', 'Your suspension has ended. Go online to receive delivery offers.', '/rider/#/jobs', null, `susp-end:${id}:${Date.now()}`);
  })();
  return due.length;
}
export function verifyPickup(db, riderId, orderId, otp) {
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND rider_id=?').get(orderId, riderId);
    if (!o) return { error: 'Order not found.', status: 404 };
    if (o.status !== 'READY') return { error: o.status === 'PICKED_UP' ? 'Already picked up.' : 'The restaurant has not marked this order ready yet.', status: 409 };
    const p = db.prepare('SELECT * FROM pickup_otps WHERE order_id=?').get(orderId);
    if (!p || p.attempts >= 5) return { error: 'Too many wrong attempts. Contact support.', status: 429 };
    if (!/^\d{4}$/.test(String(otp)) || !same(p.otp_hash, otpHash(String(otp)))) {
      db.prepare('UPDATE pickup_otps SET attempts=attempts+1 WHERE order_id=?').run(orderId);
      return { error: 'Incorrect pickup code.', status: 400, commit: true };
    }
    db.prepare('UPDATE pickup_otps SET verified_at=? WHERE order_id=?').run(iso(), orderId);
    if (!move(db, orderId, ['READY'], 'PICKED_UP')) return { error: 'Order state changed.', status: 409 };
    refreshEta(db, o, 'PICKED_UP');
    logEvent(db, orderId, 'PICKUP_OTP_VERIFIED', { id: riderId, role: 'rider' }); logEvent(db, orderId, 'PICKED_UP', { id: riderId, role: 'rider' });
    statusNote(db, o, 'PICKED_UP', 'Order picked up', `${o.order_code} is on its way.`);
    for (const u of db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(o.restaurant_id))
      notify(db, u, 'transactional', 'Order picked up', `${o.order_code} was collected by the delivery partner.`, `/restaurant/#/past`, o.id, `rp:${o.id}:${u}`, 'restaurant_update');
    return { ok: true };
  })();
}
export const deliveryCodeFor = (db, o) => {
  const dv = db.prepare('SELECT mode FROM delivery_verifications WHERE order_id=?').get(o.id);
  return dv?.mode === 'fixed' ? getSetting(db, 'fixed_delivery_otp') : derivedOtp('delivery', o.order_code);
};
export function verifyDelivery(db, riderId, orderId, otp) {
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND rider_id=?').get(orderId, riderId);
    if (!o) return { error: 'Order not found.', status: 404 };
    if (o.status !== 'PICKED_UP') return { error: o.status === 'DELIVERED' ? 'Already delivered.' : 'Pick up the order first.', status: 409 };
    const dv = db.prepare('SELECT * FROM delivery_verifications WHERE order_id=?').get(orderId);
    if (dv.attempts >= 5) return { error: 'Too many wrong attempts. Contact support.', status: 429 };
    const expected = deliveryCodeFor(db, o);
    if (!expected || !/^\d{4,8}$/.test(String(otp)) || !same(otpHash(expected), otpHash(String(otp)))) {
      db.prepare('UPDATE delivery_verifications SET attempts=attempts+1 WHERE order_id=?').run(orderId);
      return { error: 'Incorrect delivery code.', status: 400, commit: true };
    }
    if (!move(db, orderId, ['PICKED_UP'], 'DELIVERED')) return { error: 'Order state changed.', status: 409 };
    db.prepare('UPDATE delivery_verifications SET verified_at=? WHERE order_id=?').run(iso(), orderId);
    // taken in admin mode: no rider earning and nothing to pay out; the whole delivery fee is Pakka Local's (kept in the event)
    if (o.rider_admin && o.rider_payout_paise) { logEvent(db, orderId, 'ADMIN_MODE_DELIVERY', { id: riderId, role: 'rider' }, { rider_fee_kept_paise: o.rider_payout_paise });
      db.prepare('UPDATE orders SET rider_payout_paise=0 WHERE id=?').run(orderId); o.rider_payout_paise = 0; }
    const L = (type, id, kind, amt) => amt && db.prepare('INSERT INTO platform_transactions (account_type,account_id,kind,amount_paise,order_id) VALUES (?,?,?,?,?)').run(type, id, kind, amt, orderId);
    L('restaurant', o.restaurant_id, 'restaurant_payout', o.restaurant_payout_paise);
    L('rider', riderId, 'rider_earning', o.rider_payout_paise);
    L('platform', 0, 'markup', o.markup_paise); L('platform', 0, 'commission', o.commission_paise);
    L('platform', 0, 'delivery_margin', o.delivery_paise - o.rider_payout_paise); L('platform', 0, 'surge', o.surge_paise); L('platform', 0, 'tax_liability', o.tax_paise);
    L('platform', 0, 'coupon', -(o.discount_paise || 0));                                 // coupon discount: paid by Pakka Local
    db.prepare('INSERT INTO rider_earnings (rider_id,order_id,amount_paise) VALUES (?,?,?)').run(riderId, orderId, o.rider_payout_paise);
    db.prepare('INSERT INTO restaurant_commissions (order_id,restaurant_id,base_paise,commission_bps,commission_paise,payout_paise) VALUES (?,?,?,?,?,?)').run(orderId, o.restaurant_id, o.items_base_paise, o.commission_bps, o.commission_paise, o.restaurant_payout_paise);
    logEvent(db, orderId, 'DELIVERY_OTP_VERIFIED', { id: riderId, role: 'rider' }); logEvent(db, orderId, 'DELIVERED', { id: riderId, role: 'rider' });
    statusNote(db, o, 'DELIVERED', 'Delivered', `${o.order_code} was delivered. Enjoy!`);
    return { ok: true };
  })();
}

// ---------- ledger / cashouts ----------
export function balances(db, type, id) {
  const sum = (sql, ...a) => db.prepare(sql).pluck().get(...a) || 0;
  const ledger = sum('SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type=? AND account_id=?', type, id);
  const open = sum("SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND account_id=? AND status IN ('PENDING','APPROVED')", type, id);
  const paid = sum("SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND account_id=? AND status='PAID'", type, id);
  const earned = sum("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type=? AND account_id=? AND amount_paise>0", type, id);
  return { earned, available: ledger - open, pending: open, paid };
}
export function requestCashout(db, type, accountId, userId, b) {
  const amount = Number(b.amount_paise);
  if (!Number.isInteger(amount) || amount < 100) return { error: 'Enter a valid amount (minimum ₹1).', status: 400 };
  const method = String(b.payout_method || '').slice(0, 20), ben = String(b.beneficiary || '').trim().slice(0, 120);
  if (!getSetting(db, 'payout_methods').split(',').includes(method) || ben.length < 5) return { error: 'Choose a payout method and enter beneficiary details.', status: 400 };
  return db.transaction(() => {
    if (balances(db, type, accountId).available < amount) return { error: 'Amount exceeds your available balance.', status: 400 };
    try { const id = db.prepare('INSERT INTO cashout_requests (account_type,account_id,requested_by,amount_paise,payout_method,beneficiary) VALUES (?,?,?,?,?,?)').run(type, accountId, userId, amount, method, ben).lastInsertRowid;
      const who = type === 'restaurant' ? db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(accountId) : db.prepare('SELECT name FROM users WHERE id=?').pluck().get(accountId);
      adminNews(db, `cash:${id}`, `Payout request · ${PLrs(amount)}`, `${who || (type === 'restaurant' ? 'A restaurant' : 'A delivery partner')} asked for ${PLrs(amount)} by ${method.toUpperCase()}.`, '/admin/#/cashouts');
      return { ok: true, id }; }
    catch { return { error: 'You already have an open cashout request.', status: 409 }; }
  })();
}
export function adminCashout(db, admin, id, action, b = {}) {
  return db.transaction(() => {
    const c = db.prepare('SELECT * FROM cashout_requests WHERE id=?').get(id);
    if (!c) return { error: 'Request not found.', status: 404 };
    const upd = (from, to, extra = '', p = []) => db.prepare(`UPDATE cashout_requests SET status=?, decided_by=?, decided_at=?${extra} WHERE id=? AND status IN (${from.map(() => '?').join(',')})`).run(to, admin.id, iso(), ...p, id, ...from).changes === 1;
    if (action === 'approve') return upd(['PENDING'], 'APPROVED') ? { ok: true } : { error: 'Request is not pending.', status: 409 };
    if (action === 'reject') { if (!b.reason) return { error: 'Enter a rejection reason.', status: 400 }; return upd(['PENDING', 'APPROVED'], 'REJECTED', ', reject_reason=?', [String(b.reason).slice(0, 200)]) ? { ok: true } : { error: 'Request already closed.', status: 409 }; }
    if (action === 'pay') {
      const ref = String(b.txn_reference || '').trim();
      if (ref.length < 4) return { error: 'Enter the transaction reference.', status: 400 };
      const files = checkProofs(proofList(b));      // all checked before anything is saved
      const amount = c.amount_paise;
      if (!upd(['PENDING', 'APPROVED'], 'PAID')) return { error: 'Request already closed.', status: 409 };
      const names = storeProofs(db, id, files, admin.id);
      db.prepare('INSERT INTO cashout_proofs (cashout_id,txn_reference,proof_path,amount_paise,paid_at,uploaded_by) VALUES (?,?,?,?,?,?)').run(id, ref, names[0], amount, iso(), admin.id);
      db.prepare('INSERT INTO platform_transactions (account_type,account_id,kind,amount_paise,ref_id,note) VALUES (?,?,?,?,?,?)').run(c.account_type, c.account_id, 'cashout_paid', -amount, id, ref);
      db.prepare(c.account_type === 'restaurant' ? 'INSERT INTO restaurant_payouts (restaurant_id,cashout_id,amount_paise,paid_at) VALUES (?,?,?,?)' : 'INSERT INTO rider_payouts (rider_id,cashout_id,amount_paise,paid_at) VALUES (?,?,?,?)').run(c.account_id, id, amount, iso());
      return { ok: true };
    }
    return { error: 'Unknown action.', status: 400 };
  })();
}

// ---------- automatic cancel: nobody took the order in time ----------
// Same steps as an admin cancel (status, refund, messages to customer and restaurant), recorded as the system.
const AUTO_WHY = { restaurant: 'the restaurant did not accept it within {m} minutes', rider: 'no delivery partner accepted it within {m} minutes' };
export function autoCancelStale(db, now = Date.now()) {
  const m = Number(getSetting(db, 'auto_cancel_min'));
  if (!(m > 0)) return 0;
  const cutoff = new Date(now - m * 60_000).toISOString();
  const evAt = (types) => `(SELECT MIN(created_at) FROM order_events e WHERE e.order_id=o.id AND e.event_type IN (${types}))`;
  const due = [
    ...db.prepare(`SELECT o.id, 'restaurant' AS who FROM orders o WHERE o.status='PLACED' AND COALESCE(${evAt("'PAYMENT_SUCCESS'")}, o.created_at) < ?`).all(cutoff),
    ...db.prepare(`SELECT o.id, 'rider' AS who FROM orders o WHERE o.status IN ('ACCEPTED','PREPARING','READY') AND o.rider_id IS NULL
        AND COALESCE(${evAt("'RESTAURANT_ACCEPTED','ACCEPTED'")}, o.updated_at) < ?`).all(cutoff)];
  let n = 0;
  for (const d of due) {
    const done = db.transaction(() => {
      const o = db.prepare('SELECT * FROM orders WHERE id=?').get(d.id);
      if (!o || (d.who === 'rider' && o.rider_id)) return false;
      const why = AUTO_WHY[d.who].replace('{m}', m);
      if (!move(db, o.id, d.who === 'restaurant' ? ['PLACED'] : ['ACCEPTED', 'PREPARING', 'READY'], 'CANCELLED', ', rejection_reason=?', [`Cancelled automatically: ${why}`])) return false;
      logEvent(db, o.id, 'AUTO_CANCELLED', null, { reason: d.who === 'restaurant' ? 'restaurant_timeout' : 'no_rider_timeout', minutes: m, was: o.status });
      db.prepare("UPDATE rider_assignments SET status='EXPIRED', responded_at=? WHERE order_id=? AND status='OFFERED'").run(iso(), o.id);
      startRefund(db, o, `Cancelled automatically: ${why}`);
      notify(db, o.customer_id, 'transactional', 'Order cancelled', `${o.order_code} was cancelled because ${why}. Your refund has been started.`, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:CANCELLED`);
      for (const u of db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(o.restaurant_id))
        notify(db, u, 'transactional', 'Order cancelled', `${o.order_code} was cancelled automatically: ${why}.`, `/restaurant/#/order/${o.id}`, o.id, `cx:${o.id}:r${u}`);
      return true;
    })();
    if (done) n++;
  }
  return n;
}

// ---------- admin intervention ----------
export function adminCancel(db, admin, orderId, reason) {
  reason = String(reason || '').trim().slice(0, 300);
  if (reason.length < 3) return { error: 'Enter a reason for cancelling.', status: 400 };
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    if (!o) return { error: 'Order not found.', status: 404 };
    if (!move(db, orderId, ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'], 'CANCELLED', ', rejection_reason=?', [`Cancelled by Pakka Local: ${reason}`])) return { error: 'This order can no longer be cancelled.', status: 409 };
    logEvent(db, orderId, 'ADMIN_CANCELLED', admin, { reason, was: o.status, rider_id: o.rider_id });
    logEvent(db, orderId, 'ADMIN_INTERVENTION', admin, { action: 'cancel', reason });
    startRefund(db, o, `Cancelled by admin: ${reason}`);
    notify(db, o.customer_id, 'transactional', 'Order cancelled', `${o.order_code} was cancelled. Your refund has been initiated.`, `/user/orders/${o.order_code}`, o.id, `st:${o.id}:CANCELLED`);
    for (const u of db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(o.restaurant_id)) notify(db, u, 'transactional', 'Order cancelled', `${o.order_code} was cancelled by Pakka Local.`, `/restaurant/#/order/${o.id}`, o.id, `cx:${o.id}:${u}`);
    if (o.rider_id) notify(db, o.rider_id, 'transactional', 'Delivery cancelled', `${o.order_code} was cancelled. No action needed.`, '/rider/#/jobs', o.id, `cx:${o.id}:${o.rider_id}`);
    return { ok: true };
  })();
}
// ---------- admin: mark as delivered (rare: the food reached the customer but the app could not record it, e.g. delivered offline) ----------
// Owner, 22 Dec: for running orders, and for cancelled orders whose refund is not yet paid or given as a coupon (the refund
// is then closed). The restaurant is paid as for any delivery; the whole delivery fee stays with Pakka Local (no partner
// earning). The admin enters their password twice (two separate requests, checked on the server; see routes/admin.js).
export const MARK_RUNNING = ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'];
const MARK_REFUND_OPEN = ['awaiting_details', 'requested', 'failed', 'rejected'];
function markCheck(db, o) {
  if (!o) return { error: 'Order not found.', status: 404 };
  if (o.status === 'DELIVERED') return { error: 'This order is already delivered.', status: 409 };
  if (!MARK_RUNNING.includes(o.status) && o.status !== 'CANCELLED') return { error: 'Only a running or cancelled order can be marked as delivered.', status: 409 };
  if (!db.prepare("SELECT 1 FROM payments WHERE order_id=? AND status='SUCCESS'").get(o.id)) return { error: 'This order was never paid.', status: 409 };
  const f = db.prepare('SELECT * FROM refunds WHERE order_id=?').get(o.id);
  if (f && !f.closed_at) {
    if (f.coupon_id) return { error: 'A coupon was already given instead of the refund for this order.', status: 409 };
    if (f.stage === 'completed' || f.utr) return { error: 'The refund for this order is already paid.', status: 409 };
    if (f.stage === 'approved') return { error: 'The refund is approved for payment. Mark the refund payment failed first.', status: 409 };
    if (!MARK_REFUND_OPEN.includes(f.stage)) return { error: 'The refund for this order is being processed.', status: 409 };
  }
  return { ok: true, refund: f && !f.closed_at ? f : null };
}
// What will happen (shown to the admin between the two passwords); changes nothing.
export function markDeliveredPreview(db, orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId), c = markCheck(db, o);
  if (c.error) return c;
  const rider = o.rider_id ? db.prepare('SELECT name FROM users WHERE id=?').pluck().get(o.rider_id) : null;
  return { ok: true, preview: { order_code: o.order_code, was: o.status, total_paise: o.total_paise, restaurant_payout_paise: o.restaurant_payout_paise,
    delivery_fee_kept_paise: o.delivery_paise, rider_name: rider, refund_closed_paise: c.refund ? c.refund.amount_paise : 0 } };
}
export function adminMarkDelivered(db, admin, orderId, reason) {
  reason = String(reason || '').trim().slice(0, 300);
  if (reason.length < 5) return { error: 'Write why this order is being marked delivered (at least 5 letters).', status: 400 };
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId), c = markCheck(db, o);
    if (c.error) return c;
    const now = iso(), fee = o.rider_payout_paise;
    if (!move(db, orderId, [o.status], 'DELIVERED', ', rider_payout_paise=0, rejection_reason=NULL')) return { error: 'Order state changed.', status: 409 };
    const L = (type, id, kind, amt) => amt && db.prepare('INSERT INTO platform_transactions (account_type,account_id,kind,amount_paise,order_id) VALUES (?,?,?,?,?)').run(type, id, kind, amt, orderId);
    L('restaurant', o.restaurant_id, 'restaurant_payout', o.restaurant_payout_paise);
    L('platform', 0, 'markup', o.markup_paise); L('platform', 0, 'commission', o.commission_paise);
    L('platform', 0, 'delivery_margin', o.delivery_paise); L('platform', 0, 'surge', o.surge_paise); L('platform', 0, 'tax_liability', o.tax_paise);
    L('platform', 0, 'coupon', -(o.discount_paise || 0));
    db.prepare('INSERT INTO restaurant_commissions (order_id,restaurant_id,base_paise,commission_bps,commission_paise,payout_paise) VALUES (?,?,?,?,?,?)').run(orderId, o.restaurant_id, o.items_base_paise, o.commission_bps, o.commission_paise, o.restaurant_payout_paise);
    if (c.refund) {
      db.prepare("UPDATE refunds SET stage='rejected', status='REFUND_FAILED', closed_at=?, admin_note=?, reviewed_by=?, updated_at=? WHERE id=?").run(now, `Order marked delivered: ${reason}`, admin.id, now, c.refund.id);
      db.prepare("INSERT INTO refund_events (refund_id,stage,actor_user_id,note) VALUES (?,'rejected',?,?)").run(c.refund.id, admin.id, `Closed: order marked delivered (${reason})`);
    }
    logEvent(db, orderId, 'ADMIN_INTERVENTION', admin, { action: 'mark_delivered', reason });
    logEvent(db, orderId, 'ADMIN_MARKED_DELIVERED', admin, { reason, was: o.status, rider_id: o.rider_id || null, rider_fee_kept_paise: fee, refund_closed_paise: c.refund ? c.refund.amount_paise : 0 });
    logEvent(db, orderId, 'DELIVERED', admin);
    statusNote(db, o, 'DELIVERED', 'Delivered', `${o.order_code} was delivered. Enjoy!`);
    if (c.refund) notify(db, o.customer_id, 'transactional', 'Order delivered', `${o.order_code} reached you, so it is marked delivered and the refund is closed. Questions? Write to us from the order page.`, `/user/orders/${o.order_code}`, o.id, `md:${o.id}:refund`, 'refund');
    for (const u of db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(o.restaurant_id))
      notify(db, u, 'transactional', 'Order delivered', `${o.order_code} was marked delivered by Pakka Local.`, '/restaurant/#/past', o.id, `md:${o.id}:${u}`, 'restaurant_update');
    if (o.rider_id) notify(db, o.rider_id, 'transactional', 'Order closed', `${o.order_code} was marked delivered by Pakka Local. No action needed.`, '/rider/#/jobs', o.id, `md:${o.id}:${o.rider_id}`);
    return { ok: true, refund_closed_paise: c.refund ? c.refund.amount_paise : 0 };
  })();
}
export function adminUnassign(db, admin, orderId, note) {
  note = String(note || '').trim().slice(0, 300);
  if (note.length < 3) return { error: 'Enter a reason for taking this delivery off the rider.', status: 400 };
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    if (!o || !o.rider_id) return { error: 'No rider is assigned to this order.', status: 409 };
    if (!['ACCEPTED', 'PREPARING', 'READY'].includes(o.status)) return { error: 'The rider has already picked this up. Cancel the order instead.', status: 409 };
    db.prepare("UPDATE rider_assignments SET status='DISMISSED', responded_at=? WHERE order_id=? AND rider_id=? AND status='ACCEPTED'").run(iso(), orderId, o.rider_id);
    db.prepare('UPDATE orders SET rider_id=NULL, rider_payout_paise=rider_payout_paise-rider_pickup_paise, rider_pickup_paise=0, rider_pickup_m=NULL, updated_at=? WHERE id=? AND rider_id=?').run(iso(), orderId, o.rider_id);      // the next partner gets their own pickup pay
    logEvent(db, orderId, 'ADMIN_INTERVENTION', admin, { action: 'unassign_rider', rider_id: o.rider_id, note: note || null });
    notify(db, o.rider_id, 'transactional', 'Delivery reassigned', `${o.order_code} was taken off you by Pakka Local.`, '/rider/#/jobs', o.id, `un:${o.id}:${o.rider_id}:${Date.now()}`);
    offerHook(db, orderId, o.rider_id);                          // offer to other riders again (not the one removed)
    return { ok: true };
  })();
}
