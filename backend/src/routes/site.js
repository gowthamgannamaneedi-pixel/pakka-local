// Public contact and policy pages, rendered on the server as plain HTML (no login, no JavaScript needed). The customer app
// (/user/, open to guests) shows the restaurants, menus and prices; these pages carry the address, phone, e-mail and policies.
import { Router } from 'express';
import { config } from '../config.js';

// business details shown on every page (must match the payment-gateway KYC)
export const BUSINESS = {
  name: 'Pakka Local',
  phone: '+91 89771 02457',
  phoneHref: '+918977102457',
  email: 'care@pakkalocal.online',
  address: '',      // full postal address with PIN code
  instagram: 'https://www.instagram.com/pakkalocalfooddelivery/',
};

const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const YEAR = () => new Date().getFullYear();

const NAV = [['/user/', 'Home'], ['/contact', 'Contact'], ['/user/', 'Order now']];
const POLICIES = [['/terms', 'Terms & conditions'], ['/privacy', 'Privacy policy'], ['/refund-policy', 'Refund & cancellation'], ['/delivery-policy', 'Delivery policy'], ['/delete-account', 'Delete account']];

function page({ title, desc, path, body }) {
  const b = BUSINESS;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<title>${e(title)}</title><meta name="description" content="${e(desc)}"><link rel="canonical" href="https://pakkalocal.online${e(path)}">
<meta property="og:site_name" content="${e(b.name)}"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(desc)}"><meta property="og:image" content="https://pakkalocal.online/assets/icon-512.png">
<meta name="theme-color" content="#d4500f"><link rel="icon" type="image/png" href="/assets/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site/site.css"></head><body>
<header class="top"><div class="wrap"><a class="brand" href="/user/"><img src="/assets/logo.png" alt="" width="36" height="36"><b>${e(b.name)}</b></a>
<nav>${NAV.map(([h, t]) => `<a href="${h}"${h === '/user/' ? ' class="cta"' : ''}>${t}</a>`).join('')}</nav></div></header>
<main>${body}</main>
<footer class="foot"><div class="wrap cols">
<div><div class="brand"><img src="/assets/logo.png" alt="" width="32" height="32"><b>${e(b.name)}</b></div><p>Food delivery from local kitchens to your PG, hostel or college.</p></div>
<div><h4>Contact us</h4><address>${b.address ? `<span>${e(b.address)}</span>` : ''}
<span>Phone: <a href="tel:${b.phoneHref}">${e(b.phone)}</a></span><span>Email: <a href="mailto:${e(b.email)}">${e(b.email)}</a></span>
<span>Instagram: <a href="${e(b.instagram)}" rel="noopener noreferrer" target="_blank">@pakkalocalfooddelivery</a></span></address></div>
<div><h4>Policies</h4>${POLICIES.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</div>
</div><p class="copy wrap">© ${YEAR()} ${e(b.name)}. All rights reserved.</p></footer></body></html>`;
}

const doc = (path, title, desc, html) => page({ title: `${title} – Pakka Local`, desc, path, body: `<article class="wrap doc"><h1>${title}</h1><p class="upd">Last updated: 26 November 2026</p>${html}</article>` });
const contactLines = () => `<ul class="contact">${BUSINESS.address ? `<li><b>Address</b>${e(BUSINESS.address)}</li>` : ''}<li><b>Phone</b><a href="tel:${BUSINESS.phoneHref}">${e(BUSINESS.phone)}</a></li><li><b>Email</b><a href="mailto:${e(BUSINESS.email)}">${e(BUSINESS.email)}</a></li></ul>`;

const PAGES = {
  '/contact': () => doc('/contact', 'Contact us', 'Contact Pakka Local: address, phone and email.', `<p>We’re happy to help with orders, payments, refunds and partnerships.</p>${contactLines()}
<p>Customers with an order can also use <b>Help &amp; support</b> in the app for the fastest answer.</p>`),
  '/terms': () => doc('/terms', 'Terms &amp; conditions', 'Terms and conditions for using Pakka Local.', `
<p>These terms apply when you use the ${e(BUSINESS.name)} website and app (pakkalocal.online). By placing an order you agree to them.</p>
<h2>Our service</h2><p>${e(BUSINESS.name)} lets you order food from partner restaurants (kitchens) near you and have it delivered by our delivery partners. The food is prepared by the restaurant.</p>
<h2>Accounts</h2><p>You sign in with your mobile number and a one-time code. Keep your phone secure; you are responsible for orders placed from your account.</p>
<h2>Prices and payment</h2><p>Dish prices are shown on the menu in Indian Rupees. Your bill shows the dish prices, the delivery charge (based on distance) and any discount before you pay. We accept online payment only (UPI, cards and other methods offered at checkout); cash on delivery is not available. An order is confirmed only after the payment succeeds.</p>
<h2>Delivery</h2><p>We deliver only inside our service area. Delivery times are estimates. See our <a href="/delivery-policy">Delivery policy</a>.</p>
<h2>Cancellations and refunds</h2><p>See our <a href="/refund-policy">Refund &amp; cancellation policy</a>.</p>
<h2>Your conduct</h2><p>Please give a correct address and phone number, be available to receive the order, and treat restaurant and delivery staff with respect. We may suspend accounts that misuse the service.</p>
<h2>Liability</h2><p>Restaurants are responsible for the food they prepare, including ingredients and allergens. If something is wrong with your order, contact us and we will help resolve it.</p>
<h2>Changes</h2><p>We may update these terms; the latest version is always on this page.</p>
<h2>Contact</h2>${contactLines()}`),
  '/privacy': () => doc('/privacy', 'Privacy policy', 'How Pakka Local collects, uses, shares and deletes your information.', `
<p>This policy explains what information ${e(BUSINESS.name)} (the website pakkalocal.online and the Pakka Local Android app) collects, why, who it is shared with, and how you can delete it. Last updated: 9 December 2026.</p>
<h2>What we collect</h2><ul>
<li><b>Name and mobile number</b>: to sign you in with a one-time code sent by SMS, and to contact you about your orders.</li>
<li><b>Delivery addresses</b>: the place you choose (for example a hostel or PG on our list) and the details you add (building, room, landmark, instructions).</li>
<li><b>Location</b>: only if you allow it, your phone’s precise location when you choose “use my location” for a delivery address, to deliver there and calculate the delivery charge. We do not track your location in the background.</li>
<li><b>Orders and payments</b>: what you order, amounts, and payment and refund status. Card numbers, UPI PINs and bank passwords are never seen or stored by us; payments are handled by the payment provider. For a refund to UPI, the UPI ID you give us.</li>
<li><b>Messages and photos</b>: what you send to our support team or the help assistant, and photos you attach to a complaint.</li>
<li><b>Ratings</b> you give to orders, and your e-mail address if you add one for receipts.</li>
<li><b>Device and notification data</b>: a notification token so we can send order updates to your device, and basic technical logs (such as IP address and time) to keep the service secure.</li></ul>
<p>We do not use advertising IDs, we do not show ads, and we do not use third-party analytics or tracking.</p>
<h2>How we use it</h2><p>To take and deliver your orders, share the needed details with the restaurant and delivery partner handling your order, send order updates, process refunds, answer support requests, prevent fraud and keep the service secure. We may also send you offers from Pakka Local as app notifications; you can turn notifications off in your phone’s settings.</p>
<h2>Sharing</h2><p>We do not sell your personal information. We share only what is needed:</p><ul>
<li>With the <b>restaurant</b> and the <b>delivery partner</b> handling your order: your name, the delivery place and details, and a way to reach you about that order.</li>
<li>With <b>service providers</b> who work for us: payments (Razorpay, PhonePe), SMS for sign-in codes, e-mail, push notifications (Google Firebase Cloud Messaging / web push), maps and routing (to measure distances and show the route), and hosting (Hostinger).</li>
<li>With the <b>AI service</b> behind the help assistant (Groq), when the built-in answers can’t help: only the text of your question and the order facts needed to answer it (such as status and amount). Your name, mobile number and address are never sent.</li>
<li>When the law requires it.</li></ul>
<h2>Security</h2><p>All data is sent over encrypted connections (HTTPS). Access to personal data is limited to the people who need it, and admin access is protected by a second sign-in step.</p>
<h2>Keeping and deleting your data</h2><p>You can <b>delete your account yourself</b>: in the app open <b>Account → Delete my account</b>. If you no longer have the app, open <a href="/delete-account">pakkalocal.online/delete-account</a> for the steps, or write to <a href="mailto:${e(BUSINESS.email)}">${e(BUSINESS.email)}</a> from anywhere.</p>
<p>When you delete your account we immediately delete your name, mobile number, e-mail, saved addresses, delivery details and location, refund UPI details and notification devices, and sign you out everywhere. The bills of past orders (items and amounts, without your name, number or address) and support conversations are kept as long as tax, accounting and dispute rules require. Security logs (times, IP addresses and an account number, without your name or mobile number) are kept to protect the service.</p>
<p>While you keep your account, you can change your name in the app at any time.</p>
<h2>Children</h2><p>Pakka Local is not meant for children under 13, and we do not knowingly collect their information.</p>
<h2>Changes</h2><p>If we change this policy we update this page and the date above.</p>
<h2>Contact</h2>${contactLines()}`),
  '/delete-account': () => doc('/delete-account', 'Delete your Pakka Local account', 'How to delete your Pakka Local account and data.', `
<p>You can delete your ${e(BUSINESS.name)} account and personal data at any time, from the Android app or this website. You don’t need to reinstall the app.</p>
<h2>Steps</h2><ol>
<li>Open the Pakka Local app, or <a href="/user/#/account">pakkalocal.online/user</a> in any browser.</li>
<li>Sign in with your mobile number (we send a one-time code by SMS).</li>
<li>Go to <b>Account</b> and tap <b>Delete my account</b> at the bottom.</li>
<li>Type <b>DELETE</b> and confirm. Your account is deleted at once.</li></ol>
<p>Can’t sign in any more (for example you lost the number)? E-mail <a href="mailto:${e(BUSINESS.email)}?subject=Delete%20my%20account">${e(BUSINESS.email)}</a> from your e-mail with the mobile number of the account. We confirm it is yours and delete it within 7 days.</p>
<h2>What is deleted</h2><ul><li>Your name, mobile number and e-mail</li><li>Saved addresses, delivery details and location</li><li>UPI details given for refunds</li><li>Notification devices; you are signed out everywhere</li></ul>
<h2>What is kept, and why</h2><ul><li>Bills of past orders (items and amounts only, without your name, number or address) and support conversations, as long as tax, accounting and dispute rules require.</li><li>Security logs (times, IP addresses and an account number, without your name or mobile number).</li></ul>
<p>An order still on its way, or a refund we are still paying you, must finish first; the app tells you if that is the case.</p>
<p>See also our <a href="/privacy">privacy policy</a>.</p>`),
  '/refund-policy': () => doc('/refund-policy', 'Refund &amp; cancellation policy', 'Refund and cancellation policy of Pakka Local.', `
<h2>Cancellations</h2><p>Because restaurants start preparing food as soon as an order is paid, customers cannot cancel an order themselves. If you have a problem, contact us right away through Help &amp; support in the app, by phone or by e-mail, and we will review it.</p>
<p>An order may be cancelled by the restaurant (for example, if an item is unavailable) or by ${e(BUSINESS.name)} (for example, if it cannot be delivered).</p>
<h2>Refunds</h2><ul><li>If an order is rejected by the restaurant or cancelled by us, you get a <b>full refund</b> of the amount paid.</li><li>If a payment was taken but the order was not created, the full amount is refunded.</li><li>For missing, wrong or damaged items, contact us within 24 hours with your order number; after review we refund the affected amount.</li></ul>
<p>Refunds are sent to the UPI ID you give in the app or to the original payment method, usually within <b>5–7 working days</b> of approval.</p>
<h2>Contact</h2>${contactLines()}`),
  '/delivery-policy': () => doc('/delivery-policy', 'Delivery policy', 'Delivery area, charges and times of Pakka Local.', `
<h2>Where we deliver</h2><p>We deliver to PGs, hostels, colleges and homes inside our service area. If an address is outside it, the app tells you before you pay.</p>
<h2>Delivery charge</h2><p>The delivery charge depends on the distance between the restaurant and your address. It is shown in your bill before payment. Any discount or free-delivery offer is applied in the same bill.</p>
<h2>Delivery time</h2><p>The app shows an estimated delivery time for your order before you pay, and you can track the rider live. Times can be longer in bad weather or at peak hours.</p>
<h2>Receiving your order</h2><p>Please keep your phone reachable. The rider may ask for the delivery code shown in your app to hand over the order.</p>
<h2>Contact</h2>${contactLines()}`),
};

// ---- search engines: home-page text and the sitemap. The separate restaurant and area web pages were removed (owner, 6 Dec 2026). ----
const SITE = 'https://pakkalocal.online';
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'restaurant';

// visible restaurants only (approved and shown by the admin, the same rule as the customer app); each gets a stable slug
export function publicRestaurants(db) {
  const rows = db.prepare(`SELECT id, name, description, cuisine, address, image_path, logo_path, markup_paise, rating, rating_count, created_at
    FROM restaurants WHERE approved=1 AND admin_visible=1 ORDER BY id`).all();
  const used = new Set();
  for (const x of rows) { let s = slugify(x.name); if (used.has(s)) s = `${s}-${x.id}`; used.add(s); x.slug = s; }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
// place names from the delivery locations' Area field, cleaned for public pages: "College Aziznagar", "NEAR IITA Moinabad" -> Aziznagar, Moinabad
const KIND = /^(college|school|supermarket|hostel|pg|near|opp\.?|opposite|beside|iita|temple)\s+/i;
const cleanArea = (a) => { let x = String(a || '').trim().replace(/\s+/g, ' '); for (let i = 0; i < 4 && KIND.test(x); i++) x = x.replace(KIND, ''); return x.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (w) => w.toLowerCase()); };
const areasOf = (db) => { let raw = []; try { raw = db.prepare("SELECT DISTINCT area FROM delivery_locations WHERE active=1 AND area IS NOT NULL AND trim(area)<>''").pluck().all(); } catch { raw = []; }
  const seen = new Map(); for (const a of raw) { const c = cleanArea(a); if (c.length >= 3 && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c); } return [...seen.values()].sort(); };
// readable text placed inside the customer app's #root: shown while the app loads and replaced by it (search engines read it too)
export function userHomeSeo(db) {
  const list = publicRestaurants(db), areas = areasOf(db);
  return `<div class="seo-pre"><h1>Pakka Local – food delivery from local kitchens in Hyderabad</h1>
<p>Order hot food from restaurants near your PG, hostel or college${areas.length ? ` in ${e(areas.join(', '))}` : ''}. Biryani, curries, starters, fast food, desserts and more, paid online and delivered by our riders with live order tracking.</p>
${list.length ? `<h2>Restaurants</h2><ul>${list.map((x) => `<li><a href="/user/#/r/${x.id}">${e(x.name)}</a>${x.cuisine ? ` – ${e(x.cuisine)}` : ''}</li>`).join('')}</ul>` : ''}
${areas.length ? `<h2>Areas we deliver to</h2><ul>${areas.map((a) => `<li>Food delivery in ${e(a)}</li>`).join('')}</ul>` : ''}
<h2>How it works</h2><ol><li>Pick a restaurant and add dishes to your cart.</li><li>Pay online (UPI, card, net banking or wallet).</li><li>Track your rider live until the food reaches you.</li></ol>
<p><a href="/contact">Contact</a> · <a href="/delivery-policy">Delivery policy</a> · <a href="/refund-policy">Refunds</a></p></div>`;
}

function sitemap(db) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [[`${SITE}/user/`, 'daily', '1.0', today],
    [`${SITE}/contact`, null, '0.6'], ...['/terms', '/privacy', '/refund-policy', '/delivery-policy', '/delete-account'].map((p) => [SITE + p, null, '0.4'])];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, f, p, d]) => `  <url><loc>${e(u)}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}${f ? `<changefreq>${f}</changefreq>` : ''}<priority>${p}</priority></url>`).join('\n')}\n</urlset>\n`;
}

// The last 30 fetches of the app-link file (time and browser name only, no IP address), for the admin check that shows
// whether Google's link checker reaches this server. Kept in memory; cleared on restart.
export const assetLinkHits = [];
export function siteRoutes(db, { googleVerify = '' } = {}) {
  const r = Router();
  const send = (res, html) => res.set('Cache-Control', 'public, max-age=300').type('html').send(html);
  for (const [p, fn] of Object.entries(PAGES)) r.get(p, (req, res) => send(res, fn()));
  // Digital Asset Links: proves the Pakka Local Android app belongs to this site, so it opens full screen (no browser bar)
  r.get('/.well-known/assetlinks.json', (req, res, next) => { assetLinkHits.unshift({ at: new Date().toISOString(), ua: String(req.get('user-agent') || '').slice(0, 160) }); assetLinkHits.length = Math.min(assetLinkHits.length, 30); next(); });
  r.get('/.well-known/assetlinks.json', (req, res) => res.set('Cache-Control', 'public, max-age=3600').json([{ relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: config.play.packageName, sha256_cert_fingerprints: config.play.sha256 } }]));
  if (db) {
    // Owner's choice (6 Dec 2026): no separate web pages for restaurants or areas; old links and Google results open the app.
    const toApp = (res, hash = '') => res.set('Cache-Control', 'public, max-age=300').redirect(301, `/user/${hash}`);
    r.get('/restaurants', (req, res) => toApp(res));
    r.get('/restaurants/:slug', (req, res) => { const x = publicRestaurants(db).find((y) => y.slug === req.params.slug); toApp(res, x ? `#/r/${x.id}` : ''); });
    r.get('/food-delivery/:slug', (req, res) => toApp(res));
    r.get('/sitemap.xml', (req, res) => res.set('Cache-Control', 'public, max-age=3600').type('application/xml').send(sitemap(db)));
  }
  // Google Search Console "HTML file" check: GOOGLE_SITE_VERIFICATION=google1234abcd.html serves that file
  if (/^google[a-z0-9]+\.html$/i.test(googleVerify)) r.get(`/${googleVerify}`, (req, res) => res.type('html').send(`google-site-verification: ${googleVerify}`));
  return r;
}
