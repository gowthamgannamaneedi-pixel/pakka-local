// Gender (owner, 29 Dec): the customer's own optional choice, only for the boy or girl in the order pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9686');
test.after(() => W.close());
const custId = W.db.prepare("SELECT id FROM users WHERE role='customer' ORDER BY id LIMIT 1").pluck().get();
const me = async () => (await W.call('GET', '/api/customer/me', null, W.cust)).body.user.gender;
const set = (gender, who = W.cust) => W.call('PUT', '/api/customer/gender', { gender }, who);

test('not chosen at first; the customer chooses, changes and removes it; the order page gets it', async () => {
  assert.equal(await me(), null);
  const o = await W.paidOrder(), page = async () => (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal((await page()).customer_gender, null);
  for (const bad of ['boy', '', 1, 'MALE']) assert.equal((await set(bad)).status, 400, String(bad));
  assert.equal((await set('male')).status, 200); assert.equal(await me(), 'male'); assert.equal((await page()).customer_gender, 'male');
  await set('female'); assert.equal((await page()).customer_gender, 'female');
  assert.equal((await W.call('PUT', '/api/customer/preferences', { promo_opt_in: true }, W.cust)).status, 200); assert.equal(await me(), 'female', 'other settings do not touch it');
  await set(null); assert.equal(await me(), null);
});

test('restaurants and delivery partners never get it and cannot set it', async () => {
  await set('female'); const o = await W.paidOrder();
  for (const who of [W.owner, W.rider]) { assert.equal((await set('male', who)).status, 403); assert.equal((await W.call('PUT', `/api/admin/customers/${custId}/gender`, { gender: 'male' }, who)).status, 403); }
  const r = await W.call('GET', '/api/restaurant/orders', null, W.owner); assert.equal(r.status, 200); assert.ok(JSON.stringify(r.body).includes(o.order_code)); assert.doesNotMatch(JSON.stringify(r.body), /gender/i);
  assert.equal(await me(), 'female');
});

test('admin sees it in Customers, can correct or clear it (audit log); deleting the account wipes it', async () => {
  const row = async () => (await W.call('GET', '/api/admin/customers', null, W.admin)).body.customers.find((c) => c.id === custId);
  assert.equal((await row()).gender, 'female');
  const put = (gender, id = custId) => W.call('PUT', `/api/admin/customers/${id}/gender`, { gender }, W.admin);
  assert.equal((await put('x')).status, 400); assert.equal((await put('male', 999999)).status, 404);
  assert.equal((await put('male')).status, 200); assert.equal((await row()).gender, 'male');
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='customer.gender' AND target_id=?").get(String(custId)));
  await put(null); assert.equal(await me(), null);
  const { deleteCustomerAccount } = await import('../src/services/accountDeletion.js'); await set('male');
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE customer_id=?").run(custId);
  const r = deleteCustomerAccount(W.db, W.db.prepare('SELECT * FROM users WHERE id=?').get(custId), 'test');
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(W.db.prepare('SELECT gender FROM customers WHERE user_id=?').pluck().get(custId), null);
});
