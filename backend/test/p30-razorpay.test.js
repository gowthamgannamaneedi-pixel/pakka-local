// Razorpay Standard Checkout (test keys) against a local fake Razorpay: the order is created for the exact amount, only
// the public key id reaches the browser, the payment is accepted only when the signature matches AND Razorpay says the
// order is paid in full, wrong / missing values are refused, the webhook needs Razorpay's signature, unfinished payments
// expire, and the admin connection check never shows the secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

const SECRET = 'testsecret_for_fake_razorpay', HOOK = 'hooksecret';
const fake = { orders: {}, n: 0 };
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
  const out = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (req.headers.authorization !== 'Basic ' + Buffer.from(`rzp_test_FAKEKEY:${SECRET}`).toString('base64')) return out(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } });
  if (req.method === 'GET' && req.url.startsWith('/v1/orders?')) return out(200, { count: 0, items: [] });
  if (req.method === 'POST' && req.url === '/v1/orders') { const j = JSON.parse(b); assert.equal(j.currency, 'INR'); const id = 'order_FAKE' + (++fake.n);
    fake.orders[id] = { id, amount: j.amount, amount_paid: 0, currency: 'INR', status: 'created', receipt: j.receipt, payments: [] }; return out(200, { id, amount: j.amount, currency: 'INR', receipt: j.receipt, status: 'created' }); }
  let m = req.url.match(/^\/v1\/orders\/([^/?]+)\/payments$/); if (m) return out(200, { items: fake.orders[m[1]]?.payments || [] });
  m = req.url.match(/^\/v1\/orders\/([^/?]+)$/); if (m) { const o = fake.orders[m[1]]; return o ? out(200, o) : out(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'not found' } }); }
  out(404, {}); }); });
await new Promise((ok) => srv.listen(0, ok));
Object.assign(process.env, { PAYMENT_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'rzp_test_FAKEKEY', RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: HOOK, RAZORPAY_TEST_BASE_URL: `http://127.0.0.1:${srv.address().port}` });
const { makeWorld } = await import('./helpers/world.js');
const W = await makeWorld('9530');
test.after(() => { W.close(); srv.close(); });

const newOrder = async () => { const r = await W.call('POST', '/api/customer/orders', W.cart(), W.cust); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const start = (code) => W.call('POST', `/api/customer/payments/razorpay/${code}/start`, {}, W.cust);
const verify = (code, b) => W.call('POST', `/api/customer/payments/razorpay/${code}/verify`, b, W.cust);
const sign = (o, p) => crypto.createHmac('sha256', SECRET).update(`${o}|${p}`).digest('hex');
const pay = (orderId, amount) => { const o = fake.orders[orderId]; o.status = 'paid'; o.amount_paid = amount ?? o.amount; o.payments = [{ id: 'pay_FAKE' + orderId, status: 'captured', amount: o.amount_paid, method: 'upi' }]; return 'pay_FAKE' + orderId; };
const st = (code) => W.db.prepare('SELECT o.status, p.status AS ps, p.provider_txn_id FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.order_code=?').get(code);

test('config shows Razorpay in test mode; start gives the public key + Razorpay order for the exact amount (reused), never the secret', async () => {
  const c = (await W.call('GET', '/api/public/config')).body; assert.deepEqual(c.gateway, { provider: 'razorpay', test: true });
  const o = await newOrder(); assert.equal(o.payment.provider, 'razorpay');
  const s = await start(o.order_code); assert.equal(s.status, 200); assert.equal(s.body.key_id, 'rzp_test_FAKEKEY'); assert.match(s.body.order_id, /^order_FAKE/);
  assert.equal(s.body.amount, o.total_paise); assert.equal(fake.orders[s.body.order_id].amount, o.total_paise); assert.ok(!JSON.stringify(s.body).includes(SECRET));
  assert.equal((await start(o.order_code)).body.order_id, s.body.order_id, 'same Razorpay order reused');
});

test('verify: missing fields / wrong signature / other order refused; correct signature + Razorpay paid = order placed', async () => {
  const o = await newOrder(), code = o.order_code, rid = (await start(code)).body.order_id, pid = pay(rid);
  assert.equal((await verify(code, { razorpay_order_id: rid })).status, 400, 'missing fields');
  assert.equal((await verify(code, { razorpay_order_id: rid, razorpay_payment_id: pid, razorpay_signature: 'f'.repeat(64) })).status, 400, 'bad signature');
  assert.equal((await verify(code, { razorpay_order_id: 'order_OTHER', razorpay_payment_id: pid, razorpay_signature: sign('order_OTHER', pid) })).status, 400, 'other order');
  assert.equal(st(code).status, 'PAYMENT_PENDING', 'nothing marked paid yet');
  const v = await verify(code, { razorpay_order_id: rid, razorpay_payment_id: pid, razorpay_signature: sign(rid, pid) });
  assert.equal(v.status, 200); assert.equal(v.body.order_status, 'PLACED'); assert.equal(st(code).provider_txn_id, pid);
});

test('a right signature is not enough: Razorpay must say the order is paid in full', async () => {
  const o = await newOrder(), code = o.order_code, rid = (await start(code)).body.order_id, pid = 'pay_NOTPAID';
  assert.equal((await verify(code, { razorpay_order_id: rid, razorpay_payment_id: pid, razorpay_signature: sign(rid, pid) })).body.order_status, 'PAYMENT_PENDING');
  pay(rid, o.total_paise - 100);
  assert.equal((await W.call('GET', `/api/customer/payments/phonepe/${code}/status`, null, W.cust)).body.order_status, 'PAYMENT_PENDING', 'short amount is never accepted');
});

test('right signature + paid is still refused unless Razorpay confirms it is THIS order, in rupees, with a captured payment of the full amount', async () => {
  const status = (code) => W.call('GET', `/api/customer/payments/phonepe/${code}/status`, null, W.cust);
  const wait = () => new Promise((r) => setTimeout(r, 2100));            // Razorpay is asked at most once every 2 s per order
  const o = await newOrder(), code = o.order_code, rid = (await start(code)).body.order_id, pid = pay(rid);
  fake.orders[rid].receipt = 'PL_SOMEONE_ELSE';
  assert.equal((await verify(code, { razorpay_order_id: rid, razorpay_payment_id: pid, razorpay_signature: sign(rid, pid) })).body.order_status, 'PAYMENT_PENDING', 'Razorpay order made for another order');
  fake.orders[rid].receipt = code; fake.orders[rid].currency = 'USD';
  assert.equal((await status(code)).body.order_status, 'PAYMENT_PENDING', 'not rupees'); await wait();
  fake.orders[rid].currency = 'INR'; fake.orders[rid].payments = [{ id: pid, status: 'authorized', amount: o.total_paise }];
  assert.equal((await status(code)).body.order_status, 'PAYMENT_PENDING', 'no captured payment'); await wait();
  fake.orders[rid].payments = [{ id: pid, status: 'captured', amount: o.total_paise - 100 }];
  assert.equal((await status(code)).body.order_status, 'PAYMENT_PENDING', 'captured less than the order'); await wait();
  fake.orders[rid].payments = [{ id: pid, status: 'captured', amount: o.total_paise }];
  assert.equal((await status(code)).body.order_status, 'PLACED', 'all checks pass: placed');
});

test('webhook: needs Razorpay signature; a paid order is caught even if the customer closed the window', async () => {
  const o = await newOrder(), code = o.order_code, rid = (await start(code)).body.order_id; pay(rid);
  const body = JSON.stringify({ event: 'order.paid', payload: { order: { entity: { id: rid } }, payment: { entity: { id: 'pay_X', order_id: rid } } } });
  const hook = (sig) => fetch(`${W.base}/api/webhooks/razorpay`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sig && { 'X-Razorpay-Signature': sig }) }, body });
  assert.equal((await hook('bad')).status, 401); assert.equal(st(code).status, 'PAYMENT_PENDING');
  assert.equal((await hook(crypto.createHmac('sha256', HOOK).update(body).digest('hex'))).status, 200);
  for (let k = 0; k < 20 && st(code).status === 'PAYMENT_PENDING'; k++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(st(code).status, 'PLACED');
});

test('background check: unpaid past the time limit expires; admin connection check works and hides the secret', async () => {
  const { reconcileDue } = await import('../src/services/razorpay.js');
  const a = await newOrder(); await start(a.order_code);
  W.db.prepare('UPDATE payments SET created_at=? WHERE merchant_order_id=?').run(new Date(Date.now() - 60 * 60_000).toISOString(), a.order_code);
  await reconcileDue(W.db); assert.equal(st(a.order_code).status, 'EXPIRED');
  const c = (await W.call('GET', '/api/admin/payments/check', null, W.admin)).body;
  assert.equal(c.ok, true); assert.equal(c.gateway, 'razorpay'); assert.equal(c.mode, 'sandbox'); assert.ok(!JSON.stringify(c).includes(SECRET));
  assert.equal((await W.call('POST', `/api/customer/payments/sandbox/${a.order_code}/complete`, { outcome: 'success' }, W.cust)).status, 404, 'simulated payments off');
});

test('10-minute pay window: start and the order show the time left; once it is over start is refused and the order expires, but a payment that went through still counts', async () => {
  const ago = (code, min) => W.db.prepare('UPDATE payments SET created_at=? WHERE merchant_order_id=?').run(new Date(Date.now() - min * 60_000).toISOString(), code);
  const a = await newOrder(), s = await start(a.order_code);
  assert.ok(s.body.timeout_sec > 9 * 60 && s.body.timeout_sec <= 600, `timeout ${s.body.timeout_sec}`); assert.ok(s.body.expires_at);
  const o = (await W.call('GET', `/api/customer/orders/${a.order_code}`, null, W.cust)).body; assert.ok(o.pay_left_sec > 9 * 60 && o.pay_left_sec <= 600); assert.ok(o.pay_expires_at);
  ago(a.order_code, 11);
  const r = await start(a.order_code); assert.equal(r.status, 409); assert.equal(r.body.code, 'PAYMENT_EXPIRED');
  assert.equal(st(a.order_code).status, 'EXPIRED', 'unpaid order expires');
  assert.equal((await W.call('GET', `/api/customer/orders/${a.order_code}`, null, W.cust)).body.pay_left_sec, undefined, 'no timer once expired');
  // paid at the last second: the status check after the time is over asks Razorpay first, so the order is placed, not expired
  const b = await newOrder(), rid = (await start(b.order_code)).body.order_id; pay(rid); ago(b.order_code, 11);
  assert.equal((await W.call('GET', `/api/customer/payments/phonepe/${b.order_code}/status`, null, W.cust)).body.order_status, 'PLACED');
});

test('a customer who pays after 4 minutes: the 5-second check finds it; only orders of that age, one bad answer does not stop the others', async () => {
  const { reconcileDue } = await import('../src/services/razorpay.js');
  const late = await newOrder(), young = await newOrder(), broken = await newOrder();
  const ago = (o, min) => W.db.prepare('UPDATE payments SET created_at=? WHERE merchant_order_id=?').run(new Date(Date.now() - min * 60_000).toISOString(), o.order_code);
  for (const o of [late, young, broken]) o.rid = (await start(o.order_code)).body.order_id;
  pay(late.rid); pay(young.rid); delete fake.orders[broken.rid]; ago(late, 6); ago(young, 1); ago(broken, 7);
  await reconcileDue(W.db, { olderMs: 4 * 60_000, recentMs: 12 * 60_000 });
  assert.equal(st(late.order_code).status, 'PLACED'); assert.equal(st(young.order_code).status, 'PAYMENT_PENDING', 'the 2-second check covers this one'); assert.equal(st(broken.order_code).status, 'PAYMENT_PENDING');
  await reconcileDue(W.db, { recentMs: 4 * 60_000 }); assert.equal(st(young.order_code).status, 'PLACED');
  assert.match(fs.readFileSync(new URL('../src/jobs.js', import.meta.url), 'utf8'), /olderMs: 4 \* 60_000, recentMs: \(Number\(getSetting\(db, 'payment_timeout_min'\)\) \+ 2\) \* 60_000 \}\)[^\n]*5000\)/);
});
