// Payment reminder: one message to a customer who started an order and did not pay, some minutes after the payment window
// closed. Off until an admin turns it on (Lost customers page). Only orders that were never paid, only while the customer has
// not started another order since, at most one in 3 days per customer, only to customers who kept offers on.
import { getSetting, notify } from './core.js';

export const REMIND_MINS = [10, 20, 30, 60];
const DEAD = "('PAYMENT_FAILED','EXPIRED')", QUIET_DAYS = 3;
const ago = (now, ms) => new Date(now - ms).toISOString();

// "Chicken Biryani Single" or "Chicken Biryani Single and 2 more"
export function dishesText(db, orderId) {
  const it = db.prepare('SELECT name FROM order_items WHERE order_id=? ORDER BY customer_price_paise * qty DESC, id').pluck().all(orderId);
  if (!it.length) return 'food';
  return it.length > 1 ? `${it[0]} and ${it.length - 1} more` : it[0];
}
// The message, word for word (the admin page shows it before it is turned on).
export const reminderText = (dishes, restaurant) => ({ title: 'Your order is not finished',
  body: `Your ${dishes} from ${restaurant || 'the restaurant'} was not paid, so nothing was charged. Tap to order it again.` });

// Every minute: one reminder per unpaid order, pay_reminder_min after the payment window closed. Orders that closed more than
// 2 hours before are left alone (so turning it on never messages people about old orders).
export function sendPayReminders(db, now = Date.now()) {
  if (getSetting(db, 'pay_reminder_on') !== '1') return 0;
  const set = Number(getSetting(db, 'pay_reminder_min')), mins = REMIND_MINS.includes(set) ? set : 10;
  const rows = db.prepare(`SELECT o.id, o.order_code, o.customer_id, r.name AS restaurant FROM orders o LEFT JOIN restaurants r ON r.id=o.restaurant_id
      JOIN users u ON u.id=o.customer_id AND u.active=1 JOIN customers c ON c.user_id=u.id AND c.promo_opt_in=1
      WHERE o.status IN ${DEAD} AND o.updated_at<=? AND o.updated_at>=?
        AND NOT EXISTS (SELECT 1 FROM orders y WHERE y.customer_id=o.customer_id AND y.id>o.id)
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id=o.customer_id AND n.kind='payrem' AND (n.created_at>=? OR n.event_id='payrem:' || o.id))`)
    .all(ago(now, mins * 60_000), ago(now, (mins + 120) * 60_000), ago(now, QUIET_DAYS * 864e5));
  let n = 0;
  for (const o of rows) { const m = reminderText(dishesText(db, o.id), o.restaurant);
    n += notify(db, o.customer_id, 'promotional', m.title, m.body, `/user/orders/${o.order_code}`, null, `payrem:${o.id}`, 'payrem').changes; }
  return n;
}

// For admins: the setting, the text, how many were sent in the period and how many of those people ordered after it.
export const reminderReport = (db, from, to) => ({ on: getSetting(db, 'pay_reminder_on') === '1', min: Number(getSetting(db, 'pay_reminder_min')) || 10, mins: REMIND_MINS,
  sample: reminderText('Chicken Biryani Single', 'Anupama Family Restaurant'),
  sent: db.prepare("SELECT COUNT(*) FROM notifications WHERE kind='payrem' AND created_at>=? AND created_at<?").pluck().get(from, to),
  came_back: db.prepare(`SELECT COUNT(DISTINCT n.user_id) FROM notifications n WHERE n.kind='payrem' AND n.created_at>=? AND n.created_at<?
      AND EXISTS (SELECT 1 FROM orders y WHERE y.customer_id=n.user_id AND y.created_at>n.created_at AND y.status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED'))`).pluck().get(from, to) });
