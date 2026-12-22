// Help assistant extras (owner, 16 Dec 2026):
// - every question is logged (text only, phone numbers and e-mails masked; kept 90 days) with how it was answered and whether
//   the customer tapped Solved / Not solved, for the admin "Chatbot report" and a weekly summary to admins (never who asked);
// - the customer hears first when an order runs late (push + the chat greeting), off until an admin turns it on;
// - the support team gets a draft reply for a ticket (AI when it is on, otherwise the built-in answer), to check and edit.
import { getSetting, notify, notifyAdmins } from './core.js';
import { aiDraft } from './aiHelp.js';
import { assistant } from './support.js';

const DAY = 864e5, IST = 5.5 * 3600_000;
const rs = (p) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const KINDS = { data: 'From their orders', faq: 'Built-in answer', food: 'Dishes shown', ai: 'AI answer', none: 'No answer', off: 'Not about Pakka Local', unsafe: 'Unsafe, refused (help numbers given)' };

// ---------- question log ----------
// phone numbers, UPI / bank references, OTPs and e-mail addresses never reach the log
export const mask = (q) => String(q ?? '').replace(/[^\s@]+@[^\s@]+/g, '…').replace(/(?:\+?\d[\s-]?){6,}/g, '… ').replace(/\s+/g, ' ').trim().slice(0, 200);
export function logQuestion(db, user, q, kind) {
  const t = mask(q); if (!t || t === '__start__') return null;
  return Number(db.prepare('INSERT INTO assistant_log (user_id,q,kind) VALUES (?,?,?)').run(user.id, t, KINDS[kind] ? kind : 'none').lastInsertRowid);
}
export function feedback(db, user, id, solved) {
  const c = db.prepare('UPDATE assistant_log SET solved=? WHERE id=? AND user_id=?').run(solved ? 1 : 0, Number(id) || 0, user.id).changes;
  return c ? { ok: true } : { error: 'Not found.', status: 404 };
}
const norm = (q) => q.toLowerCase().replace(/\bpl\d{8}[a-z0-9]{6}\b/g, '').replace(/[^\p{L}\p{N}₹ ]+/gu, ' ').replace(/\s+/g, ' ').trim();
export function chatReport(db, from, to) {
  const w = from ? 'WHERE created_at>=? AND created_at<?' : '', a = from ? [from, to] : [];
  const rows = db.prepare(`SELECT id, q, kind, solved, created_at FROM assistant_log ${w} ORDER BY id DESC`).all(...a);
  const by = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0])); for (const r of rows) by[r.kind] = (by[r.kind] || 0) + 1;
  const yes = rows.filter((r) => r.solved === 1).length, no = rows.filter((r) => r.solved === 0).length;
  const groups = new Map();
  for (const r of rows) { const k = norm(r.q); if (!k) continue; const g = groups.get(k) || { q: r.q, n: 0, not_solved: 0, no_answer: 0 }; g.n++; if (r.solved === 0) g.not_solved++; if (r.kind === 'none') g.no_answer++; groups.set(k, g); }
  const top = [...groups.values()].sort((x, y) => y.n - x.n || y.not_solved - x.not_solved).slice(0, 15);
  const unanswered = rows.filter((r) => r.kind === 'none' || r.solved === 0).slice(0, 25).map((r) => ({ q: r.q, kind: r.kind, solved: r.solved, created_at: r.created_at }));
  const tickets = db.prepare(`SELECT COUNT(*) FROM support_tickets ${w}`).pluck().get(...a) || 0;
  const people = db.prepare(`SELECT COUNT(DISTINCT user_id) FROM assistant_log ${w}`).pluck().get(...a) || 0;
  return { range: { from, to }, questions: rows.length, people, by_kind: by, kinds: KINDS, solved: yes, not_solved: no, solved_rate: yes + no ? Math.round((100 * yes) / (yes + no)) : null,
    answered_rate: rows.length ? Math.round((100 * (rows.length - by.none - by.off)) / rows.length) : null, tickets, top, unanswered };
}
// Monday after 10:00 India time: last week's numbers to every admin (an ordinary notification, it does not ring)
export function sendChatWeekly(db, now = Date.now()) {
  if (getSetting(db, 'chat_report_on') === '0') return 0;
  const ist = new Date(now + IST), dow = ist.getUTCDay(), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (dow !== 1 || mins < 600) return 0;
  const monday = ist.toISOString().slice(0, 10), key = `chatweek:${monday}`;
  if (db.prepare('SELECT 1 FROM notifications WHERE event_id LIKE ? LIMIT 1').get(`${key}:%`)) return 0;
  const end = Date.parse(`${monday}T00:00:00.000Z`) - IST, r = chatReport(db, new Date(end - 7 * DAY).toISOString(), new Date(end).toISOString());
  db.prepare('DELETE FROM assistant_log WHERE created_at < ?').run(new Date(now - 90 * DAY).toISOString());      // kept 90 days
  const title = r.questions ? `Chatbot last week: ${r.questions} question${r.questions > 1 ? 's' : ''}${r.solved_rate != null ? `, ${r.solved_rate}% solved` : ''}` : 'Chatbot last week: no questions';
  const body = r.questions ? [r.top[0] ? `Most asked: “${r.top[0].q.slice(0, 60)}” (${r.top[0].n}).` : '', r.by_kind.none ? `${r.by_kind.none} had no answer.` : 'Every question got an answer.', r.not_solved ? `${r.not_solved} tapped Not solved.` : '', r.tickets ? `${r.tickets} ticket${r.tickets > 1 ? 's' : ''} opened.` : ''].filter(Boolean).join(' ') : 'Nobody used the help assistant last week.';
  notifyAdmins(db, title, body, null, key, 'order_status', '/admin/#/chatbot'); return 1;
}

// ---------- the customer hears first when an order is late ----------
// Expected time passed by 5 minutes: one message; still late 20 minutes after the expected time: one more. Paid orders from
// the last 6 hours that are still moving. The time given is the usual time left for that step, never a promise.
const LEFT = { ACCEPTED: 25, PREPARING: 20, READY: 15, PICKED_UP: 10 };
export function lateText(o) {
  const left = LEFT[o.status] || 15;
  const why = { ACCEPTED: `${o.restaurant} is taking longer to start cooking`, PREPARING: `${o.restaurant} is taking longer to cook it`, READY: 'the food is packed and a delivery partner is on the way to pick it up', PICKED_UP: 'your delivery partner is on the way, a little slower than expected' }[o.status] || 'it is taking longer than expected';
  return { title: 'Sorry, your order is running late', body: `Your order from ${o.restaurant} is late: ${why}. It should reach you in about ${left} minutes. Tap to track it live.` };
}
export function lateWatch(db, now = Date.now()) {
  if (getSetting(db, 'late_notice_on') !== '1') return 0;
  const rows = db.prepare(`SELECT o.id, o.order_code, o.status, o.eta_at, o.customer_id, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
    WHERE o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP') AND o.eta_at IS NOT NULL AND o.created_at >= ? AND o.eta_at <= ?`).all(new Date(now - 6 * 3600_000).toISOString(), new Date(now - 5 * 60_000).toISOString());
  let n = 0;
  for (const o of rows) {
    const sent = db.prepare("SELECT COUNT(*) FROM notifications WHERE event_id LIKE ?").pluck().get(`late:${o.id}:%`);
    const late = (now - Date.parse(o.eta_at)) / 60_000;
    if (sent >= 2 || (sent === 1 && late < 20)) continue;
    const t = lateText(o);
    notify(db, o.customer_id, 'transactional', t.title, t.body, `/user/#/orders/${o.order_code}`, o.id, `late:${o.id}:${sent + 1}`, 'order_status'); n++;
  }
  return n;
}
export function lateReport(db, from, to) {
  return { on: getSetting(db, 'late_notice_on') === '1', sample: lateText({ status: 'PREPARING', restaurant: 'Anupama Family Restaurant' }),
    sent: db.prepare("SELECT COUNT(*) FROM notifications WHERE event_id LIKE 'late:%' AND created_at>=? AND created_at<?").pluck().get(from, to) || 0 };
}

// ---------- draft reply for the support team ----------
export async function draftReply(db, admin, ticketId) {
  const t = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticketId); if (!t) return { error: 'Ticket not found.', status: 404 };
  const msgs = db.prepare('SELECT sender_role, body FROM support_messages WHERE ticket_id=? ORDER BY id DESC LIMIT 8').all(t.id).reverse();
  const lastCust = [...msgs].reverse().find((m) => m.sender_role === 'customer')?.body || '';
  const L = [`Ticket topic: ${t.topic}`];
  const o = t.order_code ? db.prepare('SELECT o.id, o.order_code, o.status, o.total_paise, o.created_at, o.eta_at, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.order_code=?').get(t.order_code) : null;
  if (o) { const items = db.prepare('SELECT qty, name FROM order_items WHERE order_id=?').all(o.id).map((i) => `${i.qty}x ${i.name}`).join(', ');
    const rf = db.prepare('SELECT status, amount_paise FROM refunds WHERE order_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(o.id);
    const ev = db.prepare("SELECT event_type, created_at FROM order_events WHERE order_id=? AND event_type NOT LIKE 'RIDER_LOC%' ORDER BY id").all(o.id).slice(-8).map((x) => `${x.event_type} ${x.created_at.slice(11, 16)} UTC`).join(', ');
    L.push(`Order ${o.order_code}: ${o.restaurant}; ${items}; total ${rs(o.total_paise)}; status ${o.status}${rf ? `; refund ${rs(rf.amount_paise)} ${rf.status}` : '; no refund'}${ev ? `; events: ${ev}` : ''}`); }
  const thread = msgs.map((m) => `${m.sender_role === 'admin' ? 'Team' : 'Customer'}: ${m.body.slice(0, 400)}`).join('\n');
  const ai = await aiDraft({ uid: `admin:${admin.id}`, thread, facts: L.join('\n') });
  if (ai) return { draft: ai, ai: true };
  // no AI (off, limit, failed check): the built-in assistant's answer to the customer's last message, as a starting point
  // (a chat answer that sends the customer to "Not solved" or the team does not fit here: they are already talking to the team)
  const base = lastCust ? assistant(db, { id: t.customer_id }, lastCust) : null, fits = base && !base.fallback && !/not solved|connect you|our team|talk to|tap “/i.test(base.reply);
  const rf = o ? db.prepare('SELECT status, amount_paise FROM refunds WHERE order_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(o.id) : null, oc = o ? ` ${o.order_code}` : '';
  const byTopic = { 'Order issue': `We’re sorry about the problem with your order${oc}. We are checking it with ${o ? o.restaurant : 'the restaurant'} now and will get back to you shortly with what we can do.`,
    'Payment or refund': rf ? `The refund of ${rs(rf.amount_paise)} for your order${oc} is ${String(rf.status).toLowerCase().replace(/_/g, ' ')}. Refunds reach the same payment method within 5–7 working days.` : `We are checking the payment${oc ? ` for order${oc}` : ''} and will update you shortly.`,
    Delivery: `We are checking the delivery of your order${oc} with our delivery partner and will update you shortly.` };
  return { draft: `Hi, thank you for writing to us. ${fits ? base.reply : byTopic[t.topic] || 'We are looking into this and will update you shortly.'}\n— Pakka Local support`, ai: false };
}
