// Razorpay Standard Web Checkout, plain HTTPS (no SDK).
// Flow: the server creates a Razorpay order for the exact amount -> the customer pays in Razorpay's checkout window ->
// the browser hands back razorpay_order_id / razorpay_payment_id / razorpay_signature -> the server checks the signature
// (HMAC-SHA256 of "order_id|payment_id" with the key secret) AND asks Razorpay that the order is paid in full.
// Only then is the Pakka Local order marked paid. A webhook and a background check (every 2 s for the first 4 minutes, every 5 s for the rest of the time to pay, then 30 s) catch payments whose
// window was closed early. Test keys (rzp_test_...) move no real money. The key secret never leaves the server.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { settlePayment, getSetting } from './core.js';

const API = () => config.razorpay.baseUrl || 'https://api.razorpay.com';
const authHeader = () => 'Basic ' + Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');

async function call(path, { method = 'GET', body } = {}, ms = 12000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(API() + path, { method, signal: ctl.signal, headers: { Authorization: authHeader(), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: r.status, body: json };
  } finally { clearTimeout(t); }
}
const errText = (r) => `HTTP ${r.status}${r.body?.error?.code ? ', ' + r.body.error.code : ''}${r.body?.error?.description ? ': ' + r.body.error.description : ''}`;

/** Create a Razorpay order (amount in paise, minimum 100). Returns { id, amount, currency } or { error, status }. */
export async function createOrder({ amount, receipt, notes }) {
  if (!Number.isInteger(amount) || amount < 100) return { error: 'Amount must be at least ₹1.', status: 400 };
  const r = await call('/v1/orders', { method: 'POST', body: { amount, currency: 'INR', receipt: String(receipt).slice(0, 40), notes, payment: { capture: 'automatic', capture_options: { automatic_expiry_period: 12, refund_speed: 'normal' } } } });
  if (r.status === 200 && r.body?.id) return { id: r.body.id, amount: r.body.amount, currency: r.body.currency };
  return { error: `Razorpay could not create the order (${errText(r)})`, status: r.status === 401 ? 401 : 502, auth: r.status === 401 };
}

/** The checkout signature check: HMAC-SHA256("order_id|payment_id", key secret), compared in constant time. */
export function signatureOk(orderId, paymentId, signature) {
  if (!orderId || !paymentId || !signature || !config.razorpay.keySecret) return false;
  const want = crypto.createHmac('sha256', config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  const got = String(signature).toLowerCase();
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Razorpay's view of an order: { status: created | attempted | paid, amount, amountPaid, currency, receipt, paymentId, capturedAmount } */
export async function orderState(rzpOrderId) {
  const r = await call(`/v1/orders/${encodeURIComponent(rzpOrderId)}`);
  if (r.status !== 200 || !r.body?.id) throw new Error(`Razorpay order check failed (${errText(r)})`);
  let paymentId = null, method = null, capturedAmount = 0;
  if (r.body.status === 'paid') {
    const p = await call(`/v1/orders/${encodeURIComponent(rzpOrderId)}/payments`);
    const cap = (p.body?.items || []).find((x) => x.status === 'captured'); paymentId = cap?.id || null; method = cap?.method || null; capturedAmount = Number(cap?.amount || 0);
  }
  return { status: r.body.status, amount: Number(r.body.amount), amountPaid: Number(r.body.amount_paid), currency: r.body.currency, receipt: r.body.receipt, paymentId, method, capturedAmount };
}

const savedOrderId = (p) => { try { return JSON.parse(p.raw_response || 'null')?.rzpOrderId || null; } catch { return null; } };

/** Bring one payment in line with Razorpay: paid in full = paid; nothing paid by the time limit = expired (when expire is true). */
export async function reconcile(db, orderCode, { expire = false } = {}) {
  const p = db.prepare("SELECT * FROM payments WHERE merchant_order_id=? AND provider='razorpay'").get(orderCode);
  if (!p || p.status !== 'PENDING') return p ? { status: p.status } : { error: 'Payment not found.' };
  const rid = savedOrderId(p), limit = Date.parse(p.created_at) + Number(getSetting(db, 'payment_timeout_min')) * 60_000;
  if (rid) {
    const s = await orderState(rid);
    if (s.status === 'paid') {
      // every one of these must hold, or the order stays unpaid and is flagged in the log: the Razorpay order was made by us for
      // THIS order (receipt), in rupees, paid in full, and a captured payment of the full amount exists
      const bad = s.amountPaid !== p.amount_paise ? `paid ${s.amountPaid} != ${p.amount_paise}` : s.currency !== 'INR' ? `currency ${s.currency}` : s.receipt !== orderCode ? `receipt ${s.receipt}`
        : !s.paymentId ? 'no captured payment' : s.capturedAmount !== p.amount_paise ? `captured ${s.capturedAmount} != ${p.amount_paise}` : '';
      if (bad) { console.error(`Razorpay check failed for ${orderCode}: ${bad}`); return { status: 'PENDING', mismatch: true }; }
      settlePayment(db, orderCode, 'SUCCESS', s.paymentId, { razorpay: true, order: rid, method: s.method }); return { status: 'SUCCESS' };
    }
  }
  if (expire && Date.now() > limit) { settlePayment(db, orderCode, 'EXPIRED', null, { razorpay: true, order: rid }); return { status: 'EXPIRED' }; }
  return { status: 'PENDING' };
}

/** Background check of every Razorpay payment still waiting (recentMs: only those started within that time; olderMs: and at least that long ago). */
export async function reconcileDue(db, { recentMs = 0, olderMs = 8_000 } = {}) {
  if (!config.onlinePayments || config.paymentProvider !== 'razorpay') return 0;
  const codes = db.prepare("SELECT p.merchant_order_id FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.provider='razorpay' AND p.status='PENDING' AND o.status='PAYMENT_PENDING' AND p.created_at < ? AND p.created_at >= ? ORDER BY p.id DESC")
    .pluck().all(new Date(Date.now() - Math.max(8_000, olderMs)).toISOString(), recentMs ? new Date(Date.now() - recentMs).toISOString() : '');
  let n = 0;
  // newest first, five at a time: one slow answer from Razorpay does not hold up the other orders
  await Promise.all(Array.from({ length: Math.min(5, codes.length) }, async () => { for (let c; (c = codes.shift());) try { const r = await reconcile(db, c, { expire: true }); if (r.status && r.status !== 'PENDING') n++; } catch (e) { console.error('razorpay reconcile:', e.message); } }));
  return n;
}

/** Find our order for a Razorpay order id (from a webhook). */
export const orderCodeFor = (db, rzpOrderId) => db.prepare("SELECT merchant_order_id FROM payments WHERE provider='razorpay' AND status='PENDING' AND json_extract(raw_response,'$.rzpOrderId')=?").pluck().get(String(rzpOrderId));

/** Webhook: X-Razorpay-Signature = HMAC-SHA256(raw body, webhook secret) set in the Razorpay dashboard. */
export function webhookOk(rawBody, signature) {
  const sec = config.razorpay.webhookSecret; if (!sec || !rawBody || !signature) return false;
  const want = crypto.createHmac('sha256', sec).update(rawBody).digest('hex'), got = String(signature).toLowerCase();
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Admin check: do Razorpay accept the keys in the settings? Never returns the secret. */
export async function checkConnection() {
  const k = config.razorpay, out = { gateway: 'razorpay', provider: config.paymentProvider, mode: k.keyId.startsWith('rzp_live_') ? 'production' : 'sandbox', keys_set: !!(k.keyId && k.keySecret),
    client_id_hint: k.keyId ? `${k.keyId.slice(0, 9)}…${k.keyId.slice(-4)}` : null, webhook_set: !!k.webhookSecret, active: config.onlinePayments && config.paymentProvider === 'razorpay' };
  if (!out.keys_set) return { ...out, ok: false, error: 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not set.' };
  try { const r = await call('/v1/orders?count=1'); return r.status === 200 ? { ...out, ok: true } : { ...out, ok: false, error: r.status === 401 ? 'Razorpay refused the keys (check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).' : `Razorpay answered ${errText(r)}` }; }
  catch (e) { return { ...out, ok: false, error: `Could not reach Razorpay (${e.message})` }; }
}
