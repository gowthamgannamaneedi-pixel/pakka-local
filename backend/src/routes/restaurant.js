import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole, audit } from '../auth.js';
import { restaurantStep, balances, requestCashout, derivedOtp, saveUpload, iso, getSetting, isOffer3, switchAlert } from '../services/core.js';
import { send, parse, wrap, money, img } from './util.js';
import * as Hours from '../services/hours.js';
import { hasDishPhoto } from '../services/dishPhotos.js';

// Suggested categories a restaurant can add with one tap; restaurants can still create their own.
export const CATEGORY_PRESETS = ['Starters', 'Soups', 'Main Course', 'Biryani', 'Rice', 'Breads', 'Curries', 'South Indian', 'Chinese', 'Tandoor', 'Snacks', 'Rolls & Wraps', 'Burgers & Sandwiches', 'Pizza', 'Combos', 'Thalis', 'Desserts', 'Beverages'];
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:30');
// Menu and category routes, used by the restaurant portal (its own restaurant) and by Super Admin
// (/api/admin/restaurants/:rid/...). Both set req.restaurantId first; the rules are the same for both.
export function mountMenu(r, db) {
  // menu: an item is shown to customers only with a photo: its own upload, or our dish photo for that name (the one the apps already show)
  const NEED_PHOTO = 'Add a photo of this dish before showing it to customers. You can save it as sold out until you have one.';
  // ₹0 = the price is not set yet: the dish can be saved, but customers never see or order it until a price is entered
  const NEED_PRICE = 'Set the price of this dish before showing it to customers.';
  r.get('/category-presets', (req, res) => res.json({ presets: CATEGORY_PRESETS }));
  const itemSchema = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).optional(), base_price_paise: money, prep_time_min: z.number().int().min(1).max(180), available: z.boolean().optional(), category_id: z.number().int().positive().nullish(), diet: z.enum(['veg', 'nonveg', 'egg']).nullish(), image: img });
  r.get('/menu', (req, res) => res.json({ items: db.prepare('SELECT id,name,description,image_path,base_price_paise,prep_time_min,available,category_id,diet,no_photo,bulk_off FROM food_items WHERE restaurant_id=? AND deleted=0 ORDER BY name').all(req.restaurantId), categories: db.prepare('SELECT id,name,sort_order FROM food_categories WHERE restaurant_id=? ORDER BY sort_order,name').all(req.restaurantId) }));
  const ownCat = (req, cid) => cid == null || !!db.prepare('SELECT 1 FROM food_categories WHERE id=? AND restaurant_id=?').get(cid, req.restaurantId);
  r.post('/menu', wrap((req, res) => { const d = parse(itemSchema, req, res); if (!d) return; if (!ownCat(req, d.category_id)) return res.status(400).json({ error: 'Unknown category.' });
    if (d.available !== false && !d.base_price_paise) return res.status(400).json({ error: NEED_PRICE, code: 'PRICE_REQUIRED' });
    if (d.available !== false && !d.image && !hasDishPhoto(d.name)) return res.status(400).json({ error: NEED_PHOTO, code: 'PHOTO_REQUIRED' }); const im = d.image ? saveUpload(d.image, { scope: 'public' }) : null;
    const id = db.prepare('INSERT INTO food_items (restaurant_id,category_id,name,description,image_path,base_price_paise,prep_time_min,available,diet) VALUES (?,?,?,?,?,?,?,?,?)').run(req.restaurantId, d.category_id ?? null, d.name, d.description ?? null, im, d.base_price_paise, d.prep_time_min, d.available === false ? 0 : 1, d.diet ?? null).lastInsertRowid;
    res.status(201).json({ id }); }));
  r.put('/menu/:id', wrap((req, res) => { const d = parse(itemSchema.partial().extend({ name: z.string().trim().min(1).max(80) }), req, res); if (!d) return;
    const cur = db.prepare('SELECT * FROM food_items WHERE id=? AND restaurant_id=? AND deleted=0').get(req.params.id, req.restaurantId);
    if (!cur) return res.status(404).json({ error: 'Item not found.' });
    const willShow = d.available === undefined ? !!cur.available : !!d.available;
    if (willShow && !(d.base_price_paise ?? cur.base_price_paise) && (!cur.available || cur.base_price_paise)) return res.status(400).json({ error: NEED_PRICE, code: 'PRICE_REQUIRED' });
    // publishing (sold out -> available) needs a photo; items published before this rule keep working and are flagged in the menu screen
    if (willShow && !cur.available && !d.image && !cur.image_path && !hasDishPhoto(d.name ?? cur.name)) return res.status(400).json({ error: NEED_PHOTO, code: 'PHOTO_REQUIRED' });
    const im = d.image ? saveUpload(d.image, { scope: 'public' }) : cur.image_path;
    if (d.category_id !== undefined && !ownCat(req, d.category_id)) return res.status(400).json({ error: 'Unknown category.' });
    if (d.available !== undefined) db.prepare('UPDATE food_items SET bulk_off=0 WHERE id=?').run(cur.id);      // switched by hand: no longer part of a section switch
    db.prepare('UPDATE food_items SET name=?,description=?,image_path=?,base_price_paise=?,prep_time_min=?,available=?,category_id=?,diet=? WHERE id=?').run(d.name, d.description ?? cur.description, im, d.base_price_paise ?? cur.base_price_paise, d.prep_time_min ?? cur.prep_time_min, d.available === undefined ? cur.available : d.available ? 1 : 0, d.category_id === undefined ? cur.category_id : d.category_id, d.diet === undefined ? cur.diet : d.diet, cur.id);
    res.json({ ok: true }); }));
  // One click for a whole section, e.g. every biryani when the biryani is finished: dishes whose name or category contains the word.
  // Off: every available one becomes sold out and is marked. On: only the marked ones come back (a dish that was already sold
  // out by hand stays sold out). The ₹39 3rd-order card hides by itself while its biryani is sold out.
  r.post('/menu/group-available', wrap((req, res) => { const d = parse(z.object({ word: z.string().trim().min(3).max(30).regex(/^[a-z ]+$/i), available: z.boolean() }).strict(), req, res); if (!d) return;
    const like = `%${d.word.toLowerCase()}%`;
    const ids = db.prepare(`SELECT f.id FROM food_items f LEFT JOIN food_categories c ON c.id=f.category_id WHERE f.restaurant_id=? AND f.deleted=0
      AND (lower(f.name) LIKE ? OR lower(COALESCE(c.name,'')) LIKE ?) AND ${d.available ? 'f.bulk_off=1' : 'f.available=1'}`).pluck().all(req.restaurantId, like, like);
    const set = db.prepare(d.available ? 'UPDATE food_items SET available=1, bulk_off=0 WHERE id=?' : 'UPDATE food_items SET available=0, bulk_off=1 WHERE id=?');
    db.transaction(() => ids.forEach((id) => set.run(id)))();
    res.json({ ok: true, changed: ids.length }); }));
  r.delete('/menu/:id', (req, res) => { const c = db.prepare('UPDATE food_items SET deleted=1 WHERE id=? AND restaurant_id=?').run(req.params.id, req.restaurantId).changes; c ? res.json({ ok: true }) : res.status(404).json({ error: 'Item not found.' }); });


  // menu categories
  r.post('/categories', wrap((req, res) => { const d = parse(z.object({ name: z.string().trim().min(1).max(40), sort_order: z.number().int().min(0).max(999).optional() }), req, res); if (!d) return;
    res.status(201).json({ id: db.prepare('INSERT INTO food_categories (restaurant_id,name,sort_order) VALUES (?,?,?)').run(req.restaurantId, d.name, d.sort_order ?? 0).lastInsertRowid }); }));
  r.put('/categories/:id', wrap((req, res) => { const d = parse(z.object({ name: z.string().trim().min(1).max(40), sort_order: z.number().int().min(0).max(999).optional() }), req, res); if (!d) return;
    const c = db.prepare('UPDATE food_categories SET name=?, sort_order=COALESCE(?,sort_order) WHERE id=? AND restaurant_id=?').run(d.name, d.sort_order ?? null, req.params.id, req.restaurantId).changes; c ? res.json({ ok: true }) : res.status(404).json({ error: 'Category not found.' }); }));
  r.delete('/categories/:id', (req, res) => { db.prepare('UPDATE food_items SET category_id=NULL WHERE category_id=? AND restaurant_id=?').run(req.params.id, req.restaurantId);
    const c = db.prepare('DELETE FROM food_categories WHERE id=? AND restaurant_id=?').run(req.params.id, req.restaurantId).changes; c ? res.json({ ok: true }) : res.status(404).json({ error: 'Category not found.' }); });
}
// Restaurant address parts (shown to riders and admins). PIN = Indian 6-digit postal code.
export const ADDR = z.object({ line: z.string().trim().min(3, 'Enter the street address.').max(200), building: z.string().trim().min(1, 'Enter the building or shop name.').max(100),
  area: z.string().trim().min(2, 'Enter the area or locality.').max(100), city: z.string().trim().min(2, 'Enter the city.').max(60), state: z.string().trim().min(2, 'Enter the state.').max(60),
  pin: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a 6-digit PIN code.') }).strict();
export const saveAddress = (db, rid, a) => db.prepare('UPDATE restaurants SET address=?, addr_building=?, addr_area=?, addr_city=?, addr_state=?, addr_pin=? WHERE id=?').run(a.line, a.building, a.area, a.city, a.state, a.pin, rid);
const statusRowOf = (db, rid) => db.prepare('SELECT is_open,reopen_mode,reopen_at FROM restaurant_operating_status WHERE restaurant_id=?').get(rid) || { is_open: 0, reopen_mode: 'manual', reopen_at: null };
// Weekly hours save (restaurant owner or admin): validated, replaces the older single opening time, audited
export function putHours(db, req, rid) {
  const v = Hours.validateWeek(req.body?.days); if (v.error) return { error: v.error, status: 400, code: 'BAD_HOURS' };
  const before = Hours.getHours(db, rid);
  Hours.saveWeek(db, rid, v.ok); db.prepare('UPDATE restaurants SET opens_at=NULL, closes_at=NULL WHERE id=?').run(rid);
  audit(db, req, 'restaurant.hours', 'restaurant', rid, { from: Hours.weekOut(before).map((d) => d.closed ? 'closed' : d.set ? `${d.open}-${d.close}` : 'not set'), to: Hours.weekOut(v.ok).map((d) => d.closed ? 'closed' : `${d.open}-${d.close}`) });
  return { days: Hours.weekOut(v.ok), availability: Hours.availability(db, rid) };
}
// Open / close switch (restaurant owner or admin). Closing can reopen automatically after a set time (holidays).
const STATUS = z.object({ open: z.boolean(), mode: z.enum(['auto', 'manual']).optional(), days: z.number().int().min(0).max(30).optional(), hours: z.number().int().min(0).max(23).optional(), minutes: z.number().int().min(0).max(59).optional() });
export function setStatus(db, req, rid) {
  const p = STATUS.safeParse(req.body ?? {}); if (!p.success) return { error: p.error.issues[0].message, status: 400 }; const d = p.data;
  if (d.open && !db.prepare('SELECT pickup_lat IS NOT NULL AND location_confirmed_at IS NOT NULL FROM restaurants WHERE id=?').pluck().get(rid))
    return { error: 'Add the restaurant’s location before opening, so riders can find it and customers get correct distances.', status: 409, code: 'LOCATION_REQUIRED' };
  let mode = null, at = null; const open = d.open ? 1 : 0, was = statusRowOf(db, rid).is_open;
  if (!d.open) {
    mode = d.mode || 'manual';
    if (mode === 'auto') { const mins = (d.days || 0) * 1440 + (d.hours || 0) * 60 + (d.minutes || 0); if (mins < 1) return { error: 'Choose how long to stay closed.', status: 400 }; at = new Date(Date.now() + mins * 60_000).toISOString(); }
  }
  db.prepare(`INSERT INTO restaurant_operating_status (restaurant_id,is_open,reopen_mode,reopen_at,updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(restaurant_id) DO UPDATE SET is_open=excluded.is_open,reopen_mode=excluded.reopen_mode,reopen_at=excluded.reopen_at,updated_at=excluded.updated_at`).run(rid, open, mode, at, iso());
  audit(db, req, open ? 'restaurant.open' : 'restaurant.close', 'restaurant', rid, { mode, at });
  if (was !== open) switchAlert(db, rid, req.user.role === 'admin' ? `By admin ${db.prepare('SELECT name FROM users WHERE id=?').pluck().get(req.user.id) || ''}`.trim() : 'By the restaurant');
  return { status: statusRowOf(db, rid), availability: Hours.availability(db, rid) };
}
export function restaurantRoutes(db) {
  const r = Router();
  r.use(authenticate(db), requireRole('restaurant'), (req, res, next) => {
    const row = db.prepare('SELECT restaurant_id FROM restaurant_users WHERE user_id=?').get(req.user.id);
    if (!row) return res.status(403).json({ error: 'No restaurant is linked to this account.' });
    req.restaurantId = row.restaurant_id; next();
  });
  const actor = (req) => ({ id: req.user.id, role: 'restaurant' });
  const statusRow = (rid) => db.prepare('SELECT is_open,reopen_mode,reopen_at FROM restaurant_operating_status WHERE restaurant_id=?').get(rid) || { is_open: 0, reopen_mode: 'manual', reopen_at: null };

  r.get('/me', (req, res) => res.json({ restaurant: db.prepare(`SELECT id,name,description,address,phone,cuisine,operating_info,opens_at,closes_at,logo_path,image_path,admin_visible,approved,packing_buffer_min,
      pickup_lat,pickup_lng,pickup_updated_at,addr_building,addr_area,addr_city,addr_state,addr_pin,location_source,location_confirmed_at FROM restaurants WHERE id=?`).get(req.restaurantId),
    status: statusRow(req.restaurantId), availability: Hours.availability(db, req.restaurantId), hours: Hours.weekOut(Hours.getHours(db, req.restaurantId)) }));
  // weekly opening hours (Asia/Kolkata): each day on/off with its own times; closing at or before opening = closes after midnight
  r.get('/hours', (req, res) => res.json({ days: Hours.weekOut(Hours.getHours(db, req.restaurantId)), availability: Hours.availability(db, req.restaurantId) }));
  r.put('/hours', wrap((req, res) => send(res, putHours(db, req, req.restaurantId))));
  r.put('/me', wrap((req, res) => {
    const d = parse(z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).optional(), address: z.string().max(200).optional(), phone: z.string().max(20).optional(),
      cuisine: z.string().max(60).optional(), operating_info: z.string().max(200).optional(), logo: img, image: img,
      opens_at: HHMM.nullish(), closes_at: HHMM.nullish() }), req, res); if (!d) return;
    if ((d.opens_at == null) !== (d.closes_at == null)) return res.status(400).json({ error: 'Set both the opening and the closing time, or neither.' });
    if (d.opens_at && d.opens_at === d.closes_at) return res.status(400).json({ error: 'Opening and closing time cannot be the same.' });
    const logo = d.logo ? saveUpload(d.logo, { scope: 'public' }) : null, image = d.image ? saveUpload(d.image, { scope: 'public' }) : null;
    db.prepare('UPDATE restaurants SET name=?,description=?,address=COALESCE(?,address),phone=?,cuisine=?,operating_info=?,logo_path=COALESCE(?,logo_path),image_path=COALESCE(?,image_path) WHERE id=?')
      .run(d.name, d.description ?? null, d.address ?? null, d.phone ?? null, d.cuisine ?? null, d.operating_info ?? null, logo, image, req.restaurantId);
    // opening hours are shown to customers; the Open/Closed switch still decides whether orders are accepted
    if (d.opens_at !== undefined) { db.prepare('UPDATE restaurants SET opens_at=?, closes_at=? WHERE id=?').run(d.opens_at ?? null, d.closes_at ?? null, req.restaurantId);
      if (d.opens_at) Hours.saveWeek(db, req.restaurantId, [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, closed: 0, open_min: Hours.toMin(d.opens_at), close_min: Hours.toMin(d.closes_at) }))); }
    res.json({ ok: true });
  }));
  // Pickup location (mandatory before opening): from the phone's GPS or typed coordinates. Used for distance, delivery
  // charges and estimates, and shown to the rider. Never guessed: a GPS reading must come with its accuracy.
  r.put('/location', wrap((req, res) => {
    const d = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), source: z.enum(['gps', 'map', 'manual']), accuracy_m: z.number().min(0).max(100000).optional(),
      address: ADDR.optional() }).strict(), req, res); if (!d) return;
    if (d.lat === 0 && d.lng === 0) return res.status(400).json({ error: 'That is not a real location. Check the coordinates.', code: 'BAD_LOCATION' });
    if (d.lat < 6 || d.lat > 37.5 || d.lng < 68 || d.lng > 97.5) return res.status(400).json({ error: 'That point is outside India. Check that latitude and longitude are not swapped (latitude ~8–37, longitude ~68–97).', code: 'BAD_LOCATION' });
    if (d.source === 'gps' && (d.accuracy_m == null || d.accuracy_m > 200)) return res.status(400).json({ error: 'The GPS reading is not accurate enough. Move near a window or outside and try again, or enter the coordinates.', code: 'LOW_ACCURACY' });
    const lat = Math.round(d.lat * 1e6) / 1e6, lng = Math.round(d.lng * 1e6) / 1e6, old = db.prepare('SELECT pickup_lat, pickup_lng FROM restaurants WHERE id=?').get(req.restaurantId);
    // saving is the owner's confirmation: the portal shows the point on the map before this call
    db.prepare('UPDATE restaurants SET pickup_lat=?, pickup_lng=?, pickup_updated_at=?, location_source=?, location_confirmed_at=?, location_confirmed_by=? WHERE id=?').run(lat, lng, iso(), d.source, iso(), req.user.id, req.restaurantId);
    if (d.address) saveAddress(db, req.restaurantId, d.address);
    audit(db, req, 'restaurant.location', 'restaurant', req.restaurantId, { from: old, to: { lat, lng }, source: d.source, accuracy_m: d.accuracy_m ?? null, address: d.address ?? undefined });
    res.json({ ok: true, location: { lat, lng } });
  }));
  r.post('/status', wrap((req, res) => send(res, setStatus(db, req, req.restaurantId))));

  mountMenu(r, db);

  // orders
  const placedAt = (o) => db.prepare("SELECT created_at FROM order_events WHERE order_id=? AND event_type='PAYMENT_SUCCESS' ORDER BY id LIMIT 1").pluck().get(o.id) || o.created_at;
  const serialize = (o) => ({ id: o.id, order_code: o.order_code, status: o.status, created_at: o.created_at, placed_at: o.status === 'PLACED' ? placedAt(o) : undefined, total_items_paise: o.items_base_paise, commission_paise: o.commission_paise, payout_paise: o.restaurant_payout_paise, pl_offer: isOffer3(o.coupon_code),
    rejection_reason: o.rejection_reason, eta_at: o.eta_at, instructions: null,
    items: db.prepare('SELECT name,qty,base_price_paise,prep_time_min FROM order_items WHERE order_id=?').all(o.id),
    pickup_otp: o.status === 'READY' ? derivedOtp('pickup', o.order_code) : undefined,
    // the delivery partner coming for this order: name and vehicle number to recognise them; phone only while the order is active
    rider: o.rider_id ? (({ name, phone, vehicle }) => ({ name, vehicle, phone: ['ACCEPTED', 'PREPARING', 'READY'].includes(o.status) ? phone : undefined }))(
      db.prepare('SELECT u.name, u.phone, r.vehicle_reg_no AS vehicle FROM users u LEFT JOIN riders r ON r.user_id=u.id WHERE u.id=?').get(o.rider_id) || {}) : null,
    refund: db.prepare('SELECT status FROM refunds WHERE order_id=? AND closed_at IS NULL').pluck().get(o.id) || null });
  // New (paid, not yet accepted) orders for the Pakka Local Restaurant app's ringer. ?wait=N&key=K holds the request up to
  // N seconds (max 25) until the list differs from K, so a new order rings on the phone within about a second.
  const pendingFor = (rid) => { const list = db.prepare("SELECT id, order_code, restaurant_payout_paise FROM orders WHERE restaurant_id=? AND status='PLACED' ORDER BY id").all(rid)
    .map((o) => ({ id: o.id, short: String(o.order_code).slice(-6), payout_paise: o.restaurant_payout_paise,
      items: db.prepare('SELECT qty, name FROM order_items WHERE order_id=?').all(o.id).map((i) => `${i.qty}× ${i.name}`).join(', ').slice(0, 120) }));
    return { pending: list, key: list.map((x) => x.id).join(',') }; };
  r.get('/alerts', async (req, res) => {
    const wait = Math.min(Math.max(Number(req.query.wait) || 0, 0), Number(getSetting(db, 'offers_wait_sec')) || 0, 25), known = typeof req.query.key === 'string' ? req.query.key : null;
    try {
      let out = pendingFor(req.restaurantId), gone = false; res.on('close', () => { gone = true; });
      for (const end = Date.now() + wait * 1000; wait && known !== null && out.key === known && Date.now() < end && !gone;) { await new Promise((ok) => setTimeout(ok, 500)); out = pendingFor(req.restaurantId); }
      if (!gone) res.json(out);
    } catch { if (!res.headersSent) res.status(500).json({ error: 'Could not load new orders.' }); }
  });
  r.get('/orders', (req, res) => { const t = getSetting(db, 'restaurant_accept_timeout_min');
    res.json({ accept_timeout_sec: t ? Number(t) * 60 : null, server_time: new Date().toISOString(), orders: db.prepare("SELECT * FROM orders WHERE restaurant_id=? AND status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED') ORDER BY id DESC LIMIT 100").all(req.restaurantId).map(serialize) }); });
  r.get('/orders/by-code/:code', (req, res) => {          // scoped by session: other restaurants' orders are simply "not found"
    const o = db.prepare('SELECT * FROM orders WHERE order_code=? AND restaurant_id=?').get(req.params.code.toUpperCase(), req.restaurantId);
    if (!o) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order: { ...serialize(o), customer_name: o.customer_name, events: db.prepare('SELECT event_type,actor_role,created_at FROM order_events WHERE order_id=? ORDER BY id').all(o.id) } });
  });
  r.get('/orders/:id(\\d+)', (req, res) => { const o = db.prepare('SELECT * FROM orders WHERE id=? AND restaurant_id=?').get(req.params.id, req.restaurantId); o ? res.json({ order: serialize(o) }) : res.status(404).json({ error: 'Order not found.' }); });
  for (const step of ['accept', 'preparing', 'ready', 'reject'])
    r.post(`/orders/:id/${step}`, wrap((req, res) => send(res, restaurantStep(db, actor(req), req.restaurantId, Number(req.params.id), step, req.body || {}))));

  // earnings, cashouts (restaurant surge-charge requests were removed)
  // Daily earnings: one row per India day, from the commission record written when each order is delivered (same numbers as the ledger).
  const istDay = (col) => `substr(datetime(${col}, '+330 minutes'), 1, 10)`;
  const dayKey = (offset = 0) => new Date(Date.now() + 330 * 60_000 + offset * 864e5).toISOString().slice(0, 10);
  // n: how many delivered orders the page shows now ("Show more" asks for more; the total says how many there are)
  const listN = (req) => Math.min(5000, Math.max(1, Math.trunc(Number(req.query.n)) || 100));
  r.get('/earnings', (req, res) => { const rows = Object.fromEntries(db.prepare(`SELECT ${istDay('created_at')} AS d, COUNT(*) AS orders, SUM(base_paise) AS sales_paise, SUM(commission_paise) AS commission_paise, SUM(payout_paise) AS payout_paise
      FROM restaurant_commissions WHERE restaurant_id=? AND created_at >= ? GROUP BY d`).all(req.restaurantId, new Date(Date.now() - 15 * 864e5).toISOString()).map((x) => [x.d, x]));
    const daily = Array.from({ length: 14 }, (_, i) => dayKey(-i)).map((d) => ({ date: d, orders: rows[d]?.orders || 0, sales_paise: rows[d]?.sales_paise || 0, commission_paise: rows[d]?.commission_paise || 0, payout_paise: rows[d]?.payout_paise || 0 }));
    res.json({ daily, today: daily[0], yesterday: daily[1], methods: getSetting(db, 'payout_methods').split(','), balance: balances(db, 'restaurant', req.restaurantId),
    sales_paise: db.prepare("SELECT COALESCE(SUM(items_base_paise),0) FROM orders WHERE restaurant_id=? AND status='DELIVERED'").pluck().get(req.restaurantId),
    commission_paise: db.prepare("SELECT COALESCE(SUM(commission_paise),0) FROM orders WHERE restaurant_id=? AND status='DELIVERED'").pluck().get(req.restaurantId),
    orders: db.prepare("SELECT order_code,items_base_paise,commission_paise,restaurant_payout_paise,updated_at FROM orders WHERE restaurant_id=? AND status='DELIVERED' ORDER BY id DESC LIMIT ?").all(req.restaurantId, listN(req)),
    orders_total: db.prepare("SELECT COUNT(*) FROM orders WHERE restaurant_id=? AND status='DELIVERED'").pluck().get(req.restaurantId),
    cashouts: db.prepare('SELECT c.id,c.amount_paise,c.status,c.payout_method,c.reject_reason,c.created_at,p.txn_reference,p.paid_at,p.proof_path IS NOT NULL AS has_proof,(SELECT COUNT(*) FROM cashout_proof_files f WHERE f.cashout_id=c.id) AS proof_count FROM cashout_requests c LEFT JOIN cashout_proofs p ON p.cashout_id=c.id WHERE c.account_type=\'restaurant\' AND c.account_id=? ORDER BY c.id DESC').all(req.restaurantId) }); });
  r.post('/cashouts', wrap((req, res) => send(res, requestCashout(db, 'restaurant', req.restaurantId, req.user.id, req.body || {}), 201)));
  return r;
}
