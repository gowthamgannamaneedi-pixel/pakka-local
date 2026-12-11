// Coupons: server-side checks, Pakka Local pays (payouts unchanged), limits safe under simultaneous orders, failed payment frees the use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9430');
test.after(() => W.close());
const mk = async (b) => W.call('POST', '/api/admin/coupons', { discount_type: 'percent', value: 1000, ...b }, W.admin);

test('admin creates coupons; input is validated; only admins can', async () => {
  assert.equal((await mk({ code: 'TEN' })).status, 201);
  assert.equal((await mk({ code: 'ten' })).status, 400, 'duplicate code (case-insensitive)');
  assert.equal((await mk({ code: 'BAD CODE' })).status, 400);
  assert.equal((await mk({ code: 'OVER', value: 20000 })).status, 400, 'more than 100%');
  assert.equal((await mk({ code: 'DATES', starts_at: '2030-01-02', ends_at: '2030-01-01' })).status, 400);
  assert.equal((await W.call('POST', '/api/admin/coupons', { code: 'HACK', discount_type: 'flat', value: 100 }, W.cust)).status, 403);
  assert.equal((await W.call('POST', '/api/admin/coupons', { code: 'HACK', discount_type: 'flat', value: 100 }, W.owner)).status, 403);
});

test('quote: discount applied by the server, capped, min order enforced, bad code explained', async () => {
  await mk({ code: 'CAP', value: 5000, max_discount_paise: 3000 });
  await mk({ code: 'BIG', discount_type: 'flat', value: 5000, min_order_paise: 100000 });
  const plain = (await W.call('POST', '/api/customer/quote', W.cart(), W.cust)).body;
  const ten = (await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'ten' }), W.cust)).body;
  assert.equal(ten.discount_paise, Math.floor(plain.items_paise * 0.1));
  assert.equal(ten.total_paise, plain.total_paise - ten.discount_paise);
  assert.equal((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'CAP' }), W.cust)).body.discount_paise, 3000);
  const big = (await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'BIG' }), W.cust)).body;
  assert.equal(big.discount_paise, 0); assert.match(big.coupon_error, /minimum/);
  assert.match((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'NOPE' }), W.cust)).body.coupon_error, /not valid/);
  assert.equal((await W.call('POST', '/api/customer/orders', W.cart({ coupon: 'BIG' }), W.cust)).status, 409, 'an order never silently drops a coupon');
});

test('Pakka Local pays: payment amount is discounted, restaurant and rider payouts are not', async () => {
  const plain = (await W.call('POST', '/api/customer/quote', W.cart(), W.cust)).body;
  const o = await W.paidOrder({ coupon: 'TEN' });
  assert.equal(o.discount_paise, Math.floor(plain.items_paise * 0.1)); assert.equal(o.coupon_code, 'TEN');
  assert.equal(o.total_paise, plain.total_paise - o.discount_paise);
  assert.equal(W.db.prepare('SELECT amount_paise FROM payments WHERE order_id=?').pluck().get(o.id), o.total_paise);
  const ref = W.db.prepare("SELECT restaurant_payout_paise, rider_payout_paise FROM orders WHERE coupon_code IS NULL ORDER BY id DESC LIMIT 1").get();
  const any = await W.paidOrder();
  const p = W.db.prepare('SELECT restaurant_payout_paise, rider_payout_paise FROM orders WHERE id=?').get(any.id);
  assert.deepEqual({ r: o.restaurant_payout_paise, d: o.rider_payout_paise }, { r: p.restaurant_payout_paise, d: p.rider_payout_paise }); void ref;
  assert.equal(W.db.prepare("SELECT status FROM coupon_redemptions WHERE order_id=?").pluck().get(o.id), 'used');
  assert.equal((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'TEN' }), W.cust)).body.coupon_error, 'You have already used this coupon.');
  const list = (await W.call('GET', '/api/admin/coupons', null, W.admin)).body.coupons.find((c) => c.code === 'TEN');
  assert.equal(list.uses, 1); assert.equal(list.discount_given_paise, o.discount_paise);
});

test('failed payment frees the use; last use cannot be taken twice at the same moment', async () => {
  await mk({ code: 'ONCE', max_uses: 1 });
  const r = await W.call('POST', '/api/customer/orders', W.cart({ coupon: 'ONCE' }), W.cust);
  assert.equal(r.status, 201);
  assert.match((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'ONCE' }), await W.customer(W.ph(310), 'B'))).body.coupon_error, /fully used/, 'reserved while paying');
  await W.call('POST', `/api/customer/payments/sandbox/${r.body.order_code}/complete`, { outcome: 'failed' }, W.cust);
  assert.equal(W.db.prepare("SELECT status FROM coupon_redemptions WHERE order_id=(SELECT id FROM orders WHERE order_code=?)").pluck().get(r.body.order_code), 'released');
  const [a, b] = [await W.customer(W.ph(311), 'C'), await W.customer(W.ph(312), 'D')];
  const res = await Promise.all([W.call('POST', '/api/customer/orders', W.cart({ coupon: 'ONCE' }), a), W.call('POST', '/api/customer/orders', W.cart({ coupon: 'ONCE' }), b)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 409]);
});

test('admin can disable, edit and delete; customers see only usable offers', async () => {
  const id = (await W.call('GET', '/api/admin/coupons', null, W.admin)).body.coupons.find((c) => c.code === 'CAP').id;
  const vis = async () => (await W.call('GET', `/api/customer/coupons?restaurant_id=${W.rest}`, null, W.cust)).body.coupons.map((c) => c.code);
  assert.ok((await vis()).includes('CAP')); assert.ok(!(await vis()).includes('TEN'), 'already used by this customer');
  assert.equal((await W.call('PUT', `/api/admin/coupons/${id}`, { code: 'CAP', discount_type: 'percent', value: 5000, active: false }, W.admin)).status, 200);
  assert.ok(!(await vis()).includes('CAP'));
  assert.equal((await W.call('DELETE', `/api/admin/coupons/${id}`, null, W.admin)).status, 200);
  assert.equal((await mk({ code: 'CAP' })).status, 201, 'code can be reused after delete');
});

test('a coupon for particular customers: only they see and use it; others are told why; numbers without an account work later', async () => {
  const other = await W.customer(W.ph(701), 'Other'), later = W.ph(702);
  const r = await mk({ code: 'VIP', only_phones: [W.ph(701).slice(3), later] }); assert.equal(r.status, 201); const id = r.body.id;
  const q = async (t) => (await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'VIP' }), t)).body, sees = async (t) => (await W.call('GET', `/api/customer/coupons?restaurant_id=${W.rest}`, null, t)).body.coupons.some((c) => c.code === 'VIP');
  assert.ok((await q(other)).discount_paise > 0); assert.equal(await sees(other), true);
  const no = await q(W.cust); assert.equal(no.discount_paise, 0); assert.match(no.coupon_error, /selected customers/); assert.equal(await sees(W.cust), false);
  assert.equal((await W.call('POST', '/api/customer/orders', W.cart({ coupon: 'VIP' }), W.cust)).status, 409);
  assert.ok((await q(await W.customer(later, 'Later'))).discount_paise > 0, 'signed up after the coupon was made');
  const row = async () => (await W.call('GET', '/api/admin/coupons', null, W.admin)).body.coupons.find((c) => c.id === id);
  assert.deepEqual((await row()).only.map((x) => x.name), ['Other', 'Later']);
  const base = { code: 'VIP', discount_type: 'percent', value: 1000 }, put = (x) => W.call('PUT', `/api/admin/coupons/${id}`, { ...base, ...x }, W.admin);
  assert.equal((await put({ value: 2000 })).status, 200); assert.equal((await row()).only.length, 2, 'an edit that does not mention customers keeps them');
  assert.equal((await put({ ...(await row()), active: false })).status, 200); assert.equal((await put({ ...(await row()), active: true })).status, 200); assert.equal((await row()).only.length, 2);
  assert.equal((await put({ only_phones: [] })).status, 400); assert.equal((await put({ only_phones: ['123'] })).status, 400);
  assert.equal((await put({ only_phones: null })).status, 200); assert.ok((await q(W.cust)).discount_paise > 0, 'open to everyone again');
});

test('a hidden coupon is not listed but works when typed; one coupon per order', async () => {
  const r = await mk({ code: 'SECRET', hidden: true, value: 1500 }); assert.equal(r.status, 201); const t = await W.customer(W.ph(711), 'H');
  const codes = async () => (await W.call('GET', `/api/customer/coupons?restaurant_id=${W.rest}`, null, t)).body.coupons.map((c) => c.code);
  assert.equal((await codes()).includes('SECRET'), false); assert.ok((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'secret' }), t)).body.discount_paise > 0);
  const put = (x) => W.call('PUT', `/api/admin/coupons/${r.body.id}`, { code: 'SECRET', discount_type: 'percent', value: 1500, ...x }, W.admin);
  await put({}); assert.equal((await codes()).includes('SECRET'), false, 'an edit that does not mention it keeps it hidden');
  await put({ hidden: false }); assert.equal((await codes()).includes('SECRET'), true); await put({ hidden: true });
  for (const coupon of [['SECRET', 'CAP'], 'SECRET,CAP', 'SECRET CAP']) { const q = await W.call('POST', '/api/customer/quote', W.cart({ coupon }), t); assert.ok(!q.body.discount_paise, 'two codes never combine'); }
  const o = await W.paidOrder({ coupon: 'SECRET' }, t); assert.equal(o.coupon_code, 'SECRET');
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM coupon_redemptions WHERE order_id=?').pluck().get(o.id), 1);
  assert.match((await W.call('POST', '/api/customer/quote', W.cart({ coupon: 'SECRET' }), t)).body.coupon_error, /already used/);
});

test('a coupon for several ticked restaurants works only there; each order keeps the coupon name, rule and where it applies', async () => {
  const other = W.db.prepare("INSERT INTO restaurants (name,address) VALUES ('Other Place','x')").run().lastInsertRowid;
  const third = W.db.prepare("INSERT INTO restaurants (name,address) VALUES ('Third Place','x')").run().lastInsertRowid;
  assert.equal((await mk({ code: 'TWOPLACES', description: 'Ten percent at two places', restaurant_ids: [W.rest, other] })).status, 201);
  assert.equal((await mk({ code: 'BADPLACE', restaurant_ids: [999999] })).status, 400);
  const c = (await W.call('GET', '/api/admin/coupons', null, W.admin)).body.coupons.find((x) => x.code === 'TWOPLACES');
  assert.deepEqual(c.restaurant_ids.sort(), [W.rest, other].sort()); assert.match(c.restaurant, /Other Place/);
  const sees = async (rid) => (await W.call('GET', `/api/customer/coupons?restaurant_id=${rid}`, null, W.cust)).body.coupons.some((x) => x.code === 'TWOPLACES');
  assert.equal(await sees(W.rest), true); assert.equal(await sees(third), false, 'not listed at a restaurant that is not ticked');
  const t = await W.customer(W.ph(371), 'Coupon Buyer');
  const o = await W.paidOrder({ coupon: 'TWOPLACES' }, t);
  const row = W.db.prepare('SELECT coupon_code,coupon_id,coupon_name,coupon_rule,coupon_scope FROM orders WHERE id=?').get(o.id);
  assert.equal(row.coupon_code, 'TWOPLACES'); assert.equal(row.coupon_id, c.id); assert.equal(row.coupon_name, 'Ten percent at two places');
  assert.match(row.coupon_rule, /10% off/); assert.match(row.coupon_scope, /Other Place/);
  await W.call('DELETE', '/api/admin/coupons/' + c.id, null, W.admin);
  const page = (await W.call('GET', '/api/admin/orders/search/' + o.order_code, null, W.admin)).body.order;
  assert.equal(page.coupon_name, 'Ten percent at two places', 'the order keeps it after the coupon is deleted');
  const list = (await W.call('GET', '/api/admin/orders?q=' + o.order_code, null, W.admin)).body.orders[0];
  assert.equal(list.coupon_code, 'TWOPLACES'); assert.ok(list.discount_paise > 0);
});
