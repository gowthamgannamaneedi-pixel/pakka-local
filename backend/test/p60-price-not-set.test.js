// A dish can be saved without a price (₹0 = not set yet); customers never see or order it until a price is entered (owner, 12 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9560');
test.after(() => W.close());
const M = () => `/api/admin/restaurants/${W.rest}/menu`;
const seen = async () => (await W.call('GET', `/api/public/restaurants/${W.rest}/menu`, null, W.cust)).body.items.map((i) => i.name);

test('a dish without a price stays hidden, cannot be switched on or ordered, and shows once admin sets the price', async () => {
  const dish = { name: 'Ghee Karam Idly', base_price_paise: 0, prep_time_min: 10, diet: 'veg' };
  const bad = await W.call('POST', M(), dish, W.admin); assert.equal(bad.status, 400); assert.equal(bad.body.code, 'PRICE_REQUIRED');
  const r = await W.call('POST', M(), { ...dish, available: false }, W.admin); assert.equal(r.status, 201); const id = r.body.id;
  assert.ok(!(await seen()).includes(dish.name));
  const on = await W.call('PUT', `${M()}/${id}`, { name: dish.name, available: true }, W.admin); assert.equal(on.status, 400); assert.equal(on.body.code, 'PRICE_REQUIRED');
  assert.equal((await W.call('POST', '/api/customer/orders', W.cart({ items: [{ id, qty: 1 }] }), W.cust)).status, 409);
  assert.equal((await W.call('PUT', `${M()}/${id}`, { name: dish.name, base_price_paise: 5000, available: true }, W.admin)).status, 200);      // our built-in photo counts as its photo
  assert.ok((await seen()).includes(dish.name));
  const zero = await W.call('PUT', `${M()}/${id}`, { name: dish.name, base_price_paise: 0 }, W.admin); assert.equal(zero.status, 400, 'a dish on sale cannot drop to ₹0');
});
