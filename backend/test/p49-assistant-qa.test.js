// The help assistant, checked question by question against the customer's real data (the questions asked on the live
// site on 9 Dec 2026), the admin "AI help" status card, and per-admin "Mark as read" on alerts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setAiSender } from '../src/services/aiHelp.js';
import { notifyAdmins } from '../src/services/core.js';

const W = await makeWorld('9530');
test.after(() => W.close());
const askAs = (tok) => async (q) => (await W.call('POST', '/api/customer/support/assistant', { q }, tok)).body;

test('a customer whose only order was never paid: told about that try, not "no orders"; policies and privacy answered', async () => {
  W.db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('assistant_tone', 'standard')").run();   // exact wording; the Gen Z tone has its own test
  const kiran = await W.customer(W.ph(450), 'Kiran'); const ask = askAs(kiran);
  const o = await W.call('POST', '/api/customer/orders', W.cart(), kiran); assert.equal(o.status, 201);
  W.db.prepare("UPDATE orders SET status='EXPIRED' WHERE order_code=?").run(o.body.order_code);
  for (const q of ['where is my order', 'what did i order last time', 'order kab aayega bhai']) {
    const a = await ask(q); assert.ok(a.reply.includes(o.body.order_code) && /not placed/.test(a.reply), `${q} -> ${a.reply}`); }
  let a = await ask('can i cancel my order'); assert.match(a.reply, /can’t be cancelled/);
  a = await ask('is cash on delivery available'); assert.match(a.reply, /Cash on delivery is not available/);
  a = await ask('can you tell me the phone number of the restaurant owner'); assert.match(a.reply, /don’t share personal phone numbers/);
  a = await ask('how much does the delivery partner earn per order'); assert.match(a.reply, /earnings are private/);
  a = await ask('do you deliver to sunrise hostel'); assert.match(a.reply, /^Yes, Sunrise Hostel/);
  a = await ask('my food came cold and very late, what can i do'); assert.match(a.reply, /^Sorry about that/); assert.equal(a.handoff, 'Order issue');
  W.db.prepare("DELETE FROM app_settings WHERE key='assistant_tone'").run();
});

test('menu answers: all words matched, cheapest list, kitchens open late', async () => {
  const ask = askAs(W.cust);
  const add = (name, p) => W.db.prepare('INSERT INTO food_items (restaurant_id,name,base_price_paise) VALUES (?,?,?)').run(W.rest, name, p).lastInsertRowid;
  const ids = [add('Chicken Biryani', 16000), add('Afghani Chicken Curry', 22000), add('Plain Roti', 2000)];
  let a = await ask('price of chicken biryani'); assert.ok(a.reply.includes('Chicken Biryani') && !a.reply.includes('Afghani'), a.reply);
  a = await ask('cheapest thing to eat'); assert.ok(a.reply.includes('Plain Roti') && a.reply.includes('₹'), a.reply);
  for (let d = 0; d < 7; d++) W.db.prepare('INSERT OR REPLACE INTO restaurant_hours (restaurant_id,dow,closed,open_min,close_min) VALUES (?,?,0,0,1439)').run(W.rest, d);
  a = await ask('which restaurant is best for a late night snack'); assert.match(a.reply, /Test Kitchen — till 11:59 PM/);
  W.db.prepare('DELETE FROM restaurant_hours WHERE restaurant_id=?').run(W.rest);
  for (const id of ids) W.db.prepare('DELETE FROM food_items WHERE id=?').run(id);
});

test('a complaint about a delivered order points to "Get help" on that order', async () => {
  const o = await W.paidOrder();
  W.db.prepare("UPDATE orders SET status='DELIVERED' WHERE id=?").run(o.id);
  W.db.prepare("INSERT INTO order_events (order_id,event_type,actor_role) VALUES (?,'DELIVERED','rider')").run(o.id);
  const a = await askAs(W.cust)('the food came cold and spilled');
  assert.equal(a.actions[0].path, `/help/${o.order_code}`);
});

test('admin "AI help" card: off without a key, working, and the reason when it fails (never the key)', async () => {
  const s = (await W.call('GET', '/api/admin/ai/status', null, W.admin)).body; assert.equal(s.enabled, false);
  assert.equal((await W.call('GET', '/api/admin/ai/status', null, W.cust)).status, 403);
  let t = (await W.call('POST', '/api/admin/ai/test', {}, W.admin)).body; assert.equal(t.ok, false); assert.match(t.why, /AI_API_KEY is not set/);
  setAiSender(async () => 'OK'); t = (await W.call('POST', '/api/admin/ai/test', {}, W.admin)).body; assert.equal(t.ok, true); assert.ok(t.status.last_ok_at);
  await new Promise((r) => setTimeout(r, 5));
  setAiSender(async () => { throw new Error('ai 401'); }); t = (await W.call('POST', '/api/admin/ai/test', {}, W.admin)).body; assert.equal(t.ok, false); assert.match(t.why, /refused the key/);
  const att = (await W.call('GET', '/api/admin/attention', null, W.admin)).body.items.find((x) => x.key === 'ai_failing'); assert.ok(att && att.n === 1 && /refused the key/.test(att.text));
  setAiSender(async () => 'OK'); await W.call('POST', '/api/admin/ai/test', {}, W.admin);
  assert.ok(!(await W.call('GET', '/api/admin/attention', null, W.admin)).body.items.some((x) => x.key === 'ai_failing' && x.n), 'cleared once it works again');
  setAiSender(null);
});

test('admin alerts: "Mark as read" is per admin; another admin still sees it unread', async () => {
  const a1 = W.db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").pluck().get();
  const a2 = W.db.prepare("INSERT INTO users (role,phone,name) VALUES ('admin',?,'Second admin')").run(W.ph(9)).lastInsertRowid;
  notifyAdmins(W.db, '₹180 received · Test Kitchen', 'PL test', null, 'pay:test-read');
  const mine = W.db.prepare("SELECT id FROM notifications WHERE user_id=? AND title LIKE '₹180 received%'").pluck().get(a1);
  const theirs = W.db.prepare("SELECT id FROM notifications WHERE user_id=? AND title LIKE '₹180 received%'").pluck().get(a2);
  assert.ok(mine && theirs && mine !== theirs, 'each admin has their own copy');
  assert.equal((await W.call('POST', `/api/push/inbox/${mine}/read`, {}, W.admin)).status, 200);
  assert.equal((await W.call('POST', `/api/push/inbox/${theirs}/read`, {}, W.admin)).status, 404, 'cannot mark another admin’s copy');
  const rd = (id) => W.db.prepare('SELECT read_at FROM notifications WHERE id=?').pluck().get(id);
  assert.ok(rd(mine)); assert.equal(rd(theirs), null);
  const list = (await W.call('GET', '/api/admin/notifications', null, W.admin)).body.notifications; assert.ok(!list.some((n) => n.id === mine), 'read alerts leave Recent alerts');
});

test('"what is my name" and "my number" come from the customer’s own account', async () => {
  const ask = askAs(W.cust);
  for (const q of ['what is my name', 'whats my name?', 'who am i', 'do you know my name']) assert.equal((await ask(q)).reply, 'Your name on Pakka Local is Asha. You can change it in Account.', q);
  const last4 = W.db.prepare('SELECT phone FROM users WHERE id=?').pluck().get(W.custId).slice(-4);
  const a = await ask('what is my phone number'); assert.ok(a.reply.includes(`ending in ${last4}`) && !a.reply.includes(W.db.prepare('SELECT phone FROM users WHERE id=?').pluck().get(W.custId)), a.reply);
  assert.match((await ask('how do i change my name')).reply, /change your name in Account/);
});

test('AI model: gpt-oss-120b by default; a retired model (404) falls back to the backup once', async () => {
  const { config } = await import('../src/config.js'); const { aiTest, aiBody, aiStatus } = await import('../src/services/aiHelp.js');
  assert.equal(config.ai.model, 'openai/gpt-oss-120b'); assert.equal(config.ai.backupModel, 'openai/gpt-oss-20b');
  assert.equal(aiBody('openai/gpt-oss-120b', []).reasoning_effort, 'low'); assert.equal(aiBody('other-model', []).reasoning_effort, undefined);
  const realFetch = globalThis.fetch, seen = []; config.ai.key = 'test-key';
  globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body); seen.push(b.model);
    return b.model === 'openai/gpt-oss-120b' ? new Response('{"error":{"code":"model_not_found"}}', { status: 404 }) : new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  try { const t = await aiTest(); assert.equal(t.ok, true); assert.deepEqual(seen, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.equal(aiStatus().model, 'openai/gpt-oss-20b', 'the card shows the model actually answering');   // the test server's own requests also use fetch, so it is checked directly)
    globalThis.fetch = async () => new Response('{}', { status: 404 }); const t2 = await aiTest(); assert.equal(t2.ok, false); assert.match(t2.why, /not found/);
  } finally { globalThis.fetch = realFetch; config.ai.key = ''; }
});

test('live questions 9 Dec (2): a budget in any wording, "not biryani", "spicy", and "why Pakka Local"', async () => {
  const ask = askAs(await W.customer(W.ph(460), 'Asha'));
  const add = (name, p, diet) => W.db.prepare('INSERT INTO food_items (restaurant_id,name,base_price_paise,diet) VALUES (?,?,?,?)').run(W.rest, name, p, diet).lastInsertRowid;
  const ids = [add('Veg Fried Rice QA', 12000, 'veg'), add('Paneer Butter Masala QA', 19000, 'veg'), add('Chicken 65 QA', 14000, 'nonveg'), add('Chilli Chicken QA', 17000, 'nonveg'), add('Chicken Dum Biryani QA', 16000, 'nonveg'), add('Mirchi Biryani QA', 15000, 'nonveg')];
  try {
    let a = await ask('I am vegetarian and have only 150 rupees, what can I order tonight?');
    assert.match(a.reply, /veg, up to ₹150/); assert.match(a.reply, /Veg Fried Rice QA/); assert.doesNotMatch(a.reply, /Paneer Butter Masala QA|Chicken/);
    a = await ask('can you suggest something spicy that is not biryani?');
    assert.match(a.reply, /Chicken 65 QA/); assert.match(a.reply, /Chilli Chicken QA/); assert.doesNotMatch(a.reply, /Biryani/);
    a = await ask('veg food under ₹250'); assert.match(a.reply, /Paneer Butter Masala QA/); assert.doesNotMatch(a.reply, /Chicken/);
    a = await ask('why should I trust pakka local instead of swiggy for my hostel?');
    assert.match(a.reply, /No platform fee/); assert.doesNotMatch(a.reply, /swiggy/i);
  } finally { for (const id of ids) W.db.prepare('DELETE FROM food_items WHERE id=?').run(id); }
});
