import { Router } from 'express';
import { config } from '../config.js';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { authenticate, requireRole, audit, requireFreshAuth } from '../auth.js';
import { adminView, decide, revealPayout, missing, DOC_LABEL, ID_TYPES, turndownReview, markReviewed } from '../services/riderApplication.js';
import * as Locs from '../services/locations.js';
import * as Pricing from '../services/distancePricing.js';
import * as Routing from '../services/routing.js';
import { fcmEnabled } from '../services/fcm.js';
import { dishPhotos, slugOf } from '../services/dishPhotos.js';
import { autoStatus } from '../services/daily.js';
import { cleanupPreview, runCleanup, purgeTestData, freshStart } from '../services/cleanup.js';
import { backupDb } from '../db/index.js';
import { config as appConfig } from '../config.js';
import { liveBoard, findAll, summary, ordersCsv, allTimeMoney } from '../services/adminInsights.js';
import { placeRanking, placeDetail, placePeople } from '../services/placeReport.js';
import { lostCustomers, restaurantSpeed, partnerReport, searchReport, daySummary, SUMMARY_TIMES } from '../services/growthReports.js';
import { perKmRate, allSettings, setSetting, SETTING_KEYS, adminCashout, balances, settleRefund, eligibleRiderCount, getSetting, iso, adminCancel, adminUnassign, adminReoffer, adminMarkDelivered, markDeliveredPreview, serviceArea, straightM } from '../services/core.js';
import { send, parse, wrap, wrapA, money } from './util.js';
import { importMenu } from '../services/menuImport.js';
import { sendMail, mailReady } from '../emailProviders.js';
import { getOtpProvider } from '../otpProviders.js';
import crypto from 'node:crypto';
import { newSecret, encrypt, decrypt, verifyTotp, otpauthUri } from '../totp.js';
import { audienceUsers, campaignStats, processCampaigns, pushEnabled } from '../services/push.js';
import { saveUpload, addCashoutProofs } from '../services/core.js';
import { USERNAME_RE } from './auth.js';
import { mountMenu, ADDR, saveAddress, putHours, setStatus } from './restaurant.js';
import { restaurantStep, deliveryCodeFor, derivedOtp, OFFERS3, offer3Cfg } from '../services/core.js';
// Delivery and pickup codes for admins (owner, 10 Dec 2026): shown on every paid order so an admin can help a rider or
// customer at the door. Not for unpaid / failed orders (no code is in use there).
const UNPAID = ['PAYMENT_PENDING', 'PAYMENT_FAILED', 'EXPIRED'];
import * as Hours from '../services/hours.js';
import * as Support from '../services/support.js';
import * as Coupons from '../services/coupons.js';
import * as Refunds from '../services/refunds.js';
import { aiStatus, aiTest } from '../services/aiHelp.js';
import { deleteCustomerAccount } from '../services/accountDeletion.js';
import { assetLinkHits } from './site.js';
import * as Feedback from '../services/feedback.js';
import * as PayReminder from '../services/payReminder.js';
import { STUCK_CHOICES } from '../services/stuckOrders.js';
import { chatReport, lateReport, draftReply } from '../services/chatbot.js';

const IST = 330 * 60_000;
const dayStart = (offset = 0) => { const t = Date.now() + IST; return new Date(Math.floor(t / 864e5) * 864e5 + offset * 864e5 - IST).toISOString(); };
function range(q) {
  const p = q.preset || 'today';
  if (p === 'today') return [dayStart(), dayStart(1)];
  if (p === 'yesterday') return [dayStart(-1), dayStart()];
  if (p === '7d') return [dayStart(-6), dayStart(1)];
  if (p === '10d') return [dayStart(-9), dayStart(1)];
  if (p === '30d') return [dayStart(-29), dayStart(1)];
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  if (p === 'custom' && ok(q.from) && ok(q.to)) return [new Date(Date.parse(q.from) - IST).toISOString(), new Date(Date.parse(q.to) + 864e5 - IST).toISOString()];
  return [dayStart(), dayStart(1)];
}

export function adminRoutes(db) {
  const r = Router();
  r.use(authenticate(db), requireRole('admin'));
  const fresh = requireFreshAuth(db);
  // ---- every admin must verify their e-mail and mobile number before using the portal ----
  // On by default; the automated tests switch it on explicitly (setting admin_verify_required = 1) where they check it.
  const verifyOn = () => { const v = db.prepare("SELECT value FROM app_settings WHERE key='admin_verify_required'").pluck().get(); return v != null ? v === '1' : !config.isTest; };
  const verState = (id) => db.prepare('SELECT email, email_verified_at, phone, phone_verified_at FROM users WHERE id=?').get(id);
  r.use((req, res, next) => { if (!verifyOn() || /^\/(me\/verif|ping$)/.test(req.path)) return next();
    const v = verState(req.user.id); if (v?.email && v.email_verified_at && v.phone_verified_at) return next();
    res.status(403).json({ error: 'Verify your e-mail and mobile number to use the admin portal.', code: 'VERIFY_REQUIRED' }); });
  const vHash = (uid, kind, code) => crypto.createHmac('sha256', config.jwtSecret).update(`admin-verify:${uid}:${kind}:${code}`).digest('hex');
  const newCode = (uid, kind, target) => { const last = db.prepare('SELECT created_at FROM admin_verify_codes WHERE user_id=? AND kind=? ORDER BY id DESC LIMIT 1').pluck().get(uid, kind);
    if (last && Date.now() - Date.parse(last) < 45_000) return { error: 'Please wait a few seconds before asking for another code.', status: 429 };
    const prov = kind === 'phone' ? getOtpProvider() : null; let code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    if (prov?.fixedFor) { code = prov.fixedFor(target); if (!code) return { error: 'This number cannot get a code on this server.', status: 400 }; }
    db.prepare('UPDATE admin_verify_codes SET used=1 WHERE user_id=? AND kind=? AND used=0').run(uid, kind);
    const id = db.prepare('INSERT INTO admin_verify_codes (user_id, kind, target, code_hash, expires_at) VALUES (?,?,?,?,?)').run(uid, kind, target, vHash(uid, kind, code), new Date(Date.now() + 10 * 60_000).toISOString()).lastInsertRowid;
    return { code, id, prov }; };
  const checkCode = (uid, kind, target, code) => { const c = db.prepare('SELECT * FROM admin_verify_codes WHERE user_id=? AND kind=? AND used=0 ORDER BY id DESC LIMIT 1').get(uid, kind);
    if (!c || c.target !== target || c.expires_at < new Date().toISOString() || c.attempts >= 5) return false;
    db.prepare('UPDATE admin_verify_codes SET attempts=attempts+1 WHERE id=?').run(c.id);
    if (!/^\d{6}$/.test(String(code)) || !crypto.timingSafeEqual(Buffer.from(c.code_hash), Buffer.from(vHash(uid, kind, String(code))))) return false;
    db.prepare('UPDATE admin_verify_codes SET used=1 WHERE id=?').run(c.id); return true; };
  r.get('/me/verification', (req, res) => { const v = verState(req.user.id);
    res.json({ required: verifyOn(), email: v.email, email_verified: !!(v.email && v.email_verified_at), phone: v.phone.replace(/^\+91/, ''), phone_verified: !!v.phone_verified_at }); });
  r.post('/me/verify/email/send', wrapA(async (req, res) => {
    const d = z.object({ email: z.string().trim().toLowerCase().max(120).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a valid e-mail address.') }).safeParse(req.body); if (!d.success) return res.status(400).json({ error: d.error.issues[0].message });
    const v = verState(req.user.id); if (v.email !== d.data.email) db.prepare('UPDATE users SET email=?, email_verified_at=NULL WHERE id=?').run(d.data.email, req.user.id);
    const c = newCode(req.user.id, 'email', d.data.email); if (c.error) return res.status(c.status).json({ error: c.error });
    try { await sendMail(d.data.email, { subject: `${c.code} is your Pakka Local admin verification code`, tag: 'pakka-admin-verify',
      text: `Your code to verify this e-mail for your Pakka Local admin account is ${c.code}.\nIt works once, for 10 minutes. If you did not ask for it, ignore this e-mail.`,
      html: `<p>Your code to verify this e-mail for your <b>Pakka Local admin</b> account is</p><p style="font-size:26px;font-weight:700;letter-spacing:5px">${c.code}</p><p>It works once, for 10 minutes. If you did not ask for it, ignore this e-mail.</p>` }); }
    catch (e) { db.prepare('UPDATE admin_verify_codes SET used=1 WHERE id=?').run(c.id); console.error('Admin verify e-mail failed:', e.message); return res.status(502).json({ error: 'We could not send the e-mail right now. Please try again shortly.' }); }
    res.json({ ok: true, sent_to: d.data.email }); }));
  r.post('/me/verify/email/confirm', (req, res) => { const v = verState(req.user.id);
    if (!v.email || !checkCode(req.user.id, 'email', v.email, req.body?.code)) return res.status(400).json({ error: 'That code is incorrect or has expired.' });
    db.prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(iso(), req.user.id); audit(db, req, 'admin.email_verified', 'user', req.user.id); res.json({ ok: true }); });
  r.post('/me/verify/phone/send', wrapA(async (req, res) => { const v = verState(req.user.id);
    const c = newCode(req.user.id, 'phone', v.phone); if (c.error) return res.status(c.status).json({ error: c.error });
    try { await c.prov.send(v.phone, c.code); } catch (e) { db.prepare('UPDATE admin_verify_codes SET used=1 WHERE id=?').run(c.id); console.error('Admin verify SMS failed:', e.message); return res.status(502).json({ error: 'We could not send the SMS right now. Please try again shortly.' }); }
    res.json({ ok: true, sent_to: v.phone.replace(/^\+91/, '') }); }));
  r.post('/me/verify/phone/confirm', (req, res) => { const v = verState(req.user.id);
    if (!checkCode(req.user.id, 'phone', v.phone, req.body?.code)) return res.status(400).json({ error: 'That code is incorrect or has expired.' });
    db.prepare('UPDATE users SET phone_verified_at=? WHERE id=?').run(iso(), req.user.id); audit(db, req, 'admin.phone_verified', 'user', req.user.id); res.json({ ok: true }); });
  r.get('/ping', (req, res) => res.json({ ok: true }));
  const one = (sql, ...a) => db.prepare(sql).pluck().get(...a) || 0;

  // Main admin: when set, only that admin adds, turns off or edits other admins. Empty = any admin may (as before).
  const mainPhone = () => getSetting(db, 'main_admin_phone') || '';
  const isMain = (req) => !mainPhone() || req.user.phone === mainPhone();
  const MAIN_ONLY = 'Only the main admin can manage admin logins.';
  const freshForAdmin = (req, res, next) => { if (req.body?.role !== 'admin') return next(); if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY }); fresh(req, res, next); };
  const EMAIL = z.string().trim().toLowerCase().max(120).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a valid e-mail address.');
  const welcome = (u) => sendMail(u.email, { subject: 'You are now a Pakka Local admin', tag: 'pakka-admin-welcome',
    text: `Hi ${u.name},\n\nYou have been added as an admin of Pakka Local.\nSign in at ${(process.env.PUBLIC_SITE_URL || 'https://pakkalocal.online').replace(/\/$/, '')}/admin/ with your mobile number ${u.phone.replace(/^\+91/, '')} and the password you were given.\n\nThis e-mail address is used if you ever forget your password: tap "Forgot password?" on the sign-in page and we will send a code here.\n\nIf this was not expected, reply to let us know.` });
  r.post('/users', freshForAdmin, wrap((req, res) => {
    if (req.body && /^\d{10}$/.test(String(req.body.phone || '').replace(/[\s-]/g, ''))) req.body.phone = '+91' + String(req.body.phone).replace(/[\s-]/g, '');      // 10-digit Indian numbers without +91
    const d = parse(z.object({ role: z.enum(['restaurant', 'rider', 'admin']), name: z.string().trim().min(1).max(80), phone: z.string().trim().regex(/^\+[1-9]\d{9,14}$/, 'Enter a 10-digit mobile number'), email: EMAIL.optional(),
      password: z.string().min(10).max(128), restaurant_id: z.number().int().positive().optional(), approve_now: z.any().optional() }), req, res); if (!d) return;
    if (d.role === 'restaurant' && !db.prepare('SELECT 1 FROM restaurants WHERE id = ?').get(d.restaurant_id)) return res.status(400).json({ error: 'A valid restaurant_id is required for restaurant accounts.' });
    if (db.prepare('SELECT 1 FROM users WHERE phone = ? AND role = ?').get(d.phone, d.role)) return res.status(409).json({ error: `That mobile number already has a ${{ restaurant: 'restaurant login', rider: 'delivery-agent account', admin: 'admin account' }[d.role]}.` });      // the same number may also be a customer or another kind of account
    if (d.role === 'admin' && !d.email) return res.status(400).json({ error: 'Add the admin\'s e-mail address. It is used to reset their password.' });
    const id = db.transaction(() => {
      const uid = db.prepare('INSERT INTO users (role, phone, name, password_hash, email) VALUES (?,?,?,?,?)').run(d.role, d.phone, d.name, bcrypt.hashSync(d.password, 12), d.role === 'admin' ? d.email : null).lastInsertRowid;
      if (d.role === 'restaurant') db.prepare('INSERT INTO restaurant_users VALUES (?,?)').run(uid, d.restaurant_id);
      if (d.role === 'rider') db.prepare("INSERT INTO riders (user_id, verification_status) VALUES (?, 'draft')").run(uid);   // every agent completes and submits the application; there is no shortcut to approved
      audit(db, req, 'user.create', 'user', uid, { role: d.role }); return uid;
    })();
    if (d.role === 'admin') welcome({ name: d.name, phone: d.phone, email: d.email }).catch((e) => console.error('Admin welcome e-mail failed:', e.message));
    res.status(201).json({ id, email_ready: d.role === 'admin' ? mailReady() : undefined });
  }));

  // Business analysis for the selected period (same presets as the overview): each restaurant's orders and what Pakka Local
  // earned from it, how orders ended, why restaurants rejected orders, why delivery partners turned offers down,
  // refunds, and money paid out / still owed to restaurants and partners.
  r.get('/analytics', (req, res) => {
    const [from, to] = range(req.query), all = (sql, ...a) => db.prepare(sql).all(...a);
    const REAL = "o.status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED')";
    const earned = "(SELECT COALESCE(SUM(t.amount_paise),0) FROM platform_transactions t WHERE t.order_id=o.id AND t.account_type='platform' AND t.kind IN ('markup','commission','delivery_margin','surge','coupon','kept_payment'))";
    const by_restaurant = all(`SELECT r.id, r.name, COUNT(o.id) AS orders,
        SUM(o.status='DELIVERED') AS delivered, SUM(o.status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP')) AS in_progress,
        SUM(o.status='REJECTED') AS rejected, SUM(o.status='CANCELLED') AS cancelled,
        COALESCE(SUM(CASE WHEN o.status='DELIVERED' THEN o.items_base_paise + o.markup_paise END),0) AS food_sales_paise,
        COALESCE(SUM(CASE WHEN o.status='DELIVERED' THEN o.total_paise END),0) AS collected_paise,
        COALESCE(SUM(CASE WHEN o.status='DELIVERED' THEN o.restaurant_payout_paise END),0) AS restaurant_share_paise,
        COALESCE(SUM(CASE WHEN o.status='DELIVERED' THEN ${earned} END),0) AS platform_earned_paise
      FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE ${REAL} AND o.created_at>=? AND o.created_at<? GROUP BY r.id ORDER BY platform_earned_paise DESC, orders DESC`, from, to);
    const status_mix = all(`SELECT CASE WHEN o.status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP') THEN 'IN_PROGRESS' ELSE o.status END AS status, COUNT(*) AS n
      FROM orders o WHERE (${REAL} OR o.status='PAYMENT_FAILED') AND o.created_at>=? AND o.created_at<? GROUP BY 1 ORDER BY n DESC`, from, to);
    const rr = all(`SELECT o.order_code, r.name AS restaurant, o.rejection_reason AS reason, o.status, o.updated_at AS at FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
      WHERE o.status IN ('REJECTED','CANCELLED') AND o.updated_at>=? AND o.updated_at<? ORDER BY o.id DESC`, from, to);
    const group = (rows, k) => Object.entries(rows.reduce((m, x) => { const key = String(x[k] || 'No reason given').replace(/\s*\(.*\)$/, '').replace(/^Other:.*/, 'Other'); m[key] = (m[key] || 0) + 1; return m; }, {})).map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n);
    const td = all(`SELECT u.name, a.reason, a.rider_id FROM rider_assignments a JOIN users u ON u.id=a.rider_id WHERE a.reason IS NOT NULL AND a.responded_at>=? AND a.responded_at<?`, from, to);
    const acc = Object.fromEntries(all("SELECT rider_id, COUNT(*) AS n FROM rider_assignments WHERE status='ACCEPTED' AND responded_at>=? AND responded_at<? GROUP BY rider_id", from, to).map((x) => [x.rider_id, x.n]));
    const byRider = Object.values(td.reduce((m, x) => { (m[x.rider_id] ||= { id: x.rider_id, name: x.name, turned_down: 0, accepted: acc[x.rider_id] || 0 }).turned_down++; return m; }, {})).sort((a, b) => b.turned_down - a.turned_down);
    const rf = all(`SELECT f.amount_paise, f.status, f.reason, f.created_at, o.order_code, r.name AS restaurant FROM refunds f JOIN orders o ON o.id=f.order_id JOIN restaurants r ON r.id=o.restaurant_id
      WHERE f.created_at>=? AND f.created_at<? AND f.coupon_id IS NULL AND f.closed_at IS NULL ORDER BY f.id DESC`, from, to);          // coupons given instead are not money refunded
    const paid = (t) => one(`SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND status='PAID' AND decided_at>=? AND decided_at<?`, t, from, to);
    const open = (t) => one(`SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND status IN ('PENDING','APPROVED')`, t);
    const hours = all(`SELECT CAST(strftime('%H', datetime(o.created_at, '+330 minutes')) AS INTEGER) AS h, COUNT(*) AS n FROM orders o WHERE ${REAL} AND o.created_at>=? AND o.created_at<? GROUP BY h`, from, to);
    res.json({ range: { from, to }, by_restaurant, status_mix,
      restaurant_rejections: { total: rr.length, reasons: group(rr, 'reason'), recent: rr.slice(0, 15) },
      rider_turndowns: { total: td.length, reasons: group(td, 'reason'), riders: byRider.slice(0, 15) },
      refunds: { count: rf.length, amount_paise: rf.reduce((s, x) => s + x.amount_paise, 0), by_status: group(rf.map((x) => ({ s: { REFUND_INITIATED: 'In progress', REFUND_COMPLETED: 'Completed', REFUND_FAILED: 'Failed' }[x.status] || x.status })), 's'), recent: rf.slice(0, 15) },
      payouts: { rider_earned_paise: one("SELECT SUM(amount_paise) FROM rider_earnings WHERE created_at>=? AND created_at<?", from, to), rider_pickup_paise: one('SELECT SUM(o.rider_pickup_paise) FROM rider_earnings e JOIN orders o ON o.id=e.order_id WHERE e.amount_paise>0 AND e.created_at>=? AND e.created_at<?', from, to), rider_paid_paise: paid('rider'), rider_requested_paise: open('rider'), rider_owed_paise: one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='rider'"),
        restaurant_paid_paise: paid('restaurant'), restaurant_requested_paise: open('restaurant'), restaurant_owed_paise: one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='restaurant'") },
      by_hour: Array.from({ length: 24 }, (_, h) => hours.find((x) => x.h === h)?.n || 0) });
  });

  // which hostels / colleges order the most and which do not order (preset 'all' = all time)
  r.get('/place-report', (req, res) => { const [from, to] = req.query.preset === 'all' ? [null, null] : range(req.query);
    res.json(placeRanking(db, { from, to, group: ['hostel', 'college', 'all'].includes(req.query.group) ? req.query.group : 'hostel' })); });
  r.get('/place-report/one', (req, res) => { const d = placeDetail(db, String(req.query.key || '').slice(0, 200)); if (!d) return res.status(404).json({ error: 'This place is no longer in the report.' }); res.json(d); });

  // customers who did not pay or never ordered; restaurant speed; delivery partners; searches (same periods, 'all' = all time)
  const period = (req) => (req.query.preset === 'all' ? [null, null] : range(req.query));
  r.get('/lost-customers', (req, res) => { const [from, to] = period(req); res.json({ ...lostCustomers(db, from, to), reachable: { unpaid: audienceUsers(db, 'unpaid', 30).length, never_ordered: audienceUsers(db, 'never_ordered').length } }); });
  r.get('/restaurant-speed', (req, res) => res.json(restaurantSpeed(db, ...period(req))));
  r.get('/partner-report', (req, res) => res.json(partnerReport(db, ...period(req))));
  // help assistant report (never who asked) and the "order is late" message to customers
  r.get('/chatbot-report', (req, res) => res.json(chatReport(db, ...period(req))));
  r.get('/admin-feed', (req, res) => res.json({ on: getSetting(db, 'admin_feed_on') === '1',
    today: db.prepare("SELECT COUNT(*) FROM notifications WHERE user_id=? AND kind='admin_feed' AND created_at>=?").pluck().get(req.user.id, new Date(Date.now() - 864e5).toISOString()),
    devices: db.prepare('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?').pluck().get(req.user.id) }));
  r.get('/late-notice', (req, res) => res.json(lateReport(db, new Date(Date.now() - 7 * 864e5).toISOString(), new Date(Date.now() + 1000).toISOString())));
  r.post('/support/:id(\\d+)/draft', wrapA(async (req, res) => send(res, await draftReply(db, req.user, Number(req.params.id)))));
  // stuck-order alerts: on/off and the minutes
  r.get('/stuck-alerts', (req, res) => res.json({ on: getSetting(db, 'stuck_alerts_on') !== '0', choices: STUCK_CHOICES, ...Object.fromEntries(Object.keys(STUCK_CHOICES).map((k) => [k, Number(getSetting(db, k))])),
    sent_today: db.prepare("SELECT COUNT(DISTINCT order_id || substr(event_id, 1, 20)) FROM notifications WHERE kind='admin_alert' AND event_id LIKE 'stuck:%' AND created_at>=?").pluck().get(new Date(Date.now() - 864e5).toISOString()) }));
  // the payment reminder: setting, the exact text, how many were sent and how many ordered after it
  r.get('/pay-reminder', (req, res) => { const [from, to] = period(req); res.json(PayReminder.reminderReport(db, from || '0000', to || '9999')); });
  r.get('/searches', (req, res) => res.json(searchReport(db, ...period(req))));
  r.get('/day-summary', (req, res) => res.json({ ...daySummary(db, new Date(Date.now() + IST).toISOString().slice(0, 10)), on: getSetting(db, 'admin_summary_on') !== '0', at: getSetting(db, 'admin_summary_at'), times: SUMMARY_TIMES }));
  // an offer for one hostel: a push message to its customers, with or without a coupon that works only for delivery there
  const offerPlace = (id) => db.prepare('SELECT id,name FROM delivery_locations WHERE id=?').get(Number(id) || 0);
  const reach = (id) => { const l = audienceUsers(db, 'location', id), dev = db.prepare('SELECT 1 FROM push_subscriptions WHERE user_id=? LIMIT 1'); return { people: placePeople(db, id).length, get_message: l.length, on_phone: l.filter((u) => dev.get(u)).length }; };
  r.get('/place-offer', (req, res) => { const p = offerPlace(req.query.id); if (!p) return res.status(404).json({ error: 'Place not found.' }); res.json({ place: p, ...reach(p.id) }); });
  r.post('/place-offer', wrap((req, res) => {
    const d = parse(z.object({ place_id: z.number().int().positive(), title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(160), coupon: z.record(z.any()).nullish() }), req, res); if (!d) return;
    const p = offerPlace(d.place_id); if (!p) return res.status(404).json({ error: 'Place not found.' });
    const size = audienceUsers(db, 'location', p.id).length; if (!size && !d.coupon) return res.status(400).json({ error: 'No one from this place can get messages yet. Add a coupon to make an offer they can use.' });
    let out; try { out = db.transaction(() => { let code = null;
      if (d.coupon) { const c = Coupons.save(db, req.user, { ...d.coupon, only_places: [p.id], restaurant_ids: null, only_phones: null, hidden: false, active: true }); if (!c.ok) throw Object.assign(new Error(c.error), { bad: c.status || 400 });
        code = String(d.coupon.code).trim().toUpperCase(); audit(db, req, 'coupon.create', 'coupon', c.id, { code, place: p.name }); }
      if (!size) return { code, id: null };
      const body = code && !d.body.toUpperCase().includes(code) ? `${d.body} Use code ${code}.` : d.body;
      const id = db.prepare("INSERT INTO campaigns (title,body,deep_link,audience_type,audience_param,status,scheduled_at,created_by) VALUES (?,?,'/user/','location',?,'scheduled',?,?)").run(d.title, body, String(p.id), new Date().toISOString(), req.user.id).lastInsertRowid;
      audit(db, req, 'campaign.create', 'campaign', id, { audience: 'location', place: p.name, size }); return { code, id }; })(); }
    catch (e) { if (e.bad) return res.status(e.bad).json({ error: e.message }); throw e; }
    if (out.id) processCampaigns(db);
    const c = out.id ? db.prepare('SELECT targeted, capped FROM campaigns WHERE id=?').get(out.id) : { targeted: 0, capped: 0 };
    res.status(201).json({ ok: true, code: out.code, sent_to: c.targeted, skipped: c.capped }); }));

  // live order board, one search box for everything, and the orders report for the chosen period
  r.get('/all-time', (req, res) => res.json(allTimeMoney(db)));      // every rupee since the first order (Money → All-time money)
  r.get('/board', (req, res) => res.json({ ...liveBoard(db), riders_online: eligibleRiderCount(db) }));
  r.get('/find', (req, res) => res.json(findAll(db, req.query.q)));
  r.get('/report', (req, res) => { const [from, to] = range(req.query), out = ordersCsv(db, from, to), day = (t) => new Date(t + IST).toISOString().slice(0, 10);
    audit(db, req, 'report.download', 'report', null, { from, to, rows: out.rows }); res.json({ ...out, filename: `pakka-local-orders-${day(Date.parse(from))}-to-${day(Date.parse(to) - 1)}.csv` }); });
  // overview
  r.get('/overview', (req, res) => {
    const [from, to] = range(req.query), live = (s) => one('SELECT COUNT(*) FROM orders WHERE status=?', s);
    const plat = (kinds) => one(`SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='platform' AND kind IN (${kinds.map(() => '?').join(',')}) AND created_at>=? AND created_at<?`, ...kinds, from, to);
    const collected = one("SELECT SUM(total_paise) FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<?", from, to);
    const revenue = plat(['markup', 'commission', 'delivery_margin', 'surge', 'coupon', 'kept_payment']);
    const gateway = Math.round(collected * Number(getSetting(db, 'gateway_fee_bps')) / 10000);
    const refunds = one("SELECT SUM(amount_paise) FROM refunds WHERE coupon_id IS NULL AND closed_at IS NULL AND created_at>=? AND created_at<?", from, to);
    const liab = (t) => one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type=?", t);
    const dayRev = (a, b) => one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='platform' AND kind IN ('markup','commission','delivery_margin','surge','coupon','kept_payment') AND created_at>=? AND created_at<?", a, b);
    const expenses = one('SELECT SUM(amount_paise) FROM operating_expenses WHERE spent_on>=? AND spent_on<=?', new Date(Date.parse(from) + IST).toISOString().slice(0, 10), new Date(Date.parse(to) + IST - 1).toISOString().slice(0, 10));
    const day = (col) => `substr(datetime(${col}, '+330 minutes'), 1, 10)`;
    const rev = Object.fromEntries(db.prepare(`SELECT ${day('created_at')} AS d, SUM(amount_paise) AS v FROM platform_transactions WHERE account_type='platform' AND kind IN ('markup','commission','delivery_margin','surge','coupon','kept_payment') AND created_at>=? AND created_at<? GROUP BY d`).all(from, to).map((x) => [x.d, x.v]));
    const col = Object.fromEntries(db.prepare(`SELECT ${day('updated_at')} AS d, SUM(total_paise) AS v, COUNT(*) AS n FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<? GROUP BY d`).all(from, to).map((x) => [x.d, x]));
    const daily = []; for (let t = Date.parse(from), i = 0; t < Date.parse(to) && i < 62; t += 864e5, i++) { const d = new Date(t + IST).toISOString().slice(0, 10); daily.push({ date: d, revenue_paise: rev[d] || 0, collected_paise: col[d]?.v || 0, orders: col[d]?.n || 0 }); }
    // one day: the same figures hour by hour (India time), so a single day still has a shape
    let hourly = null; if (Date.parse(to) - Date.parse(from) <= 864e5) { hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, collected_paise: 0, revenue_paise: 0, orders: 0 }));
      const hr = (c) => `CAST((julianday(${c})-julianday(?))*24 AS INTEGER)`;
      for (const x of db.prepare(`SELECT ${hr('updated_at')} AS h, SUM(total_paise) AS v, COUNT(*) AS n FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<? GROUP BY h`).all(from, from, to)) if (hourly[x.h]) { hourly[x.h].collected_paise = x.v; hourly[x.h].orders = x.n; }
      for (const x of db.prepare(`SELECT ${hr('created_at')} AS h, SUM(amount_paise) AS v FROM platform_transactions WHERE account_type='platform' AND kind IN ('markup','commission','delivery_margin','surge','coupon','kept_payment') AND created_at>=? AND created_at<? GROUP BY h`).all(from, from, to)) if (hourly[x.h]) hourly[x.h].revenue_paise = x.v; }
    res.json({ daily, hourly, summary: summary(db, from, to), range: { from, to }, current: { pending_acceptance: live('PLACED'), preparing: live('ACCEPTED') + live('PREPARING'), ready: live('READY'), active_deliveries: live('PICKED_UP'), delivered: one("SELECT COUNT(*) FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<?", from, to), rejected: one("SELECT COUNT(*) FROM orders WHERE status='REJECTED' AND updated_at>=? AND updated_at<?", from, to) },
      money: { collected_paise: collected, platform_revenue_paise: revenue, markup_paise: plat(['markup']), commission_paise: plat(['commission']), delivery_margin_paise: plat(['delivery_margin']), surge_paise: plat(['surge']), coupon_discount_paise: -plat(['coupon']), kept_payment_paise: plat(['kept_payment']), tax_liability_paise: plat(['tax_liability']),
        gateway_fee_estimate_paise: gateway, expenses_paise: expenses, refunds_paise: refunds, estimated_net_profit_paise: revenue - gateway - expenses,
        restaurant_payable_paise: liab('restaurant') - one("SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type='restaurant' AND status IN ('PENDING','APPROVED')") * 0,
        rider_payable_paise: liab('rider'), today_revenue_paise: dayRev(dayStart(), dayStart(1)), yesterday_revenue_paise: dayRev(dayStart(-1), dayStart()), all_time_revenue_paise: dayRev('0', '9'),
        delivery_collected_paise: one("SELECT SUM(delivery_paise) FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<?", from, to) },
      riders_available: eligibleRiderCount(db), pending_cashouts: one("SELECT COUNT(*) FROM cashout_requests WHERE status='PENDING'"), pending_riders: one("SELECT COUNT(*) FROM riders WHERE verification_status='pending'"),
      pending_refunds: one("SELECT COUNT(*) FROM refunds WHERE status='REFUND_INITIATED' AND closed_at IS NULL") });
  });
  // "Needs attention": live counts computed from the data itself (no stored flags), each with the screen that resolves it.
  r.get('/attention', (req, res) => {
    const t = getSetting(db, 'restaurant_accept_timeout_min'), today = new Date(Date.now() + IST).toISOString().slice(0, 10);
    const placedOver = t ? one(`SELECT COUNT(*) FROM orders o WHERE o.status='PLACED' AND COALESCE((SELECT created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='PAYMENT_SUCCESS' ORDER BY id LIMIT 1), o.created_at) < ?`, new Date(Date.now() - Number(t) * 60_000).toISOString()) : 0;
    const items = [
      { key: 'verify', level: 'warn', n: one("SELECT COUNT(*) FROM riders WHERE verification_status='pending'"), text: 'delivery-agent application(s) waiting for review', path: '/riders', set: 'pending' },
      { key: 'reverify', level: 'info', n: one("SELECT COUNT(*) FROM riders WHERE verification_status='reverification_required'"), text: 'agent(s) {needs|need} re-verification before new deliveries', path: '/riders', set: 'reverification_required' },
      { key: 'no_riders', level: 'bad', n: eligibleRiderCount(db) ? 0 : 1, text: 'No approved delivery agent is online, so customers cannot order', path: '/riders', set: 'approved', flag: true },
      { key: 'placed_over', level: 'bad', n: placedOver, text: `order(s) waiting for the restaurant longer than ${t} min`, path: '/orders', flag: false },
      { key: 'placed', level: 'warn', n: t ? 0 : one("SELECT COUNT(*) FROM orders WHERE status='PLACED'"), text: 'order(s) waiting for a restaurant to accept', path: '/orders' },
      { key: 'maintenance', level: 'bad', n: getSetting(db, 'maintenance_mode') === '1' ? 1 : 0, text: 'Maintenance mode is ON: customers cannot place new orders. Switch it off in Settings', path: '/settings' },
      { key: 'turndowns', level: 'warn', n: turndownReview(db).length, text: 'delivery agent(s) {keeps|keep} turning down offers today', path: '/riders', set: 'review' },
      { key: 'unassigned', level: 'warn', n: one("SELECT COUNT(*) FROM orders WHERE rider_id IS NULL AND status IN ('ACCEPTED','PREPARING','READY')"), text: 'accepted order(s) without a delivery agent yet', path: '/orders' },
      { key: 'cashouts', level: 'warn', n: one("SELECT COUNT(*) FROM cashout_requests WHERE status IN ('PENDING','APPROVED')"), text: 'payout request(s) to process', path: '/cashouts' },
      { key: 'feedback', level: 'info', n: Feedback.attentionCount(db), text: 'low customer rating(s) to look at', path: '/feedback' },
      { key: 'refunds', level: 'warn', n: one("SELECT COUNT(*) FROM refunds WHERE stage IN ('requested','approved')"), text: 'refund(s) with UPI details waiting for review or payment', path: '/refunds' },
      { key: 'support', level: 'warn', n: one("SELECT COUNT(*) FROM support_tickets WHERE status='open'"), text: 'customer support ticket(s) waiting for a reply', path: '/support' },
      { key: 'pay_failed', level: 'info', n: one("SELECT COUNT(*) FROM payments WHERE status IN ('FAILED','EXPIRED') AND substr(datetime(created_at,'+330 minutes'),1,10)=?", today), text: 'payment(s) failed or expired today', path: '/orders' },
      { key: 'closed', level: 'info', n: one('SELECT COUNT(*) FROM restaurants r LEFT JOIN restaurant_operating_status s ON s.restaurant_id=r.id WHERE r.admin_visible=1 AND r.approved=1 AND COALESCE(s.is_open,0)=0'), text: 'visible restaurant(s) {is|are} closed right now', path: '/restaurants' },
      // admin phones that can actually receive alerts: browser / installed web app devices, or the Android app once Firebase is set up
      { key: 'admin_alerts_off', level: 'warn', n: one(`SELECT COUNT(*) FROM push_subscriptions s JOIN users u ON u.id=s.user_id WHERE u.role='admin' AND u.active=1 AND (s.channel IS NULL OR s.channel<>'fcm'${fcmEnabled() ? " OR s.channel='fcm'" : ''})`) ? 0 : 1, text: 'No admin phone or computer can get order alerts. Open pakkalocal.online/admin in Chrome on your phone, sign in and allow notifications', path: '/settings', flag: true },
      ...(() => { const a = aiStatus(); const bad = a.enabled && a.last_error && (!a.last_ok_at || a.last_error.at > a.last_ok_at);
        return [{ key: 'ai_failing', level: 'warn', n: bad ? 1 : 0, text: `The AI in the customer help assistant is not answering: ${bad ? a.last_error.why : ''}. Customers get the built-in answers meanwhile`, path: '/settings', flag: true }]; })(),
      // no notes for 'no road route service' (owner, 11 Dec 2026): straight-line delivery pricing and maps without a road line are the chosen setup
      { key: 'no_pickup', level: 'warn', n: Pricing.getConfig(db).enabled ? one('SELECT COUNT(*) FROM restaurants WHERE admin_visible=1 AND approved=1 AND pickup_lat IS NULL') : 0, text: 'visible restaurant(s) {has|have} no pickup point, so distance cannot be calculated for them', path: '/distance' },
      { key: 'no_photo', level: 'info', n: db.prepare('SELECT name FROM food_items WHERE deleted=0 AND available=1 AND image_path IS NULL AND no_photo=0').pluck().all().filter((n) => !dishPhotos().has(slugOf(n))).length, text: 'dish(es) with no photo of that exact dish (a general food photo is shown)', path: '/restaurants' }
    ].filter((x) => x.n > 0).map((x) => ({ ...x, text: x.text.replace(/\((e?s)\)/g, x.n === 1 ? '' : '$1').replace(/\{(\w+)\|(\w+)\}/g, x.n === 1 ? '$1' : '$2').replace(' them', x.n === 1 && x.key === 'no_pickup' ? ' it' : ' them') }));
    res.json({ items, total: items.filter((x) => x.level !== 'info').reduce((s, x) => s + (x.flag ? 1 : x.n), 0) });
  });
  r.get('/notifications', (req, res) => { const n = db.prepare('SELECT id,title,body,created_at,read_at FROM notifications WHERE user_id=? AND read_at IS NULL ORDER BY id DESC LIMIT 30').all(req.user.id); res.json({ notifications: n }); });

  // orders
  // q searches every order (code, restaurant, customer name or mobile), not only the latest 100
  r.get('/orders', (req, res) => { const st = req.query.status ? String(req.query.status) : '', q = String(req.query.q || '').trim().slice(0, 60), like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    res.json({ orders: db.prepare(`SELECT o.id,o.order_code,o.status,o.total_paise,o.discount_paise,o.coupon_code,o.coupon_name,o.created_at,r.name AS restaurant,o.customer_name,o.customer_phone,COALESCE(NULLIF((SELECT legal_name FROM riders WHERE user_id=w.id),''), w.name) AS rider_name,w.phone AS rider_phone FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN users w ON w.id=o.rider_id
    WHERE ${st ? 'o.status=?' : "o.status NOT IN ('PAYMENT_PENDING')"} ${q ? `AND (${['o.order_code', 'r.name', 'o.customer_name', 'o.customer_phone', 'w.name', '(SELECT legal_name FROM riders WHERE user_id=w.id)', 'w.phone'].map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})` : ''} ORDER BY o.id DESC LIMIT 100`)
      .all(...(st ? [st] : []), ...(q ? [like, like, like, like, like, like, like] : [])).map(({ id, ...x }) => ({ ...x, delivery_otp: UNPAID.includes(x.status) ? null : deliveryCodeFor(db, { id, order_code: x.order_code }) })) }); });
  // Read-only customer directory for the admin portal (no actions; order totals count delivered orders only).
  r.get('/customers', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    res.json({ total: db.prepare("SELECT COUNT(*) FROM users WHERE role='customer'").pluck().get(),
      customers: db.prepare(`SELECT u.id,u.name,u.phone,u.active,u.created_at,(SELECT c.gender FROM customers c WHERE c.user_id=u.id) AS gender,
        (SELECT COUNT(*) FROM orders o WHERE o.customer_id=u.id AND o.status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED')) AS orders,
        (SELECT COUNT(*) FROM orders o WHERE o.customer_id=u.id AND o.status='DELIVERED') AS delivered,
        (SELECT COALESCE(SUM(o.total_paise),0) FROM orders o WHERE o.customer_id=u.id AND o.status='DELIVERED') AS spent_paise,
        (SELECT MAX(o.created_at) FROM orders o WHERE o.customer_id=u.id) AS last_order_at
        FROM users u WHERE u.role='customer' ${q ? 'AND (u.name LIKE ? OR u.phone LIKE ?)' : ''} ORDER BY u.id DESC LIMIT 200`).all(...(q ? [`%${q}%`, `%${q}%`] : [])) });
  });
  // gender chosen by the customer (order pictures only); support can correct or clear it
  r.put('/customers/:id(\\d+)/gender', wrap((req, res) => { const g = req.body?.gender || null, id = Number(req.params.id);
    if (g && !['male', 'female'].includes(g)) return res.status(400).json({ error: 'Choose Male, Female or Not chosen.' });
    if (!db.prepare("SELECT 1 FROM users WHERE id=? AND role='customer' AND active=1").get(id)) return res.status(404).json({ error: 'Customer not found.' });
    db.prepare('INSERT INTO customers (user_id, gender) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET gender=excluded.gender').run(id, g);
    audit(db, req, 'customer.gender', 'user', id, { gender: g }); res.json({ ok: true, gender: g }); }));
  // a customer who can't sign in any more asked (by e-mail) to delete their account: same deletion as Account -> Delete my account
  r.post('/customers/:id(\\d+)/delete-account', fresh, wrap((req, res) => {
    if (String(req.body?.confirm || '').trim().toUpperCase() !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.' });
    const u = db.prepare("SELECT * FROM users WHERE id=? AND role='customer'").get(Number(req.params.id)); if (!u) return res.status(404).json({ error: 'Customer not found.' });
    send(res, deleteCustomerAccount(db, u, req.body?.reason, req.user)); }));
  r.get('/orders/search/:code', (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE order_code=?').get(String(req.params.code).trim().toUpperCase());
    if (!o) return res.status(404).json({ error: 'No order found with that ID.' });
    const paid = !UNPAID.includes(o.status);
    res.json({ order: o, restaurant: db.prepare('SELECT id,name,address,phone FROM restaurants WHERE id=?').get(o.restaurant_id),
      codes: paid ? { delivery: deliveryCodeFor(db, o), pickup: derivedOtp('pickup', o.order_code) } : null,
      // the account that placed the order (its name and number can differ from the name and number typed for delivery)
      account: db.prepare('SELECT id,name,phone,email,created_at,(SELECT COUNT(*) FROM orders x WHERE x.customer_id=u.id AND x.status NOT IN (\'PAYMENT_PENDING\',\'PAYMENT_FAILED\',\'EXPIRED\')) AS orders FROM users u WHERE u.id=?').get(o.customer_id) || null,
      rider: o.rider_id ? db.prepare("SELECT COALESCE(NULLIF(r.legal_name,''),u.name) AS name,u.phone,r.vehicle_reg_no FROM users u JOIN riders r ON r.user_id=u.id WHERE u.id=?").get(o.rider_id) : null,
      items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id), payment: db.prepare('SELECT provider,merchant_order_id,provider_txn_id,status,amount_paise FROM payments WHERE order_id=?').get(o.id),
      refund: db.prepare('SELECT f.id,f.status,f.stage,f.amount_paise,f.reason,f.closed_at,(SELECT c.code FROM coupons c WHERE c.id=f.coupon_id) AS coupon_code FROM refunds f WHERE f.order_id=?').get(o.id) || null,
      events: db.prepare("SELECT e.event_type,e.actor_role,e.actor_user_id,e.metadata,e.created_at,COALESCE(NULLIF(rd.legal_name,''),u.name) AS actor_name FROM order_events e LEFT JOIN users u ON u.id=e.actor_user_id LEFT JOIN riders rd ON rd.user_id=e.actor_user_id AND e.actor_role='rider' WHERE e.order_id=? ORDER BY e.id").all(o.id),
      // how fast the offer reached each delivery partner after the restaurant accepted
      offer_times: (() => { const acc = db.prepare("SELECT created_at FROM order_events WHERE order_id=? AND event_type='RESTAURANT_ACCEPTED' ORDER BY id LIMIT 1").pluck().get(o.id);
        return db.prepare('SELECT u.name, a.status, a.offered_at, a.responded_at, a.reason FROM rider_assignments a JOIN users u ON u.id=a.rider_id WHERE a.order_id=? ORDER BY a.offered_at').all(o.id)
          .map((x) => ({ ...x, seconds_after_accept: acc && x.offered_at ? Math.round((Date.parse(x.offered_at) - Date.parse(acc)) / 100) / 10 : null })); })(),
      platform_revenue_paise: o.markup_paise + o.commission_paise + (o.delivery_paise - o.rider_payout_paise) + o.surge_paise - (o.discount_paise || 0) });
  });
  // manual UPI refunds: list (full UPI IDs, admins only), approve / reject / paid (fresh password) / failed
  // Restaurant menus (Super Admin): add, edit, hide or delete dishes and categories for any restaurant.
  // Same rules as the restaurant portal (mountMenu); every change is written to the audit log.
  const am = Router({ mergeParams: true });
  am.use((req, res, next) => {
    if (!/^\/(menu|categories|category-presets)(\/|$)/.test(req.path)) return next('router');      // other /restaurants/:id routes are handled below as before
    const rid = Number(req.params.rid); if (!db.prepare('SELECT 1 FROM restaurants WHERE id=?').get(rid)) return res.status(404).json({ error: 'Restaurant not found.' });
    req.restaurantId = rid;
    if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 300) audit(db, req, `menu.${req.method.toLowerCase()}`, 'restaurant', rid, { path: req.path, name: req.body?.name }); });
    next(); });
  mountMenu(am, db);
  r.use('/restaurants/:rid(\\d+)', am);
  // Markup (admin-only): the restaurant's default and each dish's own markup. Customers pay restaurant price + markup.
  r.get('/restaurants/:rid(\\d+)/markup', (req, res) => { const r0 = db.prepare('SELECT id, markup_paise FROM restaurants WHERE id=?').get(req.params.rid); if (!r0) return res.status(404).json({ error: 'Restaurant not found.' });
    res.json({ restaurant_markup_paise: r0.markup_paise, items: db.prepare('SELECT id, markup_paise FROM food_items WHERE restaurant_id=? AND deleted=0').all(r0.id) }); });
  r.put('/restaurants/:rid(\\d+)/markup', wrap((req, res) => {
    const d = parse(z.object({ item_ids: z.array(z.number().int().positive()).min(1).max(1000).optional(), markup_paise: z.number().int().min(0).max(100000).nullable(), restaurant_default: z.boolean().optional() }), req, res); if (!d) return;
    const rid = Number(req.params.rid); if (!db.prepare('SELECT 1 FROM restaurants WHERE id=?').get(rid)) return res.status(404).json({ error: 'Restaurant not found.' });
    if (d.restaurant_default) { if (d.markup_paise == null) return res.status(400).json({ error: 'Enter the default markup.' });
      db.prepare('UPDATE restaurants SET markup_paise=? WHERE id=?').run(d.markup_paise, rid); audit(db, req, 'menu.markup_default', 'restaurant', rid, { markup_paise: d.markup_paise }); return res.json({ ok: true, updated: 0 }); }
    if (!d.item_ids) return res.status(400).json({ error: 'Choose at least one dish.' });
    const upd = db.prepare('UPDATE food_items SET markup_paise=? WHERE id=? AND restaurant_id=? AND deleted=0');
    const n = db.transaction(() => d.item_ids.reduce((c, id) => c + upd.run(d.markup_paise, id, rid).changes, 0))();
    audit(db, req, 'menu.markup', 'restaurant', rid, { items: n, markup_paise: d.markup_paise }); res.json({ ok: true, updated: n }); }));
  // "No picture" for selected dishes: they show name, price and veg mark only (no sample photo) until a photo is uploaded
  r.put('/restaurants/:rid(\\d+)/no-photo', wrap((req, res) => {
    const d = parse(z.object({ item_ids: z.array(z.number().int().positive()).min(1).max(1000), on: z.boolean() }), req, res); if (!d) return;
    const rid = Number(req.params.rid), upd = db.prepare('UPDATE food_items SET no_photo=? WHERE id=? AND restaurant_id=? AND deleted=0');
    const n = db.transaction(() => d.item_ids.reduce((c, id) => c + upd.run(d.on ? 1 : 0, id, rid).changes, 0))();
    audit(db, req, 'menu.no_photo', 'restaurant', rid, { items: n, on: d.on }); res.json({ ok: true, updated: n }); }));
  // Import menu: many dishes at once from a pasted list (Category, Dish, Price, Diet, Prep_min). check=true only counts.
  r.post('/restaurants/:rid(\\d+)/menu-import', wrap((req, res) => {
    const d = parse(z.object({ csv: z.string().max(200_000), check: z.boolean().optional() }), req, res); if (!d) return;
    const rid = Number(req.params.rid); if (!db.prepare('SELECT 1 FROM restaurants WHERE id=?').get(rid)) return res.status(404).json({ error: 'Restaurant not found.' });
    const out = importMenu(db, rid, d.csv, { dryRun: !!d.check });
    if (!out.ok) return res.status(out.status).json({ error: out.error, errors: out.errors });
    if (!d.check) audit(db, req, 'menu.import', 'restaurant', rid, { added: out.added, skipped: out.skipped, new_categories: out.new_categories.length });
    res.json(out); }));
  // 3rd-order offers (Anupama biryani ₹39, 10x shawarma ₹69): on/off, price and which dishes; every change is audited
  const offer3Row = (o) => { const c = offer3Cfg(db, o), rest = db.prepare('SELECT id, name, markup_paise FROM restaurants WHERE id=?').get(c.rid);
    const menu = rest ? db.prepare('SELECT id, name, diet, available, base_price_paise + COALESCE(markup_paise, ?) AS price_paise FROM food_items WHERE restaurant_id=? AND deleted=0 AND base_price_paise>0 ORDER BY name').all(rest.markup_paise || 0, rest.id) : [];
    const u = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(discount_paise),0) AS given FROM orders WHERE coupon_code=? AND status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED','REJECTED','CANCELLED')`).get(c.code);
    return { code: c.code, name: c.name, restaurant_id: c.rid, restaurant: rest?.name || null, on: c.on, live: c.live, price_paise: c.price, item_ids: c.ids, label: c.label, menu, used: u.n, given_paise: u.given }; };
  r.get('/third-offers', (req, res) => res.json({ offers: OFFERS3.map(offer3Row) }));
  r.put('/third-offers/:code', wrap((req, res) => { const o = OFFERS3.find((x) => x.code === req.params.code); if (!o) return res.status(404).json({ error: 'Offer not found.' });
    const v = z.object({ on: z.boolean(), price_paise: z.number().int().min(100).max(100000), item_ids: z.array(z.number().int().positive()).min(1).max(6) }).safeParse(req.body || {});
    if (!v.success) return res.status(400).json({ error: 'Enter a price of ₹1 to ₹1,000 and tick 1 to 6 dishes.' });
    const { on, price_paise: price } = v.data, ids = [...new Set(v.data.item_ids)], row = offer3Row(o), picked = ids.map((id) => row.menu.find((m) => m.id === id));
    if (picked.some((m) => !m)) return res.status(400).json({ error: `Pick dishes from ${row.restaurant || 'this restaurant'}’s menu.` });
    const cheap = picked.find((m) => m.price_paise <= price); if (cheap) return res.status(400).json({ error: `${cheap.name} already costs ₹${cheap.price_paise / 100}. The offer price must be lower.` });
    db.transaction(() => { setSetting(db, `${o.key}_off`, on ? '0' : '1'); setSetting(db, `${o.key}_price_paise`, price); setSetting(db, `${o.key}_item_id`, ids.join(',')); })();
    audit(db, req, 'offer3.update', 'offer', o.code, { on, price_paise: price, item_ids: ids }); res.json({ ok: true, offer: offer3Row(o) }); }));
  // Coupons (Super Admin). Discount is paid by Pakka Local; payouts unaffected.
  r.get('/coupons', (req, res) => res.json({ coupons: Coupons.adminList(db), restaurants: db.prepare('SELECT id,name FROM restaurants ORDER BY name').all(), places: db.prepare('SELECT id,name,area FROM delivery_locations WHERE active=1 ORDER BY name').all() }));
  r.post('/coupons', wrap((req, res) => { const out = Coupons.save(db, req.user, req.body || {}); if (out.ok) audit(db, req, 'coupon.create', 'coupon', out.id, { code: req.body?.code }); send(res, out, 201); }));
  r.put('/coupons/:id(\\d+)', wrap((req, res) => { const out = Coupons.save(db, req.user, req.body || {}, Number(req.params.id)); if (out.ok) audit(db, req, 'coupon.update', 'coupon', req.params.id, { code: req.body?.code, active: req.body?.active }); send(res, out); }));
  r.delete('/coupons/:id(\\d+)', wrap((req, res) => { const out = Coupons.remove(db, Number(req.params.id)); if (out.ok) audit(db, req, 'coupon.delete', 'coupon', req.params.id); send(res, out); }));
  // order feedback (food + delivery stars, tags, comment); low ratings first until marked handled
  r.get('/feedback', (req, res) => res.json(Feedback.adminList(db, { view: ['attention', 'all', 'handled'].includes(req.query.view) ? req.query.view : 'attention', restaurant_id: req.query.restaurant_id, rider_id: req.query.rider_id })));
  r.post('/feedback/:id(\\d+)/handled', wrap((req, res) => { const out = Feedback.markHandled(db, req.user, Number(req.params.id), req.body?.note);
    if (out.ok) audit(db, req, 'feedback.handled', 'order', req.params.id, { note: req.body?.note || null }); send(res, out); }));
  r.get('/refunds', (req, res) => res.json({ refunds: Refunds.adminList(db, ['awaiting_details', 'requested', 'approved', 'completed', 'rejected', 'failed'].includes(req.query.stage) ? req.query.stage : null) }));
  r.get('/refunds/check', (req, res) => send(res, Refunds.checkOrderId(db, String(req.query.code || ''), Number(req.query.refund) || null)));      // is this order ID right, and not refunded before?
  r.get('/refunds/:id(\\d+)/coupons', (req, res) => { const l = Refunds.customerCoupons(db, Number(req.params.id)); return l ? res.json({ coupons: l }) : res.status(404).json({ error: 'Refund not found.' }); });
  r.post('/refunds/:id(\\d+)/paid', requireFreshAuth(db), wrap((req, res) => { const out = Refunds.adminAct(db, req.user, Number(req.params.id), 'paid', req.body || {});
    if (out.ok) audit(db, req, 'refund.paid', 'refund', req.params.id, { utr: req.body?.utr, order_code: Refunds.cleanCode(req.body?.order_code) }); send(res, out); }));
  r.post('/refunds/:id(\\d+)/:action(approve|reject|failed|coupon)', wrap((req, res) => { const out = Refunds.adminAct(db, req.user, Number(req.params.id), req.params.action, req.body || {});
    if (out.ok) audit(db, req, 'refund.' + req.params.action, 'refund', req.params.id, { note: req.body?.note, ...(req.body?.order_code && { order_code: Refunds.cleanCode(req.body.order_code) }), ...(out.coupon && { coupon: out.coupon }) }); send(res, out); }));
  r.post('/refunds/:id/settle', wrap((req, res) => {          // SANDBOX ONLY stand-in for the PhonePe refund status/webhook
    if (!config.sandboxPayments) return res.status(404).json({ error: 'Not found.' });      // a refund is only ever marked complete by hand in a test environment
    audit(db, req, 'refund.sandbox_settle', 'refund', req.params.id, { ok: !!req.body?.ok }); send(res, settleRefund(db, Number(req.params.id), !!req.body?.ok)); }));
  r.get('/refunds', (req, res) => res.json({ refunds: db.prepare('SELECT f.id,f.status,f.amount_paise,f.reason,o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id ORDER BY f.id DESC LIMIT 50').all() }));


  // operating expenses (feed the net-profit estimate)
  r.get('/expenses', (req, res) => res.json({ expenses: db.prepare('SELECT id,spent_on,category,amount_paise,note,created_at FROM operating_expenses ORDER BY spent_on DESC, id DESC LIMIT 100').all() }));
  r.post('/expenses', wrap((req, res) => { const d = parse(z.object({ spent_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), category: z.string().trim().min(1).max(40), amount_paise: z.number().int().min(100).max(100_000_000), note: z.string().max(200).optional() }), req, res); if (!d) return;
    const id = db.prepare('INSERT INTO operating_expenses (spent_on,category,amount_paise,note,created_by) VALUES (?,?,?,?,?)').run(d.spent_on, d.category, d.amount_paise, d.note ?? null, req.user.id).lastInsertRowid; audit(db, req, 'expense.create', 'expense', id, d); res.status(201).json({ id }); }));
  r.delete('/expenses/:id', (req, res) => { const c = db.prepare('DELETE FROM operating_expenses WHERE id=?').run(req.params.id).changes; if (c) audit(db, req, 'expense.delete', 'expense', req.params.id); c ? res.json({ ok: true }) : res.status(404).json({ error: 'Expense not found.' }); });

  // admin intervention on orders
  // Rare money actions need the admin's password twice, in two separate requests (owner, 22 Dec): "Mark as delivered" on an
  // order and "Mark refund as paid" without the customer's UPI ID. Step 1 checks the password and returns what will happen
  // plus a one-time ticket (5 minutes, this admin, this action and this order or refund only); step 2 checks the password
  // again with that ticket and does it. 5 wrong passwords on one action in 15 minutes lock that action for that admin.
  const TWO_TTL = 5 * 60_000, twoTickets = new Map();
  const twoStep = (base, part, { invalid, preview, act, target, done }) => {
    const lock = (req, res, next) => {
      const n = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=? AND action='auth.reauth_failed' AND metadata LIKE ? AND created_at>=?").pluck().get(req.user.id, `%/${part}%`, new Date(Date.now() - 15 * 60_000).toISOString());
      if (n >= 5) return res.status(429).json({ error: 'Too many wrong passwords. Try again in 15 minutes.', code: 'REAUTH_LOCKED' });
      next();
    };
    r.post(`${base}/${part}/check`, lock, fresh, wrap((req, res) => {
      const id = Number(req.params.id), bad = invalid(req); if (bad) return res.status(400).json({ error: bad });
      const out = preview(id, req); if (out.error) return send(res, out);
      for (const [k, t] of twoTickets) if (t.exp < Date.now() || (t.admin === req.user.id && t.part === part && t.id === id)) twoTickets.delete(k);
      const ticket = crypto.randomBytes(24).toString('base64url'); twoTickets.set(ticket, { admin: req.user.id, part, id, exp: Date.now() + TWO_TTL });
      audit(db, req, `${done}_check`, target, id, { reason: String(req.body?.reason || req.body?.note || '').trim() });
      res.json({ ok: true, ticket, expires_in_sec: TWO_TTL / 1000, preview: out.preview });
    }));
    r.post(`${base}/${part}`, lock, fresh, wrap((req, res) => {
      const id = Number(req.params.id), key = String(req.body?.ticket || ''), t = twoTickets.get(key);
      if (!t || t.admin !== req.user.id || t.part !== part || t.id !== id || t.exp < Date.now()) { if (t && t.exp < Date.now()) twoTickets.delete(key);
        return res.status(403).json({ error: 'Enter your password for step 1 again (the first check is missing or older than 5 minutes).', code: 'STEP1_REQUIRED' }); }
      twoTickets.delete(key);      // used once, whatever the result
      const out = act(id, req);
      if (out.ok) audit(db, req, done, target, id, out.audit);
      send(res, out);
    }));
  };
  // Mark as delivered (order page): running orders, or cancelled ones whose refund is not paid (that refund is then closed)
  twoStep('/orders/:id(\\d+)', 'mark-delivered', {
    invalid: (req) => (String(req.body?.reason || '').trim().length < 5 ? 'Write why this order is being marked delivered (at least 5 letters).' : null),
    preview: (id) => markDeliveredPreview(db, id), target: 'order', done: 'order.mark_delivered',
    act: (id, req) => { const out = adminMarkDelivered(db, req.user, id, req.body?.reason); return out.ok ? { ...out, audit: { reason: String(req.body?.reason || '').trim(), refund_closed_paise: out.refund_closed_paise } } : out; } });
  // Mark refund as paid (Refunds page and order page): money sent by hand, even before the customer gave a UPI ID
  twoStep('/refunds/:id(\\d+)', 'mark-paid', {
    invalid: (req) => Refunds.quickPaidInvalid(req.body || {}), preview: (id, req) => Refunds.quickPaidPreview(db, id, req.body || {}), target: 'refund', done: 'refund.mark_paid',
    act: (id, req) => { const out = Refunds.quickPaid(db, req.user, id, req.body || {}); return out.ok ? { ...out, audit: { order_code: Refunds.cleanCode(req.body?.order_code), method: req.body?.method, reference: out.reference, note: String(req.body?.note || '').trim() } } : out; } });
  r.post('/orders/:id/cancel', fresh, wrap((req, res) => { const out = adminCancel(db, req.user, Number(req.params.id), req.body?.reason); if (!out.error) audit(db, req, 'order.cancel', 'order', req.params.id, { reason: req.body?.reason }); send(res, out); }));
  // PhonePe: are the keys in the settings accepted by PhonePe? (no key is ever shown)
  // Delivery partners online right now: who, how to reach them, vehicle, last seen, inside the delivery area or not,
  // deliveries in hand and today's numbers. "Active" = the app checked in within the online time limit.
  r.get('/riders/live', (req, res) => {
    const ttl = Number(getSetting(db, 'rider_online_ttl_sec')) || 120, fresh = new Date(Date.now() - ttl * 1000).toISOString();
    const IST = 330 * 60_000, d0 = new Date(Date.now() + IST); d0.setUTCHours(0, 0, 0, 0); const today = new Date(d0.getTime() - IST).toISOString();
    const area = serviceArea(db);
    const rows = db.prepare(`SELECT u.id, u.name, u.phone, r.legal_name, r.vehicle_category, r.vehicle_make, r.vehicle_model, r.vehicle_reg_no, r.last_seen_at, r.area_lat, r.area_lng, r.area_at, r.admin_mode
      FROM riders r JOIN users u ON u.id=r.user_id WHERE r.is_online=1 AND r.verification_status='approved' AND u.active=1 ORDER BY r.last_seen_at DESC`).all();
    const riders = rows.map((x) => {
      const deliveries = db.prepare("SELECT o.order_code, o.status, rs.name AS restaurant FROM orders o JOIN restaurants rs ON rs.id=o.restaurant_id WHERE o.rider_id=? AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') ORDER BY o.id").all(x.id);
      const km = area && x.area_lat != null ? Math.round(straightM(area, { lat: x.area_lat, lng: x.area_lng }) / 100) / 10 : null;
      return { id: x.id, name: x.legal_name || x.name, phone: x.phone, vehicle: [x.vehicle_category, [x.vehicle_make, x.vehicle_model].filter(Boolean).join(' ')].filter(Boolean).join(' · '), reg_no: x.vehicle_reg_no,
        last_seen_at: x.last_seen_at, admin_mode: !!x.admin_mode, active: !!x.last_seen_at && x.last_seen_at > fresh, km_from_centre: km, inside_area: km == null ? null : km <= area.km, location_at: x.area_at,
        deliveries, delivered_today: one("SELECT COUNT(*) FROM orders WHERE rider_id=? AND status='DELIVERED' AND updated_at>=?", x.id, today),
        balance: balances(db, 'rider', x.id), earned_today_paise: one('SELECT SUM(amount_paise) FROM rider_earnings WHERE rider_id=? AND created_at>=?', x.id, today),
        accepted_today: one("SELECT COUNT(*) FROM rider_assignments WHERE rider_id=? AND status='ACCEPTED' AND responded_at>=?", x.id, today),
        turned_down_today: one('SELECT COUNT(*) FROM rider_assignments WHERE rider_id=? AND reason IS NOT NULL AND responded_at>=?', x.id, today) };
    });
    const areaOn = getSetting(db, 'rider_area_required') === '1';
    res.json({ area: area ? { name: area.name, km: area.km, required: areaOn } : null, ttl_sec: ttl, counts: { online: riders.length, active: riders.filter((x) => x.active).length, on_delivery: riders.filter((x) => x.deliveries.length).length,
      free: riders.filter((x) => x.active && !x.deliveries.length && (!areaOn || x.inside_area !== false)).length }, riders });
  });
  r.get('/phonepe/check', wrapA(async (req, res) => { const { checkConnection } = await import('../services/phonepe.js'); res.json(await checkConnection()); }));
  // the payment gateway chosen in the settings (Razorpay or PhonePe): are its keys accepted? (no secret is ever shown)
  // AI help: is the free AI answering? (never shows the key)
  r.get('/ai/status', (req, res) => res.json(aiStatus()));
  // New paid orders and urgent alerts (no delivery partner) for the admin's open portal: this admin's own, after a given id
  // (first call: latest id only).
  r.get('/new-paid', (req, res) => {
    const first = req.query.after === undefined, after = Math.max(0, Number(req.query.after) || 0);
    const latest = db.prepare("SELECT COALESCE(MAX(id),0) FROM notifications WHERE user_id=? AND kind IN ('admin_payment','admin_alert')").pluck().get(req.user.id);
    const items = !first ? db.prepare("SELECT id,title,body,kind,deep_link,order_id,created_at FROM notifications WHERE user_id=? AND kind IN ('admin_payment','admin_alert') AND id>? ORDER BY id LIMIT 10").all(req.user.id, after) : [];
    // a paid order's pop-up shows the bill: amount, restaurant, customer's name (no phone or address), dishes and delivery fee
    for (const n of items) { if (n.kind !== 'admin_payment' || !n.order_id) continue;
      const o = db.prepare('SELECT o.order_code, o.customer_name, o.total_paise, o.delivery_paise, o.surge_paise, r.name AS restaurant FROM orders o LEFT JOIN restaurants r ON r.id=o.restaurant_id WHERE o.id=?').get(n.order_id);
      if (o) n.order = { ...o, test: /^🧪/.test(n.title), dishes: db.prepare('SELECT qty, name, customer_price_paise AS price_paise FROM order_items WHERE order_id=? ORDER BY id').all(n.order_id) }; }
    res.json({ latest, items });
  });
  // Order alert health for this admin: devices that get alerts, and how fast the last payment alerts were sent and received.
  r.get('/alerts-health', (req, res) => {
    const devices = db.prepare(`SELECT s.id, s.channel, s.device_label, s.created_at, s.failures,
        (SELECT MAX(d.sent_at) FROM push_deliveries d WHERE d.subscription_id=s.id AND d.status='sent') AS last_sent_at
      FROM push_subscriptions s WHERE s.user_id=? ORDER BY s.id`).all(req.user.id);
    const recent = db.prepare("SELECT id,title,created_at,seen_at,clicked_at FROM notifications WHERE user_id=? AND kind='admin_payment' ORDER BY id DESC LIMIT 8").all(req.user.id)
      .map((n) => ({ ...n, deliveries: db.prepare('SELECT subscription_id,status,sent_at,seen_at,attempts,repeats,last_error FROM push_deliveries WHERE notification_id=? ORDER BY id').all(n.id) }));
    const admins = db.prepare("SELECT u.id, u.name, (SELECT COUNT(*) FROM push_subscriptions s WHERE s.user_id=u.id) AS devices FROM users u WHERE u.role='admin' AND u.active=1 ORDER BY u.id").all()
      .map((a) => ({ name: a.name, devices: a.devices, me: a.id === req.user.id }));
    // iPhone/iPad devices (Apple's push service) across all accounts, and how the pushes to them went in the last 7 days
    const since = new Date(Date.now() - 7 * 864e5).toISOString(), apple = "s.endpoint LIKE 'https://web.push.apple.com/%'";
    const ios = { devices: db.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions s WHERE ${apple}`).get().n,
      ...db.prepare(`SELECT COUNT(*) FILTER (WHERE d.status='sent') AS sent_7d, COUNT(*) FILTER (WHERE d.status='failed') AS failed_7d,
        (SELECT d2.last_error FROM push_deliveries d2 JOIN push_subscriptions s ON s.id=d2.subscription_id WHERE ${apple} AND d2.last_error IS NOT NULL ORDER BY d2.id DESC LIMIT 1) AS last_error
        FROM push_deliveries d JOIN push_subscriptions s ON s.id=d.subscription_id JOIN notifications n ON n.id=d.notification_id WHERE ${apple} AND n.created_at>=?`).get(since) };
    res.json({ push_on: pushEnabled(), devices, recent, admins, ios });
  });
  r.get('/play/assetlinks-hits', (req, res) => res.json({ hits: assetLinkHits }));      // who fetched the Android app-link file (no IPs)
  r.post('/ai/test', wrapA(async (req, res) => res.json({ ...(await aiTest()), status: aiStatus() })));
  r.get('/payments/check', wrapA(async (req, res) => { const m = await import(config.paymentProvider === 'phonepe' ? '../services/phonepe.js' : '../services/razorpay.js'); res.json(await m.checkConnection()); }));
  r.post('/orders/:id/reoffer', wrap((req, res) => { const out = adminReoffer(db, req.user, Number(req.params.id)); if (!out.error) audit(db, req, 'order.reoffer', 'order', req.params.id, { riders: out.riders }); send(res, out); }));
  r.post('/orders/:id/unassign-rider', fresh, wrap((req, res) => { const out = adminUnassign(db, req.user, Number(req.params.id), req.body?.note); if (!out.error) audit(db, req, 'order.unassign_rider', 'order', req.params.id); send(res, out); }));
  r.get('/restaurants/:id/orders', (req, res) => res.json({ orders: db.prepare('SELECT order_code,status,total_paise,items_base_paise,commission_paise,restaurant_payout_paise,created_at FROM orders WHERE restaurant_id=? AND status NOT IN (\'PAYMENT_PENDING\') ORDER BY id DESC LIMIT 100').all(req.params.id) }));
  r.get('/restaurants/:id/users', (req, res) => res.json({ users: db.prepare('SELECT u.id,u.name,u.phone,u.active FROM restaurant_users ru JOIN users u ON u.id=ru.user_id WHERE ru.restaurant_id=?').all(req.params.id) }));
  r.get('/cashouts/:id/records', (req, res) => { const c = db.prepare('SELECT * FROM cashout_requests WHERE id=?').get(req.params.id); if (!c) return res.status(404).json({ error: 'Request not found.' });
    res.json({ records: db.prepare("SELECT t.kind,t.amount_paise,t.created_at,o.order_code FROM platform_transactions t LEFT JOIN orders o ON o.id=t.order_id WHERE t.account_type=? AND t.account_id=? ORDER BY t.id DESC LIMIT 30").all(c.account_type, c.account_id), balance: balances(db, c.account_type, c.account_id) }); });

  // restaurants
  r.get('/restaurants', (req, res) => res.json({ restaurants: db.prepare(`SELECT r.*, COALESCE(s.is_open,0) AS is_open, (SELECT u.phone FROM restaurant_users ru JOIN users u ON u.id=ru.user_id WHERE ru.restaurant_id=r.id LIMIT 1) AS owner_phone,
      (SELECT MIN(COALESCE(f.markup_paise, r.markup_paise)) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0) AS markup_min_paise,
      (SELECT MAX(COALESCE(f.markup_paise, r.markup_paise)) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0) AS markup_max_paise
      FROM restaurants r LEFT JOIN restaurant_operating_status s ON s.restaurant_id=r.id ORDER BY r.id`).all().map((x) => ({ ...x, location_status: x.pickup_lat == null ? 'missing' : x.location_confirmed_at ? 'confirmed' : 'unconfirmed', availability: Hours.availability(db, x.id), hours: Hours.weekOut(Hours.getHours(db, x.id)) }))
    .map(x => ({ ...x, balance: balances(db, 'restaurant', x.id) })) }));
  const rest = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).optional(), address: z.string().max(200).optional(), phone: z.string().max(20).optional(), cuisine: z.string().max(60).optional(),
    commission_bps: z.number().int().min(0).max(5000), markup_paise: money.max(100000), packing_buffer_min: z.number().int().min(0).max(60).optional(), min_order_paise: money.optional(), free_delivery_above_paise: money.nullish(), admin_visible: z.boolean().optional(), image: z.string().max(5_000_000).optional(), logo: z.string().max(5_000_000).optional(), approved: z.boolean().optional() });
  // restaurant photo (cover) and logo, uploaded by an admin (the owner can also change them in the restaurant portal)
  const restPics = (id, d) => { if (d.image) db.prepare('UPDATE restaurants SET image_path=? WHERE id=?').run(saveUpload(d.image, { scope: 'public' }), id);
    if (d.logo) db.prepare('UPDATE restaurants SET logo_path=? WHERE id=?').run(saveUpload(d.logo, { scope: 'public' }), id); };
  r.post('/restaurants', wrap((req, res) => { const d = parse(rest, req, res); if (!d) return;
    const id = db.prepare('INSERT INTO restaurants (name,description,address,phone,cuisine,commission_bps,markup_paise,packing_buffer_min,min_order_paise,free_delivery_above_paise,admin_visible,approved) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(d.name, d.description ?? null, d.address ?? null, d.phone ?? null, d.cuisine ?? null, d.commission_bps, d.markup_paise, d.packing_buffer_min ?? 5, d.min_order_paise ?? 0, d.free_delivery_above_paise || null, d.admin_visible ? 1 : 0, d.approved ? 1 : 0).lastInsertRowid;
    restPics(id, d);
    audit(db, req, 'restaurant.create', 'restaurant', id); res.status(201).json({ id }); }));
  r.put('/restaurants/:id', wrap((req, res) => { const d = parse(rest.partial().extend({ name: z.string().trim().min(1).max(80) }), req, res); if (!d) return;
    const c = db.prepare('SELECT * FROM restaurants WHERE id=?').get(req.params.id); if (!c) return res.status(404).json({ error: 'Restaurant not found.' });
    const m = { ...c, ...d, free_delivery_above_paise: d.free_delivery_above_paise === undefined ? c.free_delivery_above_paise : (d.free_delivery_above_paise || null), admin_visible: d.admin_visible === undefined ? c.admin_visible : d.admin_visible ? 1 : 0, approved: d.approved === undefined ? c.approved : d.approved ? 1 : 0 };
    db.prepare('UPDATE restaurants SET name=?,description=?,address=?,phone=?,cuisine=?,commission_bps=?,markup_paise=?,packing_buffer_min=?,min_order_paise=?,free_delivery_above_paise=?,admin_visible=?,approved=? WHERE id=?')
      .run(m.name, m.description, m.address, m.phone, m.cuisine, m.commission_bps, m.markup_paise, m.packing_buffer_min, m.min_order_paise ?? 0, m.free_delivery_above_paise, m.admin_visible, m.approved, c.id);
    restPics(c.id, d); const { image, logo, ...logged } = d; audit(db, req, 'restaurant.update', 'restaurant', c.id, { ...logged, ...(image && { image: 'new photo' }), ...(logo && { logo: 'new logo' }) }); res.json({ ok: true }); }));
  // restaurant pickup point (start of the road-distance calculation). Entered by an admin; audited with old/new values.
  r.put('/restaurants/:id(\\d+)/pickup', wrap((req, res) => { const d = parse(z.object({ lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(), address: ADDR.optional() }).strict()
      .refine((x) => (x.lat == null) === (x.lng == null), 'Enter both latitude and longitude, or neither.').refine((x) => !(x.lat === 0 && x.lng === 0), 'That map point is not valid.'), req, res); if (!d) return;
    const c = db.prepare('SELECT id, pickup_lat, pickup_lng FROM restaurants WHERE id=?').get(req.params.id); if (!c) return res.status(404).json({ error: 'Restaurant not found.' });
    if (d.lat != null && (d.lat < 6 || d.lat > 37.5 || d.lng < 68 || d.lng > 97.5)) return res.status(400).json({ error: 'That point is outside India. Check that latitude and longitude are not swapped.', code: 'BAD_LOCATION' });
    const lat = d.lat == null ? null : Math.round(d.lat * 1e6) / 1e6, lng = d.lng == null ? null : Math.round(d.lng * 1e6) / 1e6;
    // an admin entering or correcting the point confirms it; clearing it removes the confirmation (the restaurant stops taking new orders)
    db.prepare('UPDATE restaurants SET pickup_lat=?, pickup_lng=?, pickup_updated_at=?, location_source=?, location_confirmed_at=?, location_confirmed_by=? WHERE id=?')
      .run(lat, lng, iso(), lat == null ? null : 'admin', lat == null ? null : iso(), lat == null ? null : req.user.id, c.id);
    if (d.address) saveAddress(db, c.id, d.address);
    audit(db, req, 'restaurant.pickup_point', 'restaurant', c.id, { changed: { pickup: { from: c.pickup_lat == null ? null : [c.pickup_lat, c.pickup_lng], to: lat == null ? null : [lat, lng] }, address: d.address ?? undefined } });
    res.json({ ok: true }); }));
  // ---------- distance-based delivery pricing ----------
  r.get('/distance-pricing', (req, res) => res.json({ config: Pricing.getConfig(db), provider: Routing.providerName(), osrm_configured: !!config.routing.osrmUrl,
    restaurants: db.prepare('SELECT id, name, pickup_lat, pickup_lng, admin_visible FROM restaurants ORDER BY name').all(),
    recent: db.prepare("SELECT o.order_code, o.created_at, o.delivery_paise, o.delivery_pricing, o.delivery_distance_m, o.delivery_band, o.delivery_route_source, r.name AS restaurant, COALESCE(o.dest_location_name, o.dest_place_name) AS place FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.delivery_pricing LIKE 'distance%' ORDER BY o.id DESC LIMIT 20").all() }));
  r.put('/distance-pricing', wrap((req, res) => { const out = Pricing.saveConfig(db, req.body || {}); if (out.error) return send(res, out);
    if (Object.keys(out.changed).length) audit(db, req, 'distance_pricing.update', 'settings', null, { changed: out.changed }); res.json(out); }));
  // after refreshing the map data (same engine address), clear saved distances so new orders use the new roads
  r.delete('/distance-pricing/cache', wrap((req, res) => { const n = Routing.clearRouteCache(db); audit(db, req, 'distance_pricing.cache_cleared', 'settings', null, { removed: n }); res.json({ ok: true, removed: n }); }));
  // Order radius lookup: for one delivery point, which restaurants can deliver there under the current distance settings?
  // Straight-line distance always; road distance and the charge from the same engine and bands used for real orders.
  r.post('/distance-pricing/radius', wrapA(async (req, res) => { const d = parse(z.object({ location_id: z.number().int().positive().optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }).strict(), req, res); if (!d) return;
    let point = null, place = null;
    if (d.location_id) { const l = db.prepare('SELECT name, lat, lng FROM delivery_locations WHERE id=?').get(d.location_id); if (!l) return res.status(404).json({ error: 'Place not found.' }); place = l.name; point = l.lat == null ? null : { lat: l.lat, lng: l.lng }; }
    else if (d.lat != null && d.lng != null) point = { lat: d.lat, lng: d.lng };
    if (!point) return res.status(400).json({ error: 'Choose a place with a map point, or enter latitude and longitude.' });
    const cfg = Pricing.getConfig(db), R = 6371, rad = (x) => x * Math.PI / 180;
    const crow = (a) => { const h = Math.sin(rad(a.lat - point.lat) / 2) ** 2 + Math.cos(rad(point.lat)) * Math.cos(rad(a.lat)) * Math.sin(rad(a.lng - point.lng) / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 100) / 100; };
    const out = [];
    for (const x of db.prepare('SELECT id, name, pickup_lat, pickup_lng, admin_visible, approved FROM restaurants WHERE approved=1 ORDER BY name').all()) {
      if (x.pickup_lat == null) { out.push({ id: x.id, name: x.name, visible: !!x.admin_visible, straight_km: null, road_km: null, within: null, note: 'No pickup point set' }); continue; }
      const straight = crow({ lat: x.pickup_lat, lng: x.pickup_lng });
      const route = await Pricing.routeOrStraight(db, x.id, point), price = Pricing.priceFor(cfg, route);
      const road = route?.distance_m == null || route.source === 'gps_straight' ? null : Math.round(route.distance_m / 10) / 100, km = road ?? straight;
      out.push({ id: x.id, name: x.name, visible: !!x.admin_visible, straight_km: straight, road_km: road, within: cfg.max_km == null ? true : km <= cfg.max_km,
        fee_paise: price.error ? null : price.fee, band: price.error ? null : price.band, note: price.error || (road == null ? 'Road distance not available; straight-line distance used' : null) });
    }
    out.sort((a, b) => (a.straight_km ?? 1e9) - (b.straight_km ?? 1e9));
    res.json({ point, place, max_km: cfg.max_km, enabled: cfg.enabled, restaurants: out }); }));
  // try a restaurant -> place / point before going live: shows the road distance and the charge the current setup gives
  r.post('/distance-pricing/check', wrapA(async (req, res) => { const d = parse(z.object({ restaurant_id: z.number().int().positive(), location_id: z.number().int().positive().optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }).strict(), req, res); if (!d) return;
    let point = null; if (d.location_id) { const l = db.prepare('SELECT lat, lng FROM delivery_locations WHERE id=?').get(d.location_id); if (!l) return res.status(404).json({ error: 'Place not found.' }); point = l.lat == null ? null : { lat: l.lat, lng: l.lng }; }
    else if (d.lat != null && d.lng != null) point = { lat: d.lat, lng: d.lng };
    if (!point) return res.status(400).json({ error: 'Choose a place with a map point, or enter latitude and longitude.' });
    const route = await Pricing.routeOrStraight(db, d.restaurant_id, point), cfg = Pricing.getConfig(db), price = Pricing.priceFor(cfg, route);
    res.json({ distance_km: route.distance_m == null ? null : Math.round(route.distance_m / 10) / 100, source: route.source || null, reason: route.reason || null, price: price.error ? null : { fee_paise: price.fee, band: price.band, pricing: price.pricing }, error: price.error || null, enabled: cfg.enabled }); }));

  // ---------- delivery locations (PGs, hostels, colleges...) with their own delivery charges ----------
  // Every change is audited with the exact old and new values. Orders keep the charge they were placed with.
  r.get('/locations', (req, res) => res.json({ service_area: { name: getSetting(db, 'service_center_name'), lat: getSetting(db, 'service_center_lat'), lng: getSetting(db, 'service_center_lng'), km: getSetting(db, 'service_radius_km') }, fixed_place_fees: getSetting(db, 'fixed_place_fees') === '1', place_check_m: getSetting(db, 'place_check_m'), locations: Locs.list(db, { q: req.query.q, status: req.query.status }), delivery_half_above_paise: Number(getSetting(db, 'delivery_half_above_paise')) || null, delivery_free_above_paise: Number(getSetting(db, 'delivery_free_above_paise')) || null, gps_fee_paise: Number(getSetting(db, 'gps_delivery_fee_paise')), gps_per_km_paise: perKmRate(db), gps_per_km_set: !!Number(getSetting(db, 'gps_per_km_paise')), gps_min_fee_paise: Number(getSetting(db, 'gps_min_fee_paise')) || null, gps_max_km: Number(getSetting(db, 'gps_max_km')) || null, max_fee_paise: Locs.MAX_FEE_PAISE }));
  r.post('/locations', wrap((req, res) => { const out = Locs.create(db, req.body); if (out.error) return send(res, out);
    audit(db, req, 'location.create', 'location', out.id, { after: out.after }); res.status(201).json({ id: out.id }); }));
  r.put('/locations/:id(\\d+)', wrap((req, res) => { const out = Locs.update(db, Number(req.params.id), req.body); if (out.error) return send(res, out);
    if (Object.keys(out.changed).length) audit(db, req, out.changed.delivery_fee_paise ? 'location.fee_change' : 'location.update', 'location', req.params.id, { changed: out.changed });
    res.json({ ok: true, changed: out.changed }); }));
  r.get('/locations/:id(\\d+)/history', (req, res) => res.json({ history: db.prepare("SELECT a.action, a.metadata, a.created_at, u.name AS admin FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE a.target_type='location' AND a.target_id=? ORDER BY a.id DESC LIMIT 50").all(String(req.params.id)).map((x) => ({ ...x, metadata: x.metadata ? JSON.parse(x.metadata) : null })) }));
  // CSV import of the owner's sheet. dry_run (default) only previews; the admin chooses the charge column.
  r.post('/locations/import', wrap((req, res) => { const d = parse(z.object({ csv: z.string().min(10).max(2_000_000), fee_column: z.string().max(60).optional().default(''), update_fees: z.boolean().optional(), activate: z.boolean().optional(), dry_run: z.boolean().optional() }), req, res); if (!d) return;
    const out = Locs.importCsv(db, d.csv, { feeColumn: d.fee_column, updateFees: !!d.update_fees, activate: d.activate !== false, dryRun: d.dry_run !== false }); if (out.error) return send(res, out);
    if (!out.dry_run) { audit(db, req, 'location.import', 'location', null, { fee_column: d.fee_column, created: out.created, updated: out.updated, fee_changes: out.fee_changes, errors: out.errors.length });
      for (const c of out.changes) audit(db, req, c.created ? 'location.create' : c.changed.delivery_fee_paise ? 'location.fee_change' : 'location.update', 'location', c.id, c.created ? { import_ref: c.ref } : { import_ref: c.ref, changed: c.changed }); }
    res.json({ ...out, changes: undefined }); }));

  // ---------- delivery-agent verification queue ----------
  // Admin as delivery partner, switched from the admin portal: turning it on needs the admin's own password (and code
  // if on); turning it off does not. Same effect as the switch in the partner's app; both are in the audit log.
  r.post('/riders/:id(\\d+)/admin-mode', (req, res, next) => (req.body?.on === true ? fresh(req, res, next) : next()), wrap((req, res) => {
    const on = req.body?.on === true, uid = Number(req.params.id);
    const x = db.prepare('SELECT verification_status, admin_mode FROM riders WHERE user_id=?').get(uid); if (!x) return res.status(404).json({ error: 'Delivery partner not found.' });
    if (on && x.verification_status !== 'approved') return res.status(403).json({ error: 'Only an approved delivery partner can be put in admin mode.' });
    if (!!x.admin_mode !== on) { db.prepare('UPDATE riders SET admin_mode=?, admin_mode_at=? WHERE user_id=?').run(on ? 1 : 0, new Date().toISOString(), uid); audit(db, req, on ? 'rider.admin_mode_on' : 'rider.admin_mode_off', 'user', uid, { by: 'admin' }); }
    res.json({ ok: true, on });
  }));
  r.get('/riders', (req, res) => {
    const rv = turndownReview(db), rvById = new Map(rv.map((x) => [x.id, x]));
    const st = typeof req.query.status === 'string' && !['all', 'review'].includes(req.query.status) ? req.query.status : null;
    const rows0 = db.prepare(`SELECT u.id,u.name,u.phone,u.active,u.created_at,r.* FROM riders r JOIN users u ON u.id=r.user_id ${st ? 'WHERE r.verification_status=?' : ''}
      ORDER BY CASE r.verification_status WHEN 'pending' THEN 0 WHEN 'reverification_required' THEN 1 WHEN 'corrections_requested' THEN 2 WHEN 'draft' THEN 3 ELSE 4 END, COALESCE(r.submitted_at, u.created_at) ASC`).all(...(st ? [st] : []));
    const rows = req.query.status === 'review' ? rows0.filter((x) => rvById.has(x.id)) : rows0;
    res.json({ counts: { ...Object.fromEntries(db.prepare('SELECT verification_status s, COUNT(*) n FROM riders GROUP BY s').all().map((x) => [x.s, x.n])), review: rv.length },
      riders: rows.map((x) => ({ id: x.id, name: x.name, legal_name: x.legal_name, phone: x.phone, active: x.active, verification_status: x.verification_status, is_online: x.is_online, admin_mode: !!x.admin_mode,
        vehicle_category: x.vehicle_category, vehicle_reg_no: x.vehicle_reg_no, submitted_at: x.submitted_at, decided_at: x.decided_at, missing_count: missing(x).length, turndowns: rvById.get(x.id) || null, balance: balances(db, 'rider', x.id) })) });
  });
  // STAGING ONLY: made-up demo numbers (+91 5..., never a real Indian mobile) can never receive a code, so admin may confirm them.
  // Refused on production and for any real-looking number. Approval itself still needs the full application and the normal admin check.
  const DEMO_NO = /^\+915\d{9}$/;
  const demoConfirmable = (a) => config.appEnv !== 'production' && !!a && !a.phone_verified && DEMO_NO.test(a.user.phone);
  r.post('/riders/:id/demo-phone', wrap((req, res) => {
    const a = adminView(db, Number(req.params.id)); if (!a) return res.status(404).json({ error: 'Delivery agent not found.' });
    if (config.appEnv === 'production') return res.status(403).json({ error: 'Not available on the live site.' });
    if (!DEMO_NO.test(a.user.phone)) return res.status(400).json({ error: 'Only made-up demo numbers (+91 5…) can be confirmed this way. Real numbers verify with the SMS code.' });
    const now = new Date().toISOString();
    db.prepare('UPDATE riders SET phone_verified_at=COALESCE(phone_verified_at, ?), application_updated_at=? WHERE user_id=?').run(now, now, a.user.id);
    audit(db, req, 'rider.demo_phone_confirmed', 'user', a.user.id, { phone: a.user.phone, app_env: config.appEnv }); res.json({ ok: true }); }));
  r.get('/riders/:id', (req, res) => { const a = adminView(db, Number(req.params.id)); a ? res.json({ application: { ...a, balance: balances(db, 'rider', a.user.id), demo_phone_confirmable: demoConfirmable(a) }, doc_labels: DOC_LABEL, id_types: ID_TYPES }) : res.status(404).json({ error: 'Delivery agent not found.' }); });
  r.post('/riders/:id/turndown-review', wrap((req, res) => { const out = markReviewed(db, req.user.id, Number(req.params.id), req.body?.note); if (!out.error) audit(db, req, 'rider.turndown_review', 'rider', req.params.id, { note: req.body?.note }); send(res, out); }));
  r.get('/riders/:id/history', (req, res) => res.json({ history: db.prepare('SELECT status,action,note,created_at FROM rider_verification_history WHERE rider_id=? ORDER BY id DESC').all(req.params.id) }));
  // reject / request corrections: reason required. Approve / suspend change who may receive orders: also need fresh authentication.
  const needsFresh = (req, res, next) => (['approve', 'suspend'].includes(req.body?.action) ? fresh(req, res, next) : next());
  r.post('/riders/:id/verify', needsFresh, wrap((req, res) => {
    const out = decide(db, req.user.id, Number(req.params.id), req.body || {});
    if (!out.error) audit(db, req, `rider.${req.body.action}`, 'rider', req.params.id, { note: req.body.note, fields: req.body.fields, days: req.body.days, until: out.suspended_until });
    send(res, out);
  }));
  // full bank account / UPI ID: fresh authentication and an audit entry every time
  r.post('/riders/:id/payout-details', fresh, wrap((req, res) => { const p = revealPayout(db, Number(req.params.id)); if (!p) return res.status(404).json({ error: 'Delivery agent not found.' });
    audit(db, req, 'rider.payout_details_viewed', 'rider', req.params.id); res.json({ payout: p }); }));
  // ---------- full admin control: restaurant hours, open/close, order steps on a restaurant's behalf, user details ----------
  const restOk = (id) => db.prepare('SELECT id FROM restaurants WHERE id=?').get(id);
  r.get('/restaurants/:id(\\d+)/hours', (req, res) => { if (!restOk(req.params.id)) return res.status(404).json({ error: 'Restaurant not found.' });
    const id = Number(req.params.id); res.json({ days: Hours.weekOut(Hours.getHours(db, id)), availability: Hours.availability(db, id), status: db.prepare('SELECT is_open,reopen_mode,reopen_at FROM restaurant_operating_status WHERE restaurant_id=?').get(id) || { is_open: 0 } }); });
  r.put('/restaurants/:id(\\d+)/hours', wrap((req, res) => restOk(req.params.id) ? send(res, putHours(db, req, Number(req.params.id))) : res.status(404).json({ error: 'Restaurant not found.' })));
  r.post('/restaurants/:id(\\d+)/status', wrap((req, res) => restOk(req.params.id) ? send(res, setStatus(db, req, Number(req.params.id))) : res.status(404).json({ error: 'Restaurant not found.' })));
  // accept / start cooking / ready / reject for a restaurant that cannot do it itself; same rules as the restaurant portal, recorded as admin
  r.post('/orders/:id(\\d+)/restaurant/:step(accept|preparing|ready|reject)', wrap((req, res) => {
    const o = db.prepare('SELECT id, restaurant_id, order_code FROM orders WHERE id=?').get(req.params.id); if (!o) return res.status(404).json({ error: 'Order not found.' });
    const out = restaurantStep(db, { id: req.user.id, role: 'admin' }, o.restaurant_id, o.id, req.params.step, req.body || {});
    if (!out.error) audit(db, req, `order.restaurant_${req.params.step}`, 'order', o.id, { order_code: o.order_code, on_behalf_of_restaurant: o.restaurant_id, reason: req.body?.reason });
    send(res, out); }));
  // change a customer's / rider's / restaurant login's name and mobile number (signs them out so the change takes effect)
  r.put('/users/:id(\\d+)', wrap((req, res) => {
    const d = parse(z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().regex(/^\+[1-9]\d{9,14}$/, 'Use international format, e.g. +919876543210') }).strict(), req, res); if (!d) return;
    const u = db.prepare('SELECT id, role, name, phone FROM users WHERE id=?').get(req.params.id); if (!u) return res.status(404).json({ error: 'Account not found.' });
    if (u.role === 'admin' && u.id !== req.user.id) return res.status(403).json({ error: 'Other admin accounts can only be changed by that admin.' });
    if (d.phone !== u.phone && db.prepare('SELECT 1 FROM users WHERE phone=? AND role=? AND id<>?').get(d.phone, u.role, u.id)) return res.status(409).json({ error: 'That mobile number is already registered to another account.' });
    db.prepare(`UPDATE users SET name=?, phone=?${d.phone !== u.phone ? ', token_version=token_version+1, phone_verified_at=NULL' : ''} WHERE id=?`).run(d.name, d.phone, u.id);
    audit(db, req, 'user.update', 'user', u.id, { role: u.role, changed: { ...(d.name !== u.name && { name: { from: u.name, to: d.name } }), ...(d.phone !== u.phone && { phone: { from: u.phone, to: d.phone } }) } });
    res.json({ ok: true }); }));
  // ---------- customer support inbox ----------
  r.get('/support', (req, res) => res.json(Support.adminList(db, { status: req.query.status })));
  r.get('/support/:id(\\d+)', (req, res) => send(res, Support.adminGet(db, Number(req.params.id))));
  r.post('/support/:id(\\d+)/reply', wrap((req, res) => { const out = Support.adminReply(db, req.user, Number(req.params.id), req.body?.body, !!req.body?.close);
    if (!out.error) audit(db, req, 'support.reply', 'support_ticket', req.params.id, { closed: !!req.body?.close }); send(res, out); }));
  r.post('/support/:id(\\d+)/status', wrap((req, res) => { const out = Support.adminStatus(db, Number(req.params.id), req.body?.status);
    if (!out.error) audit(db, req, 'support.status', 'support_ticket', req.params.id, { status: req.body?.status }); send(res, out); }));
  // admin sets a new password for a restaurant or rider login (forgotten password / locked out): unlocks it and signs out old sessions.
  // Needs the admin's own password again. The new password is typed by the admin and never shown back or logged.
  r.post('/users/:id(\\d+)/password', fresh, wrap((req, res) => {
    const d = parse(z.object({ password: z.string().min(10, 'Use at least 10 characters.').max(128), reauth_password: z.any().optional(), reauth_totp: z.any().optional() }), req, res); if (!d) return;
    const u = db.prepare('SELECT id, role FROM users WHERE id=?').get(req.params.id); if (!u) return res.status(404).json({ error: 'Account not found.' });
    if (!['restaurant', 'rider'].includes(u.role)) return res.status(403).json({ error: 'Only restaurant and delivery-agent logins can be reset here.' });
    db.prepare('UPDATE users SET password_hash=?, failed_logins=0, locked_until=NULL, token_version=token_version+1 WHERE id=?').run(bcrypt.hashSync(d.password, 12), u.id);
    audit(db, req, 'user.password_reset', 'user', u.id, { role: u.role }); res.json({ ok: true }); }));
  const freshIfAdminTarget = (req, res, next) => { const t = db.prepare('SELECT role, phone FROM users WHERE id=?').get(req.params.id); if (t?.role !== 'admin') return next();
    if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY }); if (t.phone === mainPhone()) return res.status(400).json({ error: 'The main admin cannot be turned off.' }); fresh(req, res, next); };
  r.post('/users/:id/active', freshIfAdminTarget, wrap((req, res) => { const a = req.body?.active ? 1 : 0; if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot deactivate your own account.' });
    db.prepare('UPDATE users SET active=?, token_version=token_version+1 WHERE id=?').run(a, req.params.id); audit(db, req, 'user.active', 'user', req.params.id, { active: a }); res.json({ ok: true }); }));

  // cashouts
  // cashouts: UPI IDs are shown in full to admins (needed to pay); bank account numbers stay masked
  r.get('/cashouts', (req, res) => res.json({ cashouts: db.prepare(`SELECT c.*, p.txn_reference, p.paid_at, (SELECT COUNT(*) FROM cashout_proof_files f WHERE f.cashout_id=c.id) AS proof_count,
    CASE c.account_type WHEN 'restaurant' THEN (SELECT name FROM restaurants WHERE id=c.account_id) ELSE (SELECT name FROM users WHERE id=c.account_id) END AS account_name FROM cashout_requests c LEFT JOIN cashout_proofs p ON p.cashout_id=c.id ORDER BY (c.status='PENDING') DESC, c.id DESC LIMIT 100`).all()
    .map(c => ({ ...c, beneficiary: c.payout_method === 'upi' || c.beneficiary.length <= 6 ? c.beneficiary : `${'•'.repeat(c.beneficiary.length - 4)}${c.beneficiary.slice(-4)}`, available_paise: balances(db, c.account_type, c.account_id).available + (['PENDING', 'APPROVED'].includes(c.status) ? c.amount_paise : 0) })) }));
  // more proof for a paid payout (owner, 23 Dec): up to 15 files in all
  r.post('/cashouts/:id(\\d+)/proofs', wrap((req, res) => { const out = addCashoutProofs(db, req.user, Number(req.params.id), req.body || {});
    if (out.ok) audit(db, req, 'cashout.proof_add', 'cashout', req.params.id, { added: out.added, total: out.total }); send(res, out); }));
  r.post('/cashouts/:id/:action', wrap((req, res) => { const out = adminCashout(db, req.user, Number(req.params.id), req.params.action, req.body || {});
    if (!out.error) audit(db, req, `cashout.${req.params.action}`, 'cashout', req.params.id, { txn: req.body?.txn_reference }); send(res, out); }));

  // surge
  r.get('/surge', (req, res) => res.json({ rules: db.prepare('SELECT * FROM surge_charge_rules ORDER BY id DESC').all(),
    orders: db.prepare("SELECT order_code,surge_paise,created_at FROM orders WHERE surge_paise>0 AND status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED') ORDER BY id DESC LIMIT 50").all(),
    collected_paise: one("SELECT SUM(surge_paise) FROM orders WHERE surge_paise>0 AND status='DELIVERED'") }));
  const rule = z.object({ name: z.string().trim().min(1).max(60), kind: z.enum(['fixed', 'percent']), value: z.number().int().min(0).max(100000), location_id: z.number().int().nullish(), starts_at: z.string().datetime().nullish(), ends_at: z.string().datetime().nullish(), active: z.boolean() });
  r.post('/surge/rules', wrap((req, res) => { const d = parse(rule, req, res); if (!d) return;
    const id = db.prepare('INSERT INTO surge_charge_rules (name,kind,value,location_id,starts_at,ends_at,active,created_by) VALUES (?,?,?,?,?,?,?,?)').run(d.name, d.kind, d.value, d.location_id ?? null, d.starts_at ?? null, d.ends_at ?? null, d.active ? 1 : 0, req.user.id).lastInsertRowid;
    audit(db, req, 'surge.create', 'surge_rule', id, d); res.status(201).json({ id }); }));
  r.put('/surge/rules/:id', wrap((req, res) => { const d = parse(rule, req, res); if (!d) return;
    const c = db.prepare('UPDATE surge_charge_rules SET name=?,kind=?,value=?,location_id=?,starts_at=?,ends_at=?,active=? WHERE id=?').run(d.name, d.kind, d.value, d.location_id ?? null, d.starts_at ?? null, d.ends_at ?? null, d.active ? 1 : 0, req.params.id).changes;
    audit(db, req, 'surge.update', 'surge_rule', req.params.id, d); c ? res.json({ ok: true }) : res.status(404).json({ error: 'Rule not found.' }); }));
  // Restaurant surge *requests* were removed. Past requests stay in the database untouched; surge rules (admin pricing) are unchanged.


  // broadcast campaigns (Web Push only; promotions never go through WhatsApp)
  const aud = z.object({ audience_type: z.enum(['all_customers', 'location', 'ordered_recent', 'inactive', 'unpaid', 'never_ordered', 'riders', 'restaurants', 'user']), audience_param: z.union([z.string().max(40), z.number()]).nullish() });
  r.post('/campaigns/preview', wrap((req, res) => { const d = parse(aud, req, res); if (!d) return; res.json({ audience_size: audienceUsers(db, d.audience_type, d.audience_param).length }); }));
  // production clean-up of test / demo data (main admin only; password confirmation; full backup first)
  const keepSelf = (req) => [req.user.id, ...db.prepare('SELECT id FROM users WHERE phone=?').pluck().all(mainPhone() || '')];
  r.get('/cleanup', (req, res) => { if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY }); res.json(cleanupPreview(db, { keepIds: keepSelf(req) })); });
  // full removal of the test items with all their orders (preview first; main admin, password, backup first)
  r.get('/cleanup/full', wrap((req, res) => { if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY }); res.json(purgeTestData(db, { keepIds: keepSelf(req), dryRun: true })); }));
  r.post('/cleanup/full', fresh, wrap(async (req, res) => {
    if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    let backup; try { backup = await backupDb(db, appConfig.backupDir); } catch (e) { return res.status(500).json({ error: 'Backup failed, nothing was changed: ' + e.message }); }
    const out = purgeTestData(db, { keepIds: keepSelf(req) });
    audit(db, req, 'cleanup.test_data_full', 'system', null, { orders: out.orders, accounts: out.deleted_accounts.length, emptied: out.emptied_accounts.length, restaurants: out.restaurants.length, places: out.places.length, backup: backup.split(/[/]/).pop() });
    res.json({ ok: true, backup: backup.split(/[/]/).pop(), ...out });
  }));
  // fresh start before launch: all orders and money records go, every account and restaurant stays (main admin, password, backup first)
  r.get('/fresh-start', wrap((req, res) => { if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY }); res.json(freshStart(db, { dryRun: true })); }));
  // Delete a restaurant that never had real orders (main admin, password, typed name, backup first). Restaurants with orders, payouts,
  // ratings or coupons are refused: hide them instead. Owner logins are switched off and signed out, not deleted.
  r.post('/restaurants/:id(\\d+)/delete', fresh, wrap(async (req, res) => {
    if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    const rest = db.prepare('SELECT id,name FROM restaurants WHERE id=?').get(req.params.id); if (!rest) return res.status(404).json({ error: 'Restaurant not found.' });
    if (String(req.body?.confirm ?? '').trim() !== rest.name) return res.status(400).json({ error: `Type the restaurant name (${rest.name}) to confirm.` });
    const n = (t) => db.prepare(`SELECT COUNT(*) FROM ${t} WHERE restaurant_id=?`).pluck().get(rest.id);
    const blockers = ['orders', 'restaurant_payouts', 'restaurant_commissions', 'order_ratings', 'coupons'].filter((t) => n(t) > 0);
    if (blockers.length) return res.status(409).json({ error: `This restaurant has ${blockers.join(', ').replace(/_/g, ' ')} on record, so it cannot be deleted. Hide it from customers instead.`, code: 'HAS_HISTORY' });
    let backup; try { backup = await backupDb(db, appConfig.backupDir); } catch (e) { return res.status(500).json({ error: 'Backup failed, nothing was changed: ' + e.message }); }
    const owners = db.prepare('SELECT user_id FROM restaurant_users WHERE restaurant_id=?').pluck().all(rest.id);
    const out = db.transaction(() => {
      for (const u of owners) db.prepare('UPDATE users SET active=0, token_version=token_version+1 WHERE id=?').run(u);
      const c = {}; for (const t of ['restaurant_users', 'food_items', 'food_categories', 'restaurant_hours', 'restaurant_operating_status', 'surge_charge_requests']) c[t] = db.prepare(`DELETE FROM ${t} WHERE restaurant_id=?`).run(rest.id).changes;
      db.prepare('DELETE FROM restaurants WHERE id=?').run(rest.id); return c;
    })();
    audit(db, req, 'restaurant.delete', 'restaurant', rest.id, { name: rest.name, removed: out, owner_logins_switched_off: owners.length, backup: backup.split(/[/]/).pop() });
    res.json({ ok: true, name: rest.name, removed: out, owner_logins_switched_off: owners.length });
  }));
  r.post('/fresh-start', fresh, wrap(async (req, res) => {
    if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    if (req.body?.confirm !== 'FRESH START') return res.status(400).json({ error: 'Type FRESH START to confirm.' });
    let backup; try { backup = await backupDb(db, appConfig.backupDir); } catch (e) { return res.status(500).json({ error: 'Backup failed, nothing was changed: ' + e.message }); }
    const out = freshStart(db);
    audit(db, req, 'cleanup.fresh_start', 'system', null, { deleted: out.total, orders: out.counts.orders || 0, backup: backup.split(/[/]/).pop() });
    res.json({ ok: true, backup: backup.split(/[/]/).pop(), ...out });
  }));
  r.post('/cleanup', fresh, wrap(async (req, res) => {
    if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    let backup; try { backup = await backupDb(db, appConfig.backupDir); } catch (e) { return res.status(500).json({ error: 'Backup failed, nothing was changed: ' + e.message }); }
    const results = runCleanup(db, { keepIds: keepSelf(req) });
    audit(db, req, 'cleanup.test_data', 'system', null, { count: results.length, backup: backup.split(/[/]/).pop() });
    res.json({ ok: true, backup: backup.split(/[/]/).pop(), results });
  }));
  // automatic messages (lunch / snack / dinner / rain) for the Broadcast page
  r.get('/auto-messages', (req, res) => res.json(autoStatus(db)));
  r.get('/campaigns', (req, res) => res.json({ campaigns: db.prepare('SELECT * FROM campaigns ORDER BY id DESC LIMIT 50').all().map((c) => ({ ...c, stats: campaignStats(db, c.id) })) }));
  r.post('/campaigns', wrap((req, res) => {
    const d = parse(aud.extend({ title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(200), deep_link: z.string().max(200).regex(/^\/[\w\-/#?=&.]*$/).nullish(), image: z.string().max(5_000_000).optional(), scheduled_at: z.string().datetime().nullish(), draft: z.boolean().optional() }), req, res); if (!d) return;
    const when = d.scheduled_at || new Date().toISOString(), size = audienceUsers(db, d.audience_type, d.audience_param).length;
    if (!size && !d.draft) return res.status(400).json({ error: 'No one matches that audience.' });
    const img = d.image ? saveUpload(d.image, { scope: 'public' }) : null;
    const id = db.prepare("INSERT INTO campaigns (title,body,deep_link,image_path,audience_type,audience_param,status,scheduled_at,created_by) VALUES (?,?,?,?,?,?,?,?,?)").run(d.title, d.body, d.deep_link ?? null, img, d.audience_type, d.audience_param == null ? null : String(d.audience_param), d.draft ? 'draft' : 'scheduled', d.draft ? null : when, req.user.id).lastInsertRowid;
    audit(db, req, 'campaign.create', 'campaign', id, { audience: d.audience_type, size, scheduled_at: when });
    if (!d.scheduled_at && !d.draft) processCampaigns(db);          // "send now" is picked up immediately
    res.status(201).json({ id, audience_size: size });
  }));
  r.post('/campaigns/:id/send', wrap((req, res) => {          // send (or schedule) a saved draft
    const d = parse(z.object({ scheduled_at: z.string().datetime().nullish() }), req, res); if (!d) return;
    const c = db.prepare("SELECT * FROM campaigns WHERE id=? AND status='draft'").get(req.params.id); if (!c) return res.status(404).json({ error: 'Draft not found.' });
    const size = audienceUsers(db, c.audience_type, c.audience_param).length; if (!size) return res.status(400).json({ error: 'No one matches that audience.' });
    db.prepare("UPDATE campaigns SET status='scheduled', scheduled_at=? WHERE id=? AND status='draft'").run(d.scheduled_at || new Date().toISOString(), c.id);
    audit(db, req, 'campaign.send_draft', 'campaign', c.id, { size }); if (!d.scheduled_at) processCampaigns(db); res.json({ ok: true, audience_size: size }); }));
  r.delete('/campaigns/:id', (req, res) => { const c = db.prepare("DELETE FROM campaigns WHERE id=? AND status='draft'").run(req.params.id).changes; if (c) audit(db, req, 'campaign.delete_draft', 'campaign', req.params.id); c ? res.json({ ok: true }) : res.status(409).json({ error: 'Only drafts can be deleted.' }); });
  r.post('/campaigns/:id/cancel', wrap((req, res) => {
    const c = db.prepare("UPDATE campaigns SET status='cancelled' WHERE id=? AND status IN ('scheduled','draft')").run(req.params.id).changes;
    if (!c) return res.status(409).json({ error: 'Only scheduled campaigns can be cancelled.' });
    audit(db, req, 'campaign.cancel', 'campaign', req.params.id); res.json({ ok: true }); }));


  // optional two-factor (authenticator app) for the admin account
  // Sign-in username (optional; mobile number keeps working). Changing it needs the current password.
  r.get('/username', (req, res) => res.json({ username: db.prepare('SELECT username FROM users WHERE id=?').pluck().get(req.user.id) || null }));
  r.post('/username', fresh, wrap((req, res) => {
    const u = String(req.body?.username || '').trim().toLowerCase();
    if (u && !USERNAME_RE.test(u)) return res.status(400).json({ error: 'Username: 4–32 characters, start with a letter; letters, numbers, dot or underscore.' });
    if (u && db.prepare('SELECT 1 FROM users WHERE username=? AND id<>?').get(u, req.user.id)) return res.status(409).json({ error: 'That username is taken.' });
    db.prepare('UPDATE users SET username=? WHERE id=?').run(u || null, req.user.id); audit(db, req, 'admin.username', 'user', req.user.id, { username: u || null }); res.json({ ok: true, username: u || null }); }));
  r.get('/mfa', (req, res) => res.json({ enabled: !!db.prepare('SELECT mfa_enabled FROM users WHERE id=?').pluck().get(req.user.id) }));
  r.post('/mfa/setup', wrap((req, res) => {
    if (db.prepare('SELECT mfa_enabled FROM users WHERE id=?').pluck().get(req.user.id)) return res.status(409).json({ error: 'Two-factor is already on. Turn it off first to re-enrol.' });
    const secret = newSecret(); db.prepare('UPDATE users SET mfa_secret=? WHERE id=?').run(encrypt(secret), req.user.id);
    res.json({ secret, uri: otpauthUri(secret, req.user.phone) }); }));
  r.post('/mfa/enable', wrap((req, res) => {
    const u = db.prepare('SELECT mfa_secret, mfa_enabled FROM users WHERE id=?').get(req.user.id);
    if (!u.mfa_secret || u.mfa_enabled) return res.status(409).json({ error: 'Start set-up first.' });
    const step = verifyTotp(decrypt(u.mfa_secret), req.body?.code); if (step === null) return res.status(400).json({ error: 'That code is incorrect. Check the time on your phone and try again.' });
    db.prepare('UPDATE users SET mfa_enabled=1, mfa_last_step=? WHERE id=?').run(step, req.user.id); audit(db, req, 'mfa.enable', 'user', req.user.id); res.json({ ok: true }); }));
  r.post('/mfa/disable', wrap((req, res) => {
    const u = db.prepare('SELECT mfa_secret, mfa_enabled, mfa_last_step FROM users WHERE id=?').get(req.user.id); if (!u.mfa_enabled) return res.json({ ok: true });
    const step = verifyTotp(decrypt(u.mfa_secret), req.body?.code); if (step === null || step <= u.mfa_last_step) return res.status(400).json({ error: 'That code is incorrect or already used. Wait for the next code.' });
    db.prepare('UPDATE users SET mfa_enabled=0, mfa_secret=NULL, mfa_last_step=0 WHERE id=?').run(req.user.id); audit(db, req, 'mfa.disable', 'user', req.user.id); res.json({ ok: true }); }));

  // settings & audit
  r.get('/settings', (req, res) => res.json({ settings: allSettings(db), test_payments: !!config.sandboxPayments, app_env: config.appEnv }));
  r.put('/settings', wrap((req, res) => { const s = req.body?.settings || {};
    for (const [k, v] of Object.entries(s)) { if (!SETTING_KEYS.includes(k)) return res.status(400).json({ error: `Unknown setting ${k}.` });
      if (k === 'delivery_otp_mode' && !['fixed', 'per_order'].includes(v)) return res.status(400).json({ error: 'Invalid OTP mode.' });
      if (k === 'fixed_delivery_otp' && v && !/^\d{4}$/.test(v)) return res.status(400).json({ error: 'Fixed delivery code must be 4 digits.' });
      if (k === 'payout_methods' && !/^[a-z]{2,12}(,[a-z]{2,12}){0,5}$/.test(String(v))) return res.status(400).json({ error: 'Payout methods: lowercase names separated by commas, e.g. upi,bank.' });
      if (k === 'restaurant_accept_timeout_min' && v !== '' && !(/^\d{1,3}$/.test(String(v)) && +v >= 1 && +v <= 120)) return res.status(400).json({ error: 'Restaurant response time must be 1 to 120 minutes, or empty for no timer.' });
      if (k === 'gps_accuracy_warn_m' && v !== '' && !(/^\d{1,4}$/.test(String(v)) && +v >= 5 && +v <= 5000)) return res.status(400).json({ error: 'GPS accuracy limit must be 5 to 5000 metres, or empty for no limit.' });
      if (k === 'gps_capture_timeout_sec' && !(/^\d{1,3}$/.test(String(v)) && +v >= 5 && +v <= 120)) return res.status(400).json({ error: 'GPS timeout must be 5 to 120 seconds.' });
      if (['rider_base_km_paise', 'rider_route_km_paise'].includes(k) && !(/^\d{1,5}$/.test(String(v)) && +v <= 5000)) return res.status(400).json({ error: 'Per-km rider pay must be ₹0 to ₹50.' });
      if (k === 'delivery_covers_rider' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'delivery_covers_rider must be 0 or 1.' });
      if (k === 'offers_wait_sec' && !(/^\d{1,2}$/.test(String(v)) && +v <= 25)) return res.status(400).json({ error: 'Offer wait must be 0 to 25 seconds.' });
      if (k === 'rider_reject_alert' && !(/^\d{1,2}$/.test(String(v)) && +v >= 1 && +v <= 50)) return res.status(400).json({ error: 'Turn-down review must start at 1 to 50 offers a day.' });
      if (k === 'rider_min_cover_km' && !(/^\d+(\.\d+)?$/.test(String(v)) && +v >= 0 && +v <= 10)) return res.status(400).json({ error: 'Distance covered by the minimum must be 0 to 10 km.' });
      if (k === 'rider_short_km_paise' && !(/^\d{1,4}$/.test(String(v)) && +v <= 2000)) return res.status(400).json({ error: 'Short-trip extra must be ₹0 to ₹20 per km.' });
      if (k === 'rider_route_switch_km' && !(/^\d+(\.\d+)?$/.test(String(v)) && +v > 0 && +v <= 50)) return res.status(400).json({ error: 'The SRSA/ERA switch must be between 0 and 50 km.' });
      if (['rider_per_km_paise', 'rider_min_payout_paise'].includes(k) && v !== '' && !(/^\d{1,6}$/.test(String(v)) && +v <= 100000)) return res.status(400).json({ error: 'Rider pay must be ₹0 to ₹1,000, or empty.' });
      if (k === 'rider_pickup_on' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'rider_pickup_on must be 0 or 1.' });
      if (k === 'rider_pickup_km_paise' && !(/^\d{1,4}$/.test(String(v)) && +v >= 1 && +v <= 5000)) return res.status(400).json({ error: 'Pickup pay must be more than ₹0 and at most ₹50 per km. To stop it, switch it off.' });
      if (k === 'rider_pickup_max_km' && v !== '' && !(/^\d{1,2}(\.\d{1,2})?$/.test(String(v)) && +v > 0 && +v <= 50)) return res.status(400).json({ error: 'Longest paid distance must be more than 0 and at most 50 km, or empty for no limit.' });
      if (k === 'daily_notify_enabled' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'daily_notify_enabled must be 0 or 1.' });
      if (['late_notice_on', 'chat_report_on', 'learn_prep_on', 'admin_feed_on'].includes(k) && !['0', '1'].includes(String(v))) return res.status(400).json({ error: `${k} must be 0 or 1.` });
      if (k === 'stuck_alerts_on' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'stuck_alerts_on must be 0 or 1.' });
      if (STUCK_CHOICES[k] && !STUCK_CHOICES[k].includes(Number(v))) return res.status(400).json({ error: 'Choose one of the listed times.' });
      if (k === 'pay_reminder_on' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'pay_reminder_on must be 0 or 1.' });
      if (k === 'pay_reminder_min' && !PayReminder.REMIND_MINS.includes(Number(v))) return res.status(400).json({ error: 'Choose one of the listed times.' });
      if (k === 'admin_summary_on' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'admin_summary_on must be 0 or 1.' });
      if (k === 'admin_summary_at' && !SUMMARY_TIMES.includes(String(v))) return res.status(400).json({ error: 'Choose one of the listed times.' });
      if (k === 'notify_per_day' && !['1', '2', '3'].includes(String(v))) return res.status(400).json({ error: 'notify_per_day must be 1, 2 or 3.' });
      if (k === 'notify_rain' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'notify_rain must be 0 or 1.' });
      if (k === 'assistant_tone' && !['genz', 'standard'].includes(String(v))) return res.status(400).json({ error: 'Assistant tone must be genz or standard.' });
      if (k === 'rider_area_required' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'rider_area_required must be 0 or 1.' });
      if (k === 'rider_notify_enabled' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'rider_notify_enabled must be 0 or 1.' });
      if (k === 'test_orders_everyone' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'test_orders_everyone must be 0 or 1.' });
      if (k === 'service_radius_km' && v !== '' && !(/^\d{1,3}(\.\d{1,2})?$/.test(String(v)) && +v > 0 && +v <= 200)) return res.status(400).json({ error: 'Service area radius must be more than 0 and at most 200 km, or empty for no limit.' });
      if (k === 'service_center_lat' && v !== '' && !(/^-?\d{1,2}\.\d{3,8}$/.test(String(v)) && Math.abs(+v) <= 90)) return res.status(400).json({ error: 'Latitude looks wrong (e.g. 17.33814).' });
      if (k === 'service_center_lng' && v !== '' && !(/^-?\d{1,3}\.\d{3,8}$/.test(String(v)) && Math.abs(+v) <= 180)) return res.status(400).json({ error: 'Longitude looks wrong (e.g. 78.31310).' });
      if (k === 'service_center_name' && String(v).length > 80) return res.status(400).json({ error: 'Centre name: up to 80 characters.' });
      if (k === 'maintenance_mode' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'maintenance_mode must be 0 or 1.' });
      if (k === 'maintenance_message' && String(v).length > 200) return res.status(400).json({ error: 'Maintenance message: up to 200 characters.' });
      if (k === 'fixed_place_fees' && !['0', '1'].includes(String(v))) return res.status(400).json({ error: 'fixed_place_fees must be 0 or 1.' });
      if (k === 'rider_offer_radius_km' && v !== '' && !(/^\d{1,2}(\.\d{1,2})?$/.test(String(v)) && +v > 0 && +v <= 50)) return res.status(400).json({ error: 'Partner distance must be more than 0 and at most 50 km, or empty for no limit.' });
      if (k === 'batch_radius_km' && !(/^\d{1,2}(\.\d{1,2})?$/.test(String(v)) && +v > 0 && +v <= 20)) return res.status(400).json({ error: 'Nearby distance must be more than 0 and at most 20 km.' });
      if (['delivery_half_above_paise', 'delivery_free_above_paise'].includes(k) && v !== '' && !(/^\d{1,7}$/.test(String(v)) && +v >= 100 && +v <= 1000000)) return res.status(400).json({ error: 'Offer amounts must be ₹1 to ₹10,000, or empty to switch the offer off.' });
      if (['gps_per_km_paise', 'gps_min_fee_paise'].includes(k) && v !== '' && !(/^\d{1,6}$/.test(String(v)) && +v >= 0 && +v <= 100000)) return res.status(400).json({ error: 'Charges must be ₹0 to ₹1,000, or empty.' });
      if (k === 'gps_max_km' && v !== '' && !(/^\d{1,3}(\.\d{1,2})?$/.test(String(v)) && +v > 0 && +v <= 100)) return res.status(400).json({ error: 'Maximum distance must be more than 0 and at most 100 km, or empty.' });
      if (k === 'place_check_m' && !(/^\d{1,4}$/.test(String(v)) && (+v === 0 || (+v >= 30 && +v <= 2000)))) return res.status(400).json({ error: 'Place check distance must be 30 to 2000 metres, or 0 to switch it off.' });
      if (k === 'gps_fix_max_age_min' && !(/^\d{1,3}$/.test(String(v)) && +v >= 1 && +v <= 120)) return res.status(400).json({ error: 'GPS reading age must be 1 to 120 minutes.' });
      if (!['place_check_m', 'admin_summary_at', 'assistant_tone', 'delivery_otp_mode', 'fixed_delivery_otp', 'payout_methods', 'restaurant_accept_timeout_min', 'gps_accuracy_warn_m', 'gps_per_km_paise', 'gps_min_fee_paise', 'gps_max_km', 'delivery_half_above_paise', 'delivery_free_above_paise', 'rider_per_km_paise', 'rider_min_payout_paise', 'rider_base_km_paise', 'rider_route_km_paise', 'rider_route_switch_km', 'rider_min_cover_km', 'rider_short_km_paise', 'rider_reject_alert', 'rider_pickup_max_km', 'delivery_covers_rider', 'offers_wait_sec', 'batch_radius_km', 'rider_offer_radius_km', 'maintenance_message', 'service_radius_km', 'service_center_lat', 'service_center_lng', 'service_center_name'].includes(k) && !/^\d{1,9}$/.test(String(v))) return res.status(400).json({ error: `${k} must be a whole number.` }); }
    const changed = Object.fromEntries(Object.entries(s).filter(([k, v]) => String(getSetting(db, k)) !== String(v)).map(([k, v]) => [k, { from: getSetting(db, k), to: String(v) }]));
    for (const [k, v] of Object.entries(s)) setSetting(db, k, v);
    if (Object.keys(changed).length) audit(db, req, changed.gps_delivery_fee_paise || changed.gps_per_km_paise || changed.gps_min_fee_paise || changed.gps_max_km ? 'settings.gps_fee_change' : 'settings.update', 'settings', null, { changed });      // exact old -> new values
    res.json({ ok: true, changed }); }));
  // own account: e-mail (for password reset) and password change (needs the current password)
  r.put('/me/email', wrap((req, res) => { const d = parse(z.object({ email: EMAIL }), req, res); if (!d) return;
    const cur = db.prepare('SELECT email FROM users WHERE id=?').pluck().get(req.user.id); if (cur !== d.email) db.prepare('UPDATE users SET email=?, email_verified_at=NULL WHERE id=?').run(d.email, req.user.id); audit(db, req, 'admin.email_update', 'user', req.user.id); res.json({ ok: true, verify: cur !== d.email }); }));
  r.post('/me/password', fresh, wrap((req, res) => { const d = parse(z.object({ password: z.string().min(10, 'Use at least 10 characters.').max(128) }), req, res); if (!d) return;
    db.prepare('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?').run(bcrypt.hashSync(d.password, 12), req.user.id);
    audit(db, req, 'admin.password_change', 'user', req.user.id); res.json({ ok: true }); }));
  // main admin edits another admin's name / e-mail
  r.put('/admins/:id(\\d+)', wrap((req, res) => { if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    const d = parse(z.object({ name: z.string().trim().min(1).max(80).optional(), email: EMAIL.optional() }), req, res); if (!d) return;
    const u = db.prepare("SELECT id FROM users WHERE id=? AND role='admin'").get(req.params.id); if (!u) return res.status(404).json({ error: 'Admin not found.' });
    if (d.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(d.name, u.id); if (d.email) db.prepare("UPDATE users SET email=?, email_verified_at=CASE WHEN email=? THEN email_verified_at ELSE NULL END WHERE id=?").run(d.email, d.email, u.id);
    audit(db, req, 'admin.update', 'user', u.id, { name: d.name, email: !!d.email }); res.json({ ok: true }); }));
  // choose the main admin (only the current main admin, or anyone while none is set); must be an active admin
  r.put('/admins/main', fresh, wrap((req, res) => { if (!isMain(req)) return res.status(403).json({ error: MAIN_ONLY });
    let p = String(req.body?.phone || '').replace(/[\s-]/g, ''); if (/^\d{10}$/.test(p)) p = '+91' + p;
    if (!db.prepare("SELECT 1 FROM users WHERE phone=? AND role='admin' AND active=1").get(p)) return res.status(400).json({ error: 'That number is not an active admin. Add them as an admin first.' });
    setSetting(db, 'main_admin_phone', p); audit(db, req, 'admin.main_set', 'setting', 'main_admin_phone', { phone: p }); res.json({ ok: true }); }));
  // Admin team: every admin login with how much they have done and when they last acted (from the audit log)
  r.get('/admins', (req, res) => res.json({ me: req.user.id, main_phone: mainPhone() || null, can_manage: isMain(req), email_ready: mailReady(), admins: db.prepare(`SELECT u.id,u.name,u.phone,u.email,u.username,u.active,u.mfa_enabled,u.created_at,(u.email_verified_at IS NOT NULL) AS email_verified,(u.phone_verified_at IS NOT NULL) AS phone_verified,
      (SELECT COUNT(*) FROM audit_logs a WHERE a.actor_user_id=u.id) AS actions, (SELECT MAX(a.created_at) FROM audit_logs a WHERE a.actor_user_id=u.id) AS last_action
      FROM users u WHERE u.role='admin' ORDER BY u.id`).all() }));
  // Audit log: who did what, on whom. ?actor=<admin id> for one admin, ?kind=decisions for approvals / rejections / cancellations / refunds / payouts.
  const DECISION = "(a.action LIKE '%approve%' OR a.action LIKE '%reject%' OR a.action LIKE '%suspend%' OR a.action LIKE '%corrections%' OR a.action LIKE '%cancel%' OR a.action LIKE 'refund%' OR a.action LIKE 'cashout%' OR a.action LIKE 'user.active%' OR a.action LIKE 'user.password_reset%' OR a.action LIKE 'order.restaurant_%')";
  r.get('/audit', (req, res) => {
    const actor = /^\d+$/.test(String(req.query.actor || '')) ? Number(req.query.actor) : null, dec = req.query.kind === 'decisions', lim = Math.min(Number(req.query.limit) || 200, 500);
    const logs = db.prepare(`SELECT a.id,a.action,a.target_type,a.target_id,a.actor_role,a.metadata,a.created_at,u.name AS actor,u.phone AS actor_phone,
        CASE a.target_type WHEN 'rider' THEN (SELECT name FROM users WHERE id=a.target_id) WHEN 'user' THEN (SELECT name || ' (' || role || ')' FROM users WHERE id=a.target_id)
          WHEN 'restaurant' THEN (SELECT name FROM restaurants WHERE id=a.target_id) WHEN 'order' THEN (SELECT order_code FROM orders WHERE id=a.target_id)
          WHEN 'refund' THEN (SELECT o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id WHERE f.id=a.target_id)
          WHEN 'cashout' THEN (SELECT c.account_type || ' payout ₹' || (c.amount_paise / 100) FROM cashout_requests c WHERE c.id=a.target_id) ELSE NULL END AS target_name
      FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE (? IS NULL OR a.actor_user_id=?) ${dec ? 'AND ' + DECISION : ''} ORDER BY a.id DESC LIMIT ?`).all(actor, actor, lim)
      .map((l) => { let m = null; try { m = l.metadata ? JSON.parse(l.metadata) : null; } catch { m = null; } return { ...l, metadata: undefined, note: m?.note || m?.reason || null, order_code: m?.order_code || null }; });
    res.json({ logs });
  });
  return r;
}
