// PhonePe Standard Checkout (test mode) against a local fake PhonePe: sign-in token, starting the checkout, the order is
// paid only when PhonePe's Order Status says COMPLETED for the right amount, failures and expiry, the webhook (SHA256 of
// username:password), and the simulated-payment shortcut is closed while PhonePe is the provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

// ---- fake PhonePe ----
const fake = { orders: {}, tokens: 0, pays: 0 };
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
  const out = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (req.method === 'POST' && req.url === '/v1/oauth/token') { const f = new URLSearchParams(b);
    if (f.get('client_id') !== 'TESTCLIENT' || f.get('client_secret') !== 'TESTSECRET' || f.get('grant_type') !== 'client_credentials') return out(401, { code: 'UNAUTHORIZED' });
    fake.tokens++; return out(200, { access_token: 'tok' + fake.tokens, token_type: 'O-Bearer', expires_at: Math.floor(Date.now() / 1000) + 3600 }); }
  if (!/^O-Bearer tok\d+$/.test(req.headers.authorization || '')) return out(401, { code: 'UNAUTHORIZED' });
  if (req.method === 'POST' && req.url === '/checkout/v2/pay') { const j = JSON.parse(b); fake.pays++;
    assert.equal(j.paymentFlow.type, 'PG_CHECKOUT'); assert.match(j.paymentFlow.merchantUrls.redirectUrl, /\/pay\/return\//);
    fake.orders[j.merchantOrderId] = { amount: j.amount, state: 'PENDING' };
    return out(200, { orderId: 'OMO' + j.merchantOrderId, state: 'PENDING', expireAt: Date.now() + 900000, redirectUrl: 'https://mercury-uat.phonepe.com/transact/uat_v2?token=abc' }); }
  const m = req.url.match(/^\/checkout\/v2\/order\/([^/]+)\/status/);
  if (req.method === 'GET' && m) { const o = fake.orders[decodeURIComponent(m[1])]; if (!o) return out(400, { code: 'INVALID_MERCHANT_ORDER_ID', message: 'No entry found' });
    return out(200, { orderId: 'OMO' + m[1], state: o.state, amount: o.amount, paymentDetails: o.state === 'PENDING' ? [] : [{ transactionId: 'TX' + m[1], state: o.state, paymentMode: 'UPI_INTENT', amount: o.amount }] }); }
  out(404, { code: 'NOT_FOUND' }); }); });
await new Promise((ok) => srv.listen(0, ok));
Object.assign(process.env, { PAYMENT_PROVIDER: 'phonepe', PHONEPE_ENV: 'sandbox', PHONEPE_CLIENT_ID: 'TESTCLIENT', PHONEPE_CLIENT_VERSION: '1', PHONEPE_CLIENT_SECRET: 'TESTSECRET',
  PHONEPE_WEBHOOK_USER: 'hookuser', PHONEPE_WEBHOOK_PASSWORD: 'hookpass', PHONEPE_TEST_BASE_URL: `http://127.0.0.1:${srv.address().port}` });
const { makeWorld } = await import('./helpers/world.js');
const W = await makeWorld('9529');
test.after(() => { W.close(); srv.close(); });

const newOrder = async () => { const r = await W.call('POST', '/api/customer/orders', W.cart(), W.cust); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const status = async (code) => (await W.call('GET', `/api/customer/payments/phonepe/${code}/status`, null, W.cust)).body;
const pay = (code) => W.db.prepare('SELECT p.* FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.order_code=?').get(code);

test('config shows PhonePe in test mode; an order waits for PhonePe; the simulated-payment shortcut is closed', async () => {
  const c = (await W.call('GET', '/api/public/config')).body; assert.deepEqual(c.gateway, { provider: 'phonepe', test: true }); assert.equal(c.paymentsAvailable, true); assert.equal(c.testPayments, false);
  const o = await newOrder(); assert.equal(o.payment.provider, 'phonepe'); assert.equal(pay(o.order_code).provider, 'phonepe');
  assert.equal((await W.call('POST', `/api/customer/payments/sandbox/${o.order_code}/complete`, { outcome: 'success' }, W.cust)).status, 404);
});

test('start the checkout: PhonePe page address returned, reused while valid; paid only when PhonePe says COMPLETED for the right amount', async () => {
  const o = await newOrder(), code = o.order_code;
  const s1 = await W.call('POST', `/api/customer/payments/phonepe/${code}/start`, {}, W.cust); assert.equal(s1.status, 200); assert.match(s1.body.redirect_url, /^https:\/\/mercury-uat\.phonepe\.com\//);
  const pays = fake.pays; assert.equal((await W.call('POST', `/api/customer/payments/phonepe/${code}/start`, {}, W.cust)).body.redirect_url, s1.body.redirect_url); assert.equal(fake.pays, pays, 'same checkout reused');
  assert.equal(fake.orders[code].amount, o.total_paise, 'amount sent in paise');
  assert.equal((await status(code)).order_status, 'PAYMENT_PENDING', 'still pending at PhonePe');
  fake.orders[code] = { amount: o.total_paise + 100, state: 'COMPLETED' };
  assert.equal((await status(code)).order_status, 'PAYMENT_PENDING', 'wrong amount is never accepted');
  fake.orders[code].amount = o.total_paise;
  const st = await status(code); assert.equal(st.order_status, 'PLACED'); assert.equal(st.payment_status, 'SUCCESS');
  assert.equal(pay(code).provider_txn_id, 'TX' + code);
  assert.equal((await W.call('POST', `/api/customer/payments/phonepe/${code}/start`, {}, W.cust)).status, 409, 'paid orders cannot be paid again');
  assert.ok(W.db.prepare("SELECT 1 FROM notifications n JOIN restaurant_users ru ON ru.user_id=n.user_id WHERE n.order_id=(SELECT id FROM orders WHERE order_code=?) AND n.kind='restaurant_new'").get(code), 'restaurant told');
});

test('failed payment at PhonePe = order failed (no restaurant order)', async () => {
  const o = await newOrder(); await W.call('POST', `/api/customer/payments/phonepe/${o.order_code}/start`, {}, W.cust);
  fake.orders[o.order_code].state = 'FAILED'; assert.equal((await status(o.order_code)).order_status, 'PAYMENT_FAILED');
});

test('webhook: wrong credentials refused; the right ones make the server check PhonePe and mark the order paid', async () => {
  const o = await newOrder(), code = o.order_code; await W.call('POST', `/api/customer/payments/phonepe/${code}/start`, {}, W.cust);
  fake.orders[code].state = 'COMPLETED';
  const body = { event: 'checkout.order.completed', payload: { merchantOrderId: code, state: 'COMPLETED', amount: o.total_paise } };
  const hook = (auth) => fetch(`${W.base}/api/webhooks/phonepe`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: auth }) }, body: JSON.stringify(body) });
  assert.equal((await hook()).status, 401); assert.equal((await hook('nope')).status, 401);
  assert.equal(W.db.prepare('SELECT status FROM orders WHERE order_code=?').pluck().get(code), 'PAYMENT_PENDING');
  const ok = await hook(crypto.createHash('sha256').update('hookuser:hookpass').digest('hex')); assert.equal(ok.status, 200);
  for (let k = 0; k < 20 && W.db.prepare('SELECT status FROM orders WHERE order_code=?').pluck().get(code) === 'PAYMENT_PENDING'; k++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(W.db.prepare('SELECT status FROM orders WHERE order_code=?').pluck().get(code), 'PLACED');
});

test('background check: a payment never finished at PhonePe expires after the time limit; a completed one is caught without the customer returning', async () => {
  const { reconcileDue } = await import('../src/services/phonepe.js');
  const a = await newOrder(), b = await newOrder();
  await W.call('POST', `/api/customer/payments/phonepe/${b.order_code}/start`, {}, W.cust); fake.orders[b.order_code].state = 'COMPLETED';
  W.db.prepare("UPDATE payments SET created_at=? WHERE merchant_order_id IN (?,?)").run(new Date(Date.now() - 60 * 60_000).toISOString(), a.order_code, b.order_code);
  await reconcileDue(W.db);
  assert.equal(W.db.prepare('SELECT status FROM orders WHERE order_code=?').pluck().get(a.order_code), 'EXPIRED', 'never started at PhonePe: expired');
  assert.equal(W.db.prepare('SELECT status FROM orders WHERE order_code=?').pluck().get(b.order_code), 'PLACED');
});

test('admin: PhonePe connection check (no keys shown) and the live list of online delivery partners', async () => {
  const c = (await W.call('GET', '/api/admin/phonepe/check', null, W.admin)).body; assert.equal(c.ok, true); assert.equal(c.mode, 'sandbox'); assert.equal(c.keys_set, true); assert.equal(c.active, true);
  assert.ok(!JSON.stringify(c).includes('TESTSECRET') && !JSON.stringify(c).includes('TESTCLIENT'), 'keys never shown');
  assert.equal((await W.call('GET', '/api/admin/phonepe/check', null, W.rider)).status, 403);
  const L = (await W.call('GET', '/api/admin/riders/live', null, W.admin)).body; assert.ok(L.counts.online >= 1); const me = L.riders.find((x) => x.id === W.riderId);
  assert.ok(me && me.phone && me.active === true && Array.isArray(me.deliveries) && 'earned_today_paise' in me);
});
