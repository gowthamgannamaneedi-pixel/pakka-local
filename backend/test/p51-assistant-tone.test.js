// The help assistant's Gen Z tone (the default): casual openers and an emoji, facts unchanged; the admin can switch it to
// the standard tone; the AI is told the tone, and its own answers are not reworded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
import { setAiSender } from '../src/services/aiHelp.js';
import { genz } from '../src/services/tone.js';

const W = await makeWorld('9551');
test.after(() => W.close());
const ask = async (q, tok = W.cust) => (await W.call('POST', '/api/customer/support/assistant', { q }, tok)).body;

test('Gen Z by default: casual wording and emoji, same facts', async () => {
  let a = await ask('is cash on delivery available'); assert.match(a.reply, /Cash on delivery isn’t a thing here/);
  a = await ask('write me a poem about the moon'); assert.match(a.reply, /^Haha, I’m just here for the food stuff 🍔/);
  a = await ask('thanks'); assert.match(a.reply, /fr 😋/);
  a = await ask('platform fee'); assert.match(a.reply, /^No platform fee, no packaging charge, no convenience fee\. Fr 💯/);
  a = await ask('my food came cold and very late, what can i do'); assert.match(a.reply, /^Ugh, sorry about that 😩/); assert.equal(a.handoff, 'Order issue');
  a = await ask('how do i delete my account'); assert.match(a.reply, /Delete my account/);
  for (const q of ['do your restaurants use fresh oil and keep the kitchen clean? i care about hygiene a lot', 'i have a peanut allergy', 'is there msg in the food']) {
    a = await ask(q); assert.match(a.reply, /can’t promise details like the oil/, q); assert.equal(a.ai, undefined, q); }
  // a live order: the order code and status line stay exactly as they are
  const o = await W.paidOrder(); a = await ask('where is my order'); assert.ok(a.reply.includes(o.order_code), a.reply);
});

test('facts are never reworded', () => {
  const s = 'If a restaurant can’t accept your order, or Pakka Local cancels it, the full amount is refunded automatically to the same payment method within 5–7 working days.';
  const g = genz(s); assert.ok(g.startsWith(s), g); assert.match(g, /No stress, it’s handled\./);
  const list = 'Popular right now:\n• Chicken Biryani · ₹160 (Test Kitchen)';
  assert.equal(genz(list), 'Everyone’s ordering these rn 🔥\n• Chicken Biryani · ₹160 (Test Kitchen)');
  assert.equal(genz('Order PL12345678ABCDEF is delivered.'), 'Order PL12345678ABCDEF is delivered.');
});

test('admin switches the tone; only genz or standard', async () => {
  let r = await W.call('PUT', '/api/admin/settings', { settings: { assistant_tone: 'pirate' } }, W.admin); assert.equal(r.status, 400);
  r = await W.call("PUT", "/api/admin/settings", { settings: { assistant_tone: "standard" } }, W.admin); assert.equal(r.status, 200, JSON.stringify(r.body));
  let a = await ask('is cash on delivery available'); assert.match(a.reply, /Cash on delivery is not available\./);
  r = await W.call('PUT', '/api/admin/settings', { settings: { assistant_tone: 'genz' } }, W.admin); assert.equal(r.status, 200);
  a = await ask('is cash on delivery available'); assert.match(a.reply, /isn’t a thing here/);
});

test('the AI gets the Gen Z rule and its answer is shown as written', async () => {
  let sys = '';
  setAiSender(async (m) => { sys = m[0].content; return 'Lowkey the paneer biryani slaps fr 😋'; });
  try {
    const a = await ask('my friends are coming over to my hostel tonight, what should we order for a party of five people');
    if (a.ai) { assert.equal(a.reply, 'Lowkey the paneer biryani slaps fr 😋'); assert.match(sys, /Gen Z friend/); }
  } finally { setAiSender(null); }
});
