// PhonePe Payment Gateway, Standard Checkout (PG v2), plain HTTPS (no SDK).
// Test mode (PHONEPE_ENV=sandbox) uses PhonePe's UAT sandbox: no real money moves. Production uses the live gateway.
// The browser is never trusted: an order is paid only when PhonePe's Order Status API says COMPLETED
// (checked when the customer returns, when PhonePe's webhook arrives, and by a background check every 30 s).
// Credentials come only from environment variables (Hostinger settings); nothing secret is logged or sent to the browser.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { settlePayment, getSetting } from './core.js';

const HOSTS = {
  sandbox: { auth: 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token', api: 'https://api-preprod.phonepe.com/apis/pg-sandbox' },
  production: { auth: 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token', api: 'https://api.phonepe.com/apis/pg' } };
// tests point this at a local fake PhonePe server
const hosts = () => (config.phonepe.baseUrl ? { auth: `${config.phonepe.baseUrl}/v1/oauth/token`, api: config.phonepe.baseUrl } : HOSTS[config.phonepe.env] || HOSTS.sandbox);

async function call(url, { method = 'GET', headers = {}, body } = {}, ms = 12000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { method, headers: { Accept: 'application/json', ...headers }, body, signal: ctl.signal });
    const text = await r.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: r.status, body: json };
  } finally { clearTimeout(t); }
}

let tok = null;      // { value, exp (epoch seconds) }
async function token(force = false) {
  if (!force && tok && Date.now() / 1000 < tok.exp - 60) return tok.value;
  const p = config.phonepe;
  const form = new URLSearchParams({ client_id: p.clientId, client_version: String(p.clientVersion), client_secret: p.clientSecret, grant_type: 'client_credentials' });
  const r = await call(hosts().auth, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  if (r.status !== 200 || !r.body?.access_token) throw Object.assign(new Error(`PhonePe sign-in failed (HTTP ${r.status}${r.body?.code ? ', ' + r.body.code : ''}${r.body?.message ? ': ' + r.body.message : ''}). Check PHONEPE_CLIENT_ID / VERSION / SECRET and that PHONEPE_ENV matches the keys (test keys = sandbox).`), { stage: 'sign-in' });
  tok = { value: r.body.access_token, exp: Number(r.body.expires_at) || Date.now() / 1000 + 600 };
  return tok.value;
}
// an API call with the token; signs in again once if PhonePe says the token is no longer valid
async function api(path, opts = {}) {
  for (let k = 0; k < 2; k++) {
    const r = await call(hosts().api + path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${await token(k > 0)}`, ...(opts.headers || {}) } });
    if (r.status !== 401 || k) return r;
  }
}

/** Start a PhonePe checkout for an order. Returns { redirectUrl } or { error }. Amount in paise (minimum 100). */
export async function createPayment({ merchantOrderId, amount, redirectUrl, phone }) {
  const body = { merchantOrderId, amount, expireAfter: 900, metaInfo: { udf1: merchantOrderId },
    paymentFlow: { type: 'PG_CHECKOUT', merchantUrls: { redirectUrl } } };
  if (phone && /^\+?91?\d{10}$/.test(String(phone).replace(/\s/g, ''))) body.prefillUserLoginDetails = { phoneNumber: String(phone).replace(/\D/g, '').slice(-10) };
  const r = await api('/checkout/v2/pay', { method: 'POST', body: JSON.stringify(body) });
  if (r.status === 200 && r.body?.redirectUrl) return { redirectUrl: r.body.redirectUrl, orderId: r.body.orderId, state: r.body.state };
  return { error: `PhonePe could not start the payment (HTTP ${r.status}${r.body?.code ? ', ' + r.body.code : ''}${r.body?.message ? ': ' + r.body.message : ''})`, code: r.body?.code || `HTTP_${r.status}` };
}

/** PhonePe's view of an order: { state: COMPLETED | FAILED | PENDING | NOT_FOUND, transactionId, amount }. */
export async function orderStatus(merchantOrderId) {
  const r = await api(`/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status?details=false`);
  if (r.status === 200 && r.body?.state) {
    const pd = r.body.paymentDetails || [], done = pd.find((x) => x.state === 'COMPLETED') || pd[0] || {};
    return { state: r.body.state, transactionId: done.transactionId || r.body.orderId || null, amount: Number(r.body.amount), paymentMode: done.paymentMode || null };
  }
  if (r.body?.code === 'INVALID_MERCHANT_ORDER_ID' || r.status === 404) return { state: 'NOT_FOUND' };
  throw new Error(`PhonePe status check failed (${r.status})`);
}

/**
 * Bring one payment in line with PhonePe. COMPLETED (and the amount matches) = paid; FAILED = failed;
 * still pending / never started past the payment time limit = expired (only when expire is true).
 */
export async function reconcile(db, merchantOrderId, { expire = false } = {}) {
  const p = db.prepare("SELECT * FROM payments WHERE merchant_order_id=? AND provider='phonepe'").get(merchantOrderId);
  if (!p || p.status !== 'PENDING') return p ? { status: p.status } : { error: 'Payment not found.' };
  const s = await orderStatus(merchantOrderId);
  if (s.state === 'COMPLETED') {
    if (Number.isFinite(s.amount) && s.amount !== p.amount_paise) { console.error(`PhonePe amount mismatch for ${merchantOrderId}: ${s.amount} != ${p.amount_paise}`); return { status: 'PENDING', mismatch: true }; }
    settlePayment(db, merchantOrderId, 'SUCCESS', s.transactionId, { phonepe: true, state: s.state, mode: s.paymentMode });
    return { status: 'SUCCESS' };
  }
  if (s.state === 'FAILED') { settlePayment(db, merchantOrderId, 'FAILED', s.transactionId, { phonepe: true, state: s.state }); return { status: 'FAILED' }; }
  const limit = Date.parse(p.created_at) + Number(getSetting(db, 'payment_timeout_min')) * 60_000;
  if (expire && Date.now() > limit) { settlePayment(db, merchantOrderId, 'EXPIRED', null, { phonepe: true, state: s.state }); return { status: 'EXPIRED' }; }
  return { status: 'PENDING' };
}

/** Background check: every PhonePe payment still waiting (never lets a paid order go unnoticed if the webhook is missed). */
export async function reconcileDue(db) {
  if (!config.onlinePayments) return 0;
  const ids = db.prepare("SELECT p.merchant_order_id FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.provider='phonepe' AND p.status='PENDING' AND o.status='PAYMENT_PENDING' AND p.created_at < ?")
    .pluck().all(new Date(Date.now() - 20_000).toISOString());
  let n = 0;
  for (const m of ids) { try { const r = await reconcile(db, m, { expire: true }); if (r.status && r.status !== 'PENDING') n++; } catch (e) { console.error('phonepe reconcile:', e.message); } }
  return n;
}

/** Admin check: can we sign in to PhonePe with the keys in the settings? Never returns any key. */
export async function checkConnection() {
  const p = config.phonepe, out = { gateway: 'phonepe', provider: config.paymentProvider, mode: p.env, keys_set: !!(p.clientId && p.clientSecret), client_id_hint: p.clientId ? `${p.clientId.slice(0, 4)}…${p.clientId.slice(-4)}` : null,
    client_version: p.clientVersion, webhook_set: !!(p.webhookUser && p.webhookPass), active: config.onlinePayments };
  if (!out.keys_set) return { ...out, ok: false, error: 'PHONEPE_CLIENT_ID and PHONEPE_CLIENT_SECRET are not set.' };
  try { tok = null; await token(true); return { ...out, ok: true }; } catch (e) { return { ...out, ok: false, error: e.message }; }
}

/** Webhook authentication: PhonePe sends Authorization = SHA256("username:password") set in its dashboard. */
export function webhookAuthOk(header) {
  const { webhookUser: u, webhookPass: p } = config.phonepe; if (!u || !p) return false;
  const want = crypto.createHash('sha256').update(`${u}:${p}`).digest('hex');
  const got = String(header || '').trim().replace(/^sha256\s+/i, '').toLowerCase();
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
