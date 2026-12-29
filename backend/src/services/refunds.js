// Manual UPI refunds (no payment gateway refund API yet).
// A refund is still started only by the system (restaurant rejected / order cancelled): customers never start one.
// Stages: awaiting_details -> requested (customer gave a UPI ID) -> approved -> completed (admin paid, UTR recorded)
//         and rejected / failed with a reason. A refund is "completed" only when the admin records the payment reference,
//         or when it is settled with a coupon for the customer instead (then the payment we kept counts as platform revenue).
import { iso, notify, logEvent } from './core.js';

// Orders whose money can be settled with a coupon: never delivered (restaurant rejected, cancelled automatically or by admin,
// or a payment that arrived after the order had expired). A refund exists only for these, but the rule is checked again here.
export const COUPON_OK = ['REJECTED', 'CANCELLED', 'EXPIRED', 'PAYMENT_FAILED'];
export const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.]{1,63}$/;
const STAGE_TEXT = { awaiting_details: 'Add your UPI ID to receive the refund', requested: 'Refund requested, waiting for review', approved: 'Refund approved, payment in progress',
  completed: 'Refund paid', rejected: 'Refund request rejected', failed: 'Refund payment failed' };
const event = (db, refundId, stage, actor, note) => db.prepare('INSERT INTO refund_events (refund_id,stage,actor_user_id,note) VALUES (?,?,?,?)').run(refundId, stage, actor ?? null, note ?? null);
const tellCustomer = (db, r, stage, body) => {
  const o = db.prepare('SELECT id, order_code, customer_id FROM orders WHERE id=?').get(r.order_id);
  notify(db, o.customer_id, 'transactional', STAGE_TEXT[stage], body || `${o.order_code}: ${STAGE_TEXT[stage]}.`, `/user/orders/${o.order_code}`, o.id, `rf:${r.id}:${stage}`, 'refund');
};

// ---------- Order ID check (owner, 29 Dec) ----------
// Every step that settles a refund (approve, paid, marked paid by hand, coupon) needs the order ID typed by the admin. It must be
// the ID of this very refund, the order must be cancelled or rejected, and one order is settled only once.
export const cleanCode = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
const day = (t) => new Date(t).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const orderByCode = (db, code) => db.prepare('SELECT o.id, o.order_code, o.status, o.total_paise, o.created_at, o.customer_id FROM orders o WHERE o.order_code=?').get(code);
const LIVE = ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'];
// Can money (or a coupon) still go out for this order? One answer in plain words, used by the check box and by every action.
export function refundVerdict(db, o) {
  const all = db.prepare('SELECT f.*, (SELECT c.code FROM coupons c WHERE c.id=f.coupon_id) AS coupon_code FROM refunds f WHERE f.order_id=? ORDER BY f.id').all(o.id);
  const cp = all.find((x) => x.coupon_id), done = all.find((x) => x.stage === 'completed' && !x.coupon_id), id = o.order_code;
  if (cp) return { can: false, why: 'coupon', text: `${id}: coupon ${cp.coupon_code || ''} was already given${cp.processed_at ? ` on ${day(cp.processed_at)}` : ''}. Do not refund again.` };
  if (done) return { can: false, why: 'paid', text: `${id}: this refund is already paid${done.processed_at ? ` on ${day(done.processed_at)}` : ''}${done.utr ? ` (reference ${done.utr})` : ''}. Do not pay again.` };
  if (o.status === 'DELIVERED') return { can: false, why: 'delivered', text: `${id} was delivered, so there is nothing to refund.` };
  if (LIVE.includes(o.status)) return { can: false, why: 'running', text: `${id} is still running. A refund starts only after the order is cancelled or rejected.` };
  const open = all.find((x) => !x.closed_at);
  if (!open || !COUPON_OK.includes(o.status)) return { can: false, why: 'no_payment', text: `${id}: no payment was received for this order, so there is nothing to refund.` };
  return { can: true, why: 'ok', refund_id: open.id, text: `${id} matches. The order was not delivered and has not been refunded before.` };
}
// The ID typed for refund r: null when it is right, else the error to show.
function wrongOrderId(db, r, typed) {
  const code = cleanCode(typed); if (!code) return { error: 'Enter the order ID of this refund.', code: 'ORDER_ID_REQUIRED', status: 400 };
  const o = orderByCode(db, code); if (!o) return { error: `There is no order with ID ${code}. Check it with the customer.`, code: 'ORDER_ID_UNKNOWN', status: 404 };
  if (o.id !== r.order_id) { const v = refundVerdict(db, o); return { error: `${code} is a different order, not this refund.${['paid', 'coupon'].includes(v.why) ? ' ' + v.text : ''}`, code: 'ORDER_ID_MISMATCH', status: 409 }; }
  const v = refundVerdict(db, o); return v.can ? null : { error: v.text, code: 'NOT_REFUNDABLE', status: 409 };
}
// "Check an order ID" on the Refunds page, and the check before the password steps (refundId given: must be that refund).
export function checkOrderId(db, typed, refundId) {
  if (refundId) { const r = db.prepare('SELECT * FROM refunds WHERE id=?').get(refundId); if (!r) return { error: 'Refund not found.', status: 404 };
    return wrongOrderId(db, r, typed) || { ok: true }; }
  const code = cleanCode(typed); if (!code) return { error: 'Enter an order ID.', status: 400 };
  const o = orderByCode(db, code); if (!o) return { ok: true, code, found: false, can: false, text: `There is no order with ID ${code}. Check it with the customer.` };
  const v = refundVerdict(db, o);
  return { ok: true, code, found: true, can: v.can, why: v.why, text: v.text, order: { order_code: o.order_code, status: o.status, total_paise: o.total_paise, created_at: o.created_at }, refund: adminList(db, null, o.id)[0] || null,
    // earlier refunds and coupons of the same customer, so repeated claims are easy to see
    earlier: db.prepare(`SELECT p.order_code, f.amount_paise, f.processed_at, (SELECT c.code FROM coupons c WHERE c.id=f.coupon_id) AS coupon_code
      FROM refunds f JOIN orders p ON p.id=f.order_id WHERE p.customer_id=? AND p.id<>? AND f.stage='completed' ORDER BY f.id DESC LIMIT 10`).all(o.customer_id, o.id) };
}

// What the customer sees for their own order (UPI shown back only to its owner).
export function customerRefund(db, orderId) {
  const r = db.prepare('SELECT * FROM refunds WHERE order_id=? AND closed_at IS NULL').get(orderId); if (!r) return null;      // closed: the order was delivered
  const cp = r.coupon_id ? db.prepare('SELECT code FROM coupons WHERE id=?').pluck().get(r.coupon_id) : null;
  return { id: r.id, amount_paise: r.amount_paise, stage: r.stage, stage_text: cp ? 'Given as a coupon' : STAGE_TEXT[r.stage], coupon_code: cp, upi_id: r.upi_id, upi_name: r.upi_name, reference: r.stage === 'completed' ? r.utr : null,
    note: ['rejected', 'failed'].includes(r.stage) ? r.admin_note : null, can_edit: !cp && ['awaiting_details', 'requested', 'failed'].includes(r.stage), updated_at: r.updated_at,
    history: db.prepare('SELECT stage, created_at FROM refund_events WHERE refund_id=? ORDER BY id').all(r.id) };
}

export function submitUpi(db, customerId, orderCode, b) {
  const o = db.prepare('SELECT id FROM orders WHERE order_code=? AND customer_id=?').get(String(orderCode), customerId);
  if (!o) return { error: 'Order not found.', status: 404 };
  const upi = String(b.upi_id || '').trim(), name = String(b.upi_name || '').trim().slice(0, 80);
  if (!UPI_RE.test(upi)) return { error: 'Enter a valid UPI ID, for example name@okaxis.', status: 400 };
  return db.transaction(() => {
    const r = db.prepare('SELECT * FROM refunds WHERE order_id=? AND closed_at IS NULL').get(o.id);
    if (!r) return { error: 'There is no refund for this order.', status: 404 };
    if (!['awaiting_details', 'requested', 'failed'].includes(r.stage)) return { error: 'This refund is already being processed.', status: 409 };
    const first = r.stage !== 'requested';
    db.prepare("UPDATE refunds SET upi_id=?, upi_name=?, upi_submitted_at=?, stage='requested', updated_at=? WHERE id=?").run(upi, name || null, iso(), iso(), r.id);
    if (first) event(db, r.id, 'requested', customerId, null);
    return { ok: true, refund: customerRefund(db, o.id) };
  })();
}

export function adminList(db, stage, orderId) {
  const where = stage ? 'WHERE f.stage=?' : orderId ? 'WHERE f.order_id=?' : '';
  return db.prepare(`SELECT f.id, f.amount_paise, f.stage, f.reason, f.upi_id, f.upi_name, f.upi_submitted_at, f.utr, f.admin_note, f.processed_at, f.created_at, f.updated_at, f.status, f.closed_at, (SELECT c.code FROM coupons c WHERE c.id=f.coupon_id) AS coupon_code,
      o.order_code, o.status AS order_status, o.rejection_reason, u.name AS customer_name, u.phone AS customer_phone, r.name AS restaurant
    FROM refunds f JOIN orders o ON o.id=f.order_id JOIN users u ON u.id=o.customer_id JOIN restaurants r ON r.id=o.restaurant_id ${where}
    ORDER BY CASE f.stage WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 WHEN 'failed' THEN 2 WHEN 'awaiting_details' THEN 3 ELSE 4 END, f.id DESC LIMIT 200`).all(...(stage ? [stage] : orderId ? [orderId] : []))
    .map((x) => ({ ...x, history: db.prepare('SELECT e.stage, e.note, e.created_at, u.name AS by_name FROM refund_events e LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.refund_id=? ORDER BY e.id').all(x.id) }));
}

// approve | reject | paid | failed. Every change is checked against the current stage inside one transaction (no double payment).
export function adminAct(db, admin, id, action, b = {}) {
  return db.transaction(() => {
    const r = db.prepare('SELECT * FROM refunds WHERE id=?').get(id);
    if (!r) return { error: 'Refund not found.', status: 404 };
    if (r.closed_at) return { error: 'This refund was closed because the order was marked delivered.', status: 409 };
    if (['approve', 'paid', 'coupon'].includes(action)) { const bad = wrongOrderId(db, r, b.order_code); if (bad) return bad; }
    const note = String(b.note || '').trim().slice(0, 300), now = iso();
    const to = (stage, extra = '', args = []) => db.prepare(`UPDATE refunds SET stage=?, admin_note=?, reviewed_by=?, updated_at=?${extra} WHERE id=?`).run(stage, note || null, admin.id, now, ...args, id);
    if (action === 'approve') {
      if (r.stage !== 'requested') return { error: 'Only refunds with UPI details can be approved.', status: 409 };
      to('approved'); event(db, id, 'approved', admin.id, note); tellCustomer(db, r, 'approved');
    } else if (action === 'reject') {
      if (!['requested', 'approved', 'awaiting_details'].includes(r.stage)) return { error: 'This refund can no longer be rejected.', status: 409 };
      if (!note) return { error: 'Give a reason for rejecting.', status: 400 };
      to('rejected'); event(db, id, 'rejected', admin.id, note); tellCustomer(db, r, 'rejected', `Refund request was not accepted: ${note}`);
    } else if (action === 'paid') {
      if (r.stage !== 'approved') return { error: 'Approve the refund before marking it paid.', status: 409 };
      const utr = String(b.utr || '').trim();
      if (!/^[A-Za-z0-9-]{6,40}$/.test(utr)) return { error: 'Enter the UPI transaction reference (UTR) from your bank app.', status: 400 };
      if (db.prepare("SELECT 1 FROM refunds WHERE utr=? AND id<>?").get(utr, id)) return { error: 'This transaction reference is already used for another refund.', status: 409 };
      to('completed', ", utr=?, processed_at=?, status='REFUND_COMPLETED'", [utr, now]); event(db, id, 'completed', admin.id, `UTR ${utr}`);
      logEvent(db, r.order_id, 'REFUND_COMPLETED', { id: admin.id, role: 'admin' }, { utr });
      tellCustomer(db, r, 'completed', `We sent ₹${(r.amount_paise / 100).toFixed(2).replace(/\.00$/, '')} to ${r.upi_id}. Reference: ${utr}.`);
    } else if (action === 'failed') {
      if (r.stage !== 'approved') return { error: 'Only an approved refund can be marked as failed.', status: 409 };
      if (!note) return { error: 'Say why the payment failed so the customer can fix it.', status: 400 };
      to('failed'); event(db, id, 'failed', admin.id, note); tellCustomer(db, r, 'failed', `The refund payment did not go through: ${note}. Please check your UPI ID.`);
    } else if (action === 'coupon') { return toCoupon(db, admin, r, b, note, now);
    } else return { error: 'Unknown action.', status: 400 };
    return { ok: true };
  })();
}

// ---------- Mark refund as paid (owner, 22 Dec) ----------
// The money was sent by hand (UPI to the customer's number, bank transfer, cash...), even before the customer gave a UPI ID.
// The admin enters their password twice (routes/admin.js). Allowed while the refund is open (not paid, not given as a coupon,
// not closed); the transaction reference is optional but, when given, must look right and not be used by another refund.
export const PAID_METHODS = { upi: 'UPI', bank: 'Bank transfer', cash: 'Cash', other: 'Other' };
export function quickPaidInvalid(b) {
  if (!PAID_METHODS[b.method]) return 'Choose how the money was sent.';
  const ref = String(b.reference || '').trim();
  if (ref && !/^[A-Za-z0-9-]{6,40}$/.test(ref)) return 'Transaction reference: 6 to 40 letters or numbers (leave it empty for cash).';
  if (String(b.note || '').trim().length < 5) return 'Write a short note on how it was paid (at least 5 letters).';
  return null;
}
function quickPaidCheck(db, id, b) {
  const bad = quickPaidInvalid(b); if (bad) return { error: bad, status: 400 };
  const r = db.prepare('SELECT * FROM refunds WHERE id=?').get(id);
  if (!r) return { error: 'Refund not found.', status: 404 };
  if (r.closed_at) return { error: 'This refund was closed because the order was marked delivered.', status: 409 };
  const wrong = wrongOrderId(db, r, b.order_code); if (wrong) return wrong;
  if (r.coupon_id) return { error: 'A coupon was already given instead of this refund.', status: 409 };
  if (r.stage === 'completed') return { error: 'This refund is already paid.', status: 409 };
  const o = db.prepare('SELECT o.order_code, o.status, u.name, u.phone FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=?').get(r.order_id);
  if (!COUPON_OK.includes(o.status)) return { error: 'This order was delivered or is still running: there is nothing to refund.', status: 409 };
  const ref = String(b.reference || '').trim() || null;
  if (ref && db.prepare('SELECT 1 FROM refunds WHERE utr=? AND id<>?').get(ref, id)) return { error: 'This transaction reference is already used for another refund.', status: 409 };
  return { ok: true, r, o, ref, method: b.method, note: String(b.note).trim().slice(0, 300) };
}
export function quickPaidPreview(db, id, b) {
  const c = quickPaidCheck(db, id, b); if (c.error) return c;
  return { ok: true, preview: { order_code: c.o.order_code, amount_paise: c.r.amount_paise, customer_name: c.o.name, customer_phone: c.o.phone, upi_id: c.r.upi_id || null,
    stage: c.r.stage, method: PAID_METHODS[c.method], reference: c.ref } };
}
export function quickPaid(db, admin, id, b) {
  return db.transaction(() => {
    const c = quickPaidCheck(db, id, b); if (c.error) return c;
    const now = iso(), how = PAID_METHODS[c.method] + (c.ref ? ` · ref ${c.ref}` : '');
    db.prepare("UPDATE refunds SET stage='completed', status='REFUND_COMPLETED', utr=?, processed_at=?, admin_note=?, reviewed_by=?, updated_at=? WHERE id=? AND stage<>'completed' AND coupon_id IS NULL AND closed_at IS NULL")
      .run(c.ref, now, `Paid by hand (${how}): ${c.note}`, admin.id, now, id);
    event(db, id, 'completed', admin.id, `Marked paid by hand${c.r.upi_id ? '' : ' (no UPI ID from the customer)'}: ${how}. ${c.note}`);
    logEvent(db, c.r.order_id, 'REFUND_COMPLETED', { id: admin.id, role: 'admin' }, { utr: c.ref, method: c.method, by_hand: true });
    tellCustomer(db, c.r, 'completed', `Your refund of ₹${(c.r.amount_paise / 100).toFixed(2).replace(/\.00$/, '')} for ${c.o.order_code} was sent (${PAID_METHODS[c.method]}${c.ref ? `, reference ${c.ref}` : ''}).`);
    return { ok: true, reference: c.ref };
  })();
}

export const suggestedCode = (orderCode) => 'BACK' + String(orderCode).slice(-6).toUpperCase();
// The customer's own coupons (made only for their number), newest first: to link one already given by hand.
export function customerCoupons(db, refundId) {
  const ph = db.prepare('SELECT u.phone FROM refunds f JOIN orders o ON o.id=f.order_id JOIN users u ON u.id=o.customer_id WHERE f.id=?').pluck().get(refundId);
  if (!ph) return null;
  return db.prepare("SELECT id, code, discount_type, value, ends_at FROM coupons WHERE deleted_at IS NULL AND only_phones LIKE ? ORDER BY id DESC LIMIT 20").all(`%${JSON.stringify(ph).slice(1, -1)}%`)
    .map((c) => ({ code: c.code, text: c.discount_type === 'flat' ? `₹${(c.value / 100).toFixed(2).replace(/\.00$/, '')} off` : `${c.value / 100}% off` }));
}

// Settle a refund with a coupon instead of money: a new one-time coupon for the same amount for this customer only,
// or a coupon the admin already gave them (code). The payment we kept is booked once as platform revenue ('kept_payment');
// the coupon's discount is booked as a cost when it is used, as for every coupon. Runs inside adminAct's transaction.
function toCoupon(db, admin, r, b, note, now) {
  if (r.coupon_id) return { error: 'This refund is already settled with a coupon.', status: 409 };
  if (r.stage === 'completed' || r.stage === 'approved') return { error: r.stage === 'completed' ? 'This refund is already paid.' : 'This refund is approved for payment. Mark it failed first if you want to give a coupon instead.', status: 409 };
  const o = db.prepare('SELECT o.id, o.order_code, o.status, o.customer_id, u.phone FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=?').get(r.order_id);
  if (!COUPON_OK.includes(o.status)) return { error: 'A coupon can be given only for an order that was not delivered (rejected or cancelled). Refund this one.', status: 409 };
  let c;
  if (b.code) {
    c = db.prepare('SELECT id, code FROM coupons WHERE code=? AND deleted_at IS NULL').get(String(b.code).trim());
    if (!c) return { error: 'No coupon with that code.', status: 404 };
  } else {
    const days = Math.min(365, Math.max(1, Number(b.days) || 90)), code = b.new_code ? String(b.new_code).trim().toUpperCase() : suggestedCode(o.order_code);
    if (!/^[A-Z0-9]{4,20}$/.test(code)) return { error: 'Coupon code: 4 to 20 letters or numbers.', status: 400 };
    if (db.prepare('SELECT 1 FROM coupons WHERE code=? AND deleted_at IS NULL').get(code)) return { error: `A coupon called ${code} already exists.`, status: 409 };
    const id = db.prepare(`INSERT INTO coupons (code,description,discount_type,value,min_order_paise,max_uses,per_customer_limit,ends_at,active,only_phones,hidden,created_by)
      VALUES (?,?,'flat',?,0,1,1,?,1,?,0,?)`).run(code, `Instead of the refund for ${o.order_code}`, r.amount_paise, new Date(Date.parse(now) + days * 864e5).toISOString(), JSON.stringify([o.phone]), admin.id).lastInsertRowid;
    c = { id, code };
  }
  db.prepare("UPDATE refunds SET stage='completed', status='REFUND_COMPLETED', coupon_id=?, admin_note=?, reviewed_by=?, processed_at=?, updated_at=? WHERE id=?").run(c.id, note || null, admin.id, now, now, r.id);
  event(db, r.id, 'completed', admin.id, `Given as coupon ${c.code}`);
  db.prepare("INSERT OR IGNORE INTO platform_transactions (account_type,account_id,kind,amount_paise,order_id,ref_id,note) VALUES ('platform',0,'kept_payment',?,?,?,?)")
    .run(r.amount_paise, r.order_id, c.id, `Payment kept, coupon ${c.code} given instead of the refund`);
  logEvent(db, r.order_id, 'REFUND_COUPON', { id: admin.id, role: 'admin' }, { coupon: c.code });
  if (!b.code) tellCustomer(db, r, 'completed', `Instead of a refund for ${o.order_code}, you have coupon ${c.code} worth ₹${(r.amount_paise / 100).toFixed(2).replace(/\.00$/, '')}. Use it on your next order.`);
  return { ok: true, coupon: c.code };
}
