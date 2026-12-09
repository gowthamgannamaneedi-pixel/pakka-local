// Admin order search looks through every order by code, restaurant, customer name or mobile, and combines with the status filter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
const W = await makeWorld('9445'); test.after(() => W.close());
test('admin order search', async () => {
  const a = await W.paidOrder(), b = await W.paidOrder();
  W.db.prepare("UPDATE orders SET customer_name='Zed 100%', status='CANCELLED' WHERE id=?").run(a.id);
  const get = async (qs) => { const r = await W.call('GET', '/api/admin/orders?' + qs, undefined, W.admin); assert.equal(r.status, 200); return (r.json ?? r.body ?? r.data).orders.map((o) => o.order_code); };
  assert.deepEqual(await get('q=' + a.order_code.slice(-6).toLowerCase()), [a.order_code]);
  assert.deepEqual(await get('q=' + encodeURIComponent('100%')), [a.order_code]);
  assert.deepEqual(await get('q=' + encodeURIComponent('%')), [a.order_code]);          // % is a plain character, not "match everything"
  assert.deepEqual(await get('status=CANCELLED&q='), [a.order_code]);
  assert.equal((await get('status=&q=')).length, 2); assert.ok((await get('q=Test')).includes(b.order_code));
  assert.deepEqual(await get('status=CANCELLED&q=' + b.order_code), []);
});
