import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { authRoutes } from './routes/auth.js';
import { publicRoutes, customerRoutes } from './routes/customer.js';
import { siteRoutes } from './routes/site.js';
import { restaurantRoutes } from './routes/restaurant.js';
import { riderRoutes } from './routes/rider.js';
import { adminRoutes } from './routes/admin.js';
import { fileRoutes } from './routes/files.js';
import { pushRoutes } from './routes/push.js';
import { trackingRoutes } from './routes/tracking.js';
import { applyDeliveryReport } from './services/loginOtp.js';
import { getSetting } from './services/core.js';

// admin restaurant routes carry dish photos, restaurant photo and logo (same 8 MB body limit as the restaurant portal's menu)
const BIG = /^\/api\/(restaurant\/(menu|me)|rider\/(documents|application\/documents)|admin\/cashouts\/\d+\/pay|admin\/campaigns|admin\/locations\/import|admin\/restaurants)/;
const small = express.json({ limit: '100kb' }), big = express.json({ limit: '8mb' });

// CSP source for the configured tile host, e.g. https://{s}.example.com/... -> https://*.example.com
const tileSrc = (() => { try { const u = new URL(config.map.tileUrl.replace('{s}.', 'sub.')); return [`${u.protocol}//${config.map.tileUrl.includes('{s}.') ? u.host.replace(/^sub\./, '*.') : u.host}`]; } catch { return []; } })();

import * as PhonePe from './services/phonepe.js';
import * as Razorpay from './services/razorpay.js';
export function createApp(db) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  // one address for search engines: www.pakkalocal.online -> pakkalocal.online (permanent), so Google keeps a single copy
  app.use((req, res, next) => { const h = String(req.headers.host || ''); if (/^www\./i.test(h) && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(301, `https://${h.slice(4)}${req.originalUrl}`); next(); });
  app.disable('x-powered-by');
  // referrer: other sites see only our origin (https://pakkalocal.online), never the page path. OpenStreetMap's tile servers
  // refuse map tiles without it ("Access blocked"), so 'no-referrer' must not be used.
  app.use(helmet({ referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://*.razorpay.com'], frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com', 'https://*.razorpay.com'], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'blob:', 'https://*.razorpay.com', ...tileSrc], mediaSrc: ["'self'"], connectSrc: ["'self'", 'https://*.razorpay.com'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] } } }));
  app.use(cors({ origin: (o, cb) => cb(null, !o || config.allowedOrigins.includes(o)), allowedHeaders: ['Authorization', 'Content-Type'], maxAge: 600 }));
  if (!config.isTest) app.use('/api', rateLimit({ windowMs: 60_000, max: 600, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } }));
  // WhatsApp delivery reports for login codes (Meta webhook). Raw body is needed to check Meta's signature, so this sits
  // before the JSON parser. Off (404) until WHATSAPP_WEBHOOK_VERIFY_TOKEN and WHATSAPP_APP_SECRET are set.
  // Razorpay webhook (Dashboard > Webhooks: URL /api/webhooks/razorpay, events payment.captured + order.paid, a secret =
  // RAZORPAY_WEBHOOK_SECRET). The signature covers the raw body, so this sits before the JSON parser. It only says
  // "check this order": the order is marked paid after Razorpay's own order status confirms it.
  app.post('/api/webhooks/razorpay', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!config.onlinePayments || config.paymentProvider !== 'razorpay') return res.sendStatus(404);
    if (!Razorpay.webhookOk(req.body, req.get('x-razorpay-signature'))) return res.sendStatus(401);
    let ev = null; try { ev = JSON.parse(req.body.toString('utf8')); } catch { ev = null; }
    res.json({ ok: true });
    const rid = ev?.payload?.order?.entity?.id || ev?.payload?.payment?.entity?.order_id, code = rid && Razorpay.orderCodeFor(db, rid);
    if (code) setImmediate(() => Razorpay.reconcile(db, code).catch((e) => console.error('razorpay webhook:', e.message)));
  });
  app.get('/api/whatsapp/webhook', (req, res) => { const w = config.whatsapp;
    if (w.verifyToken && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === w.verifyToken) return res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
    res.sendStatus(w.verifyToken ? 403 : 404); });
  app.post('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => { const w = config.whatsapp;
    if (!w.appSecret) return res.sendStatus(404);
    const sig = String(req.get('x-hub-signature-256') || ''), want = 'sha256=' + crypto.createHmac('sha256', w.appSecret).update(req.body || Buffer.alloc(0)).digest('hex');
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return res.sendStatus(401);
    try { applyDeliveryReport(db, JSON.parse(req.body.toString('utf8'))); } catch { /* malformed: acknowledged, nothing applied */ }
    res.sendStatus(200); });
  app.use((req, res, next) => (req.method !== 'GET' && BIG.test(req.path + (req.baseUrl || '') ) ? big : small)(req, res, next));

  // API replies are personal and live: never stored by browsers, the host's CDN or any proxy (routes may override, e.g. public images)
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store, private'); next(); });
  app.get('/healthz', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });
  // "Coming soon": while the admin switch is on, the customer app is replaced by the launch page and customer sign-in and
  // ordering are closed. Restaurants, delivery partners and admins keep working.
  const comingSoon = () => getSetting(db, 'coming_soon') === '1';
  app.use(['/api/customer', '/api/auth/customer'], (req, res, next) => (comingSoon() ? res.status(503).json({ error: 'Pakka Local is launching soon. Ordering is not open yet.', coming_soon: true }) : next()));
  // "Notify me when we launch": a phone number or e-mail, kept only to tell this person about the launch
  const notifyLimit = rateLimit({ windowMs: 15 * 60_000, max: config.isTest ? 1000 : 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many tries. Please wait a few minutes.' } });
  app.post('/api/launch/notify', notifyLimit, (req, res) => {
    const raw = String(req.body?.contact || '').trim(); let contact = null, kind = null;
    const ph = raw.replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, '');
    if (/^[6-9]\d{9}$/.test(ph)) { contact = '+91' + ph; kind = 'phone'; }
    else if (raw.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw)) { contact = raw.toLowerCase(); kind = 'email'; }
    if (!contact) return res.status(400).json({ error: 'Enter a 10-digit mobile number or an e-mail address.' });
    db.prepare('INSERT OR IGNORE INTO launch_signups (contact, kind) VALUES (?, ?)').run(contact, kind);
    res.json({ ok: true });
  });
  app.use('/api/auth', authRoutes(db));
  app.use('/api/public', publicRoutes(db));
  app.use('/api/customer', customerRoutes(db));
  app.use('/api/restaurant', restaurantRoutes(db));
  app.use('/api/rider', riderRoutes(db));
  app.use('/api/admin', adminRoutes(db));
  app.use('/api/files', fileRoutes(db));
  app.use('/api/push', pushRoutes(db));
  app.use('/api/tracking', trackingRoutes(db));
  // PhonePe webhook (set in the PhonePe dashboard > Developer Settings > Webhooks, with a username and password).
  // The message only says "check this order": the order is marked paid only after PhonePe's Order Status API confirms it.
  app.post('/api/webhooks/phonepe', (req, res) => {
    if (!config.onlinePayments) return res.status(404).json({ error: 'Not found.' });
    if (!PhonePe.webhookAuthOk(req.get('authorization'))) return res.status(401).json({ error: 'Unauthorized.' });
    const id = String(req.body?.payload?.merchantOrderId || req.body?.payload?.originalMerchantOrderId || '');
    res.json({ ok: true });      // answer within PhonePe's few seconds, then check
    if (/^[A-Za-z0-9_-]{1,63}$/.test(id)) setImmediate(() => PhonePe.reconcile(db, id, { expire: false }).catch((e) => console.error('phonepe webhook:', e.message)));
  });
  app.use('/api/webhooks', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  if (config.serveFrontend) {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/public');
    if (!config.isTest && !fs.existsSync(path.join(root, 'vendor/leaflet/leaflet.js'))) console.warn('Map library missing: run scripts/vendor-leaflet.sh before deploying. Tracking works, but maps show a notice instead.');
    if (config.isProd && !config.map.tileUrl) console.warn('MAP_TILE_URL is not set: tracking pages will show status without a map.');
    const soonPage = path.join(root, 'soon', 'index.html');
    const sendSoon = (res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(soonPage); };
    // while "coming soon" is on, every customer-app page (also the installed app) shows the launch page instead
    app.get(['/user', '/user/*'], (req, res, next) => (comingSoon() && (!/\.\w+$/.test(req.path) || req.path === '/user/index.html') ? sendSoon(res) : next()));
    app.use(express.static(root, { index: false, setHeaders: (res, f) => { if (f.endsWith('sw.js')) res.set('Cache-Control', 'no-cache'); } }));
    // PhonePe sends the customer back here after paying; the customer app then checks the payment with the server
    app.all('/pay/return/:code', (req, res) => res.redirect(303, /^[A-Z0-9]{6,40}$/.test(req.params.code) ? `/user/#/payreturn/${req.params.code}` : '/user/#/orders'));
    // the customer app is the home page (guests can browse without logging in). Temporary redirect, so that switching
    // "coming soon" on or off never leaves browsers stuck on a remembered redirect.
    app.get('/', (req, res) => (comingSoon() ? sendSoon(res) : res.redirect(302, '/user/')));
    app.use(siteRoutes());      // public contact and policy pages (no login)
    for (const p of ['user', 'restaurant', 'rider', 'admin']) app.get([`/${p}`, `/${p}/*`], (req, res, next) => /\.\w+$/.test(req.path) ? next() : res.sendFile(path.join(root, p, 'index.html')));
  }
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const tooBig = err.type === 'entity.too.large', bad = err.type === 'entity.parse.failed' || err instanceof URIError || err.status === 400 || err.statusCode === 400;
    if (!tooBig && !bad) console.error('Unhandled error:', err.message);
    res.status(tooBig ? 413 : bad ? 400 : 500).json({ error: tooBig ? 'That file is too large.' : bad ? 'Invalid request.' : 'Something went wrong. Please try again.' });
  });
  return app;
}
