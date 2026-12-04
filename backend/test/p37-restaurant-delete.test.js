// Delete a restaurant (owner's request 2026-12-04, "Deekshith Cafe delete it"): main admin only, typed name + password,
// backup first; menu, categories and hours go; the owner login is switched off and signed out (not deleted);
// restaurants with orders are refused (hide them instead); the action is audit-logged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, PW } from './helpers/world.js';

const W = await makeWorld('9682');
test.after(() => W.close());
const n = (t, rid) => W.db.prepare(`SELECT COUNT(*) FROM ${t} WHERE restaurant_id=?`).pluck().get(rid);

test('a restaurant without orders can be deleted; one with orders cannot', async () => {
  const rid = (await W.call('POST', '/api/admin/restaurants', { name: 'Old Cafe', commission_bps: 1000, markup_paise: 0 }, W.admin)).body.id;
  await W.call('POST', '/api/admin/users', { role: 'restaurant', name: 'Old Owner', phone: W.ph(111), password: PW, restaurant_id: rid }, W.admin);
  const ownerTok = await W.staff('restaurant', W.ph(111)); assert.ok(ownerTok);
  const cat = (await W.call('POST', `/api/admin/restaurants/${rid}/categories`, { name: 'Snacks' }, W.admin)).body.id;
  assert.equal((await W.call('POST', `/api/admin/restaurants/${rid}/menu`, { name: 'Puff', base_price_paise: 3000, prep_time_min: 5, available: false, category_id: cat }, W.admin)).status, 201);
  await W.call('PUT', `/api/admin/restaurants/${rid}/hours`, { days: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, closed: false, open: '10:00', close: '22:00' })) }, W.admin);
  const ownerId = W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(W.ph(111));
  const users = W.db.prepare('SELECT COUNT(*) FROM users').pluck().get();

  const url = `/api/admin/restaurants/${rid}/delete`;
  assert.equal((await W.call('POST', url, { reauth_password: PW, confirm: 'Old Cafe' }, W.cust)).status, 403);
  assert.equal((await W.call('POST', url, { reauth_password: PW, confirm: 'Wrong name' }, W.admin)).status, 400);
  assert.notEqual((await W.call('POST', url, { reauth_password: 'wrong-password', confirm: 'Old Cafe' }, W.admin)).status, 200);
  assert.ok(W.db.prepare('SELECT 1 FROM restaurants WHERE id=?').get(rid));

  const r = await W.call('POST', url, { reauth_password: PW, confirm: 'Old Cafe' }, W.admin);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.owner_logins_switched_off, 1);
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM restaurants WHERE id=?').pluck().get(rid), 0);
  for (const t of ['food_items', 'food_categories', 'restaurant_hours', 'restaurant_users']) assert.equal(n(t, rid), 0, t);
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM users').pluck().get(), users);                 // the login is kept…
  assert.equal(W.db.prepare('SELECT active FROM users WHERE id=?').pluck().get(ownerId), 0);   // …but switched off
  assert.notEqual((await W.call('GET', '/api/restaurant/menu', null, ownerTok)).status, 200);  // and signed out
  assert.equal(W.db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action='restaurant.delete'").pluck().get(), 1);

  // the main test restaurant has an order: refused, nothing changed
  await W.paidOrder();
  const items = n('food_items', W.rest);
  const x = await W.call('POST', `/api/admin/restaurants/${W.rest}/delete`, { reauth_password: PW, confirm: 'Test Kitchen' }, W.admin);
  assert.equal(x.status, 409); assert.equal(x.body.code, 'HAS_HISTORY');
  assert.ok(W.db.prepare('SELECT 1 FROM restaurants WHERE id=?').get(W.rest)); assert.equal(n('food_items', W.rest), items);
  assert.equal((await W.call('GET', '/api/restaurant/menu', null, W.owner)).status, 200);
});
