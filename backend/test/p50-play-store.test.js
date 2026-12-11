// Google Play launch: a customer deletes their own account (in the app, or by admin for an e-mail request), the public
// "Delete account" page, the privacy policy, and the Digital Asset Links file that lets the Android app open the site full screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { makeWorld, PW } from './helpers/world.js';
import { siteRoutes } from '../src/routes/site.js';

const W = await makeWorld('9540');
const app = express(); app.use(siteRoutes()); const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.close(); W.close(); });
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, text: await r.text() }; };

test('customer deletes their account: blocked while an order is on its way; then personal details wiped, records kept, signed out', async () => {
  const phone = W.ph(470), tok = await W.customer(phone, 'Meera Rao'); const uid = W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(phone);
  const o = await W.call('POST', '/api/customer/orders', W.cart({ instructions: 'Room 214, ring twice' }), tok); assert.equal(o.status, 201);
  W.db.prepare("UPDATE orders SET status='ACCEPTED' WHERE order_code=?").run(o.body.order_code);
  const c = (await W.call('GET', '/api/customer/account/delete', null, tok)).body; assert.equal(c.blockers[0].key, 'active_order');
  let d = await W.call('POST', '/api/customer/account/delete', { confirm: 'DELETE' }, tok); assert.equal(d.status, 409); assert.match(d.body.error, /still in progress/);
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE order_code=?").run(o.body.order_code);
  d = await W.call('POST', '/api/customer/account/delete', { confirm: 'no' }, tok); assert.equal(d.status, 400);
  d = await W.call('POST', '/api/customer/account/delete', { confirm: 'delete', reason: 'Privacy' }, tok); assert.equal(d.status, 200, JSON.stringify(d.body)); assert.equal(d.body.ok, true);
  const u = W.db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  assert.equal(u.name, 'Deleted customer'); assert.notEqual(u.phone, phone); assert.equal(u.active, 0); assert.equal(u.email, null);
  const ord = W.db.prepare('SELECT * FROM orders WHERE order_code=?').get(o.body.order_code);
  assert.ok(ord, 'the order record stays'); assert.ok(ord.total_paise > 0); assert.equal(ord.customer_name, 'Deleted customer'); assert.equal(ord.customer_phone, null); assert.equal(ord.instructions, null); assert.equal(ord.dest_lat, null);
  assert.equal((await W.call('GET', '/api/customer/me', null, tok)).status, 401, 'signed out everywhere');
  const log = W.db.prepare("SELECT * FROM audit_logs WHERE action='customer.account_deleted' AND target_id=?").get(String(uid)); assert.ok(log); assert.match(log.metadata, /Privacy/);
  // the same number signs in again: a new, empty account
  W.db.prepare('DELETE FROM otp_challenges WHERE phone=?').run(phone);      // (skip the 45-second wait between codes)
  const again = await W.customer(phone, 'Meera'); const mr = await W.call('GET', '/api/customer/me', null, again); const me = mr.body.user;
  assert.ok(me, `sign in again: ${mr.status} ${JSON.stringify(mr.body)}`);
  assert.notEqual(me.id, uid); assert.equal((await W.call('GET', '/api/customer/orders', null, again)).body.orders?.length ?? 0, 0);
});

test('admin deletes a customer account for an e-mail request (fresh sign-in needed, DELETE typed)', async () => {
  const phone = W.ph(471); await W.customer(phone, 'Ravi Shankar'); const uid = W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(phone);
  let r = await W.call('POST', `/api/admin/customers/${uid}/delete-account`, { confirm: 'DELETE', reason: 'asked by e-mail' }, W.admin);
  if (r.status === 401) r = await W.call('POST', `/api/admin/customers/${uid}/delete-account`, { confirm: 'DELETE', reason: 'asked by e-mail', reauth_password: PW }, W.admin);
  assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.body)}`);
  assert.equal(W.db.prepare('SELECT name FROM users WHERE id=?').pluck().get(uid), 'Deleted customer');
  const log = W.db.prepare("SELECT * FROM audit_logs WHERE action='customer.account_deleted' AND target_id=?").get(String(uid)); assert.equal(log.actor_role, 'admin');
  const list = (await W.call('GET', '/api/admin/customers', null, W.admin)).body.customers; assert.ok(list.find((c) => c.id === uid && c.name === 'Deleted customer'));
});

test('public pages: Delete account steps, privacy policy names deletion, AI and location; asset links for the Android app', async () => {
  const del = await get('/delete-account'); assert.equal(del.status, 200);
  const html = del.text; assert.match(html, /Delete my account/); assert.match(html, /What is deleted/);
  const p = (await get('/privacy')).text;
  for (const s of [/Account → Delete my account/, /\/delete-account/, /Groq/, /never sent/, /precise location/]) assert.match(p, s);
  const al = await get('/.well-known/assetlinks.json'); assert.equal(al.status, 200);
  const j = JSON.parse(al.text);
  assert.equal(j[0].target.package_name, 'com.pakkalocal.app'); assert.deepEqual(j[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.ok(j[0].target.sha256_cert_fingerprints.every((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)));
  const { assetLinkHits } = await import('../src/routes/site.js');
  assert.ok(assetLinkHits.length >= 1 && assetLinkHits[0].at && !('ip' in assetLinkHits[0]), 'fetch noted with time and browser name only');
});

test('Google Play reviewer sign-in: off by default; when set, one customer number signs in with a fixed code and no SMS; never for riders', async () => {
  const { config } = await import('../src/config.js'); const { testOutbox } = await import('../src/otpProviders.js').catch(() => ({}));
  assert.equal(config.playReview, null, 'off unless PLAY_REVIEW_PHONE and PLAY_REVIEW_CODE are both set');
  config.playReview = { phone: '+919000012345', code: '424242' };
  try {
    const before = testOutbox ? testOutbox.length : 0;
    const rq = await W.call('POST', '/api/auth/customer/otp/request', { phone: '9000012345' }); assert.equal(rq.status, 200);
    if (testOutbox) assert.equal(testOutbox.length, before, 'no SMS sent for the reviewer number');
    let v = await W.call('POST', '/api/auth/customer/otp/verify', { phone: '9000012345', otp: '111111', name: 'Play Review' }); assert.equal(v.status, 401);
    v = await W.call('POST', '/api/auth/customer/otp/verify', { phone: '9000012345', otp: '424242', name: 'Play Review' }); assert.equal(v.status, 200); assert.ok(v.body.token);
    // the rider sign-in never accepts the reviewer code
    W.db.prepare('DELETE FROM otp_challenges WHERE phone=?').run('+919000012345');
    await W.call('POST', '/api/auth/customer/otp/request', { phone: '9000012345' });
    const rv = await W.call('POST', '/api/auth/rider/otp/verify', { phone: '9000012345', otp: '424242' }); assert.notEqual(rv.status, 200);
  } finally { config.playReview = null; }
});
