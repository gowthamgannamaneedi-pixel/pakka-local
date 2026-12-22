// Customer support: tickets with a readable ID (PLS-1001), a message thread between the customer and the Pakka Local team,
// and a help assistant that answers common questions from the customer's own data (no outside service, no cost).
// Admins see every ticket in the admin portal and reply when free; each side is notified of new messages.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { iso, notify, notifyAdmins, serviceArea, saveUpload } from './core.js';
import { freshness } from './tracking.js';
import { availability } from './hours.js';
import { aiAnswer, aiEnabled, onTopic, offTask, OFF_TOPIC, unsafe, SAFETY } from './aiHelp.js';
import { toneOf, withTone } from './tone.js';

// ---------- the assistant comes first ----------
// A ticket can only be opened with a pass the assistant gives after the customer says its answer did not solve the problem.
// While an order is in progress the assistant handles it; the team is reachable only for finished orders (or no order).
// Passes expire after 30 minutes.
const FINISHED = ['DELIVERED', 'REJECTED', 'CANCELLED', 'PAYMENT_FAILED', 'EXPIRED'];
const PASS_MS = 30 * 60_000;
const sign = (s2) => crypto.createHmac('sha256', config.jwtSecret).update(`support:${s2}`).digest('hex').slice(0, 32);
const makePass = (uid, scope) => { const exp = Date.now() + PASS_MS, body = `${uid}.${exp}.${scope}`; return `${Buffer.from(body).toString('base64url')}.${sign(body)}`; };
function readPass(uid, pass) {
  const [b64, sig] = String(pass || '').split('.'); if (!b64 || !sig) return null;
  let body; try { body = Buffer.from(b64, 'base64url').toString(); } catch { return null; }
  if (sig.length !== 32 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(body)))) return null;
  const [u, exp, scope] = body.split('.'); if (Number(u) !== uid || Date.now() > Number(exp)) return null;
  return { scope };                                                   // 'any' (finished orders / no order) or 'late:<ORDER_CODE>'
}
const activeOrders = (db, uid) => db.prepare(`SELECT o.*, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? AND o.status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP') ORDER BY o.id DESC`).all(uid);
// the customer said "Not solved": decide whether to hand over to the team, and give a pass if so
export function unresolved(db, user) { return withTone(db, unresolvedPlain(db, user)); }
function unresolvedPlain(db, user) {
  const act = activeOrders(db, user.id);
  if (act.length) {
    const o = act[0];
    return { reply: `${orderLine(o)} I’ll keep helping with it here while it’s on its way: track it live, or message your delivery partner from the order page. If anything is wrong once it’s delivered, tell me and I’ll connect you to our team.`,
      actions: [{ label: 'Track my order', path: `/orders/${o.order_code}` }] };
  }
  return { reply: 'Sorry I couldn’t sort that out. I’m connecting you to the Pakka Local team: tell them what happened and they will reply here.', pass: makePass(user.id, 'any') };
}

const MAX_LEN = 1000, BURST = 15;                                   // at most 15 customer messages per 10 minutes
export const TOPICS = ['Order issue', 'Payment or refund', 'Delivery', 'Account', 'Other'];
const clean = (s, n = MAX_LEN) => String(s ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const code = (id) => `PLS-${1000 + id}`;
const STATUS = { PLACED: 'waiting for the restaurant to accept', ACCEPTED: 'accepted by the restaurant', PREPARING: 'being prepared', READY: 'packed and waiting for the delivery partner',
  PICKED_UP: 'on the way to you', DELIVERED: 'delivered', REJECTED: 'not accepted by the restaurant', CANCELLED: 'cancelled', PAYMENT_PENDING: 'waiting for payment', PAYMENT_FAILED: 'not paid (payment failed)', EXPIRED: 'expired (payment not completed)' };
const rs = (p) => '₹' + (Number(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const day = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const t12 = (iso2) => { const d = new Date(iso2), tm = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  return day(d) === day(new Date()) ? tm : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}, ${tm}`; };

const shapeT = (t) => ({ id: t.id, code: code(t.id), topic: t.topic, status: t.status, order_code: t.order_code, created_at: t.created_at, updated_at: t.updated_at,
  last: t.last_body ?? null, unread: t.unread ?? 0, customer: t.customer_name !== undefined ? { name: t.customer_name, phone: t.customer_phone } : undefined });
const shapeM = (m) => ({ id: m.id, from: m.sender_role, body: m.body, created_at: m.created_at, photo: m.image_path ? `/api/files/support-photo/${m.id}` : null });

function addMsg(db, ticketId, role, senderId, body, image = null) {
  const id = db.prepare('INSERT INTO support_messages (ticket_id,sender_role,sender_id,body,image_path) VALUES (?,?,?,?,?)').run(ticketId, role, senderId ?? null, body, image).lastInsertRowid;
  db.prepare('UPDATE support_tickets SET updated_at=? WHERE id=?').run(iso(), ticketId);
  return id;
}

// ---------- customer ----------
export function create(db, user, b) {
  const pass = readPass(user.id, b?.pass);
  if (!pass) return { error: 'Please ask the help assistant first. If it can’t solve your problem, it will connect you to our team.', status: 403, code: 'ASK_ASSISTANT_FIRST' };
  const topic = TOPICS.includes(b?.topic) ? b.topic : 'Other', body = clean(b?.message);
  if (body.length < 3) return { error: 'Tell us a little about the problem.', status: 400 };
  let orderCode = null;
  if (b?.order_code) { const o = db.prepare('SELECT order_code, status FROM orders WHERE order_code=? AND customer_id=?').get(String(b.order_code).trim().toUpperCase(), user.id);
    if (!o) return { error: 'That order is not on your account.', status: 400 }; orderCode = o.order_code;
    if (!FINISHED.includes(o.status) && pass.scope !== `late:${o.order_code}`) return { error: 'This order is still in progress. The help assistant and the order page can help until it is delivered.', status: 409, code: 'ORDER_IN_PROGRESS' }; }
  if (pass.scope.startsWith('late:') && !orderCode) orderCode = pass.scope.slice(5);
  if (db.prepare("SELECT COUNT(*) FROM support_tickets WHERE customer_id=? AND created_at>?").pluck().get(user.id, new Date(Date.now() - 3600_000).toISOString()) >= 5)
    return { error: 'You have opened several tickets in the last hour. Please continue in an existing ticket.', status: 429 };
  const id = db.transaction(() => { const tid = db.prepare("INSERT INTO support_tickets (customer_id,topic,order_code,status) VALUES (?,?,?,'open')").run(user.id, topic, orderCode).lastInsertRowid;
    addMsg(db, tid, 'customer', user.id, body); return tid; })();
  notifyAdmins(db, `New support ticket ${code(id)}`, `${topic}${orderCode ? ` · ${orderCode}` : ''}: ${body.slice(0, 120)}`, null, `sup:new:${id}`);
  return { ticket: shapeT(db.prepare('SELECT * FROM support_tickets WHERE id=?').get(id)) };
}
const mine = (db, user, ref) => db.prepare('SELECT * FROM support_tickets WHERE id=? AND customer_id=?').get(Number(String(ref).replace(/^PLS-/i, '')) - 1000, user.id);
export function listMine(db, user) {
  return { tickets: db.prepare(`SELECT t.*, (SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY id DESC LIMIT 1) AS last_body,
      (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id AND m.sender_role='admin' AND m.read_by_customer=0) AS unread
    FROM support_tickets t WHERE t.customer_id=? ORDER BY t.updated_at DESC LIMIT 50`).all(user.id).map(shapeT) };
}
export function getMine(db, user, ref) {
  const t = mine(db, user, ref); if (!t) return { error: 'Ticket not found.', status: 404 };
  db.prepare("UPDATE support_messages SET read_by_customer=1 WHERE ticket_id=? AND sender_role='admin'").run(t.id);
  return { ticket: shapeT(t), messages: db.prepare('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY id').all(t.id).map(shapeM) };
}
export function customerSend(db, user, ref, raw) {
  const t = mine(db, user, ref); if (!t) return { error: 'Ticket not found.', status: 404 };
  const body = clean(raw); if (!body) return { error: 'Type a message.', status: 400 };
  if (db.prepare("SELECT COUNT(*) FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE t.customer_id=? AND m.sender_role='customer' AND m.created_at>?").pluck().get(user.id, new Date(Date.now() - 600_000).toISOString()) >= BURST)
    return { error: 'You are sending messages too quickly. Please wait a few minutes.', status: 429 };
  addMsg(db, t.id, 'customer', user.id, body);
  if (t.status !== 'open') db.prepare("UPDATE support_tickets SET status='open' WHERE id=?").run(t.id);      // a reply reopens a closed ticket
  notifyAdmins(db, `Reply on ${code(t.id)}`, body.slice(0, 140), null, `sup:c:${t.id}:${Date.now()}`);
  return getMine(db, user, t.id + 1000);
}

// ---------- "Get help" on one order: its live facts first (C), then a short report with items and a photo (B) ----------
// Same rules as the rest of support: the customer cannot cancel or refund; the report goes to the team, who decide.
export const ITEM_PROBLEMS = { missing: 'Item missing', wrong: 'Wrong item', cold: 'Food was cold', spilled: 'Spilled or leaked', quality: 'Bad taste or quality', quantity: 'Less quantity than expected' };
export const OTHER_PROBLEMS = { payment: 'Payment or refund problem', late: 'Delivered very late', other: 'Something else' };
const REPORT_DAYS = 3;                                               // food problems can be reported up to 3 days after delivery
const kmBetween = (a, b) => { const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
export function orderHelp(db, user, ref, now = Date.now()) {
  const o = db.prepare('SELECT o.*, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.order_code=? AND o.customer_id=?').get(String(ref || '').trim().toUpperCase(), user.id);
  if (!o) return { error: 'Order not found.', status: 404 };
  const items = db.prepare('SELECT id, qty, name FROM order_items WHERE order_id=? ORDER BY id').all(o.id);
  const p = db.prepare('SELECT status, amount_paise, updated_at FROM payments WHERE order_id=? ORDER BY id DESC LIMIT 1').get(o.id);
  const rf = db.prepare('SELECT status, amount_paise FROM refunds WHERE order_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(o.id);
  const deliveredAt = db.prepare("SELECT created_at FROM order_events WHERE order_id=? AND event_type='DELIVERED' ORDER BY id DESC LIMIT 1").pluck().get(o.id) || null;
  const inProgress = ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status);
  let trip = null;
  if (o.status === 'PICKED_UP' && o.rider_id) { const l = db.prepare('SELECT lat, lng, received_at FROM rider_locations WHERE rider_id=?').get(o.rider_id), f = freshness(l, now);
    trip = { state: f.state, km: l && o.dest_lat != null && ['live', 'stale'].includes(f.state) ? Math.round(kmBetween(l, { lat: o.dest_lat, lng: o.dest_lng }) * 1.3 * 10) / 10 : null }; }
  const left = o.eta_at && inProgress ? Math.round((Date.parse(o.eta_at) - now) / 60_000) : null;
  const t = db.prepare("SELECT id, status FROM support_tickets WHERE customer_id=? AND order_code=? AND status<>'closed' ORDER BY id DESC LIMIT 1").get(user.id, o.order_code);
  const recent = deliveredAt && now - Date.parse(deliveredAt) < REPORT_DAYS * 864e5;
  return { order: { code: o.order_code, status: o.status, status_text: STATUS[o.status] || o.status.toLowerCase(), restaurant: o.restaurant, total_paise: o.total_paise, placed_at: o.created_at, delivered_at: deliveredAt },
    in_progress: inProgress, eta_min: left, late_min: left != null && left < 0 ? -left : 0, trip, items,
    payment: p ? { status: p.status, amount_paise: p.amount_paise, at: p.updated_at } : null, refund: rf ? { status: rf.status, amount_paise: rf.amount_paise } : null,
    open_ticket: t ? { code: code(t.id), status: t.status } : null,
    can: { items: o.status === 'DELIVERED' && !!recent, payment: true, late: o.status === 'DELIVERED' && !!recent, other: FINISHED.includes(o.status) } };
}
export function reportIssue(db, user, b = {}) {
  const h = orderHelp(db, user, b.order_code); if (h.error) return h;
  const prob = String(b.problem || ''), isItem = prob in ITEM_PROBLEMS, label = ITEM_PROBLEMS[prob] || OTHER_PROBLEMS[prob];
  if (!label) return { error: 'Choose what went wrong.', status: 400 };
  const allowed = isItem ? h.can.items : h.can[prob];
  if (!allowed) return { error: h.in_progress ? 'This order is still on its way. You can report a problem once it is delivered.' : 'This problem can no longer be reported for this order. Please ask the help assistant.', status: 409, code: 'NOT_REPORTABLE' };
  const ids = Array.isArray(b.items) ? [...new Set(b.items.map(Number))] : [];
  const chosen = h.items.filter((i) => ids.includes(i.id));
  if (isItem && (!chosen.length || chosen.length !== ids.length)) return { error: 'Choose the items that had the problem.', status: 400 };
  const note = clean(b.note, 500);
  if (prob === 'other' && note.length < 3) return { error: 'Tell us a little about the problem.', status: 400 };
  let image = null;
  if (b.photo) image = saveUpload(b.photo, { scope: 'private', maxBytes: 3_000_000 });
  const body = clean(`${label}${chosen.length ? `: ${chosen.map((i) => `${i.qty}× ${i.name}`).join(', ')}` : ''}${note ? `\nNote: ${note}` : ''}${image ? '\n(photo attached)' : ''}`);
  const topic = prob === 'payment' ? 'Payment or refund' : 'Order issue';
  if (h.open_ticket) {                                              // one conversation per order: add to the open one
    const tid = Number(h.open_ticket.code.slice(4)) - 1000;
    addMsg(db, tid, 'customer', user.id, body, image); db.prepare("UPDATE support_tickets SET status='open' WHERE id=?").run(tid);
    notifyAdmins(db, `Update on ${h.open_ticket.code}`, `${h.order.code}: ${body.slice(0, 120)}`, null, `sup:c:${tid}:${Date.now()}`);
    return { ticket: shapeT(db.prepare('SELECT * FROM support_tickets WHERE id=?').get(tid)), added: true };
  }
  if (db.prepare("SELECT COUNT(*) FROM support_tickets WHERE customer_id=? AND created_at>?").pluck().get(user.id, new Date(Date.now() - 3600_000).toISOString()) >= 5)
    return { error: 'You have opened several tickets in the last hour. Please continue in an existing ticket.', status: 429 };
  const id = db.transaction(() => { const tid = db.prepare("INSERT INTO support_tickets (customer_id,topic,order_code,status) VALUES (?,?,?,'open')").run(user.id, topic, h.order.code).lastInsertRowid;
    addMsg(db, tid, 'customer', user.id, body, image); return tid; })();
  notifyAdmins(db, `New support ticket ${code(id)}`, `${label} · ${h.order.code} (${h.order.restaurant})${chosen.length ? `: ${chosen.map((i) => i.name).join(', ').slice(0, 100)}` : ''}`, null, `sup:new:${id}`);
  return { ticket: shapeT(db.prepare('SELECT * FROM support_tickets WHERE id=?').get(id)) };
}
// support photo: the customer who sent it, or an admin
export function photoFor(db, user, msgId) {
  const m = db.prepare('SELECT m.image_path, t.customer_id FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE m.id=?').get(msgId);
  return m?.image_path && (user.role === 'admin' || (user.role === 'customer' && m.customer_id === user.id)) ? m.image_path : null;
}

// ---------- admin ----------
export function adminList(db, { status } = {}) {
  const st = ['open', 'answered', 'closed'].includes(status) ? status : null;
  const rows = db.prepare(`SELECT t.*, u.name AS customer_name, u.phone AS customer_phone,
      (SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY id DESC LIMIT 1) AS last_body,
      (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id AND m.sender_role='customer' AND m.read_by_admin=0) AS unread
    FROM support_tickets t JOIN users u ON u.id=t.customer_id ${st ? 'WHERE t.status=?' : ''} ORDER BY (t.status='open') DESC, t.updated_at DESC LIMIT 200`).all(...(st ? [st] : []));
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM support_tickets GROUP BY status').all().map((x) => [x.status, x.n]));
  return { tickets: rows.map(shapeT), counts };
}
export function adminGet(db, id) {
  const t = db.prepare('SELECT t.*, u.name AS customer_name, u.phone AS customer_phone FROM support_tickets t JOIN users u ON u.id=t.customer_id WHERE t.id=?').get(id);
  if (!t) return { error: 'Ticket not found.', status: 404 };
  db.prepare("UPDATE support_messages SET read_by_admin=1 WHERE ticket_id=? AND sender_role='customer'").run(t.id);
  const order = t.order_code ? db.prepare('SELECT o.order_code, o.status, o.total_paise, o.created_at, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.order_code=?').get(t.order_code) : null;
  return { ticket: shapeT(t), order, messages: db.prepare('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY id').all(t.id).map(shapeM) };
}
export function adminReply(db, admin, id, raw, closeAfter = false) {
  const t = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(id); if (!t) return { error: 'Ticket not found.', status: 404 };
  const body = clean(raw); if (!body) return { error: 'Type a reply.', status: 400 };
  addMsg(db, t.id, 'admin', admin.id, body);
  db.prepare('UPDATE support_tickets SET status=? WHERE id=?').run(closeAfter ? 'closed' : 'answered', t.id);
  notify(db, t.customer_id, 'transactional', `Pakka Local support replied (${code(t.id)})`, body.slice(0, 160), `/user/#/support/${code(t.id)}`, null, `sup:a:${t.id}:${Date.now()}`, 'support');
  return adminGet(db, t.id);
}
export function adminStatus(db, id, status) {
  if (!['open', 'answered', 'closed'].includes(status)) return { error: 'Unknown status.', status: 400 };
  const c = db.prepare('UPDATE support_tickets SET status=?, updated_at=? WHERE id=?').run(status, iso(), id).changes;
  return c ? adminGet(db, id) : { error: 'Ticket not found.', status: 404 };
}

// ---------- help assistant (rule-based, answers from the customer's real data) ----------
const minsTo = (iso2) => Math.round((Date.parse(iso2) - Date.now()) / 60_000);
// one sentence about where an order is and when it will arrive
export function orderLine(o) {
  const left = o.eta_at ? minsTo(o.eta_at) : null, when = o.eta_at ? `around ${t12(o.eta_at)}` : '';
  const late = left != null && left < 0;
  const stage = { PLACED: `has been sent to ${o.restaurant}; restaurants usually accept within a few minutes`, ACCEPTED: `was accepted by ${o.restaurant} and is about to be cooked`,
    PREPARING: `is being prepared at ${o.restaurant}`, READY: `is packed at ${o.restaurant} and a delivery partner is picking it up`, PICKED_UP: 'is on the way to you with the delivery partner' }[o.status] || (STATUS[o.status] || '');
  const time = late ? `Sorry, it’s running late. It should reach you in about ${{ PLACED: 30, ACCEPTED: 25, PREPARING: 20, READY: 15, PICKED_UP: 10 }[o.status] || 15} minutes.`
    : left != null ? `Expected delivery ${when} (about ${Math.max(1, left)} min).` : '';
  return `Your order ${o.order_code} ${stage}. ${time}`.trim();
}
// Returns { reply, actions: [{ label, path } | { label, ask }], handoff? }. Never invents order details.
const has = (q, ...w) => w.some((x) => q.includes(x));
const CARE = 'care@pakkalocal.online';
// ---------- smarter answers (all on our own server: no outside AI service, no cost, nothing leaves Pakka Local) ----------
// Spelling mistakes: a word one letter off a known word (or two letters off, for long words) is read as that word.
const VOCAB = ('where order orders status track tracking delivery delivered deliver refund refunds payment payments deducted debited cancel cancelled ' +
  'coupon coupons discount offer offers address location charges charge restaurant restaurants timing timings opening closed missing quantity ' +
  'invoice receipt account install schedule feedback rider partner arrived received expensive minimum vegetarian complaint customer support ' +
  'biryani chicken mutton paneer dosa idli noodles fried rice pizza burger shawarma momos curry thali meals parotta chapati roti naan juice ' +
  'shake lassi coffee dessert sweets cheapest cheap price available suggest recommend hungry spicy starter starters lunch dinner breakfast').split(' ');
const dist = (a, b) => { if (Math.abs(a.length - b.length) > 2) return 9; const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
  return d[a.length][b.length]; };
// ordinary words that are already right (so "there" is never read as "where")
const KEEP = new Set('there these those which while about would could should after before still again other their money today taste tasty items small large extra quick hello thanks thank plate piece pieces place water sweet spice change number phone email login verify issue problem wrong error delay early hours store sorry happy every never always third first second'.split(' '));
const fix = (w, vocab) => { if (w.length < 5 || KEEP.has(w) || vocab.includes(w)) return w;
  let best = w, bd = (w.length >= 7 ? 2 : 1) + 1; for (const v of vocab) { const k = dist(w, v); if (k < bd) { best = v; bd = k; } } return best; };
const FOOD = new Set(VOCAB.slice(VOCAB.indexOf('biryani'), VOCAB.indexOf('cheapest')));
// common words in restaurant names that say nothing about which restaurant is meant
const GENERIC_NAME = new Set(['restaurant', 'restaurants', 'family', 'kitchen', 'hotel', 'food', 'foods', 'cafe', 'fast', 'center', 'centre', 'corner', 'point', 'house', 'mess', 'dhaba', 'bhavan', 'grand', 'spicy', 'spice', 'tiffin', 'tiffins', 'court', 'express', 'junction', 'king', 'kings', 'palace', 'treat', 'zone', 'street', 'world', 'land', 'home', 'style', 'special', 'original', 'veg', 'nonveg', 'tasty', 'delight', 'delights', 'paradise', 'mandi', 'meals', 'bakery', 'bakers', 'sweets', 'juice', 'juices', 'shop', 'stall', 'cart', 'order', 'later', 'today', 'evening', 'night', 'morning', 'deliver', 'delivered', 'delivery']);
// words about the service, never dish names: a question with only these is not a menu search
const SERVICE = new Set('charge charges charged extra fee fees cost costs rain rains raining rainy weather late night midnight early morning evening time timing timings hours delivery deliver delivered delivering deliveries refund refunds refunded payment payments pay paid paying money deducted cancel cancelled cancellation order orders ordered otp login address location coupon coupons discount offer offers tip tips rider agent partner minimum distance surge wait waiting slow fast quick schedule scheduled later tomorrow support help problem issue complaint wrong missing'.split(' '));
const STOP = new Set('thing things eat eating something anything cheapest lowest budget the a an is are am i me my you your we our to of in on at for and or with from have has had do does did can could will would want need please pls plz any some what which who how much many there this that it its get give show tell about know like order food item items dish dishes today now near hai hain kya ka ki ke me mujhe chahiye price cost rate available menu cheap cheapest under below best suggest recommend hungry eat good tasty rs rupees veg nonveg non only also'.split(' '));
const TASTE_SKIP = new Set('tonight dinner lunch breakfast snack snacks friend friends coming over party hostel room want wanna feel feeling like craving crave mood suggest'.split(' '));
const dietOf = (q) => (/\bnon ?veg\b/.test(q) ? 'nonveg' : /\bveg\b|vegetarian/.test(q) ? 'veg' : /\begg\b/.test(q) ? 'egg' : null);
// today's hours come as { open: 'HH:MM', close: 'HH:MM' } or { closed: true }; shown as "11:00 AM – 10:30 PM"
const hm12 = (s) => { const [h, m] = String(s).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const hoursTxt = (t) => (!t ? '' : t.closed ? 'closed today' : t.open && t.close ? `${hm12(t.open)} – ${hm12(t.close)}` : '');
const openTxt = (a) => (a.open ? 'open now' : a.reason === 'outside_hours' && a.next_open_at ? `closed, opens ${t12(a.next_open_at)}` : 'closed right now');
// dishes on the menus customers can order from, matched by the words of the question
// a budget: "under 150", "only 150 rupees", "₹150", "150 rs", "budget 200"
const budgetOf = (q) => Number((q.match(/(?:under|below|less than|within|upto|up to|only|budget(?: is| of)?|have)\s*(?:rs\.?|₹|inr)?\s*(\d{2,4})\b/) || q.match(/(?:₹|rs\.?|inr)\s*(\d{2,4})\b/) || q.match(/\b(\d{2,4})\s*(?:rs\b|rupees?|₹|\/-|bucks)/) || [])[1]) || 0;
// "not biryani", "without onion", "except chicken", "other than rice": dishes with these words are left out
const notOf = (q) => [...q.matchAll(/\b(?:not|no|without|except|excluding|other than|apart from|besides|but not|nothing with)\s+(?:a |an |any |the )?([a-z]{3,})/g)].map((x) => x[1]).filter((w) => !['too', 'very', 'more', 'much', 'sure', 'yet', 'available', 'open'].includes(w));
// words that describe a taste rather than a dish name
const TASTE = { spicy: ['spicy', 'chilli', 'chili', 'pepper', 'schezwan', 'szechuan', 'mirchi', '65', 'hot', 'kaju', 'ghee'], sweet: ['sweet', 'dessert', 'chocolate', 'brownie', 'cake', 'ice', 'kulfi', 'jamun', 'halwa', 'shake', 'waffle', 'pastry'] };
function menuSearch(db, q, words) {
  const max = budgetOf(q), diet = dietOf(q), not = notOf(q);
  const rows = db.prepare(`SELECT f.id, f.name, f.diet, f.image_path AS img, f.no_photo, f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) AS price, r.id AS rid, r.name AS rest
    FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.deleted=0 AND f.available=1 AND r.approved=1 AND r.admin_visible=1`).all();
  let want = words.filter((w) => w.length >= 3 && !STOP.has(w) && !SERVICE.has(w) && !/^\d+$/.test(w) && !not.includes(w) && !TASTE_SKIP.has(w));
  const taste = want.find((w) => TASTE[w]); if (taste) want = want.filter((w) => w !== taste);
  // a search word must start a word of the dish name ("late" does not find "chocolate"); long words may drop a last letter (biryanis -> biryani)
  const starts = (dw, w) => { const st = w.length > 4 ? w.slice(0, -1) : w; return dw.some((d) => d.startsWith(st)); };
  const base = rows.map((x) => ({ ...x, dw: x.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean) }))
    .filter((x) => !not.some((w) => starts(x.dw, w)) && (!max || x.price <= max * 100) && (!diet || x.diet === diet || (diet === 'veg' && x.diet == null && !/chicken|mutton|egg|fish|prawn|keema/i.test(x.name))))
    .filter((x) => !taste || TASTE[taste].some((w) => x.dw.includes(w) || starts(x.dw, w)));
  let hits = base.map((x) => ({ ...x, score: want.filter((w) => starts(x.dw, w)).length + (taste ? 1 : 0) })).filter((x) => (want.length ? x.score > (taste ? 1 : 0) : true));
  // "veg under 150 tonight": words like "tonight" or "dinner" are not in dish names; the budget and veg/non-veg still pick dishes
  if (!hits.length && want.length && (max || diet || taste)) { want = []; hits = base.map((x) => ({ ...x, score: taste ? 1 : 0 })); }
  if (!hits.length) return null;
  if (want.length > 1 && hits.some((x) => x.score === want.length)) hits = hits.filter((x) => x.score === want.length);   // "chicken biryani": the biryanis, not every chicken dish
  const cheap = !!max || /cheap|lowest|low price|budget|under|below|less than/.test(q);
  const open = new Map(); const op = (rid) => { if (!open.has(rid)) open.set(rid, availability(db, rid)); return open.get(rid); };
  hits.sort((a, b) => (b.score - a.score) || ((op(b.rid).open ? 1 : 0) - (op(a.rid).open ? 1 : 0)) || (cheap ? a.price - b.price : 0) || a.name.localeCompare(b.name));
  return { hits: hits.slice(0, 5), total: hits.length, op, want, cheap, max, diet, taste, not };
}
// most ordered dishes in the last 30 days from kitchens that are open now
function popular(db) {
  return db.prepare(`SELECT f.id, f.name, f.diet, f.image_path AS img, f.no_photo, f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) AS price, r.id AS rid, r.name AS rest, SUM(i.qty) AS n
    FROM order_items i JOIN orders o ON o.id=i.order_id JOIN food_items f ON f.id=i.food_item_id JOIN restaurants r ON r.id=f.restaurant_id
    WHERE o.status='DELIVERED' AND o.created_at > ? AND f.deleted=0 AND f.available=1 AND r.approved=1 AND r.admin_visible=1 GROUP BY f.id ORDER BY n DESC LIMIT 12`).all(new Date(Date.now() - 30 * 864e5).toISOString())
    .filter((x) => availability(db, x.rid).open).slice(0, 4);
}
// dish cards under a reply: photo, veg mark, price, kitchen and an Add button (only dishes on a menu customers can order from)
export const cards = (db, list) => { const open = new Map(); const op = (rid) => { if (!open.has(rid)) open.set(rid, availability(db, rid).open); return open.get(rid); };
  return list.slice(0, 6).map((x) => ({ id: x.id, name: x.name, price: x.price, diet: x.diet || null, img: x.img || null, no_photo: !!x.no_photo, rid: x.rid, rest: x.rest, open: !!op(x.rid) })); };
// "my usual": the set of dishes this customer has had delivered most often (ties: the latest), at today's menu
export function usualOrder(db, uid) {
  const list = db.prepare("SELECT o.id, o.order_code, o.restaurant_id AS rid, o.total_paise, r.name AS rest FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? AND o.status='DELIVERED' ORDER BY o.id DESC LIMIT 20").all(uid);
  if (!list.length) return null;
  const seen = new Map();
  for (const o of list) { const items = db.prepare('SELECT qty, name FROM order_items WHERE order_id=? ORDER BY name').all(o.id); const k = `${o.rid}|${items.map((i) => `${i.qty}x${i.name}`).join(',')}`;
    const g = seen.get(k) || { ...o, items, n: 0 }; g.n++; seen.set(k, g); }
  const best = [...seen.values()].sort((a, b) => b.n - a.n || b.id - a.id)[0];
  return { ...best, open: availability(db, best.rid) };
}
const restActs = (list) => [...new Map(list.map((x) => [x.rid, { label: `Open ${x.rest}`, path: `/r/${x.rid}` }])).values()].slice(0, 3);

export function assistant(db, user, raw) {
  const text = String(raw ?? '').trim();
  if (text === '__start__') { const g = ruleAnswer(db, user, raw);
    if (!/order .* (has been sent|was accepted|is being prepared|is packed|is on the way)/.test(g.reply) && usualOrder(db, user.id)) g.actions = [{ label: 'Order my usual', ask: 'Order my usual' }, { label: 'Suggest something', ask: 'Suggest something to eat' }, ...(g.actions || [])].slice(0, 5);
    return g; }
  const safe = safetyAnswer(text); if (safe) { const { kind, ...s } = safe; return s; }
  const low = text.toLowerCase();
  const rests = db.prepare('SELECT id, name FROM restaurants WHERE approved=1 AND admin_visible=1').all();
  const vocab = VOCAB.concat(...rests.map((r) => r.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4)));
  const words = low.replace(/[^a-z0-9₹ ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => fix(w, vocab));
  const q = ` ${words.join(' ')} `;
  // 1. a specific order code in the message
  const code = (text.match(/\bPL\d{8}[A-Z0-9]{6}\b/i) || [])[0];
  if (code) {
    const o = db.prepare('SELECT o.*, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.order_code=? AND o.customer_id=?').get(code.toUpperCase(), user.id);
    if (!o) return { reply: `I can’t find order ${code.toUpperCase()} on your account. Check the code in My orders.`, actions: [{ label: 'My orders', path: '/orders' }] };
    const rf = db.prepare('SELECT status, amount_paise FROM refunds WHERE order_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(o.id);
    const done = !['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status);
    return { reply: done ? `Order ${o.order_code} from ${o.restaurant} (${rs(o.total_paise)}) is ${STATUS[o.status] || o.status.toLowerCase()}.${rf ? ` Its refund of ${rs(rf.amount_paise)} is ${String(rf.status).toLowerCase().replace(/_/g, ' ')}.` : ''}` : orderLine(o),
      actions: [{ label: done ? 'Open order' : 'Track live on the map', path: `/orders/${o.order_code}` }], order: o.order_code };
  }
  // 1b. "what is my name / number": from this customer's own account (answered here, never sent to the AI)
  if (/\b(what('?s| is| s)|tell me|say|whats) my (name|number|mobile|phone)|\bwho am i\b|\bmy name\s*\?|\bdo you know my name\b|\bmera naam\b|\bna peru\b/.test(q) && !/\bchange\b|\bupdate\b|\bedit\b/.test(q)) {
    const u = db.prepare('SELECT name, phone FROM users WHERE id=?').get(user.id) || {}, nm = String(u.name || '').trim(), last4 = String(u.phone || '').replace(/\D/g, '').slice(-4);
    if (/number|mobile|phone/.test(q)) return { reply: last4 ? `Your Pakka Local account uses the mobile number ending in ${last4}. To change it, email ${CARE} from any address with your current number.` : 'I can’t see a mobile number on your account.', actions: [{ label: 'Open account', path: '/me' }] };
    return { reply: nm ? `Your name on Pakka Local is ${nm}. You can change it in Account.` : 'You haven’t added a name yet. Add it in Account so restaurants and delivery partners know who the order is for.', actions: [{ label: 'Open account', path: '/me' }] };
  }
  // 1c. "order my usual", "repeat my last order": the dishes go straight into the cart (today's prices, checked again in the cart)
  if (/\b(my usual|usual order|the usual|order (it |that |the same )?again|repeat (my |the )?(last )?order|reorder|re order|same order|same as last time|last order again)\b/.test(q + low)) {
    const u = usualOrder(db, user.id);
    if (!u) return { reply: 'You don’t have a delivered order yet, so there’s no usual to repeat. Tell me what you feel like eating and I’ll find it.', actions: [{ label: 'Suggest something', ask: 'Suggest something to eat' }] };
    const what = u.items.map((i) => `${i.qty}× ${i.name}`).join(', ');
    if (!u.open.open) return { reply: `Your usual is ${what} from ${u.rest}. ${u.rest} is ${openTxt(u.open)}, so it can’t be ordered right now.`, actions: [{ label: `Open ${u.rest}`, path: `/r/${u.rid}` }, { label: 'Something else', ask: 'Suggest something to eat' }] };
    return { reply: `Your usual${u.n > 1 ? ` (ordered ${u.n} times)` : ''}: ${what} from ${u.rest}. Tap below to put it in your cart; the cart shows today’s prices and the delivery charge before you pay.`,
      actions: [{ label: 'Add my usual to cart', reorder: u.order_code, rid: u.rid }, { label: 'Something else', ask: 'Suggest something to eat' }] };
  }
  // 2. my past orders / spending
  if (/\b(last|previous|past|recent) order|what did i order|order history|my orders\b|how much (did )?i (spent|spend|paid)|total spent/.test(q)) {
    const list = db.prepare("SELECT o.order_code, o.status, o.total_paise, o.created_at, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? AND o.status NOT IN ('EXPIRED','PAYMENT_PENDING','PAYMENT_FAILED') ORDER BY o.id DESC").all(user.id);
    if (!list.length) { const t = lastAttempt(db, user.id);
      return t ? { reply: `You have no completed orders yet. Your last try, ${t.order_code} from ${t.restaurant} (${rs(t.total_paise)}), was not placed because the payment was not completed.`, actions: [{ label: 'Open it', path: `/orders/${t.order_code}` }, { label: 'Browse restaurants', path: '/home' }] }
        : { reply: 'You haven’t ordered yet. Pick a restaurant on Home to place your first order.', actions: [{ label: 'Browse restaurants', path: '/home' }] }; }
    const last = list[0], items = db.prepare('SELECT qty, name FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.order_code=?').all(last.order_code).map((i) => `${i.qty}× ${i.name}`).join(', ');
    const spent = list.filter((o) => o.status === 'DELIVERED').reduce((a, o) => a + o.total_paise, 0);
    return { reply: `Your last order was ${last.order_code} from ${last.restaurant}: ${items} (${rs(last.total_paise)}), ${STATUS[last.status] || last.status.toLowerCase()}. You have ${list.length} order${list.length > 1 ? 's' : ''} in all${spent ? `, ${rs(spent)} on delivered orders` : ''}.`,
      actions: [{ label: 'Open last order', path: `/orders/${last.order_code}` }, { label: 'All my orders', path: '/orders' }] };
  }
  // 3. is <restaurant> open / its timings
  // only a distinctive word of the name counts ("Prince", not "Fast", "Food" or "Center"), and the question must be about opening times
  const rest = rests.find((r) => r.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_NAME.has(w) && !FOOD.has(w)).some((w) => q.includes(` ${w} `)));
  if (rest && /\b(open|opens|opened|close|closes|closed|timings?|hours|working)\b/.test(q) && !/order (is|was)|my order/.test(q)) {
    const a = availability(db, rest.id), h = hoursTxt(a.today);
    return { reply: `${rest.name} is ${openTxt(a)}.${h ? ` Today’s hours: ${h}.` : ''}`, actions: [{ label: `Open ${rest.name}`, path: `/r/${rest.id}` }] };
  }
  // 4. "money deducted": what actually happened to the latest payment
  if (/deducted|debited|money cut|amount cut|paisa cut|paid but|payment (failed|pending|issue|problem)|charged twice|double payment/.test(q)) {
    const o = db.prepare("SELECT o.order_code, o.status, o.total_paise, r.name AS restaurant, p.status AS pay FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN payments p ON p.order_id=o.id WHERE o.customer_id=? ORDER BY o.id DESC LIMIT 1").get(user.id);
    if (o && o.pay === 'SUCCESS') return { reply: `Your latest payment of ${rs(o.total_paise)} for order ${o.order_code} (${o.restaurant}) went through, and the order is ${STATUS[o.status] || o.status.toLowerCase()}. If a different payment was taken, tap “Not solved” and share the UPI transaction ID.`, actions: [{ label: 'Open order', path: `/orders/${o.order_code}` }], handoff: 'Payment or refund' };
    if (o) return { reply: `We did not receive the payment for your latest order ${o.order_code} (${rs(o.total_paise)}), so it was not placed. If money left your account, the bank returns it automatically, usually within 5–7 working days. Not back by then? Tap “Not solved” and share the UPI transaction ID.`, actions: [{ label: 'My orders', path: '/orders' }], handoff: 'Payment or refund' };
  }
  // 4a. "why Pakka Local / why not another app": what we offer, in plain facts (other apps are not named or compared)
  if (/swiggy|zomato|uber ?eats|magicpin|other (food )?apps?|why (should|would) i (use|choose|trust|order|pick)|why pakka|what makes (you|pakka)|is pakka local (safe|good|genuine|real|legit|trusted)|can i trust/.test(q)) {
    const a = serviceArea(db);
    return { reply: `Pakka Local is a local service made for PGs, hostels and colleges${a ? ` (we deliver within ${a.km} km of ${a.name})` : ''}:\n• Food from nearby kitchens, at the prices shown on the menu\n• No platform fee, packaging charge or convenience fee: the bill shows food + delivery, before you pay\n• Secure online payment; if a restaurant can’t take your order, the full amount is refunded\n• Live tracking of your delivery partner, and help right here in the app`, actions: [{ label: 'See restaurants', path: '/home' }] };
  }
  // 4b. which kitchens are open late tonight (from today's hours)
  if (/late night|midnight|open late|open till late|night snack|after (10|11)|till (11|12)|late dinner/.test(q)) {
    const list = rests.map((r) => ({ ...r, a: availability(db, r.id) })).filter((r) => r.a.open && r.a.today?.close)
      .sort((x, y) => (y.a.today.close < '05:00' ? '24' + y.a.today.close : y.a.today.close).localeCompare(x.a.today.close < '05:00' ? '24' + x.a.today.close : x.a.today.close));
    if (!list.length) return { reply: 'No kitchen is open right now. Home shows when each one opens again.', actions: [{ label: 'See restaurants', path: '/home' }] };
    return { reply: `Open now, latest closing first:\n${list.slice(0, 5).map((r) => `• ${r.name} — till ${hm12(r.a.today.close)}`).join('\n')}`, actions: restActs(list.slice(0, 3).map((r) => ({ rid: r.id, rest: r.name }))) };
  }
  // 4c. "do you deliver to <place>": a place on our list, or one of its words in a listed address
  if (/deliver (to|in|at)|delivery (to|in|at)|do you (come|deliver)|serviceable/.test(q)) {
    const ws = words.filter((w) => w.length >= 5 && !STOP.has(w) && !SERVICE.has(w) && !['deliver', 'delivery', 'serviceable'].includes(w));
    const hit = ws.length ? db.prepare('SELECT name, area, address FROM delivery_locations WHERE active=1').all().find((l) => ws.some((w) => `${l.name} ${l.area || ''} ${l.address}`.toLowerCase().includes(w))) : null;
    if (hit) return { reply: `Yes, ${hit.name}${hit.area ? ` (${hit.area})` : ''} is on our delivery list. Pick it in the cart; the cart shows the exact delivery charge before you pay.`, actions: [{ label: 'Open cart', path: '/cart' }] };
  }
  // 5. food questions: "do you have biryani", "veg items under 150", "price of chicken 65", "suggest something"
  const foodAsk = /price|cost|rate|how much is|do you have|available|menu|cheap|under ₹?\d|below ₹?\d|suggest|recommend|hungry|what (should|can) i (eat|order|get)|best|famous|special|craving/.test(q) || (!!budgetOf(q) && /order|eat|get|buy|food|dish|something/.test(q));
  const ruled = ruleAnswer(db, user, ` ${q} `);
  const foodWord = words.some((w) => FOOD.has(w)) || /price|cost|how much is|do you have|menu|cheap|under ₹?\d|below ₹?\d/.test(q) || (foodAsk && (!!budgetOf(q) || !!dietOf(q)));
  if (!ruled.fallback && ruled.handoff !== 'Other' && !foodWord) return { ...ruled, faq: true };
  if (foodAsk || ruled.handoff === 'Other') {
    const m = menuSearch(db, q, words);
    if (m && (m.want.length || m.cheap || m.max || m.diet || m.taste)) {
      const lines = m.hits.map((x) => `• ${x.name} — ${rs(x.price)} at ${x.rest} (${openTxt(m.op(x.rid))})`).join('\n');
      const what = [m.diet === 'veg' ? 'veg' : m.diet === 'nonveg' ? 'non-veg' : m.diet === 'egg' ? 'egg' : '', m.taste || '', m.not.length ? `without ${m.not.join(', ')}` : '', m.max ? `up to ${rs(m.max * 100)}` : ''].filter(Boolean).join(', ');
      return { reply: `${m.total > 5 ? `I found ${m.total} dishes${what ? ` (${what})` : ''}. Here are the best matches:` : `Here’s what I found${what ? ` (${what})` : ''}:`}\n${lines}\nPrices are menu prices; delivery is added in the cart.`, actions: restActs(m.hits), dishes: cards(db, m.hits) };
    }
    if (/suggest|recommend|hungry|what (should|can) i eat|best|famous|special/.test(q)) {
      const top = popular(db);
      if (top.length) return { reply: `Popular right now:\n${top.map((x) => `• ${x.name} — ${rs(x.price)} at ${x.rest}`).join('\n')}`, actions: restActs(top), dishes: cards(db, top) };
      return { reply: 'Have a look at Home: it shows the kitchens open right now and their best dishes.', actions: [{ label: 'See restaurants', path: '/home' }] };
    }
    if (m === null && (foodAsk ? words.some((w) => w.length >= 3 && !STOP.has(w) && !SERVICE.has(w) && !/^\d+$/.test(w)) : words.some((w) => FOOD.has(w)))) return { reply: 'I couldn’t find that dish on any menu open for orders right now. Try another name (for example “biryani” or “paneer”), or browse the restaurants.', actions: [{ label: 'Search dishes', path: '/search' }] };
  }
  return ruled.fallback ? ruled : { ...ruled, faq: true };      // faq: a general keyword answer, not one built from this customer's data
}

// The built-in answer first; when it has nothing (or the customer is in a conversation it can't follow), the free AI model
// answers from the facts below. Without AI_API_KEY, or if the service fails, the built-in answer is returned unchanged.
// safety first: never a menu, an order card, a friendly tone or the AI for these (kind 'unsafe' in the chatbot report)
const safetyAnswer = (raw) => { const u = unsafe(raw); return u ? { ...SAFETY[u], actions: SAFETY[u].actions.map((a) => ({ ...a })), safety: true, kind: 'unsafe' } : null; };
export async function assistantSmart(db, user, raw, history) { const s = safetyAnswer(raw); if (s) return s; return withTone(db, withTrack(db, user, await smartPlain(db, user, raw, history))); }
// a reply about an order in progress carries a small live card (step, expected time, Track button)
function withTrack(db, user, a) {
  if (!a || a.track) return a;
  const o = db.prepare("SELECT o.order_code, o.status, o.eta_at, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? AND o.status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP') ORDER BY o.id DESC").all(user.id)
    .find((x) => a.order === x.order_code || String(a.reply || '').includes(x.order_code));
  return o ? { ...a, track: { code: o.order_code, status: o.status, eta_at: o.eta_at, restaurant: o.restaurant, late: !!o.eta_at && Date.parse(o.eta_at) < Date.now() } } : a;
}
// how a question was answered, for the chatbot report: data (from their orders), faq, food (dish cards), ai, none, off
const kindOf = (a) => (a.kind ? a.kind : a.dishes?.length ? 'food' : a.fallback ? 'none' : a.faq ? 'faq' : 'data');
async function smartPlain(db, user, raw, history) {
  const r0 = await smartInner(db, user, raw, history); const { kind, ...r } = r0; return { ...r, kind: kindOf(r0) };
}
async function smartInner(db, user, raw, history) {
  if (offTask(raw)) return { kind: 'off', reply: OFF_TOPIC, actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Refund status', ask: 'Refund status' }, { label: 'What’s on the menu?', ask: 'Suggest something to eat' }] };      // poems, code, homework, tricks: never
  const base = assistant(db, user, raw);
  // a longer question that only matched a general keyword answer ("hostel" in a question about a party order) goes to the AI,
  // with that answer as a hint; short questions and answers from the customer's own orders stay with the built-in answers
  const longFaq = !!base.faq && String(raw ?? '').trim().split(/\s+/).length >= 10;
  if ((!base.fallback && !longFaq) || !aiEnabled()) { const { fallback, faq, ...r } = base; return { ...r, kind: kindOf(base) }; }
  const hist = (Array.isArray(history) ? history : []).filter((h) => h && typeof h.body === 'string' && ['me', 'bot'].includes(h.from)).slice(-6).map((h) => ({ from: h.from, body: h.body.slice(0, 500) }));
  const { fallback, faq, ...r } = base;
  // off-topic questions never reach the AI
  const names = db.prepare("SELECT name FROM restaurants WHERE approved=1 AND admin_visible=1 UNION SELECT name FROM food_items WHERE deleted=0 AND available=1").pluck().all()
    .flatMap((n) => n.toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length >= 4);
  if (!onTopic(raw, hist, names)) return longFaq ? { ...r, kind: 'faq' } : { kind: 'off', reply: OFF_TOPIC, actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Refund status', ask: 'Refund status' }, { label: 'What’s on the menu?', ask: 'Suggest something to eat' }] };
  const hint = longFaq ? `
Built-in help text for a similar question (use it only where it answers what the customer actually asked): ${r.reply}` : '';
  const out = await aiAnswer({ uid: user.id, question: String(raw ?? '').slice(0, 300), history: hist, facts: factsFor(db, user, String(raw ?? '')) + hint, tone: toneOf(db) });
  if (out?.off) return longFaq ? { ...r, kind: 'faq' } : { kind: 'off', reply: OFF_TOPIC, actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }] };
  if (typeof out !== 'string') return { ...r, kind: longFaq ? 'faq' : 'none' };
  // dishes the AI talks about get Add buttons too: the menu matches for the question, or the dishes named in the answer
  const q2 = String(raw ?? '').toLowerCase(), m = menuSearch(db, q2, q2.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean));
  let picks = m && m.want.length ? m.hits : [];
  if (!picks.length) { const low = out.toLowerCase(); picks = db.prepare(`SELECT f.id, f.name, f.diet, f.image_path AS img, f.no_photo, f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) AS price, r.id AS rid, r.name AS rest
      FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.deleted=0 AND f.available=1 AND r.approved=1 AND r.admin_visible=1`).all().filter((x) => x.name.length >= 4 && low.includes(x.name.toLowerCase())); }
  const u = /usual|again|repeat|same/.test(out.toLowerCase()) ? usualOrder(db, user.id) : null;
  return { reply: out, actions: [...(u && u.open.open ? [{ label: 'Add my usual to cart', reorder: u.order_code, rid: u.rid }] : []), { label: 'My orders', path: '/orders' }], handoff: 'Other', ai: true, kind: 'ai', ...(picks.length ? { dishes: cards(db, picks) } : {}) };
}
// Facts the model may use: this customer's recent orders and refunds, open kitchens, and dishes matching the question.
// No name, phone number or address.
function factsFor(db, user, raw) {
  const L = [], now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }); L.push(`Time in Hyderabad: ${now}`);
  const orders = db.prepare(`SELECT o.id, o.order_code, o.status, o.total_paise, o.created_at, o.eta_at, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
    WHERE o.customer_id=? AND o.status NOT IN ('EXPIRED') ORDER BY o.id DESC LIMIT 3`).all(user.id);
  if (!orders.length) L.push('Customer orders: none yet.');
  for (const o of orders) { const items = db.prepare('SELECT qty, name FROM order_items WHERE order_id=?').all(o.id).map((i) => `${i.qty}x ${i.name}`).join(', ');
    const rf = db.prepare('SELECT status, amount_paise FROM refunds WHERE order_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(o.id);
    L.push(`Order ${o.order_code}: ${o.restaurant}; ${items}; total ${rs(o.total_paise)}; status: ${STATUS[o.status] || o.status}; placed ${t12(o.created_at)}${o.eta_at && !FINISHED.includes(o.status) ? `; expected around ${t12(o.eta_at)}` : ''}${rf ? `; refund ${rs(rf.amount_paise)} ${String(rf.status).toLowerCase().replace(/_/g, ' ')}` : ''}`); }
  const rests = db.prepare('SELECT id, name, cuisine FROM restaurants WHERE approved=1 AND admin_visible=1 ORDER BY name').all();
  { const ar = serviceArea(db); L.push(ar ? `Delivery area: within ${ar.km} km of ${ar.name}, Hyderabad.` : 'Delivery area: set in the cart (the cart says if an address is outside it).'); }
  L.push('Restaurants: ' + (rests.map((r) => { const a = availability(db, r.id); return `${r.name}${r.cuisine ? ` (${r.cuisine})` : ''}: ${openTxt(a)}${hoursTxt(a.today) ? `, today ${hoursTxt(a.today)}` : ''}`; }).join('; ') || 'none listed'));
  const q = raw.toLowerCase(), words = q.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const m = menuSearch(db, q, words), dishes = m && m.want.length ? m.hits : popular(db);
  if (dishes.length) L.push('Dishes (menu price, delivery extra): ' + dishes.map((x) => `${x.name} ${rs(x.price)} at ${x.rest}`).join('; '));
  const a = serviceArea(db); if (a) L.push(`Delivery area: within ${a.km} km of ${a.name}.`);
  const u = usualOrder(db, user.id); if (u) L.push(`Customer's usual order: ${u.items.map((i) => `${i.qty}x ${i.name}`).join(', ')} from ${u.rest} (${openTxt(u.open)}).`);
  return L.join('\n');
}

// the latest order this customer started, paid or not (an unpaid try is "not placed", not "no orders")
const lastAttempt = (db, uid) => db.prepare('SELECT o.order_code, o.status, o.total_paise, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? ORDER BY o.id DESC LIMIT 1').get(uid);
function ruleAnswer(db, user, raw) {
  const q = ` ${String(raw ?? '').toLowerCase().replace(/[^a-z0-9₹ ]+/g, ' ')} `;
  const orders = db.prepare(`SELECT o.*, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.customer_id=? AND o.status NOT IN ('EXPIRED') ORDER BY o.id DESC LIMIT 5`).all(user.id);
  const active = orders.filter((o) => ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status));
  if (String(raw ?? '').trim() === '__start__') {
    if (active.length) return { reply: `Hi! ${orderLine(active[0])} Anything I can help with?`, actions: [{ label: 'Track live on the map', path: `/orders/${active[0].order_code}` }, { label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Can I cancel?', ask: 'Can I cancel my order?' }, { label: 'Change address', ask: 'Can I change the delivery address?' }] };
    return { reply: `Hi! I’m the Pakka Local help assistant. Ask me anything about your orders, refunds, payments, delivery charges, timings or coupons. You can also email us any time at ${CARE}.`, actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Refund status', ask: 'Refund status' }, { label: 'Payment issue', ask: 'Money deducted but no order' }, { label: 'Missing or wrong item', ask: 'An item is missing or wrong' }, { label: 'Delivery charges', ask: 'How are delivery charges calculated?' }, { label: 'Where do you deliver?', ask: 'Which areas do you deliver to?' }, { label: 'Login / OTP', ask: 'I am not getting the OTP' }, { label: 'Talk to the team', ask: 'I want to talk to customer care' }] };
  }
  // privacy: nobody's phone number is given out here
  if (has(q, ' phone number', ' contact number', ' mobile number', ' whatsapp number', ' number of', ' personal number') && has(q, ' restaurant', ' owner', ' rider', ' partner', ' delivery', ' boy', ' manager', ' chef', ' staff'))
    return { reply: 'We don’t share personal phone numbers. Once a delivery partner is assigned you can call or message them from the order page. For anything about the restaurant or your food, tell me here or tap “Not solved” and our team will contact them for you.', actions: active.length ? [{ label: 'Open my order', path: `/orders/${active[0].order_code}` }] : [] };
  if (has(q, ' earn', ' salary', ' payout', ' paid per', ' get paid', ' income', ' commission') && has(q, ' rider', ' partner', ' delivery', ' boy', ' agent'))
    return { reply: 'Delivery partners are paid by Pakka Local for every delivery; their earnings are private. Want to deliver with us? You can sign up as a delivery partner on the Pakka Rider app.', actions: [{ label: 'Become a delivery partner', path: '/rider/' }] };
  if (has(q, ' cancel')) return { reply: 'Orders can’t be cancelled from the app once they are paid, because the restaurant starts cooking right away. If a restaurant can’t accept it, the full amount is refunded automatically. If something is wrong once it arrives, tell me here and I’ll connect you to our team.', actions: active.length ? [{ label: 'Open my order', path: `/orders/${active[0].order_code}` }] : [] };
  // a complaint about food that already came ("came cold", "arrived very late") is not a "where is my order"
  const recentDone = db.prepare("SELECT o.order_code FROM orders o WHERE o.customer_id=? AND o.status='DELIVERED' AND (SELECT MAX(e.created_at) FROM order_events e WHERE e.order_id=o.id AND e.event_type='DELIVERED') >= ? ORDER BY o.id DESC LIMIT 1").get(user.id, new Date(Date.now() - 3 * 864e5).toISOString());
  if (has(q, ' missing', ' wrong item', ' wrong order', ' spilled', ' leak', ' cold', ' thanda', ' bad food', ' bad taste', ' stale', ' damaged', ' less quantity', ' hair', ' not fresh', ' rude')
    || (!active.length && has(q, ' came late', ' was late', ' very late', ' too late', ' delivered late', ' arrived late', ' late delivery')))
    return recentDone ? { reply: `Sorry about that. Open “Get help” on order ${recentDone.order_code}, pick what went wrong and add a photo if you can; it goes straight to our team with the order details.`, actions: [{ label: 'Get help with this order', path: `/help/${recentDone.order_code}` }] }
      : { reply: `Sorry about that. Tap “Not solved” and I’ll connect you to our team: tell them what went wrong (a photo helps) and they will sort it out with the restaurant. You can also email ${CARE}.`, actions: [], handoff: 'Order issue' };
  if (!has(q, ' refund', ' money back', ' deducted', ' debited') && has(q, ' where ', ' were ', ' wher ', ' track', ' status', ' late', ' delay', ' eta', ' when will', ' how long', ' how much time', ' my order', ' my oder', ' not arrived', ' not received', ' still not', ' not come', ' not yet', ' kab ', ' kidhar', ' kaha ', ' kahan', ' aayega', ' ayega', ' abhi tak', ' arrive', ' reach', ' raledu', ' ekkada', ' enka', ' inka', ' kab tak', ' delivery time')) {
    if (!active.length) {
      const last = orders[0];
      const t = last ? null : lastAttempt(db, user.id);
      return { reply: last ? `You have no order in progress right now. Your last order ${last.order_code} from ${last.restaurant} is ${STATUS[last.status] || last.status.toLowerCase()}.`
        : t ? `You have no order in progress right now. Your last try, ${t.order_code} from ${t.restaurant} (${rs(t.total_paise)}), was not placed because the payment was not completed.` : 'You have no orders yet. Pick a restaurant on Home to place your first order.',
        actions: last ? [{ label: 'Open last order', path: `/orders/${last.order_code}` }] : t ? [{ label: 'Open it', path: `/orders/${t.order_code}` }, { label: 'Browse restaurants', path: '/home' }] : [{ label: 'Browse restaurants', path: '/home' }] };
    }
    const o = active[0];
    return { reply: `${orderLine(o)}${active.length > 1 ? ` (You have ${active.length} orders in progress; this is the latest.)` : ''}`,
      actions: [{ label: 'Track live on the map', path: `/orders/${o.order_code}` }, ...(o.rider_id ? [{ label: 'Message delivery partner', path: `/orders/${o.order_code}` }] : [])], order: o.order_code };
  }
  if (has(q, ' twice', ' double', ' two times', ' 2 times', ' deducted', ' debited', ' paid but', ' payment fail', ' payment pending', ' pending payment', ' failed', ' amount cut', ' paisa cut', ' money cut')) return { reply: `Sorry for the trouble. If money left your account but the order shows “Payment failed” or was not placed, the bank returns it automatically, usually within 5–7 working days. If you were charged twice, or it hasn’t come back by then, tap “Not solved” and share the UPI transaction ID, or email ${CARE}.`, actions: [{ label: 'My orders', path: '/orders' }], handoff: 'Payment' };
  if (has(q, ' refund', ' money back', ' charged', ' wapas', ' return money', ' paise wapas')) {
    const r = db.prepare("SELECT o.order_code, rf.status, rf.amount_paise FROM refunds rf JOIN orders o ON o.id=rf.order_id WHERE o.customer_id=? AND rf.closed_at IS NULL ORDER BY rf.id DESC LIMIT 1").get(user.id);
    return { reply: r ? `Your latest refund (order ${r.order_code}, ${rs(r.amount_paise)}) is ${String(r.status).toLowerCase().replace(/_/g, ' ')}. Refunds go back to the same UPI/payment method, usually within 5–7 working days after it is marked paid.`
      : 'Refunds are started automatically when a restaurant cannot accept your order or Pakka Local cancels it, and go back to the same payment method in 5–7 working days. If money left your account but no order was placed, tap “Not solved” and I’ll connect you to our team.',
      actions: [] };
  }
  if (has(q, ' cancel')) return { reply: 'Orders can’t be cancelled from the app once they are paid, because the restaurant starts cooking right away. If something is wrong once it arrives, tell me here; if I can’t fix it, I’ll connect you to our team, who can refund when needed.', actions: [] };
  if (has(q, ' delivery charge', ' delivery fee', ' charges', ' charge ', ' why so much', ' fee ', ' expensive', ' costly') && !has(q, ' platform', ' packaging', ' packing', ' convenience', ' hidden', ' gst', ' tax')) return { reply: 'Delivery is charged by distance: from the restaurant to your PG, hostel, college or GPS location, so nearer places cost less. Your cart shows the exact charge before you pay, and some restaurants give free delivery above an order amount.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' address', ' location', ' deliver to', ' wrong place') && !has(q, ' do you deliver', ' deliver to my', ' area', ' serviceable', ' how far', ' near me')) return { reply: 'You choose the delivery place in the cart before paying: pick your PG, hostel or college from the list, or use your phone’s location. After an order is placed its delivery point can’t be changed in the app; message the delivery partner from the order page or ask our team.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' coupon', ' offer', ' discount', ' promo')) return { reply: 'Available coupons are shown in your cart under “Offers & coupons”. Tap Apply, and the saving appears in the bill before you pay.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' email', ' mail ', ' customer care', ' customer support', ' helpline', ' human', ' agent', ' real person', ' a person', ' talk to', ' speak to', ' complain', ' complaint', ' team')) return { reply: `You can email us at ${CARE} — we reply as soon as we can. To chat with our team here, tell me the problem first; if I can’t solve it, tap “Not solved” and I’ll open a ticket for you.`, actions: [{ label: 'Email us', path: `mailto:${CARE}` }] };
  if (has(q, ' cod', ' cash', ' upi', ' card', ' gpay', ' google pay', ' phonepe', ' paytm', ' payment method', ' how to pay', ' pay ')) return { reply: 'We accept online payment at checkout (UPI and the other options shown there). Cash on delivery is not available.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' platform fee', ' packaging', ' packing charge', ' gst', ' tax', ' hidden', ' extra charge', ' convenience')) return { reply: 'No platform fee, no packaging charge and no convenience fee. You pay for the food and the delivery charge, and the cart shows every rupee before you pay.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' area', ' areas', ' serviceable', ' service ', ' deliver in', ' deliver to my', ' do you deliver', ' my hostel', ' my pg', ' my college', ' near me', ' how far', ' km ', ' outside')) { const a = serviceArea(db); return { reply: a ? `We deliver within ${a.km} km of ${a.name}: PGs, hostels, colleges and homes nearby. Pick your place or use your phone’s location in the cart; if it’s outside the area the cart tells you before you pay.` : 'Pick your PG, hostel or college, or use your phone’s location in the cart; the cart tells you before you pay if we can deliver there.', actions: [{ label: 'Open cart', path: '/cart' }] }; }
  if (has(q, ' open', ' closed', ' close ', ' timing', ' timings', ' hours', ' late night', ' midnight', ' morning', ' breakfast', ' till when', ' what time')) return { reply: 'Each restaurant shows whether it is open, and its hours, on Home and on its menu. When a kitchen is closed you’ll see when it opens again.', actions: [{ label: 'See restaurants', path: '/home' }] };
  if (has(q, ' minimum', ' min order', ' small order')) return { reply: 'Some restaurants have a minimum order amount; the cart shows it if yours does. Most have none.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' otp', ' login', ' log in', ' signin', ' sign in', ' code not', ' not getting code', ' verification', ' sms')) return { reply: 'We send a 6-digit code by SMS to your mobile number. It can take up to a minute; check the number, then tap Resend after the timer. Still nothing? Email us at ' + CARE + ' with your number.', actions: [] };
  if (has(q, ' delete account', ' remove account', ' change number', ' change phone', ' change mobile', ' change name', ' my name', ' profile', ' account')) return { reply: `You can change your name in Account, and delete your account there too (Account → Delete my account). To change your mobile number, email ${CARE} from any address with your current number, and our team will do it.`, actions: [{ label: 'Open account', path: '/me' }] };
  if (has(q, ' bill', ' invoice', ' receipt', ' breakup', ' break up')) return { reply: 'Open the order in My orders: the bill shows every item, the delivery charge, any coupon and the total you paid.', actions: [{ label: 'My orders', path: '/orders' }] };
  if (/ (hygiene|hygienic|clean|cleanliness|oil|oils|ingredients?|preservatives?|msg|ajinomoto|allergy|allergic|allergies|gluten|peanuts?|nuts) /.test(q)) return { reply: 'Each restaurant on Pakka Local cooks its own food, so we can’t promise details like the oil, ingredients or kitchen set-up they use. If you have an allergy or a request (less oil, no onion…), add a note in the cart before paying and the restaurant sees it. If anything about your food isn’t right, tell me here or tap “Not solved” and our team will take it up with the restaurant.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' veg ', ' vegetarian', ' non veg', ' egg', ' jain', ' allergy', ' allergic', ' spicy', ' less spicy', ' instructions', ' note ')) return { reply: 'Every dish is marked veg, non-veg or egg. For cooking requests (less spicy, no onion…), add a note in the cart before paying and the restaurant sees it.', actions: [{ label: 'Open cart', path: '/cart' }] };
  if (has(q, ' rejected', ' not accepted', ' declined', ' restaurant cancelled', ' order cancelled')) return { reply: 'If a restaurant can’t accept your order, or Pakka Local cancels it, the full amount is refunded automatically to the same payment method within 5–7 working days. You’ll see it on the order page.', actions: [{ label: 'My orders', path: '/orders' }] };
  if (has(q, ' rain', ' weather', ' traffic')) return { reply: 'In heavy rain or traffic deliveries can take a little longer; our partners ride safely. You can follow your order live on the map.', actions: active.length ? [{ label: 'Track my order', path: `/orders/${active[0].order_code}` }] : [] };
  if (has(q, ' tip')) return { reply: 'Tipping isn’t available in the app yet. Delivery partners are paid for every delivery.', actions: [] };
  if (has(q, ' schedule', ' pre order', ' preorder', ' advance', ' book for')) return { reply: 'Scheduling orders for later isn’t available yet — orders are prepared as soon as the restaurant accepts them.', actions: [] };
  if (has(q, ' feedback', ' review', ' rating', ' rate ', ' suggestion')) return { reply: 'Thank you! You can rate a delivered order on its order page. For suggestions, email us at ' + CARE + ' — we read every one.', actions: [{ label: 'My orders', path: '/orders' }] };
  if (has(q, ' install', ' download', ' app ', ' home screen')) return { reply: 'Pakka Local works as an app from your home screen, with notifications.\n• Android: tap Install (or the browser menu ⋮ → Install app).\n• iPhone: in Safari tap ••• (or Share) → Share → Add to Home Screen → Add, then open Pakka Local from the new icon and tap Turn on for notifications.', actions: [{ label: 'Show me how', install: true }] };
  if (has(q, ' thank', ' thanks', ' thx', ' tnx', ' ok ', ' okay', ' bye', ' super', ' great')) return { reply: 'You’re welcome! Enjoy your food. Anything else, just ask.', actions: [] };
  if (has(q, ' rider', ' delivery partner', ' delivery boy', ' call ', ' contact ')) return { reply: active.length ? 'You can message your delivery partner from the order page once one is assigned.' : 'Once a delivery partner is assigned to your order, you can message them from the order page.', actions: active.length ? [{ label: 'Open my order', path: `/orders/${active[0].order_code}` }] : [] };
  if (has(q, ' missing', ' wrong item', ' wrong order', ' spilled', ' leak', ' cold', ' thanda', ' quality', ' bad food', ' bad taste', ' stale', ' damaged', ' less quantity', ' quantity', ' hair', ' not fresh')) return { reply: `Sorry about that. Tap “Not solved” and I’ll connect you to our team: tell them what went wrong (a photo helps) and they will sort it out with the restaurant. You can also email ${CARE}.`, actions: [], handoff: 'Order issue' };
  if (has(q, ' hi ', ' hii', ' hello', ' hey ', ' namaste', ' namaskaram', ' good morning', ' good evening')) return { reply: 'Hi! I can tell you where your order is and explain refunds, payments, delivery charges, timings, coupons and more. Ask me anything.', actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Refund status', ask: 'Refund status' }, { label: 'Payment issue', ask: 'Money deducted but no order' }] };
  return { reply: `I’m not sure about that one. Try a few words like “where is my order”, “refund”, “payment”, “delivery charge” or “timings”. If I still can’t help, tap “Not solved” and I’ll connect you to our team, or email ${CARE}.`, actions: [{ label: 'Where is my order?', ask: 'Where is my order?' }, { label: 'Refund status', ask: 'Refund status' }, { label: 'Payment issue', ask: 'Money deducted but no order' }], handoff: 'Other', fallback: true };
}
