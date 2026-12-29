import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { authenticate, requireRole } from '../auth.js';
import { config } from '../config.js';
import { perKmRate, straightM, quote, createOrder, settlePayment, eligibleRiderCount, reopenDue, getSetting, deliveryCodeFor, NO_RIDER_MSG } from '../services/core.js';
import { send, parse, wrap, wrapA } from './util.js';
import * as Pricing from '../services/distancePricing.js';
import { addressPoint, placeCheckM, gapToPlace } from '../services/core.js';
import { serviceArea, thirdOrderOffers, prepFactor, realPrep } from '../services/core.js';
import * as Addr from '../services/addresses.js';
import { logQuestion, feedback as chatFeedback } from '../services/chatbot.js';
import { customerRefund, submitUpi } from '../services/refunds.js';
import * as Coupons from '../services/coupons.js';
import * as PhonePe from '../services/phonepe.js';
import * as Razorpay from '../services/razorpay.js';
import * as Chat from '../services/chat.js';
import { loginChannel } from '../otpProviders.js';
import { providerName } from '../services/routing.js';
import { availability } from '../services/hours.js';
import * as Support from '../services/support.js';
import { deletionBlockers, deleteCustomerAccount } from '../services/accountDeletion.js';
import { freshness, WEAK_M } from '../services/tracking.js';
import { BUSINESS } from './site.js';
import { currentWeather } from '../services/weather.js';
import { homeDishes } from '../services/homeDishes.js';
import { logSearch } from '../services/growthReports.js';
import * as Feedback from '../services/feedback.js';

// An order always goes to one of the customer's own saved GPS addresses, and the customer confirms that delivery point.
const cartSchema = z.object({ restaurant_id: z.number().int(), items: z.array(z.object({ id: z.number().int(), qty: z.number().int() })).max(30),
  address_id: z.number({ required_error: 'Choose a delivery address.', invalid_type_error: 'Choose a delivery address.' }).int().positive(),
  confirm_destination: z.boolean().optional(), instructions: z.string().max(300).optional(), coupon: z.string().max(30).optional(),
  // the phone's location when "Place order" was tapped: checked only for a place from the list (is the customer there?)
  here: z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180), accuracy_m: z.number().finite().min(0).max(100000), captured_at: z.union([z.string(), z.number()]) }).optional() });   // unknown fields (e.g. a client-sent total) are ignored; prices come from the server
const qIn = (d, address, route) => ({ restaurantId: d.restaurant_id, items: d.items, address, instructions: d.instructions, route, coupon: d.coupon || null });
const breakdown = (q) => ({ delivery_type: q.feeSource, delivery_location: q.dest.locationName, delivery_fee_before_offers_paise: q.baseDeliveryFee,
  delivery_pricing: q.pricing, delivery_distance_km: q.distanceM == null ? null : Math.round(q.distanceM / 10) / 100, delivery_fallback: q.pricing === 'distance_fallback', items_paise: q.base + q.markup, delivery_paise: q.delivery, delivery_offer: q.deliveryOffer, surge_paise: q.surge, tax_paise: q.tax, discount_paise: q.discount, coupon_code: q.coupon?.code ?? q.offerCode ?? null, offer: q.offerCode ? { code: q.offerCode, label: '3rd order offer', word: q.offer3.word } : null, offer_hint: q.offerHint ?? null, offer_hint_price_paise: q.offerHintPrice, coupon_error: q.couponError, total_paise: q.total, prep_min: q.prepMin, delivery_min: q.deliveryMin, trip_km: q.trip?.km ?? null, trip_by_road: q.trip?.byRoad ?? null,
  lines: q.lines.map(l => ({ name: l.name, qty: l.qty, price_paise: l.price })) });

// maintenance mode (admin setting): customers cannot quote or place new orders; tracking, support and the other portals keep working
export const MAINT_DEFAULT = 'We are making Pakka Local better. Ordering will be back shortly. Orders already placed will still be delivered.';
export const maintenance = (db) => (getSetting(db, 'maintenance_mode') === '1' ? { message: (getSetting(db, 'maintenance_message') || '').trim() || MAINT_DEFAULT } : null);
export function publicRoutes(db) {
  const r = Router();
  // connection check: answers after s seconds (max 25), to see whether the hosting keeps long requests open
  r.get('/wait', async (req, res) => { const s = Math.min(Math.max(Number(req.query.s) || 0, 0), 25); await new Promise((ok) => setTimeout(ok, s * 1000)); res.json({ waited: s }); });
  r.get('/offers/third', (req, res) => res.json(thirdOrderOffers(db, null)));      // guests: the 3rd-order offers (Anupama ₹39, 10x Shawarma ₹69)
  r.get('/config', (req, res) => res.json({ deliveryOffers: { half_above_paise: Number(getSetting(db, 'delivery_half_above_paise')) || null, free_above_paise: Number(getSetting(db, 'delivery_free_above_paise')) || null }, maintenance: maintenance(db), loginChannel: loginChannel(), emailLogin: !!config.emailOtp.enabled, testPayments: config.sandboxPayments, paymentsAvailable: config.sandboxPayments || config.onlinePayments, gateway: config.onlinePayments ? { provider: config.paymentProvider, test: config.gatewayTest } : null, ridersAvailable: eligibleRiderCount(db) > 0, noRiderMessage: NO_RIDER_MSG, business: { name: BUSINESS.name, phone: BUSINESS.phone, email: BUSINESS.email, address: BUSINESS.address || null } }));
  // weather at the service area (cached on the server), only to set the app's look; null when unknown
  r.get('/weather', async (req, res) => { res.set('Cache-Control', 'public, max-age=300'); res.json({ weather: await currentWeather(db).catch(() => null) }); });
  // places on the list (no map points are sent). With ?restaurant_id= each place gets the estimated distance and charge from that
  // restaurant (straight line x the per-km rate, rounded to the rupee); the bill always shows the exact charge.
  r.get('/locations', (req, res) => { const rate = perKmRate(db), rid = Number(req.query.restaurant_id) || 0;
    const rp = rid ? db.prepare('SELECT pickup_lat AS lat, pickup_lng AS lng FROM restaurants WHERE id=? AND approved=1 AND admin_visible=1').get(rid) : null;
    const fixed = getSetting(db, 'fixed_place_fees') === '1';      // older fixed prices only if switched back on
    const area = serviceArea(db);      // places outside the service area are not offered
    res.json({ per_km_paise: rate, service_area: area ? { km: area.km, name: area.name } : null, locations: db.prepare('SELECT id,name,kind,address,area,distance_km,delivery_fee_paise,lat,lng FROM delivery_locations WHERE active=1 ORDER BY name').all().filter((x) => !area || x.lat == null || straightM(area, x) / 1000 <= area.km).map(({ lat, lng, delivery_fee_paise, ...l }) => {
      if (fixed) l.delivery_fee_paise = delivery_fee_paise;
      if (!rp || rp.lat == null || lat == null) return l; const m = straightM(rp, { lat, lng });
      return { ...l, est_km: Math.round(m / 100) / 10, est_fee_paise: Math.max(Number(getSetting(db, 'gps_min_fee_paise')) || rate, Math.round(m * rate / 1000 / 100) * 100) }; }) }); });
  // what customers see: open only when the switch is on, it is within today's hours and the location is confirmed
  // each restaurant's own dish photos (available dishes, best sellers first), for its card on Home and the top of its page; worked out at most once a minute
  let picsAt = 0, picsMap = new Map();
  const dishPics = (id) => { if (config.isTest || Date.now() - picsAt > 60_000) { picsMap = new Map(); picsAt = Date.now();
      const all = new Map();      // best sellers first; one dish per menu section before a second from the same section, so the three photos differ
      for (const x of db.prepare(`SELECT f.restaurant_id AS rid, f.image_path AS p, f.category_id AS c FROM food_items f LEFT JOIN (SELECT oi.food_item_id AS id, SUM(oi.qty) AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.status='DELIVERED' GROUP BY oi.food_item_id) s ON s.id=f.id
        WHERE f.deleted=0 AND f.available=1 AND f.image_path IS NOT NULL AND f.image_path<>'' ORDER BY f.restaurant_id, COALESCE(s.n,0) DESC, f.id`).all()) { if (!all.has(x.rid)) all.set(x.rid, []); all.get(x.rid).push(x); }
      for (const [rid, l] of all) { const seen = new Set(), out = [];
        for (const x of l) if (out.length < 3 && !seen.has(x.c) && !out.includes(x.p)) { seen.add(x.c); out.push(x.p); }
        for (const x of l) if (out.length < 3 && !out.includes(x.p)) out.push(x.p);
        picsMap.set(rid, out); } }
    return picsMap.get(id) || []; };
  const openInfo = (id) => { const a = availability(db, id); return { is_open: a.open ? 1 : 0, closed_reason: a.open ? null : a.reason, today_hours: a.today ?? null, next_open_at: a.next_open_at ?? null }; };
  r.get('/restaurants', (req, res) => { reopenDue(db);
    res.json({ restaurants: db.prepare(`SELECT r.id,r.name,r.description,r.cuisine,r.logo_path,r.image_path,r.rating,r.packing_buffer_min, COALESCE(s.is_open,0) AS is_open, s.reopen_at, s.reopen_mode,
      (SELECT MIN(prep_time_min) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0) AS min_prep, (SELECT CAST(AVG(prep_time_min) AS INTEGER) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0 AND f.available=1) AS avg_prep, r.rating_count, r.operating_info, r.opens_at, r.closes_at, r.min_order_paise, ROUND(r.pickup_lat, 4) AS lat, ROUND(r.pickup_lng, 4) AS lng, r.free_delivery_above_paise,
      (SELECT substr(group_concat(f.name, ' | '), 1, 4000) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0 AND f.available=1) AS dish_names,
      (SELECT COUNT(*) > 0 AND SUM(f.diet = 'veg') = COUNT(*) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0 AND f.available=1) AS veg_only, (SELECT COUNT(*) FROM food_items f WHERE f.restaurant_id=r.id AND f.deleted=0 AND f.available=1 AND f.diet='veg') AS veg_count FROM restaurants r LEFT JOIN restaurant_operating_status s ON s.restaurant_id=r.id
      WHERE r.approved=1 AND r.admin_visible=1 ORDER BY r.name`).all().map((x) => ({ ...x, ...openInfo(x.id), pics: dishPics(x.id), eta_min: x.avg_prep ? realPrep(db, x.id, x.avg_prep + x.packing_buffer_min) + Number(getSetting(db, 'rider_to_restaurant_min')) + Number(getSetting(db, 'default_delivery_min')) : null })).sort((a, b) => b.is_open - a.is_open) }); });
  // what was searched and whether anything was found (words only, nothing about the person), for the admin's search report
  r.post('/searched', rateLimit({ windowMs: 60_000, max: config.isTest ? 1000 : 90, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests.' } }), (req, res) => {
    try { if (typeof req.body?.q === 'string') logSearch(db, req.body.q.slice(0, 80), req.body.found === true); } catch { /* counting must never disturb the search */ } res.json({ ok: true }); });
  // home rows (budget, suggestions for guests): see services/homeDishes.js
  r.get('/home-dishes', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(homeDishes(db, { veg: req.query.veg === '1' })); });
  r.get('/restaurants/:id/menu', (req, res) => {
    const rest = db.prepare('SELECT r.id,r.name,r.description,r.cuisine,r.logo_path,r.image_path,r.markup_paise,r.operating_info,r.opens_at,r.closes_at,r.min_order_paise,r.free_delivery_above_paise,r.rating,r.rating_count,COALESCE(s.is_open,0) AS is_open FROM restaurants r LEFT JOIN restaurant_operating_status s ON s.restaurant_id=r.id WHERE r.id=? AND r.approved=1 AND r.admin_visible=1').get(req.params.id);
    if (!rest) return res.status(404).json({ error: 'Restaurant not found.' });
    Object.assign(rest, openInfo(rest.id), { pics: dishPics(rest.id) });
    const items = db.prepare('SELECT id,name,description,image_path,base_price_paise,markup_paise,prep_time_min,available,category_id,diet,no_photo FROM food_items WHERE restaurant_id=? AND deleted=0 AND NOT (available=0 AND (image_path IS NULL OR base_price_paise=0)) ORDER BY available DESC, name').all(rest.id)
      .map(i => ({ ...i, price_paise: i.base_price_paise + (i.markup_paise ?? rest.markup_paise), base_price_paise: undefined, markup_paise: undefined }));      // customers see menu prices only (markup is admin-only)
    const pf = prepFactor(db, rest.id); if (pf) for (const i of items) i.prep_time_min = realPrep(db, rest.id, i.prep_time_min, pf);      // how long it really takes there, not only what was typed
    const categories = db.prepare('SELECT id,name FROM food_categories WHERE restaurant_id=? ORDER BY sort_order, name').all(rest.id);
    res.json({ restaurant: { ...rest, markup_paise: undefined, service_area: undefined }, items, categories });
  });
  return r;
}

export function customerRoutes(db) {
  const r = Router(), auth = authenticate(db);
  r.use(auth, requireRole('customer'));
  // the same home rows, with suggestions from this customer's own orders
  r.get('/home-dishes', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(homeDishes(db, { customerId: req.user.id, veg: req.query.veg === '1' })); });
  // staging: allow-listed testers, or every customer while admin has test ordering open to everyone (never on production: no test payments there)
  const sandboxTester = (req) => config.appEnv !== 'staging' || getSetting(db, 'test_orders_everyone') === '1' || config.sandboxPhones.includes(req.user.phone);
  // Gender is the customer's own choice (optional); it only picks the boy or the girl in the order pictures
  const genderOf = (id) => db.prepare('SELECT gender FROM customers WHERE user_id=?').pluck().get(id) || null;
  r.put('/gender', (req, res) => { const g = req.body?.gender ?? null; if (g !== null && !['male', 'female'].includes(g)) return res.status(400).json({ error: 'Choose Male or Female.' });
    db.prepare('INSERT INTO customers (user_id, gender) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET gender=excluded.gender').run(req.user.id, g); res.json({ ok: true, gender: g }); });
  r.get('/me', (req, res) => res.json({ user: { id: req.user.id, name: req.user.name, phone: req.user.phone, gender: genderOf(req.user.id) } }));
  // delete my account (Google Play rule): what would stop it now, and the deletion itself (the customer types DELETE to confirm)
  r.get('/account/delete', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ blockers: deletionBlockers(db, req.user.id) }); });
  r.post('/account/delete', wrap((req, res) => { if (String(req.body?.confirm || '').trim().toUpperCase() !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.' });
    send(res, deleteCustomerAccount(db, req.user, req.body?.reason)); }));
  // ---------- saved delivery addresses (own addresses only; every query is scoped to the signed-in customer) ----------
  const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store, private'); next(); };
  // ---------- help & support: assistant + tickets with the Pakka Local team ----------
  r.post('/support/assistant', noStore, wrapA(async (req, res) => { const { kind, ...a } = await Support.assistantSmart(db, req.user, req.body?.q, req.body?.history);
    res.json({ ...a, log_id: logQuestion(db, req.user, req.body?.q, kind) }); }));
  r.post('/support/assistant/feedback', noStore, wrap((req, res) => send(res, chatFeedback(db, req.user, req.body?.id, !!req.body?.solved))));
  r.post('/support/assistant/unresolved', noStore, wrap((req, res) => res.json(Support.unresolved(db, req.user))));
  r.get('/support/order/:code', noStore, (req, res) => send(res, Support.orderHelp(db, req.user, req.params.code)));
  r.post('/support/issue', noStore, wrap((req, res) => send(res, Support.reportIssue(db, req.user, req.body || {}), 201)));
  r.get('/support/topics', noStore, (req, res) => res.json({ topics: Support.TOPICS }));
  r.get('/support/tickets', noStore, (req, res) => res.json(Support.listMine(db, req.user)));
  r.post('/support/tickets', noStore, wrap((req, res) => send(res, Support.create(db, req.user, req.body || {}), 201)));
  r.get('/support/tickets/:ref', noStore, (req, res) => send(res, Support.getMine(db, req.user, req.params.ref)));
  r.post('/support/tickets/:ref/messages', noStore, wrap((req, res) => send(res, Support.customerSend(db, req.user, req.params.ref, req.body?.body), 201)));
  r.get('/addresses', noStore, (req, res) => res.json({ addresses: Addr.list(db, req.user.id), policy: Addr.gpsPolicy(db), max: Addr.MAX_ADDRESSES, place_check_m: placeCheckM(db),
    gps_fee_paise: Number(getSetting(db, 'gps_delivery_fee_paise')), gps_per_km_paise: perKmRate(db), gps_min_fee_paise: Number(getSetting(db, 'gps_min_fee_paise')) || null }));      // fixed charge for places not on the list (shown before choosing)
  r.post('/addresses', noStore, wrap((req, res) => send(res, Addr.create(db, req.user.id, req.body), 201)));
  r.put('/addresses/:id(\\d+)', noStore, wrap((req, res) => send(res, Addr.update(db, req.user.id, Number(req.params.id), req.body))));
  r.delete('/addresses/:id(\\d+)', noStore, wrap((req, res) => send(res, Addr.remove(db, req.user.id, Number(req.params.id)))));
  // A place from the list counts only when the phone is there (within place_check_m). Farther away the order is refused and the
  // customer is offered their current location as a new address. Not checked for GPS addresses or when the admin switched it off.
  const placeCheck = (d, a) => { const lim = placeCheckM(db); if (a.kind !== 'listed' || !lim) return null;
    const loc = db.prepare('SELECT * FROM delivery_locations WHERE id=?').get(a.delivery_location_id), h = d.here;
    if (!loc || gapToPlace(loc, loc) == null) return null;                                  // the place has no map point: nothing to compare with
    if (!h) return { error: `Allow location so we can check that you are at ${loc.name}.`, status: 400, code: 'HERE_REQUIRED', place: loc.name };
    const t = typeof h.captured_at === 'number' ? h.captured_at : Date.parse(String(h.captured_at));
    if (!Number.isFinite(t) || Math.abs(Date.now() - t) > 5 * 60_000) return { error: 'Your location reading is old. Tap Place order again.', status: 400, code: 'HERE_STALE' };
    const gap = gapToPlace(loc, h); if (gap == null) return { error: 'Your phone returned an invalid location. Try again.', status: 400, code: 'HERE_STALE' };
    if (gap <= lim) return { ok: true, gap, acc: h.accuracy_m };
    if (h.accuracy_m > lim) return { error: `Your phone’s location is not accurate enough right now (about ±${Math.round(h.accuracy_m)} m). Turn on GPS, go near a window and try again.`, status: 400, code: 'WEAK_GPS' };
    return Addr.notAtPlace(db, loc, h); };
  const withAddress = (d, req, res) => { const a = Addr.forOrder(db, req.user.id, d.address_id); if (!a) { res.status(404).json({ error: 'That address was not found. Choose or add a delivery address.', code: 'ADDRESS_REQUIRED' }); return null; } return a; };
  // Road distance (only when distance pricing is on): restaurant pickup point -> the address's map point, looked up here on the server.
  // road distance: for distance pricing, and also for the delivery-time estimate whenever a routing service exists
  const routeFor = async (d, a) => { if (!Pricing.getConfig(db).enabled && providerName() === 'none') return undefined; const ap = addressPoint(db, a); if (ap.error) return { distance_m: null, reason: 'invalid_delivery_point' }; return Pricing.routeFor(db, d.restaurant_id, ap.point); };
  r.get('/offers/third', wrap((req, res) => res.json(thirdOrderOffers(db, req.user.id))));
  r.get('/coupons', wrap((req, res) => res.json({ coupons: Coupons.visibleCoupons(db, req.user.id, req.query.restaurant_id ? Number(req.query.restaurant_id) : null) })));
  const inMaint = (res) => { const m = maintenance(db); if (m) res.status(503).json({ error: m.message, code: 'MAINTENANCE' }); return !!m; };
  r.post('/quote', wrapA(async (req, res) => { if (inMaint(res)) return; const d = parse(cartSchema, req, res); if (!d) return; const a = withAddress(d, req, res); if (!a) return; const q = quote(db, { ...qIn(d, a, await routeFor(d, a)), customerId: req.user.id }); q.error ? send(res, q) : res.json(breakdown(q)); }));
  r.post('/orders', wrapA(async (req, res) => {
    if (inMaint(res)) return;
    // Orders need a payment method: PhonePe (when its keys are set) or, on test environments, simulated payments.
    if (!config.sandboxPayments && !config.onlinePayments) return res.status(503).json({ error: 'Online ordering is not open yet. Please check back soon.', code: 'ORDERING_CLOSED' });
    if ((config.sandboxPayments || config.phonepeTest) && !sandboxTester(req)) return res.status(403).json({ error: 'This test environment only accepts orders from approved tester numbers.', code: 'NOT_A_TESTER' });
    const d = parse(cartSchema, req, res); if (!d) return;
    if (d.confirm_destination !== true) return res.status(400).json({ error: 'Confirm the delivery point before paying.', code: 'CONFIRM_DESTINATION' });
    const a = withAddress(d, req, res); if (!a) return;
    const here = placeCheck(d, a); if (here?.error) return send(res, here);
    const c = createOrder(db, { id: req.user.id, name: req.user.name, phone: req.user.phone }, qIn(d, a, await routeFor(d, a)));      // distance re-checked here, never taken from the browser
    if (c.error) return send(res, c);
    if (here?.ok) db.prepare('UPDATE orders SET dest_here_m=?, dest_here_acc_m=? WHERE order_code=?').run(here.gap, Math.round(here.acc), c.order.order_code);
    res.status(201).json({ order_code: c.order.order_code, total_paise: c.order.total_paise, payment: { provider: config.onlinePayments ? config.paymentProvider : 'sandbox', test: config.onlinePayments ? config.gatewayTest : true, status: 'PENDING' } });
  }));
  // PhonePe: start (or resume) the checkout for an unpaid order; the browser is sent to PhonePe's payment page
  const myPayment = (req) => db.prepare("SELECT o.id, o.order_code, o.status, o.total_paise, p.status AS pay_status, p.provider, p.raw_response, p.created_at AS pay_at FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.order_code=? AND o.customer_id=?").get(req.params.code, req.user.id);
  // the pay window: a pending payment expires payment_timeout_min (10) minutes after the order was placed
  const payWindow = (o) => { const ms = Number(getSetting(db, 'payment_timeout_min')) * 60_000, end = Date.parse(o.pay_at) + ms; return { expires_at: new Date(end).toISOString(), left_sec: Math.max(0, Math.floor((end - Date.now()) / 1000)) }; };
  const EXPIRED = { error: 'The time to pay for this order is over, so it has expired. Please order again from your cart.', code: 'PAYMENT_EXPIRED' };
  r.post('/payments/phonepe/:code/start', wrapA(async (req, res) => {
    if (!config.onlinePayments) return res.status(404).json({ error: 'Not found.' });
    const o = myPayment(req); if (!o || o.provider !== 'phonepe') return res.status(404).json({ error: 'Order not found.' });
    if (o.status !== 'PAYMENT_PENDING' || o.pay_status !== 'PENDING') return res.status(409).json({ error: 'This order is no longer waiting for payment.', code: 'NOT_PAYABLE', status: o.status });
    if (payWindow(o).left_sec < 15) { try { await PhonePe.reconcile(db, o.order_code, { expire: true }); } catch (e) { console.error('phonepe expiry:', e.message); } return res.status(409).json(EXPIRED); }
    let saved = null; try { saved = JSON.parse(o.raw_response || 'null'); } catch { saved = null; }
    if (saved?.redirectUrl && Date.now() - Number(saved.at || 0) < 12 * 60_000) return res.json({ redirect_url: saved.redirectUrl });      // same checkout, still valid
    const site = config.publicSiteUrl || `https://${req.get('host')}`;
    let r2; try { r2 = await PhonePe.createPayment({ merchantOrderId: o.order_code, amount: o.total_paise, redirectUrl: `${site}/pay/return/${o.order_code}`, phone: req.user.phone }); }
    catch (e) { console.error('phonepe pay:', e.message); return res.status(502).json({ error: `Payment could not start: ${e.stage === 'sign-in' ? 'PhonePe sign-in failed' : 'PhonePe did not answer'}. Please try again in a minute.`, code: e.stage === 'sign-in' ? 'GATEWAY_AUTH' : 'GATEWAY_DOWN' }); }
    if (r2.error) { console.error('phonepe pay:', r2.error); return res.status(502).json({ error: `Payment could not start (PhonePe: ${r2.code}). Please try again.`, code: 'GATEWAY_ERROR' }); }
    db.prepare("UPDATE payments SET raw_response=?, updated_at=? WHERE merchant_order_id=? AND status='PENDING'").run(JSON.stringify({ redirectUrl: r2.redirectUrl, orderId: r2.orderId, at: Date.now() }), new Date().toISOString(), o.order_code);
    res.json({ redirect_url: r2.redirectUrl });
  }));
  // Razorpay step 1: create (or reuse) the Razorpay order for this unpaid order; the browser opens Razorpay's checkout with it.
  // Only the public key id is sent to the browser; the secret never leaves the server.
  r.post('/payments/razorpay/:code/start', wrapA(async (req, res) => {
    if (!config.onlinePayments || config.paymentProvider !== 'razorpay') return res.status(404).json({ error: 'Not found.' });
    const o = myPayment(req); if (!o || o.provider !== 'razorpay') return res.status(404).json({ error: 'Order not found.' });
    if (o.status !== 'PAYMENT_PENDING' || o.pay_status !== 'PENDING') return res.status(409).json({ error: 'This order is no longer waiting for payment.', code: 'NOT_PAYABLE', status: o.status });
    const win = payWindow(o);
    // too little time left to pay: check Razorpay once (a payment may have just gone through), otherwise the order expires now
    if (win.left_sec < 15) { try { await Razorpay.reconcile(db, o.order_code, { expire: win.left_sec === 0 }); } catch (e) { console.error('razorpay expiry:', e.message); } return res.status(409).json(EXPIRED); }
    let saved = null; try { saved = JSON.parse(o.raw_response || 'null'); } catch { saved = null; }
    let rid = saved?.rzpOrderId;
    if (!rid) {
      let c2; try { c2 = await Razorpay.createOrder({ amount: o.total_paise, receipt: o.order_code, notes: { order_code: o.order_code } }); }
      catch (e) { console.error('razorpay order:', e.message); return res.status(502).json({ error: 'Could not reach Razorpay. Please try again.', code: 'GATEWAY_DOWN' }); }
      if (c2.error) { console.error('razorpay order:', c2.error); return res.status(c2.status === 400 ? 400 : 502).json({ error: c2.auth ? 'Payment could not start: Razorpay refused the payment keys. Please try again later.' : 'Payment could not start. Please try again.', code: c2.auth ? 'GATEWAY_AUTH' : 'GATEWAY_ERROR' }); }
      rid = c2.id;
      db.prepare("UPDATE payments SET raw_response=?, updated_at=? WHERE merchant_order_id=? AND status='PENDING'").run(JSON.stringify({ rzpOrderId: rid, at: Date.now() }), new Date().toISOString(), o.order_code);
    }
    res.json({ key_id: config.razorpay.keyId, order_id: rid, amount: o.total_paise, currency: 'INR', name: 'Pakka Local', description: `Order ${o.order_code}`,
      prefill: { contact: req.user.phone || '', name: req.user.name || '' }, test: config.gatewayTest, expires_at: win.expires_at, timeout_sec: win.left_sec });
  }));
  // Razorpay step 2: the browser hands back the three values; the signature must match AND Razorpay must say the order is paid.
  r.post('/payments/razorpay/:code/verify', wrapA(async (req, res) => {
    if (!config.onlinePayments || config.paymentProvider !== 'razorpay') return res.status(404).json({ error: 'Not found.' });
    const o = myPayment(req); if (!o || o.provider !== 'razorpay') return res.status(404).json({ error: 'Order not found.' });
    const b = req.body || {}, oid = String(b.razorpay_order_id || ''), pid = String(b.razorpay_payment_id || ''), sig = String(b.razorpay_signature || '');
    if (!oid || !pid || !sig) return res.status(400).json({ error: 'Payment details are missing.', code: 'MISSING_FIELDS' });
    let saved = null; try { saved = JSON.parse(o.raw_response || 'null'); } catch { saved = null; }
    if (o.pay_status === 'PENDING' && saved?.rzpOrderId !== oid) return res.status(400).json({ error: 'This payment does not belong to this order.', code: 'ORDER_MISMATCH' });
    if (!Razorpay.signatureOk(oid, pid, sig)) return res.status(400).json({ error: 'Payment could not be verified.', code: 'BAD_SIGNATURE' });
    if (o.pay_status === 'PENDING') { try { await Razorpay.reconcile(db, o.order_code); } catch (e) { console.error('razorpay verify:', e.message); } }
    const now = myPayment(req); res.json({ order_status: now.status, payment_status: now.pay_status });
  }));
  // is this order paid? Always asks the gateway (never trusts the browser). Used after PhonePe sends the customer back, and by the
  // app every few seconds while Razorpay's window is open, so at most one Razorpay check per order every 2 seconds.
  const lastAsk = new Map();
  r.get('/payments/phonepe/:code/status', wrapA(async (req, res) => {
    const o = myPayment(req); if (!o) return res.status(404).json({ error: 'Order not found.' });
    const t = Date.now(), fresh = o.provider === 'razorpay' && t - (lastAsk.get(o.order_code) || 0) < 2000;
    if (!fresh) { lastAsk.set(o.order_code, t); if (lastAsk.size > 5000) lastAsk.clear(); }
    if (!fresh && config.onlinePayments && o.pay_status === 'PENDING' && ['phonepe', 'razorpay'].includes(o.provider)) { try { await (o.provider === 'razorpay' ? Razorpay : PhonePe).reconcile(db, o.order_code, { expire: true }); } catch (e) { console.error(`${o.provider} status:`, e.message); } }
    const now = myPayment(req); res.json({ order_status: now.status, payment_status: now.pay_status });
  }));
  // SANDBOX ONLY: stands in for the PhonePe checkout page + signed webhook while testing.
  r.post('/payments/sandbox/:code/complete', wrap((req, res) => {
    if (!config.sandboxPayments || !sandboxTester(req)) return res.status(404).json({ error: 'Not found.' });
    const o = db.prepare('SELECT order_code FROM orders WHERE order_code=? AND customer_id=?').get(req.params.code, req.user.id);
    if (!o) return res.status(404).json({ error: 'Order not found.' });
    const ok = req.body?.outcome === 'success';
    send(res, settlePayment(db, o.order_code, ok ? 'SUCCESS' : 'FAILED', `SBX-${Date.now()}`, { sandbox: true }));
  }));
  r.get('/orders', (req, res) => res.json({ orders: db.prepare(`SELECT o.order_code,o.status,o.total_paise,o.created_at,o.eta_at,o.restaurant_id,r.name AS restaurant,r.logo_path,r.image_path AS restaurant_image,
      (SELECT group_concat(qty || ' × ' || name, ', ') FROM order_items i WHERE i.order_id=o.id) AS summary FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
    WHERE o.customer_id=? ORDER BY o.id DESC LIMIT 50`).all(req.user.id) }));
  // the customer adds (or corrects) the UPI ID for a refund the system already started; it never starts one
  r.post('/orders/:code/refund-upi', wrap((req, res) => send(res, submitUpi(db, req.user.id, req.params.code, req.body || {}))));
  // order chat with the assigned delivery partner (this customer's own order only)
  r.get('/orders/:code/messages', (req, res) => send(res, Chat.list(db, req.user, req.params.code, { after: req.query.after })));
  r.post('/orders/:code/messages', wrap((req, res) => send(res, Chat.send(db, req.user, req.params.code, req.body?.body), 201)));
  r.get('/orders/:code', (req, res) => {
    const o = db.prepare('SELECT o.*, r.name AS restaurant_name, r.image_path AS restaurant_image FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.order_code=? AND o.customer_id=?').get(req.params.code, req.user.id);
    if (!o) return res.status(404).json({ error: 'Order not found.' });
    const out = { order_code: o.order_code, status: o.status, restaurant_id: o.restaurant_id, restaurant: o.restaurant_name, restaurant_image: o.restaurant_image, dest_text: o.dest_text, instructions: o.instructions, eta_at: o.eta_at, created_at: o.created_at,
      destination: { kind: o.dest_kind, location_name: o.dest_location_name, coord_source: o.dest_coord_source, label: o.dest_label, place_name: o.dest_place_name, building: o.dest_building, block: o.dest_block, floor: o.dest_floor, room: o.dest_room, entrance: o.dest_entrance, landmark: o.dest_landmark,
        lat: o.dest_lat, lng: o.dest_lng, accuracy_m: o.dest_accuracy_m, captured_at: o.dest_captured_at },          // the customer's own order only
      items_paise: o.items_base_paise + o.markup_paise, delivery_paise: o.delivery_paise, surge_paise: o.surge_paise, tax_paise: o.tax_paise, discount_paise: o.discount_paise, coupon_code: o.coupon_code, total_paise: o.total_paise, rejection_reason: o.rejection_reason };
    out.items = db.prepare('SELECT name,qty,customer_price_paise AS price_paise FROM order_items WHERE order_id=?').all(o.id);
    out.events = db.prepare("SELECT event_type,created_at FROM order_events WHERE order_id=? AND event_type IN ('PAYMENT_SUCCESS','RESTAURANT_ACCEPTED','PREPARING_STARTED','FOOD_READY','PICKED_UP','DELIVERED','RESTAURANT_REJECTED','RIDER_ACCEPTED') ORDER BY id").all(o.id);
    const pay = db.prepare('SELECT status, created_at AS pay_at FROM payments WHERE order_id=?').get(o.id);
    out.payment = pay?.status;
    if (o.status === 'PAYMENT_PENDING' && pay?.status === 'PENDING') { const w = payWindow(pay); out.pay_expires_at = w.expires_at; out.pay_left_sec = w.left_sec; }   // the pay page counts down
    out.refund = db.prepare('SELECT status FROM refunds WHERE order_id=? AND closed_at IS NULL').pluck().get(o.id) || null;
    out.refund_detail = customerRefund(db, o.id); out.customer_gender = genderOf(req.user.id);
    // true while the arrival time is being recalculated from the delivery partner's live position
    out.eta_live = o.status === 'PICKED_UP' && !!o.rider_id && ['live', 'stale'].includes(freshness(db.prepare('SELECT received_at FROM rider_locations WHERE rider_id=? AND COALESCE(accuracy_m,0)<=?').get(o.rider_id, WEAK_M)).state);
    out.chat = { open: !!o.rider_id && ['ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status), unread: Chat.unreadFor(db, 'customer', o.id), any: !!db.prepare('SELECT 1 FROM order_messages WHERE order_id=?').get(o.id) };
    out.rating = db.prepare('SELECT stars FROM order_ratings WHERE order_id=?').pluck().get(o.id) || null;
    out.feedback = Feedback.customerFeedback(db, o.id); if (o.status === 'DELIVERED' && !out.feedback) out.feedback_tags = { food: Feedback.FOOD_TAGS, rider: o.rider_id ? Feedback.RIDER_TAGS : [] };
    if (['PICKED_UP', 'DELIVERED'].includes(o.status) && o.rider_id) {          // rider identity only after pickup
      out.rider = db.prepare(`SELECT u.name,u.phone,r.vehicle_category,r.vehicle_make,r.vehicle_model,r.vehicle_reg_no,(r.photo_path IS NOT NULL) AS has_photo FROM riders r JOIN users u ON u.id=r.user_id WHERE r.user_id=?`).get(o.rider_id);
    }
    if (o.status === 'PICKED_UP') out.delivery_otp = deliveryCodeFor(db, o);
    res.json(out);
  });
  r.post('/orders/:code/rating', wrap((req, res) => {
    const d = parse(z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(300).optional(), rider_stars: z.number().int().min(1).max(5).optional(),
      food_tags: z.array(z.enum(Feedback.FOOD_TAGS)).max(6).optional(), rider_tags: z.array(z.enum(Feedback.RIDER_TAGS)).max(5).optional() }), req, res); if (!d) return;
    const o = db.prepare("SELECT id, restaurant_id, rider_id FROM orders WHERE order_code=? AND customer_id=? AND status='DELIVERED'").get(req.params.code, req.user.id);
    if (!o) return res.status(404).json({ error: 'You can rate an order after it is delivered.' });
    db.transaction(() => {
      const rs = o.rider_id ? d.rider_stars ?? null : null, uniq = (l) => (l?.length ? JSON.stringify([...new Set(l)]) : null);
      if (!db.prepare('INSERT OR IGNORE INTO order_ratings (order_id,restaurant_id,customer_id,stars,comment,rider_stars,food_tags,rider_tags) VALUES (?,?,?,?,?,?,?,?)')
        .run(o.id, o.restaurant_id, req.user.id, d.stars, d.comment || null, rs, uniq(d.food_tags), uniq(o.rider_id ? d.rider_tags : null)).changes) throw Object.assign(new Error('You have already rated this order.'), { status: 409 });
      const a = db.prepare('SELECT AVG(stars) AS avg, COUNT(*) AS n FROM order_ratings WHERE restaurant_id=?').get(o.restaurant_id);
      db.prepare('UPDATE restaurants SET rating=?, rating_count=? WHERE id=?').run(Math.round(a.avg * 10) / 10, a.n, o.restaurant_id);
    })();
    res.status(201).json({ ok: true });
  }));
  r.get('/preferences', (req, res) => res.json({ promo_opt_in: !!db.prepare('SELECT promo_opt_in FROM customers WHERE user_id=?').pluck().get(req.user.id), devices: db.prepare('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?').pluck().get(req.user.id) }));
  r.put('/preferences', (req, res) => { db.prepare('UPDATE customers SET promo_opt_in=? WHERE user_id=?').run(req.body?.promo_opt_in ? 1 : 0, req.user.id); res.json({ ok: true }); });    // promotions only; order updates are unaffected
  r.get('/notifications', (req, res) => res.json({ notifications: db.prepare('SELECT id,title,body,deep_link,created_at,read_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.user.id),
    unread: db.prepare('SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at IS NULL').pluck().get(req.user.id) }));
  r.post('/notifications/read', (req, res) => { db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(new Date().toISOString(), req.user.id); res.json({ ok: true }); });
  return r;
}
