// How the customer help assistant sounds. 'genz' (default): casual, light slang and an emoji; 'standard': plain and polite.
// Only the wording around the facts changes: prices, order codes, times, places and policies are never rewritten.
import { getSetting } from './core.js';

export const TONES = ['genz', 'standard'];
export const toneOf = (db) => (TONES.includes(getSetting(db, 'assistant_tone')) ? getSetting(db, 'assistant_tone') : 'genz');

// for the AI: added to its rules when the tone is Gen Z
export const GENZ_RULE = `- Tone: talk like a friendly Gen Z friend in Hyderabad: casual and warm, light slang where it fits ("fr", "rn", "no stress", "lowkey", "vibe"), at most 2 emoji. Keep every fact exact (prices, order codes, times, places, policies). For complaints, money or safety, be kind and clear first and keep the slang light. Never rude, never sarcastic, no swearing.`;

// whole replies said the same way every time
const WHOLE = new Map([
  ['I can only help with Pakka Local: your orders, food and menus, delivery, payments, refunds, coupons and the app. What would you like to know about those?',
    'Haha, I’m just here for the food stuff 🍔 Ask me about your orders, menus, delivery, payments, refunds or coupons!'],
  ['You’re welcome! Enjoy your food. Anything else, just ask.', 'Anytime! Enjoy your food fr 😋 Anything else, just ask.'],
  ['You haven’t ordered yet. Pick a restaurant on Home to place your first order.', 'No orders yet 👀 Pick a kitchen on Home and get your first one in!'],
  ['No kitchen is open right now. Home shows when each one opens again.', 'All the kitchens are sleeping rn 😴 Home shows when each one opens again.'],
  ['Have a look at Home: it shows the kitchens open right now and their best dishes.', 'Peek at Home 👀 It shows the kitchens open rn and their best dishes.'],
]);

// openers and phrases (the first match of each is replaced)
const SWAPS = [
  [/^Sorry I couldn’t sort that out\./, 'My bad, couldn’t sort that one out 😔'],
  [/^Sorry about that\./, 'Ugh, sorry about that 😩'],
  [/^Sorry for the trouble\./, 'Ugh, sorry for the trouble 😩'],
  [/^Hi! I’m the Pakka Local help assistant\./, 'Hey hey 👋 I’m the Pakka Local help bot.'],
  [/^Hi! I can tell you/, 'Hey hey 👋 I can tell you'],
  [/^Hi! /, 'Hey hey 👋 '],
  [/^I’m not sure about that one\./, 'Hmm, not sure about that one 🤔'],
  [/^I can’t find /, 'Hmm, can’t find '],
  [/^I couldn’t find that dish/, 'Hmm, couldn’t find that dish'],
  [/^Thank you!/, 'Aww, thank you! 🫶'],
  [/^Popular right now:/, 'Everyone’s ordering these rn 🔥'],
  [/^Open now, latest closing first:/, 'Open rn, latest closing first 🌙'],
  [/^No platform fee, no packaging charge and no convenience fee\./, 'No platform fee, no packaging charge, no convenience fee. Fr 💯'],
  [/Cash on delivery is not available\./, 'Cash on delivery isn’t a thing here, sorry 🙏'],
  [/^Orders can’t be cancelled from the app once they are paid, because the restaurant starts cooking right away\./, 'Once an order is paid it can’t be cancelled in the app, because the kitchen starts cooking right away 🍳'],
  [/^Tipping isn’t available in the app yet\./, 'Tipping isn’t a thing in the app yet.'],
  [/^Scheduling orders for later isn’t available yet/, 'Ordering for later isn’t a thing yet'],
  [/^We don’t share personal phone numbers\./, 'We keep personal numbers private 🔒'],
  [/^Delivery partners are paid by Pakka Local for every delivery; their earnings are private\./, 'Delivery partners get paid by Pakka Local for every delivery; their earnings stay private 🔒'],
  [/^In heavy rain or traffic deliveries can take a little longer; our partners ride safely\./, 'Rain or traffic can slow things down a bit 🌧️ Our partners ride safe.'],
];

// an emoji for the end of a one-paragraph reply that has none yet
const ENDS = [
  [/refund|money left your account|returns it automatically|payment/i, '💸'],
  [/on its way|picked up|delivery partner|track it live|on the map|out for delivery/i, '🛵'],
  [/dish|menu|biryani|kitchen|restaurant|food/i, '😋'],
  [/code by SMS|sign in|log ?in/i, '📲'],
];
const EMOJI = /\p{Extended_Pictographic}/u;

export function genz(reply) {
  let s = String(reply ?? '');
  if (!s) return s;
  if (WHOLE.has(s)) return WHOLE.get(s);
  for (const [re, to] of SWAPS) s = s.replace(re, to);
  // calm closer on refund-status answers only (not on a "no", like cancelling)
  if (/^Your latest refund|^If a restaurant can’t accept your order, or Pakka Local cancels it|Its refund of ₹/.test(s) && !/No stress/.test(s)) s = s.replace(/\s*$/, ' No stress, it’s handled.');
  if (!s.includes('\n') && !EMOJI.test(s)) { const hit = ENDS.find(([re]) => re.test(s)); if (hit) s = `${s} ${hit[1]}`; }
  return s;
}

// applied to every assistant answer (built-in and AI; the AI already writes in the tone, so only the built-in text changes)
export function withTone(db, out) {
  if (!out || typeof out.reply !== 'string' || out.ai || toneOf(db) !== 'genz') return out;
  return { ...out, reply: genz(out.reply) };
}
