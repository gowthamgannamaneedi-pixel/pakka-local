// Admin reports that show where business is lost (owner, 12 Dec 2026): customers who did not pay or never ordered, restaurant
// speed, delivery partners' hours and deliveries, searches with no result, and the nightly summary for the admins.
import { getSetting, notifyAdmins, prepFactor } from './core.js';
import { summary } from './adminInsights.js';
import { placeRanking } from './placeReport.js';

const UNPAID = "('EXPIRED','PAYMENT_FAILED')", PAID = "('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP','DELIVERED','REJECTED','CANCELLED')";
const IST = 330 * 60_000, DAY = 864e5, LIST = 200;
const istHour = (ms) => new Date(ms + IST).toISOString().slice(0, 13), istDay = (ms) => istHour(ms).slice(0, 10);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10; };
const gap = (a, b) => (a && b && Date.parse(b) >= Date.parse(a) ? (Date.parse(b) - Date.parse(a)) / 60_000 : null), num = (l) => l.filter((x) => x != null);
const between = (col, from, to) => (from ? `AND ${col}>=? AND ${col}<?` : ''), args = (from, to) => (from ? [from, to] : []);
const ev = (type) => `(SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='${type}' ORDER BY e.id LIMIT 1)`;

// ---------- lost customers ----------
/** Steps: how far the people who signed up in the period got. Unpaid: orders started in the period and not paid, one row per person. */
export function lostCustomers(db, from = null, to = null) {
  const people = db.prepare(`SELECT u.id, u.name, u.phone, u.created_at, EXISTS(SELECT 1 FROM customer_addresses a WHERE a.customer_id=u.id) AS addr, (SELECT COUNT(*) FROM orders o WHERE o.customer_id=u.id) AS tries,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id=u.id AND o.status IN ${PAID}) AS paid,
      (SELECT COALESCE(a.place_name, a.building) FROM customer_addresses a WHERE a.customer_id=u.id AND a.active=1 ORDER BY a.is_default DESC, a.id DESC LIMIT 1) AS place
    FROM users u WHERE u.role='customer' AND u.active=1 ${between('u.created_at', from, to)} ORDER BY u.id DESC`).all(...args(from, to));
  const n = (f) => people.filter(f).length, card = ({ id, name, phone, created_at, place }) => ({ id, name, phone, created_at, place });
  const rows = db.prepare(`SELECT o.id, o.order_code, o.customer_id, o.total_paise, o.created_at, u.name, u.phone, r.name AS restaurant, (SELECT group_concat(i.qty || ' x ' || i.name, ', ') FROM order_items i WHERE i.order_id=o.id) AS items,
      COALESCE(o.dest_location_name, o.dest_place_name) AS place, EXISTS(SELECT 1 FROM orders y WHERE y.customer_id=o.customer_id AND y.id>o.id AND y.status IN ${PAID}) AS later, EXISTS(SELECT 1 FROM orders y WHERE y.customer_id=o.customer_id AND y.status IN ${PAID}) AS ever
    FROM orders o JOIN users u ON u.id=o.customer_id JOIN restaurants r ON r.id=o.restaurant_id WHERE o.status IN ${UNPAID} AND u.active=1 ${between('o.created_at', from, to)} ORDER BY o.id DESC`).all(...args(from, to));
  const by = new Map(); for (const o of rows) { const x = by.get(o.customer_id); if (x) x.tries++; else by.set(o.customer_id, { ...o, tries: 1 }); }      // newest first: the latest try is the one shown
  const all = [...by.values()], lost = all.filter((x) => !x.later), rest = new Map(); for (const o of rows) rest.set(o.restaurant, (rest.get(o.restaurant) || 0) + 1);
  const addr = people.filter((x) => x.addr && !x.tries), only = people.filter((x) => !x.addr && !x.tries);
  return { range: { from, to }, steps: { signed_up: people.length, address: n((x) => x.addr || x.tries), tried: n((x) => x.tries), paid: n((x) => x.paid), again: n((x) => x.paid > 1) },
    unpaid: { orders: rows.length, people: all.length, paid_later: all.length - lost.length, lost_people: lost.length, lost_paise: lost.reduce((s, x) => s + x.total_paise, 0), by_restaurant: [...rest].map(([name, c]) => ({ name, n: c })).sort((a, b) => b.n - a.n).slice(0, 6),
      list: lost.slice(0, LIST).map(({ order_code, total_paise, created_at, name, phone, restaurant, items, place, tries, ever }) => ({ order_code, total_paise, created_at, name, phone, restaurant, items, place, tries, ordered_before: !!ever })) },
    address_only: { total: addr.length, list: addr.slice(0, LIST).map(card) }, signed_only: { total: only.length, list: only.slice(0, LIST).map(card) } };
}

// ---------- restaurant speed ----------
/** Times are the middle value ("usually"), so one forgotten order does not spoil them. Late = cooking took longer than the dish's own preparation time plus packing time. */
export function restaurantSpeed(db, from = null, to = null) {
  const rows = db.prepare(`SELECT o.restaurant_id AS rid, r.name, o.status, ${ev('PAYMENT_SUCCESS')} AS paid, ${ev('RESTAURANT_ACCEPTED')} AS acc, ${ev('FOOD_READY')} AS ready,
      (SELECT MAX(f.prep_time_min) FROM order_items i JOIN food_items f ON f.id=i.food_item_id WHERE i.order_id=o.id) + COALESCE(r.packing_buffer_min,0) AS plan,
      EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=o.id AND e.event_type='AUTO_CANCELLED' AND e.metadata LIKE '%restaurant_timeout%') AS ignored
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.status IN ${PAID} ${between('o.created_at', from, to)}`).all(...args(from, to));
  const by = new Map(); for (const o of rows) { if (!by.has(o.rid)) by.set(o.rid, []); by.get(o.rid).push(o); }
  return { range: { from, to }, learn_on: getSetting(db, 'learn_prep_on') === '1', restaurants: [...by].map(([id, l]) => { const cooks = l.map((o) => ({ m: gap(o.acc, o.ready), plan: o.plan })).filter((x) => x.m != null), accept = num(l.map((o) => gap(o.paid, o.acc)));
    const late = cooks.filter((x) => x.plan && x.m > x.plan);
    const pf = prepFactor(db, id);      // what customers are shown now (core.js realPrep), from the last 30 days, whatever period is picked
    return { id, name: l[0].name, real: pf ? { factor: pf.factor, orders: pf.orders } : null, orders: l.length, delivered: l.filter((o) => o.status === 'DELIVERED').length, accept_min: median(accept), slowest_accept_min: accept.length ? Math.round(Math.max(...accept)) : null, cook_min: median(cooks.map((x) => x.m)), plan_min: median(num(cooks.map((x) => x.plan))),
      timed: cooks.length, late: late.length, late_by_min: median(late.map((x) => x.m - x.plan)), rejected: l.filter((o) => o.status === 'REJECTED').length, not_answered: l.filter((o) => o.ignored).length }; })
    .sort((a, b) => (b.accept_min ?? -1) + (b.cook_min ?? -1) - (a.accept_min ?? -1) - (a.cook_min ?? -1) || b.orders - a.orders) };
}

// ---------- delivery partners ----------
// Online time: the app checks in every few seconds while the partner is online. Time is added only between check-ins that are close
// together, so a closed app does not count. Kept per hour (India time); no position is stored.
export function onlineTracker(db) {
  const seen = new Map(), add = db.prepare('INSERT INTO rider_online_log (rider_id,hour,seconds) VALUES (?,?,?) ON CONFLICT(rider_id,hour) DO UPDATE SET seconds=seconds+excluded.seconds');
  return { start: (id, now = Date.now()) => seen.set(id, now),
    beat: (id, now = Date.now(), end = false) => { try { const at = seen.get(id), s = at == null ? 0 : Math.round((now - at) / 1000);
      if (at != null && s <= Number(getSetting(db, 'rider_online_ttl_sec'))) { if (s < 15 && !end) return; if (s > 0) add.run(id, istHour(now), s); }
      if (end) seen.delete(id); else seen.set(id, now); } catch { /* never block the partner's app */ } } };
}
export function partnerReport(db, from = null, to = null, now = Date.now()) {
  const R = args(from, to), hFrom = from ? istHour(Date.parse(from)) : '', hTo = from ? istHour(Date.parse(to)) : '~';
  const rows = db.prepare(`SELECT u.id, COALESCE(NULLIF(r.legal_name,''),u.name) AS name, u.phone, u.active, r.verification_status AS state, (SELECT COALESCE(SUM(seconds),0) FROM rider_online_log l WHERE l.rider_id=u.id AND l.hour>=? AND l.hour<?) AS online_sec FROM users u JOIN riders r ON r.user_id=u.id WHERE u.role='rider'`).all(hFrom, hTo);
  const jobs = db.prepare(`SELECT o.rider_id, o.rider_payout_paise AS pay, o.rider_admin, (SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='RIDER_ACCEPTED' ORDER BY e.id DESC LIMIT 1) AS acc, ${ev('PICKED_UP')} AS pick, ${ev('DELIVERED')} AS done, (SELECT q.rider_stars FROM order_ratings q WHERE q.order_id=o.id) AS stars
    FROM orders o WHERE o.status='DELIVERED' AND o.rider_id IS NOT NULL ${between('o.created_at', from, to)}`).all(...R);
  const offers = db.prepare(`SELECT a.rider_id, COUNT(*) AS n, SUM(a.status='ACCEPTED') AS yes, SUM(a.status='DISMISSED') AS no FROM rider_assignments a WHERE 1 ${between('a.offered_at', from, to)} GROUP BY a.rider_id`).all(...R);
  const riders = rows.map((x) => { const l = jobs.filter((j) => j.rider_id === x.id), of = offers.find((q) => q.rider_id === x.id), stars = num(l.map((j) => j.stars));
    return { id: x.id, name: x.name, phone: x.phone, approved: !!x.active && x.state === 'approved', online_min: Math.round(x.online_sec / 60), delivered: l.length, offers: of?.n || 0, accepted: of?.yes || 0, turned_down: of?.no || 0, pickup_min: median(num(l.map((j) => gap(j.acc, j.pick)))), drop_min: median(num(l.map((j) => gap(j.pick, j.done)))),
      earned_paise: l.reduce((s, j) => s + (j.rider_admin ? 0 : j.pay || 0), 0), stars: stars.length ? Math.round((10 * stars.reduce((a, b) => a + b, 0)) / stars.length) / 10 : null, rated: stars.length }; })
    .filter((x) => x.approved || x.delivered || x.offers).sort((a, b) => b.delivered - a.delivered || b.online_min - a.online_min || String(a.name).localeCompare(String(b.name)));
  // orders against partners online, by hour of the day; only from the day the online time started to be counted
  const first = db.prepare('SELECT MIN(hour) FROM rider_online_log').pluck().get() || null, hours = [];
  if (first) { const a = Math.max(from ? Date.parse(from) : 0, Date.parse(`${first}:00:00.000Z`) - IST), b = Math.min(from ? Date.parse(to) : now, now), times = Array(24).fill(0), n = Array(24).fill(0), sec = Array(24).fill(0);
    if (b > a) { for (let t = a; t < b; t += 3600_000) times[Number(istHour(t).slice(11))] += Math.min(1, (b - t) / 3600_000);
      for (const at of db.prepare(`SELECT created_at FROM orders WHERE status IN ${PAID} AND created_at>=? AND created_at<?`).pluck().all(new Date(a).toISOString(), new Date(b).toISOString())) n[Number(istHour(Date.parse(at)).slice(11))]++;
      for (const l of db.prepare('SELECT hour, SUM(seconds) AS s FROM rider_online_log WHERE hour>=? AND hour<? GROUP BY hour').all(hFrom, hTo)) sec[Number(l.hour.slice(11))] += l.s;
      for (let h = 0; h < 24; h++) if (n[h] || sec[h]) hours.push({ hour: h, orders: n[h], partners: times[h] ? Math.round((10 * sec[h]) / 3600 / times[h]) / 10 : 0 }); } }
  return { range: { from, to }, counted_from: first ? first.slice(0, 10) : null, riders, hours };
}

// ---------- searches ----------
// Only the words and how often, per day. Nothing about who searched. Long numbers (phone numbers) are never kept.
const SEARCH_OK = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} &'-]{2,39}$/u, PER_DAY = 1500;
export function logSearch(db, text, found, now = Date.now()) {
  const q = String(text || '').normalize('NFC').toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim(), day = istDay(now);
  if (!SEARCH_OK.test(q) || q.replace(/\D/g, '').length > 4) return false;
  if (!db.prepare('SELECT 1 FROM search_log WHERE day=? AND q=?').get(day, q) && db.prepare('SELECT COUNT(*) FROM search_log WHERE day=?').pluck().get(day) >= PER_DAY) return false;
  db.prepare('INSERT INTO search_log (day,q,n,misses) VALUES (?,?,1,?) ON CONFLICT(day,q) DO UPDATE SET n=n+1, misses=misses+excluded.misses').run(day, q, found ? 0 : 1); return true;
}
export function searchReport(db, from = null, to = null) {
  const a = from ? istDay(Date.parse(from)) : '', b = from ? istDay(Date.parse(to)) : '~';
  const rows = db.prepare('SELECT q, SUM(n) AS n, SUM(misses) AS misses, MAX(day) AS last FROM search_log WHERE day>=? AND day<? GROUP BY q').all(a, b);
  const menu = db.prepare(`SELECT lower(f.name) FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.deleted=0 AND f.available=1 AND r.approved=1 AND r.admin_visible=1 UNION SELECT lower(name || ' ' || COALESCE(cuisine,'')) FROM restaurants WHERE approved=1 AND admin_visible=1`).pluck().all();
  return { range: { from, to }, counted_from: db.prepare('SELECT MIN(day) FROM search_log').pluck().get() || null, searches: rows.reduce((s, x) => s + x.n, 0), not_found: rows.reduce((s, x) => s + x.misses, 0),
    missing: rows.filter((x) => x.misses).sort((x, y) => y.misses - x.misses || (y.last > x.last ? 1 : -1)).slice(0, 50).map((x) => ({ q: x.q, n: x.misses, last: x.last, on_menu_now: menu.some((m) => m.includes(x.q)) })),
    top: rows.filter((x) => x.n > x.misses).map((x) => ({ q: x.q, n: x.n - x.misses })).sort((x, y) => y.n - x.n || x.q.localeCompare(y.q)).slice(0, 30) };
}

// ---------- nightly summary for the admins ----------
const rs = (p) => '₹' + (Math.round(p / 100)).toLocaleString('en-IN'), cnt = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const SUMMARY_TIMES = ['21:00', '22:00', '22:30', '23:00', '23:30'];
export function daySummary(db, day, now = Date.now()) {
  const a = Date.parse(`${day}T00:00:00.000Z`) - IST, from = new Date(a).toISOString(), to = new Date(a + DAY).toISOString(), one = (sql) => db.prepare(sql).pluck().get(from, to) || 0;
  const s = summary(db, from, to, now).now, lost = lostCustomers(db, from, to).unpaid, top = placeRanking(db, { from, to, now }).buying[0], bad = one("SELECT COUNT(*) FROM orders WHERE status IN ('REJECTED','CANCELLED') AND created_at>=? AND created_at<?");
  const fresh = one("SELECT COUNT(*) FROM users WHERE role='customer' AND active=1 AND created_at>=? AND created_at<?"), alone = one("SELECT COUNT(DISTINCT order_id) FROM notifications WHERE event_id LIKE 'noriders:%' AND created_at>=? AND created_at<?"), low = one('SELECT COUNT(*) FROM order_ratings WHERE stars<=2 AND created_at>=? AND created_at<?');
  const body = [s.orders ? `You earned ${rs(s.earned_paise)}.` : '', top ? `Top hostel: ${top.name} (${cnt(top.orders, 'order')}).` : '', lost.lost_people ? `${cnt(lost.lost_people, 'person', 'people')} did not finish paying (${rs(lost.lost_paise)}).` : '', bad ? `${cnt(bad, 'order')} rejected or cancelled.` : '',
    alone ? `${cnt(alone, 'order')} waited because no delivery partner was online.` : '', low ? `${cnt(low, 'low rating')}.` : '', fresh ? `${cnt(fresh, 'new customer')}.` : ''].filter(Boolean).join(' ');
  return { day, title: s.orders ? `Today: ${cnt(s.orders, 'order')} delivered, ${rs(s.sales_paise)}` : 'Today: no orders delivered', body: body || 'Nothing else to report.' };
}
/** Once a day after the chosen time (India time). If the server was asleep it still goes out until 3 am. Ordinary notification; it does not ring. */
export function sendAdminSummary(db, now = Date.now()) {
  if (getSetting(db, 'admin_summary_on') === '0') return 0;
  const day = istDay(now - 3 * 3600_000), mins = Math.floor((now + IST - Date.parse(`${day}T00:00:00.000Z`)) / 60_000), [h, m] = String(getSetting(db, 'admin_summary_at') || '22:30').split(':').map(Number);
  if (mins < h * 60 + m || db.prepare("SELECT 1 FROM notifications WHERE event_id LIKE ? LIMIT 1").get(`daysum:${day}:%`)) return 0;
  const s = daySummary(db, day, now); notifyAdmins(db, s.title, s.body, null, `daysum:${day}`, 'order_status', '/admin/#/overview'); return 1;
}
