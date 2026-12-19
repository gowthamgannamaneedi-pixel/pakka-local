import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import crypto from 'node:crypto';
import webpush from 'web-push';
const env = process.env;
const isProd = env.NODE_ENV === 'production';
const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(max, Math.max(min, n)) : d; };
const isTest = env.NODE_ENV === 'test';
// Web Push "subject": Apple (iPhone/iPad) refuses every push (403 BadJwtToken) when it is not a plain mailto: address or https
// address on a real domain (e.g. "mailto: <a@b.com>", a .example or localhost address). Anything else falls back to the care address.
export const vapidSubject = (v) => { const s = String(v || '').trim();
  const ok = (/^mailto:[^\s<>@]+@[^\s<>@]+\.[a-z]{2,}$/i.test(s) || /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(s)) && !/localhost|\.(example|invalid|local|test)(\/|$)/i.test(s);
  return ok ? s : 'mailto:care@pakkalocal.online'; };

// SECRETS_DIR: a private folder (outside the app) where secrets are created on first start and kept, so nobody has to
// type or paste them anywhere (hosting panels without SSH). Values set in the environment always win.
const secretsDir = (env.SECRETS_DIR || '').trim();
// the code folder: replaced on every deployment on hosts such as Hostinger, so data and secrets must never live in it
const codeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const inside = (p) => { const r = path.relative(codeRoot, path.resolve(p)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
if (isProd && secretsDir && inside(secretsDir)) throw new Error(`SECRETS_DIR (${secretsDir}) is inside the app folder, which is replaced on every deployment. Point it to a folder outside the app, e.g. /home/USER/pakka-data.`);
function fileSecret(name, make) {
  if (!secretsDir) return null;
  const f = path.join(secretsDir, name);
  try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const v = make(); fs.writeFileSync(f, v + '\n', { mode: 0o600, flag: 'wx' }); return v;
}
if (!env.JWT_SECRET && secretsDir) env.JWT_SECRET = fileSecret('jwt-secret', () => crypto.randomBytes(48).toString('base64'));
// Staging test code (OTP_PROVIDER=testcode): generated once on the server when not set, so nobody types or sees it in the panel.
if (env.OTP_PROVIDER === 'testcode' && !env.TEST_OTP_CODE && secretsDir) env.TEST_OTP_CODE = fileSecret('test-otp-code', () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'));
if (!env.VAPID_PUBLIC_KEY && !env.VAPID_PRIVATE_KEY && secretsDir) {
  const k = JSON.parse(fileSecret('vapid.json', () => JSON.stringify(webpush.generateVAPIDKeys())));
  env.VAPID_PUBLIC_KEY = k.publicKey; env.VAPID_PRIVATE_KEY = k.privateKey;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// "a@x.com=+919876543210, b@y.com=9876543211" -> Map(email -> +91 phone). Malformed entries stop the app (never silently skipped).
function parseEmailAllow(v) {
  const m = new Map();
  for (const part of v.split(',').map((x) => x.trim()).filter(Boolean)) {
    const [email, phone] = part.split('=').map((x) => (x || '').trim());
    const ph = /^\d{10}$/.test(phone) ? '+91' + phone : phone;
    if (!EMAIL_RE.test(email || '') || !/^\+91[6-9]\d{9}$/.test(ph || '')) throw new Error('EMAIL_OTP_ALLOWLIST entries must look like tester@example.com=+91XXXXXXXXXX');
    m.set(email.toLowerCase(), ph);
  }
  return m;
}

function required(name) {
  const v = env[name];
  if (!v && isProd) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

// APP_ENV separates a real production deployment from a staging one (hosts usually run both with NODE_ENV=production).
const appEnv = env.APP_ENV || (isProd ? 'production' : isTest ? 'test' : 'development');
if (!['production', 'staging', 'development', 'test'].includes(appEnv)) throw new Error('APP_ENV must be production, staging, development or test');
if (appEnv !== 'production' && isProd && appEnv !== 'staging') throw new Error('With NODE_ENV=production, APP_ENV must be production or staging');

export const config = {
  isProd, isTest, appEnv, secretsDir,
  port: Number(env.PORT || 8080),
  dbPath: env.DB_PATH || (isProd ? '/var/data/pakka-local.sqlite' : './data/pakka-local.sqlite'),
  backupDir: env.BACKUP_DIR || (isProd ? '/var/data/backups' : './data/backups'),
  backupKeep: Math.max(1, Number(env.BACKUP_KEEP || 14)),
  // proxies in front of the app (Hostinger: its web server; add 1 if a CDN sits in front). Used for client IPs in rate limits.
  trustProxy: env.TRUST_PROXY === undefined ? 1 : /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY,
  jwtSecret: required('JWT_SECRET') || (isTest ? 'test-secret-test-secret-test-secret!' : (() => { throw new Error('JWT_SECRET required'); })()),
  allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  // renewed daily while in use (auth.js), so these are the limits for an app left unopened
  staffTokenTtl: '90d',      // riders / kitchens: renewed daily while used, so only 90 days without opening the app signs out
  adminTokenTtl: '7d',
  customerTokenTtl: '90d',
  // customer LOGIN codes (WhatsApp). All configurable; defaults are safe for production.
  otp: { ttlMs: num(env.OTP_TTL_SEC, 300, 60, 900) * 1000, maxAttempts: num(env.OTP_MAX_ATTEMPTS, 5, 3, 10), resendCooldownMs: num(env.OTP_RESEND_SEC, 45, 30, 300) * 1000,
    maxPerHour: num(env.OTP_MAX_PER_HOUR, 5, 3, 20), blockAfterFails: num(env.OTP_BLOCK_AFTER_FAILS, 10, 5, 50), blockMs: num(env.OTP_BLOCK_MIN, 30, 5, 1440) * 60_000 },
  uploadDir: env.UPLOAD_DIR || (isProd ? '/var/data/uploads' : './data/uploads'),
  // 'disabled' = no orders can be placed | 'sandbox' = simulated, never on production | 'razorpay' = Razorpay Standard Checkout | 'phonepe' = PhonePe Standard Checkout v2
  paymentProvider: env.PAYMENT_PROVIDER || (isProd ? 'disabled' : 'sandbox'),
  sandboxPhones: (env.SANDBOX_PAYMENT_PHONES || '').split(',').map((x) => x.trim()).filter(Boolean),
  // Map tiles (Leaflet). Production must name a provider whose terms allow this use; public OSM tiles are for development only.
  // MAP_TILE_URL=none turns the map off on any environment (status text only), e.g. to check the no-provider fallback locally.
  // weather for the customer app's look (optional). WEATHER_API_KEY = OpenWeatherMap key; empty = Open-Meteo (no key). WEATHER=off disables it.
  weather: { key: env.WEATHER_API_KEY || '', off: env.WEATHER === 'off' },
  map: { tileUrl: env.MAP_TILE_URL === 'none' ? '' : env.MAP_TILE_URL || (isProd ? '' : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'), attribution: env.MAP_TILE_ATTRIBUTION || '&copy; OpenStreetMap contributors' },
  // Road distance for distance-based delivery charges: a self-hosted OSRM engine (see docs/DISTANCE-PRICING.md). Empty = not set up.
  // OSRM_API_KEY: sent as X-Routing-Key when the engine sits behind a reverse proxy on another server (OSRM itself has no login).
  // ownRoads: our own road map of the delivery area (src/services/roads.js) for the tracking line; ROAD_MAP=off disables it. Never used for delivery charges.
  routing: { ownRoads: env.ROAD_MAP ? env.ROAD_MAP !== 'off' : !isTest, osrmUrl: (env.OSRM_URL || '').trim(), profile: env.OSRM_PROFILE || 'driving', timeoutMs: Number(env.OSRM_TIMEOUT_MS || 3000), apiKey: (env.OSRM_API_KEY || '').trim(),
    orsKey: (env.ORS_API_KEY || '').trim(), orsUrl: (env.ORS_URL || 'https://api.heigit.org/openrouteservice/v2').trim().replace(/\/$/, ''), orsProfile: env.ORS_PROFILE || 'driving-car', orsDailyLimit: Number(env.ORS_DAILY_LIMIT || 1800) },
  googleVerify: String(env.GOOGLE_SITE_VERIFICATION || '').trim(),      // Search Console: meta-tag token, or the googleXXXX.html file name
  serveFrontend: env.SERVE_FRONTEND === 'true' || (!isProd && !isTest),
  fcmFile: env.FCM_SERVICE_ACCOUNT_FILE || (secretsDir ? path.join(secretsDir, 'fcm-service-account.json') : ''),
  vapid: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: vapidSubject(env.VAPID_SUBJECT) },
  publicApiUrl: (env.PUBLIC_API_URL || '').replace(/\/$/, ''),
  publicSiteUrl: (env.PUBLIC_SITE_URL || '').replace(/\/$/, ''),
  // PhonePe: credentials from the PhonePe Business Dashboard > Developer Settings (test or live keys). PHONEPE_ENV=sandbox
  // (test mode, no real money) or production. Webhook username / password are the ones typed in the dashboard's Webhook tab.
  // Razorpay: Dashboard > Account & Settings > API Keys (rzp_test_... = test mode, no real money; rzp_live_... = live).
  // The secret stays on the server. RAZORPAY_WEBHOOK_SECRET is the secret typed when creating the webhook (optional).
  razorpay: { keyId: (env.RAZORPAY_KEY_ID || '').trim(), keySecret: (env.RAZORPAY_KEY_SECRET || '').trim(), webhookSecret: (env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    baseUrl: appEnv !== 'production' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(env.RAZORPAY_TEST_BASE_URL || '') ? env.RAZORPAY_TEST_BASE_URL : '' },
  phonepe: { env: String(env.PHONEPE_ENV || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox', clientId: (env.PHONEPE_CLIENT_ID || '').trim(), clientVersion: (env.PHONEPE_CLIENT_VERSION || '1').trim(),
    clientSecret: (env.PHONEPE_CLIENT_SECRET || '').trim(), webhookUser: env.PHONEPE_WEBHOOK_USER || '', webhookPass: env.PHONEPE_WEBHOOK_PASSWORD || '',
    // automated tests / a local test copy only: a pretend PhonePe server (never on the live site)
    baseUrl: appEnv !== 'production' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(env.PHONEPE_TEST_BASE_URL || '') ? env.PHONEPE_TEST_BASE_URL : '' },
  // free AI answers in the customer help assistant (optional; off without AI_API_KEY). Any OpenAI-style service works;
  // default is Groq's free plan with Meta's open Llama model. Limits keep it inside the free plan.
  // Google Play app (customer app as a Trusted Web Activity): its package name and the SHA-256 fingerprints of the keys it is
  // signed with (the upload key below; add Play's "App signing key" fingerprint from Play Console -> Test and release -> App integrity
  // to PLAY_APP_SHA256, comma separated). These are public values, not secrets: they are served at /.well-known/assetlinks.json.
  // Google Play review sign-in: Google's reviewers cannot receive our SMS, so ONE customer number may sign in with a fixed
  // 6-digit code (no SMS is sent). Off unless both are set in the hosting panel. Customer app only (never riders or staff).
  playReview: (() => { const ph = String(env.PLAY_REVIEW_PHONE || '').replace(/\D/g, '').slice(-10), code = String(env.PLAY_REVIEW_CODE || '').trim();
    return /^[6-9]\d{9}$/.test(ph) && /^\d{6}$/.test(code) ? { phone: '+91' + ph, code } : null; })(),
  play: { packageName: (env.PLAY_PACKAGE || 'com.pakkalocal.app').trim(),
    sha256: [...new Set(['40:F0:A2:31:45:7E:C8:16:E0:03:FB:B3:A7:B5:1C:D3:5D:08:09:3D:09:E9:2E:28:3C:36:95:D4:E2:58:B7:C9',
      ...String(env.PLAY_APP_SHA256 || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x))])] },
  ai: { key: isTest ? '' : (env.AI_API_KEY || '').trim(), url: (env.AI_API_URL || 'https://api.groq.com/openai/v1').trim(), model: (env.AI_MODEL || 'openai/gpt-oss-120b').trim(), backupModel: (env.AI_BACKUP_MODEL || 'openai/gpt-oss-20b').trim(),
    dailyLimit: Number(env.AI_DAILY_LIMIT) || 500, perHour: Number(env.AI_PER_CUSTOMER_HOUR) || 20 },
  otpProvider: isTest ? 'test' : (env.OTP_PROVIDER || 'whatsapp'),
  testOtp: { code: env.TEST_OTP_CODE, phones: (env.TEST_OTP_PHONES || '').split(',').map((x) => x.trim()).filter(Boolean) },
  // STAGING-ONLY e-mail login for allow-listed testers (EMAIL_OTP_ALLOWLIST="tester@example.com=+919876543210,...":
  // each address signs in as that phone number's customer account). Refused on production; WhatsApp stays the real login.
  emailOtp: { requested: env.EMAIL_OTP_ENABLED === '1', allow: parseEmailAllow(env.EMAIL_OTP_ALLOWLIST || ''), provider: isTest ? 'test' : (env.EMAIL_PROVIDER || 'brevo'),
    apiUrl: env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email', apiKey: (env.BREVO_API_KEY || '').trim(), from: (env.EMAIL_FROM || '').trim(), fromName: env.EMAIL_FROM_NAME || 'Pakka Local (staging)',
    ttlMs: 5 * 60_000, maxAttempts: 5, resendCooldownMs: 60_000, perHour: 6 },
  whatsapp: {
    token: (env.WHATSAPP_ACCESS_TOKEN || '').trim(), phoneId: (env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    template: (env.WHATSAPP_OTP_TEMPLATE_NAME || '').trim(), language: env.WHATSAPP_OTP_TEMPLATE_LANG || 'en_US', apiVersion: env.WHATSAPP_API_VERSION || 'v21.0',
    copyButton: env.WHATSAPP_OTP_COPY_BUTTON !== '0',                       // authentication templates with a "Copy code" button need the code there too
    appSecret: (env.WHATSAPP_APP_SECRET || '').trim(), verifyToken: (env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim()   // delivery reports (webhook)
  },
  // OTP_PROVIDER=msg91: WhatsApp login codes through MSG91 (authkey from MSG91 dashboard; number connected in MSG91 -> WhatsApp)
  msg91: {
    authKey: (env.MSG91_AUTH_KEY || '').trim(), number: (env.MSG91_WHATSAPP_NUMBER || '').replace(/\D/g, ''), template: (env.MSG91_WHATSAPP_TEMPLATE || '').trim(),
    language: env.MSG91_WHATSAPP_TEMPLATE_LANG || 'en', namespace: (env.MSG91_WHATSAPP_NAMESPACE || '').trim(), copyButton: env.MSG91_WHATSAPP_COPY_BUTTON !== '0'
  },
  // OTP_PROVIDER=fast2sms: WhatsApp login codes through Fast2SMS (API key from Fast2SMS -> API Key; Phone Number ID from
  // Fast2SMS -> WhatsApp Manager -> Numbers; template name from WhatsApp Manager -> Templates once it is APPROVED)
  fast2sms: {
    apiKey: (env.FAST2SMS_API_KEY || '').trim(), phoneNumberId: (env.FAST2SMS_WA_PHONE_NUMBER_ID || '').replace(/\D/g, ''),
    template: (env.FAST2SMS_WA_TEMPLATE_NAME || '').trim(), language: env.FAST2SMS_WA_TEMPLATE_LANG || 'en',
    apiVersion: env.FAST2SMS_WA_API_VERSION || 'v26.0', copyButton: env.FAST2SMS_WA_COPY_BUTTON !== '0'
  },
  // OTP_PROVIDER=startmessaging: SMS login codes through StartMessaging (no own DLT needed). API key from its dashboard ->
  // API Keys. Default template: "Your {{appName}} OTP is {{otp}}, valid for {{expiry}} minutes. ... Powered by Start Messaging."
  startMessaging: {
    apiKey: (env.STARTMESSAGING_API_KEY || '').trim(), templateId: (env.STARTMESSAGING_TEMPLATE_ID || '6990f1b1-6a28-4cb4-a8ed-35a450a6b59d').trim(),
    appName: (env.STARTMESSAGING_APP_NAME || 'Pakka Local').trim().slice(0, 30)
  }
};
// Real customers must always get a real WhatsApp code: the fixed test code is refused outright on production.
if (appEnv === 'production' && ['testcode', 'test'].includes(config.otpProvider)) throw new Error(`OTP_PROVIDER=${config.otpProvider} is not allowed when APP_ENV=production. Use OTP_PROVIDER=whatsapp.`);
config.whatsapp.configured = !!(config.whatsapp.token && config.whatsapp.phoneId && config.whatsapp.template);
config.msg91.configured = !!(config.msg91.authKey && config.msg91.number && config.msg91.template);
config.fast2sms.configured = !!(config.fast2sms.apiKey && config.fast2sms.phoneNumberId && config.fast2sms.template);
config.startMessaging.configured = !!(config.startMessaging.apiKey && config.startMessaging.templateId);
if (appEnv === 'production' && config.otpProvider === 'startmessaging' && !config.startMessaging.configured) console.warn('WARNING: StartMessaging SMS OTP is not configured (STARTMESSAGING_API_KEY). Customers cannot log in until it is.');
if (appEnv === 'production' && config.otpProvider === 'fast2sms' && !config.fast2sms.configured) console.warn('WARNING: Fast2SMS WhatsApp OTP is not configured (FAST2SMS_API_KEY, FAST2SMS_WA_PHONE_NUMBER_ID, FAST2SMS_WA_TEMPLATE_NAME). Customers cannot log in until it is.');
if (appEnv === 'production' && config.otpProvider === 'msg91' && !config.msg91.configured) console.warn('WARNING: MSG91 WhatsApp OTP is not configured (MSG91_AUTH_KEY, MSG91_WHATSAPP_NUMBER, MSG91_WHATSAPP_TEMPLATE). Customers cannot log in until it is.');
if (appEnv === 'production' && config.otpProvider === 'whatsapp' && !config.whatsapp.configured) console.warn('WARNING: WhatsApp OTP is not configured (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_OTP_TEMPLATE_NAME). Customers cannot log in until it is.');
if (isProd && config.otpProvider === 'testcode' && env.ALLOW_TEST_OTP !== '1') throw new Error('OTP_PROVIDER=testcode in production requires ALLOW_TEST_OTP=1 (pilot testing only)');
if (config.otpProvider === 'testcode' && !/^\d{6}$/.test(config.testOtp.code || '')) throw new Error('TEST_OTP_CODE must be 6 digits when OTP_PROVIDER=testcode');
if (isProd && config.otpProvider === 'test') throw new Error('OTP_PROVIDER=test is not allowed in production');
if (config.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
if (!['disabled', 'sandbox', 'phonepe', 'razorpay'].includes(config.paymentProvider)) throw new Error('PAYMENT_PROVIDER must be disabled, sandbox, razorpay or phonepe');
// Simulated payments can never run on a production deployment. There is deliberately no override flag.
if (appEnv === 'production' && config.paymentProvider === 'sandbox') throw new Error('PAYMENT_PROVIDER=sandbox is not allowed in production. Use PAYMENT_PROVIDER=disabled until a real payment gateway is integrated.');
if (appEnv === 'staging' && config.paymentProvider === 'sandbox' && !config.sandboxPhones.length) throw new Error('Staging sandbox payments require SANDBOX_PAYMENT_PHONES (comma-separated tester phone numbers).');
config.sandboxPayments = config.paymentProvider === 'sandbox' && appEnv !== 'production';
// PhonePe is used only when all three keys are set. In test mode (sandbox) only tester numbers may order, as with simulated payments.
config.onlinePayments = (config.paymentProvider === 'phonepe' && !!(config.phonepe.clientId && config.phonepe.clientSecret))
  || (config.paymentProvider === 'razorpay' && !!(config.razorpay.keyId && config.razorpay.keySecret));
// test mode of the online gateway (PhonePe sandbox / Razorpay rzp_test_ keys): only tester numbers may order
config.gatewayTest = config.onlinePayments && (config.paymentProvider === 'phonepe' ? config.phonepe.env === 'sandbox' : !config.razorpay.keyId.startsWith('rzp_live_'));
config.phonepeTest = config.gatewayTest;
if (config.paymentProvider === 'razorpay' && !config.onlinePayments) console.warn('PAYMENT_PROVIDER=razorpay but RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set: ordering stays closed.');
if (config.paymentProvider === 'phonepe' && !config.onlinePayments) console.warn('PAYMENT_PROVIDER=phonepe but PHONEPE_CLIENT_ID / PHONEPE_CLIENT_SECRET are not set: ordering stays closed.');
// Dummy test accounts are a staging aid only: no override exists for production.
config.stagingTestAccounts = (env.STAGING_TEST_ACCOUNTS || '').trim();
if (config.stagingTestAccounts && !['1', 'remove'].includes(config.stagingTestAccounts)) throw new Error('STAGING_TEST_ACCOUNTS must be 1 or remove.');
if (appEnv === 'production' && config.stagingTestAccounts) throw new Error('STAGING_TEST_ACCOUNTS is for staging testing only and is refused when APP_ENV=production.');
// E-mail login is a staging test aid only: no override exists for production.
if (appEnv === 'production' && config.emailOtp.requested) throw new Error('EMAIL_OTP_ENABLED is for staging testing only and is refused when APP_ENV=production.');
if (config.emailOtp.requested && !config.emailOtp.allow.size) throw new Error('EMAIL_OTP_ENABLED=1 needs EMAIL_OTP_ALLOWLIST (tester emails).');
if (config.emailOtp.requested && config.emailOtp.provider === 'brevo' && !EMAIL_RE.test(config.emailOtp.from)) throw new Error('EMAIL_OTP_ENABLED=1 needs EMAIL_FROM (the sender address verified in Brevo).');
config.emailOtp.enabled = config.emailOtp.requested && appEnv !== 'production';

// Data must live outside the deployed code: hosts such as Hostinger replace the whole app folder on every deployment,
// which would silently delete the database, uploads and backups. Refused on production/staging; no override.
if (isProd) for (const [k, v] of [['DB_PATH', config.dbPath], ['UPLOAD_DIR', config.uploadDir], ['BACKUP_DIR', config.backupDir]])
  if (inside(v)) throw new Error(`${k} (${v}) is inside the app folder, which is replaced on every deployment. Point it to a folder outside the app, e.g. /home/USER/pakka-data.`);
// A routing engine on another machine must be reached over HTTPS (coordinates of customers travel in the URL).
if (isProd && config.routing.osrmUrl && !/^https:\/\//.test(config.routing.osrmUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(config.routing.osrmUrl))
  throw new Error('OSRM_URL must use https:// unless the engine runs on the same machine (127.0.0.1).');
