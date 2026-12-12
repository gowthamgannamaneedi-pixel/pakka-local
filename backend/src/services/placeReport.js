// Which hostels (and colleges) order the most, and which do not order at all. Read-only.
// An order belongs to a place from the admin's list when the customer picked that place. Customers who used GPS and typed the
// name themselves ("Yasoda hostel") are counted with the listed place when the name fits AND the point is close to it; a typed
// hostel that fits nothing on the list gets its own row marked "not on your list". Homes are only counted, never listed.
import { straightM } from './core.js';

const BOUGHT = "('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP','DELIVERED')";      // paid and not rejected or cancelled
const LOST = "('REJECTED','CANCELLED')";
const IST = 330 * 60_000, DAY = 864e5;

// ---------- place names ----------
const BOYS = /\b(boys?|mens?|gents|male)\b/, GIRLS = /\b(girls?|womens?|ladies|lady|female)\b/, HOSTEL = /\b(hostels?|hostal|pgs?|paying guest|co ?living)\b/;
const PLAIN = new Set(`boy boys girl girls men mens women womens ladies lady gents male female hostel hostels hostal pg pgs paying guest guests co living coliving deluxe luxury executive
  the and of for to be at in near no new sri shri shree sree house home room rooms block building floor gate main road village moinabad monibad moinabd aziznagar chilkur himayatnagar hyderabad`.split(/\s+/));
export const norm = (s) => String(s || '').toLowerCase().replace(/['’`.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => [...new Set(norm(s).split(' ').filter((w) => w && !PLAIN.has(w)))];
const initials = (s) => norm(s).split(' ').filter((w) => !['to', 'be', 'of', 'the', 'and', 'for'].includes(w)).map((w) => w[0]).join('');
// the same word, or one letter different in a longer word (Yasoda / Yashoda)
function sameWord(a, b) { if (a === b) return true; if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i); }
const gender = (s) => { const n = norm(s), b = BOYS.test(n), g = GIRLS.test(n); return b === g ? '' : b ? 'b' : 'g'; };
export const placeGroup = (l) => (HOSTEL.test(norm(`${l.kind} ${l.name}`)) ? 'hostel' : /college|school|universit/i.test(`${l.kind} ${l.name}`) ? 'college' : 'other');

/** The listed place a typed name + GPS point means, or null. Both the name and the distance have to fit. */
export function matchPlace(places, name, point) {
  const typed = words(name), n = norm(name), isHostel = HOSTEL.test(n); if (!n || point?.lat == null) return null;
  let best = null;
  for (const l of places) { if (l.lat == null || (isHostel && l.group !== 'hostel') || (gender(name) && gender(l.name) && gender(name) !== gender(l.name))) continue;
    const m = straightM(point, l); if (m > (l.group === 'hostel' ? 300 : 500)) continue;
    const lw = words(l.name), shared = typed.filter((w) => lw.some((x) => sameWord(w, x))).length, union = typed.length + lw.length - shared;
    const fit = n === norm(l.name) || (l.group !== 'hostel' && typed.length && typed[0].length >= 3 && typed[0] === initials(l.name)) ? 1 : !shared ? 0 : shared === typed.length || shared / union >= 0.6 ? shared / union : 0;
    if (fit && (!best || fit > best.fit || (fit === best.fit && m < best.m))) best = { l, fit, m }; }
  return best?.l || null;
}

// every order with the place it belongs to: { key, group } ('p12' = listed place 12, 't:...' = typed hostel, null = home / other address)
function placed(db) {
  const places = db.prepare('SELECT id, name, kind, area, lat, lng, active FROM delivery_locations ORDER BY active DESC, id').all().map((l) => ({ ...l, group: placeGroup(l) }));
  const byId = new Map(places.map((l) => [l.id, l])), byName = new Map(places.map((l) => [norm(l.name), l])), typed = new Map(), memo = new Map();
  const orders = db.prepare(`SELECT o.id, o.customer_id, o.restaurant_id, o.status, o.total_paise, o.created_at, o.delivery_location_id AS lid, o.dest_location_name AS lname, o.dest_place_name AS pname, o.dest_building AS bname,
      o.dest_label AS label, o.dest_lat AS lat, o.dest_lng AS lng, (SELECT COALESCE(SUM(i.qty),0) FROM order_items i WHERE i.order_id=o.id) AS items
    FROM orders o WHERE o.status IN ${BOUGHT} OR o.status IN ${LOST} ORDER BY o.id`).all();
  const find = (o) => { const l = byId.get(o.lid) || (o.lname && byName.get(norm(o.lname))); if (l) return l;
    const lives = ['hostel', 'pg'].includes(o.label), name = o.pname || (lives ? o.bname : ''); if (!norm(name)) return null;
    const hit = matchPlace(places, name, o); if (hit) return hit;
    if (!lives && !HOSTEL.test(norm(name))) return null;
    const key = `t:${[gender(name), ...words(name).sort()].filter(Boolean).join('-') || norm(name).replace(/ /g, '-')}`;
    if (!typed.has(key)) typed.set(key, { key, name: String(name).trim(), group: 'hostel', typed: true });
    return typed.get(key); };
  for (const o of orders) { const k = [o.lid, o.lname, o.pname, o.bname, o.label, o.lat, o.lng].join('|'); if (!memo.has(k)) memo.set(k, find(o)); o.place = memo.get(k); o.lost = ['REJECTED', 'CANCELLED'].includes(o.status); }
  return { places, typed: [...typed.values()], orders };
}
const keyOf = (p) => p.key || `p${p.id}`;
const about = (p) => ({ key: keyOf(p), name: p.name, kind: p.typed ? null : p.kind, area: p.typed ? null : p.area, group: p.group, listed: !p.typed, active: p.typed ? true : !!p.active });
const tally = (list) => ({ orders: list.length, items: list.reduce((s, o) => s + o.items, 0), customers: new Set(list.map((o) => o.customer_id)).size, sales_paise: list.reduce((s, o) => s + o.total_paise, 0) });

/** Ranking for a period (from = null: all time). "Before" is the period of the same length just before it, up to the same point in time. */
export function placeRanking(db, { from = null, to = null, group = 'hostel', now = Date.now() } = {}) {
  const { places, typed, orders } = placed(db), want = (p) => group === 'all' || p.group === group;
  const len = from ? Date.parse(to) - Date.parse(from) : 0, end = from ? Math.min(Date.parse(to), Math.max(now, Date.parse(from))) : 0;
  const pFrom = from && new Date(Date.parse(from) - len).toISOString(), pTo = from && new Date(end - len).toISOString();
  const saved = new Map(db.prepare('SELECT delivery_location_id AS id, COUNT(DISTINCT customer_id) AS n FROM customer_addresses WHERE active=1 AND delivery_location_id IS NOT NULL GROUP BY 1').all().map((x) => [x.id, x.n]));
  const by = new Map(), box = (k) => { if (!by.has(k)) by.set(k, { now: [], before: 0, last: null }); return by.get(k); };
  const here = [], elsewhere = [];      // elsewhere: the customer says "hostel / PG" but the order went to a college, area or other listed place
  for (const o of orders) { if (o.lost) continue; const inNow = !from || (o.created_at >= from && o.created_at < to);
    if (inNow) { here.push(o); if (o.place && o.place.group !== 'hostel' && ['hostel', 'pg'].includes(o.label)) elsewhere.push(o); }
    if (!o.place) continue; const b = box(keyOf(o.place)); b.last = o.created_at;
    if (inNow) b.now.push(o); else if (from && o.created_at >= pFrom && o.created_at < pTo) b.before++; }
  const rows = [...places, ...typed].filter(want).map((p) => { const b = by.get(keyOf(p)) || { now: [], before: 0, last: null };
    return { ...about(p), ...tally(b.now), before_orders: from ? b.before : null, last_order_at: b.last, saved: p.typed ? 0 : saved.get(p.id) || 0 }; }).filter((x) => x.orders || (x.listed && x.active));
  const buying = rows.filter((x) => x.orders).sort((a, b) => b.orders - a.orders || b.items - a.items || b.sales_paise - a.sales_paise || a.name.localeCompare(b.name));
  // not ordering: the ones that used to order first (worth a visit), most recent first; then those that never ordered
  const quiet = rows.filter((x) => !x.orders).sort((a, b) => b.before_orders - a.before_orders || String(b.last_order_at || '').localeCompare(String(a.last_order_at || '')) || b.saved - a.saved || a.name.localeCompare(b.name));
  return { range: { from, to }, group, totals: { ...tally(here.filter((o) => o.place && want(o.place))), places: rows.length, buying: buying.length, quiet: quiet.length, never: quiet.filter((x) => !x.last_order_at).length }, all_orders: here.length,
    unclear: group === 'hostel' ? tally(elsewhere).orders : 0, homes: here.filter((o) => !o.place).length, buying, quiet };
}

/** One place: today / 7 days / 30 days / all time, the last 14 days, what they order, when, from where, and the latest orders. */
export function placeDetail(db, key, now = Date.now()) {
  const { places, typed, orders } = placed(db), p = [...places, ...typed].find((x) => keyOf(x) === key); if (!p) return null;
  const all = orders.filter((o) => o.place === p), ok = all.filter((o) => !o.lost), start = (n) => new Date(Math.floor((now + IST) / DAY) * DAY - n * DAY - IST).toISOString(), since = (n) => ok.filter((o) => o.created_at >= start(n));
  const hours = Array(24).fill(0); for (const o of ok) hours[new Date(Date.parse(o.created_at) + IST).getUTCHours()]++;
  const days = Array.from({ length: 14 }, (_, i) => { const a = start(13 - i), b = start(12 - i); return { date: new Date(Date.parse(a) + IST).toISOString().slice(0, 10), orders: ok.filter((o) => o.created_at >= a && o.created_at < b).length }; });
  const ids = JSON.stringify(ok.map((o) => o.id)), IN = 'o.id IN (SELECT value FROM json_each(?))', per = new Map(); for (const o of ok) per.set(o.customer_id, (per.get(o.customer_id) || 0) + 1);
  const mins = db.prepare(`SELECT (julianday(d.created_at)-julianday(s.created_at))*1440 FROM orders o JOIN order_events d ON d.order_id=o.id AND d.event_type='DELIVERED' JOIN order_events s ON s.order_id=o.id AND s.event_type='PAYMENT_SUCCESS' WHERE o.status='DELIVERED' AND ${IN} GROUP BY o.id`).pluck().all(ids);
  return { place: about(p), periods: [['Today', tally(since(0))], ['Last 7 days', tally(since(6))], ['Last 30 days', tally(since(29))], ['All time', tally(ok)]].map(([label, t]) => ({ label, ...t })), days,
    repeat_customers: [...per.values()].filter((n) => n > 1).length, lost: all.length - ok.length, busiest_hour: ok.length ? hours.indexOf(Math.max(...hours)) : null, delivery_min: mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null,
    typed_names: p.typed ? [] : [...new Set(all.filter((o) => o.lid !== p.id && o.pname).map((o) => o.pname.trim()))].slice(0, 8),
    dishes: db.prepare(`SELECT i.name, SUM(i.qty) AS n FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${IN} GROUP BY i.name ORDER BY n DESC, i.name LIMIT 8`).all(ids),
    restaurants: db.prepare(`SELECT r.name, COUNT(*) AS n FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE ${IN} GROUP BY r.id ORDER BY n DESC, r.name LIMIT 6`).all(ids),
    recent: db.prepare(`SELECT o.order_code, o.status, o.total_paise, o.created_at, o.customer_name, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE ${IN} ORDER BY o.id DESC LIMIT 15`).all(JSON.stringify(all.map((o) => o.id))) };
}

/** Customers of one listed place: they saved it as an address, or ordered there (typed names and GPS points that fit count too). */
export function placePeople(db, placeId) {
  const id = Number(placeId), { places, orders } = placed(db), p = places.find((x) => x.id === id); if (!p) return [];
  const out = new Set(orders.filter((o) => o.place === p).map((o) => o.customer_id));
  for (const a of db.prepare('SELECT customer_id, delivery_location_id AS lid, place_name, building, label, lat, lng FROM customer_addresses WHERE active=1').all())
    if (a.lid === id || (a.lid == null && matchPlace(places, a.place_name || (['hostel', 'pg'].includes(a.label) ? a.building : ''), a) === p)) out.add(a.customer_id);
  return [...out];
}
