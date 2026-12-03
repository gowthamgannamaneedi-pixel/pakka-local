// Admin adds a restaurant with its photo and logo, imports a menu, then gives dishes their photos (bulk photos uses the same
// per-dish update). Photos are stored as public uploads; the audit log never stores the picture data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const W = await makeWorld('9534');
test.after(() => W.close());

test('admin creates a restaurant with photo and logo, imports the menu and adds dish photos', async () => {
  const c = await W.call('POST', '/api/admin/restaurants', { name: 'Photo Cafe', commission_bps: 1000, markup_paise: 0, approved: true, admin_visible: true, image: PNG, logo: PNG }, W.admin);
  assert.equal(c.status, 201); const id = c.body.id;
  let r = W.db.prepare('SELECT image_path, logo_path FROM restaurants WHERE id=?').get(id); assert.ok(r.image_path && r.logo_path);
  const old = r.logo_path;
  assert.equal((await W.call('PUT', `/api/admin/restaurants/${id}`, { name: 'Photo Cafe', logo: PNG }, W.admin)).status, 200);
  r = W.db.prepare('SELECT image_path, logo_path FROM restaurants WHERE id=?').get(id); assert.notEqual(r.logo_path, old, 'logo replaced'); assert.ok(r.image_path, 'photo kept');
  const audit = W.db.prepare("SELECT metadata FROM audit_logs WHERE action='restaurant.update' ORDER BY id DESC").pluck().get();
  assert.ok(!audit.includes(PNG.slice(0, 20)), 'no picture data in the audit log');
  const imp = await W.call('POST', `/api/admin/restaurants/${id}/menu-import`, { csv: 'Category,Dish,Price,Diet,Prep_min\nChai & Coffee,"Tarumel Chai + Osmania Biscuits",49,veg,5\nChinese,Fried Rice – Egg,129,egg,12' }, W.admin);
  assert.equal(imp.status, 200); assert.equal(imp.body.added, 2);
  const items = (await W.call('GET', `/api/admin/restaurants/${id}/menu`, null, W.admin)).body.items;
  for (const it of items) assert.equal((await W.call('PUT', `/api/admin/restaurants/${id}/menu/${it.id}`, { name: it.name, image: PNG }, W.admin)).status, 200);
  assert.ok(W.db.prepare('SELECT image_path FROM food_items WHERE restaurant_id=?').pluck().all(id).every(Boolean));
  assert.equal(W.db.prepare("SELECT diet FROM food_items WHERE restaurant_id=? AND name LIKE 'Fried Rice%'").pluck().get(id), 'egg');
});

test('"no picture" dishes: customers get the flag, home picture rows leave them out, a real photo still shows', async () => {
  W.db.prepare('UPDATE food_items SET image_path=NULL, base_price_paise=9000 WHERE id=?').run(W.item);
  const home = async () => (await W.call('GET', '/api/public/home-dishes')).body.budget.some((x) => x.id === W.item);
  assert.equal(await home(), true, 'shown before');
  const set = (on, ids = [W.item]) => W.call('PUT', `/api/admin/restaurants/${W.rest}/no-photo`, { item_ids: ids, on }, W.admin);
  assert.equal((await set(true)).body.updated, 1);
  const menu = (await W.call('GET', `/api/public/restaurants/${W.rest}/menu`)).body;
  assert.equal(menu.items.find((i) => i.id === W.item).no_photo, 1);
  assert.equal(await home(), false, 'not on picture rows');
  W.db.prepare("UPDATE food_items SET image_path='x.png' WHERE id=?").run(W.item);
  assert.equal(await home(), true, 'its own photo still shows');
  W.db.prepare('UPDATE food_items SET image_path=NULL WHERE id=?').run(W.item);
  assert.equal((await set(false)).body.updated, 1); assert.equal(await home(), true);
  assert.equal((await W.call('PUT', `/api/admin/restaurants/${W.rest}/no-photo`, { item_ids: [W.item], on: true }, W.cust)).status, 403, 'admins only');
  assert.equal((await set(true, [999999])).body.updated, 0, 'other dishes untouched');
});
