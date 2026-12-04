// Coming-soon launch page (owner's request 2026-12-04): an admin switch replaces the customer app with the launch page,
// closes customer sign-in and ordering, and keeps restaurants, riders and admins working. "Notify me" stores a phone or e-mail.
process.env.SERVE_FRONTEND = 'true';
const { default: test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { makeWorld } = await import('./helpers/world.js');

const W = await makeWorld('9671');
test.after(() => W.close());
const get = (p) => fetch(W.base + p, { redirect: 'manual' });
const soon = (v) => W.call('PUT', '/api/admin/settings', { settings: { coming_soon: v } }, W.admin);

test('off: home goes to the customer app; on: launch page everywhere in the customer app', async () => {
  let r = await get('/'); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/user/');
  assert.match(await (await get('/user/')).text(), /<title>[^<]*Pakka Local/);
  assert.equal((await soon('1')).status, 200);
  for (const p of ['/', '/user', '/user/', '/user/index.html', '/user/orders']) { r = await get(p); assert.equal(r.status, 200, p); assert.match(await r.text(), /Launching soon/, p); }
  assert.equal((await get('/soon/soon.css')).status, 200);
  assert.equal((await get('/user/app.js')).status, 200);      // code files still load (cached installs update cleanly)
  // customers cannot sign in or order; staff portals still work
  assert.equal((await W.call('POST', '/api/auth/customer/otp/request', { phone: '9876543210' })).status, 503);
  const o = await W.call('POST', '/api/customer/orders', W.cart(), W.cust); assert.equal(o.status, 503); assert.equal(o.body.coming_soon, true);
  assert.equal((await W.call('GET', '/api/restaurant/menu', null, W.owner)).status, 200);
  assert.equal((await W.call('GET', '/api/rider/me', null, W.rider)).status, 200);
  assert.equal((await get('/restaurant/')).status, 200);
  assert.equal((await soon('0')).status, 200);
  assert.equal((await get('/')).status, 302);
  assert.equal((await W.call('POST', '/api/customer/orders', W.cart(), W.cust)).status, 201);
  assert.equal((await soon('maybe')).status, 400);
});

test('notify me: phone or e-mail, saved once, listed for admins only', async () => {
  const n = (c) => W.call('POST', '/api/launch/notify', { contact: c });
  assert.equal((await n('98765 43210')).status, 200);
  assert.equal((await n('+91 9876543210')).status, 200);      // same number: stored once
  assert.equal((await n('Asha@Example.com')).status, 200);
  for (const bad of ['', '12345', 'not-an-email', 'a@b', '<script>@x.com x']) assert.equal((await n(bad)).status, 400, bad);
  const l = await W.call('GET', '/api/admin/launch-signups', null, W.admin);
  assert.deepEqual(l.body.signups.map((x) => x.contact).sort(), ['+919876543210', 'asha@example.com']);
  assert.equal((await W.call('GET', '/api/admin/launch-signups', null, W.cust)).status, 403);
});
