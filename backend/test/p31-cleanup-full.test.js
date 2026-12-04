// Full removal of test data (owner's request 2026-12-04): test accounts go together with their orders and all order records;
// real orders a test rider delivered stay (rider cleared); append-only records (admin action log, rider verification
// history) are never deleted; a preview changes nothing; main admin with password only; backup first.
import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { makeWorld, PW } from './helpers/world.js';

const W = await makeWorld('9661');
test.after(() => W.close());
const add = (role, phone, name) => W.db.prepare('INSERT INTO users (role, phone, name, password_hash) VALUES (?,?,?,?)').run(role, phone, name, bcrypt.hashSync(PW, 4)).lastInsertRowid;
const n = (sql, ...a) => W.db.prepare(sql).pluck().get(...a);

test('full removal deletes test accounts with their orders, keeps real orders and append-only records', async () => {
  const tok = await W.customer('+915000000401', 'TEST Shopper');
  const testOrder = await W.paidOrder({}, tok);
  const realOrder = await W.paidOrder();
  const tAdmin = add('admin', '+915000000402', 'TEST Pakka Admin');
  const tRider = add('rider', '+915000000411', 'Demo Rider 9');
  const vRider = add('rider', '+915000000412', 'Demo Rider 10');
  W.db.prepare('UPDATE orders SET rider_id=? WHERE id=?').run(tRider, realOrder.id);
  W.db.prepare("INSERT INTO rider_verification_history (rider_id, status, admin_id) VALUES (?, 'APPROVED', ?)").run(vRider, tAdmin);
  const demoRest = W.db.prepare("INSERT INTO restaurants (name, approved, admin_visible) VALUES ('Demo Restaurant 7', 1, 0)").run().lastInsertRowid;
  const place = W.db.prepare("INSERT INTO delivery_locations (name,address,delivery_fee_paise) VALUES ('TEST Hostel 9','Road 9',4000)").run().lastInsertRowid;
  const addr = W.db.prepare("INSERT INTO customer_addresses (customer_id, kind, delivery_location_id, label) VALUES (?, 'listed', ?, 'hostel')").run(W.custId, place).lastInsertRowid;
  const audits = n('SELECT COUNT(*) FROM audit_logs'), rvh = n('SELECT COUNT(*) FROM rider_verification_history');

  const pv = await W.call('GET', '/api/admin/cleanup/full', null, W.admin);
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.equal(pv.body.orders, 1); assert.ok(pv.body.counts.payments >= 1, 'payments of the test order are listed');
  assert.ok(n('SELECT 1 FROM orders WHERE id=?', testOrder.id), 'preview changes nothing');
  assert.equal((await W.call('POST', '/api/admin/cleanup/full', {}, W.admin)).status, 401, 'needs the password');

  const run = await W.call('POST', '/api/admin/cleanup/full', { reauth_password: PW }, W.admin);
  assert.equal(run.status, 200, JSON.stringify(run.body)); assert.ok(run.body.backup.endsWith('.sqlite'));
  assert.equal(n('SELECT COUNT(*) FROM orders WHERE id=?', testOrder.id), 0, 'test order deleted');
  assert.equal(n('SELECT COUNT(*) FROM payments WHERE order_id=?', testOrder.id), 0);
  assert.equal(n('SELECT COUNT(*) FROM order_items WHERE order_id=?', testOrder.id), 0);
  assert.equal(n("SELECT COUNT(*) FROM users WHERE phone='+915000000401'"), 0, 'test customer deleted');
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id=?', tRider), 0, 'test rider deleted');
  assert.equal(n('SELECT rider_id FROM orders WHERE id=?', realOrder.id), null, 'real order kept, test rider taken off');
  for (const id of [vRider, tAdmin]) { const u = W.db.prepare('SELECT name, phone, active FROM users WHERE id=?').get(id);
    assert.deepEqual(u, { name: 'Removed test account', phone: `removed-${id}`, active: 0 }, 'emptied, verification history needs it'); }
  assert.equal(n('SELECT COUNT(*) FROM rider_verification_history'), rvh, 'verification history intact');
  assert.ok(n('SELECT COUNT(*) FROM audit_logs') > audits, 'action log never shrinks (and records the clean-up)');
  assert.equal(n('SELECT COUNT(*) FROM restaurants WHERE id=?', demoRest), 0);
  assert.ok(n('SELECT 1 FROM users WHERE id=?', W.custId) && n('SELECT 1 FROM restaurants WHERE id=?', W.rest), 'real data kept');
  assert.equal(n('SELECT COUNT(*) FROM delivery_locations WHERE id=?', place), 0, 'test place deleted');
  assert.equal(n('SELECT COUNT(*) FROM customer_addresses WHERE id=?', addr), 0, 'its saved address goes with it');
  assert.deepEqual(W.db.prepare('PRAGMA foreign_key_check').all(), [], 'no broken links');
  const again = (await W.call('GET', '/api/admin/cleanup/full', null, W.admin)).body;
  assert.equal(again.orders, 0); assert.equal(again.deleted_accounts.length, 0);
});
