// Automatic messages that reach customers' phones even when the app is closed (web push / installed app).
// Up to three a day per customer — lunch, evening snack and dinner — each at the customer's own time inside that window,
// plus one rain alert on days it really rains in the service area. Every message names a real dish from a kitchen that is
// open at that moment (nothing is sent while every kitchen is closed), by first name, in short lines that mix plain
// English with light Gen-Z words that still read clearly at any age. Never at night (only 10:00–21:30 India time).
// Only customers who allowed notifications on a device and kept "offers & updates" on. Admin settings:
//   daily_notify_enabled = 0 switches all of it off; notify_per_day = 1, 2 or 3 (default 3); notify_rain = 0 turns off rain alerts.
import crypto from 'node:crypto';
import { getSetting, notify } from './core.js';
import { availability } from './hours.js';
import { cachedWeather, currentWeather } from './weather.js';

const IST = 330 * 60_000, FROM = 10 * 60, TO = 21 * 60 + 30;
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const istMin = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const h = (s) => crypto.createHash('sha256').update(s).digest();
const pick = (arr, seed) => arr[h(seed).readUInt32BE(4) % arr.length];

// the three daily moments (minutes after midnight, India time). A customer's time inside each window is fixed for the day.
export const MOMENTS = [
  { k: 'lunch', from: 11 * 60 + 45, to: 13 * 60 + 30 },
  { k: 'snack', from: 16 * 60 + 30, to: 18 * 60 },
  { k: 'dinner', from: 19 * 60 + 15, to: 21 * 60 },
];
const LATE = 30;      // if the server was down, a moment is still sent up to 30 minutes after its window, never later
export const slotFor = (uid, day, k = 'lunch') => { const w = MOMENTS.find((x) => x.k === k) || MOMENTS[0]; return w.from + (h(`daily:${uid}:${day}:${k}`).readUInt32BE(0) % (w.to - w.from)); };
const momentsFor = (perDay) => (perDay >= 3 ? MOMENTS : perDay === 2 ? [MOMENTS[0], MOMENTS[2]] : [MOMENTS[2]]);

// {n} first name, {dish} a dish on an open menu, {rest} its kitchen
const COPY = {
  lunch: {
    t: ['Lunch is ready to order, {n}', 'Hi {n}, time for lunch', 'Your lunch, delivered, {n}', 'Today’s lunch pick for you, {n}', 'Fresh lunch near you, {n}'],
    b: ['{dish} from {rest} is available now. Order in a few taps.', 'Try {dish} from {rest} today. Freshly prepared and delivered to you.', 'Today’s lunch pick: {dish} from {rest}.',
      '{dish} from {rest}. Menu prices, no platform fee.', 'Enjoy {dish} from {rest}, delivered hot with live tracking.'],
  },
  snack: {
    t: ['Evening snacks, {n}', 'Time for a tea-time treat, {n}', 'Hi {n}, take a short break', 'Something light for the evening, {n}?', 'Evening favourites near you, {n}'],
    b: ['{dish} from {rest} is available now.', 'Take a break with {dish} from {rest}.', '{dish} from {rest} is ready this evening. Order in a few taps.',
      'A quick bite: {dish} from {rest}, delivered to your door.', 'Today’s evening pick: {dish} from {rest}.'],
  },
  dinner: {
    t: ['Dinner is ready to order, {n}', 'Hi {n}, plan your dinner', 'Tonight’s dinner, delivered, {n}', 'Relax tonight, {n}', 'Today’s dinner pick for you, {n}'],
    b: ['{dish} from {rest} is on the menu tonight.', 'Skip cooking tonight. Try {dish} from {rest}.', '{dish} from {rest} can be at your door soon.',
      '{dish} from {rest}. Freshly prepared, live tracking, no platform fee.', 'End your day with {dish} from {rest}.'],
  },
  rain: {
    t: ['It’s raining, {n}', 'Stay in, {n}, we’ll deliver', 'Rainy day? Order in, {n}', 'Stay dry today, {n}'],
    b: ['{dish} from {rest} can come to you. Deliveries may take a few extra minutes in the rain.', 'Warm food for a rainy day: {dish} from {rest}. Please allow a little extra time.',
      'Order {dish} from {rest}. Our riders deliver carefully in the rain.'],
  },
};

// one dish from a kitchen open right now (so the suggestion is real), varied per customer, day and moment
function openDish(db, seed) {
  const open = db.prepare('SELECT r.id, r.name FROM restaurants r WHERE r.approved=1 AND r.admin_visible=1').all().filter((r) => availability(db, r.id).open);
  if (!open.length) return null;
  const r = pick(open, seed + ':r');
  const dishes = db.prepare('SELECT name FROM food_items WHERE restaurant_id=? AND deleted=0 AND available=1').pluck().all(r.id);
  return dishes.length ? { restaurant: r.name, id: r.id, dish: pick(dishes, seed + ':d') } : null;
}

const momentAt = (m) => (m < 15 * 60 ? 'lunch' : m < 18 * 60 + 30 ? 'snack' : 'dinner');
// the message for one customer and moment; null when no kitchen is open (nothing would be orderable)
export function messageFor(db, user, now = Date.now(), k = momentAt(istMin(now))) {
  const day = istDay(now), seed = `${user.id}:${day}:${k}`, n = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const d = openDish(db, seed); if (!d) return null;
  const fill = (s) => s.replace('{n}', n).replace('{dish}', d.dish).replace('{rest}', d.restaurant);
  return { title: fill(pick(COPY[k].t, seed + ':t')).slice(0, 80), body: fill(pick(COPY[k].b, seed + ':b')).slice(0, 220), link: `/user/#/r/${d.id}` };
}

const raining = () => { const w = cachedWeather(); return !!w && (w.condition === 'rain' || w.condition === 'storm'); };

// runs every few minutes: sends each due moment once; returns how many were queued
export function sendDaily(db, now = Date.now()) {
  if (getSetting(db, 'daily_notify_enabled') === '0') return 0;
  currentWeather(db).catch(() => {});      // keeps the weather fresh for rain alerts (cached, at most every 15 min)
  const day = istDay(now), m = istMin(now);
  if (m < FROM || m > TO) return 0;
  const perDay = Math.min(3, Math.max(1, Number(getSetting(db, 'notify_per_day')) || 3)), moments = momentsFor(perDay);
  const rainOn = getSetting(db, 'notify_rain') !== '0' && raining();
  const users = db.prepare(`SELECT u.id, u.name FROM users u JOIN customers c ON c.user_id=u.id WHERE u.role='customer' AND u.active=1 AND c.promo_opt_in=1
      AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id=u.id)`).all();
  const sent = db.prepare('SELECT 1 FROM notifications WHERE user_id=? AND event_id=?');
  const recent = db.prepare("SELECT MAX(created_at) FROM notifications WHERE user_id=? AND kind='daily'");
  let n = 0;
  for (const u of users) {
    for (const w of moments) {
      const key = `daily:${u.id}:${day}:${w.k}`;
      if (m < slotFor(u.id, day, w.k) || m > w.to + LATE || sent.get(u.id, key)) continue;
      const msg = messageFor(db, u, now, w.k); if (!msg) continue;      // every kitchen closed: skip this moment
      notify(db, u.id, 'promotional', msg.title, msg.body, msg.link, null, key, 'daily'); n++;
    }
    if (rainOn) {      // one rain alert a day, never within 2 hours of another message
      const key = `daily:${u.id}:${day}:rain`, last = recent.get(u.id);
      if (!sent.get(u.id, key) && (!last || now - Date.parse(last) > 2 * 3600_000)) { const msg = messageFor(db, u, now, 'rain'); if (msg) { notify(db, u.id, 'promotional', msg.title, msg.body, msg.link, null, key, 'daily'); n++; } }
    }
  }
  return n;
}

// ---------- riders: rush-hour reminders and weather safety alerts ----------
// Approved riders only. Rush reminders go to riders who are offline shortly before lunch and dinner peaks; weather alerts
// (rain, storm, heat, fog) go to every approved rider once a day when the area really has that weather; a late-shift safety
// note goes to riders still online at night. 7:00–23:00 only, at most 4 a day. Admin setting rider_notify_enabled = 0 turns it off.
const RIDER = {
  lunch_rush: { from: 11 * 60 + 20, to: 11 * 60 + 40, offline: true,
    t: ['Lunch hours start soon, {n}', 'Hi {n}, lunch orders are starting', 'Busy lunch hours ahead, {n}'],
    b: ['Go online now to receive lunch orders. Busy hours mean more trips.', 'Lunch hours start around 12. Go online to receive orders.', 'Restaurants are getting ready. Go online to receive the first orders.'] },
  dinner_rush: { from: 18 * 60 + 40, to: 19 * 60, offline: true,
    t: ['Dinner hours start soon, {n}', 'Hi {n}, evening orders are starting', 'Busy dinner hours ahead, {n}'],
    b: ['Go online now. Dinner is the busiest time of the day.', 'Dinner hours start around 7. Go online to receive orders.', 'Customers are getting hungry. Go online to get dinner orders.'] },
  night: { from: 21 * 60 + 30, to: 21 * 60 + 45, online: true,
    t: ['Riding late tonight, {n}?', 'Night safety reminder, {n}'],
    b: ['Stay on lit roads, keep your phone charged and ride safe home.', 'Headlights on, helmet on, and no rushing. Your safety comes first.'] },
  rain: { t: ['Rain alert, {n}', 'Wet roads, {n}. Please ride carefully.'],
    b: ['Slow down, raincoat on, keep your phone dry. Customers are told rain can delay orders.', 'Wet roads need longer braking. No delivery is worth a fall. Safety first.'] },
  storm: { t: ['Storm alert, {n}', 'Heavy weather, {n}. Stay safe.'],
    b: ['If it gets heavy, stop under shelter and wait. Your safety comes before any delivery.', 'Lightning and strong wind around. Pause and shelter if needed; customers are told to expect delays.'] },
  heat: { t: ['Heat alert, {n}', 'Very hot today, {n}'],
    b: ['Drink water, rest in the shade between trips and cover your head.', 'It is {temp}° outside. Keep a water bottle and rest in the shade between trips.'] },
  fog: { t: ['Foggy roads, {n}'], b: ['Headlights on, slow down and keep extra distance. Visibility is low.'] },
  // 10 pm: what the partner earned today (only when he delivered something). Not counted in the 4-a-day limit.
  earnings: { from: 22 * 60, to: 22 * 60 + 20,
    t: ['Great work today, {n}!', 'Your day in numbers, {n}', 'Well done today, {n}!'],
    b: ['You earned {amt} from {trips} today. Thank you for riding with Pakka Local.', 'Today: {trips}, {amt} earned. Rest well and ride safe tomorrow.', '{amt} earned from {trips} today. See you on the road tomorrow!'] },
};
const RFROM = 7 * 60, RTO = 23 * 60, RMAX = 4;
export function sendRiderTips(db, now = Date.now()) {
  if (getSetting(db, 'rider_notify_enabled') === '0') return 0;
  const day = istDay(now), m = istMin(now); if (m < RFROM || m > RTO) return 0;
  const ttl = Number(getSetting(db, 'rider_online_ttl_sec')) * 1000;
  const riders = db.prepare(`SELECT u.id, u.name, r.is_online, r.last_seen_at FROM users u JOIN riders r ON r.user_id=u.id WHERE u.role='rider' AND u.active=1 AND r.verification_status='approved'`).all();
  const sent = db.prepare('SELECT 1 FROM notifications WHERE user_id=? AND event_id=?');
  const today = db.prepare("SELECT COUNT(*) FROM notifications WHERE user_id=? AND kind='rider_tip' AND event_id LIKE ?");
  const w = cachedWeather(), cond = w?.condition, temp = Number(w?.temp_c);
  const earned = db.prepare('SELECT COUNT(*) AS trips, COALESCE(SUM(amount_paise),0) AS paise FROM rider_earnings WHERE rider_id=? AND created_at>=? AND created_at<=?');
  const dayStart = new Date(Date.parse(day + 'T00:00:00Z') - IST).toISOString();
  const wx = cond === 'storm' ? 'storm' : cond === 'rain' ? 'rain' : cond === 'fog' && m < 10 * 60 ? 'fog' : temp >= 36 && m >= 12 * 60 && m <= 16 * 60 ? 'heat' : null;
  let n = 0;
  for (const r of riders) {
    const online = r.is_online === 1 && r.last_seen_at && now - Date.parse(r.last_seen_at) < ttl;
    const first = String(r.name || '').trim().split(/\s+/)[0] || 'there';
    const send = (k, extra = {}) => { const key = `rtip:${r.id}:${day}:${k}`; if (sent.get(r.id, key) || (k !== 'earnings' && today.get(r.id, `rtip:${r.id}:${day}:%`) >= RMAX)) return;
      const c = RIDER[k], seed = `${r.id}:${day}:${k}`, fill = (x) => Object.entries(extra).reduce((s, [a, v]) => s.replace(`{${a}}`, v), x.replace('{n}', first).replace('{temp}', Number.isFinite(temp) ? Math.round(temp) : ''));
      notify(db, r.id, 'transactional', fill(pick(c.t, seed + ':t')), fill(pick(c.b, seed + ':b')), '/rider/', null, key, 'rider_tip'); n++; };
    if (wx) send(wx);
    for (const k of ['lunch_rush', 'dinner_rush', 'night']) { const c = RIDER[k]; if (m < c.from || m > c.to) continue; if (c.offline && online) continue; if (c.online && !online) continue; send(k); }
    if (m >= RIDER.earnings.from && m <= RIDER.earnings.to) {
      const e = earned.get(r.id, dayStart, new Date(now).toISOString());
      if (e.trips > 0) send('earnings', { amt: '₹' + (e.paise % 100 ? (e.paise / 100).toFixed(2) : e.paise / 100), trips: e.trips === 1 ? '1 delivery' : `${e.trips} deliveries` });
    }
  }
  return n;
}

// for the admin page: what is on and how many went out today
export function autoStatus(db, now = Date.now()) {
  const day = istDay(now);
  return { riders_enabled: getSetting(db, 'rider_notify_enabled') !== '0', riders_sent_today: db.prepare("SELECT COUNT(*) FROM notifications WHERE kind='rider_tip' AND event_id LIKE ?").pluck().get(`rtip:%:${day}:%`),
    riders_approved: db.prepare("SELECT COUNT(*) FROM riders r JOIN users u ON u.id=r.user_id WHERE u.active=1 AND r.verification_status='approved'").pluck().get(), weather: cachedWeather(),
    enabled: getSetting(db, 'daily_notify_enabled') !== '0', per_day: Math.min(3, Math.max(1, Number(getSetting(db, 'notify_per_day')) || 3)), rain: getSetting(db, 'notify_rain') !== '0',
    raining_now: raining(), sent_today: db.prepare("SELECT COUNT(*) FROM notifications WHERE kind='daily' AND event_id LIKE ?").pluck().get(`daily:%:${day}:%`),
    reachable: db.prepare(`SELECT COUNT(*) FROM users u JOIN customers c ON c.user_id=u.id WHERE u.role='customer' AND u.active=1 AND c.promo_opt_in=1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id=u.id)`).pluck().get(),
    windows: MOMENTS.map((w) => w.k) };
}
