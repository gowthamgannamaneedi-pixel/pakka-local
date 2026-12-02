// Customer home rows: "Meals on a budget" (dishes up to Rs 199 at open kitchens) and "Most ordered this week" (real paid
// orders of the last 7 days, at least 2 orders per dish). Unpaid or old orders never count; hidden dishes never show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9532');
test.after(() => W.close());
const get = async () => (await W.call('GET', '/api/public/home-dishes')).body;
const price = () => W.db.prepare('SELECT f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.id=?').pluck().get(W.item);

test('budget lists open-kitchen dishes up to Rs 199, cheapest first; dearer dishes are left out', async () => {
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(9000, W.item);
  let d = await get(); const mine = d.budget.find((x) => x.id === W.item);
  assert.ok(mine, 'cheap dish listed'); assert.equal(mine.price_paise, price()); assert.equal(mine.restaurant_id, W.rest);
  const ps = d.budget.map((x) => x.price_paise); assert.deepEqual(ps, [...ps].sort((a, b) => a - b));
  assert.ok(d.budget.every((x) => x.price_paise <= 19900));
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(25000, W.item);
  d = await get(); assert.ok(!d.budget.some((x) => x.id === W.item), 'over Rs 199');
  W.db.prepare('UPDATE food_items SET base_price_paise=? WHERE id=?').run(9000, W.item);
  assert.ok(!('base_price_paise' in (await get()).budget[0]), 'only the customer price is sent');
});

test('most ordered counts paid orders of the last 7 days (2 or more), not unpaid, failed or older ones', async () => {
  assert.equal((await get()).popular.length, 0, 'no orders yet');
  await W.paidOrder();
  assert.equal((await get()).popular.length, 0, 'one order is not a ranking');
  await W.call('POST', '/api/customer/orders', W.cart(), W.cust);      // created but never paid
  assert.equal((await get()).popular.length, 0, 'unpaid order does not count');
  await W.paidOrder();
  let p = (await get()).popular; assert.equal(p.length, 1); assert.equal(p[0].id, W.item); assert.equal(p[0].orders_7d, 2);
  W.db.prepare("UPDATE orders SET created_at=? WHERE status!='PAYMENT_PENDING'").run(new Date(Date.now() - 8 * 864e5).toISOString());
  assert.equal((await get()).popular.length, 0, 'older than 7 days');
  W.db.prepare("UPDATE orders SET created_at=?").run(new Date().toISOString());
  W.db.prepare('UPDATE food_items SET available=0 WHERE id=?').run(W.item);
  p = (await get()); assert.equal(p.popular.length, 0, 'sold out dish is not offered'); assert.ok(!p.budget.some((x) => x.id === W.item));
  W.db.prepare('UPDATE food_items SET available=1 WHERE id=?').run(W.item);
});

test('restaurants list says how many veg dishes each kitchen has (for Veg mode)', async () => {
  const r = (await W.call('GET', '/api/public/restaurants')).body.restaurants.find((x) => x.id === W.rest);
  assert.equal(typeof r.veg_count, 'number');
  assert.equal(r.veg_count, W.db.prepare("SELECT COUNT(*) FROM food_items WHERE restaurant_id=? AND deleted=0 AND available=1 AND diet='veg'").pluck().get(W.rest));
});

// ---- "Recommended for you" ----
const clone = (table, row, over) => { const r = { ...row, ...over }; delete r.id; const cols = Object.keys(r);
  return W.db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => r[c])).lastInsertRowid; };
const dish = (rid, name, rupees, diet = 'veg', extra = {}) => clone('food_items', W.db.prepare('SELECT * FROM food_items WHERE id=?').get(W.item), { restaurant_id: rid, name, base_price_paise: rupees * 100, diet, image_path: null, category_id: null, ...extra });
const sugg = async (token, q = '') => (await W.call('GET', `/api/${token ? 'customer' : 'public'}/home-dishes${q}`, null, token)).body;

test('with only one kitchen open the row is still filled (up to 12 dishes)', async () => {
  for (let k = 1; k <= 14; k++) dish(W.rest, `Solo dish ${k}`, 50 + k * 5);
  const s = (await sugg(null)).suggest;
  assert.equal(new Set(s.map((x) => x.restaurant_id)).size, 1); assert.equal(s.length, 12);
});

test('suggestions mix several kitchens (2 each first), never repeat a dish name, and give a true reason', async () => {
  const R2 = clone('restaurants', W.db.prepare('SELECT * FROM restaurants WHERE id=?').get(W.rest), { name: 'Second Kitchen' });
  const st = W.db.prepare('SELECT * FROM restaurant_operating_status WHERE restaurant_id=?').get(W.rest); if (st) clone('restaurant_operating_status', { ...st, restaurant_id: R2 });
  const R3 = clone('restaurants', W.db.prepare('SELECT * FROM restaurants WHERE id=?').get(W.rest), { name: 'Third Kitchen' });
  if (st) clone('restaurant_operating_status', { ...st, restaurant_id: R3 });
  for (const [rid, pre] of [[W.rest, 'A'], [R2, 'B'], [R3, 'C']]) for (let k = 1; k <= 5; k++) dish(rid, `${pre} dish ${k}`, 60 + k * 10, k % 2 ? 'veg' : 'nonveg');
  dish(R2, 'Biryani', 150, 'nonveg');      // same name as the first kitchen's dish
  const s = (await sugg(null)).suggest;
  const kitchens = new Set(s.map((x) => x.restaurant_id)); assert.equal(kitchens.size, 3, 'all three kitchens appear');
  const first6 = s.slice(0, 6), per = {}; for (const x of first6) per[x.restaurant_id] = (per[x.restaurant_id] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n <= 2), 'no kitchen fills the start of the row');
  const names = s.map((x) => x.name.toLowerCase()); assert.equal(new Set(names).size, names.length, 'no repeated dish name');
  assert.ok(s.length <= 12); assert.ok(s.every((x) => x.reason && x.reason_code));
  assert.equal((await sugg(null)).personal, false, 'guest: not personal');
  const v = (await sugg(null, '?veg=1')); assert.ok(v.suggest.length && v.suggest.every((x) => x.diet === 'veg')); assert.ok(v.budget.every((x) => x.diet === 'veg'));
});

test('a customer who ordered a dish sees it first with "You ordered this ..."; guests never get personal reasons', async () => {
  const s = await sugg(W.cust);
  assert.equal(s.personal, true, 'has paid orders from the earlier test');
  assert.equal(s.suggest[0].id, W.item); assert.equal(s.suggest[0].reason_code, 'again'); assert.match(s.suggest[0].reason, /You ordered this 2 times/);
  assert.ok(!(await sugg(null)).suggest.some((x) => x.reason_code === 'again' || x.reason_code === 'kitchen'), 'guest list is not personal');
  assert.equal((await W.call('GET', '/api/customer/home-dishes')).status, 401, 'personal suggestions need sign-in');
});
