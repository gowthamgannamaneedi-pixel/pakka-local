// Public contact and policy pages, rendered on the server as plain HTML (no login, no JavaScript needed). The customer app
// (/user/, open to guests) shows the restaurants, menus and prices; these pages carry the address, phone, e-mail and policies.
import { Router } from 'express';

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

const NAV = [['/user/', 'Home'], ['/restaurants', 'Restaurants'], ['/contact', 'Contact'], ['/user/', 'Order now']];
const POLICIES = [['/terms', 'Terms & conditions'], ['/privacy', 'Privacy policy'], ['/refund-policy', 'Refund & cancellation'], ['/delivery-policy', 'Delivery policy']];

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
  '/privacy': () => doc('/privacy', 'Privacy policy', 'How Pakka Local collects and uses your information.', `
<p>This policy explains what information ${e(BUSINESS.name)} collects and how we use it.</p>
<h2>What we collect</h2><ul><li>Your name and mobile number (to sign you in and contact you about orders).</li><li>Delivery addresses and, if you allow it, your location (to deliver your order and calculate the delivery charge).</li><li>Order and payment status (we do not store your card or UPI PIN; payments are handled by the payment provider).</li><li>Messages you send to our support team.</li></ul>
<h2>How we use it</h2><p>To take and deliver your orders, share the needed details with the restaurant and delivery partner for your order, send order updates, process refunds, provide support and keep the service secure.</p>
<h2>Sharing</h2><p>We share only what is needed with the restaurant and delivery partner handling your order, and with service providers (payments, SMS, e-mail, hosting). We do not sell your personal information.</p>
<h2>Your choices</h2><p>You can update your name and addresses in the app, turn off promotional notifications, or ask us to delete your account by writing to <a href="mailto:${e(BUSINESS.email)}">${e(BUSINESS.email)}</a>.</p>
<h2>Security</h2><p>We use secure connections (HTTPS) and limit access to personal data to people who need it.</p>
<h2>Contact</h2>${contactLines()}`),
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

// ---- search engines: restaurant pages, home-page text and the sitemap (built from the live menus) ----
const SITE = 'https://pakkalocal.online';
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'restaurant';
const rupees = (p) => `₹${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const fileUrl = (p) => `/api/files/public/${encodeURIComponent(p)}`;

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
export const areaSlug = (a) => slugify(a);
function menuOf(db, rest) {
  const items = db.prepare('SELECT name, description, image_path, base_price_paise, markup_paise, diet, category_id FROM food_items WHERE restaurant_id=? AND deleted=0 AND available=1 ORDER BY name').all(rest.id)
    .map((i) => ({ ...i, price: i.base_price_paise + (i.markup_paise ?? rest.markup_paise ?? 0) }));
  const cats = db.prepare('SELECT id, name FROM food_categories WHERE restaurant_id=? ORDER BY sort_order, name').all(rest.id);
  const groups = cats.map((c) => ({ name: c.name, items: items.filter((i) => i.category_id === c.id) })).filter((g) => g.items.length);
  const rest2 = items.filter((i) => !cats.some((c) => c.id === i.category_id));
  if (rest2.length) groups.push({ name: groups.length ? 'More dishes' : 'Menu', items: rest2 });
  return groups;
}
const diet = (d) => (d === 'veg' ? '<span class="dt veg" title="Veg">Veg</span>' : d === 'egg' ? '<span class="dt egg" title="Egg">Egg</span>' : d ? '<span class="dt nv" title="Non-veg">Non-veg</span>' : '');

function restaurantPage(db, rest) {
  const groups = menuOf(db, rest), n = groups.reduce((a, g) => a + g.items.length, 0);
  const order = `/user/#/r/${rest.id}`, cuisine = rest.cuisine ? `${rest.cuisine} food` : 'food';
  const top = groups.flatMap((g) => g.items).slice(0, 4).map((i) => i.name).join(', ');
  const desc = `Order ${cuisine} from ${rest.name} online with Pakka Local${top ? `: ${top} and more` : ''}. Delivered to your PG, hostel or college with live tracking.`.slice(0, 300);
  const ld = { '@context': 'https://schema.org', '@type': 'Restaurant', '@id': `${SITE}/restaurants/${rest.slug}#restaurant`, name: rest.name, url: `${SITE}/restaurants/${rest.slug}`,
    ...(rest.cuisine ? { servesCuisine: rest.cuisine } : {}), ...(rest.address ? { address: { '@type': 'PostalAddress', streetAddress: rest.address, addressLocality: 'Hyderabad', addressCountry: 'IN' } } : {}),
    ...(rest.image_path ? { image: SITE + fileUrl(rest.image_path) } : {}), ...(rest.rating && rest.rating_count >= 5 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(rest.rating).toFixed(1), ratingCount: rest.rating_count } } : {}),
    hasMenu: { '@type': 'Menu', hasMenuSection: groups.map((g) => ({ '@type': 'MenuSection', name: g.name, hasMenuItem: g.items.map((i) => ({ '@type': 'MenuItem', name: i.name, ...(i.description ? { description: i.description } : {}), offers: { '@type': 'Offer', price: (i.price / 100).toFixed(2), priceCurrency: 'INR' } })) })) },
    potentialAction: { '@type': 'OrderAction', target: SITE + order, deliveryMethod: 'http://purl.org/goodrelations/v1#DeliveryModeOwnFleet' } };
  const body = `<section class="hero rh"><div class="wrap"><p class="crumb"><a href="/restaurants">Restaurants</a> › ${e(rest.name)}</p>
<h1>${e(rest.name)}</h1><p class="lead">${e(rest.description || `${rest.cuisine ? `${rest.cuisine} ` : ''}kitchen on Pakka Local.`)}</p>
<p class="meta">${rest.cuisine ? `<span>${e(rest.cuisine)}</span>` : ''}<span>${n} dishes</span><span>Online payment only</span><span>Live order tracking</span></p>
<div class="btns"><a class="btn" href="${order}">Order from ${e(rest.name)}</a><a class="btn ghost" href="/user/">See all restaurants</a></div></div></section>
<div class="wrap menu">${groups.map((g) => `<section><h2>${e(g.name)}</h2><ul class="dishes">${g.items.map((i) => `<li>${i.image_path ? `<img src="${fileUrl(i.image_path)}" alt="${e(i.name)}" loading="lazy" width="88" height="88">` : ''}<div><h3>${e(i.name)} ${diet(i.diet)}</h3>${i.description ? `<p>${e(i.description)}</p>` : ''}</div><b>${rupees(i.price)}</b></li>`).join('')}</ul></section>`).join('') || '<p>The menu is being updated. Please check the app.</p>'}
<p class="note">Prices are menu prices in Indian Rupees. The delivery charge depends on distance and is shown in your bill before you pay.</p>
<p><a class="btn" href="${order}">Order now</a></p></div>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
  return page({ title: `${rest.name} – order ${cuisine} online | Pakka Local`, desc, path: `/restaurants/${rest.slug}`, body });
}

function restaurantsIndex(db) {
  const list = publicRestaurants(db), areas = areasOf(db);
  const body = `<section class="hero"><div class="wrap"><h1>Restaurants on Pakka Local</h1><p class="lead">Order from local kitchens and get hot food delivered to your PG, hostel or college${areas.length ? ` in ${e(areas.join(', '))}` : ' in Hyderabad'}.</p>
<div class="btns"><a class="btn" href="/user/">Open the app</a></div>${areas.length ? `<p class="meta" style="margin-top:14px">${areas.map((a) => `<a href="/food-delivery/${areaSlug(a)}"><span>Food delivery in ${e(a)}</span></a>`).join('')}</p>` : ''}</div></section>
<div class="wrap"><ul class="rlist">${list.map((x) => `<li><a href="/restaurants/${x.slug}">${x.image_path ? `<img src="${fileUrl(x.image_path)}" alt="" loading="lazy" width="96" height="96">` : ''}<span><b>${e(x.name)}</b>${x.cuisine ? `<small>${e(x.cuisine)}</small>` : ''}</span></a></li>`).join('')}</ul></div>`;
  return page({ title: 'Restaurants – order food online | Pakka Local', desc: `Local restaurants delivering with Pakka Local: ${list.map((x) => x.name).join(', ')}.`.slice(0, 300), path: '/restaurants', body });
}

function areaPage(db, area) {
  const list = publicRestaurants(db), slug = areaSlug(area);
  const body = `<section class="hero"><div class="wrap"><p class="crumb"><a href="/restaurants">Restaurants</a> › ${e(area)}</p><h1>Food delivery in ${e(area)}</h1>
<p class="lead">Order hot food from local kitchens and get it delivered to your PG, hostel, college or home in ${e(area)}. Pay online and track your rider live.</p>
<div class="btns"><a class="btn" href="/user/">Order now</a></div></div></section>
<div class="wrap"><h2>Restaurants delivering to ${e(area)}</h2><ul class="rlist">${list.map((x) => `<li><a href="/restaurants/${x.slug}">${x.image_path ? `<img src="${fileUrl(x.image_path)}" alt="" loading="lazy" width="96" height="96">` : ''}<span><b>${e(x.name)}</b>${x.cuisine ? `<small>${e(x.cuisine)}</small>` : ''}</span></a></li>`).join('')}</ul>
<h2>How it works</h2><ol><li>Open Pakka Local and choose your PG, hostel or college in ${e(area)}.</li><li>Pick dishes and pay online (UPI, card, net banking or wallet).</li><li>Track your rider live until the food reaches you.</li></ol>
<p class="note">The delivery charge depends on distance and is shown in your bill before you pay.</p></div>
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FoodService', name: 'Pakka Local', url: `${SITE}/food-delivery/${slug}`, areaServed: { '@type': 'Place', name: `${area}, Hyderabad, Telangana` }, potentialAction: { '@type': 'OrderAction', target: `${SITE}/user/` } }).replace(/</g, '\u003c')}</script>`;
  return page({ title: `Food delivery in ${area} – order online | Pakka Local`, desc: `Food delivery in ${area}, Hyderabad: order from ${list.slice(0, 4).map((x) => x.name).join(', ')} and more with Pakka Local. Online payment, live tracking.`.slice(0, 300), path: `/food-delivery/${slug}`, body });
}

// readable text placed inside the customer app's #root: shown while the app loads and replaced by it (search engines read it too)
export function userHomeSeo(db) {
  const list = publicRestaurants(db), areas = areasOf(db);
  return `<div class="seo-pre"><h1>Pakka Local – food delivery from local kitchens in Hyderabad</h1>
<p>Order hot food from restaurants near your PG, hostel or college${areas.length ? ` in ${e(areas.join(', '))}` : ''}. Biryani, curries, starters, fast food, desserts and more, paid online and delivered by our riders with live order tracking.</p>
${list.length ? `<h2>Restaurants</h2><ul>${list.map((x) => `<li><a href="/restaurants/${x.slug}">${e(x.name)}</a>${x.cuisine ? ` – ${e(x.cuisine)}` : ''}</li>`).join('')}</ul>` : ''}
${areas.length ? `<h2>Areas we deliver to</h2><ul>${areas.map((a) => `<li><a href="/food-delivery/${areaSlug(a)}">Food delivery in ${e(a)}</a></li>`).join('')}</ul>` : ''}
<h2>How it works</h2><ol><li>Pick a restaurant and add dishes to your cart.</li><li>Pay online (UPI, card, net banking or wallet).</li><li>Track your rider live until the food reaches you.</li></ol>
<p><a href="/contact">Contact</a> · <a href="/delivery-policy">Delivery policy</a> · <a href="/refund-policy">Refunds</a></p></div>`;
}

function sitemap(db) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [[`${SITE}/user/`, 'daily', '1.0', today], [`${SITE}/restaurants`, 'daily', '0.9', today],
    ...publicRestaurants(db).map((x) => [`${SITE}/restaurants/${x.slug}`, 'daily', '0.8', today]),
    ...areasOf(db).map((a) => [`${SITE}/food-delivery/${areaSlug(a)}`, 'weekly', '0.8', today]),
    [`${SITE}/contact`, null, '0.6'], ...['/terms', '/privacy', '/refund-policy', '/delivery-policy'].map((p) => [SITE + p, null, '0.4'])];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, f, p, d]) => `  <url><loc>${e(u)}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}${f ? `<changefreq>${f}</changefreq>` : ''}<priority>${p}</priority></url>`).join('\n')}\n</urlset>\n`;
}

export function siteRoutes(db, { googleVerify = '' } = {}) {
  const r = Router();
  const send = (res, html) => res.set('Cache-Control', 'public, max-age=300').type('html').send(html);
  for (const [p, fn] of Object.entries(PAGES)) r.get(p, (req, res) => send(res, fn()));
  if (db) {
    r.get('/restaurants', (req, res) => send(res, restaurantsIndex(db)));
    r.get('/restaurants/:slug', (req, res, next) => { const x = publicRestaurants(db).find((y) => y.slug === req.params.slug); return x ? send(res, restaurantPage(db, x)) : next(); });
    r.get('/food-delivery/:slug', (req, res, next) => { const a = areasOf(db).find((x) => areaSlug(x) === req.params.slug); return a ? send(res, areaPage(db, a)) : next(); });
    r.get('/sitemap.xml', (req, res) => res.set('Cache-Control', 'public, max-age=3600').type('application/xml').send(sitemap(db)));
  }
  // Google Search Console "HTML file" check: GOOGLE_SITE_VERIFICATION=google1234abcd.html serves that file
  if (/^google[a-z0-9]+\.html$/i.test(googleVerify)) r.get(`/${googleVerify}`, (req, res) => res.type('html').send(`google-site-verification: ${googleVerify}`));
  return r;
}
