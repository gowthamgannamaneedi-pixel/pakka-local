// Hostel report (owner, 12 Dec 2026): which hostels order the most, which stopped, which never ordered; today / 7 / 30 days / all time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { matchPlace, placeGroup } from '../src/services/placeReport.js';

const W = await makeWorld('9563');
test.after(() => W.close());
const P = { lat: 17.33, lng: 78.28 }, off = (m, p = P) => ({ lat: p.lat + m / 111195, lng: p.lng }), ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
W.db.prepare('DELETE FROM customer_addresses').run(); W.db.prepare('DELETE FROM delivery_locations').run();
const place = (name, kind, m) => Number(W.db.prepare('INSERT INTO delivery_locations (name,kind,address,area,lat,lng) VALUES (?,?,?,?,?,?)').run(name, kind, 'Main Road', 'Moinabad', off(m).lat, off(m).lng).lastInsertRowid);
const yashoda = place('Yashoda deluxe boys Pg', "Men's PG", 0), yash2 = place('YASHODA BOYS HOSTEL 2', "Men's PG", 120), yvr = place('YVR Luxury Girls PG', "Women's PG", 60), cdu = place('Chaitanya (Deemed to be University)', 'College', 200), never = place('Gopi Boys Hostel', "Men's PG", 2000), quiet = place('Balaji Girls Hostel', "Women's PG", 3000);
let n = 0; const cust = (i) => { const ph = W.ph(800 + i); return W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(ph) || Number(W.db.prepare("INSERT INTO users (role,phone,name) VALUES ('customer',?,?)").run(ph, 'C' + i).lastInsertRowid); };
const order = ({ lid = null, typed = null, building = null, label = 'pg', at = P, days = 0, qty = 1, status = 'DELIVERED', who = 1, total = 20000 }) => { const t = ago(days), l = lid && W.db.prepare('SELECT name FROM delivery_locations WHERE id=?').pluck().get(lid);
  const id = W.db.prepare(`INSERT INTO orders (order_code,customer_id,restaurant_id,status,delivery_location_id,dest_kind,dest_location_name,dest_place_name,dest_building,dest_label,dest_lat,dest_lng,items_base_paise,markup_paise,delivery_paise,total_paise,commission_bps,commission_paise,restaurant_payout_paise,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,0,0,0,?,?)`).run(`PLHR${++n}`, cust(who), W.rest, status, lid, lid ? 'listed' : 'gps', l, l || typed, building, label, at.lat, at.lng, total, total, t, t).lastInsertRowid;
  W.db.prepare('INSERT INTO order_items (order_id,food_item_id,name,qty,base_price_paise,customer_price_paise) VALUES (?,?,?,?,?,?)').run(id, W.item, 'Biryani', qty, total, total); return id; };
const rep = async (q = 'preset=7d') => { const r = await W.call('GET', '/api/admin/place-report?' + q, null, W.admin); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const row = (r, id) => [...r.buying, ...r.quiet].find((x) => x.key === `p${id}`);

test('typed names go to the right hostel only when both the name and the place fit', () => {
  const L = W.db.prepare('SELECT * FROM delivery_locations').all().map((l) => ({ ...l, group: placeGroup(l) })), m = (name, at = P) => matchPlace(L, name, at)?.id ?? null;
  for (const s of ['Yashoda deluxe boys pg', 'Yasoda hostel', 'Yashoda Deluxe mens PG', 'YASHODA  hostel']) assert.equal(m(s), yashoda, s);
  assert.equal(m('Yashoda boys hostel 2'), yash2);
  assert.equal(m('YVR Luxury Boys PG'), null, 'a boys hostel is not the girls hostel of the same name');
  assert.equal(m('Hadhvika girls hostel'), null, 'close by, but another name'); assert.equal(m('Yashoda hostel', off(5000)), null, 'same name, far away');
  for (const s of ['Cdu', 'CDU', 'Chaitanya deemed University']) assert.equal(m(s), cdu, s);
  assert.equal(m('Sri Laxmi deluxe girls hostel cdu'), null, 'a hostel near the college is not the college');
});

test('ranking: orders, items, people, money; listed and typed together; lost orders left out', async () => {
  order({ lid: yashoda, qty: 2, who: 1 }); order({ typed: 'Yasoda hostel', qty: 3, who: 2 }); order({ lid: yashoda, who: 1, days: 2 }); order({ lid: yvr, label: 'pg', who: 3 });
  order({ lid: yashoda, status: 'CANCELLED', who: 4 }); order({ lid: yashoda, status: 'EXPIRED', who: 4 }); order({ lid: yashoda, days: 9, who: 5 });
  order({ lid: quiet, days: 8, who: 6 }); order({ typed: 'Hadhvika girls hostel, monibad', who: 7 }); order({ typed: 'Hadhvika Girls Hostel', who: 8 });
  order({ lid: cdu, label: 'college', who: 9 }); order({ lid: cdu, label: 'hostel', who: 9 }); order({ typed: '', building: 'Blue building', label: 'home', who: 10 });
  const r = await rep();
  assert.deepEqual(r.buying.map((x) => [x.name, x.orders]), [['Yashoda deluxe boys Pg', 3], ['Hadhvika girls hostel, monibad', 2], ['YVR Luxury Girls PG', 1]]);
  const y = row(r, yashoda); assert.deepEqual([y.items, y.customers, y.sales_paise, y.before_orders, y.listed], [6, 2, 60000, 1, true]); assert.equal(r.buying[1].listed, false);
  assert.deepEqual(r.quiet.map((x) => x.key), [`p${quiet}`, `p${never}`, `p${yash2}`]); assert.equal(r.quiet[0].before_orders, 1); assert.equal(row(r, never).last_order_at, null);
  assert.deepEqual([r.totals.orders, r.totals.buying, r.totals.quiet, r.totals.never, r.unclear, r.homes, r.all_orders], [6, 3, 3, 2, 1, 1, 9]);
  assert.ok(!JSON.stringify(r).includes('Blue building'), 'homes are never listed');
});

test('today, all time and colleges', async () => {
  assert.equal(row(await rep('preset=today'), yashoda).orders, 2); const a = await rep('preset=all'); assert.equal(row(a, yashoda).orders, 4); assert.equal(row(a, yashoda).before_orders, null); assert.equal(row(a, quiet).orders, 1);
  const c = await rep('preset=7d&group=college'); assert.deepEqual(c.buying.map((x) => [x.key, x.orders]), [[`p${cdu}`, 2]]); assert.equal(c.unclear, 0);
  assert.equal((await rep('preset=7d&group=all')).totals.orders, 8);
});

test('one hostel in detail; only admins', async () => {
  const d = (await W.call('GET', `/api/admin/place-report/one?key=p${yashoda}`, null, W.admin)).body;
  assert.deepEqual(d.periods.map((x) => [x.label, x.orders, x.items]), [['Today', 2, 5], ['Last 7 days', 3, 6], ['Last 30 days', 4, 7], ['All time', 4, 7]]);
  assert.deepEqual([d.days.length, d.days[13].orders, d.days[11].orders, d.repeat_customers, d.lost, d.dishes[0].n, d.typed_names[0]], [14, 2, 1, 1, 1, 7, 'Yasoda hostel']); assert.equal(d.recent.length, 5);
  const key = (await rep()).buying.find((x) => !x.listed).key; assert.equal((await W.call('GET', '/api/admin/place-report/one?key=' + encodeURIComponent(key), null, W.admin)).body.periods[3].orders, 2);
  assert.equal((await W.call('GET', '/api/admin/place-report/one?key=p99999', null, W.admin)).status, 404);
  for (const t of [W.rider, W.owner, W.cust]) assert.equal((await W.call('GET', '/api/admin/place-report', null, t)).status, 403);
});
