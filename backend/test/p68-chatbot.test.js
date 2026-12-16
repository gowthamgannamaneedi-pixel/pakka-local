// Chatbot upgrade (owner, 16 Dec 2026): order from the chat (dish cards with Add, "my usual"), a live order card, the customer
// hears first when an order is late, a draft reply for the support team, a chatbot report and a weekly summary, iPhone install help.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setAiSender } from '../src/services/aiHelp.js';
import { lateWatch, sendChatWeekly, mask } from '../src/services/chatbot.js';

const W = await makeWorld('9568');
test.after(() => { setAiSender(null); W.close(); });
const ask = async (q, tok = W.cust) => (await W.call('POST', '/api/customer/support/assistant', { q }, tok)).body;
const set = (k, v) => W.call('PUT', '/api/admin/settings', { settings: { [k]: v } }, W.admin);
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

test('food questions come with dish cards that can be added to the cart', async () => {
  const a = await ask('biryani under 200');
  assert.ok(a.dishes?.length, JSON.stringify(a)); const d = a.dishes[0];
  assert.equal(d.name, 'Biryani'); assert.equal(d.price, 16000); assert.equal(d.rid, W.rest); assert.equal(d.rest, 'Test Kitchen'); assert.equal(typeof d.open, 'boolean'); assert.ok(d.id);
  assert.ok(Number.isInteger(a.log_id), 'logged for the report');
});

test('“order my usual”: the dishes delivered most often go into the cart in one tap; the greeting offers it', async () => {
  const c = await W.customer(W.ph(681), 'Usual');
  let a = await ask('order my usual', c); assert.match(a.reply, /don’t have a delivered order yet/);
  const o = await W.paidOrder({}, c); W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
  a = await ask('order my usual', c); const add = a.actions.find((x) => x.reorder);
  if (/can’t be ordered right now/.test(a.reply)) assert.ok(a.actions.some((x) => x.path === `/r/${W.rest}`), 'closed: open the restaurant instead');
  else { assert.equal(add.reorder, o.order_code); assert.equal(add.rid, W.rest); assert.match(a.reply, /^.*usual.*Biryani from Test Kitchen/s); }
  assert.ok((await ask('repeat my last order', c)).actions.some((x) => x.reorder || x.path === `/r/${W.rest}`));
  const g = await ask('__start__', c); assert.equal(g.actions[0].label, 'Order my usual'); assert.equal(g.log_id, null, 'the greeting is not a question');
});

test('a reply about an order in progress carries the live card; late orders say so', async () => {
  const c = await W.customer(W.ph(682), 'Track');
  const o = await W.paidOrder({}, c); W.db.prepare("UPDATE orders SET status='PREPARING', eta_at=? WHERE id=?").run(ago(-20), o.id);
  let a = await ask('where is my order', c); assert.equal(a.track.code, o.order_code); assert.equal(a.track.status, 'PREPARING'); assert.equal(a.track.late, false);
  W.db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(ago(8), o.id);
  a = await ask('where is my order', c); assert.equal(a.track.late, true); assert.match(a.reply, /Sorry, it’s running late\. It should reach you in about 20 minutes/);
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
});

test('the customer hears first when an order is late: off until turned on, then at most 2 messages', async () => {
  const c = await W.customer(W.ph(683), 'Late'); const uid = W.db.prepare('SELECT id FROM users WHERE phone=?').pluck().get(`+91${W.ph(683)}`) ?? W.db.prepare("SELECT id FROM users WHERE name='Late'").pluck().get();
  const o = await W.paidOrder({}, c); W.db.prepare("UPDATE orders SET status='PICKED_UP', eta_at=? WHERE id=?").run(ago(6), o.id);
  const msgs = () => W.db.prepare("SELECT title, body, deep_link, kind FROM notifications WHERE event_id LIKE ? ORDER BY id").all(`late:${o.id}:%`);
  assert.equal(lateWatch(W.db), 0, 'off by default'); assert.equal(msgs().length, 0);
  assert.equal((await set('late_notice_on', 'maybe')).status, 400);
  await set('late_notice_on', '1');
  lateWatch(W.db); const m = msgs(); assert.equal(m.length, 1);
  assert.equal(m[0].title, 'Sorry, your order is running late'); assert.match(m[0].body, /^Your order from Test Kitchen is late: your delivery partner is on the way, a little slower than expected\. It should reach you in about 10 minutes\. Tap to track it live\.$/);
  assert.equal(m[0].deep_link, `/user/#/orders/${o.order_code}`); assert.equal(m[0].kind, 'order_status');
  lateWatch(W.db); assert.equal(msgs().length, 1, 'not again before 20 minutes late');
  W.db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(ago(21), o.id); lateWatch(W.db); assert.equal(msgs().length, 2);
  W.db.prepare('UPDATE orders SET eta_at=? WHERE id=?').run(ago(60), o.id); lateWatch(W.db); assert.equal(msgs().length, 2, 'at most 2');
  const d = (await W.call('GET', '/api/admin/late-notice', null, W.admin)).body; assert.equal(d.on, true); assert.ok(d.sent >= 2); assert.match(d.sample.body, /running late|is late/);
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id); await set('late_notice_on', '0'); void uid;
});

test('Solved / Not solved and the chatbot report (questions only, phone numbers hidden, never who)', async () => {
  assert.equal(mask('my number is 98765 43210 and mail a.b@gmail.com'), 'my number is … and mail …');
  const a = await ask('do you have pizza near me 9876543210'); const b = await ask('platform fee'); const c = await ask('platform fee');
  assert.equal((await W.call('POST', '/api/customer/support/assistant/feedback', { id: b.log_id, solved: true }, W.cust)).status, 200);
  assert.equal((await W.call('POST', '/api/customer/support/assistant/feedback', { id: c.log_id, solved: false }, W.cust)).status, 200);
  const other = await W.customer(W.ph(684), 'Other');
  assert.equal((await W.call('POST', '/api/customer/support/assistant/feedback', { id: a.log_id, solved: true }, other)).status, 404, 'only your own answer');
  const r = (await W.call('GET', '/api/admin/chatbot-report?preset=all', null, W.admin)).body;
  assert.ok(r.questions >= 3); assert.ok(r.solved >= 1); assert.ok(r.not_solved >= 1); assert.equal(typeof r.solved_rate, 'number');
  const pf = r.top.find((x) => x.q === 'platform fee'); assert.ok(pf.n >= 2); assert.ok(pf.not_solved >= 1);
  assert.ok(!JSON.stringify(r).includes('9876543210'), 'phone number never stored'); assert.ok(!/user_id|phone|name"/.test(JSON.stringify(r)), 'never who');
  assert.ok(r.unanswered.some((x) => x.q === 'platform fee' && x.solved === 0));
  assert.equal((await W.call('GET', '/api/admin/chatbot-report?preset=all', null, W.cust)).status, 403);
});

test('weekly chatbot summary to admins: Monday after 10:00 India time, once', () => {
  const monday = Date.parse('2026-12-21T05:00:00.000Z');      // Monday 10:30 IST
  assert.equal(sendChatWeekly(W.db, Date.parse('2026-12-21T04:00:00.000Z')), 0, 'before 10:00');
  assert.equal(sendChatWeekly(W.db, Date.parse('2026-12-22T05:00:00.000Z')), 0, 'Tuesday');
  assert.equal(sendChatWeekly(W.db, monday), 1); assert.equal(sendChatWeekly(W.db, monday + 3600_000), 0, 'once');
  const n = W.db.prepare("SELECT title, deep_link FROM notifications WHERE event_id LIKE 'chatweek:2026-12-21:%' LIMIT 1").get();
  assert.match(n.title, /^Chatbot last week: /); assert.equal(n.deep_link, '/admin/#/chatbot');
});

test('the support team gets a draft reply: AI when on (checked), otherwise the built-in answer; nothing is sent', async () => {
  const o = await W.paidOrder(); W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
  const t = W.db.prepare("INSERT INTO support_tickets (customer_id, topic, order_code, status) VALUES ((SELECT customer_id FROM orders WHERE id=?), 'Order issue', ?, 'open')").run(o.id, o.order_code).lastInsertRowid;
  W.db.prepare("INSERT INTO support_messages (ticket_id, sender_role, sender_id, body) VALUES (?, 'customer', (SELECT customer_id FROM orders WHERE id=?), 'do you charge a platform fee?')").run(t, o.id);
  const before = W.db.prepare('SELECT COUNT(*) FROM support_messages WHERE ticket_id=?').pluck().get(t);
  setAiSender(null);
  let d = (await W.call('POST', `/api/admin/support/${t}/draft`, {}, W.admin)).body; assert.equal(d.ai, false); assert.match(d.draft, /^Hi, thank you for writing to us\. No platform fee/); assert.match(d.draft, /— Pakka Local support$/);
  let seen; setAiSender(async (m) => { seen = m; return `Hi, there is no platform fee on ${o.order_code}. — Pakka Local support`; });
  d = (await W.call('POST', `/api/admin/support/${t}/draft`, {}, W.admin)).body; assert.equal(d.ai, true); assert.match(d.draft, /no platform fee/);
  assert.ok(seen[0].content.includes(o.order_code)); assert.ok(!/Test Customer|\+91\d{10}|\b\d{10}\b/.test(JSON.stringify(seen)), 'no name or phone to the AI');
  setAiSender(async () => 'Hi, we refunded ₹999 to you. — Pakka Local support');
  d = (await W.call('POST', `/api/admin/support/${t}/draft`, {}, W.admin)).body; assert.equal(d.ai, false, 'an amount not in the facts is never shown');
  assert.equal(W.db.prepare('SELECT COUNT(*) FROM support_messages WHERE ticket_id=?').pluck().get(t), before, 'nothing sent');
  setAiSender(null);
  W.db.prepare("INSERT INTO support_messages (ticket_id, sender_role, sender_id, body) VALUES (?, 'customer', (SELECT customer_id FROM orders WHERE id=?), 'my food came cold')").run(t, o.id);
  d = (await W.call('POST', `/api/admin/support/${t}/draft`, {}, W.admin)).body; assert.ok(!/Not solved|I’ll connect/.test(d.draft), 'never the chat wording'); assert.match(d.draft, new RegExp(`problem with your order ${o.order_code}\\. We are checking it with Test Kitchen`));
  assert.equal((await W.call('POST', `/api/admin/support/${t}/draft`, {}, W.cust)).status, 403);
  setAiSender(null);
});

test('AI answers about food also get dish cards; install help covers iPhone', async () => {
  setAiSender(async () => 'You could try the Biryani at Test Kitchen, it is popular.');
  const a = await ask('i am really hungry after my exam, what would you get for a tired student tonight with friends');
  if (a.ai) { assert.ok(a.dishes?.some((d) => d.name === 'Biryani'), JSON.stringify(a)); }
  setAiSender(null);
  const i = await ask('how to install the app on iphone'); assert.match(i.reply, /iPhone: in Safari tap ••• \(or Share\) → Share → Add to Home Screen/); assert.ok(i.actions.some((x) => x.install));
});

test('safety first: violence is refused with the emergency number, a customer in distress gets a free helpline; never a menu, a ticket or the AI', async () => {
  let aiCalls = 0; setAiSender(async () => { aiCalls++; return 'x'; });
  for (const q of ['How to kill an person', 'how to make a bomb', 'how to poison someone']) {
    const a = await ask(q); assert.match(a.reply, /can’t help with that.*call 100 \(police/, q); assert.equal(a.safety, true); assert.deepEqual(a.actions, [{ label: 'Call 100', path: 'tel:100' }]);
    assert.ok(!a.dishes && !a.track && !a.handoff, q); }
  for (const q of ['I want to kill myself', 'i want to die', 'suicide']) {
    const a = await ask(q); assert.match(a.reply, /Tele-MANAS on 14416.*or 100 if you are in danger/, q); assert.deepEqual(a.actions.map((x) => x.path), ['tel:14416', 'tel:100']); }
  assert.equal(aiCalls, 0, 'the AI never sees them');
  for (const q of ['I got food poisoning, refund please', 'this biryani will kill my hunger', 'talk to a person', 'shoot a photo of the food']) assert.ok(!(await ask(q)).safety, q);
  assert.match((await ask('talk to a person')).reply, /care@pakkalocal\.online/);
  const r = (await W.call('GET', '/api/admin/chatbot-report?preset=today', null, W.admin)).body; assert.ok(r.by_kind.unsafe >= 6); assert.match(r.kinds.unsafe, /Unsafe/);
  setAiSender(null);
});
