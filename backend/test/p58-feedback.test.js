// Order feedback: food + delivery stars, tags, comment after delivery; admins see it on Admin -> Feedback and mark low ones handled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';

const W = await makeWorld('9458');
test.after(() => W.close());
const delivered = async (rider = true) => { const o = await W.paidOrder(); W.db.prepare("UPDATE orders SET status='DELIVERED', rider_id=? WHERE id=?").run(rider ? W.riderId : null, o.id); return o; };

test('customer sends food + delivery stars, tags and a comment once; food stars still set the restaurant rating', async () => {
  const o = await delivered();
  const before = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body;
  assert.equal(before.feedback, null); assert.ok(before.feedback_tags.food.includes('Cold food')); assert.ok(before.feedback_tags.rider.includes('Late'));
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/rating`, { stars: 4, food_tags: ['Made up'] }, W.cust)).status, 400, 'only known tags');
  const r = await W.call('POST', `/api/customer/orders/${o.order_code}/rating`, { stars: 2, rider_stars: 3, food_tags: ['Cold food', 'Cold food'], rider_tags: ['Late'], comment: 'Reached cold' }, W.cust);
  assert.equal(r.status, 201);
  const f = (await W.call('GET', `/api/customer/orders/${o.order_code}`, null, W.cust)).body.feedback;
  assert.deepEqual(f.food_tags, ['Cold food']); assert.deepEqual(f.rider_tags, ['Late']); assert.equal(f.rider_stars, 3); assert.equal(f.comment, 'Reached cold');
  assert.equal((await W.call('POST', `/api/customer/orders/${o.order_code}/rating`, { stars: 5 }, W.cust)).status, 409, 'once per order');
  assert.equal(W.db.prepare('SELECT rating FROM restaurants WHERE id=?').pluck().get(W.rest), 2);
  // stars only (the old way) still works
  const o2 = await delivered(false);
  assert.equal((await W.call('POST', `/api/customer/orders/${o2.order_code}/rating`, { stars: 5, rider_stars: 1, rider_tags: ['Rude'] }, W.cust)).status, 201);
  const f2 = (await W.call('GET', `/api/customer/orders/${o2.order_code}`, null, W.cust)).body.feedback;
  assert.equal(f2.rider_stars, null, 'no partner on the order, so no delivery rating'); assert.deepEqual(f2.rider_tags, []);
});

test('admin: low ratings first in Needs attention, filters, mark handled (audit), customers cannot see the list', async () => {
  const d = (await W.call('GET', '/api/admin/feedback', null, W.admin)).body;
  assert.equal(d.feedback.length, 1); assert.equal(d.feedback[0].stars, 2); assert.ok(d.feedback[0].rider); assert.equal(d.summary.attention, 1);
  assert.equal(d.summary.top_complaint.tag, 'Cold food');
  assert.equal((await W.call('GET', '/api/admin/feedback?view=all', null, W.admin)).body.feedback.length, 2);
  assert.equal((await W.call('GET', `/api/admin/feedback?view=all&rider_id=${W.riderId}`, null, W.admin)).body.feedback.length, 1);
  assert.equal((await W.call('GET', '/api/admin/feedback', null, W.cust)).status, 403);
  assert.ok((await W.call('GET', '/api/admin/attention', null, W.admin)).body.items.some((x) => x.key === 'feedback' && x.n === 1));
  const id = d.feedback[0].order_id;
  assert.equal((await W.call('POST', `/api/admin/feedback/${id}/handled`, { note: 'Called, gave coupon' }, W.admin)).status, 200);
  assert.equal((await W.call('POST', `/api/admin/feedback/${id}/handled`, {}, W.admin)).status, 409);
  assert.equal((await W.call('GET', '/api/admin/feedback', null, W.admin)).body.feedback.length, 0);
  const h = (await W.call('GET', '/api/admin/feedback?view=handled', null, W.admin)).body.feedback[0];
  assert.equal(h.handled_note, 'Called, gave coupon');
  assert.ok(W.db.prepare("SELECT 1 FROM audit_logs WHERE action='feedback.handled'").get());
});
