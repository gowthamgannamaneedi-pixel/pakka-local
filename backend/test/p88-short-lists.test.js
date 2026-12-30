// Long lists in the restaurant and rider portals (owner, 30 Dec): newest 10 delivered orders and 5 cashouts first, the rest with "Show more".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeWorld } from './helpers/world.js';
import { claimOrder, restaurantStep, verifyPickup, verifyDelivery, deliveryCodeFor, derivedOtp } from '../src/services/core.js';
const W = await makeWorld('9688');
test.after(() => W.close());
const deliver = async () => { const o = await W.paidOrder(), a = { id: 0, role: 'admin' };
  assert.ok(restaurantStep(W.db, a, W.rest, o.id, 'accept').ok); assert.ok(claimOrder(W.db, W.riderId, o.id).ok); assert.ok(restaurantStep(W.db, a, W.rest, o.id, 'ready').ok);
  const full = W.db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  assert.ok(verifyPickup(W.db, W.riderId, o.id, derivedOtp('pickup', full.order_code)).ok); assert.ok(verifyDelivery(W.db, W.riderId, o.id, deliveryCodeFor(W.db, full)).ok); return full.order_code; };

test('earnings: only the newest n come back, with the real total; a bad n falls back to 100', async () => {
  const codes = []; for (let i = 0; i < 3; i++) codes.unshift(await deliver());
  const r = async (q) => (await W.call('GET', '/api/restaurant/earnings' + q, null, W.owner)).body, d = async (q) => (await W.call('GET', '/api/rider/earnings' + q, null, W.rider)).body;
  assert.deepEqual((await r('?n=2')).orders.map((o) => o.order_code), codes.slice(0, 2)); assert.equal((await r('?n=2')).orders_total, 3);
  assert.deepEqual((await d('?n=2')).deliveries.map((o) => o.order_code), codes.slice(0, 2)); assert.equal((await d('?n=2')).completed_count, 3);
  for (const q of ['', '?n=abc', '?n=0', '?n=50']) { assert.equal((await r(q)).orders.length, 3, q); assert.equal((await d(q)).deliveries.length, 3, q); }
  assert.equal((await r('?n=-5')).orders.length, 1);
});

test('the page shows the first few, 10 more each time, then "Show less"', async () => {
  let refreshed = 0; const win = { innerWidth: 390, scrollTo() {}, scrollY: 0 };
  const PL = { esc: String, rs: (p) => `R${p / 100}`, chip: String, dt: String, actions: {}, forms: {}, rerender: async () => { refreshed++; } };
  new Function('PL', 'window', 'document', fs.readFileSync(new URL('../../frontend/public/shared/earn.js', import.meta.url), 'utf8'))(PL, win, { querySelector: () => null });
  const all = Array.from({ length: 23 }, (_, i) => i), show = () => PL.shortList('orders', 10, all.slice(0, PL.shownN('orders', 10)), (i) => `<i>${i}</i>`, 23), n = (h) => (h.match(/<i>/g) || []).length;
  const click = (h) => PL.actions['list-more']({ dataset: { k: 'orders', n: h.match(/data-n="(\d+)"/)[1] } });
  let h = show(); assert.equal(n(h), 10); assert.match(h, /Show more.*10 of 23/); assert.doesNotMatch(h, /Show less/);
  click(h); h = show(); assert.equal(n(h), 20); assert.match(h, /20 of 23/); assert.match(h, /Show less/);
  click(h); h = show(); assert.equal(n(h), 23); assert.doesNotMatch(h, /Show more/); assert.match(h, /Show less/);
  await PL.actions['list-less']({ dataset: { k: 'orders' } }); assert.equal(n(show()), 10); assert.equal(refreshed, 3);
  click(show()); PL.listReset(); assert.equal(n(show()), 10, 'another page: starts again');
  assert.match(fs.readFileSync(new URL('../../frontend/public/shared/pl.js', import.meta.url), 'utf8'), /if \(!soft\) \{ PL\.listReset\?\.\(\);/, 'opening a page resets it; its own refreshes do not');
  assert.doesNotMatch(PL.shortList('x', 10, all.slice(0, 10), String), /button/, 'nothing more: no button');
  const cash = Array.from({ length: 7 }, (_, i) => ({ id: i, amount_paise: 100, status: 'PENDING', payout_method: 'upi', created_at: '' }));
  assert.equal((PL.cashoutList(cash).match(/class="card"/g) || []).length, 5, '5 on a phone'); win.innerWidth = 1200; assert.equal((PL.cashoutList(cash).match(/class="card"/g) || []).length, 7);
  assert.match(PL.cashoutList([]), /No cashout requests yet/);
});
