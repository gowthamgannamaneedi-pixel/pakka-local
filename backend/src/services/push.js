import crypto from 'node:crypto';
import webpush from 'web-push';
import { config } from '../config.js';
import { iso, getSetting, nearActive, riderInArea, riderNearRestaurant } from './core.js';
import { placePeople } from './placeReport.js';
import { loadFcm, fcmEnabled, sendFcm } from './fcm.js';

// ---- sender abstraction: Web Push today; FCM / desktop adapters can implement the same (subscription, payload) interface ----
// Each device has a channel: 'webpush' (browsers / installed web app) or 'fcm' (Pakka Rider Android app).
let web = null, override = null;
// Admin order alerts are sent again to a phone that has not said it received them (seen_at): seconds after the order was paid.
// Android can hold a message back while the phone sleeps. A repeat lives 60 s only, so a device that is switched off does not
// get a pile of them later (the first one waits there up to a day).
const ADMIN_KINDS = ['admin_payment', 'admin_alert'];
export const ADMIN_AGAIN_SEC = [15, 45, 90, 180, 360, 600, 900];
const isAgain = (r) => r.repeats > 0 && ADMIN_KINDS.includes(r.kind);
if (config.vapid.publicKey && config.vapid.privateKey) {
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  web = (sub, payload) => webpush.sendNotification({ endpoint: sub.endpoint, keys: JSON.parse(sub.keys_json) }, payload, { TTL: isAgain(sub) ? 60 : ADMIN_KINDS.includes(sub.kind) ? 86400 : 3600, urgency: 'high', timeout: 10_000 });
}
loadFcm(config.fcmFile);
export const pushEnabled = () => !!(override || web || fcmEnabled());
export const webPushEnabled = () => !!(override || web);
export const setPushSender = (fn) => { override = fn; };
const sender = (sub, payload) => {
  if (override) return override(sub, payload);
  if (sub.channel === 'fcm') { if (!fcmEnabled()) { const e = new Error('fcm off'); e.statusCode = 503; throw e; } return sendFcm(sub, payload); }
  if (!web) { const e = new Error('webpush off'); e.statusCode = 503; throw e; } return web(sub, payload);
};
// A push service that never answers must not stop every later notification (the sender runs one batch at a time):
// each send gets a time limit and is retried later like any network error.
const withLimit = (p) => { let t; const ms = Number(process.env.PUSH_SEND_TIMEOUT_MS) || 15_000;
  return Promise.race([Promise.resolve(p), new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error('push send timed out'), { statusCode: 0 })), ms); })]).finally(() => clearTimeout(t)); };
export const clickToken = (nid) => crypto.createHmac('sha256', config.jwtSecret).update(`click:${nid}`).digest('hex').slice(0, 24);
export const verifyClick = (nid, t) => typeof t === 'string' && t.length === 24 && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(clickToken(nid)));

// A queued push is stale if the thing it announces no longer needs action.
function stale(db, n) {
  if (!n.order_id) return false;
  const o = db.prepare('SELECT status, rider_id FROM orders WHERE id=?').get(n.order_id);
  if (!o) return true;
  if (n.kind === 'rider_offer') return !!o.rider_id || !['ACCEPTED', 'PREPARING', 'READY'].includes(o.status) || Date.now() - Date.parse(n.created_at) > Number(getSetting(db, 'offer_expiry_min')) * 60_000;   // offers expire
  if (n.kind === 'restaurant_new') return o.status !== 'PLACED'      // only while it still needs action, and only for a login still linked to THAT restaurant
    || !db.prepare('SELECT 1 FROM restaurant_users ru JOIN orders x ON x.restaurant_id=ru.restaurant_id WHERE ru.user_id=? AND x.id=?').get(n.user_id, n.order_id);
  return false;
}
const payloadFor = (db, n, did) => JSON.stringify({ title: n.title, body: n.body, url: n.deep_link || '/', tag: n.kind === 'admin_feed' && n.order_id ? `feed:${n.order_id}` : n.event_id, nid: n.id, did, t: clickToken(n.id), kind: n.kind,
  urgent: n.kind === 'rider_offer' || n.kind === 'restaurant_new' || n.kind === 'admin_payment' || n.kind === 'admin_alert', again: isAgain(n) || undefined, click: `${config.publicApiUrl}/api/push/click` });      // no photo in notifications (owner, 28 Dec); an offer's photo shows only in the banner inside the app

// Alerts someone must act on at once. They go first, and have their own fast pass (urgentOnly) so a customer message
// batch or a device that does not answer never holds them up.
const URGENT = "('admin_payment','admin_alert','restaurant_new','rider_offer')";
const PARALLEL = 12;      // devices sent to at the same time
// Each admin phone or computer that has not received an order alert yet gets it again at ADMIN_AGAIN_SEC, until it says "received"
// or the admin has opened or read it (on any device).
function resendAdmin(db) {
  const now = Date.now(), again = db.prepare("UPDATE push_deliveries SET status='pending', repeats=repeats+1, next_attempt_at=NULL WHERE id=? AND status='sent' AND repeats=? AND seen_at IS NULL");
  for (const d of db.prepare(`SELECT d.id, d.repeats, n.created_at FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id JOIN push_subscriptions s ON s.id=d.subscription_id
      WHERE d.id>(SELECT COALESCE(MAX(id),0)-5000 FROM push_deliveries) AND d.status='sent' AND d.seen_at IS NULL AND d.repeats<? AND s.channel='webpush'
      AND n.kind IN ('admin_payment','admin_alert') AND n.created_at>=? AND n.clicked_at IS NULL AND n.read_at IS NULL`).all(ADMIN_AGAIN_SEC.length, new Date(now - 20 * 60_000).toISOString()))
    if (now - Date.parse(d.created_at) >= ADMIN_AGAIN_SEC[d.repeats] * 1000) again.run(d.id, d.repeats);
}
// Fan out new notifications to each registered device, then send due deliveries (batched, with retry + cleanup).
export async function dispatchPush(db, { urgentOnly = false } = {}) {
  if (!pushEnabled()) return { sent: 0 };
  db.transaction(() => {
    for (const n of db.prepare(`SELECT * FROM notifications WHERE push_state='pending' ${urgentOnly ? `AND kind IN ${URGENT}` : ''} ORDER BY kind IN ${URGENT} DESC, id LIMIT 300`).all()) {
      let state = 'done';
      if (stale(db, n)) state = 'skipped';
      else if (!db.prepare('SELECT 1 FROM users WHERE id=? AND active=1').get(n.user_id)) state = 'skipped';      // deactivated accounts get nothing
      else if (n.kind === 'promo' && !db.prepare("SELECT 1 FROM users u LEFT JOIN customers c ON c.user_id=u.id WHERE u.id=? AND u.active=1 AND (u.role!='customer' OR c.promo_opt_in=1)").get(n.user_id)) state = 'skipped';
      else for (const s of db.prepare('SELECT id FROM push_subscriptions WHERE user_id=?').pluck().all(n.user_id))
        db.prepare('INSERT OR IGNORE INTO push_deliveries (notification_id, subscription_id) VALUES (?,?)').run(n.id, s);
      db.prepare('UPDATE notifications SET push_state=? WHERE id=?').run(state, n.id);
    }
  })();
  // New order still waiting: ring the restaurant's browser again (same notification, re-alerting) every restaurant_repeat_sec,
  // up to restaurant_repeat_alerts times, until someone accepts or rejects it (stale() then skips it). The Restaurant app
  // (fcm) rings on its own until accepted, so only browser devices are repeated.
  const reps = Number(getSetting(db, 'restaurant_repeat_alerts')) || 0, every = Math.max(30, Number(getSetting(db, 'restaurant_repeat_sec')) || 60);
  if (reps > 0 && !urgentOnly) db.prepare(`UPDATE push_deliveries SET status='pending', repeats=repeats+1, attempts=0, next_attempt_at=NULL, last_error=NULL
      WHERE status='sent' AND repeats<? AND sent_at<=? AND subscription_id IN (SELECT id FROM push_subscriptions WHERE channel='webpush')
      AND notification_id IN (SELECT n.id FROM notifications n JOIN orders o ON o.id=n.order_id WHERE n.kind='restaurant_new' AND o.status='PLACED')`)
    .run(reps, new Date(Date.now() - every * 1000).toISOString());
  resendAdmin(db);
  const due = db.prepare(`SELECT d.id AS did, d.repeats, d.attempts, d.subscription_id, s.endpoint, s.keys_json, s.channel, n.* FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id
    LEFT JOIN push_subscriptions s ON s.id=d.subscription_id WHERE d.status='pending' AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=?) ${urgentOnly ? `AND n.kind IN ${URGENT}` : ''} ORDER BY n.kind IN ${URGENT} DESC, d.id LIMIT 100`).all(iso());
  let sent = 0;
  // Several app processes may share this database (Hostinger runs one per hostname, e.g. with and without www).
  // Each delivery is claimed with a short lease first, so exactly one process sends it; a crash mid-send only delays it.
  const claim = db.prepare('UPDATE push_deliveries SET next_attempt_at=? WHERE id=? AND status=\'pending\' AND (next_attempt_at IS NULL OR next_attempt_at<=?)');
  const one = async (r) => {
    const now = iso();
    if (claim.run(new Date(Date.now() + 60_000).toISOString(), r.did, now).changes !== 1) return;      // another process has it
    const set = (status, extra = {}) => db.prepare(`UPDATE push_deliveries SET status=?, attempts=attempts+?, last_error=?, next_attempt_at=?, sent_at=${isAgain(r) ? 'COALESCE(sent_at, ?)' : '?'} WHERE id=?`)
      .run(status, extra.attempt ? 1 : 0, extra.err ?? null, extra.next ?? null, status === 'sent' ? iso() : null, r.did);
    if (!r.endpoint) { set('gone'); return; }
    if (stale(db, r)) { set('skipped', { err: 'stale' }); return; }
    try { await withLimit(sender(r, payloadFor(db, r.repeats && !isAgain(r) ? { ...r, title: 'New order waiting', body: `${r.body} is still waiting. Tap to accept.` } : r, r.did))); set('sent', { attempt: true }); sent++; }
    catch (e) {
      const code = e.statusCode || 0;
      // Apple and Google say why in the body ({"reason":"BadJwtToken"}): kept with the code so the admin page can show it
      const why = (() => { try { return JSON.parse(e.body).reason || ''; } catch { return String(e.body || '').replace(/\s+/g, ' ').slice(0, 40); } })(), errTxt = code ? `${code}${why ? ' ' + why : ''}` : '';
      if (code === 404 || code === 410) { db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(r.subscription_id); set('gone', { attempt: true, err: String(code) }); }
      else if (isAgain(r)) set('sent', { attempt: true, err: String(errTxt || 'network').slice(0, 80) });      // the first one did go out; the next repeat tries again
      else if (r.attempts + 1 >= 4) set('failed', { attempt: true, err: String(errTxt || e.message).slice(0, 80) });
      else set('pending', { attempt: true, err: String(errTxt || 'network').slice(0, 80), next: new Date(Date.now() + 5000 * 2 ** r.attempts).toISOString() });
    }
  };
  // several devices at once; messages to the same device stay in order
  const byDevice = new Map();
  for (const r of due) { const k = r.subscription_id ?? `x${r.did}`; if (!byDevice.has(k)) byDevice.set(k, []); byDevice.get(k).push(r); }
  const queue = [...byDevice.values()];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => { for (let g; (g = queue.shift());) for (const r of g) await one(r); }));
  return { sent };
}

// ---- campaigns (promotional broadcasts, Web Push only) ----
const IST = 330 * 60_000;
export const istDayStart = () => new Date(Math.floor((Date.now() + IST) / 864e5) * 864e5 - IST).toISOString();
export function audienceUsers(db, type, param) {
  const cust = "SELECT u.id FROM users u JOIN customers c ON c.user_id=u.id WHERE u.role='customer' AND u.active=1 AND c.promo_opt_in=1";
  const days = (d) => new Date(Date.now() - Math.max(1, Math.min(365, Number(d) || 7)) * 864e5).toISOString();
  switch (type) {
    case 'all_customers': return db.prepare(cust).pluck().all();
    case 'location': { const at = new Set(placePeople(db, param)); return db.prepare(cust).pluck().all().filter((id) => at.has(id)); }      // ordered there, or saved it as an address
    // started an order in the last N days, did not pay, and has not ordered since
    case 'unpaid': return db.prepare(`${cust} AND u.id IN (SELECT x.customer_id FROM orders x WHERE x.status IN ('PAYMENT_FAILED','EXPIRED') AND x.created_at>=?
      AND NOT EXISTS (SELECT 1 FROM orders y WHERE y.customer_id=x.customer_id AND y.id>x.id AND y.status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED')))`).pluck().all(days(param));
    case 'never_ordered': return db.prepare(`${cust} AND u.id NOT IN (SELECT customer_id FROM orders WHERE status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED'))`).pluck().all();
    case 'ordered_recent': return db.prepare(`${cust} AND u.id IN (SELECT customer_id FROM orders WHERE status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED') AND created_at>=?)`).pluck().all(days(param));
    case 'inactive': return db.prepare(`${cust} AND u.id NOT IN (SELECT customer_id FROM orders WHERE created_at>=?)`).pluck().all(days(param));
    case 'riders': return db.prepare("SELECT id FROM users WHERE role='rider' AND active=1").pluck().all();
    case 'restaurants': return db.prepare("SELECT id FROM users WHERE role='restaurant' AND active=1").pluck().all();
    case 'user': return db.prepare("SELECT id FROM users WHERE phone=? AND active=1").pluck().all(String(param || ''));
    default: return [];
  }
}
export function processCampaigns(db) {
  const cap = Number(getSetting(db, 'promo_daily_cap'));
  for (const c of db.prepare("SELECT * FROM campaigns WHERE status='scheduled' AND scheduled_at<=? ORDER BY id LIMIT 3").all(iso())) {
    db.transaction(() => {
      if (!db.prepare("UPDATE campaigns SET status='sending' WHERE id=? AND status='scheduled'").run(c.id).changes) return;   // cancelled meanwhile
      let targeted = 0, capped = 0; const dayStart = istDayStart();
      for (const uid of audienceUsers(db, c.audience_type, c.audience_param)) {
        if (db.prepare("SELECT COUNT(*) FROM notifications WHERE user_id=? AND kind='promo' AND created_at>=?").pluck().get(uid, dayStart) >= cap) { capped++; continue; }
        db.prepare("INSERT OR IGNORE INTO notifications (event_id,user_id,category,title,body,deep_link,kind,campaign_id) VALUES (?,?,'promotional',?,?,?,'promo',?)")
          .run(`promo:${c.id}:${uid}`, uid, c.title, c.body, c.deep_link, c.id); targeted++;
      }
      db.prepare('UPDATE campaigns SET targeted=?, capped=? WHERE id=?').run(targeted, capped, c.id);
    })();
  }
  for (const c of db.prepare("SELECT id FROM campaigns WHERE status='sending'").all())     // finished when nothing is queued any more
    if (!db.prepare("SELECT 1 FROM notifications n WHERE n.campaign_id=? AND (n.push_state='pending' OR EXISTS (SELECT 1 FROM push_deliveries d WHERE d.notification_id=n.id AND d.status='pending'))").get(c.id))
      db.prepare("UPDATE campaigns SET status='completed', completed_at=? WHERE id=?").run(iso(), c.id);
}
export const campaignStats = (db, id) => ({
  sent: db.prepare("SELECT COUNT(*) FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id WHERE n.campaign_id=? AND d.status='sent'").pluck().get(id),
  failed: db.prepare("SELECT COUNT(*) FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id WHERE n.campaign_id=? AND d.status IN ('failed','gone')").pluck().get(id),
  clicked: db.prepare('SELECT COUNT(*) FROM notifications WHERE campaign_id=? AND clicked_at IS NOT NULL').pluck().get(id) });

export function offerRiders(db, orderId, exceptRider = 0) {
  const gen = db.prepare("SELECT COUNT(*) FROM order_events WHERE order_id=? AND event_type='ADMIN_INTERVENTION'").pluck().get(orderId);   // new generation after a reassignment
  const ttl = new Date(Date.now() - Number(getSetting(db, 'rider_online_ttl_sec')) * 1000).toISOString();
  const o = db.prepare('SELECT id, restaurant_id, dest_lat, dest_lng FROM orders WHERE id=?').get(orderId), cap = Number(getSetting(db, 'max_active_per_rider'));
  for (const id of db.prepare("SELECT r.user_id FROM riders r JOIN users u ON u.id=r.user_id WHERE u.active=1 AND r.verification_status='approved' AND r.is_online=1 AND r.last_seen_at>? AND r.user_id!=?").pluck().all(ttl, exceptRider)) {
    // a rider already carrying deliveries is only alerted for an order on their way, and not at all when they are full
    if (o && db.prepare("SELECT COUNT(*) FROM orders WHERE rider_id=? AND status IN ('ACCEPTED','PREPARING','READY','PICKED_UP')").pluck().get(id) >= cap) continue;
    if (o && !nearActive(db, id, o).near) continue;
    if (!riderInArea(db, id).ok) continue;      // only partners inside the delivery area
    if (o && !riderNearRestaurant(db, id, o.restaurant_id).ok) continue;      // only partners within rider_offer_radius_km of the restaurant
    db.prepare("INSERT OR IGNORE INTO notifications (event_id,user_id,category,title,body,deep_link,order_id,kind) VALUES (?,?,'transactional','New delivery offer','A delivery is available. Open the app to view details.',?,?,'rider_offer')").run(`offer:${orderId}:${id}:${gen}`, id, `/rider/#/job/${orderId}`, orderId);
  }
}
import { setOfferHook } from './core.js';
setOfferHook(offerRiders);
