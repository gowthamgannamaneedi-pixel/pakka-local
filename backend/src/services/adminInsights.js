// Admin panel: live order board, search across everything, period summary with comparison, and the CSV report. Read-only.
import { getSetting } from './core.js';

const ACTIVE = "('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP')";
const PLATFORM = "('markup','commission','delivery_margin','surge','coupon','kept_payment')";
const REAL = "o.status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED')";
const NO_RIDER_MIN = 5;      // an accepted order without a delivery partner for this long is marked

/** Every order in progress, with how long it has waited in its stage and what (if anything) is wrong. */
export function liveBoard(db, now = Date.now()) {
  const ev = (type) => `(SELECT e.created_at FROM order_events e WHERE e.order_id=o.id AND e.event_type='${type}' ORDER BY e.id DESC LIMIT 1)`;
  const lateAccept = Number(getSetting(db, 'restaurant_accept_timeout_min')) || 5, cancelMin = Number(getSetting(db, 'auto_cancel_min')) || null;
  const mins = (t) => Math.max(0, Math.floor((now - Date.parse(t)) / 60_000));
  const orders = db.prepare(`SELECT o.id, o.order_code, o.status, o.total_paise, o.created_at, o.eta_at, o.customer_name, o.customer_phone, o.rider_id,
      r.name AS restaurant, COALESCE(NULLIF(r.phone,''), (SELECT u.phone FROM restaurant_users ru JOIN users u ON u.id=ru.user_id WHERE ru.restaurant_id=r.id AND u.active=1 ORDER BY u.id LIMIT 1)) AS restaurant_phone,
      COALESCE(NULLIF((SELECT legal_name FROM riders WHERE user_id=w.id),''), w.name) AS rider, w.phone AS rider_phone,
      COALESCE(${ev('PAYMENT_SUCCESS')}, o.created_at) AS placed_at, ${ev('RESTAURANT_ACCEPTED')} AS accepted_at, ${ev('FOOD_READY')} AS ready_at, ${ev('PICKED_UP')} AS picked_at
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN users w ON w.id=o.rider_id WHERE o.status IN ${ACTIVE} ORDER BY o.id`).all();
  const items = db.prepare('SELECT name, qty FROM order_items WHERE order_id=? ORDER BY id');
  return { late_accept_min: lateAccept, no_rider_min: NO_RIDER_MIN, auto_cancel_min: cancelMin, orders: orders.map((o) => {
    const stage = o.status === 'PLACED' ? 'new' : o.status === 'READY' ? 'ready' : o.status === 'PICKED_UP' ? 'way' : 'cooking';
    const since = { new: o.placed_at, cooking: o.accepted_at, ready: o.ready_at, way: o.picked_at }[stage] || o.placed_at, wait = mins(since);
    const noRider = stage !== 'new' && stage !== 'way' && !o.rider_id && mins(o.accepted_at || o.placed_at) >= NO_RIDER_MIN;
    const overdue = o.eta_at && stage !== 'new' ? mins(o.eta_at) : 0;
    const alerts = [];
    if (stage === 'new' && wait >= lateAccept) alerts.push({ key: 'not_accepted', text: `Not accepted for ${span(wait)}` });
    if (noRider) alerts.push({ key: 'no_rider', text: 'No rider yet' });
    if (overdue > 0) alerts.push({ key: 'late', text: `${span(overdue)} late` });
    return { id: o.id, order_code: o.order_code, status: o.status, stage, total_paise: o.total_paise, created_at: o.created_at, wait_min: wait, wait: span(wait), alerts, customer_name: o.customer_name, customer_phone: o.customer_phone,
      restaurant: o.restaurant, restaurant_phone: o.restaurant_phone, rider_id: o.rider_id, rider: o.rider, rider_phone: o.rider_phone, items: items.all(o.id).map((i) => `${i.qty}× ${i.name}`).join(', ') };
  }) };
}

/** Minutes as people say them: 45 min, 2 h 10 min, 3 days. */
function span(m) { return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} day${m < 2880 ? '' : 's'}`; }

/** One search box: orders, customers, restaurants and delivery partners. */
export function findAll(db, text) {
  const q = String(text || '').trim().slice(0, 60); if (q.length < 2) return { orders: [], customers: [], restaurants: [], riders: [] };
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, L = (c) => `${c} LIKE ? ESCAPE '\\'`;
  const people = (role) => db.prepare(`SELECT id, name, phone FROM users WHERE role=? AND (${L('name')} OR ${L('phone')}) ORDER BY id DESC LIMIT 5`).all(role, like, like);
  return {
    orders: db.prepare(`SELECT o.order_code, o.status, o.total_paise, o.customer_name, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE ${REAL} AND (${L('o.order_code')} OR ${L('o.customer_name')} OR ${L('o.customer_phone')}) ORDER BY o.id DESC LIMIT 5`).all(like, like, like),
    customers: people('customer'), riders: people('rider'),
    restaurants: db.prepare(`SELECT id, name FROM restaurants WHERE ${L('name')} ORDER BY name LIMIT 5`).all(like)
  };
}

/** Period summary. The comparison is the period of the same length just before it; a period still running is compared up to
 *  the same point in time (today until 3 pm against yesterday until 3 pm), so a half day is never compared with a full one. */
export function summary(db, from, to, now = Date.now()) {
  const one = (sql, ...a) => db.prepare(sql).pluck().get(...a) || 0, len = Date.parse(to) - Date.parse(from);
  const end = Math.min(Date.parse(to), Math.max(now, Date.parse(from))), pFrom = new Date(Date.parse(from) - len).toISOString(), pTo = new Date(end - len).toISOString();
  const sums = (a, b) => { const sales = one("SELECT SUM(total_paise) FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<?", a, b), orders = one("SELECT COUNT(*) FROM orders WHERE status='DELIVERED' AND updated_at>=? AND updated_at<?", a, b);
    return { sales_paise: sales, orders, average_paise: orders ? Math.round(sales / orders) : 0, earned_paise: one(`SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='platform' AND kind IN ${PLATFORM} AND created_at>=? AND created_at<?`, a, b) }; };
  const top_dishes = db.prepare(`SELECT i.name, r.name AS restaurant, SUM(i.qty) AS sold, SUM(i.qty*i.customer_price_paise) AS sales_paise FROM order_items i JOIN orders o ON o.id=i.order_id JOIN restaurants r ON r.id=o.restaurant_id
    WHERE o.status='DELIVERED' AND o.updated_at>=? AND o.updated_at<? GROUP BY o.restaurant_id, i.name ORDER BY sold DESC, sales_paise DESC LIMIT 8`).all(from, to);
  // new = their first ever delivered order is in this period; returning = they had a delivered order before it
  const cust = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(first>=?),0) AS fresh FROM (SELECT customer_id, (SELECT MIN(x.updated_at) FROM orders x WHERE x.customer_id=o.customer_id AND x.status='DELIVERED') AS first
    FROM orders o WHERE o.status='DELIVERED' AND o.updated_at>=? AND o.updated_at<? GROUP BY customer_id)`).get(from, from, to);
  const owed = one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type IN ('restaurant','rider')"), waiting = one("SELECT COUNT(*) FROM cashout_requests WHERE status IN ('PENDING','APPROVED')");
  return { now: sums(from, to), before: sums(pFrom, pTo), top_dishes, customers: { total: cust.total, new: cust.fresh, returning: cust.total - cust.fresh }, payouts: { owed_paise: owed, waiting } };
}

// Spreadsheet-safe cell: quoted, and text that a spreadsheet would run as a formula is kept as plain text.
const cell = (v) => { let s = v == null ? '' : String(v); if (/^\s*[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Orders placed in the period, one row each. No phone numbers or addresses. */
export function ordersCsv(db, from, to) {
  const rows = db.prepare(`SELECT o.*, r.name AS restaurant, u.name AS rider, (SELECT provider_txn_id FROM payments p WHERE p.order_id=o.id ORDER BY p.id DESC LIMIT 1) AS payment_ref,
      (SELECT group_concat(i.qty || 'x ' || i.name, '; ') FROM order_items i WHERE i.order_id=o.id) AS items,
      (SELECT SUM(t.amount_paise) FROM platform_transactions t WHERE t.order_id=o.id AND t.account_type='platform' AND t.kind IN ${PLATFORM}) AS earned
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN users u ON u.id=o.rider_id WHERE ${REAL} AND o.created_at>=? AND o.created_at<? ORDER BY o.id`).all(from, to);
  const rs = (p) => (Number(p || 0) / 100).toFixed(2), ist = (t) => new Date(Date.parse(t) + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  const head = ['Order', 'Placed (India time)', 'Status', 'Restaurant', 'Customer', 'Items', 'Food (restaurant price)', 'Markup', 'Delivery', 'Surge', 'Tax', 'Coupon discount', 'Customer paid', 'Commission', 'Restaurant share', 'Rider pay', 'Pakka Local earned', 'Rider', 'Payment reference'];
  // the money columns from Commission on are only real once an order is delivered
  const done = (o, p) => (o.status === 'DELIVERED' ? rs(p) : '');
  const lines = rows.map((o) => [o.order_code, ist(o.created_at), o.status, o.restaurant, o.customer_name, o.items, rs(o.items_base_paise), rs(o.markup_paise), rs(o.delivery_paise), rs(o.surge_paise), rs(o.tax_paise), rs(o.discount_paise), rs(o.total_paise),
    done(o, o.commission_paise), done(o, o.restaurant_payout_paise), done(o, o.rider_payout_paise), done(o, o.earned), o.rider, o.payment_ref]);
  return { csv: '﻿' + [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n', rows: rows.length };
}

// All-time money (owner asked, 18 Dec): every rupee since the first order, for working things out. Uses the same rules as the
// dashboard: a delivered order counts on the day it was delivered; Pakka Local's revenue is its ledger rows (markup, commission,
// delivery margin, surge, coupons it paid for, payments it kept); net profit = revenue − payment-gateway fee estimate − expenses.
// Delivered money splits exactly into restaurants' share + partners' share + Pakka Local's revenue (before kept payments) + tax.
export function allTimeMoney(db) {
  const one = (sql, ...a) => db.prepare(sql).pluck().get(...a) || 0;
  const DONE = "status='DELIVERED'", PAID = "status NOT IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED')", LIVE = "status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP')";
  const d = db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT customer_id) AS customers, COALESCE(SUM(total_paise),0) AS total, COALESCE(SUM(items_base_paise),0) AS base, COALESCE(SUM(markup_paise),0) AS markup,
    COALESCE(SUM(delivery_paise),0) AS delivery, COALESCE(SUM(surge_paise),0) AS surge, COALESCE(SUM(tax_paise),0) AS tax, COALESCE(SUM(discount_paise),0) AS discount,
    COALESCE(SUM(restaurant_payout_paise),0) AS rest, COALESCE(SUM(rider_payout_paise),0) AS rider, COALESCE(SUM(commission_paise),0) AS commission FROM orders WHERE ${DONE}`).get();
  const grp = (where) => db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_paise),0) AS paise FROM orders WHERE ${where}`).get();
  const plat = (k) => one("SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type='platform' AND kind=?", k);
  const rev = { markup_paise: plat('markup'), commission_paise: plat('commission'), delivery_margin_paise: plat('delivery_margin'), surge_paise: plat('surge'), coupons_paise: plat('coupon'), kept_payments_paise: plat('kept_payment') };
  const revenue = Object.values(rev).reduce((s, v) => s + v, 0);
  const bps = Number(getSetting(db, 'gateway_fee_bps')) || 0, gateway = Math.round(d.total * bps / 10000), expenses = one('SELECT SUM(amount_paise) FROM operating_expenses');
  const acct = (t, earnKind) => ({ earned_paise: one('SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type=? AND kind=?', t, earnKind),
    paid_paise: one("SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND status='PAID'", t), owed_paise: one('SELECT SUM(amount_paise) FROM platform_transactions WHERE account_type=?', t),
    requested_paise: one("SELECT SUM(amount_paise) FROM cashout_requests WHERE account_type=? AND status IN ('PENDING','APPROVED')", t) });
  const mon = (c) => `substr(datetime(${c}, '+330 minutes'), 1, 7)`, by = {};
  const put = (rows, k) => { for (const x of rows) (by[x.m] ||= { month: x.m, orders: 0, collected_paise: 0, revenue_paise: 0, expenses_paise: 0 })[k] = x.v; };
  put(db.prepare(`SELECT ${mon('updated_at')} AS m, COUNT(*) AS v FROM orders WHERE ${DONE} GROUP BY m`).all(), 'orders');
  put(db.prepare(`SELECT ${mon('updated_at')} AS m, SUM(total_paise) AS v FROM orders WHERE ${DONE} GROUP BY m`).all(), 'collected_paise');
  put(db.prepare(`SELECT ${mon('created_at')} AS m, SUM(amount_paise) AS v FROM platform_transactions WHERE account_type='platform' AND kind IN ${PLATFORM} GROUP BY m`).all(), 'revenue_paise');
  put(db.prepare("SELECT substr(spent_on,1,7) AS m, SUM(amount_paise) AS v FROM operating_expenses GROUP BY m").all(), 'expenses_paise');
  const months = Object.values(by).sort((a, b) => (a.month < b.month ? 1 : -1)).map((x) => { const g = Math.round(x.collected_paise * bps / 10000);
    return { ...x, gateway_fee_paise: g, net_paise: x.revenue_paise - g - x.expenses_paise }; });
  return { since: db.prepare(`SELECT MIN(created_at) FROM orders WHERE ${PAID}`).pluck().get() || null, gateway_fee_bps: bps,
    customers_paid: { ...grp(PAID), customers: one(`SELECT COUNT(DISTINCT customer_id) FROM orders WHERE ${PAID}`) },
    delivered: { orders: d.n, customers: d.customers, collected_paise: d.total, average_paise: d.n ? Math.round(d.total / d.n) : 0,
      bill: { food_restaurant_price_paise: d.base, markup_paise: d.markup, delivery_fee_paise: d.delivery, surge_paise: d.surge, tax_paise: d.tax, discounts_paise: -d.discount },
      split: { restaurants_paise: d.rest, partners_paise: d.rider, pakka_local_paise: d.total - d.rest - d.rider - d.tax, tax_paise: d.tax } },
    in_progress: grp(LIVE), not_delivered: { ...grp("status IN ('REJECTED','CANCELLED')"), refunded_paise: one('SELECT SUM(amount_paise) FROM refunds WHERE coupon_id IS NULL AND closed_at IS NULL'),
      refunds: one('SELECT COUNT(*) FROM refunds WHERE coupon_id IS NULL AND closed_at IS NULL'), refund_coupons: one('SELECT COUNT(*) FROM refunds WHERE coupon_id IS NOT NULL'), kept_paise: rev.kept_payments_paise },
    revenue: { ...rev, total_paise: revenue },
    costs: { gateway_fee_estimate_paise: gateway, expenses_paise: expenses, tax_to_pay_paise: plat('tax_liability') },
    net_profit_paise: revenue - gateway - expenses,
    restaurants: acct('restaurant', 'restaurant_payout'), partners: acct('rider', 'rider_earning'), months };
}
