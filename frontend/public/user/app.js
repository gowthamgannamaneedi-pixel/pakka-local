(function () { const m = /^\/user\/orders\/([A-Z0-9]+)/.exec(location.pathname); if (m && !location.hash) history.replaceState(null, '', '/user/#/orders/' + m[1]); })();
/* Pakka Local customer app v5. Screens are rebuilt; ordering, address, GPS, payment and tracking rules are unchanged.
   Everything shown comes from the server: no invented offers, ratings, statuses or rider movement. */
(function () {
  const e = PL.esc, rs = PL.rs, S = PL.state, I = PL.icon;
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  S.cart = load('pl.cart', { rid: null, rname: '', items: {} }); S.addrId = load('pl.addr', null); S.instr = ''; try { localStorage.removeItem('pl.dest'); } catch {}      // the server is the source of truth for addresses
  const saveCart = () => localStorage.setItem('pl.cart', JSON.stringify(S.cart));
  // Veg mode (like Zomato's): one switch at the top; home, search and menus then show only veg dishes and kitchens with veg dishes.
  // Kept on this phone.
  S.veg = load('pl.veg', false) === true;
  const vegOk = (diet) => !S.veg || diet === 'veg';
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };      // only small preferences (e.g. which saved address is chosen); never coordinates
  const cartCount = () => Object.values(S.cart.items).reduce((a, i) => a + i.qty, 0);
  const cartTotal = () => Object.values(S.cart.items).reduce((a, i) => a + i.qty * i.price, 0);
  document.addEventListener('input', (ev) => { const k = ev.target.dataset?.bind; if (k) S[k] = ev.target.value; });
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // dish / cuisine photos: shared with the restaurant portal and admin (shared/foodpics.js), so every portal shows the same picture
  const { CATS, catPic, DISH, dishPic, catsOf, small } = window.PLFood;
  const textOf = (x) => [x.name, x.cuisine, x.description, x.dish_names].filter(Boolean).join(' | ');
  // a restaurant without its own photo shows a photo of its cuisine (labelled by the cuisine, never as their dish)
  // photo for a restaurant shown from an order: its own photo, else a photo of what was ordered (cuisine), never blank
  const restPic = (name, image, text) => (image ? pubImg(image) : catPic(catsOf([name, text].filter(Boolean).join(' '))[0] || 'thali'));
  // the restaurant's own logo (uploaded in admin or the restaurant portal), shown as a round badge on its cards and page
  const logoOf = (x, cls = '') => (x.logo_path ? `<img class="u-rlogo ${cls}" src="/api/files/public/${encodeURIComponent(x.logo_path)}" alt="" loading="lazy">` : '');
  const coverOf = (x) => (x.image_path ? `/api/files/public/${encodeURIComponent(x.image_path)}` : catPic(catsOf(textOf(x))[0] || 'thali'));
  // eager: photos on the first screen load at once instead of waiting until they are scrolled to
  const img = (src, cls = '', alt = '', full = cls === 'big', eager = false) => `<img src="${e(full ? src : small(src))}" class="${cls}" alt="${e(alt)}" ${eager ? '' : 'loading="lazy" '}decoding="async">`;
  // a soft cream placeholder (user.css) shows behind every food photo until it has loaded, then the photo fades in: no white holes
  const imgDone = (ev) => { const t = ev.target; if (t.tagName === 'IMG') t.classList.add('ok'); };
  document.addEventListener('load', imgDone, true); document.addEventListener('error', imgDone, true);
  // photos already in the phone's memory show at once (no fade), so a re-drawn page never flickers
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) for (const i of n.tagName === 'IMG' ? [n] : n.querySelectorAll('img')) if (i.complete && i.naturalWidth) i.classList.add('ok', 'now'); })
    .observe(document.body, { childList: true, subtree: true });
  const pubImg = (p) => (p ? `/api/files/public/${encodeURIComponent(p)}` : '');
  const star = '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z"/></svg>';
  const kfmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K+` : String(n));
  // honest stars: a kitchen shows its star rating only once 5 customers have rated it; before that it is "New" (★ 5.0 from one
  // rating looks fake). Sorting still uses the real rating.
  const rated = (x) => (x?.rating && (x.rating_count || 0) >= 5 ? Number(x.rating) : 0);
  const rateBadge = (x) => (rated(x) ? `<span class="u-rate">${star}${rated(x).toFixed(1)}</span>` : '<span class="u-rate new">New</span>');
  const etaOf = (x) => (x.eta_min ? `${x.eta_min} mins` : '');
  const dietMark = (d) => (d ? `<span class="diet ${e(d)}" role="img" aria-label="${{ veg: 'Veg', nonveg: 'Non-veg', egg: 'Contains egg' }[d] || ''}"></span>` : '');
  const offerOf = (x) => (x.free_delivery_above_paise ? `<span class="of"><small>Free delivery</small>above ${rs(x.free_delivery_above_paise)}</span>` : '');
  const hm = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  // today's opening hours (India time) from the server; '' when the restaurant has not set any
  const hoursOf = (x) => (x.today_hours ? (x.today_hours.closed ? 'Closed today' : `${hm(x.today_hours.open)} – ${hm(x.today_hours.close)}`) : '');
  const opensTxt = (iso) => { if (!iso) return ''; const d = new Date(iso), day = (t) => t.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), tm = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    return `Opens ${day(d) === day(new Date()) ? '' : day(d) === day(new Date(Date.now() + 864e5)) ? 'tomorrow ' : d.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }) + ' '}${tm}`; };
  // why a restaurant is closed, in customer words (the server decides; this only explains it)
  const whyClosed = (x) => ({ no_location: 'Not taking orders yet', paused: 'Closed by the restaurant', outside_hours: 'Outside opening hours' }[x.closed_reason] || 'Closed right now');
  const greet = () => { const h = new Date().getHours(); return h < 11 ? 'Good morning' : h < 16 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Late-night cravings?'; };
  const ART = {      // simple original illustrations for empty states (no emoji, no downloaded art)
    bowl: '<svg class="art" viewBox="0 0 160 110" fill="none"><ellipse cx="80" cy="98" rx="58" ry="7" fill="#f1ece6"/><path d="M22 52h116c0 28-26 44-58 44S22 80 22 52z" fill="#ffd9c2"/><path d="M22 52h116" stroke="#d0450b" stroke-width="4" stroke-linecap="round"/><path d="M58 40c0-8 6-8 6-16M80 40c0-8 6-8 6-16M102 40c0-8 6-8 6-16" stroke="#f2a375" stroke-width="3.5" stroke-linecap="round"/></svg>',
    bag: '<svg class="art" viewBox="0 0 160 110" fill="none"><ellipse cx="80" cy="100" rx="52" ry="6" fill="#f1ece6"/><rect x="44" y="34" width="72" height="62" rx="10" fill="#ffe3d1"/><path d="M60 34v-6a20 20 0 0140 0v6" stroke="#d0450b" stroke-width="4" stroke-linecap="round"/><path d="M66 62l10 10 20-20" stroke="#0f8a4f" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg class="art" viewBox="0 0 160 110" fill="none"><ellipse cx="80" cy="100" rx="50" ry="6" fill="#f1ece6"/><circle cx="72" cy="50" r="30" fill="#fff3ec" stroke="#d0450b" stroke-width="5"/><path d="M94 72l22 22" stroke="#d0450b" stroke-width="7" stroke-linecap="round"/><path d="M60 50h24" stroke="#f2a375" stroke-width="4" stroke-linecap="round"/></svg>' };
  const WA = '<svg class="wa-ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.4.8 3.2.6a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/></svg>';
  const empty = (art, title, text, btn = '') => `<div class="u-empty">${ART[art] || ''}<b>${title}</b><div>${text}</div>${btn}</div>`;

  // ---------- login: photo welcome -> mobile number -> code ----------
  // The server says how login codes are sent right now: 'whatsapp', 'sms' or 'test' (staging fixed code). Wording follows it.
  const isSms = () => S.loginChannel === 'sms';
  const via = () => (isSms() ? 'by SMS' : 'on WhatsApp');
  const startLabel = () => (isSms() ? `${I('phone')} Continue with mobile number` : `${WA} Continue with WhatsApp`);
  const loadChannel = () => PL.api('/api/public/config').then((c) => { S.loginChannel = c?.loginChannel || 'whatsapp'; const b = PL.$('[data-act="to-login"].btn'); if (b) b.innerHTML = startLabel(); return c; }).catch(() => null);
  // business details and policies at the bottom of Home (visible to everyone, logged in or not)
  const bizFoot = (b) => !b ? '' : `<footer class="u-biz"><div class="bz"><img src="/assets/logo.webp" alt="" width="34" height="34"><span><b>${e(b.name)}</b><small>Food delivery from local kitchens to your PG, hostel or college</small></span></div>
      <div class="ct">${b.address ? `<span>${I('pin')} ${e(b.address)}</span>` : ''}<a href="tel:${e(b.phone.replace(/\s/g, ''))}">${I('phone')} ${e(b.phone)}</a><a href="mailto:${e(b.email)}">${I('chat')} ${e(b.email)}</a></div>
      <nav class="lg"><a href="/contact">Contact us</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refund-policy">Refunds &amp; cancellation</a><a href="/delivery-policy">Delivery policy</a></nav>
      <small class="cp">© ${new Date().getFullYear()} ${e(b.name)}</small></footer>`;
  // guests (not logged in) browse Home, Search and menus; anything personal asks them to log in first
  const GUEST_ASK = { '/cart': ['Log in to place your order', 'Your cart is saved. Log in with your mobile number to check out.'], '/orders': ['Log in to see your orders', 'Track live orders and order again in one tap.'],
    '/me': ['Log in to your account', 'Manage addresses, notifications and help.'], '/addresses': ['Log in to set your delivery location', 'Save your PG, hostel or college once and order in a tap.'],
    '/places': ['Log in to set your delivery location', 'Save your PG, hostel or college once and order in a tap.'] };
  const guestPrompt = (path) => { const k = Object.keys(GUEST_ASK).find((p) => path === p || path.startsWith(p + '/')); const [t, s] = GUEST_ASK[k] || ['Log in to continue', 'Use your mobile number. It takes less than a minute.'];
    return `<div class="u-pg"><div class="u-guest">${I(k === '/cart' ? 'cart' : k === '/orders' ? 'orders' : k === '/addresses' || k === '/places' ? 'pin' : 'user')}<h2>${t}</h2><p>${s}</p>${k === '/cart' && cartCount() ? `<p class="small"><b>${cartCount()} item${cartCount() > 1 ? 's' : ''} · ${rs(cartTotal())}</b> from ${e(S.cart.rname || '')}</p>` : ''}
      <button class="btn block lg" data-act="to-login">Log in or sign up</button><button class="btn ghost block mt2" data-act="go" data-path="/home">Browse restaurants</button></div></div>`; };
  PL.actions['guest-back'] = () => PL.boot();
  function loginView(root) {
    const pics = ['biryani', 'dosa', 'pizza', 'momos', 'curry', 'burger', 'thali', 'noodles', 'rolls', 'cakes', 'idli', 'chai'];
    root.innerHTML = `<div class="splash" id="splash"><img src="/assets/logo.webp" alt="Pakka Local"><div class="bar"></div></div>
      <div class="u-login"><div class="u-collage" aria-hidden="true"><div class="grid">${pics.map((k, i) => `<img src="${small(catPic(k))}" alt="" style="animation-delay:${i * 50}ms">`).join('')}</div>
        <div class="brand"><span class="lg"><img src="/assets/logo.webp" alt=""></span><p>Your neighbourhood, delivered.</p><span>Hot food from kitchens near your PG, hostel or college</span></div></div>
      <div class="u-lsheet" id="u-lsheet"><h2>Hungry? Let’s get started</h2><p class="s">Log in or sign up with your mobile number.</p><button class="btn block lg" data-act="to-login">${startLabel()}</button>
        <p class="fine">Online payment only · Live order tracking</p><button class="btn ghost block mt2" data-act="guest-back">Browse restaurants first</button>
        <p class="u-legal"><a href="/contact">Contact</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/refund-policy">Refunds</a> · <a href="/delivery-policy">Delivery</a></p></div></div>`;
    loadChannel().then(() => { const sh = PL.$('#u-lsheet'); if (sh && sh.querySelector('[data-act="to-login"]')) { sh.innerHTML = phoneSheet(true); emailHint(); } }); setTimeout(() => PL.$('#splash')?.classList.add('out'), 1100); setTimeout(() => PL.$('#splash')?.remove(), 1600);
  }
  const sheet = (html) => { const s = PL.$('#u-lsheet'); if (s) { s.innerHTML = html; s.style.animation = 'none'; void s.offsetWidth; s.style.animation = ''; return; } loginView(PL.$('#root')); PL.$('#splash')?.remove(); PL.$('#u-lsheet').innerHTML = html; };
  PL.actions['to-login'] = async () => { if (PL.$('#view')) history.pushState({ idx: (history.state?.idx || 0) + 1 }, '', location.hash);      // from browsing: the back button returns to it
    if (!S.loginChannel) await loadChannel();
    sheet(phoneSheet());
    // STAGING ONLY: the server says whether allow-listed testers may sign in by e-mail (never on production)
    emailHint();
  };
  const emailHint = () => PL.api('/api/public/config').then((c) => { const el = PL.$('#email-login'); if (el && c?.emailLogin) el.innerHTML = `<div class="u-note info small">${I('info')}<span>Staging test login: approved testers can get the code by email instead.</span></div><button class="btn ghost block" data-act="to-email-login">Use a test email</button>`; }).catch(() => {});
  // log in and sign up are the same: mobile number -> 6-digit code (-> your name, first time only). The code is sent as soon as 10 digits are typed.
  const phoneSheet = (first) => `<h2>${first ? 'Hungry? Let’s get started' : 'Log in or sign up'}</h2><p class="s">${isSms() ? 'Enter your mobile number. We’ll send a 6-digit code by SMS.' : 'Enter your WhatsApp number. We’ll send a 6-digit code on WhatsApp.'} New here? The same step creates your account.</p>
      <form data-form="otp-request"><label for="c-ph" class="small mute">${isSms() ? 'Mobile number' : 'WhatsApp mobile number'}</label><div class="field pre"><span>+91</span><input id="c-ph" name="phone" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="98765 43210" value="${e(S.lastPhone ? S.lastPhone.slice(3) : '')}" data-autosubmit="10" required ${first ? '' : 'autofocus'}></div>
        <div class="u-lerr" id="lg-err" role="alert"></div>${isSms() ? '<button class="btn block lg mt" type="submit">Send OTP by SMS</button>' : `<button class="btn block lg mt wa" type="submit">${WA} Send WhatsApp OTP</button>`}</form><div id="email-login"></div>
      <p class="fine">${isSms() ? 'By continuing you agree to receive your login code by SMS.' : 'By continuing you agree to receive your login code and order updates on WhatsApp.'}</p>
      <button class="btn ghost block mt2" data-act="guest-back">${first ? 'Browse restaurants first' : 'Continue browsing'}</button>${first ? '<p class="u-legal"><a href="/contact">Contact</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/refund-policy">Refunds</a> · <a href="/delivery-policy">Delivery</a></p>' : ''}`;
  // ---------- STAGING-ONLY e-mail login for allow-listed testers ----------
  PL.actions['to-email-login'] = () => {
    sheet(`<h2>Staging test login</h2><p class="s">Only approved test emails work. We’ll email you a 6-digit code.</p>
      <form data-form="email-otp-request"><label class="small mute">Test email</label><input name="email" type="email" inputmode="email" autocomplete="email" placeholder="tester@example.com" required><button class="btn block lg mt" type="submit">Email me a code</button></form>
      <button class="btn ghost block mt2" data-act="to-login">Use mobile number instead</button>`);
  };
  PL.forms['email-otp-request'] = async (f) => { const email = PL.form(f).email.trim().toLowerCase(); const r = await PL.run(() => PL.post('/api/auth/customer/email-otp/request', { email })); if (r) emailOtpView(email, r.resendAfterSec); };
  // six separate digit boxes; the hidden "otp" field holds the full code that is sent to the server
  const otpBoxes = () => `<div class="u-otp6" role="group" aria-label="6-digit code">${[0, 1, 2, 3, 4, 5].map((i) => `<input class="u-d" inputmode="numeric" pattern="[0-9]*" maxlength="${i ? 1 : 6}" ${i ? '' : 'autocomplete="one-time-code" autofocus'} aria-label="Digit ${i + 1}" data-i="${i}">`).join('')}</div><input type="hidden" name="otp">`;
  const otpSync = (box) => { const f = box.closest('form'), ds = [...f.querySelectorAll('.u-d')], v = ds.map((d) => d.value).join(''); f.otp.value = v; ds.forEach((d) => d.classList.toggle('on', !!d.value)); if (v.length === 6) f.requestSubmit(); };
  const otpFill = (ds, from, digits) => { let k = from; for (const ch of digits) { if (k > 5) break; ds[k++].value = ch; } ds[Math.min(k, 5)].focus(); };
  document.addEventListener('input', (ev) => { const t = ev.target; if (!t.classList?.contains('u-d')) return; const ds = [...t.closest('.u-otp6').querySelectorAll('.u-d')], i = Number(t.dataset.i), v = t.value.replace(/\D/g, '');
    if (v.length > 1) { t.value = ''; otpFill(ds, i, v); } else { t.value = v; if (v && i < 5) ds[i + 1].focus(); } otpSync(t); });
  document.addEventListener('keydown', (ev) => { const t = ev.target; if (!t.classList?.contains('u-d')) return; const ds = [...t.closest('.u-otp6').querySelectorAll('.u-d')], i = Number(t.dataset.i);
    if (ev.key === 'Backspace' && !t.value && i > 0) { ev.preventDefault(); ds[i - 1].value = ''; ds[i - 1].focus(); otpSync(t); }
    else if (ev.key === 'ArrowLeft' && i > 0) ds[i - 1].focus(); else if (ev.key === 'ArrowRight' && i < 5) ds[i + 1].focus(); });
  document.addEventListener('paste', (ev) => { const t = ev.target; if (!t.classList?.contains('u-d')) return; const v = (ev.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6); if (!v) return;
    ev.preventDefault(); const ds = [...t.closest('.u-otp6').querySelectorAll('.u-d')]; ds.forEach((d) => { d.value = ''; }); otpFill(ds, 0, v); otpSync(t); });
  const otpReset = (f) => { f.querySelectorAll('.u-d').forEach((d) => { d.value = ''; d.classList.remove('on'); }); f.otp.value = ''; f.querySelector('.u-d')?.focus(); };
  const codeForm = (form, attr, sentTo, note) => `<h2>Enter the 6-digit code</h2><p class="s">Sent to <b>${e(sentTo)}</b>${note ? `. ${note}` : ''}</p>
      <form data-form="${form}" ${attr}>${otpBoxes()}
      <button class="btn block lg mt" type="submit">Verify and continue</button></form>`;
  function emailOtpView(email, wait) {
    sheet(`${codeForm('email-otp-verify', `data-email="${e(email)}"`, email, 'Check spam too. It expires in 5 minutes')}
      <button class="btn ghost block mt2" id="resend" data-act="email-resend" data-email="${e(email)}" disabled>Resend in ${wait}s</button><button class="btn ghost block mt2" data-act="to-email-login">Change email</button>`);
    countdown(wait);
  }
  const countdown = (wait) => { let t = wait; const iv = setInterval(() => { const b = PL.$('#resend'); if (!b) return clearInterval(iv); t--; if (t <= 0) { b.disabled = false; b.textContent = 'Resend code'; clearInterval(iv); } else b.textContent = `Resend in ${t}s`; }, 1000); };
  PL.actions['email-resend'] = async (el) => { const r = await PL.run(() => PL.post('/api/auth/customer/email-otp/request', { email: el.dataset.email }), 'Code sent'); if (r) emailOtpView(el.dataset.email, r.resendAfterSec); };
  PL.forms['email-otp-verify'] = async (f) => { const v = PL.form(f); const body = { email: f.dataset.email, otp: v.otp };
    const r = await PL.run(() => PL.post('/api/auth/customer/email-otp/verify', body)); if (r) { PL.setSession(r); history.replaceState({ idx: 0 }, '', location.hash || '#'); PL.boot(); } };
  // ---------- WhatsApp login: number -> code (resend countdown, delivery status, clear errors) -> portal ----------
  const normPhone = (p) => { p = String(p).replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, ''); return /^\d{10}$/.test(p) ? '+91' + p : null; };
  const lerr = (msg) => { const el = PL.$('#lg-err'); if (el) { el.textContent = msg || ''; el.classList.toggle('on', !!msg); } else if (msg) PL.toast(msg, true); };
  PL.forms['otp-request'] = async (f) => { const phone = normPhone(PL.form(f).phone); lerr('');
    if (!phone) return lerr('Enter your 10-digit mobile number.');
    try { const r = await PL.post('/api/auth/customer/otp/request', { phone }); S.lastPhone = phone; if (r.channel) S.loginChannel = r.channel; otpView(phone, r.resendAfterSec, r.channel); }
    catch (x) { if (x.code === 'WAIT' && S.lastPhone === phone && PL.$('#lg-err')) { otpView(phone, x.retryAfterSec || 30); return; } lerr(x.message); } };
  const DELIVERY = { whatsapp: { sent: ['', 'Sent on WhatsApp. It usually arrives within a few seconds.'], delivered: ['ok', 'Delivered to your WhatsApp.'], read: ['ok', 'Delivered to your WhatsApp.'],
      failed: ['bad', 'WhatsApp could not deliver the code to this number. Check the number, or resend.'] },
    sms: { sent: ['', 'SMS sent. It usually arrives within a few seconds.'], delivered: ['ok', 'SMS delivered to your phone.'],
      failed: ['bad', 'The SMS could not be delivered to this number. Check the number, or resend.'] } };
  const DELIV = new Proxy({}, { get: (_, k) => DELIVERY[isSms() ? 'sms' : 'whatsapp'][k] });
  let delivT = null;
  const watchDelivery = (phone) => { clearInterval(delivT); let n = 0;
    delivT = setInterval(async () => { const el = PL.$('#lg-deliv'); if (!el || ++n > 40) return clearInterval(delivT);
      try { const { status } = await PL.api('/api/auth/customer/otp/status?phone=' + encodeURIComponent(phone)); const d = DELIV[status]; if (d) { el.className = 'u-deliv ' + d[0]; el.textContent = d[1]; if (status === 'failed') clearInterval(delivT); } } catch {} }, 3000); };
  function otpView(phone, wait, channel) {
    const pretty = phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');
    sheet(`<h2>Enter the 6-digit code</h2><p class="s">${channel === 'test' ? 'Staging test login: enter your tester code for' : `We sent a code ${via()} to`} <b>${e(pretty)}</b> <button class="u-lnkbtn" data-act="to-login">Edit</button></p>
      ${channel === 'test' ? '' : `<div class="u-deliv" id="lg-deliv">${DELIV.sent[1]}</div>`}
      <form data-form="otp-verify" data-phone="${e(phone)}">${otpBoxes()}
      <div class="u-lerr" id="lg-err" role="alert"></div><button class="btn block lg mt" type="submit">Verify and continue</button></form>
      <button class="btn ghost block mt2" id="resend" data-act="resend" data-phone="${e(phone)}" disabled>Resend code in ${wait}s</button><button class="btn ghost block mt2" data-act="to-login">Change number</button>`);
    countdown(wait); if (channel !== 'test') watchDelivery(phone);
  }
  document.addEventListener('input', (ev) => { const t = ev.target; if (t.dataset?.autosubmit && t.value.replace(/\D/g, '').length === Number(t.dataset.autosubmit)) { t.value = t.value.replace(/\D/g, ''); t.form?.requestSubmit(); } });
  PL.actions.resend = async (el) => { if (el.disabled) return; el.disabled = true; lerr('');
    try { const r = await PL.post('/api/auth/customer/otp/request', { phone: el.dataset.phone }); PL.toast(`New code sent ${via()}`, 'ok'); otpView(el.dataset.phone, r.resendAfterSec, r.channel); }
    catch (x) { lerr(x.message); if (x.retryAfterSec) countdown(x.retryAfterSec); else el.disabled = false; } };
  PL.forms['otp-verify'] = async (f) => { const v = PL.form(f); lerr('');
    if (!/^\d{6}$/.test(v.otp)) return lerr(`Enter the 6-digit code ${isSms() ? 'from the SMS' : 'from WhatsApp'}.`);
    try { const r = await PL.post('/api/auth/customer/otp/verify', { phone: f.dataset.phone, otp: v.otp }); clearInterval(delivT);
      PL.toast(r.is_new ? 'Number verified. Welcome to Pakka Local!' : 'Verified. Welcome back!', 'ok');
      PL.setSession(r); history.replaceState({ idx: 0 }, '', location.hash || '#'); PL.boot(); }
    catch (x) { lerr(x.message); otpReset(f); if (['EXPIRED', 'TOO_MANY_TRIES', 'BLOCKED'].includes(x.code)) { const b = PL.$('#resend'); if (b && x.code !== 'BLOCKED' && !/in \d+s/.test(b.textContent)) b.disabled = false; } } };


  // ---------- "What should we call you?" (required once; never asked again when a real name is saved) ----------
  const nameGate = () => { if (PL.$('#u-namegate')) return; const d = document.createElement('div'); d.id = 'u-namegate'; d.className = 'u-namegate';
    d.innerHTML = `<div class="card"><img src="/assets/logo.webp" alt="" class="lg"><h2>What should we call you?</h2><p class="s">Your name is shown to the restaurant and your delivery partner with your order.</p>
      <form data-form="set-name"><label for="nm-in" class="small mute">Your name</label><input id="nm-in" name="name" autocomplete="name" autocapitalize="words" enterkeyhint="done" maxlength="60" placeholder="e.g. Priya" required><button class="btn block lg mt" type="submit">Continue</button></form></div>`;
    document.body.append(d); PL.hydrate?.(d); setTimeout(() => d.querySelector('input')?.focus(), 200); };
  PL.forms['set-name'] = async (f) => { const name = PL.form(f).name.trim(); if (name.length < 2) return PL.toast('Please enter your name.', true);
    const r = await PL.run(() => PL.post('/api/auth/name', { name })); if (!r) return;
    const s = PL.session(); if (s) { s.user = { ...s.user, ...r.user }; PL.setSession(s); } PL.$('#u-namegate')?.remove(); PL.toast(`Welcome, ${r.user.name}!`, 'ok'); PL.boot(); };
  const checkName = async () => { const s = PL.session(); if (!s) return; let need = s.user?.needs_name;
    if (need === undefined) { try { const me = (await PL.api('/api/auth/me')).user; need = me.needs_name; s.user = { ...s.user, ...me }; PL.setSession(s); } catch { return; } }
    if (need) nameGate(); };

  // ---------- order status wording (one place, used by home, orders and tracking) ----------
  const ACTIVE = ['PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'];
  const SAY = { PAYMENT_PENDING: ['Waiting for payment', 'Complete the payment to place this order.'], PLACED: ['Order placed', 'Waiting for the restaurant to accept.'], ACCEPTED: ['Order accepted', 'The restaurant has your order.'],
    PREPARING: ['Being prepared', 'The kitchen is cooking your food.'], READY: ['Ready for pickup', 'Packed and waiting for your delivery partner.'], PICKED_UP: ['On the way', 'Your delivery partner is heading to you.'],
    DELIVERED: ['Delivered', 'Enjoy your meal!'], REJECTED: ['Not accepted', 'The restaurant could not take this order.'], CANCELLED: ['Cancelled', 'This order was cancelled.'], PAYMENT_FAILED: ['Payment failed', 'No order was placed.'], EXPIRED: ['Payment expired', 'No order was placed.'] };
  // live order progress in 4 steps (placed, cooking, packed, on the way): finished ones green, the current one pulses
  const STEP4 = { PLACED: 0, ACCEPTED: 1, PREPARING: 1, READY: 2, PICKED_UP: 3 }, STEP4L = ['Placed', 'Cooking', 'Packed', 'On the way'];
  const steps4 = (st, labels) => { const k = STEP4[st] ?? 0; return `<span class="u-st4" aria-label="Step ${k + 1} of 4: ${STEP4L[k]}">${STEP4L.map((_, i) => `<i class="${i < k ? 'd' : i === k ? 'c' : ''}"></i>`).join('')}</span>${labels ? `<span class="u-st4l" aria-hidden="true">${STEP4L.map((l, i) => `<span class="${i === k ? 'on' : ''}">${l}</span>`).join('')}</span>` : ''}`; };
  const minsTo = (t) => { const m = Math.round((new Date(t) - Date.now()) / 60000); return m; };
  const mapEta = (o) => { const t = PL.track?.eta; return t && t.code === o.order_code && o.status === 'PICKED_UP' && Date.now() - t.at < 30000 ? t.minutes : null; };      // the live map's own time, so the page never says two different things
  // "close" is only said from the delivery partner's live position, never because the planned time has passed
  const isClose = (o) => o.status === 'PICKED_UP' && (mapEta(o) != null || !!o.eta_live);
  const etaText = (o) => { if (!o.eta_at) return ''; const m = mapEta(o) ?? minsTo(o.eta_at); return m > 1 ? `Arriving in ~${m} min` : isClose(o) ? 'Arriving soon' : o.status === 'PICKED_UP' ? 'On the way' : 'Taking a little longer'; };

  // ---------- home ----------
  const LBL = { home: 'Home', hostel: 'Hostel', pg: 'PG', college: 'College', other: 'Other' };
  const addrLine = (a, noPlace) => [!noPlace && a.place_name, a.building, a.block && `Block ${a.block}`, a.floor && `Floor ${a.floor}`, a.room && `Room ${a.room}`].filter(Boolean).join(', ') || 'Saved location';
  const homeMode = () => document.body.classList.toggle('c-home', /^#\/home(\?|$)|^#?$/.test(location.hash)); window.addEventListener('hashchange', homeMode); homeMode();
  // distance from the chosen delivery address to the restaurant's saved location (straight line; shown only when both are known)
  const kmAway = (x) => { const p = S.curPt; if (!p || x.lat == null || x.lng == null) return ''; const r = Math.PI / 180, h = Math.sin((x.lat - p.lat) * r / 2) ** 2 + Math.cos(p.lat * r) * Math.cos(x.lat * r) * Math.sin((x.lng - p.lng) * r / 2) ** 2, km = 12742 * Math.asin(Math.sqrt(h));
    return km < 1 ? `${Math.max(100, Math.round(km * 10) * 100)} m away` : `${km.toFixed(1)} km away`; };
  // a restaurant's own photo: its uploaded cover, else its best-selling dish photo, else a picture of its kind of food
  const photoOf = (x) => (x.image_path ? pubImg(x.image_path) : x.pics?.[0] ? pubImg(x.pics[0]) : coverOf(x));
  // Home card (design D, 18 Dec): photo in a white card, then name and rating, food types, distance and hours, time on the right
  const card = (x, i) => { const cats = catsOf(textOf(x)), eta = etaOf(x), km = kmAway(x), hrs = hoursOf(x), shut = x.closed_reason === 'no_location' ? '' : opensTxt(x.next_open_at);
    return `<button class="u-rd ${x.is_open ? '' : 'off'}" style="--i:${Math.min(i, 8)}" data-act="go" data-path="/r/${x.id}" data-s="${e(textOf(x).toLowerCase())}" data-cats="${cats.join(' ')}" data-open="${x.is_open ? 1 : 0}" data-r="${x.rating || 0}" data-eta="${x.eta_min || 999}" data-veg="${x.veg_only ? 1 : 0}" data-vc="${x.veg_count ?? 1}" data-o="${i}">
      <span class="ph">${img(photoOf(x), '', '', true)}
        ${x.free_delivery_above_paise && x.is_open ? `<span class="tagof">Free delivery above ${rs(x.free_delivery_above_paise)}</span>` : ''}
        ${x.veg_only ? `<span class="vegtag">${dietMark('veg')}Pure veg</span>` : ''}
        ${x.is_open ? '' : `<span class="shut"><b>${x.closed_reason === 'no_location' ? 'Coming soon' : 'Closed now'}</b>${shut ? `<span>${e(shut)}</span>` : ''}</span>`}</span>
      <span class="r r1"><b class="n">${logoOf(x)}<span>${e(x.name)}</span></b>${rateBadge(x)}</span>
      <span class="r r2"><span class="c">${e(x.cuisine || 'Local favourites')}</span></span>
      <span class="r r3"><span class="c">${[km.replace(' away', ''), hrs].filter(Boolean).join(' · ')}</span>${x.is_open ? (eta ? `<span class="t">${eta}</span>` : '') : `<span class="t no">${shut ? e(shut) : x.closed_reason === 'no_location' ? 'Not taking orders yet' : 'Closed'}</span>`}</span></button>`; };
  // menus of open kitchens, cached for 5 minutes (home refreshes every few seconds; menus rarely change)
  const menusFor = async (ids) => { const c = (S.mcache ||= {}), now = Date.now();
    await Promise.all(ids.filter((id) => !c[id] || now - c[id].t > 300000).map((id) => PL.api(`/api/public/restaurants/${id}/menu`).then((m) => { c[id] = { t: now, items: m.items }; }).catch(() => { c[id] = { t: now - 280000, items: c[id]?.items || [] }; })));      // failed: tried again in 20 s
    return Object.fromEntries(ids.map((id) => [id, c[id]?.items || []])); };
  const arrows = (id) => `<span class="u-arr"><button data-act="hs" data-t="${id}" data-d="-1" aria-label="Scroll left">${I('chev', 'class="flip"')}</button><button data-act="hs" data-t="${id}" data-d="1" aria-label="Scroll right">${I('chev')}</button></span>`;
  PL.actions.hs = (el) => { const t = PL.$('#' + el.dataset.t); if (t) t.scrollBy({ left: Number(el.dataset.d) * t.clientWidth * 0.8, behavior: reduce() ? 'auto' : 'smooth' }); };
  // Reorder: the same dishes at today's prices (only those still on the menu and available); the bill is calculated again in the cart
  PL.actions.reorder = async (el) => { if (el.disabled) return; el.disabled = true; el.classList.add('busy');
    try { const [o, m] = await Promise.all([PL.api('/api/customer/orders/' + el.dataset.code), PL.api(`/api/public/restaurants/${el.dataset.rid}/menu`)]); const r = m.restaurant;
      if (!r.is_open) return PL.toast(`${r.name}: ${whyClosed(r).toLowerCase()}.${r.next_open_at ? ' ' + opensTxt(r.next_open_at) + '.' : ''}`, true);
      const items = {}, missing = [];
      for (const it of o.items) { const d = m.items.find((x) => x.name === it.name && x.available); if (d) items[d.id] = { name: d.name, price: d.price_paise, qty: Math.min(20, (items[d.id]?.qty || 0) + it.qty), diet: d.diet, img: d.image_path }; else missing.push(it.name); }
      if (!Object.keys(items).length) return PL.toast('These dishes are not available right now.', true);
      if (cartCount() && S.cart.rid !== r.id && !(await PL.confirm(`Your cart has items from ${S.cart.rname}. Replace them with this order from ${r.name}?`, 'Replace cart'))) return;
      S.cart = { rid: r.id, rname: r.name, rimg: r.image_path || null, items }; saveCart(); S.confirmed = false;
      PL.toast(missing.length ? `Added to cart. Not available now: ${missing.join(', ')}` : 'Added to your cart', missing.length ? 'info' : undefined); PL.go('/cart'); }
    catch (x) { PL.toast(x.message || 'Could not reorder right now.', true); }
    finally { el.disabled = false; el.classList.remove('busy'); } };
  // admin offers (promotional notifications) as a banner on the home screen; opening or dismissing marks it read
  const linkPath = (u) => { if (!u) return ''; try { const x = new URL(u, location.origin); if (x.origin !== location.origin || !x.pathname.startsWith('/user')) return ''; if (x.hash.startsWith('#/')) return x.hash.slice(1); const seg = x.pathname.split('/').filter(Boolean); return seg.length > 1 ? '/' + seg.slice(1).join('/') : '/home'; } catch { return ''; } };
  const banDone = (id) => { (S.banDone ||= new Set()).add(Number(id)); if (PL.markInboxRead) PL.markInboxRead(id); PL.post(`/api/push/inbox/${id}/read`).catch(() => {}); };
  PL.actions['ban-x'] = (el) => { banDone(el.dataset.id); el.closest('.u-offerbar')?.remove(); };
  PL.actions['ban-open'] = async (el) => { banDone(el.dataset.id); if (document.querySelector('.ov .u-offerpop')) await PL.closeModalAsync(); el.dataset.path ? PL.go(el.dataset.path) : PL.rerender(); };
  // the offer itself: picture (if the admin added one), title and the whole message; tapping it opens the offer's link
  const offerCard = (o) => { const path = linkPath(o.deep_link);
    return `<div class="u-offerhero" role="region" aria-label="Offer">${o.image ? `<img src="${e(o.image)}" alt="" loading="lazy">` : `<span class="ic">${I('percent')}</span>`}
      <div class="txt"><b>${e(o.title)}</b><p>${e(o.body)}</p>${path ? `<button class="btn sm" data-act="ban-open" data-id="${o.id}" data-path="${e(path)}">Order now ${I('chev')}</button>` : ''}</div>
      <button class="x" data-act="ban-x" data-id="${o.id}" aria-label="Close offer">${I('x')}</button></div>`; };
  // when the app opens: the newest offer pops up on its own (once per opening of the app), no button needed
  const offerPop = (o) => { const k = 'pl.offer.seen.' + o.id; try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, '1'); } catch {} if (document.querySelector('.ov')) return;
    const path = linkPath(o.deep_link);
    PL.modal(`<div class="u-offerpop">${o.image ? `<img src="${e(o.image)}" alt="">` : `<span class="ic">${I('percent')}</span>`}<h3>${e(o.title)}</h3><p>${e(o.body)}</p></div>
      <div class="row mt"><button class="btn ghost grow" data-act="close-modal">Close</button>${path ? `<button class="btn grow" data-act="ban-open" data-id="${o.id}" data-path="${e(path)}">Order now</button>` : `<button class="btn grow" data-act="ban-open" data-id="${o.id}" data-path="">Got it</button>`}</div>`, { cls: 'u-offer-ov' }); };
  // 3rd-order offer popup (₹39 biryani, ₹69 shawarma): once per phone and offer when the customer first sees it, and once more when it is
  // ready (2 orders done); only one popup each time the app is opened. Anupama keeps its first key so nobody sees that popup again.
  const o3Key = (o) => `pl.o3pop.${!o.code || o.code === 'ANUPAMA39' ? '' : `${o.code}.`}${o.ready ? 'ready' : 'intro'}`;
  const o3Pop = (list) => { if (S.o3popped || document.querySelector('.ov')) return; let o; try { o = list.find((x) => !localStorage.getItem(o3Key(x))); } catch {} if (!o) return;
    S.o3popped = true; try { localStorage.setItem(o3Key(o), '1'); } catch {}
    const pic = o.image_path ? pubImg(o.image_path) : dishPic(o.items?.[0]?.name || o.item_name), word = o.word || 'dish', done = o.guest ? 0 : o.done;
    const steps = [1, 2, 3].map((n) => `<li class="${n <= done ? 'on' : n === 3 ? 'gift' : ''}"><i>${n <= done ? I('check') : n === 3 ? rs(o.price_paise) : n}</i><span>${n === 3 ? `${o.ready ? 'Now: ' : ''}${e(o.item_name)} for ${rs(o.price_paise)}` : `Order ${n}${n <= done ? ' done' : ''}`}</span></li>`).join('');
    PL.modal(`<div class="u-offerpop u-o3pop">${pic ? `<img src="${e(pic)}" alt="${e(o.item_name)}">` : `<span class="ic">${I('percent')}</span>`}
      <h3>${o.ready ? `Your ${rs(o.price_paise)} ${word} is ready!` : `3rd order: ${word} for ${rs(o.price_paise)}`}</h3>
      <p>${o.ready ? `Your 3rd order from ${e(o.restaurant_name)}: 1 ${e(o.item_name)} for just ${rs(o.price_paise)} + delivery fee. Keep only this ${word} in your cart.` : `Order from ${e(o.restaurant_name)} and your 3rd order is 1 ${e(o.item_name)} for just ${rs(o.price_paise)} + delivery fee.`}</p>
      <ol class="o3steps">${steps}</ol><small class="o3fine">Once per customer · only 1 ${e(o.item_name)} in the cart, nothing else</small></div>
      <div class="row mt"><button class="btn ghost grow" data-act="close-modal">Later</button><button class="btn grow" data-act="o3-go" data-path="/r/${o.restaurant_id}">${o.ready ? `Get it for ${rs(o.price_paise)}` : 'Order now'}</button></div>`, { cls: 'u-offerpop-m' }); };
  PL.actions['o3-go'] = async (el) => { if (document.querySelector('.ov .u-o3pop')) await PL.closeModalAsync(); PL.go(el.dataset.path); };
  // the "zero extra fees" promise at the top of Home (everyone sees it, logged in or not). Honest: the bill is the menu price
  // + a delivery charge by distance; anything else (e.g. a bad-weather surge, if admin turns one on) is shown in the bill before paying.
  const ZERO = [['Platform fee', 'platform'], ['Packaging charge', 'packing'], ['Convenience fee', 'convenience']];
  // ---------- moods: the Home look follows the time of day and the live weather at the service area ----------
  // Weather comes from our own server (/api/public/weather, cached 15 min). Preview any look with ?mood=night&wx=rain&temp=36
  const PV = new URLSearchParams(location.search);
  const dayPart = (h = new Date().getHours()) => (h >= 5 && h < 11 ? 'morning' : h < 16 ? 'noon' : h < 19 ? 'evening' : h < 23 ? 'night' : 'late');
  const WXI = {      // small animated weather icons (inline SVG, no images)
    sun: '<svg viewBox="0 0 48 48" class="wi sun"><circle cx="24" cy="24" r="9"/><g class="rays">' + [0, 45, 90, 135, 180, 225, 270, 315].map((d) => `<line x1="24" y1="5" x2="24" y2="10" transform="rotate(${d} 24 24)"/>`).join('') + '</g></svg>',
    moon: '<svg viewBox="0 0 48 48" class="wi moon"><path d="M31 8a16 16 0 1 0 9 26A13 13 0 0 1 31 8z"/><circle class="st" cx="12" cy="12" r="1.4"/><circle class="st s2" cx="20" cy="6" r="1"/></svg>',
    cloud: '<svg viewBox="0 0 48 48" class="wi cloud"><path d="M14 36h20a8 8 0 0 0 0-16 11 11 0 0 0-21-2A9 9 0 0 0 14 36z"/></svg>',
    rain: '<svg viewBox="0 0 48 48" class="wi rain"><path d="M14 30h20a8 8 0 0 0 0-16 11 11 0 0 0-21-2A9 9 0 0 0 14 30z"/><g class="dr"><line x1="17" y1="35" x2="15" y2="41"/><line x1="25" y1="35" x2="23" y2="41"/><line x1="33" y1="35" x2="31" y2="41"/></g></svg>',
    storm: '<svg viewBox="0 0 48 48" class="wi storm"><path d="M14 28h20a8 8 0 0 0 0-16 11 11 0 0 0-21-2A9 9 0 0 0 14 28z"/><path class="bt" d="M25 29l-5 9h5l-3 7 8-10h-5l3-6z"/></svg>',
  };
  // what the card says: several takes per look, a mix of plain warm English and light Gen-Z/Alpha words that still read
  // clearly at any age. The take changes every 20 minutes (stable between refreshes, so nothing jumps while you read).
  const MOOD = {
    morning: { icon: 'sun', picks: [['dosa', 'Dosa'], ['idli', 'Idli'], ['chai', 'Chai'], ['paratha', 'Paratha']], v: [
      ['Rise & dine.', 'Idli, dosa and chai, hot at your door.'],
      ['Start your day\nright.', 'A hot breakfast, delivered. Zero extra fees.'],
      ['Breakfast,\ndelivered.', 'Crispy dosa and filter coffee from kitchens near you.'],
      ['Good morning.', 'Start with a hot chai and breakfast.'],
      ['Don’t skip\nbreakfast.', 'Order in a few taps.']] },
    noon: { icon: 'sun', picks: [['biryani', 'Biryani'], ['thali', 'Meals'], ['curry', 'Curry'], ['fried_rice', 'Fried rice']], v: [
      ['Lunch is calling.', 'Biryani and meals from kitchens near you.'],
      ['Biryani time.', 'Freshly made and delivered hot.'],
      ['Your lunch\nbreak.', 'Full meals, fair prices, zero platform fee.'],
      ['Hungry at 1 pm?', 'Order in a few taps, with live tracking.'],
      ['Eat well,\nwork well.', 'Home-style meals from local kitchens.']] },
    evening: { icon: 'sun', picks: [['chai', 'Chai'], ['pakoda', 'Pakoda'], ['momos', 'Momos'], ['rolls', 'Rolls']], v: [
      ['Evening snacks.', 'Chai, something crispy, or both?'],
      ['Chai and\nsnacks.', 'Your evening break, delivered.'],
      ['Evening\ncravings?', 'Momos, rolls or pakoda. Take your pick.'],
      ['Treat yourself.', 'A small snack, delivered hot.']] },
    night: { icon: 'moon', picks: [['biryani', 'Biryani'], ['chicken_curry', 'Chicken'], ['naan', 'Naan'], ['noodles', 'Noodles']], v: [
      ['Dinner, sorted.', 'Hot food, live tracking, zero extra fees.'],
      ['Skip the dishes\ntonight.', 'Let a local kitchen do the cooking.'],
      ['Comfort food\nfor dinner.', 'Biryani, curries and more.'],
      ['Long day?', 'Relax. We’ll bring dinner to you.'],
      ['Tonight’s\ndinner.', 'Local kitchens, real food, no hidden charges.']] },
    late: { icon: 'moon', picks: [['biryani', 'Biryani'], ['fried_rice', 'Fried rice'], ['noodles', 'Noodles'], ['shakes', 'Shakes']], v: [
      ['Midnight cravings?', 'These kitchens are still open.'],
      ['Up late?', 'Some kitchens are still cooking. See below.'],
      ['Late-night\nhunger?', 'Take a break with something tasty.'],
      ['Late-night\nfood.', 'Hot food from kitchens still open.']] },
  };
  const WXMOOD = {
    rain: { icon: 'rain', picks: [['chai', 'Chai'], ['pakoda', 'Pakoda'], ['noodles', 'Noodles'], ['biryani', 'Biryani']], v: [
      ['Rain outside.\n{dish} inside.', 'We’ll bring it hot. Rain can slow riders a little.'],
      ['Rainy day\nplans: stay in.', 'Cosy food, zero fees. Rain can slow riders a little.'],
      ['Rainy day,\nhot {dish}.', 'Hot food while it pours. Riders may take a few extra minutes.'],
      ['It’s pouring.\nStay in.', 'Please allow a little extra time for riders.']] },
    storm: { icon: 'storm', picks: [['chai', 'Chai'], ['pakoda', 'Pakoda'], ['curry', 'Curry'], ['biryani', 'Biryani']], v: [
      ['Stay in.\nStay dry.', 'Riders take the safe road. Allow a few extra minutes.'],
      ['Storm outside?\nStay cosy.', 'Safety first for our riders, so orders may be a bit slower.'],
      ['Stormy day.\nComfort food.', 'We deliver carefully in storms. Thanks for your patience.']] },
    fog: { icon: 'cloud', picks: [['chai', 'Chai'], ['idli', 'Idli'], ['dosa', 'Dosa'], ['omelette', 'Omelette']], v: [
      ['Foggy start?', 'A hot chai fixes most things.'],
      ['Low visibility,\nhigh cravings.', 'Warm breakfast, delivered with care.']] },
    hot: { icon: 'sun', picks: [['shakes', 'Shakes'], ['curd_rice', 'Curd rice'], ['sweets', 'Sweets'], ['cakes', 'Cakes']], v: [
      ['Too hot to\nstep out.', 'Cool shakes and curd rice, delivered.'],
      ['Heatwave?\nStay cool.', 'Cold shakes and curd rice. Stay in, stay cool.'],
      ['Summer\nspecials.', 'Beat the heat with something cold.']] },
  };
  const slotPick = (arr, mins = 20, salt = 0) => arr[(Math.floor(Date.now() / (mins * 60000)) + salt) % arr.length];
  // short lines that keep Home feeling alive: one rotates every few seconds under the weather card
  const TICK = [['💸', 'Zero platform fee.'], ['🧾', 'Your bill = menu price + delivery. Nothing else.'], ['📦', 'No packaging charge.'], ['✨', 'Convenience fee: ₹0. Always.'],
    ['🛵', 'Track your rider live, every turn.'], ['🍛', 'Local kitchens. Real food. Fair prices.'], ['😌', 'Hot food, delivered with care.'], ['🧾', 'Every rupee shown before you pay.'],
    ['⚡', 'Order in under a minute.'], ['🏆', 'Support local kitchens.'], ['🔥', 'Fresh from the kitchen, straight to your door.'], ['💛', 'Good food from your neighbourhood.']];
  const ADDED = ['Added to cart', 'Added. Great choice', 'Added to your cart', 'Added. Good pick', 'Item added to cart'];
  const anyOf = (arr) => arr[Math.floor(Math.random() * arr.length)];
  let tickIv = null;
  const startTick = () => { const el = document.getElementById('u-tick-t'); if (!el || el.dataset.on) return; el.dataset.on = '1'; let i = Math.floor(Math.random() * TICK.length); const ic = () => document.getElementById('u-tick-i'); const show = () => { const t = document.getElementById('u-tick-t'); if (t) t.textContent = TICK[i][1]; if (ic()) ic().textContent = TICK[i][0]; }; show();
    clearInterval(tickIv); tickIv = setInterval(() => { const t = document.getElementById('u-tick-t'); if (!t) return clearInterval(tickIv); if (document.hidden) return;
      t.classList.add('out'); ic()?.classList.add('out'); setTimeout(() => { i = (i + 1) % TICK.length; show(); t.classList.remove('out'); ic()?.classList.remove('out'); }, 280); }, 4200); };
  const WXWORD = { clear: 'Clear', clouds: 'Cloudy', fog: 'Foggy', haze: 'Hazy', drizzle: 'Drizzle', rain: 'Rain', storm: 'Storm', hot: 'Hot' };
  const moodNow = (wx) => {
    const part = PV.get('mood') || dayPart(), cond = PV.get('wx') || wx?.condition || '', temp = PV.has('temp') ? Number(PV.get('temp')) : wx?.temp_c;
    const k = cond === 'storm' ? 'storm' : cond === 'rain' || cond === 'drizzle' ? 'rain' : cond === 'fog' && part === 'morning' ? 'fog' : temp >= 35 && (part === 'noon' || part === 'evening') ? 'hot' : '';
    const base = k ? WXMOOD[k] : MOOD[part], [title, line] = slotPick(base.v, 20, part.length);
    const m = { ...base, title, line, part, wx: k || (cond === 'fog' ? 'haze' : cond), temp };      // daytime haze keeps the bright colours (grey only for real morning fog)
    if (!k && (part === 'night' || part === 'late')) m.icon = cond === 'clouds' ? 'cloud' : 'moon'; else if (!k && cond === 'clouds') m.icon = 'cloud';
    return m;
  };
  const applyMood = (m) => { const b = document.body.dataset; b.mood = m.part; b.wx = m.wx || 'clear'; };
  // the sky layer: rain drops, lightning, stars, a slow sun glow or drifting clouds (CSS only, paused when motion is reduced)
  let seed = 0; const R = (a, z) => { seed = (seed * 9301 + 49297) % 233280; return (a + (seed / 233280) * (z - a)).toFixed(2); };      // fixed sequence: same layout on every refresh (no flicker)
  // the sky layer over the photo. Every effect is CSS only (no canvas), positions are fixed (no flicker on refresh),
  // and everything stops for people who ask their phone for reduced motion.
  const sky = (m) => { seed = 7; const n = (k, f) => Array.from({ length: k }, f).join('');
    const night = m.part === 'night' || m.part === 'late';
    if (m.wx === 'rain' || m.wx === 'storm') { const st = m.wx === 'storm';
      return `<div class="u-sky rainy${st ? ' stormy' : ''}" aria-hidden="true"><canvas class="rainc" data-storm="${st ? 1 : 0}"></canvas>
        <div class="glass">${n(st ? 3 : 4, () => `<s style="left:${R(40, 96)}%;top:${R(5, 60)}%;--z:${R(.6, 1.4)};animation-delay:-${R(0, 9)}s;opacity:.85"></s>`)}</div>
        ${st ? '<svg class="bolt" viewBox="0 0 40 120"><path d="M22 0 6 64h14l-8 56 24-74H22L32 0z"/></svg><b class="flash"></b>' : ''}</div>`; }
    if (m.wx === 'fog') return `<div class="u-sky misty" aria-hidden="true">${n(4, (_, k) => `<i style="top:${15 + k * 20}%;animation-delay:-${k * 5}s"></i>`)}</div>`;
    if (night) return `<div class="u-sky starry" aria-hidden="true">${n(26, () => `<i style="left:${R(0, 100)}%;top:${R(0, 75)}%;animation-delay:-${R(0, 4)}s;width:${R(1, 2.6)}px;height:${R(1, 2.6)}px"></i>`)}
        <b class="moonglow"></b><em class="shoot"></em><em class="shoot s2"></em>${m.wx === 'clouds' ? '<span class="nclouds"><i></i><i></i></span>' : ''}</div>`;
    if (m.wx === 'clouds') return '<div class="u-sky cloudy" aria-hidden="true"><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i></div>';
    if (m.wx === 'hot') return `<div class="u-sky sunny hot" aria-hidden="true"><b class="rays"></b><b class="sunball"></b>${n(4, (_, k) => `<i class="haze" style="bottom:${k * 14}%;animation-delay:-${k * .7}s"></i>`)}</div>`;
    return `<div class="u-sky sunny" aria-hidden="true"><b class="rays"></b><b class="sunball"></b>${n(3, (_, k) => `<i class="flare" style="--k:${k}"></i>`)}</div>`; };
  // only suggest dishes that are on today's menus; the search word is the word the menus actually use
  const reOf = (k) => (CATS.find(([c]) => c === k) || DISH.find(([c]) => c === k) || [])[CATS.some(([c]) => c === k) ? 2 : 1];
  // dish names of open kitchens only (not restaurant names or cuisines)
  const livePicks = (m, all) => { const txt = all.filter((x) => x.is_open).map((x) => x.dish_names || '').join(' | '), seen = new Set(), out = [];
    for (const [k, l] of [...m.picks, ['biryani', 'Biryani'], ['fried_rice', 'Fried rice'], ['noodles', 'Noodles'], ['curry', 'Curry'], ['chai', 'Chai'], ['shakes', 'Shakes']]) {
      if (out.length >= 4 || seen.has(k)) continue; seen.add(k); const re = reOf(k), hit = re && txt.match(re); if (!hit) continue;
      const w = hit[0].trim(); out.push([k, l, w.charAt(0).toUpperCase() + w.slice(1)]); }
    return out; };
  // ---------- "Pakka Street": the home hero. A small living neighbourhood drawn in SVG that follows the real time of day and
  // weather: the sun or moon sits where it really is in the sky, windows light up at night, the kitchen chimney steams, and a
  // Pakka Local rider rides from the kitchen to a hostel where a pin drops ("Delivered"). Only true content: dishes on today's
  // menus, real open-kitchen count. CSS/SVG only, no images to download; everything stops for reduced motion.
  const STREET_WORD = { morning: 'Good morning', noon: 'Good afternoon', evening: 'Good evening', night: 'Good evening', late: 'Up late' };
  const street = (m) => { const night = m.part === 'night' || m.part === 'late', wet = m.wx === 'rain' || m.wx === 'storm';
    const win = (x, y, w, h, k) => `<rect class="win" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" style="--d:${(k * 0.73) % 4}s"/>`;
    const wins = (x0, y0, cols, rows, dx, dy, w = 9, h = 10, k0 = 0) => { let o = ''; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) o += win(x0 + c * dx, y0 + r * dy, w, h, k0 + r * cols + c); return o; };
    return `<svg class="sc-st" viewBox="50 0 512 150" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <g class="far">${[[40, 70], [100, 52], [150, 78], [210, 60], [300, 74], [350, 48], [420, 66], [480, 56], [540, 72]].map(([x, h]) => `<rect x="${x}" y="${118 - h}" width="${46}" height="${h}" rx="3"/>`).join('')}</g>
      ${night || wet ? '' : `<g class="cld"><path d="M30 34a10 10 0 0 1 19-4 8 8 0 0 1 12 7H30z"/><path class="c2" d="M380 22a12 12 0 0 1 23-5 9 9 0 0 1 14 8h-37z"/></g>`}
      ${m.part === 'morning' && !wet ? '<g class="birds"><path d="M0 0q4-4 8 0q4-4 8 0"/><path d="M14 8q3-3 6 0q3-3 6 0"/></g>' : ''}
      <g class="kit"><rect class="b1" x="66" y="58" width="104" height="62" rx="6"/><path class="roof" d="M60 60 L118 34 L176 60z"/>
        <rect class="b2" x="142" y="30" width="12" height="22"/><g class="smoke"><circle cx="148" cy="24" r="5"/><circle cx="148" cy="24" r="6"/><circle cx="148" cy="24" r="4"/></g>
        <rect class="sign" x="86" y="64" width="64" height="15" rx="7"/><text x="118" y="75" class="st">KITCHEN</text>
        <rect class="fire" x="80" y="86" width="30" height="24" rx="3"/><rect class="b2" x="124" y="86" width="26" height="34" rx="2"/>${win(84, 90, 22, 16, 1)}</g>
      <g class="pg"><rect class="b1" x="192" y="44" width="70" height="76" rx="4"/><rect class="b2" x="192" y="44" width="70" height="8" rx="3"/>${wins(200, 58, 4, 4, 15, 14, 9, 9, 3)}<text x="227" y="50.5" class="lb">PG</text></g>
      <g class="tree t1"><rect x="282" y="96" width="4" height="24" class="trunk"/><circle cx="284" cy="90" r="13" class="leaf"/></g>
      <g class="tree t2"><rect x="340" y="100" width="4" height="20" class="trunk"/><circle cx="342" cy="94" r="10" class="leaf"/></g>
      <g class="hos"><rect class="b1" x="372" y="30" width="86" height="90" rx="4"/><rect class="b2" x="372" y="30" width="86" height="9" rx="3"/>${wins(380, 46, 5, 5, 16, 14, 9, 9, 9)}<text x="415" y="37.5" class="lb">HOSTEL</text><rect class="b2" x="405" y="104" width="20" height="16" rx="2"/></g>
      <g class="col"><rect class="b1" x="472" y="52" width="80" height="68" rx="4"/><path class="roof" d="M466 54 L512 32 L558 54z"/><rect class="b2" x="510" y="16" width="2" height="18"/><path class="flag" d="M512 16h14l-4 4 4 4h-14z"/>${wins(480, 64, 4, 3, 18, 15, 10, 10, 30)}<text x="512" y="49" class="lb">COLLEGE</text></g>
      <rect class="road" x="-900" y="120" width="2400" height="60"/><line class="lane" x1="-900" y1="136" x2="1500" y2="136"/><rect class="kerb" x="-900" y="118" width="2400" height="3"/>
      <g class="pin"><g class="pi"><path d="M415 0c-8 0-14 6-14 14 0 10 14 22 14 22s14-12 14-22c0-8-6-14-14-14z"/><circle cx="415" cy="14" r="5" class="pd"/></g><g class="tag"><rect x="380" y="-22" width="70" height="18" rx="9"/><text x="415" y="-9.5">Delivered ✓</text></g></g>
      <g class="ride"><g class="bob"><path class="spd" d="M-12 -6h-16M-10 0h-22M-12 6h-14"/><g transform="translate(0 -1) scale(.42)">${BIKE}</g></g></g>
    </svg>`; };
  // the Pakka Local rider: a delivery motorbike drawn in SVG with 3D shading (gradients), a glowing headlight beam, glowing
  // wheels and a 3D Pakka Local box on the rider's back. Origin = rear wheel centre (tyres touch the road 28 units below).
  const BIKE = `<defs>
    <linearGradient id="pkTank" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a4a"/><stop offset=".45" stop-color="#ff6a1a"/><stop offset="1" stop-color="#b83d0a"/></linearGradient>
    <linearGradient id="pkJack" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a3d"/><stop offset="1" stop-color="#c2410c"/></linearGradient>
    <linearGradient id="pkBoxF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#ffe9dc"/></linearGradient>
    <linearGradient id="pkBoxT" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff7a2e"/><stop offset="1" stop-color="#e2550f"/></linearGradient>
    <linearGradient id="pkBoxS" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c2410c"/><stop offset="1" stop-color="#9a3412"/></linearGradient>
    <linearGradient id="pkBeam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff6c4" stop-opacity=".95"/><stop offset=".35" stop-color="#fff3b0" stop-opacity=".45"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/></linearGradient>
    <linearGradient id="pkMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2f4f7"/><stop offset=".5" stop-color="#a7adb8"/><stop offset="1" stop-color="#5b616c"/></linearGradient>
    <linearGradient id="pkVisor" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a5dff"/><stop offset=".5" stop-color="#151a3a"/><stop offset="1" stop-color="#050714"/></linearGradient>
    <radialGradient id="pkHelm" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffb27a"/><stop offset=".5" stop-color="#ff6a1a"/><stop offset="1" stop-color="#a83707"/></radialGradient>
    <radialGradient id="pkGlow"><stop offset="0" stop-color="#fffbe0"/><stop offset=".4" stop-color="#ffe680" stop-opacity=".8"/><stop offset="1" stop-color="#ffd24a" stop-opacity="0"/></radialGradient>
    <filter id="pkBlur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter>
    <filter id="pkSoft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <path class="beam" d="M138 -62 L330 -96 L330 22 Z" fill="url(#pkBeam)"/>
    <ellipse cx="62" cy="30" rx="96" ry="7" fill="#000" opacity=".28" filter="url(#pkSoft)"/>
    ${[0, 118].map((x) => `<g transform="translate(${x} 0)"><circle class="wglow" r="31" fill="none" stroke="#ff8a3d" stroke-width="6" filter="url(#pkBlur)"/>
      <circle r="28" fill="#141018"/><circle r="28" fill="none" stroke="#2a2430" stroke-width="2"/><circle r="20" fill="none" stroke="#ffb347" stroke-width="3"/><circle r="20" fill="none" stroke="#fff3c4" stroke-width="1" opacity=".9"/>
      <g class="spk" stroke="#cfd3da" stroke-width="2.4" stroke-linecap="round"><circle r="19" fill="none" stroke="none"/>${[0, 60, 120].map((a) => `<line x1="0" y1="-19" x2="0" y2="19" transform="rotate(${a})"/>`).join('')}</g>
      <circle r="6" fill="url(#pkMetal)"/><circle r="2.2" fill="#ff6a1a"/></g>`).join('')}
    <path d="M0 0 L52 -14" stroke="url(#pkMetal)" stroke-width="7" stroke-linecap="round"/><path d="M20 -10 Q50 -6 76 -18" stroke="url(#pkMetal)" stroke-width="6" fill="none" stroke-linecap="round"/>
    <path d="M-6 -14 L28 -8" stroke="#3a3f48" stroke-width="9" stroke-linecap="round"/>
    <rect x="46" y="-36" width="34" height="26" rx="6" fill="#3a3f48"/><rect x="50" y="-32" width="26" height="4" rx="2" fill="#6b717c"/><rect x="50" y="-24" width="26" height="4" rx="2" fill="#6b717c"/>
    <path d="M118 0 L104 -58" stroke="url(#pkMetal)" stroke-width="6" stroke-linecap="round"/><path d="M92 -30 A30 30 0 0 1 144 -22" stroke="#ff6a1a" stroke-width="5" fill="none" stroke-linecap="round"/>
    <path d="M-14 -40 L30 -46 L40 -38 L-8 -30 Z" fill="url(#pkTank)"/>
    <path d="M-18 -38 h7 v6 h-7z" fill="#ff2a3d"/><circle class="tail" cx="-16" cy="-35" r="6" fill="#ff2a3d" filter="url(#pkBlur)"/>
    <path d="M14 -50 Q40 -56 58 -50 L54 -42 Q34 -46 16 -42 Z" fill="#1d1a22"/>
    <path d="M54 -52 Q66 -66 90 -62 Q102 -58 100 -46 L60 -38 Z" fill="url(#pkTank)"/><path d="M62 -56 Q74 -62 88 -60" stroke="#ffd2b0" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".8"/>
    <path d="M96 -66 L120 -70 L124 -52 L104 -46 Z" fill="url(#pkTank)"/>
    <circle class="hlg" cx="124" cy="-60" r="16" fill="url(#pkGlow)"/><circle cx="122" cy="-60" r="6" fill="#fffdf0"/><circle cx="122" cy="-60" r="6" fill="none" stroke="#cfd3da" stroke-width="2"/>
    <path d="M98 -70 L106 -82 L116 -80" stroke="#2a2430" stroke-width="4" fill="none" stroke-linecap="round"/>
    <path d="M34 -50 Q40 -34 66 -32 L78 -12 L70 -8 L58 -24 Q36 -24 26 -44 Z" fill="#26303f"/><path d="M76 -12 l12 0 l0 6 l-16 0 z" fill="#111"/>
    <path d="M30 -52 Q36 -92 70 -96 Q82 -94 84 -84 L66 -60 Q54 -50 36 -46 Z" fill="url(#pkJack)"/><path d="M44 -88 Q62 -94 76 -90" stroke="#ffd2b0" stroke-width="2" fill="none" opacity=".6"/>
    <path d="M72 -84 Q92 -78 104 -80" stroke="url(#pkJack)" stroke-width="9" stroke-linecap="round" fill="none"/><circle cx="106" cy="-80" r="4.5" fill="#1d1a22"/>
    <circle cx="80" cy="-110" r="17" fill="url(#pkHelm)"/><path d="M82 -116 Q98 -116 97 -102 Q90 -98 80 -102 Z" fill="url(#pkVisor)"/>
    <path d="M86 -113 Q92 -113 94 -108" stroke="#fff" stroke-width="1.8" fill="none" opacity=".75" stroke-linecap="round"/><path d="M66 -118 Q76 -128 90 -124" stroke="#fff" stroke-width="2.5" fill="none" opacity=".35" stroke-linecap="round"/>
    <g transform="translate(-6 -142)"><path d="M8 0 L56 0 L66 -10 L18 -10 Z" fill="url(#pkBoxT)"/><path d="M56 0 L66 -10 L66 42 L56 52 Z" fill="url(#pkBoxS)"/>
      <rect x="8" y="0" width="48" height="52" rx="3" fill="url(#pkBoxF)"/><rect x="8" y="40" width="48" height="12" fill="#ff6a1a"/>
      <image href="/assets/logo.webp" x="11" y="4" width="42" height="34" preserveAspectRatio="xMidYMid meet"/><path d="M10 2 L54 2" stroke="#fff" stroke-width="1.5" opacity=".9"/></g>
    <path d="M38 -92 L50 -60" stroke="#1d1a22" stroke-width="3"/>`;
  const moodCard = (m, all = []) => { const picks = livePicks(m, all), shut = !picks.length, openN = all.filter((x) => x.is_open).length;
    const next = shut ? all.map((x) => x.next_open_at).filter(Boolean).sort()[0] : null;
    const [, hl] = picks[0] || [m.picks[0][0], 'Hot food', ''], title = m.title.replace('{dish}', hl), cond = WXWORD[m.wx] || '';
    const line = shut ? `Kitchens are closed right now.${next ? ` ${opensTxt(next)}.` : ''}` : m.line;
    const h = new Date().getHours() + new Date().getMinutes() / 60, night = m.part === 'night' || m.part === 'late';
    const t = night ? ((h + 24 - 19) % 24) / 11 : Math.min(1, Math.max(0, (h - 6) / 13));                    // where the sun / moon is on its arc
    const orb = `left:${(8 + t * 78).toFixed(1)}%;top:${(58 - Math.sin(Math.PI * t) * 46).toFixed(1)}%`;
    const who = (PL.session()?.user?.name || '').trim().split(/\s+/)[0];
    seed = 11; const stars = night ? Array.from({ length: 22 }, () => `<i style="left:${R(0, 100)}%;top:${R(2, 55)}%;animation-delay:-${R(0, 4)}s"></i>`).join('') : '';
    return `<section class="u-scene" data-part="${m.part}" data-wx="${m.wx || 'clear'}" aria-label="${e(title.replace('\n', ' '))}">
      <div class="sc-sky" aria-hidden="true"><b class="orb ${night ? 'moon' : 'sun'}" style="${orb}"></b>${stars ? `<span class="stars">${stars}</span>` : ''}</div>
      ${m.wx === 'rain' || m.wx === 'storm' || m.wx === 'fog' ? sky(m) : ''}
      ${street(m)}
      <div class="sc-top">
        <div class="sc-meta"><span class="wx">${WXI[m.icon] || WXI.sun}${Number.isFinite(m.temp) ? `<b>${Math.round(m.temp)}°</b>` : ''}${cond ? `<span>${cond}</span>` : ''}</span>
          ${openN ? `<span class="live"><i></i>${openN} kitchen${openN > 1 ? 's' : ''} open</span>` : ''}</div>
        <p class="hi">${e(STREET_WORD[m.part] || 'Hello')}${who ? `, ${e(who)}` : ''}</p>
        <h2>${e(title).replace('\n', '<br>')}</h2><p class="ln">${e(line)}</p>
        ${shut ? '' : `<div class="sc-picks">${picks.slice(0, 4).map(([k, l, q], i) => `<button class="pk${i ? '' : ' main'}" data-act="mood-q" data-q="${e(q)}" style="--i:${i}">${i ? e(l) : `Order ${e(l.toLowerCase())}`}${i ? '' : I('chev')}</button>`).join('')}</div>`}
      </div>
    </section>`; };
  // the strip under the hero: true promises, gliding past (duplicated once so the loop is seamless)
  const liveStrip = (all) => { const n = all.filter((x) => x.is_open).length;
    const items = [['💸', '₹0 platform fee'], ['📦', '₹0 packaging'], ['🛵', 'Live rider tracking'], n ? ['🍳', `${n} kitchen${n > 1 ? 's' : ''} cooking now`] : null, ['🔒', 'Secure online payment'], ['🧾', 'Every rupee shown before you pay']].filter(Boolean);
    const row = items.map(([i, t]) => `<span class="it"><b>${i}</b>${e(t)}</span>`).join('<span class="sep"></span>');
    return `<div class="u-prom" aria-label="${e(items.map(([, t]) => t).join(', '))}"><div class="tr" aria-hidden="true">${row}<span class="sep"></span>${row}<span class="sep"></span></div></div>`; };
  // opening screen: the first thing people see when they open Pakka Local (first visit, then again after a week)
  const INTRO_KEY = 'pl.intro.seen', WEEK = 7 * 864e5;
  const introDue = () => { try { return Date.now() - Number(localStorage.getItem(INTRO_KEY) || 0) > WEEK; } catch { return true; } };
  const showIntro = () => { if (!introDue() || document.getElementById('u-intro')) return;
    const el = document.createElement('div'); el.id = 'u-intro'; el.className = 'u-intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Welcome to Pakka Local');
    const pics = ['biryani', 'dosa', 'curry', 'thali', 'noodles', 'momos', 'pizza', 'burger', 'idli'];
    el.innerHTML = `<div class="hero" aria-hidden="true"><div class="grid">${pics.map((k, i) => `<img src="${small(catPic(k))}" alt="" style="animation-delay:${i * 40}ms">`).join('')}</div>
        <div class="brand"><span class="lg"><img src="/assets/logo.webp" alt="" width="60" height="60"></span><b>Pakka Local</b><span>Food from kitchens near your PG, hostel or college</span></div></div>
      <div class="sheet"><span class="eyebrow">The Pakka promise</span><h1><span class="w1">Pay for the food.</span><br><span class="w2"><mark>Not the fees.</mark></span></h1>
        <p class="lead">Your bill is the menu price plus delivery by distance. No hidden charges.</p>
        <ul class="fees">${ZERO.map(([t], k) => `<li style="--d:${k * 90 + 150}ms"><span class="ic">${I('check')}</span><span class="t"><s>${t}</s></span><span class="z"><b>₹0</b></span></li>`).join('')}</ul>
        <p class="note">${I('info')} Every rupee is shown in your bill before you pay.</p>
        <button class="btn block lg go" data-act="intro-go"><span>Start ordering</span>${I('chev')}</button></div>`;
    document.body.append(el); setTimeout(() => el.querySelector('.go')?.focus(), 300); };
  PL.actions['intro-go'] = () => { try { localStorage.setItem(INTRO_KEY, String(Date.now())); } catch {} const el = document.getElementById('u-intro'); if (!el) return; el.classList.add('out'); setTimeout(() => el.remove(), 480); };
  showIntro();
  // 3rd-order offers (Anupama biryani ₹39, 10x shawarma ₹69): guests and customers with 0-2 delivered orders from that restaurant see
  // them; each disappears once used or past the 3rd order. Always a list
  const offer3 = () => PL.api(`/api/${PL.isGuest() || !PL.session() ? 'public' : 'customer'}/offers/third`).then((x) => x.offers || (x.offer?.show ? [x.offer] : [])).catch(() => []);
  // design B (owner's pick, 17 Dec): dark card, big yellow ₹39 over the struck-out usual price, the dish's own photo from the right,
  // and the progress (dots + "2 more orders to go") on one line; when ready, a yellow "Order now" button
  const o3Card = (o) => { const word = o.word || 'dish', done = o.guest ? 0 : o.done, more = `${o.left} more order${o.left === 1 ? '' : 's'} to go`;
    const line = o.ready ? `Ready now · keep only this ${word} in your cart` : o.guest ? `Order 3 times · the 3rd ${word} is ${rs(o.price_paise)}` : `${done} of 2 orders done · ${more}`;
    const pic = o.image_path ? pubImg(o.image_path) : dishPic(o.items?.[0]?.name || o.item_name);
    const dots = `<span class="dots">${[0, 1].map((k) => `<i class="${k < done ? 'on' : ''}"></i>`).join('')}<i class="gift"></i></span>`;
    return `<button class="u-o3 ${o.ready ? 'ready' : ''} ${pic ? '' : 'nopic'}" data-act="go" data-path="/r/${o.restaurant_id}" aria-label="3rd order offer: ${e(o.item_name)} for ${rs(o.price_paise)}${o.was_paise ? `, usually ${rs(o.was_paise)}` : ''}, plus delivery fee. ${line}">
      ${pic ? `<span class="pic"><img src="${pic}" alt="" loading="lazy" decoding="async"></span>` : ''}
      <span class="tx"><span class="tag">${o.ready ? 'UNLOCKED' : 'YOUR 3RD ORDER'}</span>
        <span class="price">${o.was_paise ? `<s class="was">${rs(o.was_paise)}</s>` : ''}<b class="now">${rs(o.price_paise)}</b><small class="plus">+ delivery</small></span>
        <span class="what">${e(o.item_name)}</span><span class="fine">${o.ready ? `Keep only this ${word} in your cart` : e(o.restaurant_name)}</span>
        <span class="foot">${o.ready ? `<span class="cta">Order now${I('chev')}</span>` : `${dots}${o.guest ? `2 orders, then ${rs(o.price_paise)}` : more}`}</span></span></button>`; };
  // two offers: a row to swipe sideways with dots under it (side by side on wide screens); one offer: just the card
  const o3Row = (list) => (list.length < 2 ? list.map(o3Card).join('') : `<div class="u-o3s" id="u-o3s">${list.map(o3Card).join('')}</div><div class="u-bdots o3d" id="u-o3d">${list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>`);
  // extras on Home (weather, offers, dish rows) never hold up the restaurants: on weak internet Home opens without them and
  // they appear with the next refresh, as soon as they have arrived
  const late = {}; const soon = (key, p, none, ms = 2500) => Promise.race([p.then((v) => (late[key] = v)), new Promise((r) => setTimeout(() => r(late[key] || none), ms))]);
  async function home() {
    const o3p = soon(`o3${PL.session()?.user?.id || ''}`, offer3(), []), hdp = PL.api(`/api/${PL.isGuest() ? 'public' : 'customer'}/home-dishes${S.veg ? '?veg=1' : ''}`).catch(() => ({ budget: [], suggest: [] }));
    const [c, r, my, me, adr, ob, wxr] = await Promise.all([PL.api('/api/public/config'), PL.api('/api/public/restaurants'), ...(PL.session() ? [PL.api('/api/customer/orders').catch(() => ({ orders: [] })), PL.api('/api/customer/me').catch(() => ({ user: {} })), PL.api('/api/customer/addresses').catch(() => ({ addresses: [] })), PL.api('/api/push/banner').catch(() => ({ banner: null }))]
      : [{ orders: [] }, { user: {} }, { addresses: [] }, { banner: null }]), soon('wx', PL.api('/api/public/weather').catch(() => ({ weather: null })), { weather: null })]);
    // signed-in customers get suggestions from their own orders; guests get popular and well-rated dishes
    const hd = await soon(`hd${!!S.veg}${PL.session()?.user?.id || ''}`, hdp, { budget: [], suggest: [] });
    const mood = moodNow(wxr.weather); applyMood(mood);
    const offer = ob.banner && !S.banDone?.has(ob.banner.id) ? ob.banner : null; S.offerNow = offer;
    const all = r.restaurants; S.allR = all; const open = all.filter((x) => x.is_open), active = my.orders.filter((o) => ACTIVE.includes(o.status));
    if (c.maintenance) return maintPage(c, active);
    const ad = adr.addresses, cur = ad.find((x) => x.id === S.addrId) || ad.find((x) => x.is_default) || ad[0];
    S.curPt = cur && cur.lat != null && cur.lng != null ? { lat: cur.lat, lng: cur.lng } : null;
    const name = (me.user?.name || '').trim().split(' ')[0].replace(/^\p{Ll}/u, (c) => c.toUpperCase());      // greet with a capital: "Gowtham"
    const counts = Object.fromEntries(CATS.map(([k]) => [k, all.filter((x) => catsOf(textOf(x)).includes(k)).length]));
    const cats = CATS.filter(([k]) => counts[k]);
    // search hints = real dishes on Pakka Local right now (open kitchens first), shuffled; restaurant names fill in if menus are short
    const seen = new Set(), dn = [];
    for (const x of [...all].sort((p, q) => q.is_open - p.is_open)) for (const d of String(x.dish_names || '').split(' | ')) { const t = d.trim(), k2 = t.toLowerCase(); if (t && t.length <= 28 && !seen.has(k2)) { seen.add(k2); dn.push(t); } }
    // shuffled once per visit (not on every refresh: a changing word would redraw the whole page every few seconds)
    const wkey = dn.join('|');
    if (S.wordsKey !== wkey) { S.wordsKey = wkey; for (let i = dn.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [dn[i], dn[j]] = [dn[j], dn[i]]; }
      S.words = dn.length ? dn.slice(0, 14) : all.map((x) => x.name).slice(0, 8); }
    const ranked = [...open].sort((p, q) => (q.rating || 0) - (p.rating || 0)), menus = await soon('menus', menusFor(ranked.slice(0, 6).map((x) => x.id)), {});
    const picks = [...open].filter((x) => !S.veg || x.veg_count > 0).sort((p, q) => (q.rating || 0) - (p.rating || 0) || (q.rating_count || 0) - (p.rating_count || 0)).slice(0, 10);
    // banners: only true statements (real free-delivery rules from restaurants, real features)
    const fd = open.filter((x) => x.free_delivery_above_paise).sort((p, q) => p.free_delivery_above_paise - q.free_delivery_above_paise)[0];
    const top = cats[0];
    const plates = [...new Set([...cats.map(([k]) => k), 'biryani', 'pizza', 'dosa', 'burger', 'momos', 'shakes', 'noodles'])].slice(0, 6).map(catPic);      // six different photos: no plate repeats across slides
    // photo slides: real dishes (with photos) from open kitchens, one per restaurant first, then more; plus real offers
    // any available dish of an open kitchen; its own photo, or the matching food photo when the restaurant has not uploaded one
    const pool = []; for (let k = 0; k < 3; k++) for (const x of ranked.slice(0, 6)) { const i = (menus[x.id] || []).filter((d) => d.available && (d.image_path || !d.no_photo))[k]; if (i && vegOk(i.diet)) pool.push({ i, x, src: i.image_path ? pubImg(i.image_path) : (dishPic(i.name) || catPic(catsOf(textOf(x))[0] || 'thali')) }); }
    const used = new Set(), feat = [...pool.filter(({ x }) => !used.has(x.id) && used.add(x.id)), ...pool].filter((v, k, a) => a.indexOf(v) === k).slice(0, 4);
    const photoSlide = ({ i, x, src }, k) => `<button class="u-ban u-pban" data-act="sgo" data-path="/r/${x.id}" data-mq="${e(i.name)}" aria-label="${e(i.name)} from ${e(x.name)}">
        <img class="bg" src="${e(src)}" alt="" ${k ? 'loading="lazy"' : ''}><span class="shade"></span>
        <span class="k">${k === 0 ? 'Today’s pick' : rated(x) >= 4 ? `★ ${rated(x).toFixed(1)} rated kitchen` : 'Fresh from the kitchen'}</span>
        <b>${e(i.name)}</b><span class="s">${e(x.name)}${etaOf(x) ? ` · ${etaOf(x)}` : ''}</span>
        <span class="glass">${dietMark(i.diet)}<span class="pr">${rs(i.price_paise)}</span><span class="cta">Order now ${I('chev')}</span></span></button>`;
    S.dOff = c.deliveryOffers || null; const dO = S.dOff || {};
    const offerSlide = dO.half_above_paise || dO.free_above_paise ? fxSlide(1, `data-act="go" data-path="/search"`, 'Delivery offer', dO.half_above_paise ? `<em class="pct">50%</em> off delivery above ${rs(dO.half_above_paise)}` : `Free delivery above ${rs(dO.free_above_paise)}`,
      dO.half_above_paise && dO.free_above_paise ? `Free delivery above ${rs(dO.free_above_paise)}, from every restaurant` : 'From every restaurant', 'Order now', plates.slice(3, 5)) : '';
    const bans = [...feat.map(photoSlide), offerSlide, fd && `<button class="u-ban u-pban" data-act="go" data-path="/r/${fd.id}"><img class="bg" src="${e(coverOf(fd))}" alt="" loading="lazy"><span class="shade or"></span><span class="k">Free delivery</span><b>On orders above ${rs(fd.free_delivery_above_paise)}</b><span class="s">from ${e(fd.name)}</span><span class="glass"><span class="cta">Order now ${I('chev')}</span></span></button>`,
      // three colourful feature slides with floating 3D plates (real food photos); always true statements
      fxSlide(1, top ? `data-act="cat" data-k="${top[0]}"` : `data-act="go" data-path="/search"`, top ? 'Near you' : 'Hungry?', top ? `${e(top[1])} from local kitchens` : 'Local kitchens, delivered hot',
        top ? `${counts[top[0]]} restaurant${counts[top[0]] > 1 ? 's' : ''} serving it now` : 'Fresh food from kitchens around you', 'Explore', plates.slice(0, 3)),
      fxSlide(2, `data-act="go" data-path="/orders"`, 'Live tracking', 'Watch your rider on the map', 'From the restaurant to your gate', 'My orders', [], 'route'),
      fxSlide(3, `data-act="go" data-path="/search"`, 'Easy checkout', 'Pay online. No cash needed.', 'Every charge shown before you pay', 'Order now', [], 'card')].filter(Boolean);
    const notes = [c.paymentsAvailable === false ? `<div class="u-pill-note">${I('info')}<span>Ordering opens soon. You can browse menus now.</span></div>` : '', !c.ridersAvailable ? `<div class="u-pill-note warn">${I('bike')}<span>${e(c.noRiderMessage)}</span></div>` : ''].join('');
    const live = active[0];
    // A: dishes under Rs 99 / 149 / 199 at kitchens open now; D: dishes in the most orders of the last 7 days (server counts)
    const rOf = Object.fromEntries(all.map((x) => [x.id, x])), asCard = (d) => ({ i: d, x: rOf[d.restaurant_id] || { id: d.restaurant_id, name: d.restaurant }, src: d.image_path ? pubImg(d.image_path) : (dishPic(d.name) || catPic(catsOf(d.name)[0] || catsOf(textOf(rOf[d.restaurant_id] || {}))[0] || 'thali')) });
    // budget bands do not overlap (Under 99, 100-149, 150-199); in each band: most ordered first, then dishes with a photo,
    // then fuller dishes, taking one kitchen after another so several kitchens are mixed. The chosen band is applied after
    // drawing (homeAfter), so the 6-second refresh does not redraw the page when the customer switches tabs.
    const bandOf = (p) => BANDS.find(([hi]) => p <= hi * 100)?.[0], bands = BANDS.map(([hi, label]) => [hi, label, mixKitchens(hd.budget.filter((d) => vegOk(d.diet) && bandOf(d.price_paise) === hi))]).filter((b) => b[2].length);
    S.budBands = bands.map(([hi, , l]) => [hi, l.length]);
    const sug = (hd.suggest || []).filter((d) => vegOk(d.diet)).map(asCard);
    return `<div class="u-head ${S.veg ? 'veg' : ''}" id="u-head"><div class="row1"><button class="u-loc" data-act="go" data-path="/addresses"><span class="pin">${I('pin')}</span><span class="txt"><b>${cur ? e(cur.kind === 'listed' ? cur.place_name || 'Selected place' : LBL[cur.label] || 'Home') : 'Set delivery location'}${I('chev')}</b><small>${c.testPayments ? '<i class="u-test">TEST</i>' : ''}${cur ? e(addrLine(cur, cur.kind === 'listed')) : 'Choose your PG, hostel or college'}</small></span></button>${hasApp() ? '' : `<button class="u-hinst" data-act="install-top" aria-label="Install the Pakka Local app">${I('plus')}<span>Install</span></button>`}${PL.isGuest() ? '<button class="u-glog" data-act="to-login">Log in</button>' : `${PL.inbox.btn()}<button class="u-av" data-act="go" data-path="/me" aria-label="Account">${e((name || 'P').charAt(0).toUpperCase())}</button>`}</div>
        <div class="u-srow"><a class="u-search" href="#/search" aria-label="Search for restaurants and dishes">${I('search')}<span class="ph">Search for <i id="u-word">‘${e(S.words[0] || 'your favourite food')}’</i></span></a><button class="u-vegsw ${S.veg ? 'on' : ''}" data-act="vegmode" role="switch" aria-checked="${S.veg}" aria-label="Veg mode"><span>VEG</span><i></i></button></div>
        ${S.veg ? `<div class="u-vegnote">${dietMark('veg')}<span><b>Veg mode is on.</b> Showing only veg dishes and kitchens that serve them.</span></div>` : ''}</div>
      ${(() => { try { return moodCard(mood, all); } catch (x) { console.warn('mood card skipped', x); return ''; } })()}
      ${liveStrip(all)}
      ${notes}${o3Row(S.o3 = (await o3p) || [])}
      ${offer ? offerCard(offer) : ''}
      ${bans.length ? `<div class="u-bans" id="u-bans">${bans.join('')}</div><div class="u-bdots" id="u-bdots">${bans.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      ${cats.length ? `<div class="u-sec"><h2>${name ? `What are you in the mood for, ${e(name)}?` : 'What are you in the mood for?'}</h2>${arrows('u-cats')}</div><div class="u-cats ${cats.length < 7 ? 'one' : ''}" id="u-cats">${cats.map(([k, l]) => `<button class="u-cat ${S.cat === k ? 'on' : ''}" data-act="cat" data-k="${k}" aria-pressed="${S.cat === k}"><span class="im"><img src="${small(catPic(k))}" alt=""></span>${e(l)}</button>`).join('')}</div>` : ''}
      ${sug.length > 1 ? `<div class="u-sec"><h2>${hd.personal ? 'Recommended for you' : 'Popular picks near you'}<small>${hd.personal ? 'Based on what you order' : 'Loved by people near you · tap ADD'}</small></h2>${arrows('u-sug')}</div>
        <div class="u-hscroll" id="u-sug">${sug.map((c, n) => dcard(c, false, c.i.reason, '', n < 3)).join('')}</div>` : ''}
      ${bands.length ? `<div class="u-sec"><h2>Meals on a budget<small>From kitchens open now</small></h2>${arrows('u-bud')}</div>
        <div class="u-btabs" role="tablist">${bands.map(([hi, label, l]) => `<button data-act="bud" data-p="${hi}" role="tab">${label}<small>${l.length}</small></button>`).join('')}</div>
        <div class="u-hscroll" id="u-bud">${bands.map(([hi, , l]) => l.slice(0, 16).map((d) => dcard(asCard(d), false, '', hi)).join('')).join('')}</div>` : ''}
      ${picks.length > 1 ? `<div class="u-sec"><h2>Top rated near you<small>${greet()}! These kitchens are open now</small></h2>${arrows('u-picks')}</div><div class="u-hscroll" id="u-picks">${picks.map((x) => `<button class="u-pick" data-act="go" data-path="/r/${x.id}"><span class="im" style="display:block">${img(coverOf(x))}${offerOf(x)}${logoOf(x, 'pk')}</span><h3>${e(x.name)}</h3><span class="mt">${rateBadge(x)}${etaOf(x) ? `<span class="u-dot"></span>${etaOf(x)}` : ''}</span><div class="cu">${e(x.cuisine || 'Local favourites')}</div></button>`).join('')}</div>` : ''}
      <div class="u-sec"><h2 id="u-count">${all.length} restaurant${all.length === 1 ? '' : 's'} to explore</h2></div>
      ${all.length > 1 ? `<div class="u-chips" id="u-chips"><button class="u-chip" data-act="sort">${I('filter')} Sort${S.sort && S.sort !== 'rel' ? ': ' + { rating: 'Rating', eta: 'Fastest' }[S.sort] : ''} ${I('chev', 'style="transform:rotate(90deg);width:14px;height:14px"')}</button>${[['open', 'Open now'], ['fast', 'Under 35 mins'], ['r4', 'Rating 4.0+'], ['veg', 'Pure veg']].filter(([k]) => k !== 'veg' || all.some((x) => x.veg_only)).map(([k, l]) => `<button class="u-chip ${S.fl?.[k] ? 'on' : ''}" data-act="fl" data-k="${k}" aria-pressed="${!!S.fl?.[k]}">${l}<span class="x">${I('x')}</span></button>`).join('')}</div>` : ''}
      ${all.length ? `<div class="u-list u-in" id="u-list">${all.map(card).join('')}</div><div id="u-none" class="hide">${empty('search', 'No restaurants match', 'Try removing a filter.', '<button class="btn ghost mt" data-act="fl-clear">Clear filters</button>')}</div>` : empty('bowl', 'No restaurants yet', 'Kitchens near you will appear here soon.')}
      ${cartCount() ? `<button class="u-cartbar u-homecart" data-act="go" data-path="/cart"><span class="l"><b>${cartCount()} item${cartCount() > 1 ? 's' : ''} · ${rs(cartTotal())}</b><small>from ${e(S.cart.rname || '')}</small></span><span class="r">View cart ${I('chev')}</span></button>` : ''}
      ${live && !cartCount() ? `<button class="u-live" data-act="go" data-path="/orders/${e(live.order_code)}"><span class="ic">${I(live.status === 'PICKED_UP' ? 'bike' : live.status === 'READY' ? 'box' : 'chef')}</span><span class="txt"><b>${e(SAY[live.status]?.[0] || live.status)}</b><small>${e(live.restaurant)}${active.length > 1 ? ` · +${active.length - 1} more` : ''}</small>${steps4(live.status)}</span>${live.eta_at && minsTo(live.eta_at) > 1 ? `<span class="u-leta"><b>${minsTo(live.eta_at)}</b>min</span>` : ''}<span class="go">Track ${I('chev')}</span></button>` : ''}
      ${bizFoot(c.business)}`;
  }
  // ADD button, or - n + once the dish is in the cart
  const addCtl = (i, x) => { const q = (S.cart.rid === x.id && S.cart.items[i.id]?.qty) || 0; const d = `data-id="${i.id}" data-rid="${x.id}" data-rn="${e(x.name)}" data-n="${e(i.name)}" data-p="${i.price_paise}" data-dt="${e(i.diet || '')}" data-im="${e(i.image_path || '')}"`;
    return q ? `<span class="u-step sm"><button data-act="dec" data-id="${i.id}" aria-label="Remove one ${e(i.name)}">−</button><span>${q}</span><button data-act="inc" ${d} aria-label="Add one ${e(i.name)}">+</button></span>` : `<button class="u-add sm" data-act="inc" ${d} aria-label="Add ${e(i.name)}">ADD</button>`; };
  // dish card used by the home rows (photo, veg mark, kitchen, price, ADD)
  const dcard = ({ i, x, src }, hidden, why = '', band = '', eager = false) => `<div class="u-dcard u-dc2 ${hidden ? 'hide' : ''}" data-act="sgo" data-path="/r/${x.id}" data-mq="${e(i.name)}" ${band ? `data-band="${band}"` : ''} role="link" tabindex="0"><span class="im">${img(src, '', i.name, false, eager)}${i.image_path ? '' : '<i class="rep">Representative image</i>'}${why ? `<i class="why ${e(i.reason_code || '')}">${e(why)}</i>` : ''}</span>
          <span class="nm">${dietMark(i.diet)}<b>${e(i.name)}</b></span><small>${e(x.name)}${etaOf(x) ? ` · ${etaOf(x)}` : ''}</small>
          <span class="ft"><span class="pr">${rs(i.price_paise)}</span>${addCtl(i, x)}</span></div>`;
  const BANDS = [[99, 'Under ₹99'], [149, '₹100–149'], [199, '₹150–199']];
  // most ordered first, then with a photo, then the fuller (dearer) dish; then one kitchen after another
  const mixKitchens = (list) => { const by = new Map();
    for (const d of [...list].sort((a, b) => (b.orders_14d || 0) - (a.orders_14d || 0) || !!b.image_path - !!a.image_path || b.price_paise - a.price_paise)) { if (!by.has(d.restaurant_id)) by.set(d.restaurant_id, []); by.get(d.restaurant_id).push(d); }
    const qs = [...by.values()], out = []; while (qs.some((q) => q.length)) for (const q of qs) if (q.length) out.push(q.shift()); return out; };
  // show the chosen band (DOM only: no redraw, no lost scroll)
  const showBand = (reset) => { const bb = S.budBands || []; if (!bb.length) return;
    if (!bb.some(([hi]) => hi === S.bud)) S.bud = (bb.find(([, n]) => n >= 3) || bb[0])[0];
    document.querySelectorAll('.u-btabs button').forEach((b) => { const on = Number(b.dataset.p) === S.bud; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    document.querySelectorAll('#u-bud .u-dcard').forEach((c) => c.classList.toggle('hide', Number(c.dataset.band) !== S.bud));
    if (reset) PL.$('#u-bud')?.scrollTo({ left: 0, behavior: reduce() ? 'auto' : 'smooth' }); };
  PL.actions.bud = (el) => { S.bud = Number(el.dataset.p); showBand(true); };
  PL.actions.vegmode = () => { S.veg = !S.veg; try { localStorage.setItem('pl.veg', JSON.stringify(S.veg)); } catch {}
    PL.toast(S.veg ? 'Veg mode on: only veg dishes are shown' : 'Veg mode off', 'ok'); PL.rerender(); };
  // filters and sort work on the cards already on screen (no re-render, no lost scroll)
  const filterHome = () => { const f = S.fl || {}, k = S.cat || ''; let n = 0, all = 0; const list = PL.$('#u-list'); if (!list) return;
    const cards = [...list.children];
    cards.forEach((c) => { all++; const d = c.dataset; const ok = (!k || d.cats.split(' ').includes(k)) && (!f.open || d.open === '1') && (!f.r4 || Number(d.r) >= 4) && (!f.fast || Number(d.eta) <= 35) && (!f.veg || d.veg === '1') && (!S.veg || Number(d.vc) > 0); c.classList.toggle('hide', !ok); n += ok; });
    const by = { rating: (a, b) => b.dataset.r - a.dataset.r, eta: (a, b) => a.dataset.eta - b.dataset.eta, rel: (a, b) => a.dataset.o - b.dataset.o }[S.sort || 'rel'];
    cards.sort((a, b) => (b.dataset.open - a.dataset.open) || by(a, b)).forEach((c) => list.appendChild(c));
    PL.$('#u-none')?.classList.toggle('hide', n > 0);
    const h = PL.$('#u-count'); if (h) h.textContent = n === all && !k ? `${all} restaurant${all === 1 ? '' : 's'} to explore` : `${n} restaurant${n === 1 ? '' : 's'}${k ? ` for ${CATS.find((x) => x[0] === k)?.[1]}` : ''}`; };
  PL.actions.fl = (el) => { S.fl = { ...(S.fl || {}), [el.dataset.k]: !S.fl?.[el.dataset.k] }; el.classList.toggle('on', S.fl[el.dataset.k]); el.setAttribute('aria-pressed', S.fl[el.dataset.k]); filterHome(); };
  PL.actions['fl-clear'] = () => { S.fl = {}; S.cat = ''; document.querySelectorAll('#u-chips .u-chip.on,#u-cats .u-cat.on').forEach((b) => b.classList.remove('on')); filterHome(); };
  PL.actions.cat = (el) => { S.cat = S.cat === el.dataset.k ? '' : el.dataset.k; document.querySelectorAll('#u-cats .u-cat').forEach((b) => { b.classList.toggle('on', b.dataset.k === S.cat); b.setAttribute('aria-pressed', b.dataset.k === S.cat); }); filterHome();
    if (S.cat) { const t = PL.$('#u-count'); if (t) scrollTo({ top: t.getBoundingClientRect().top + scrollY - 140, behavior: reduce() ? 'auto' : 'smooth' }); } };
  PL.actions.sort = () => PL.modal(`<h3>Sort restaurants</h3><div class="u-menu" style="margin-top:12px">${[['rel', 'Relevance', 'Open kitchens first'], ['rating', 'Rating: high to low', 'Based on customer ratings'], ['eta', 'Delivery time', 'Fastest first']].map(([k, l, s]) => `<button data-act="sort-set" data-k="${k}"><span class="ic">${I(k === 'rating' ? 'star' : k === 'eta' ? 'clock' : 'filter')}</span><span><b>${l}</b><small>${s}</small></span>${(S.sort || 'rel') === k ? `<span class="chev" style="color:var(--brand)">${I('check')}</span>` : ''}</button>`).join('')}</div>`);
  PL.actions['sort-set'] = (el) => { S.sort = el.dataset.k; PL.closeModal(); const b = PL.$('[data-act=sort]'); if (b) b.firstChild && (b.innerHTML = `${I('filter')} Sort${S.sort !== 'rel' ? ': ' + { rating: 'Rating', eta: 'Fastest' }[S.sort] : ''} ${I('chev', 'style="transform:rotate(90deg);width:14px;height:14px"')}`); filterHome(); };
  // home motion: rotating search word, banner auto-advance with dots, header shadow when scrolled
  // feature slide: gradient + glow, copy on the left, a small 3D stage on the right (transform-only animation: smooth on low-end phones)
  const fxSlide = (n, act, k, title, sub, cta, imgs, extra) => `<button class="u-ban u-fx fx-${n}" ${act}><span class="glow" aria-hidden="true"></span>
      <span class="fxc"><span class="k">${k}</span><b>${title}</b><span class="s">${sub}</span><span class="cta">${cta} ${I('chev')}</span></span>
      <span class="stage" aria-hidden="true">${extra === 'route' ? `<span class="map"><svg viewBox="0 0 120 80"><path class="rt" d="M12 64 C 34 30, 58 74, 78 40 S 100 14, 108 16" fill="none"/><circle class="go" r="5"><animateMotion dur="3.2s" repeatCount="indefinite" path="M12 64 C 34 30, 58 74, 78 40 S 100 14, 108 16"/></circle><circle cx="108" cy="16" r="6" class="pin"/></svg></span>` : ''}
        ${extra === 'card' ? `<span class="pay"><i class="chip"></i><i class="l1"></i><i class="l2"></i><span class="ok">${I('check')}</span></span>` : ''}
        ${imgs.map((src, j) => `<img class="pl p${j + 1}" src="${small(src)}" alt="" loading="lazy" decoding="async">`).join('')}<i class="sp a"></i><i class="sp b"></i><i class="sp c"></i></span></button>`;
  // rain drawn on one canvas: far + near drops falling at a slant, splashes where near drops land. One layer, ~60 fps,
  // stops by itself when the card leaves the page or the tab is hidden; a still frame for people who ask for reduced motion.
  const rainStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startRain = () => document.querySelectorAll('canvas.rainc:not([data-on])').forEach((cv) => {
    cv.dataset.on = '1'; const ctx = cv.getContext('2d'); if (!ctx) return; const storm = cv.dataset.storm === '1';
    let W = 0, H = 0, dpr = 1, drops = [], sp = [], last = 0;
    const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    const drop = (y) => { const near = Math.random() < (storm ? 0.4 : 0.3); return { x: Math.random() * (W + 60), y: y ?? Math.random() * H, near,
      len: near ? 16 + Math.random() * 10 : 8 + Math.random() * 6, v: (near ? 620 : 360) * (storm ? 1.25 : 1) * (0.85 + Math.random() * 0.3), a: near ? 0.55 + Math.random() * 0.35 : 0.25 + Math.random() * 0.25 }; };
    size(); drops = Array.from({ length: storm ? 90 : 60 }, () => drop());
    const frame = (t) => {
      if (!cv.isConnected) return;      // card replaced or page changed: stop
      if (document.hidden) { last = 0; return requestAnimationFrame(frame); }
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
      if (cv.clientWidth !== W || cv.clientHeight !== H) size();
      ctx.clearRect(0, 0, W, H); ctx.lineCap = 'round';
      for (const d of drops) { d.y += d.v * dt; d.x -= d.v * 0.22 * dt;
        if (d.y - d.len > H) { if (d.near && sp.length < 24) sp.push({ x: d.x, y: H - 4 - Math.random() * 10, r: 0, a: 0.7 }); Object.assign(d, drop(-d.len)); }
        ctx.strokeStyle = `rgba(225,238,255,${d.a})`; ctx.lineWidth = d.near ? 1.6 : 1; ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + d.len * 0.22, d.y - d.len); ctx.stroke(); }
      for (const p of sp) { p.r += 26 * dt; p.a -= 1.6 * dt; if (p.a <= 0) continue; ctx.strokeStyle = `rgba(225,238,255,${p.a})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, p.r * 0.32, 0, 0, Math.PI * 2); ctx.stroke(); }
      sp = sp.filter((p) => p.a > 0);
      if (!rainStill) requestAnimationFrame(frame); };
    requestAnimationFrame(frame); });
  const homeAfter = () => { filterHome(); showBand(); startRain(); startTick(); if (S.offerNow) setTimeout(() => S.offerNow && offerPop(S.offerNow), 600); else if (S.o3?.length) setTimeout(() => o3Pop(S.o3), 700);
    const w = PL.$('#u-word'), words = S.words?.length ? S.words : ['your favourite food']; let wi = 0;
    if (w && words.length > 1 && !reduce()) { const iv = setInterval(() => { if (!w.isConnected) return clearInterval(iv); wi = (wi + 1) % words.length; w.textContent = `‘${words[wi]}’`; w.style.animation = 'none'; void w.offsetWidth; w.style.animation = ''; }, 2600); }
    for (const [row, dt] of [['#u-o3s', '#u-o3d'], ['#u-bans', '#u-bdots']]) { const b = PL.$(row), dots = PL.$(dt); if (!b || !dots) continue; let touched = false; const sync = () => { const i = Math.round(b.scrollLeft / (b.firstElementChild?.offsetWidth + 12 || 1)); [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); };
      b.addEventListener('scroll', sync, { passive: true }); b.addEventListener('pointerdown', () => { touched = true; }, { passive: true });
      if (!reduce()) { const iv = setInterval(() => { if (!b.isConnected) return clearInterval(iv); if (touched || document.hidden || b.scrollWidth <= b.clientWidth + 4) return; const step = b.firstElementChild.offsetWidth + 12, next = b.scrollLeft >= b.scrollWidth - b.clientWidth - 4 ? 0 : b.scrollLeft + step; b.scrollTo({ left: next, behavior: 'smooth' }); }, 4200); } }
    const h = PL.$('#u-head'); if (h) { document.documentElement.style.setProperty('--u-headh', h.offsetHeight + 'px'); } };
  addEventListener('scroll', () => { const h = PL.$('#u-head'); if (h) h.classList.toggle('stuck', scrollY > 8); }, { passive: true });

  // ---------- search (restaurants and dishes) ----------
  const recentQ = () => load('pl.recentq', []);
  async function search() { const r = await PL.api('/api/public/restaurants'); S.allR = r.restaurants;
    const cats = CATS.filter(([k]) => r.restaurants.some((x) => catsOf(textOf(x)).includes(k)));
    // before typing: real dishes to try and the kitchens open right now
    const pool = [...new Set(r.restaurants.filter((x) => x.is_open).flatMap((x) => String(x.dish_names || '').split(' | ').map((d) => d.trim()).filter((d) => d && d.length <= 28)))];
    const popular = pool.sort(() => Math.random() - 0.5).slice(0, 10), open = r.restaurants.filter((x) => x.is_open).slice(0, 8);
    return `<div class="u-shead"><button class="bk" data-act="back" aria-label="Back">${I('chev')}</button><label class="u-search">${I('search')}<input id="s-q" type="search" value="${e(S.sq || '')}" placeholder="Search restaurants and dishes" autocomplete="off" aria-label="Search restaurants and dishes"><button class="x ${S.sq ? '' : 'hide'}" data-act="sq-clear" aria-label="Clear">${I('x')}</button></label></div>
      <div id="s-out"></div>
      <div id="s-idle">${recentQ().length ? `<div class="u-sec" style="margin-top:14px"><h2 style="font-size:1rem">Recent searches</h2><button class="lk" data-act="sq-forget">Clear</button></div><div class="u-recent">${recentQ().map((q) => `<button data-act="sq" data-q="${e(q)}">${I('clock')}${e(q)}</button>`).join('')}</div>` : ''}
        ${cats.length ? `<div class="u-sec"><h2 style="font-size:1rem">Popular cuisines</h2></div><div class="u-cats one">${cats.map(([k, l]) => `<button class="u-cat" data-act="sq" data-q="${e(l.split(' ')[0])}"><span class="im"><img src="${small(catPic(k))}" alt="" loading="lazy"></span>${e(l)}</button>`).join('')}</div>` : ''}
        ${popular.length ? `<div class="u-sec"><h2 style="font-size:1rem">Try something new</h2></div><div class="u-tryq">${popular.map((d) => `<button data-act="sq" data-q="${e(d)}">${I('search')}${e(d)}</button>`).join('')}</div>` : ''}
        ${open.length ? `<div class="u-sec"><h2 style="font-size:1rem">Open now</h2></div><div class="u-slist">${open.map((x) => `<button class="u-sres" data-act="go" data-path="/r/${x.id}">${img(coverOf(x))}<span class="txt"><b>${e(x.name)}</b><small>${rated(x) ? `★ ${rated(x).toFixed(1)} · ` : ''}${e(x.cuisine || 'Local favourites')}${etaOf(x) ? ` · ${etaOf(x)}` : ''}</small></span><span class="ty">${I('chev')}</span></button>`).join('')}</div>` : ''}</div>`; }
  const runSearch = () => { const out = PL.$('#s-out'), idle = PL.$('#s-idle'); if (!out) return; const q = (S.sq || '').trim().toLowerCase(); PL.$('#s-q')?.nextElementSibling?.classList.toggle('hide', !q);
    idle?.classList.toggle('hide', !!q); if (!q) { out.innerHTML = ''; return; }
    const rest = (S.allR || []).filter((x) => !S.veg || x.veg_count > 0).filter((x) => textOf(x).toLowerCase().includes(q) || catsOf(textOf(x)).some((k) => CATS.find((c) => c[0] === k)[1].toLowerCase().includes(q)));
    const dishes = (S.allR || []).flatMap((x) => (x.dish_names || '').split(' | ').filter((d) => d && d.toLowerCase().includes(q)).map((d) => ({ d, x, i: S.menus?.[x.id]?.find((m) => m.name === d) }))).filter(({ i }) => !S.veg || !i || i.diet === 'veg').slice(0, 20);
    const need = [...new Set(dishes.filter((r) => !S.menus?.[r.x.id]).map((r) => r.x.id))];      // load those menus once for real dish photos and prices
    if (need.length) Promise.all(need.map((id) => PL.api(`/api/public/restaurants/${id}/menu`).then((m) => { (S.menus ||= {})[id] = m.items; }).catch(() => { (S.menus ||= {})[id] = []; }))).then(() => { if ((S.sq || '').trim().toLowerCase() === q) runSearch(); });
    out.innerHTML = !rest.length && !dishes.length ? empty('search', `No results for “${e(S.sq.trim())}”`, 'Check the spelling or try a cuisine like biryani or dosa.')
      : `${rest.length ? `<div class="u-sec" style="margin-top:14px"><h2 style="font-size:1rem">Restaurants</h2></div>${rest.map((x) => `<button class="u-sres" data-act="sgo" data-path="/r/${x.id}">${img(coverOf(x))}<span class="txt"><b>${e(x.name)}</b><small>${rated(x) ? `★ ${rated(x).toFixed(1)} · ` : ''}${e(x.cuisine || '')}${x.is_open ? '' : ' · Closed'}</small></span><span class="ty">Restaurant</span></button>`).join('')}` : ''}
         ${dishes.length ? `<div class="u-sec"><h2 style="font-size:1rem">Dishes</h2></div>${dishes.map(({ d, x, i }) => `<button class="u-sres" data-act="sgo" data-path="/r/${x.id}" data-mq="${e(d)}">${i?.image_path ? img(pubImg(i.image_path)) : !i?.no_photo && dishPic(d) ? img(dishPic(d)) : '<span class="ph"></span>'}<span class="txt"><b>${i ? dietMark(i.diet) + ' ' : ''}${e(d)}</b><small>${i ? `${rs(i.price_paise)} · ` : ''}in ${e(x.name)}${x.is_open ? '' : ' · Closed'}</small></span><span class="ty">Dish</span></button>`).join('')}` : ''}`; };
  // the words and whether anything was found go to Pakka Local (not who searched), 2 seconds after typing stops: shows what people want
  let sqT = 0, sqSent = ''; const noteSearch = () => { clearTimeout(sqT); sqT = setTimeout(() => { const q = (S.sq || '').trim().toLowerCase(); if (q.length < 3 || q === sqSent || !S.allR?.length) return; sqSent = q;
    PL.post('/api/public/searched', { q, found: S.allR.some((x) => textOf(x).toLowerCase().includes(q) || (x.dish_names || '').toLowerCase().includes(q) || catsOf(textOf(x)).some((k) => CATS.find((c) => c[0] === k)[1].toLowerCase().includes(q))) }).catch(() => {}); }, 2000); };
  document.addEventListener('input', (ev) => { if (ev.target.id === 's-q') { S.sq = ev.target.value; runSearch(); noteSearch(); } });
  PL.actions['mood-q'] = (el) => { S.sq = el.dataset.q; PL.go('/search'); };      // mood card pick: open Search with that dish
  PL.actions.sq = (el) => { S.sq = el.dataset.q; const i = PL.$('#s-q'); if (i) i.value = S.sq; runSearch(); };
  PL.actions['sq-clear'] = () => { S.sq = ''; const i = PL.$('#s-q'); if (i) { i.value = ''; i.focus(); } runSearch(); };
  PL.actions['sq-forget'] = () => { save('pl.recentq', []); PL.rerender(); };
  PL.actions.sgo = (el) => { const q = (S.sq || '').trim(); if (q) save('pl.recentq', [q, ...recentQ().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 6)); S.mq = ''; S.focusDish = el.dataset.mq || ''; PL.go(el.dataset.path); };      // full menu, scrolled to the tapped dish

  // ---------- restaurant menu ----------
  async function menu({ id }) {
    const [c, m, o3] = await Promise.all([PL.api('/api/public/config'), PL.api(`/api/public/restaurants/${id}/menu`), offer3()]); const r = m.restaurant, inCart = (i) => (S.cart.rid === r.id && S.cart.items[i]?.qty) || 0;
    S.dOff = c.deliveryOffers || S.dOff || null; S.menuR = r; S.menuItems = Object.fromEntries(m.items.map((i) => [i.id, i]));
    const addAttrs = (i) => `data-id="${i.id}" data-rid="${r.id}" data-rn="${e(r.name)}" data-n="${e(i.name)}" data-p="${i.price_paise}" data-dt="${e(i.diet || '')}" data-im="${e(i.image_path || '')}"`;
    const ctl = (i) => (!i.available ? '<span class="u-so">Sold out</span>' : !r.is_open ? '' : inCart(i.id) ? `<div class="u-step ${String(S.popId) === String(i.id) ? 'pop' : ''}"><button data-act="dec" data-id="${i.id}" aria-label="Remove one ${e(i.name)}">−</button><span>${inCart(i.id)}</span><button data-act="inc" ${addAttrs(i)} aria-label="Add one ${e(i.name)}">+</button></div>` : `<button class="u-add" data-act="inc" ${addAttrs(i)} aria-label="Add ${e(i.name)}">ADD</button>`);
    const dish = (i, eager = false) => `<div class="u-dish ${i.available ? '' : 'na'}" data-act="dish" data-id="${i.id}" data-s="${e([i.name, i.description].join(' ').toLowerCase())}" data-dt="${e(i.diet || '')}"><div class="tx">${dietMark(i.diet)}<h3>${e(i.name)}</h3><div class="pr">${rs(i.price_paise)}</div>
        ${i.description ? `<div class="ds">${e(i.description)}</div>` : ''}<div class="fine">~${i.prep_time_min} min to prepare</div></div>
      <div class="side ${i.image_path || repPic(i) ? '' : 'noimg'}">${i.image_path ? img(pubImg(i.image_path), '', i.name, false, eager) : repPic(i) ? `<span class="rep">${img(repPic(i), '', '', false, eager)}<i>Representative image</i></span>` : ''}<div class="ctl">${ctl(i)}</div></div></div>`;
    const known = new Set(m.categories.map((x) => x.id));
    const groups = [...m.categories.map((x) => [x.name, m.items.filter((i) => i.category_id === x.id)]), [m.categories.length ? 'More dishes' : 'Menu', m.items.filter((i) => !known.has(i.category_id))]].filter((g) => g[1].length)
      .map(([n, l]) => [n, [...l].sort((a, b) => (b.available ? 1 : 0) - (a.available ? 1 : 0))])      // sold-out dishes at the bottom of each section
      .sort((a, b) => (a[1].some((i) => i.available) ? 0 : 1) - (b[1].some((i) => i.available) ? 0 : 1));      // and fully sold-out sections at the end
    S.menuGroups = groups.map(([n, l]) => [n, l.length]);
    const prep = m.items.length ? Math.round(m.items.reduce((a, i) => a + (i.prep_time_min || 0), 0) / m.items.length) : 0;
    const inThis = S.cart.rid === r.id && cartCount(), hasDiet = m.items.some((i) => i.diet), col = (S.col ||= {})[r.id] ||= {};
    const dO = S.dOff || {};
    // coupon tickets: [stub colour, stub big text, stub small text, title, line]
    const offers = [r.free_delivery_above_paise && ['g', 'FREE', 'DELIVERY', `Free delivery above ${rs(r.free_delivery_above_paise)}`, 'Delivery charge waived on bigger orders'],
      !r.free_delivery_above_paise && dO.free_above_paise && ['g', 'FREE', 'DELIVERY', `Free delivery above ${rs(dO.free_above_paise)}`, 'On the item total'],
      dO.half_above_paise && (!r.free_delivery_above_paise || r.free_delivery_above_paise > dO.half_above_paise) && ['o', '50%', 'OFF', `Half delivery above ${rs(dO.half_above_paise)}`, 'Half the delivery charge on the item total'],
      r.min_order_paise && ['n', rs(r.min_order_paise), 'MIN ORDER', `Minimum order ${rs(r.min_order_paise)}`, 'Item total needed to order']].filter(Boolean);      // "pay online" is said at checkout; here only real offers
    // top of the page (design H, 18 Dec): three of its own dish photos (best sellers) with nothing on them, then name and facts in plain text
    const fb = r.image_path ? pubImg(r.image_path) : catPic(catsOf(textOf({ ...r, dish_names: m.items.map((i) => i.name).join(' ') }))[0] || 'thali');
    const pics = (r.pics || []).length >= 3 ? r.pics.slice(0, 3).map(pubImg) : [r.image_path ? fb : r.pics?.[0] ? pubImg(r.pics[0]) : fb];
    const lr = (S.allR || []).find((x) => x.id === r.id), km = lr ? kmAway(lr).replace(' away', '') : '', hrs = hoursOf(r);
    return `<div class="u-hero2 ${pics.length > 1 ? 'tri' : ''} ${r.is_open ? '' : 'off'}">${pics.map((p, k) => img(p, '', k ? '' : r.name, true, true)).join('')}<div class="tb"><button class="u-iconbtn" data-act="back" aria-label="Back">${I('chev', 'class="flip"')}</button><div class="grp"><button class="u-iconbtn" data-act="focus-mq" aria-label="Search the menu">${I('search')}</button></div></div></div>
      <div class="u-rhead"><div class="r1">${logoOf(r, 'hd')}<div style="min-width:0;flex:1"><h1>${e(r.name)}</h1><div class="cu">${e(r.cuisine || 'Local favourites')}</div></div><div class="rbox ${rated(r) ? '' : 'new'}"><b>${rated(r) ? star + rated(r).toFixed(1) : 'New'}</b><span>${r.rating_count ? `${kfmt(r.rating_count)} rating${r.rating_count === 1 ? '' : 's'}` : 'No ratings'}</span></div></div>
        ${r.description ? `<div class="ds">${e(r.description)}</div>` : ''}${r.operating_info ? `<div class="ds">${e(r.operating_info)}</div>` : ''}
        <div class="meta">${prep ? `<span><b>${prep + (r.packing_buffer_min || 0)} mins</b> to prepare</span>` : ''}${km ? `<span><b>${km}</b> away</span>` : ''}${hrs ? `<span>Today <b>${hrs}</b></span>` : ''}</div>
        <div class="st ${r.is_open ? 'ok' : 'no'}">${r.is_open ? 'Open now' : r.closed_reason === 'no_location' ? 'Not taking orders yet' : `Closed now${r.next_open_at ? ` · ${opensTxt(r.next_open_at)}` : ''}`}</div></div>
      ${maintNote(c)}${noRiders(c)}${r.is_open ? '' : `<div class="u-note bad">${I('clock')}<span>${r.closed_reason === 'no_location' ? 'This restaurant is not taking orders yet (it is still being set up). You can browse the menu.' : `${whyClosed(r)}${r.next_open_at ? ` · ${opensTxt(r.next_open_at)}` : ''}. You can browse the menu; ordering opens when it reopens.`}</span></div>`}
      ${o3.filter((x) => x.restaurant_id === r.id).map(o3Card).join('')}
      ${offers.length ? `<div class="u-offers">${offers.map(([c, big, sm, b, s]) => `<div class="u-offer"><span class="stub ${c}"><b>${big}</b><i>${sm}</i></span><span class="txt"><b>${b}</b><small>${s}</small></span></div>`).join('')}</div>` : ''}
      ${m.items.length ? `<div class="u-mbar"><label class="u-search">${I('search')}<input id="m-q" type="search" value="${e(S.mq || '')}" placeholder="Search for dishes" autocomplete="off" aria-label="Search dishes"></label>${hasDiet ? `<button class="u-veg ${S.veg ? 'on' : ''}" data-act="veg" aria-pressed="${!!S.veg}">${dietMark('veg')}<span>Veg</span><span class="tg"></span></button>` : ''}</div>` : ''}
      ${groups.map(([n, list], gi) => `<section class="u-msec ${col[gi] ? 'shut' : ''}" id="cat-${gi}"><button data-act="col" data-i="${gi}" data-r="${r.id}" aria-expanded="${!col[gi]}"><h2>${e(n)}<small>${list.length}</small></h2>${I('chev')}</button><div class="u-dishes" data-g="${gi}">${list.map((i, k) => dish(i, gi === 0 && k < 4)).join('')}</div></section>`).join('') || empty('bowl', 'Menu coming soon', 'This kitchen hasn’t added dishes yet.')}
      ${groups.length > 1 ? `<button class="u-fab ${inThis ? 'up' : ''}" data-act="menu-sheet">${I('menu')} MENU</button>` : ''}
      ${inThis ? `<button class="u-cartbar" data-act="go" data-path="/cart"><span class="l"><b>${cartCount()} item${cartCount() > 1 ? 's' : ''} added</b><small>${rs(cartTotal())} · delivery charge shown in cart</small></span><span class="r">View cart ${I('chev')}</span></button>` : ''}`;
  }
  const repPic = (i) => (i.no_photo ? '' : dishPic(i.name));      // a dish set to "no picture" shows text only
  // friendly bill lines: fees other apps add that Pakka Local doesn't (a different line each day, our own words)
  // Only fees Pakka Local really never charges (no platform, packaging, convenience or small-cart fee exists in the app).
  const QUIPS = {
    platform: ['No platform fee on Pakka Local', 'Always ₹0', 'Never charged'],
    packing: ['Packaging is on us', 'Always ₹0', 'Never charged'],
    convenience: ['No convenience fee', 'Always ₹0', 'Never charged'],
  };
  const quip = (k) => { const d = new Date(), i = (d.getDate() * 3 + d.getHours() + (k === 'packing' ? 2 : k === 'convenience' ? 5 : 0)) % QUIPS[k].length; return QUIPS[k][i]; };
  const SAVED = ['No hidden fees. Just good food.', 'No platform, packaging or convenience fee.', 'What you see is what you pay.', 'Local food at fair prices.'];
  // how much more for the next delivery offer (only real offers set by the admin; nothing when delivery is already free,
  // or with a 3rd-order offer on: that needs just one dish in the cart)
  const dNudge = (q) => { const d = S.dOff || {}, sub = q.items_paise, off = q.delivery_offer; if (q.offer || off === 'free' || off === 'restaurant_free' || !q.delivery_fee_before_offers_paise) return '';
    const next = off !== 'half' && d.half_above_paise && sub < d.half_above_paise && (!d.free_above_paise || d.half_above_paise < d.free_above_paise) ? ['<em class="pct">50%</em> off delivery', d.half_above_paise] : d.free_above_paise && sub < d.free_above_paise ? ['free delivery', d.free_above_paise] : null;
    // design A (owner's pick, 18 Dec): plain line with a thin green bar that fills up as the cart grows
    return next ? `<div class="u-dnudge"><div class="t"><span>Add <b>${rs(next[1] - sub)}</b> more for <b>${next[0]}</b></span><button type="button" data-act="go" data-path="/r/${S.cart.rid}">Add items</button></div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(sub * 100 / next[1])}"><i style="width:${Math.min(100, Math.floor(sub * 100 / next[1]))}%"></i></div></div>` : ''; };
  const noFees = () => `<div class="kv nofee"><span><s>Platform fee</s></span><span class="quip">${quip('platform')}</span></div><div class="kv nofee"><span><s>Packaging charge</s></span><span class="quip">${quip('packing')}</span></div><div class="kv nofee"><span><s>Convenience fee</s></span><span class="quip">${quip('convenience')}</span></div>`;
  const savedNote = () => `<div class="u-saved">${SAVED[(new Date().getDate() + new Date().getHours()) % SAVED.length]}</div>`;
  PL.actions['why-delivery'] = () => PL.modal(`<h3>Why a delivery charge?</h3><p class="mt2">It goes to the delivery partner who rides from the kitchen to your door. Kitchens closer to you cost less to deliver from.</p>
    <div class="u-note info mt">${I('info')}<span>No platform fee and no packaging charge. Your bill shows every rupee before you pay.</span></div><button class="btn block mt" data-act="close-modal">Got it</button>`);
  PL.actions['close-modal'] = () => PL.closeModal();      // dish has no photo of its own: a photo of its kind, labelled as such
  // maintenance mode (set by admin): a calm full screen on home; a note on menus and cart. Tracking and help keep working.
  const maintNote = (c) => (c?.maintenance ? `<div class="u-note warn">${I('info')}<span><b>Under maintenance.</b> ${e(c.maintenance.message)}</span></div>` : '');
  const maintPage = (c, active) => `<div class="u-pg" style="text-align:center;padding-top:48px"><img src="/assets/icon-192.png" alt="" width="88" height="88" style="border-radius:22px"><h2 class="mt">We’ll be right back</h2><p class="mute mt2" style="max-width:420px;margin-left:auto;margin-right:auto">${e(c.maintenance.message)}</p>
    ${active.length ? `<button class="btn block mt" data-act="go" data-path="/orders">Track my order${active.length > 1 ? 's' : ''}</button>` : `<button class="btn ghost block mt" data-act="go" data-path="/orders">My orders</button>`}<button class="btn ghost block mt2" data-act="go" data-path="/support">Help</button></div>`;
  const noRiders = (c) => (c.ridersAvailable ? '' : `<div class="u-pill-note warn">${I('bike')}<span>${e(c.noRiderMessage)}</span></div>`);
  // open the full menu at the dish the customer tapped (its section opened, the dish briefly highlighted)
  const focusDish = () => { const want = (S.focusDish || '').trim().toLowerCase(); if (!want) return; S.focusDish = '';
    const d = [...document.querySelectorAll('.u-dish')].find((x) => (x.dataset.s || '').startsWith(want)) || [...document.querySelectorAll('.u-dish')].find((x) => (x.dataset.s || '').includes(want)); if (!d) return;
    d.closest('.u-msec')?.classList.remove('shut');
    setTimeout(() => { d.scrollIntoView({ block: 'center', behavior: 'smooth' }); d.classList.add('u-flash'); setTimeout(() => d.classList.remove('u-flash'), 2200); }, 120); };
  const filterMenu = () => { const q = (S.mq || '').trim().toLowerCase(); let n = 0; S.popId = null;
    document.querySelectorAll('.u-dishes').forEach((g) => { let k = 0; g.querySelectorAll('.u-dish').forEach((d) => { const ok = (!q || d.dataset.s.includes(q)) && (!S.veg || d.dataset.dt === 'veg'); d.classList.toggle('hide', !ok); k += ok; });
      const sec = g.closest('.u-msec'); sec?.classList.toggle('hide', !k); if (q && k) sec?.classList.remove('shut'); n += k; });
    let none = PL.$('#m-none'); if ((!q && !S.veg) || n) none?.remove(); else if (!none) { none = document.createElement('div'); none.id = 'm-none'; none.innerHTML = empty('search', 'No dish matches', S.veg ? 'Turn off “veg only” or try another name.' : 'Try another name.'); PL.$('.u-mbar')?.after(none); } };
  document.addEventListener('input', (ev) => { if (ev.target.id === 'm-q') { S.mq = ev.target.value; filterMenu(); } });
  PL.actions.veg = (el) => { S.veg = !S.veg; try { localStorage.setItem('pl.veg', JSON.stringify(S.veg)); } catch {} el.classList.toggle('on', S.veg); el.setAttribute('aria-pressed', S.veg); filterMenu(); };
  PL.actions['focus-mq'] = () => { const i = PL.$('#m-q'); if (!i) return; scrollTo({ top: i.getBoundingClientRect().top + scrollY - 90, behavior: reduce() ? 'auto' : 'smooth' }); setTimeout(() => i.focus(), 250); };
  PL.actions.col = (el) => { const c = S.col[el.dataset.r]; c[el.dataset.i] = !c[el.dataset.i]; const s = el.closest('.u-msec'); s.classList.toggle('shut', c[el.dataset.i]); el.setAttribute('aria-expanded', !c[el.dataset.i]); };
  const jump = (i) => { const t = PL.$('#cat-' + i); if (!t) return; t.classList.remove('shut'); const c = S.col?.[S.menuR?.id]; if (c) c[i] = false; scrollTo({ top: t.getBoundingClientRect().top + scrollY - (innerWidth >= 1000 ? 150 : 70), behavior: reduce() ? 'auto' : 'smooth' }); };
  PL.actions['menu-sheet'] = () => PL.modal(`<h3>Menu</h3><div class="u-msheet">${(S.menuGroups || []).map(([n, k], i) => `<button data-act="jump" data-i="${i}">${e(n)}<span>${k}</span></button>`).join('')}</div>`);
  PL.actions.jump = (el) => { PL.closeModal(); setTimeout(() => jump(el.dataset.i), 260); };
  PL.actions.dish = (el, ev) => { if (ev?.target?.closest?.('button')) return; const i = S.menuItems?.[el.dataset.id], r = S.menuR; if (!i) return;
    const q = (S.cart.rid === r.id && S.cart.items[i.id]?.qty) || 0;
    PL.modal(`<div class="u-dsheet">${i.image_path ? img(pubImg(i.image_path), 'big', i.name) : repPic(i) ? `<span class="rep">${img(repPic(i), 'big', '')}<i>Representative image</i></span>` : ''}<div class="bd">${dietMark(i.diet)}<h3>${e(i.name)}</h3>${i.description ? `<div class="ds">${e(i.description)}</div>` : ''}<div class="small mute mt2">About ${i.prep_time_min} min to prepare</div>
      <div class="ft"><b>${rs(i.price_paise)}</b>${!i.available ? '<span class="u-so">Sold out</span>' : !r.is_open ? '<span class="u-so">Restaurant closed</span>' : `<button class="btn green" data-act="inc" data-close="1" data-id="${i.id}" data-rid="${r.id}" data-rn="${e(r.name)}" data-n="${e(i.name)}" data-p="${i.price_paise}" data-dt="${e(i.diet || '')}" data-im="${e(i.image_path || '')}">${q ? `Add one more · ${q} in cart` : 'Add item'}</button>`}</div></div></div>`); };
  PL.actions.inc = async (el) => { const d = el.dataset, id = d.id;
    if (d.rid && S.cart.rid !== Number(d.rid) && cartCount() && !(await PL.confirm(`Your cart has items from ${S.cart.rname}. Start a new cart with ${d.rn}?`, 'Start new cart', { text: 'Items already in your cart will be removed.' }))) return;
    if (d.rid && S.cart.rid !== Number(d.rid)) S.cart = { rid: Number(d.rid), rname: d.rn, items: {} };
    const it = S.cart.items[id] || (S.cart.items[id] = { name: d.n, price: Number(d.p), qty: 0 }); if (d.dt) it.diet = d.dt; if (d.im) it.img = d.im;
    if (it.qty >= 20) return PL.toast('You can add up to 20 of one dish.', true);
    it.qty++; if (it.qty === 1 && Date.now() - (S.addedAt || 0) > 2500) { S.addedAt = Date.now(); PL.toast(anyOf(ADDED), 'ok'); }
    if (S.menuR?.id === S.cart.rid) S.cart.rimg = S.menuR.image_path || S.cart.rimg; saveCart(); S.popId = id; if (navigator.vibrate) navigator.vibrate(8);
    if (d.close) PL.closeModal(); PL.rerender(); };
  PL.actions.dec = (el) => { const it = S.cart.items[el.dataset.id]; if (!it) return; it.qty--; if (it.qty <= 0) delete S.cart.items[el.dataset.id]; if (!cartCount()) S.cart.rid = null; S.popId = el.dataset.id; saveCart(); PL.rerender(); };

  // ---------- cart + checkout (same rules: server quote, confirmed destination, online payment only) ----------
  const body = () => ({ restaurant_id: S.cart.rid, items: Object.entries(S.cart.items).map(([id, i]) => ({ id: Number(id), qty: i.qty })), instructions: S.instr || undefined, address_id: S.addrId || undefined, coupon: S.coupon || undefined });
  async function cart() {
    if (!cartCount()) return `<div class="u-pg">${empty('bag', 'Your cart is empty', slotPick(['Good food is always cooking. Go ahead, pick something tasty.', 'Empty cart, full potential. Let’s fix that.', 'Nothing here yet. Your next favourite meal is one tap away.', 'Your cart is looking lonely. Add something delicious.'], 30), '<button class="btn mt" data-act="go" data-path="/home">Browse restaurants</button>')}</div>`;
    const [{ addresses: ad, gps_per_km_paise: perKm, place_check_m: pcm }, { locations: places }, crest] = await Promise.all([PL.api('/api/customer/addresses'), PL.api(placesUrl()), cartRest(),
      S.dOff ? null : PL.api('/api/public/config').then((c) => { S.dOff = c.deliveryOffers || {}; }).catch(() => {})]);
    const placeOf = (x) => places.find((l) => l.id === x.delivery_location_id);
    if (!ad.some((x) => x.id === S.addrId)) { S.addrId = (ad.find((x) => x.is_default) || ad[0])?.id || null; save('pl.addr', S.addrId); S.confirmed = false; }
    const sel = ad.find((x) => x.id === S.addrId);
    S.here = sel?.kind === 'listed' && pcm ? { m: pcm, name: placeOf(sel)?.name || sel.place_name } : null;      // a place from the list: the phone must be there when ordering
    if (!S.method) S.method = sel ? (sel.kind === 'listed' ? 'list' : 'gps') : places.length ? 'list' : 'gps';
    const mine = [...ad].sort((p, q) => q.is_default - p.is_default);
    let q = null, err = null;
    if (sel) { try { q = await PL.post('/api/customer/quote', body());
      if (q.coupon_error && S.coupon) { S.couponErr = `${S.coupon}: ${q.coupon_error}`; S.coupon = null; q = await PL.post('/api/customer/quote', body()); }      // the server said no: show why and price without it
    } catch (x) { err = x; } }
    if (S.blast) { const b = S.blast; S.blast = null; if (q?.coupon_code === b && q.discount_paise > 0) setTimeout(() => couponBlast(q.discount_paise), 60); }   // only when the server put the coupon on the bill
    if (!S.offers || S.offers.rid !== S.cart.rid || Date.now() - S.offers.t > 60000) S.offers = { rid: S.cart.rid, t: Date.now(), list: (await PL.api('/api/customer/coupons?restaurant_id=' + S.cart.rid).catch(() => ({ coupons: [] }))).coupons };
    const items = `<div class="u-box"><div class="u-crest">${img(restPic(S.cart.rname, S.cart.rimg, Object.values(S.cart.items).map((i) => i.name).join(' ')))}<span class="txt"><b>${e(S.cart.rname)}</b><small>${cartCount()} item${cartCount() > 1 ? 's' : ''} · ${rs(cartTotal())}</small></span></div>
      <div class="mt2">${Object.entries(S.cart.items).map(([id, i]) => `<div class="u-cline"><div class="nm"><b>${i.diet ? dietMark(i.diet) : ''}<span>${e(i.name)}</span></b><small>${rs(i.price)} each</small></div><div class="rt"><div class="u-step sm ${String(S.popId) === String(id) ? 'pop' : ''}"><button data-act="dec" data-id="${id}" aria-label="Remove one ${e(i.name)}">−</button><span>${i.qty}</span><button data-act="inc" data-id="${id}" aria-label="Add one ${e(i.name)}">+</button></div><span class="amt">${rs(i.price * i.qty)}</span></div></div>`).join('')}</div>
      <button class="u-addmore" data-act="go" data-path="/r/${S.cart.rid}">${I('plus')} Add more items</button>
      <textarea class="u-ta" data-bind="instr" maxlength="300" placeholder="Note for the restaurant (optional), e.g. ${e((S.notePh ||= pickHints().note))}" aria-label="Note for this order">${e(S.instr)}</textarea></div>`;
    const acard = (x) => { const pl = placeOf(x), on = sel && x.id === sel.id; return `<label class="u-addr addr-pick ${on ? 'on' : ''}"><input type="radio" name="addr" value="${x.id}" ${on ? 'checked' : ''}><span class="t"><b>${e(x.kind === 'listed' ? (pl?.name || x.place_name) : LBL[x.label])}</b>${x.is_default ? ' <span class="u-pill" style="height:20px;font-size:.66rem">Default</span>' : ''}
      <div class="l1">${e(addrLine(x, x.kind === 'listed'))}</div>${x.entrance || x.landmark ? `<div class="l2">${e([x.entrance, x.landmark].filter(Boolean).join(' · '))}</div>` : ''}<div class="l2">${x.lat != null ? `GPS ±${Math.round(x.accuracy_m)} m` : 'Uses the place’s map point'}</div></span>
      <span class="fee">${x.kind === 'listed' && !pl ? 'Unavailable' : x.lat != null ? estTxt(x, crest, perKm) : placeEst(pl)}</span></label>`; };
    // one question, two plain answers; each goes straight to the screen that finishes it
    const choice = (path, icon, title, sub) => `<button class="u-choice" data-act="go" data-path="${path}"><span class="ic">${I(icon)}</span><span class="txt"><b>${title}</b><small>${sub}</small></span>${I('chev')}</button>`;
    const addrPart = `${mine.length ? `<div class="u-picklbl">Your saved addresses</div>${mine.map(acard).join('')}<div class="u-picklbl">Or add a new one</div>` : '<p class="u-pickq">Where should we deliver?</p>'}
      ${places.length ? choice('/places?back=cart', 'shop', 'My PG, hostel or college', 'Search its name and pick it') : ''}
      ${choice('/addresses/new?back=cart', 'pin', places.length ? 'Somewhere else' : 'My current location', 'Use your phone’s location')}
      ${sel && sel.kind !== 'listed' ? `<button class="u-lnk" data-act="go" data-path="/addresses/${sel.id}?back=cart&gps=1">${I('refresh')} I’ve moved: update my location</button>` : ''}`;
    const offTxt = (c) => (c.discount_type === 'percent' ? `${c.value / 100}% off` : `${rs(c.value)} off`) + (c.max_discount_paise ? ` up to ${rs(c.max_discount_paise)}` : '') + (c.min_order_paise ? ` on orders above ${rs(c.min_order_paise)}` : '');
    // coupons as tickets (same look as the delivery offer tickets). The saving shown before applying is only a guide worked
    // out here from the coupon's rule; the server decides the real discount, shown in the bill once applied.
    const itemsNow = q?.items_paise ?? cartTotal();
    const guess = (c) => { if (c.min_order_paise && itemsNow < c.min_order_paise) return { more: c.min_order_paise - itemsNow };
      let d = c.discount_type === 'percent' ? Math.round(itemsNow * c.value / 10000 / 100) * 100 : c.value; if (c.max_discount_paise) d = Math.min(d, c.max_discount_paise); return { save: Math.min(d, itemsNow) }; };
    const stubOf = (c) => (c.discount_type === 'percent' ? `${c.value / 100}%` : rs(c.value));
    const ticket = (cls, big, small, body, btn) => `<div class="u-cpn ${cls}"><span class="stub"><b>${big}</b><i>${small}</i></span><span class="bd">${body}</span>${btn}</div>`;
    const coupon = `<div class="u-box u-coupon"><h3>${I('ticket')} Offers & coupons</h3>${q?.offer ? ticket('on', rs(q.discount_paise), 'SAVED', `<span class="c">3rd order offer applied ✓</span><small>Your ${e(q.offer.word || 'dish')} for ${rs(q.items_paise - q.discount_paise)} + delivery fee</small>`, '')
      : q?.coupon_code ? ticket('on', rs(q.discount_paise), 'SAVED', `<span class="c">${e(q.coupon_code)} applied ✓</span><small>You save ${rs(q.discount_paise)} on this order</small>`, '<button class="go" data-act="coupon-off">Remove</button>')
      : `${q?.offer_hint ? ticket('', rs(q.offer_hint_price_paise || 3900), '3RD ORDER', `<span class="c">3rd order offer</span><small>${e(q.offer_hint)}</small>`, '') : ''}
        ${(S.offers?.list || []).slice(0, 4).map((c) => { const g = guess(c); return ticket(g.more ? 'dim' : '', stubOf(c), 'OFF', `<span class="c">${e(c.code)}</span><small>${e(c.description || offTxt(c))}</small>${g.more ? `<span class="more">Add ${rs(g.more)} more to use it</span>` : g.save ? `<span class="save">Save ${rs(g.save)} on this order</span>` : ''}`,
          `<button class="go" data-act="coupon-use" data-code="${e(c.code)}">Apply</button>`); }).join('')}
        <form class="u-cin" data-form="coupon">${I('tag')}<input name="code" data-bind="couponTry" placeholder="Have a code? Type it here" autocomplete="off" autocapitalize="characters" maxlength="24" aria-label="Coupon code" value="${e(S.couponTry || '')}"><button type="submit">Apply</button></form>
        ${S.couponErr ? `<div class="u-cerr">${I('alert')}<span>${e(S.couponErr)}</span></div>` : ''}`}</div>`;
    const confirm = sel ? `<label class="u-confirm ${S.confirmed ? 'ok' : ''}"><input type="checkbox" id="confirm-dest" ${S.confirmed ? 'checked' : ''}><span>${sel.kind === 'listed' ? `Deliver to <b>${e(addrLine(sel))}</b>. This is the place I am ordering for.` : `Deliver to this point. The location was captured ${PL.dt(sel.captured_at)} and I am ordering for that place.`}</span></label>` : '';
    const bill = q ? `<div class="u-box u-bill"><h3>${I('receipt')} Bill details</h3><div class="mt2"><div class="kv"><span>Item total</span><span>${rs(q.items_paise)}</span></div>
        <div class="kv"><span>Delivery charge<button type="button" class="why" data-act="why-delivery">Why this?</button><small>${(q.delivery_pricing === 'distance' || q.delivery_pricing === 'gps_per_km') && q.delivery_distance_km != null ? `${e(q.delivery_distance_km)} km from ${e(S.cart.rname)}` : q.delivery_pricing === 'distance_fallback' ? 'Standard charge' : q.delivery_type === 'listed' ? e(q.delivery_location) : 'By distance'}${q.delivery_offer === 'restaurant_free' ? ' · free above the restaurant’s minimum' : q.delivery_offer === 'free' ? ` · free above ${rs(S.dOff?.free_above_paise || 0)}` : q.delivery_offer === 'half' ? ` · <em class="pct">50%</em> off above ${rs(S.dOff?.half_above_paise || 0)}` : ''}</small></span><span>${q.delivery_paise < q.delivery_fee_before_offers_paise ? `<s class="mute" style="font-weight:500;margin-right:6px">${rs(q.delivery_fee_before_offers_paise)}</s>` : ''}${q.delivery_paise ? rs(q.delivery_paise) : '<b class="free">FREE</b>'}</span></div>
        ${dNudge(q)}${noFees()}
        ${q.delivery_fallback ? `<div class="u-note info small">${I('info')}<span>We couldn’t measure the road distance right now, so the standard delivery charge applies.</span></div>` : ''}${q.surge_paise ? `<div class="kv"><span>Surge charge</span><span>${rs(q.surge_paise)}</span></div>` : ''}${q.tax_paise ? `<div class="kv"><span>Taxes</span><span>${rs(q.tax_paise)}</span></div>` : ''}
        ${q.discount_paise ? `<div class="kv save"><span>${q.offer ? '3rd order offer' : `Coupon ${e(q.coupon_code)}`}</span><span>− ${rs(q.discount_paise)}</span></div>` : ''}
        <div class="kv tot"><span>To pay</span><span>${rs(q.total_paise)}</span></div>${savedNote()}</div>${q.trip_km != null ? `<div class="u-trip">${I('nav')}<span>${q.trip_by_road ? `<b>${q.trip_km} km</b> by road from ${e(S.cart.rname)}` : `About <b>${q.trip_km} km</b> from ${e(S.cart.rname)} <small>(straight line)</small>`}</span></div>` : ''}<div class="small mute">Estimated delivery in ~${q.prep_min + 8 + q.delivery_min} min${q.trip_km != null ? '' : ' (restaurant location not set)'}</div></div>` : '';
    // compact "Deliver to" card; the full chooser opens only when changing it
    const open = !sel || S.addrOpen, spl = sel && placeOf(sel);
    const deliver = open ? `<div class="u-box u-deliver" id="u-deliver"><div class="row between"><h3>${I('pin')} Deliver to</h3>${sel ? '<button class="btn ghost sm" data-act="addr-done">Done</button>' : ''}</div>${addrPart}</div>`
      : `<div class="u-box u-deliver" id="u-deliver"><div class="u-dto"><span class="ic">${I(sel.kind === 'listed' ? 'shop' : 'pin')}</span><span class="txt"><small>Deliver to</small><b>${e(sel.kind === 'listed' ? (spl?.name || sel.place_name) : LBL[sel.label])}</b><span>${e(addrLine(sel, sel.kind === 'listed'))}</span>${sel.entrance || sel.landmark ? `<span class="mute">${e([sel.entrance, sel.landmark].filter(Boolean).join(' · '))}</span>` : ''}</span><button class="btn ghost sm" data-act="addr-change">Change</button></div>${confirm}</div>`;
    // 1-2-3 guide: where to deliver -> confirm the place -> pay
    const stepN = !sel ? 1 : !S.confirmed ? 2 : 3;
    const steps = `<ol class="u-steps3">${['Delivery place', 'Confirm', 'Pay'].map((t, k) => `<li class="${k + 1 < stepN ? 'done' : k + 1 === stepN ? 'cur' : ''}"><span>${k + 1 < stepN ? I('check') : k + 1}</span>${t}</li>`).join('')}</ol>`;
    return `<div class="u-pg u-checkout">${steps}${deliver}${items}${coupon}
      ${err ? `<div class="u-note ${err.code === 'NO_RIDERS' ? '' : 'bad'}">${I('alert')}<span>${e(err.message)}${err.code === 'NO_MAP_POINT' && sel ? `<br><button class="btn sm mt2" data-act="go" data-path="/addresses/${sel.id}?back=cart&gps=1">Add my GPS location</button>` : ''}</span></div>` : ''}
      ${bill}
      <div class="u-cod">${I('shield')} Online payment only. Cash on delivery is not available.</div></div>
      <div class="u-paybar"><span class="l"><b>${q ? rs(q.total_paise) : rs(cartTotal())}</b><small>${q ? (q.discount_paise ? `To pay · saved ${rs(q.discount_paise)}` : 'To pay') : 'Item total'}</small></span><button class="go" data-act="${!sel || !S.confirmed ? 'to-deliver' : inApp() ? 'place' : 'install-gate'}" ${!sel || (!S.confirmed && q && !err) || (q && !err && S.confirmed) ? '' : 'disabled'}>${!sel ? 'Choose where to deliver' : !S.confirmed ? 'Confirm delivery point' : !q ? 'Not available' : inApp() ? `Continue to payment ${I('chev')}` : `Install the app to order ${I('chev')}`}</button></div>`;
  }
  PL.actions['addr-change'] = () => { S.addrOpen = true; PL.rerender(); };
  PL.actions['to-deliver'] = () => { const b = document.getElementById('u-deliver'); if (b) { b.scrollIntoView({ behavior: 'smooth', block: 'start' }); b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); } };
  PL.actions['addr-done'] = () => { S.addrOpen = false; PL.rerender(); };
  // coupons: the code is only sent; the server decides whether it applies and by how much
  const tryCoupon = (code) => { code = String(code || '').trim().toUpperCase(); if (!code) return PL.toast('Enter a coupon code.', true); S.coupon = code; S.couponTry = code; S.couponErr = null; S.blast = code; PL.rerender(); };
  // coupon applied (owner asked, 18 Dec): a party blast right on the coupon ticket in the cart: the green "SAVED" ticket pops,
  // its amount counts up and confetti bursts out of it. Only after the server's quote has the coupon on the bill, never for a
  // code it refused. No popup, nothing to close.
  const couponBlast = (saved, tries = 0) => {
    const tk = document.querySelector('.u-coupon .u-cpn.on'); if (!tk) { if (tries < 10) setTimeout(() => couponBlast(saved, tries + 1), 100); return; }
    tk.classList.remove('blast'); void tk.offsetWidth; tk.classList.add('blast');
    const amt = tk.querySelector('.stub b'), t0 = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const count = (t) => { const k = Math.min(1, (t - t0) / 650); if (amt?.isConnected) amt.textContent = rs(Math.round(saved * (1 - (1 - k) ** 3) / 100) * 100); if (k < 1) requestAnimationFrame(count); };
    requestAnimationFrame(count);
    // party-popper confetti like the common web confetti: several bursts mixed (a fast narrow one, wide slow ones), squares and
    // dots that wobble and flutter, slow down quickly, then drift down and fade over about 3 seconds
    const r = tk.getBoundingClientRect(), W = innerWidth, H = innerHeight, dpr = Math.min(2, window.devicePixelRatio || 1), k = Math.min(1, H / 900);
    const cv = document.createElement('canvas'); cv.className = 'u-cblast'; cv.setAttribute('aria-hidden', 'true'); cv.width = W * dpr; cv.height = H * dpr;
    document.body.append(cv); const cx = cv.getContext('2d'); cx.scale(dpr, dpr);
    const C = ['#26ccff', '#a25afd', '#ff5e7e', '#88ff5a', '#fcff42', '#ffa62d', '#ff36ff', '#e8501c'], P = [], N = 200;
    const fire = (share, { spread, v = 45, decay = 0.9, size = 1 }) => { for (let i = 0; i < Math.floor(N * share); i++) {
      const sp = spread * Math.PI / 180, vel = (v * 0.5 + Math.random() * v) * k;
      P.push({ x: r.left + r.width * (0.25 + Math.random() * 0.5), y: r.top + r.height / 2, a: -Math.PI / 2 + (0.5 * sp - Math.random() * sp), vel, decay, size,
        wob: Math.random() * 10, ws: Math.min(0.11, Math.random() * 0.1 + 0.05), tilt: (Math.random() * 0.5 + 0.25) * Math.PI, c: C[(Math.random() * C.length) | 0], dot: Math.random() < 0.35, tick: 0, life: 170 + Math.random() * 40 }); } };
    fire(0.25, { spread: 26, v: 55 }); fire(0.2, { spread: 60 }); fire(0.35, { spread: 100, decay: 0.91, size: 0.8 }); fire(0.1, { spread: 120, v: 25, decay: 0.92, size: 1.2 }); fire(0.1, { spread: 120 });
    let last = t0;
    const step = (t) => { const f = Math.min(3, (t - last) / 16.7); last = t; cx.clearRect(0, 0, W, H); let alive = 0;
      for (const p of P) { if (p.tick >= p.life) continue; alive++;
        p.x += Math.cos(p.a) * p.vel * f; p.y += (Math.sin(p.a) * p.vel + 3 * k) * f; p.vel *= p.decay ** f; p.wob += p.ws * f; p.tilt += 0.1 * f; p.tick += f;
        const s = p.size, wx = p.x + 10 * s * Math.cos(p.wob), wy = p.y + 10 * s * Math.sin(p.wob), rnd = Math.random() + 2, tc = Math.cos(p.tilt), ts = Math.sin(p.tilt);
        cx.globalAlpha = Math.max(0, 1 - p.tick / p.life); cx.fillStyle = p.c; cx.beginPath();
        if (p.dot) cx.ellipse(p.x, p.y, Math.abs(wx - p.x) * 0.6 + 0.5, Math.abs(wy - p.y) * 0.6 + 0.5, Math.PI / 10 * p.wob, 0, 2 * Math.PI);
        else { cx.moveTo(Math.floor(p.x), Math.floor(p.y)); cx.lineTo(Math.floor(wx), Math.floor(p.y + rnd * ts)); cx.lineTo(Math.floor(wx + rnd * tc), Math.floor(wy + rnd * ts)); cx.lineTo(Math.floor(p.x + rnd * tc), Math.floor(wy)); }
        cx.closePath(); cx.fill(); }
      if (alive && cv.isConnected) requestAnimationFrame(step); else cv.remove(); };
    requestAnimationFrame(step); };
  PL.forms.coupon = (f) => tryCoupon(PL.form(f).code);
  PL.actions['coupon-use'] = (el) => tryCoupon(el.dataset.code);
  PL.actions['coupon-off'] = () => { S.coupon = null; S.couponTry = ''; S.couponErr = null; PL.rerender(); };
  PL.actions.method = (el, ev) => { ev?.preventDefault?.(); if (S.method === el.dataset.m) return; S.method = el.dataset.m; S.confirmed = false; PL.rerender(); };

  // estimated delivery charge for a point: distance from the cart's restaurant (straight line) x the per-km rate, to the rupee.
  // The bill shows the exact charge; this is only a guide while choosing.
  const estKm = (pt, r) => { if (!pt || pt.lat == null || !r || r.lat == null) return null; const k = Math.PI / 180, h = Math.sin((pt.lat - r.lat) * k / 2) ** 2 + Math.cos(r.lat * k) * Math.cos(pt.lat * k) * Math.sin((pt.lng - r.lng) * k / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
  const cartRest = async () => { if (!S.cart?.rid) return null; S.allR ||= (await PL.api('/api/public/restaurants').catch(() => ({ restaurants: [] }))).restaurants; return S.allR.find((x) => x.id === S.cart.rid) || null; };
  const estTxt = (pt, r, rate) => { const km = estKm(pt, r); return km == null ? 'By distance' : `~${rs(Math.max(rate, Math.round(km * rate / 100) * 100))} · ${km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km'}`; };
  // a listed place: the server's estimate from the cart's restaurant (place map points are not sent to the app)
  const placeEst = (l) => (l?.est_fee_paise ? `~${rs(l.est_fee_paise)} · ${l.est_km < 1 ? Math.round(l.est_km * 1000) + ' m' : l.est_km.toFixed(1) + ' km'}` : 'By distance');
  const placesUrl = () => '/api/public/locations' + (S.cart?.rid ? `?restaurant_id=${S.cart.rid}` : '');
  // searchable list of Pakka Local's places (active only, as returned by the server)
  async function placesView() { const qs = new URLSearchParams(location.hash.split('?')[1] || ''); const [{ locations: places }, rest] = await Promise.all([PL.api(placesUrl()), cartRest()]);
    return `<div class="u-pg"><h2>Find your place</h2><p class="small mute mt2">PGs, hostels and colleges Pakka Local delivers to. Delivery is charged by distance${rest ? ` from <b>${e(rest.name)}</b>` : ' from the restaurant'}; the bill shows the exact amount.</p>
      <label class="u-search">${I('search')}<input id="place-q" type="search" placeholder="Search by name or area" autocomplete="off" aria-label="Search places"></label>
      <div id="place-list" class="mt">${places.map((l) => `<button class="u-addr place-card" style="width:100%;background:#fff;text-align:left" data-act="place-pick" data-id="${l.id}" data-s="${e([l.name, l.area, l.address, l.kind].join(' ').toLowerCase())}"><span class="u-loc" style="padding:0;flex:none"><span class="pin">${I('pin')}</span></span><span class="t"><b>${e(l.name)}</b><div class="l1">${l.kind ? `${e(l.kind)} · ` : ''}${e([l.area, l.address].filter(Boolean).join(' · '))}</div></span><span class="fee">${placeEst(l)}</span></button>`).join('') || empty('search', 'No places yet', 'No places are on the list yet.')}</div>
      <div id="place-none" class="hide">${empty('search', 'No place matches', `Check the spelling, or <a href="#" data-act="go" data-path="/addresses/new?back=${e(qs.get('back') || 'cart')}">use your GPS location</a>.`)}</div></div>`; }
  document.addEventListener('input', (ev) => { if (ev.target.id !== 'place-q') return; const n = ev.target.value.trim().toLowerCase(); let shown = 0;
    document.querySelectorAll('.place-card').forEach((c) => { const ok = !n || c.dataset.s.includes(n); c.classList.toggle('hide', !ok); shown += ok; }); PL.$('#place-none')?.classList.toggle('hide', shown > 0); });
  PL.actions['place-pick'] = async (el) => { const id = Number(el.dataset.id), qs = new URLSearchParams(location.hash.split('?')[1] || '');
    if (qs.get('for') === 'form' && F) { F.a.delivery_location_id = id; return PL.go(F.url, true); }              // changing the place inside the address form
    const have = (await PL.api('/api/customer/addresses')).addresses.find((x) => x.kind === 'listed' && x.delivery_location_id === id);
    if (have) { S.addrId = have.id; save('pl.addr', S.addrId); S.method = 'list'; S.confirmed = false; return PL.go(qs.get('back') === 'addresses' ? '/addresses' : '/cart', true); }
    PL.go(`/addresses/new?kind=listed&place=${id}&back=${qs.get('back') || 'cart'}`); };

  document.addEventListener('change', (ev) => { const t = ev.target;
    if (t.name === 'addr' && t.closest('.addr-pick')) { S.addrId = Number(t.value); save('pl.addr', S.addrId); S.confirmed = false; S.addrOpen = false; PL.rerender(); }      // picking an address keeps its method
    if (t.id === 'confirm-dest') { S.confirmed = t.checked; PL.rerender(); } });
  // A place from the list counts only when the customer is there: the phone's location is taken now and the server checks the distance.
  const farSheet = (msg, name) => PL.modal(`<h3>You’re not at ${e(name)}</h3><p class="mt2">${e(msg)}</p>
    <button class="btn block mt" data-act="here-new">${I('pin')} Deliver to my current location</button><button class="btn ghost block mt2" data-act="close-modal">Cancel</button>`);
  PL.actions['here-new'] = () => { PL.closeModal(); S.addrOpen = true; PL.go('/addresses/new?back=cart'); };
  PL.actions.place = async (el) => { if (!inApp()) return PL.actions['install-top'](); if (!S.confirmed) return PL.toast('Confirm the delivery point first.', true); el.disabled = true; el.classList.add('busy');
    const undo = () => { el.disabled = false; el.classList.remove('busy'); };
    let here;
    if (S.here) { try { here = await captureGps(20); } catch (x) { undo(); return PL.modal(`<h3>${e(x.title)}</h3><p class="mt2">${e(x.text)}</p><p class="small mute mt2">To deliver to ${e(S.here.name)}, we check that you are there (within ${S.here.m} m).</p><button class="btn block mt" data-act="close-modal">OK</button>`); } }
    let r = null; try { r = await PL.post('/api/customer/orders', { ...body(), confirm_destination: true, here }); } catch (x) { undo(); return x.code === 'NOT_AT_PLACE' ? farSheet(x.message, x.data?.place || S.here?.name || 'this place') : PL.toast(x.message, true); }
    S.confirmed = false; S.coupon = null; S.couponTry = ''; S.couponErr = null; PL.go('/pay/' + r.order_code, true); };

  // ---------- delivery addresses (GPS-first) ----------
  // Fresh, high-accuracy reading from this phone. Never reuses an old browser position and never invents one.
  const GPS_ERR = { 1: ['Location permission is blocked', 'Allow location for this site: tap the lock or ⓘ icon next to the web address, choose Permissions → Location → Allow, then try again.'],
    2: ['Your phone could not find its location', 'Turn on Location (GPS) in your phone’s quick settings, step outside or near a window, then try again.'],
    3: ['Finding your location took too long', 'Make sure Location (GPS) is on and you have signal, then try again. Outdoors works best.'] };
  const captureGps = (timeoutSec) => new Promise((ok, no) => {
    if (!window.isSecureContext) return no({ title: 'Location needs a secure connection', text: 'Open Pakka Local over https:// to share your location.' });
    if (!navigator.geolocation) return no({ title: 'This browser cannot share location', text: 'Open Pakka Local in Chrome or Safari on your phone.' });
    navigator.geolocation.getCurrentPosition((p) => { const c = p.coords, t = p.timestamp || Date.now();
      if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) || Math.abs(c.latitude) > 90 || Math.abs(c.longitude) > 180 || (c.latitude === 0 && c.longitude === 0)) return no({ title: 'Your phone returned an invalid location', text: 'Try again.' });
      if (Date.now() - t > 120_000) return no({ title: 'Your phone gave an old location', text: 'Try again so we get your position right now.' });
      ok({ lat: c.latitude, lng: c.longitude, accuracy_m: Number.isFinite(c.accuracy) ? c.accuracy : null, captured_at: new Date(t).toISOString() }); },
    (err) => no({ code: err.code, title: (GPS_ERR[err.code] || GPS_ERR[2])[0], text: (GPS_ERR[err.code] || GPS_ERR[2])[1] }),
    { enableHighAccuracy: true, maximumAge: 0, timeout: Math.max(5, timeoutSec || 20) * 1000 }); });

  async function addresses() { const { addresses: ad, max } = await PL.api('/api/customer/addresses');
    return `<div class="u-pg"><h2>Delivery addresses</h2><p class="small mute mt2">Pick your PG, hostel or college from Pakka Local’s list, or save a place that isn’t listed with your phone’s GPS.</p>
      ${ad.length < max ? `<button class="u-lnk" data-act="go" data-path="/places?back=addresses">${I('search')} Choose from the list</button><button class="u-lnk" data-act="go" data-path="/addresses/new">${I('pin')} Use my current GPS location</button>` : ''}
      ${ad.map((a) => `<div class="u-box"><div class="row between"><b style="font:800 1rem var(--head)">${e(a.kind === 'listed' ? a.place_name : LBL[a.label])}${a.is_default ? ' <span class="u-pill ok" style="height:22px">Default</span>' : ''}</b><span class="u-pill">${a.kind === 'listed' ? 'From the list' : 'GPS'}</span></div><div class="small mute mt2">${a.lat != null ? `GPS ±${Math.round(a.accuracy_m)} m · ${PL.dt(a.captured_at)}` : 'Uses the place’s map point'}</div>
        <div class="mt2">${e(addrLine(a, a.kind === 'listed'))}</div>${[a.entrance && 'Gate: ' + a.entrance, a.landmark && 'Near ' + a.landmark].filter(Boolean).map((x) => `<div class="small mute">${e(x)}</div>`).join('')}${a.instructions ? `<div class="small mute">“${e(a.instructions)}”</div>` : ''}
        <div class="row wrap mt2"><button class="btn ghost sm" data-act="go" data-path="/addresses/${a.id}">Edit</button>${a.is_default ? '' : `<button class="btn ghost sm" data-act="addr-default" data-id="${a.id}">Make default</button>`}<button class="btn danger sm" data-act="addr-del" data-id="${a.id}">Remove</button></div></div>`).join('') || empty('bag', 'No saved addresses yet', 'Add one while standing at your PG, hostel or room.', '<button class="btn mt" data-act="go" data-path="/addresses/new">Add delivery address</button>')}</div>`; }
  PL.actions['addr-default'] = async (el) => { const r = await PL.run(() => PL.put('/api/customer/addresses/' + el.dataset.id, { make_default: true }), 'Default address updated'); if (r) PL.rerender(); };
  PL.actions['addr-del'] = async (el) => { if (!(await PL.confirm('Remove this address? Orders already placed keep their delivery details.', 'Remove'))) return; const r = await PL.run(() => PL.api('/api/customer/addresses/' + el.dataset.id, { method: 'DELETE' }), 'Address removed'); if (r) PL.rerender(); };

  // add / edit form. The GPS reading lives only in this screen's memory until it is saved to the server.
  let F = null;
  // example hints in the address boxes and the restaurant note: a fresh set each time the form / a new order's cart opens
  const HINTS = {
    place_name: ['the name on the board outside', 'Sri Sai Boys PG', 'Lakshmi Ladies Hostel', 'Vasavi Co-living', 'ABC Engineering College', 'Green Park Residency'],
    building: ['Block B, Sai Residency', 'Annex building', 'New hostel block', 'Tower 2', 'Main building (blue gate)', 'Girls hostel wing'],
    entrance: ['back gate near the parking', 'main gate, next to the security cabin', 'side gate opposite the bakery', 'gate 2, near the ATM', 'entrance beside the Hanuman temple', 'the gate with the green shutter'],
    landmark: ['opposite Ratnadeep supermarket', 'next to the bus stop', 'behind the petrol bunk', 'near the water tank', 'beside the SBI ATM', 'above the medical shop'],
    instructions: ['call from the gate, security won’t let riders in', 'leave it with the watchman and call me', 'ring the bell twice, room on the left', 'I’ll come down, call when you’re near', 'don’t ring the bell, baby sleeping', 'message on arrival, phone may be on silent'],
    note: ['less spicy, please', 'no onion, no garlic', 'extra chutney if possible', 'pack the gravy separately', 'make it extra spicy', 'cut the roti in half, please'] };
  const pickHints = () => Object.fromEntries(Object.entries(HINTS).map(([k, v]) => [k, v[Math.floor(Math.random() * v.length)]]));
  async function addressForm({ id }) {
    const qs = new URLSearchParams(location.hash.split('?')[1] || ''), isNew = id === 'new';
    const [{ addresses: ad, policy }, { locations }] = await Promise.all([PL.api('/api/customer/addresses'), PL.api('/api/public/locations')]);
    if (!F || F.id !== id) { const a = isNew ? {} : ad.find((x) => String(x.id) === String(id)); if (!a) return empty('search', 'Address not found', '', '<button class="btn mt" data-act="go" data-path="/addresses">Back</button>');
      const kind = a.kind || (qs.get('kind') === 'listed' ? 'listed' : 'gps');
      F = { id, kind, url: location.hash.slice(1), back: qs.get('back'), policy, a: { label: 'pg', ...a, ...(kind === 'listed' && qs.get('place') ? { delivery_location_id: Number(qs.get('place')) } : {}) }, gps: null,
        state: kind === 'listed' ? (a.lat != null && !qs.get('gps') ? 'kept' : 'need') : isNew || qs.get('gps') ? 'need' : 'kept', err: null, here: false, ack: false, open: !!qs.get('gps'), ph: pickHints() }; }
    const a = F.a, p = F.policy, g = F.gps, poor = g && p.warn_m && g.accuracy_m > p.warn_m, listed = F.kind === 'listed', place = listed && locations.find((l) => l.id === a.delivery_location_id);
    if (listed && !place) return empty('search', 'That place is not on the list any more', '', '<button class="btn mt" data-act="go" data-path="/places?for=form">Choose a place</button>');
    const gpsBox = `<div class="gps-card ${F.state}">
      <p class="gps-hint"><b>Please stand at your actual delivery location before capturing your GPS location. Our delivery partner will use these coordinates to reach you.</b></p>
      ${F.state === 'kept' ? `<div class="gps-ok">${I('check', 'width="20" height="20"')}<div><b>Saved GPS location</b><div class="small">Accuracy about ±${Math.round(a.accuracy_m)} m · captured ${PL.dt(a.captured_at)}</div></div></div><button class="btn ghost block mt2" data-act="gps-go">${I('pin', 'width="18" height="18"')} Capture again (I’m here now)</button>` : ''}
      ${F.state === 'need' ? `<button class="btn gps-btn block" data-act="gps-go">${I('pin', 'width="22" height="22"')} USE MY CURRENT LOCATION</button><p class="small mute mt2">Your phone will ask for location permission. Allow it.</p>` : ''}
      ${F.state === 'busy' ? `<div class="gps-busy"><span class="spin"></span><b>Finding your location…</b><div class="small mute">This can take up to ${p.timeout_sec} seconds. Stay where you are.</div></div>` : ''}
      ${F.state === 'error' ? `<div class="banner bad" style="margin:0"><b>${e(F.err.title)}</b><div class="small" style="font-weight:500">${e(F.err.text)}</div></div><button class="btn block mt2" data-act="gps-go">Try again</button>` : ''}
      ${F.state === 'got' ? `<div class="gps-ok">${I('check', 'width="20" height="20"')}<div><b>Location captured</b><div class="small">Accuracy about ±${Math.round(g.accuracy_m)} m · ${PL.time(g.captured_at)}</div><div class="small mute">${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}</div></div></div>
        ${poor ? `<div class="banner warn mt2" style="margin-bottom:0">This reading is only accurate to about ${Math.round(g.accuracy_m)} m (Pakka Local’s limit is ${p.warn_m} m). Step outside or near a window and try again, or use it anyway.</div><label class="check"><input type="checkbox" id="gps-ack" ${F.ack ? 'checked' : ''}> Use this location anyway (about ±${Math.round(g.accuracy_m)} m)</label>` : g.accuracy_m > 50 ? '<p class="small mute mt2">The accuracy number is quite large. If you can, step outside or near a window and capture again.</p>' : ''}
        <label class="check"><input type="checkbox" id="gps-here" ${F.here ? 'checked' : ''}> I am standing at my delivery location right now.</label>
        <button class="btn ghost sm mt2" data-act="gps-go">Capture again</button>` : ''}</div>`;
    const inp = (k, l, attrs = '') => `<label for="a-${k}">${l}</label><input id="a-${k}" name="${k}" value="${e(a[k] ?? '')}" ${attrs}>`;
    const placeCard = listed ? `<div class="u-box place-sel"><div class="small mute">Delivering to a place on Pakka Local’s list</div><div class="row between"><b style="font:800 1rem var(--head)">${e(place.name)}</b><span class="u-pill">By distance</span></div>
      <div class="small">${e([place.kind, place.area, place.address].filter(Boolean).join(' · '))}</div><button class="btn ghost sm mt2" data-act="form-change-place">Change place</button></div>` : '';
    const gpsPart = listed ? `<details class="card gps-opt" ${F.open || F.state === 'got' || F.state === 'busy' || F.state === 'error' ? 'open' : ''}><summary><b>Add my exact GPS point (optional)</b><div class="small mute">${a.lat != null ? `Saved: ±${Math.round(a.accuracy_m)} m` : 'Helps the delivery partner find your exact building. Without it, the place’s map point is used.'}</div></summary>${gpsBox}</details>` : gpsBox;
    return `<div class="u-pg"><h2>${isNew ? 'Add delivery address' : 'Edit delivery address'}</h2>${placeCard}${gpsPart}
      <form data-form="addr" class="card mt" novalidate><label>This place is a</label><div class="seg wrap">${Object.entries(LBL).map(([k, l]) => `<label class="${a.label === k ? 'on' : ''}"><input type="radio" name="label" value="${k}" ${a.label === k ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        ${listed ? '' : inp('place_name', 'PG, hostel or college name', `maxlength="80" placeholder="e.g. ${e(F.ph.place_name)}"`)}
        ${inp('building', 'Building or hostel block name', `maxlength="80" placeholder="e.g. ${e(F.ph.building)}"`)}
        <div class="grid g3"><div>${inp('block', 'Block / tower', 'maxlength="30"')}</div><div>${inp('floor', 'Floor', 'maxlength="20" inputmode="numeric"')}</div><div>${inp('room', 'Room no.', 'maxlength="30"')}</div></div>
        ${inp('entrance', 'Main gate or entrance', `maxlength="120" placeholder="e.g. ${e(F.ph.entrance)}"`)}
        ${inp('landmark', 'Nearby landmark', `maxlength="120" placeholder="e.g. ${e(F.ph.landmark)}"`)}
        <label for="a-instructions">Delivery instructions</label><textarea id="a-instructions" name="instructions" maxlength="300" placeholder="e.g. ${e(F.ph.instructions)}">${e(a.instructions || '')}</textarea>
        <p class="small mute mt2">${listed ? 'Required: a room number, gate or landmark.' : 'Required: the PG/hostel/college or building name, and a room number, gate or landmark.'}</p>
        ${isNew ? `<label class="check"><input type="checkbox" name="make_default" ${ad.length ? '' : 'checked'}> Make this my default address</label>` : ''}
        <button class="btn block lg mt" type="submit">Save address</button></form></div>`; }
  const keepForm = () => { const f = PL.$('form[data-form=addr]'); if (!f) return; const v = PL.form(f); delete v.delivery_location_id; Object.assign(F.a, v, { label: f.label.value || F.a.label }); };
  PL.actions['form-change-place'] = () => { keepForm(); PL.go('/places?for=form'); };
  PL.actions['gps-go'] = async () => { keepForm(); F.state = 'busy'; F.err = null; F.here = false; F.ack = false; PL.rerender();
    try { F.gps = await captureGps(F.policy.timeout_sec); F.state = 'got'; } catch (x) { F.err = x; F.state = 'error'; } PL.rerender(); };
  document.addEventListener('change', (ev) => { const t = ev.target; if (!F) return;
    if (t.id === 'gps-here') F.here = t.checked; if (t.id === 'gps-ack') F.ack = t.checked;
    if (t.name === 'label' && t.closest('form[data-form=addr]')) { keepForm(); PL.rerender(); } });
  PL.forms.addr = async (f) => { keepForm(); const a = F.a, isNew = F.id === 'new', listed = F.kind === 'listed';
    if (!listed && isNew && F.state !== 'got') return PL.toast('Capture your GPS location first.', true);
    if (F.state === 'got' && !F.here) return PL.toast('Confirm that you are standing at the delivery location.', true);
    const det = { label: a.label, building: a.building, block: a.block, floor: a.floor, room: a.room, entrance: a.entrance, landmark: a.landmark, instructions: a.instructions,
      ...(listed ? { delivery_location_id: a.delivery_location_id } : { place_name: a.place_name }) };
    const gps = F.state === 'got' ? { lat: F.gps.lat, lng: F.gps.lng, accuracy_m: F.gps.accuracy_m, captured_at: F.gps.captured_at, accuracy_acknowledged: F.ack, confirm: true } : {};
    const r = await PL.run(() => (isNew ? PL.post('/api/customer/addresses', { ...det, ...gps, ...(listed ? { kind: 'listed' } : { confirm: true }), make_default: !!f.make_default?.checked }) : PL.put('/api/customer/addresses/' + F.id, { ...det, ...gps })), 'Address saved');
    if (!r) return; const back = F.back; S.addrId = r.address.id; S.method = listed ? 'list' : 'gps'; save('pl.addr', S.addrId); S.confirmed = false; F = null; PL.go(back === 'cart' ? '/cart' : '/addresses', true); };

  // ---------- sandbox payment (stands in for the PhonePe checkout page) ----------
  const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  // pay page countdown: at zero the pay buttons stop, the server is asked once (a payment that just went through still counts),
  // otherwise the order has expired and the customer goes back to the cart, which is still saved
  setInterval(async () => { const t = document.getElementById('pay-timer'); if (!t || t.dataset.over) return;
    const left = Math.max(0, Math.round((Number(t.dataset.end) - Date.now()) / 1000)), b = t.querySelector('b'); if (b) b.textContent = mmss(left);
    t.classList.toggle('low', left <= 60); if (left > 0) return;
    t.dataset.over = '1'; t.classList.add('over'); if (b) b.textContent = '00:00';
    document.querySelectorAll('[data-act=rpay],[data-act=ppay],[data-act=sbx]').forEach((x) => { x.disabled = true; });
    const code = t.dataset.code, s = await payStatus(code);
    if (isPaid(s?.order_status)) return paidDone(code, s.order_status);
    if (!document.body.contains(t)) return;
    PL.toast('The payment time is over, so this order expired. Nothing was charged. Your cart is saved.', true); PL.go('/cart', true); }, 1000);
  // pay page methods (Razorpay): the choice opens Razorpay's window on that method; Razorpay still shows every method
  const PAYM = [['upi', 'mobile', 'UPI', 'GPay, PhonePe, Paytm or any UPI app', 'Fastest'], ['card', 'card', 'Credit or debit card', 'Visa, Mastercard, RuPay', ''], ['netbanking', 'bank', 'Net banking', 'All major banks', ''], ['wallet', 'wallet', 'Wallets', 'Pay from a wallet balance', '']];
  const payM = () => (PAYM.some((x) => x[0] === S.payM) ? S.payM : 'upi');
  PL.actions.paym = (el) => { S.payM = el.dataset.m; document.querySelectorAll('.u-pmr').forEach((b) => { const on = b.dataset.m === S.payM; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const l = document.getElementById('rpay-m'); if (l) l.textContent = PAYM.find((x) => x[0] === S.payM)[2]; };
  async function pay({ code }) {
    const o = await PL.api('/api/customer/orders/' + code); const c = await PL.api('/api/public/config');
    if (o.status !== 'PAYMENT_PENDING') return `<div class="u-pg">${empty('bag', `This order is already ${e(o.status.toLowerCase().replace('_', ' '))}`, '', `<button class="btn mt" data-act="go" data-path="/orders/${e(code)}">View order</button>`)}</div>`;
    const nItems = o.items.reduce((s, i) => s + i.qty, 0), rname = o.restaurant || 'Restaurant';
    // design A (owner's pick, 18 Dec): plain like the big apps' payment pages: name + "To pay" with a small timer, a plain
    // "PAY BY" list, the bill summary open below it, one solid button. No gradients, no big tiles.
    const rz = c.gateway?.provider === 'razorpay', total = rs(o.total_paise);
    const bill = `<div class="u-p3-lbl">BILL SUMMARY</div><div class="u-p3-box u-p3-bill">${o.items.map((i) => `<div class="kv"><span>${e(i.name)} × ${i.qty}</span><span>${rs(i.price_paise * i.qty)}</span></div>`).join('')}
        <div class="kv"><span>Delivery</span><span>${rs(o.delivery_paise)}</span></div>${o.surge_paise ? `<div class="kv"><span>Surge</span><span>${rs(o.surge_paise)}</span></div>` : ''}${o.tax_paise ? `<div class="kv"><span>Taxes</span><span>${rs(o.tax_paise)}</span></div>` : ''}${o.discount_paise ? `<div class="kv save"><span>${['ANUPAMA39', 'SHAWARMA69'].includes(o.coupon_code) ? '3rd order offer' : `Coupon ${e(o.coupon_code || '')}`}</span><span>− ${rs(o.discount_paise)}</span></div>` : ''}
        <div class="kv"><span>Platform &amp; packaging fee</span><span class="free">₹0</span></div><div class="kv tot"><span>To pay</span><span>${total}</span></div></div>`;
    return `<div class="u-pg u-pay3"><div class="u-p3-head"><span class="t"><b>${e(rname)}</b><small>${nItems} item${nItems > 1 ? 's' : ''} · To pay ${total}</small></span>
        ${o.pay_left_sec != null ? `<span class="u-p3-tm" id="pay-timer" data-code="${e(code)}" data-end="${Date.now() + o.pay_left_sec * 1000}" role="timer" aria-label="Time left to pay">${I('clock')}<b>${mmss(o.pay_left_sec)}</b></span>` : ''}</div>
      ${o.pay_left_sec != null ? '<p class="u-p3-strip">Pay before the timer ends, or the order expires. Nothing is charged until you pay.</p>' : ''}
      ${rz ? `<div class="u-p3-lbl">PAY BY</div><div class="u-p3-box">${PAYM.map(([m, ic, t, sub]) => `<button type="button" class="u-pmr${m === payM() ? ' on' : ''}" data-act="paym" data-m="${m}" aria-pressed="${m === payM()}">${I(ic)}<span class="txt"><b>${t}</b><small>${sub}</small></span><span class="rd"></span></button>`).join('')}</div>${bill}`
      : `${bill}<div class="u-box u-sw-pay"><h3>Pay using</h3>${c.gateway ? `<div class="u-pm"><span class="ic">${I('wallet')}</span><span class="txt"><b>PhonePe</b><small>UPI, cards and net banking${c.gateway.test ? ' · TEST MODE, no real money moves' : ''}</small></span><span class="rd"></span></div>` : c.testPayments ? `<div class="u-pm"><span class="ic">${I('shield')}</span><span class="txt"><b>Test payment</b><small>Staging only. No real money moves.</small></span><span class="rd"></span></div><div class="u-pm off"><span class="ic">${I('wallet')}</span><span class="txt"><b>UPI, cards and wallets</b><small>Available when the payment gateway is connected</small></span><span class="rd"></span></div>` : `<div class="u-note">${I('info')}<span>Online payments are not available yet.</span></div>`}</div>`}
      ${c.testPayments ? `<div class="u-note info">${I('info')}<span>Test mode: this screen stands in for the payment gateway. Choose the outcome to test.</span></div><button class="btn danger block" data-act="sbx" data-code="${e(code)}" data-ok="fail">Simulate failed payment</button>` : ''}
      ${rz && c.gateway.test ? `<div class="u-note info">${I('info')}<span>Test mode: no real money moves. Use Razorpay's test card 4111 1111 1111 1111 (any future date, any CVV) or UPI success@razorpay.</span></div>` : ''}
      <p class="u-p3-fine">${I('lock')}<span>${rz ? `Payment is processed by Razorpay. You confirm it on Razorpay's screen.${c.gateway.test ? ' TEST MODE, no real money moves.' : ''} ` : ''}Online payment only, no cash on delivery. Order ${e(code)}.</span></p></div>
      ${rz ? `<div class="u-paybar u-p3-bar"><small>Paying with <span id="rpay-m">${e(PAYM.find((x) => x[0] === payM())[2])}</span></small><button class="go" id="rpay" data-act="rpay" data-code="${e(code)}">Pay ${total}</button></div>` : ''}
      ${c.gateway && !rz ? `${c.gateway.test ? `<div class="u-note info">${I('info')}<span>PhonePe test mode: use the test card or UPI shown on PhonePe's page. No real money moves.</span></div>` : ''}<div class="u-paybar u-p3-bar"><small>Paying with PhonePe</small><button class="go" id="ppay" style="background:#5f259f" data-act="ppay" data-code="${e(code)}">Pay ${total} with PhonePe</button></div>` : ''}
      ${c.testPayments && !c.gateway ? `<div class="u-paybar u-p3-bar"><small>Test payment</small><button class="go" data-act="sbx" data-code="${e(code)}" data-ok="success">Pay ${total}</button></div>` : ''}`;
  }
  // PhonePe: the server starts the checkout and we go to PhonePe's payment page; PhonePe sends the customer back to
  // /pay/return/<order>, which opens "Checking your payment" below. The order is paid only when the server confirms it with PhonePe.
  // Razorpay: the server creates the Razorpay order; Razorpay's checkout window opens on this page; its answer is sent to the
  // server, which checks the signature and Razorpay's order status before the order counts as paid.
  let rzpLoad = null;
  const loadRazorpay = () => rzpLoad || (rzpLoad = new Promise((ok, no) => { if (window.Razorpay) return ok(); const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
    s.onload = () => ok(); s.onerror = () => { rzpLoad = null; no(new Error('Could not load the payment window. Check your internet and try again.')); }; document.head.appendChild(s); }));
  // The order counts as paid only when OUR SERVER says so, after it has checked with Razorpay (signature + Razorpay says paid in
  // full). The app moves on the moment that is true, whichever comes first: Razorpay's own callback, a server check every 2.5 s
  // while the window is open (on phones Razorpay's callback can get lost, e.g. after a UPI app or bank page), or a check when the
  // customer comes back to the app. Nothing on this page can mark an order paid by itself.
  const isPaid = (st) => !!st && !['PAYMENT_PENDING', 'PAYMENT_FAILED', 'EXPIRED'].includes(st);
  const payStatus = (code) => PL.api(`/api/customer/payments/phonepe/${code}/status`).catch(() => null);
  const paidDone = async (code, st) => { S.prCode = null; S.cart = { rid: null, rname: '', items: {} }; saveCart(); S.instr = ''; S.notePh = null; S.seen[code] = st;
    await PL.celebrate({ title: 'Payment successful', sub: 'Order placed. We’ve sent it to the restaurant.' }); PL.go('/orders/' + code, true); };
  PL.actions.rpay = async (el) => { if (el.disabled) return; const code = el.dataset.code, done = () => { el.disabled = false; el.classList.remove('busy'); };
    el.disabled = true; el.classList.add('busy');
    const r = await PL.run(() => PL.post(`/api/customer/payments/razorpay/${code}/start`, {})); if (!r) return done();
    try { await loadRazorpay(); } catch (x) { PL.toast(x.message, true); return done(); }
    let over = false, timer = null, rz = null;
    const stop = () => { over = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
    const paid = async (st) => { if (over) return; stop(); try { rz.close(); } catch { /* already closed */ } done(); await paidDone(code, st); };
    const ask = async () => { clearTimeout(timer); if (over) return; const s = await payStatus(code); if (over) return;
      if (isPaid(s?.order_status)) return paid(s.order_status);
      if (s?.order_status === 'PAYMENT_FAILED' || s?.order_status === 'EXPIRED') { stop(); try { rz.close(); } catch { /* closed */ } done(); PL.toast('This payment window has expired. Please place the order again.', true); return PL.go('/cart', true); }
      timer = setTimeout(ask, 2500); };
    const onVis = () => { if (document.visibilityState === 'visible') ask(); };
    rz = new window.Razorpay({ key: r.key_id, amount: r.amount, currency: r.currency, name: r.name, description: r.description, order_id: r.order_id, image: location.origin + '/assets/icon-192.png',
      prefill: { ...r.prefill, method: payM() }, theme: { color: '#d4500f' }, retry: { enabled: true }, ...(r.timeout_sec > 0 ? { timeout: r.timeout_sec } : {}),   // Razorpay closes its window when the pay time runs out
      handler: async (resp) => { if (over) return; clearTimeout(timer);
        // the server checks the signature AND asks Razorpay; only its answer counts
        const v = await PL.post(`/api/customer/payments/razorpay/${code}/verify`, { razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature }).catch(() => null);
        if (isPaid(v?.order_status)) return paid(v.order_status);
        if (over) return; stop(); done(); PL.go('/payreturn/' + code, true); },
      modal: { confirm_close: true, ondismiss: async () => { if (over) return; clearTimeout(timer);
        // they may have paid and closed the window before it moved on: ask the server before saying anything
        const s = await payStatus(code); if (isPaid(s?.order_status)) return paid(s.order_status);
        if (over) return; stop(); done(); PL.toast('Payment not completed. Nothing was charged; you can try again.', true); } } });
    rz.on('payment.failed', (f) => PL.toast(`Payment failed: ${f?.error?.description || 'please try again or use another method'}.`, true));
    document.addEventListener('visibilitychange', onVis);
    rz.open(); timer = setTimeout(ask, 4000); };
  PL.actions.ppay = async (el) => { if (el.disabled) return; el.disabled = true; el.classList.add('busy');
    const r = await PL.run(() => PL.post(`/api/customer/payments/phonepe/${el.dataset.code}/start`, {}));
    if (r?.redirect_url && /^https:\/\//.test(r.redirect_url)) { location.href = r.redirect_url; return; }
    el.disabled = false; el.classList.remove('busy'); };
  async function payReturn({ code }) { S.prCode = code; S.prTries = 0;
    return `<div class="u-pg"><div class="u-paytop"><div class="sh">${I('shield')}</div><span>Order ${e(code)}</span><div class="amt" style="font-size:1.3rem">Checking your payment…</div><span>Confirming with the payment gateway. This takes a few seconds.</span></div>
      <div id="pr-more" class="hide"><div class="u-note">${I('info')}<span>The payment isn’t confirmed yet. If you didn’t finish paying, you can try again. If money left your account, it will be confirmed shortly, or returned by your bank.</span></div>
      <button class="btn block mt" data-act="go" data-path="/pay/${e(code)}">Try paying again</button><button class="btn ghost block mt2" data-act="go" data-path="/orders">My orders</button></div></div>`; }
  const prCheck = async (code) => { if (S.prCode !== code || !document.getElementById('pr-more')) return;
    let r = null; try { r = await PL.api(`/api/customer/payments/phonepe/${code}/status`); } catch { r = null; }
    const st = r?.order_status;
    if (isPaid(st)) return paidDone(code, st);
    if (st === 'PAYMENT_FAILED' || st === 'EXPIRED') { S.prCode = null; await PL.celebrate({ ok: false, title: 'Payment failed', sub: 'No order was placed. Your cart is saved, so you can try again.', ms: 2600 }); PL.go('/cart', true); return; }
    if (++S.prTries === 6) document.getElementById('pr-more')?.classList.remove('hide');
    if (S.prTries < 120) setTimeout(() => prCheck(code), 1500); };
  PL.actions.sbx = async (el) => { const ok = el.dataset.ok === 'success'; document.querySelectorAll('[data-act=sbx]').forEach((b) => { b.disabled = true; }); el.classList.add('busy');
    const r = await PL.run(() => PL.post(`/api/customer/payments/sandbox/${el.dataset.code}/complete`, { outcome: ok ? 'success' : 'fail' }));
    if (!r) { document.querySelectorAll('[data-act=sbx]').forEach((b) => { b.disabled = false; b.classList.remove('busy'); }); return; }
    // the animation follows the server's answer, never the button pressed
    const st = (await PL.api('/api/customer/orders/' + el.dataset.code).catch(() => ({}))).status, paid = !!st && !['PAYMENT_PENDING', 'PAYMENT_FAILED', 'EXPIRED'].includes(st);
    if (paid) { S.cart = { rid: null, rname: '', items: {} }; saveCart(); S.instr = ''; S.notePh = null; S.seen[el.dataset.code] = st; await PL.celebrate({ title: 'Payment successful', sub: 'Order placed. We’ve sent it to the restaurant.' }); PL.go('/orders/' + el.dataset.code, true); }
    else { await PL.celebrate({ ok: false, title: 'Payment failed', sub: 'No order was placed. Your cart is saved, so you can try again.', ms: 2600 }); PL.go('/cart', true); } };

  // ---------- orders ----------
  async function orders() { const { orders } = await PL.api('/api/customer/orders'); const act = orders.filter((o) => ACTIVE.includes(o.status)), unpaid = orders.filter((o) => o.status === 'PAYMENT_PENDING'), past = orders.filter((o) => !ACTIVE.includes(o.status) && o.status !== 'PAYMENT_PENDING');
    if (!orders.length) return `<div class="u-pg">${empty('bag', 'No orders yet', slotPick(['When you order, you can track it here, live.', 'No orders yet. Your first one is going to be a W.', 'Nothing to track yet. Let’s change that.'], 30), '<button class="btn mt" data-act="go" data-path="/home">Browse restaurants</button>')}</div>`;
    const head = (o) => `<div class="h">${img(restPic(o.restaurant, o.restaurant_image, o.summary), '', o.restaurant)}<span class="txt"><b>${e(o.restaurant)}</b><small>${PL.dt(o.created_at)}</small></span>`;
    return `<div class="u-pg">${act.length ? `<div class="u-sec" style="margin-top:6px"><h2>Active orders</h2></div>${act.map((o) => `<button class="u-ocard live" data-act="go" data-path="/orders/${e(o.order_code)}">${head(o)}<span class="u-pill brand">${e(SAY[o.status]?.[0] || o.status)}</span></div><div class="u-st4w">${steps4(o.status, true)}</div><div class="ft"><span>${o.eta_at ? etaText(o) : e(SAY[o.status]?.[1] || '')}</span><b style="color:var(--brand)">Track ›</b></div></button>`).join('')}` : ''}
      ${unpaid.length ? `<div class="u-sec"${act.length ? '' : ' style="margin-top:6px"'}><h2>Waiting for payment<small>Not placed yet. The restaurant sees it only after payment.</small></h2></div>${unpaid.map((o) => `<div class="u-ocard"><button class="u-oh" data-act="go" data-path="/orders/${e(o.order_code)}">${head(o)}<span class="u-pill warn">Payment pending</span></div></button><div class="it">${e(o.summary || '')}</div><div class="ft"><b>${rs(o.total_paise)}</b><button class="btn sm" data-act="go" data-path="/pay/${e(o.order_code)}">Complete payment</button></div></div>`).join('')}` : ''}
      ${past.length ? `<div class="u-sec"${act.length || unpaid.length ? '' : ' style="margin-top:6px"'}><h2>Past orders</h2></div><div class="u-ogrid">${past.map((o) => `<div class="u-ocard"><button class="u-oh" data-act="go" data-path="/orders/${e(o.order_code)}">${head(o)}<span class="u-pill ${o.status === 'DELIVERED' ? 'ok' : ['REJECTED', 'CANCELLED', 'PAYMENT_FAILED', 'EXPIRED'].includes(o.status) ? 'bad' : 'warn'}">${o.status === 'DELIVERED' ? I('check', 'width="13" height="13"') : ''}${e(SAY[o.status]?.[0] || o.status)}</span></div><div class="it">${e(o.summary || '')}</div></button><div class="ft"><b>${rs(o.total_paise)}</b>${['DELIVERED', 'EXPIRED', 'PAYMENT_FAILED'].includes(o.status) && o.restaurant_id ? `<button class="u-reo" data-act="reorder" data-code="${e(o.order_code)}" data-rid="${o.restaurant_id}">${I('refresh')} ${o.status === 'DELIVERED' ? 'Reorder' : 'Order again'}</button>` : `<button class="btn ghost sm" data-act="go" data-path="/orders/${e(o.order_code)}">View details</button>`}</div></div>`).join('')}</div>` : ''}</div>`; }

  // ---------- order tracking ----------
  // professional status animations (LottieFiles, Lottie Simple License; player: lottie-web, MIT), loaded only on this screen
  const LOT = { PLACED: 'placed', ACCEPTED: 'preparing', PREPARING: 'preparing', READY: 'ready', PICKED_UP: 'onway', DELIVERED: 'delivered' };
  let lottieP = null; const animData = {};
  const loadLottie = () => (lottieP ||= new Promise((ok, no) => { if (window.lottie) return ok(window.lottie); const s = document.createElement('script'); s.src = '/vendor/lottie/lottie_light.min.js'; s.onload = () => ok(window.lottie); s.onerror = () => { lottieP = null; no(new Error('lottie')); }; document.head.appendChild(s); }));
  const mountLottie = async () => { const ph = PL.$('.u-lot'); if (!ph) return; const k = ph.dataset.a;
    if (S.lot && S.lot.k === k) { if (S.lot.el !== ph) ph.replaceWith(S.lot.el); return; }      // keep the running animation across the 2-second refreshes
    try { const L = await loadLottie(); const data = animData[k] || (animData[k] = await (await fetch(`/vendor/lottie/anim/${k}.json`)).json());
      const cur = PL.$('.u-lot'); if (!cur || cur.dataset.a !== k) return;
      S.lot?.anim?.destroy(); const box = document.createElement('div'); box.className = 'u-lot on ' + k; box.dataset.a = k; box.setAttribute('aria-hidden', 'true');
      const anim = L.loadAnimation({ container: box, renderer: 'svg', loop: k !== 'delivered', autoplay: !reduce(), animationData: data, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } });
      if (reduce()) anim.goToAndStop(Math.floor(anim.totalFrames * 0.6), true);
      cur.replaceWith(box); S.lot = { k, el: box, anim }; } catch { /* the drawn picture stays */ } };
  const NEXT = { PLACED: 'Next: the restaurant confirms your order.', ACCEPTED: 'Next: the kitchen starts cooking your food.', PREPARING: 'Next: your food is packed for a delivery partner to collect.', READY: 'Next: your delivery partner collects it from the restaurant.', PICKED_UP: 'Next: share your delivery code at the door.', PAYMENT_PENDING: 'Next: complete the payment to place the order.' };
  const STEPS = [['PAYMENT_SUCCESS', 'Order placed', 'PLACED'], ['RESTAURANT_ACCEPTED', 'Restaurant accepted', 'ACCEPTED'], ['PREPARING_STARTED', 'Food being prepared', 'PREPARING'], ['FOOD_READY', 'Ready for pickup', 'READY'], ['RIDER_ACCEPTED', 'Delivery partner assigned', null], ['PICKED_UP', 'Picked up · on the way', 'PICKED_UP'], ['DELIVERED', 'Delivered', 'DELIVERED']];
  const RANK = { PLACED: 0, ACCEPTED: 1, PREPARING: 2, READY: 3, PICKED_UP: 5, DELIVERED: 6 };
  S.seen = {};
  // small original scenes per status (decorative only; the live map is the only position shown)
  const scene = (st) => { const pan = '<g class="sc-steam" stroke="#f2a375" stroke-width="4" stroke-linecap="round" fill="none"><path d="M150 52c0-8 7-9 7-17"/><path d="M170 50c0-8 7-9 7-17"/><path d="M190 52c0-8 7-9 7-17"/></g><path d="M118 70h104c0 26-22 40-52 40s-52-14-52-40z" fill="#d0450b"/><rect x="112" y="64" width="116" height="10" rx="5" fill="#a83707"/><path d="M222 72h40" stroke="#4f5361" stroke-width="7" stroke-linecap="round"/>';
    const S2 = { PLACED: '<circle class="sc-ring" cx="170" cy="75" r="44" fill="#d0450b" opacity=".25"/><rect x="138" y="36" width="64" height="80" rx="10" fill="#fff" stroke="#d0450b" stroke-width="4"/><path d="M152 58h36M152 72h36M152 86h22" stroke="#f2a375" stroke-width="5" stroke-linecap="round"/>',
      ACCEPTED: '<circle class="sc-ring" cx="170" cy="75" r="44" fill="#0f8a4f" opacity=".2"/><circle cx="170" cy="75" r="36" fill="#0f8a4f"/><path class="sc-draw" d="M152 76l12 12 24-26" stroke="#fff" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
      PREPARING: pan, READY: '<path class="sc-spark" d="M226 40l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="#f2a375"/><path class="sc-spark" d="M112 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#f2a375" style="animation-delay:.5s"/><rect x="134" y="50" width="72" height="66" rx="10" fill="#d0450b"/><path d="M150 50v-8a20 20 0 0140 0v8" stroke="#a83707" stroke-width="6" fill="none"/><rect x="152" y="72" width="36" height="20" rx="4" fill="#fff"/>',
      PICKED_UP: '<g class="sc-road" stroke="#d5d7de" stroke-width="4"><line x1="40" y1="122" x2="300" y2="122"/></g><g class="sc-bob"><circle cx="140" cy="106" r="14" fill="#1d2030"/><circle cx="140" cy="106" r="6" fill="#fff"/><circle cx="208" cy="106" r="14" fill="#1d2030"/><circle cx="208" cy="106" r="6" fill="#fff"/><path d="M140 106h40l16-30h14l6 30" stroke="#d0450b" stroke-width="8" fill="none" stroke-linejoin="round" stroke-linecap="round"/><rect x="120" y="58" width="40" height="34" rx="6" fill="#d0450b"/><circle cx="196" cy="54" r="10" fill="#1d2030"/></g>',
      DELIVERED: '<circle class="sc-ring" cx="170" cy="75" r="44" fill="#0f8a4f" opacity=".2"/><path d="M128 70l42-34 42 34v46h-84z" fill="#fff" stroke="#0f8a4f" stroke-width="5" stroke-linejoin="round"/><path class="sc-draw" d="M152 86l12 12 24-26" stroke="#0f8a4f" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' };
    const bad = '<circle cx="170" cy="75" r="36" fill="#fdecea"/><path d="M156 61l28 28M184 61l-28 28" stroke="#c42b23" stroke-width="7" stroke-linecap="round"/>', wait = '<rect x="132" y="44" width="76" height="62" rx="10" fill="#fff" stroke="#d0450b" stroke-width="4"/><rect x="132" y="56" width="76" height="12" fill="#ffd9c2"/><circle cx="190" cy="92" r="6" fill="#d0450b"/>';
    return `<svg class="scene" viewBox="0 0 340 140" fill="none" aria-hidden="true">${S2[st] || (st === 'PAYMENT_PENDING' ? wait : bad)}</svg>`; };
  async function track({ code }) {
    const o = await PL.api('/api/customer/orders/' + code); const at = Object.fromEntries(o.events.map((x) => [x.event_type, x.created_at])); const dead = ['REJECTED', 'CANCELLED', 'PAYMENT_FAILED', 'EXPIRED', 'PAYMENT_PENDING'].includes(o.status);
    const rank = RANK[o.status] ?? -1;
    // a step is done only when the server recorded it (or the order is already past it); done steps are listed in the order they happened
    const steps = STEPS.map(([ev, label, st], i) => ({ i, label, t: at[ev], done: !!at[ev] || (st ? rank > RANK[st] || (o.status === 'DELIVERED' && st === 'DELIVERED') : rank >= 5) }));
    const done = steps.filter((s) => s.done).sort((a, b) => (a.t && b.t ? new Date(a.t) - new Date(b.t) : a.i - b.i)), todo = steps.filter((s) => !s.done);
    const tl = dead ? '' : `<ul class="u-tl">${[...done, ...todo].map((s, k) => `<li class="${s.done ? 'done' : k === done.length && o.status !== 'DELIVERED' ? 'cur' : ''}"><span class="dt">${s.done ? I('check') : ''}</span><span><b>${s.label}</b><small>${s.t ? PL.time(s.t) : s.done ? '' : k === done.length ? 'In progress' : 'Pending'}</small></span></li>`).join('')}</ul>`;
    const rf = o.refund_detail;
    const refundCard = rf ? `<div class="u-box u-refund"><div class="row between"><h3>${I('refresh')} ${rf.coupon_code ? 'Coupon' : 'Refund'} ${rs(rf.amount_paise)}</h3><span class="u-pill ${rf.stage === 'completed' ? 'ok' : ['rejected', 'failed'].includes(rf.stage) ? 'bad' : 'warn'}">${e(rf.stage_text)}</span></div>
        ${rf.coupon_code ? `<div class="u-note ok">${I('check')}<span>Given as coupon <b>${e(rf.coupon_code)}</b> worth ${rs(rf.amount_paise)}. Enter it at checkout on your next order.</span></div>` : ''}
        ${rf.coupon_code || (rf.stage === 'completed' && !rf.upi_id) ? '' : `<ol class="u-rsteps">${[['requested', 'UPI ID received'], ['approved', 'Approved'], ['completed', 'Money sent']].map(([k, l]) => { const done = rf.history.some((h) => h.stage === k); return `<li class="${done ? 'on' : ''}"><i>${done ? I('check') : ''}</i>${l}</li>`; }).join('')}</ol>`}
        ${rf.stage === 'completed' && !rf.coupon_code ? `<div class="u-note ok">${I('check')}<span>${rf.upi_id ? `Sent to <b>${e(rf.upi_id)}</b>.` : `Pakka Local sent your refund of ${rs(rf.amount_paise)}.`}${rf.reference ? ` Reference <b>${e(rf.reference)}</b>.` : ''}${rf.upi_id ? ' It can take a few minutes to show in your bank app.' : ' If you can’t find it, tap “Need help with this order?”.'}</span></div>` : ''}
        ${rf.note ? `<div class="u-note bad">${I('alert')}<span>${e(rf.note)}</span></div>` : ''}
        ${rf.can_edit ? `<form data-form="refund-upi" data-code="${e(o.order_code)}" class="mt2"><label for="rf-upi">Your UPI ID for the refund</label><input id="rf-upi" name="upi_id" value="${e(rf.upi_id || '')}" placeholder="yourname@okaxis" required autocomplete="off" autocapitalize="off" spellcheck="false">
          <label for="rf-name">Name on the UPI account (optional)</label><input id="rf-name" name="upi_name" value="${e(rf.upi_name || '')}" maxlength="80" autocomplete="name">
          <button class="btn block lg mt" type="submit">${rf.upi_id ? 'Update UPI ID' : 'Request refund to this UPI ID'}</button><p class="small mute mt2">Pakka Local checks the request and sends the money to this UPI ID. You’ll be notified at each step.</p></form>` : rf.upi_id && rf.stage !== 'completed' ? `<div class="small mute mt2">Refund to <b>${e(rf.upi_id)}</b></div>` : ''}</div>` : '';
    const banner = o.status === 'CANCELLED' ? `<div class="u-note bad">${I('alert')}<span>This order was cancelled. ${o.rejection_reason ? e(o.rejection_reason.trim().replace(/[.\s]*$/, '.')) : ''}${rf ? (rf.coupon_code ? ' You got a coupon instead of a refund.' : ' Your money will be refunded.') : ''}</span></div>` : o.status === 'REJECTED' ? `<div class="u-note bad">${I('alert')}<span><b>Order not accepted.</b> The restaurant couldn’t take this order: ${e(o.rejection_reason || '')}.${rf ? (rf.coupon_code ? ' You got a coupon instead of a refund.' : ' Your money will be refunded.') : ''}</span></div>` : o.status === 'PAYMENT_PENDING' ? `<div class="u-note">${I('info')}<span>Payment is pending.<br><button class="btn sm mt2" data-act="go" data-path="/pay/${e(code)}">Complete payment</button></span></div>` : o.status === 'PAYMENT_FAILED' || o.status === 'EXPIRED' ? `<div class="u-note bad">${I('alert')}<span>Payment was not completed. No order was placed. Nothing was charged.${o.restaurant_id ? `<br><button class="btn sm mt2" data-act="reorder" data-code="${e(code)}" data-rid="${o.restaurant_id}">${I('refresh')} Order it again</button>` : ''}</span></div>` : '';
    const say = SAY[o.status] || [o.status, ''], prev = S.seen[code], changed = prev && prev !== o.status; S.seen[code] = o.status;
    if (changed) { PL.inbox.load(); if (o.status === 'DELIVERED') setTimeout(() => PL.celebrate({ title: 'Order delivered', sub: 'Enjoy your meal! Tap the stars below to rate it.', ms: 2400 }), 50); }
    const live = o.status === 'PICKED_UP';
    const hero = `<div class="u-thero ${o.status === 'DELIVERED' ? 'ok' : dead && o.status !== 'PAYMENT_PENDING' ? 'bad' : ''} ${changed ? 'just' : ''}">${LOT[o.status] ? `<div class="u-lot ${LOT[o.status]}" data-a="${LOT[o.status]}">${scene(o.status)}</div>` : scene(o.status)}<div class="st"><h1>${e(say[0])}</h1><p>${e(say[1])}</p></div>${NEXT[o.status] ? `<div class="u-next">${I('chev')}<span>${NEXT[o.status]}</span></div>` : ''}${o.eta_at && !dead && o.status !== 'DELIVERED' ? `<div class="u-eta">${I('clock')}<span class="txt"><b data-eta-live>${etaText(o)}</b><small>${(mapEta(o) ?? minsTo(o.eta_at)) > 1 ? `<span data-eta-by>by ${PL.time(mapEta(o) != null ? new Date(PL.track.eta.at + mapEta(o) * 60000).toISOString() : o.eta_at)}</span>` : isClose(o) ? 'Your delivery partner is close' : o.status === 'PICKED_UP' ? 'Waiting for your delivery partner’s location' : 'Your order is still being made. Sorry for the wait.'}${o.eta_live && (mapEta(o) ?? minsTo(o.eta_at)) > 1 ? ' · <span class="u-livetag">live</span> from your delivery partner’s location' : ''}</small></span></div>` : ''}</div>`;
    const map = live ? `<div class="u-map" data-live="trk-${e(o.order_code)}"><div id="trkmap" data-code="${e(o.order_code)}"></div><div class="lbl"><span class="chip" id="trkst">Checking…</span></div><div class="u-meta" id="trketa" aria-live="polite"></div><div class="note" id="trknote"></div></div>` : '';
    const nItems = o.items.reduce((a, i) => a + i.qty, 0);
    const rcard = `<div class="u-box u-crest">${img(restPic(o.restaurant, o.restaurant_image, o.items.map((i) => i.name).join(' ')))}<span class="txt"><b>${e(o.restaurant)}</b><small>${nItems} item${nItems > 1 ? 's' : ''} · ${rs(o.total_paise)} · ${e(o.order_code)}</small></span></div>`;
    const chat = o.chat && (o.chat.open || o.chat.any) ? `<button class="u-box u-chatbtn" data-act="chat-open" data-code="${e(o.order_code)}"><span class="ic">${I('chat')}${o.chat.unread ? `<i class="dot">${o.chat.unread}</i>` : ''}</span><span class="txt"><b>${o.chat.unread ? `${o.chat.unread} new message${o.chat.unread > 1 ? 's' : ''}` : 'Message your delivery partner'}</b><small>${o.chat.open ? 'Gate number, landmark or where to meet' : 'Chat history for this order'}</small></span>${I('chev')}</button>` : '';
    const bar = `<div class="u-trkbar"><span>Updated ${PL.time(new Date().toISOString())}</span><button class="btn ghost sm" data-act="trk-refresh" aria-label="Refresh order status">${I('refresh')} Refresh</button></div>`;
    const help = `<button class="u-helpbtn" data-act="go" data-path="/help/${e(code)}">${I('chat')}<span><b>Need help with this order?</b><small>Where it is, payment, or report a problem</small></span>${I('chev')}</button>`;
    // not registered for phone notifications yet: one clear button (a tap reliably shows the phone's permission question)
    const allow = PL.state.push === 'off' ? `<div class="u-allow">${I('bell')}<span><b>Get updates on your phone</b><small>Know when it’s accepted, picked up and delivered, even with the app closed</small></span><button class="btn sm" data-act="push-on">Allow</button></div>` : '';
    return `${map}${bar}${hero}${allow}${banner}${refundCard}${chat}${rcard}${help}
      ${o.delivery_otp ? `<div class="u-box u-otp"><span><b style="font:800 1rem var(--head)">Delivery code</b><div class="small mute">Share it with your delivery partner at your door</div></span><span class="dg" aria-label="Delivery code ${e(o.delivery_otp)}">${String(o.delivery_otp).split('').map((d) => `<span>${e(d)}</span>`).join('')}</span></div>` : ''}
      ${o.rider ? `<div class="u-box"><div class="u-rider">${o.rider.has_photo ? `<img alt="" data-authimg="/api/files/order-rider-photo/${e(code)}">` : `<span class="av">${e((o.rider.name || 'R').trim().charAt(0).toUpperCase())}</span>`}<span class="txt"><b>${e(o.rider.name)}</b><small>${['Your delivery partner', [o.rider.vehicle_category, o.rider.vehicle_make, o.rider.vehicle_model].filter(Boolean).join(' ')].filter(Boolean).map(e).join(' · ')}</small>${o.rider.vehicle_reg_no ? `<span class="plate">${e(o.rider.vehicle_reg_no)}</span>` : ''}</span>${o.status === 'PICKED_UP' ? `<a class="u-call" href="tel:${e(o.rider.phone)}" aria-label="Call your delivery partner">${I('phone')}</a>` : ''}</div></div>` : ''}
      ${o.status === 'DELIVERED' ? feedbackCard(o) : ''}
      ${dead ? '' : `<div class="u-box"><h3>${I('receipt')} Order status</h3>${tl}</div>`}
      ${ACTIVE.includes(o.status) && S.push !== 'on' ? PL.push.card('user') : ''}
      <details class="u-box u-items" ${dead ? 'open' : ''}><summary><span>${e(o.restaurant)} · ${o.items.reduce((a, i) => a + i.qty, 0)} item${o.items.reduce((a, i) => a + i.qty, 0) > 1 ? 's' : ''}</span>${I('chev')}</summary><div class="mt2">${o.items.map((i) => `<div class="kv"><span>${i.qty} × ${e(i.name)}</span><span>${rs(i.price_paise * i.qty)}</span></div>`).join('')}<div class="kv"><span class="mute">Item total</span><span>${rs(o.items_paise)}</span></div><div class="kv"><span class="mute">Delivery</span><span>${rs(o.delivery_paise)}</span></div>${o.surge_paise ? `<div class="kv"><span class="mute">Surge</span><span>${rs(o.surge_paise)}</span></div>` : ''}${o.tax_paise ? `<div class="kv"><span class="mute">Taxes</span><span>${rs(o.tax_paise)}</span></div>` : ''}<div class="kv" style="font-weight:800;border-top:1px solid var(--u-line);margin-top:6px;padding-top:10px"><span>Total paid</span><span>${rs(o.total_paise)}</span></div>
        <div class="small mute mt2">Deliver to: ${e(o.dest_text)}${o.instructions ? `<br>Note: ${e(o.instructions)}` : ''}</div>${o.refund ? `<div class="mt2">Refund ${PL.chip(o.refund)}</div>` : ''}<div class="small mute mt2">Order ${PL.code(o.order_code)}</div></div></details>`;
  }

  // refresh: one request at a time; the screen is repainted in place (no page reload)
  PL.actions['trk-refresh'] = async (el) => { if (S.trkBusy) return; S.trkBusy = true; el.disabled = true; el.classList.add('spin');
    try { await PL.rerender(); } finally { S.trkBusy = false; const b = PL.$('[data-act="trk-refresh"]'); if (b) { b.disabled = false; b.classList.remove('spin'); } } };
  PL.actions['chat-open'] = (el) => PL.chat.open(`/api/customer/orders/${el.dataset.code}/messages`, 'Your delivery partner', 'Only you and the partner delivering this order can see these messages.');
  PL.forms['refund-upi'] = async (f) => { const v = PL.form(f); const r = await PL.run(() => PL.post(`/api/customer/orders/${f.dataset.code}/refund-upi`, { upi_id: v.upi_id.trim(), upi_name: v.upi_name.trim() || undefined }), 'Refund request sent. We’ll notify you when it’s paid.'); if (r) PL.rerender(); };

  // ---------- account ----------
  // ---------- Install Pakka Local (home-screen app) ----------
  // Chrome/Edge on Android and desktop: the browser's real install prompt (beforeinstallprompt). iPhone Safari and other
  // browsers have no prompt, so we show the exact manual steps instead of a button that does nothing.
  document.addEventListener('pl-installable', () => document.querySelectorAll('.u-install').forEach((c) => { c.outerHTML = installCard(c.dataset.where); }));
  window.addEventListener('appinstalled', () => { document.querySelectorAll('.u-install').forEach((c) => c.remove()); });
  // Customers order only from the installed Pakka Local app. In a browser tab they can browse and fill the cart; the bar below
  // stays on every page (no close button) and the order button opens the install steps instead of payment.
  const inApp = () => PL.isStandalone();
  // Install is always the browser's own one-tap install: no steps, no "how to". The Install button is shown only while the
  // browser offers that (PL.canInstall). If the app is already on the phone, the bar just says so.
  // ONE install action for both Install buttons (top right of Home and the bar at the bottom):
  //  - the browser offers its one-tap install -> it opens at once (the browser's own "Install" box);
  //  - Instagram / WhatsApp / Facebook in-app browser on Android -> the page opens in Chrome;
  //  - the browser is not ready yet (Chrome offers install only after a tap and ~30 s on a first visit) -> a small sheet
  //    waits and turns into a single Install button the moment it is possible; if the app is on the phone, it says so.
  const inAppBrowser = () => /\bwv\b|FBAN|FBAV|Instagram|WhatsApp|Line\/|Snapchat|LinkedInApp|GSA\//i.test(navigator.userAgent);
  const relatedInstalled = async () => { try { return (await navigator.getInstalledRelatedApps?.())?.length > 0; } catch { return false; } };
  PL.actions['install-top'] = async () => {
    if (PL.canInstall()) return PL.actions['install-now']();
    if (/android/i.test(navigator.userAgent) && inAppBrowser()) { location.href = `intent://${location.host}${location.pathname}${location.hash}#Intent;scheme=https;package=com.android.chrome;end`; return; }
    if (await relatedInstalled()) { S.appOnPhone = true; syncBar(); return PL.modal(`<div class="cf u-gate"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="64" height="64" style="border-radius:16px"></span><h3>Pakka Local is already installed</h3><p class="small mute">It is on this phone’s home screen.</p></div><button class="btn block mt" data-act="close-modal">OK</button>`); }
    PL.modal(`<div class="cf u-gate u-iwait"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="64" height="64" style="border-radius:16px"></span><h3>Install Pakka Local</h3><p class="small mute" id="u-iwait-t">Getting the app ready…</p></div><button class="btn block lg mt busy" id="u-iwait-b" data-act="install-now" disabled>${I('plus')} Install</button>`);
    const ready = () => { const b = document.getElementById('u-iwait-b'); if (!b) return; b.disabled = false; b.classList.remove('busy'); const t = document.getElementById('u-iwait-t'); if (t) t.textContent = 'Free · one tap · live order alerts'; };
    if (PL.installEvt) return ready();
    document.addEventListener('pl-installable', ready, { once: true });
    // still nothing after 40 s: the app is almost certainly on the phone already (Chrome never offers to install it twice)
    setTimeout(() => { if (PL.installEvt || !document.getElementById('u-iwait-b')) return; const t = document.getElementById('u-iwait-t'), b = document.getElementById('u-iwait-b');
      if (t) t.textContent = 'Pakka Local looks already installed on this phone. Open it from your home screen.'; if (b) { b.disabled = false; b.classList.remove('busy'); b.dataset.act = 'close-modal'; b.textContent = 'OK'; } }, 40000); };
  // the browser's install box opens straight from the tap (it needs the tap itself); then any open sheet closes
  PL.actions['install-now'] = async () => { const p = PL.install(); if (document.querySelector('.ov')) PL.closeModalAsync(); await p; syncBar(); };
  PL.actions['install-gate'] = () => PL.actions['install-top']();
  // Installed on this phone (the browser said so after the install, or Chrome lists the app) -> every Install button goes away.
  // If the app is removed later, Chrome offers the install again and the buttons come back.
  const hasApp = () => inApp() || (!PL.installEvt && (S.appOnPhone || PL.isInstalled()));
  const barHtml = () => `<img src="/assets/icon-192.png" alt=""><span class="txt"><b>Install Pakka Local to order</b><small>Free · one tap · live order alerts</small></span><button class="btn sm" data-act="install-top">Install</button>`;
  // everyone in a browser tab, signed in or not, until the app is installed
  const syncBar = () => { let b = document.getElementById('u-installbar'); const need = !hasApp();
    document.body.classList.toggle('has-ibar', need); document.body.classList.toggle('pl-has-app', hasApp());
    if (!need) { b?.remove(); document.querySelectorAll('.u-install').forEach((c) => c.remove()); return; }
    if (!b) { b = document.createElement('div'); b.id = 'u-installbar'; b.className = 'u-ibar'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Install the app'); document.body.append(b); }
    const h = barHtml(); if (b.dataset.h !== h) { b.innerHTML = h; b.dataset.h = h; } };
  document.addEventListener('pl-installable', syncBar); window.addEventListener('appinstalled', () => { S.appOnPhone = true; syncBar(); setTimeout(syncBar, 300); });
  setInterval(syncBar, 1500); setTimeout(syncBar, 300);
  if (!inApp()) relatedInstalled().then((y) => { if (y) { S.appOnPhone = true; syncBar(); } });
  function installCard(where = 'account') {
    if (hasApp()) return '';
    return `<div class="u-install" data-where="${where}"><div class="row1"><span class="ic"><img src="/assets/icon-192.png" alt=""></span><span class="txt"><b>Install the Pakka Local app</b><small>One tap. Opens from your home screen, full screen, with order alerts.</small></span></div><div class="row2"><button class="btn sm" data-act="install-go">${I('plus')} Install app</button></div></div>`;
  }
  PL.actions['install-go'] = () => PL.actions['install-top']();
  PL.actions['install-later'] = (el) => { try { sessionStorage.setItem('pl.install.later', '1'); } catch {} el.closest('.u-install')?.remove(); };
  // (notifications are switched on automatically on the first tap: see shared/push.js)

  // ---------- Help & support: assistant (answers from the customer's own orders) + tickets with the Pakka Local team ----------
  const ST = { open: ['Waiting for the team', 'o'], answered: ['Team replied', 'g'], closed: ['Closed', ''] };
  const bubble = (from, body, extra = '') => `<div class="u-bub ${from}">${from === 'bot' ? `<span class="who">${I('chat')}</span>` : ''}<div class="b">${e(body).replace(/\n/g, '<br>')}${extra}</div></div>`;
  const botActs = (acts = []) => acts.length ? `<div class="u-bacts">${acts.map((a) => a.path && /^(mailto|tel):/.test(a.path) ? `<a class="btn-link" href="${e(a.path)}">${e(a.label)}</a>` : a.path ? `<button data-act="go" data-path="${e(a.path)}">${e(a.label)}</button>`
    : a.reorder ? `<button class="team" data-act="reorder" data-code="${e(a.reorder)}" data-rid="${e(a.rid)}">${I('refresh')} ${e(a.label)}</button>` : a.install ? `<button data-act="pl-install">${I('plus')} ${e(a.label)}</button>` : a.team ? `<button class="team" data-act="hb-team">${I('chat')} ${e(a.label)}</button>` : `<button data-act="hb-ask" data-q="${e(a.ask)}">${e(a.label)}</button>`).join('')}</div>` : '';
  // a live card for an order in progress: where it is, the expected time, Track
  const hbTrack = (t) => { if (!t) return ''; const k = { PLACED: 0, ACCEPTED: 1, PREPARING: 1, READY: 1, PICKED_UP: 2 }[t.status] ?? 0, st = ['Placed', 'Cooking', 'On the way', 'Delivered'];
    const at = t.eta_at ? new Date(t.eta_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
    return `<button class="u-htrack" data-act="go" data-path="/orders/${e(t.code)}"><span class="tp"><b>${e(t.restaurant)}</b><span class="${t.late ? 'late' : ''}">${t.late ? 'Running late' : at ? `Arrives ~${e(at)}` : ''}</span></span>
      <span class="st">${st.map((s, i) => `<i class="${i < k ? 'done' : i === k ? 'cur' : ''}"></i>`).join('')}</span><span class="lb">${st.map((s, i) => `<small class="${i === k ? 'cur' : ''}">${s}</small>`).join('')}</span><span class="go">${I('bike')} Track live ${I('chev')}</span></button>`; };
  // dish cards under an answer: photo, veg mark, kitchen, price and ADD (the same cart as the menus)
  // a photo is never shown twice in one row: a repeated stand-in photo becomes a plain tile
  const hbDishes = (list) => { if (!list?.length) return ''; const used = new Set(); return `<div class="u-hdishes">${list.map((d) => { let src = d.img ? pubImg(d.img) : d.no_photo ? '' : dishPic(d.name); if (src && used.has(src)) src = ''; if (src) used.add(src); const i = { id: d.id, name: d.name, price_paise: d.price, diet: d.diet, image_path: d.img }, x = { id: d.rid, name: d.rest };
    return `<div class="u-hdish"><span class="im">${src ? img(src, '', d.name) : I('chat')}${!d.img && src ? '<i>Representative image</i>' : ''}</span><span class="nm">${dietMark(d.diet)}<b>${e(d.name)}</b></span><small>${e(d.rest)}</small><span class="ft"><b>${rs(d.price)}</b>${d.open ? addCtl(i, x) : '<span class="cl">Closed now</span>'}</span></div>`; }).join('')}</div>`; };
  const hbCart = () => (cartCount() ? `<button class="u-hcart" data-act="go" data-path="/cart"><span><b>${cartCount()} item${cartCount() > 1 ? 's' : ''} · ${rs(cartTotal())}</b><small>from ${e(S.cart.rname)}</small></span><span>View cart ${I('chev')}</span></button>` : '');
  const feedback = `<div class="u-fb"><span>Did this solve it?</span><button data-act="hb-ok">${I('check')} Solved</button><button data-act="hb-no">Not solved</button></div>`;
  // official Instagram page (link opens Instagram; no tracking parameters)
  const IG_URL = 'https://www.instagram.com/pakkalocalfooddelivery/';
  const igIcon = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="#fff" stroke="none"/></svg>';
  const igCard = () => `<a class="u-ig" href="${IG_URL}" target="_blank" rel="noopener noreferrer"><span class="ig">${igIcon}</span><span class="tx"><b>Follow us on Instagram</b><small>@pakkalocalfooddelivery · offers, new kitchens and food drops first</small></span><span class="fb">Follow</span></a>`;
  // customer support e-mail (Hostinger business mailbox)
  const CARE = 'care@pakkalocal.online';
  const mailIcon = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg>';
  const mailCard = () => `<a class="u-ig u-mail" href="mailto:${CARE}?subject=${encodeURIComponent('Pakka Local support')}"><span class="ig">${mailIcon}</span><span class="tx"><b>Email customer support</b><small>${CARE} · we reply as soon as we can</small></span><span class="fb">Email</span></a>`;
  async function support() {
    const qs = new URLSearchParams(location.hash.split('?')[1] || ''); if (qs.get('order')) S.hbOrder = qs.get('order');
    const [{ tickets }, { orders: recentO }] = await Promise.all([PL.api('/api/customer/support/tickets'), PL.api('/api/customer/orders').catch(() => ({ orders: [] }))]);
    const helpO = recentO.filter((o) => !['EXPIRED', 'PAYMENT_PENDING'].includes(o.status)).slice(0, 3);
    // first message: the assistant greets with the order in progress (time, track) or the usual questions
    if (!S.hb) { const g = await PL.post('/api/customer/support/assistant', { q: '__start__' }).catch(() => ({ reply: 'Hi! Ask me anything about your orders.', actions: [] }));
      S.hb = [{ from: 'bot', body: g.reply, acts: g.actions, track: g.track }]; }
    return `<div class="u-pg u-help">${helpO.length ? `<div class="u-sec" style="margin-top:2px"><h2>Get help with an order<small>See where it is, payment, or report a problem</small></h2></div>${helpO.map((o) => `<button class="u-ihopt" data-act="go" data-path="/help/${e(o.order_code)}"><span class="ic">${I('receipt')}</span><span><b>${e(o.restaurant)}</b><small>${rs(o.total_paise)} · ${PL.dt(o.created_at)}</small></span>${I('chev')}</button>`).join('')}` : ''}${mailCard()}
      <div class="u-hbox"><div class="hd"><span class="av">${I('chat')}</span><span><b>Help assistant</b><small>Instant answers from your orders</small></span></div>
        <div class="log" id="hb-log">${S.hb.map((m, k) => bubble(m.from, m.body, m.from === 'bot' ? (m.ai ? '<small class="u-ai">AI answer · it can make mistakes. Don’t share OTPs or card details.</small>' : '') + hbTrack(m.track) + botActs(m.acts) + (m.fb && k === S.hb.length - 1 && !S.hbBusy ? feedback : '') : '') + (m.from === 'bot' ? hbDishes(m.dishes) : '')).join('')}${S.hb.some((m) => m.dishes?.length) ? hbCart() : ''}${S.hbBusy ? `<div class="u-bub bot"><span class="who">${I('chat')}</span><div class="b typing"><i></i><i></i><i></i></div></div>` : ''}</div>
        <form data-form="hb-ask" class="u-hform"><input name="q" placeholder="Type your question…" autocomplete="off" maxlength="300" aria-label="Your question"><button class="btn" type="submit" aria-label="Send">${I('chev')}</button></form></div>
      <div class="u-sec"><h2>Your tickets<small>Chats with the Pakka Local team</small></h2></div>
      ${tickets.length ? `<div class="u-tickets">${tickets.map((t) => `<button class="u-tk" data-act="go" data-path="/support/${e(t.code)}"><span class="tkt"><b>${e(t.code)}</b><span class="u-tag ${ST[t.status][1]}">${ST[t.status][0]}</span></span>
          <span class="tp">${e(t.topic)}${t.order_code ? ` · ${e(t.order_code)}` : ''}</span><span class="ls">${e(t.last || '')}</span>${t.unread ? `<span class="nb">${t.unread} new</span>` : ''}</button>`).join('')}</div>`
        : `<div class="u-empty slim">${I('chat')}<span>No tickets yet. Ask the assistant first; if it can’t solve it, it will connect you to our team.</span></div>`}
      ${igCard()}</div>`; }
  PL.forms['hb-ask'] = async (f) => { const q = PL.form(f).q.trim(); if (!q) return; f.reset(); await hbAsk(q); };
  PL.actions['hb-ask'] = (el) => hbAsk(el.dataset.q);
  async function hbAsk(q) { S.hb.push({ from: 'me', body: q }); S.hbBusy = true; PL.rerender();
    try { const history = S.hb.slice(0, -1).filter((m) => m.from === 'me' || m.from === 'bot').slice(-6).map((m) => ({ from: m.from, body: String(m.body || '').slice(0, 500) }));
      const a = await PL.post('/api/customer/support/assistant', { q, history }); await new Promise((r) => setTimeout(r, 450)); S.hb.push({ from: 'bot', body: a.reply, acts: a.actions, fb: !a.safety, ai: !!a.ai, dishes: a.dishes, track: a.track, log: a.log_id }); if (a.handoff) S.hbTopic = a.handoff; }
    catch (x) { S.hb.push({ from: 'bot', body: 'Sorry, I could not answer just now. Please try again in a moment.', fb: true }); }
    S.hbBusy = false; PL.rerender(); }
  const hbFb = (solved) => { const id = S.hb.at(-1)?.log; if (id) PL.post('/api/customer/support/assistant/feedback', { id, solved }).catch(() => {}); };
  PL.actions['hb-ok'] = () => { hbFb(true); S.hb.at(-1).fb = false; S.hb.push({ from: 'bot', body: 'Great! Anything else I can help with?' }); PL.rerender(); };
  PL.actions['hb-no'] = async () => { hbFb(false); S.hb.at(-1).fb = false; S.hb.push({ from: 'me', body: 'That didn’t solve it' }); S.hbBusy = true; PL.rerender();
    try { const a = await PL.post('/api/customer/support/assistant/unresolved', {}); await new Promise((r) => setTimeout(r, 400));
      if (a.pass) { S.hbPass = a.pass; if (a.order_code) S.hbOrder = a.order_code; if (a.topic) S.hbTopic = a.topic; }
      S.hb.push({ from: 'bot', body: a.reply, acts: [...(a.actions || []), ...(a.pass ? [{ label: 'Contact the Pakka Local team', team: true }] : [])] }); }
    catch { S.hb.push({ from: 'bot', body: 'Sorry, something went wrong. Please try again.' }); }
    S.hbBusy = false; PL.rerender(); };
  PL.actions['hb-team'] = () => (S.hbPass ? PL.go('/support/new') : PL.toast('Ask the assistant first. If it can’t solve it, tap “Not solved”.', 'info'));
  async function supportNew() {
    if (!S.hbPass) { setTimeout(() => PL.go('/support', true), 0); return '<div class="u-pg"></div>'; }
    const [{ topics }, { orders: allOrders }] = await Promise.all([PL.api('/api/customer/support/topics'), PL.api('/api/customer/orders').catch(() => ({ orders: [] }))]);
    const pre = S.hbOrder || '', done = ['DELIVERED', 'REJECTED', 'CANCELLED', 'PAYMENT_FAILED', 'EXPIRED'];
    const orders = allOrders.filter((o) => done.includes(o.status) || o.order_code === pre);
    const last = (S.hb || []).filter((m) => m.from === 'me' && m.body !== 'That didn’t solve it').map((m) => m.body).slice(-1)[0] || '';
    return `<div class="u-pg"><div class="u-box"><h3>${I('chat')} Contact the Pakka Local team</h3><p class="small mute">You’ll get a ticket ID. Our team replies here, and you get a notification.</p>
      <form data-form="tk-new" class="mt2"><label>What is it about?</label><div class="u-topics">${topics.map((t, i) => `<label class="u-topic"><input type="radio" name="topic" value="${e(t)}" ${(S.hbTopic || (pre ? 'Order issue' : topics[0])) === t ? 'checked' : ''}><span>${e(t)}</span></label>`).join('')}</div>
        ${orders.length ? `<label>Which order? (optional)</label><select name="order_code"><option value="">Not about a specific order</option>${orders.slice(0, 10).map((o) => `<option value="${e(o.order_code)}" ${o.order_code === pre ? 'selected' : ''}>${e(o.order_code)} · ${e(o.restaurant)} · ${rs(o.total_paise)}</option>`).join('')}</select>` : ''}
        <label>Your message</label><textarea name="message" rows="5" maxlength="1000" required placeholder="Tell us what happened">${e(last)}</textarea>
        <button class="btn block lg mt" type="submit">Send to the team</button></form></div></div>`; }
  PL.forms['tk-new'] = async (f) => { const v = PL.form(f); const r = await PL.run(() => PL.post('/api/customer/support/tickets', { topic: v.topic, order_code: v.order_code || undefined, message: v.message, pass: S.hbPass }));
    if (!r) return; S.hbTopic = null; S.hbOrder = null; S.hbPass = null; S.hb = null; PL.toast(`Ticket ${r.ticket.code} created. Our team will reply here.`, 'ok'); PL.go(`/support/${r.ticket.code}`, true); };
  // ---------- "Get help" on one order: the order's live facts first, then a short report (problem → items & photo → send) ----------
  const IH_GROUPS = { items: [['missing', 'An item is missing'], ['wrong', 'I got a wrong item']], quality: [['cold', 'Food was cold'], ['spilled', 'Spilled or leaked'], ['quality', 'Bad taste or quality'], ['quantity', 'Less quantity than expected']],
    payment: [['payment', 'Payment or refund problem']], late: [['late', 'Delivered very late']] };
  const IH_ITEM = ['missing', 'wrong', 'cold', 'spilled', 'quality', 'quantity'];
  async function orderHelpView({ code }) {
    const h = await PL.api('/api/customer/support/order/' + encodeURIComponent(code)); const o = h.order;
    if (!S.ih || S.ih.code !== o.code) S.ih = { code: o.code, open: false, ans: null };
    const ih = S.ih, pay = h.payment, rf = h.refund;
    const top = h.in_progress
      ? `<div class="u-ihtop"><span><span class="lb">${e(o.status_text)}</span><br>${h.trip?.km != null ? `Your delivery partner is about ${h.trip.km} km away` : e(o.restaurant)}</span>${h.late_min ? `<b class="late">${h.late_min > 90 ? 'Running late' : `${h.late_min} min late`}</b>` : h.eta_min != null ? `<b>~${Math.max(1, h.eta_min)} min</b>` : ''}</div>`
      : `<div class="u-ihtop ${o.status === 'DELIVERED' ? 'ok' : ''}"><span><span class="lb">${e(o.status_text)}</span><br>${e(o.restaurant)} · ${rs(o.total_paise)}</span>${o.delivered_at ? `<small>${PL.time(o.delivered_at)}</small>` : ''}</div>`;
    const payCard = pay ? `<div class="u-ihcard"><span class="lb">Payment</span><br>${pay.status === 'SUCCESS' ? `${I('check')} ${rs(pay.amount_paise)} received ${PL.dt(pay.at)}` : pay.status === 'PENDING' ? 'Waiting for the payment to complete' : 'Payment not received, so the order was not placed. If money left your account, the bank returns it in 5–7 working days.'}
      ${rf ? `<br><span class="lb">Refund</span><br>${rs(rf.amount_paise)} · ${rf.status === 'REFUND_COMPLETED' ? 'sent back to your payment method' : rf.status === 'REFUND_FAILED' ? 'could not be sent; our team is on it' : 'started; it reaches your payment method in 5–7 working days'}` : ''}</div>` : '';
    const tk = h.open_ticket ? `<button class="u-ihcard u-ihtk" data-act="go" data-path="/support/${e(h.open_ticket.code)}"><span><span class="lb">You reported a problem</span><br>Ticket <b>${e(h.open_ticket.code)}</b> · ${h.open_ticket.status === 'answered' ? 'the team replied' : 'with our team'}</span>${I('chev')}</button>` : '';
    const opt = (k, ic, label, ok, why) => `<button class="u-ihopt ${ok ? '' : 'off'}" data-act="ih-opt" data-k="${k}" ${ok ? '' : 'aria-disabled="true"'}><span class="ic">${ic}</span><span><b>${label}</b>${ok ? '' : `<small>${why}</small>`}</span>${I('chev')}</button>`;
    const notYet = h.in_progress ? 'You can report this once it’s delivered' : 'Too long ago to report here: ask the assistant';
    const ans = ih.ans === 'late' ? `<div class="u-ihans">${h.in_progress ? `${h.late_min ? `Sorry, it’s running ${h.late_min > 90 ? '' : `about ${h.late_min} min `}late.` : h.eta_min != null ? `It should reach you in about ${Math.max(1, h.eta_min)} min.` : 'It’s on its way.'} Follow it live on the map, or message your delivery partner from the order page.<div class="row mt2" style="gap:8px"><button class="btn sm" data-act="go" data-path="/orders/${e(o.code)}">Track live</button></div>`
        : h.can.late ? `It was delivered ${o.delivered_at ? PL.time(o.delivered_at) : ''}. If it came very late, tell our team.<div class="mt2"><button class="btn sm" data-act="ih-start" data-k="late">Report a late delivery</button></div>` : 'This order is not in progress.'}</div>`
      : ih.ans === 'payment' ? `<div class="u-ihans">${pay?.status === 'SUCCESS' ? `We received ${rs(pay.amount_paise)} for this order.` : 'We did not receive a payment for this order.'}${rf ? ` A refund of ${rs(rf.amount_paise)} is ${rf.status === 'REFUND_COMPLETED' ? 'complete' : 'on its way'}.` : ''} Charged twice, or the amount looks wrong?<div class="mt2"><button class="btn sm" data-act="ih-start" data-k="payment">Report a payment problem</button></div></div>` : '';
    return `<div class="u-pg u-ih">${top}${tk}${payCard}
      <div class="lb mt">Something wrong?</div>
      ${opt('late', I('clock'), 'It’s late', true)}${ih.ans === 'late' ? ans : ''}
      ${opt('items', I('receipt'), 'Item missing or wrong', h.can.items, notYet)}
      ${opt('quality', I('alert'), 'Food quality, cold or spilled', h.can.items, notYet)}
      ${opt('payment', '₹', 'Payment or refund', true)}${ih.ans === 'payment' ? ans : ''}
      ${opt('other', I('chat'), 'Something else: ask the assistant', true)}
      <p class="small mute mt2" style="text-align:center">Problems you report go to the Pakka Local team with your order details. They reply in your ticket and you get a notification.</p>
      ${ih.open ? ihSheet(h) : ''}</div>`;
  }
  function ihSheet(h) {
    const ih = S.ih, item = IH_ITEM.includes(ih.prob), steps = 3, opts = IH_GROUPS[ih.group] || [];
    const bar = `<div class="u-ihsteps">${[1, 2, 3].map((n) => `<i class="${n <= ih.step ? 'on' : ''}"></i>`).join('')}</div><div class="small mute">Step ${ih.step} of ${steps}</div>`;
    let body;
    if (ih.step === 1) body = `<h3>What went wrong?</h3>${opts.map(([k, l]) => `<button class="u-ihpick ${ih.prob === k ? 'on' : ''}" data-act="ih-prob" data-k="${k}"><span class="rd"></span>${l}</button>`).join('')}
      <button class="btn block lg mt" data-act="ih-next" ${ih.prob ? '' : 'disabled'}>Next</button>`;
    else if (ih.step === 2) body = `<h3>${item ? 'Which items had the problem?' : 'Tell us a little more'}</h3>
      ${item ? `<div class="u-ihitems">${h.items.map((i) => `<button class="u-ihit ${ih.items?.includes(i.id) ? 'on' : ''}" data-act="ih-item" data-id="${i.id}"><span class="cb">${ih.items?.includes(i.id) ? I('check') : ''}</span>${i.qty}× ${e(i.name)}</button>`).join('')}</div>` : ''}
      <textarea data-ihnote rows="2" maxlength="500" placeholder="${ih.prob === 'payment' ? 'For example: charged twice, UPI reference…' : 'Anything else we should know? (optional)'}">${e(ih.note || '')}</textarea>
      <label class="u-ihphoto">${ih.photo ? `<img src="${ih.photo.startsWith('data:') ? ih.photo : 'data:image/jpeg;base64,' + ih.photo}" alt="Your photo"><span>Photo added · tap to change</span>` : `${I('plus')}<span>Add a photo${item ? ' — helps us sort it faster' : ' (optional)'}</span>`}<input type="file" accept="image/*" data-ihphoto hidden></label>
      <div class="row mt" style="gap:8px"><button class="btn ghost" data-act="ih-back">Back</button><button class="btn lg" style="flex:1" data-act="ih-next" ${item && !ih.items?.length ? 'disabled' : ''}>Next: check and send</button></div>`;
    else { const label = Object.values(IH_GROUPS).flat().find(([k]) => k === ih.prob)?.[1] || '', its = h.items.filter((i) => ih.items?.includes(i.id));
      body = `<h3>Check and send</h3><div class="u-ihcard"><b>${e(label)}</b>${its.length ? `<br>${its.map((i) => `${i.qty}× ${e(i.name)}`).join(', ')}` : ''}${ih.note ? `<br><span class="mute">“${e(ih.note)}”</span>` : ''}${ih.photo ? '<br>Photo attached' : ''}<br><span class="small mute">Order ${e(h.order.code)} · ${e(h.order.restaurant)}</span></div>
      <p class="small mute">Our team checks it with the restaurant and replies in your ticket. Refunds, if any, are decided by the team.</p>
      <div class="row mt" style="gap:8px"><button class="btn ghost" data-act="ih-back">Back</button><button class="btn lg" style="flex:1" data-act="ih-send" ${ih.busy ? 'disabled' : ''}>${ih.busy ? 'Sending…' : 'Send to the team'}</button></div>`; }
    return `<div class="u-ihdim" data-act="ih-close"></div><div class="u-ihsheet" role="dialog" aria-label="Report a problem"><button class="u-ihx" data-act="ih-close" aria-label="Close">${I('x')}</button>${bar}${body}</div>`;
  }
  PL.actions['ih-opt'] = (el) => { const k = el.dataset.k, ih = S.ih; if (el.getAttribute('aria-disabled')) return PL.toast(el.querySelector('small')?.textContent || 'Not available for this order', 'info');
    if (k === 'other') return PL.go(`/support?order=${encodeURIComponent(ih.code)}`);
    if (k === 'late' || k === 'payment') { ih.ans = ih.ans === k ? null : k; return PL.rerender(); }
    Object.assign(ih, { open: true, group: k, prob: k === 'items' ? null : null, step: 1, items: [], note: '', photo: null }); PL.rerender(); };
  PL.actions['ih-start'] = (el) => { const k = el.dataset.k; Object.assign(S.ih, { open: true, group: k, prob: k, step: 2, items: [], note: '', photo: null }); PL.rerender(); };
  PL.actions['ih-close'] = () => { S.ih.open = false; PL.rerender(); };
  PL.actions['ih-prob'] = (el) => { S.ih.prob = el.dataset.k; PL.rerender(); };
  PL.actions['ih-item'] = (el) => { const id = Number(el.dataset.id), a = S.ih.items || (S.ih.items = []); a.includes(id) ? a.splice(a.indexOf(id), 1) : a.push(id); PL.rerender(); };
  PL.actions['ih-next'] = () => { S.ih.step = Math.min(3, S.ih.step + 1); PL.rerender(); };
  PL.actions['ih-back'] = () => { const ih = S.ih; ih.step = ih.step === 2 && ['payment', 'late'].includes(ih.group) ? (ih.open = false, 2) : Math.max(1, ih.step - 1); PL.rerender(); };
  PL.actions['ih-send'] = async () => { const ih = S.ih; if (ih.busy) return; ih.busy = true; PL.rerender();
    const r = await PL.run(() => PL.post('/api/customer/support/issue', { order_code: ih.code, problem: ih.prob, items: IH_ITEM.includes(ih.prob) ? ih.items : [], note: ih.note || '', photo: ih.photo || undefined }));
    ih.busy = false; if (!r) return PL.rerender();
    S.ih = null; PL.celebrate?.({ title: 'Sent to our team', sub: `Ticket ${r.ticket.code}. We’ll reply there and notify you.`, ms: 1800 }); PL.go(`/support/${r.ticket.code}`, true); };
  document.addEventListener('input', (ev) => { if (ev.target.matches?.('[data-ihnote]') && S.ih) S.ih.note = ev.target.value; });
  document.addEventListener('change', async (ev) => { const t = ev.target; if (!t.matches?.('[data-ihphoto]') || !S.ih) return;
    try { S.ih.photo = await PL.readFile(t.files[0], { max: 1400 }); PL.rerender(); } catch (x) { PL.toast(x.message, 'bad'); } });
  async function supportTicket({ code }) {
    const { ticket: t, messages } = await PL.api(`/api/customer/support/tickets/${encodeURIComponent(code)}`);
    return `<div class="u-pg u-help"><div class="u-tkhead"><div><b>${e(t.code)}</b><small>${e(t.topic)}${t.order_code ? ` · ${e(t.order_code)}` : ''} · opened ${PL.dt(t.created_at)}</small></div><span class="u-tag ${ST[t.status][1]}">${ST[t.status][0]}</span></div>
      <div class="u-hbox"><div class="log tall" id="tk-log">${messages.map((m) => bubble(m.from === 'customer' ? 'me' : 'team', m.body, `${m.photo ? `<img class="u-tkimg" alt="Photo" data-authimg="${e(m.photo)}">` : ''}<span class="tm">${m.from === 'admin' ? 'Pakka Local team · ' : ''}${PL.time(m.created_at)}</span>`)).join('')}
        ${t.status === 'open' ? `<div class="u-wait small mute">${I('clock')} Our team usually replies within a few hours.</div>` : ''}</div>
        <form data-form="tk-send" data-code="${e(t.code)}" class="u-hform"><input name="body" placeholder="${t.status === 'closed' ? 'Write to reopen this ticket…' : 'Type a message…'}" autocomplete="off" maxlength="1000" aria-label="Message"><button class="btn" type="submit" aria-label="Send">${I('chev')}</button></form></div></div>`; }
  PL.forms['tk-send'] = async (f) => { const body = PL.form(f).body.trim(); if (!body) return; const r = await PL.run(() => PL.post(`/api/customer/support/tickets/${encodeURIComponent(f.dataset.code)}/messages`, { body })); if (r) { f.reset(); PL.rerender(); } };

  // Account: profile, notifications, offers, install. (Orders live in the Orders tab; addresses are chosen in the cart.)
  async function account() { const [me, pf] = await Promise.all([PL.api('/api/customer/me'), PL.api('/api/customer/preferences')]); const u = me.user;
    if (!pf.promo_opt_in) PL.put('/api/customer/preferences', { promo_opt_in: true }).catch(() => {});      // offers are always on now (no switch)
    return `<div class="u-pg"><div class="u-prof"><div class="av">${e((u.name || 'P').trim().charAt(0).toUpperCase())}</div><div style="min-width:0"><h1>${e(u.name || 'Pakka Local customer')}</h1><small>${e(u.phone)}</small></div><button class="btn ghost sm" data-act="name-edit">Edit name</button></div>
      ${installCard()}
      <div class="u-menu"><button data-act="go" data-path="/support"><span class="ic">${I('chat')}</span><span><b>Help &amp; support</b><small>Ask the assistant or chat with the Pakka Local team</small></span><span class="chev">${I('chev')}</span></button>
        <button data-act="inbox"><span class="ic">${I('bell')}</span><span><b>Notifications</b><small>Order updates, offers and messages</small></span><span class="chev">${I('chev')}</span></button></div>
      ${mailCard()}${igCard()}
      ${PL.push.card('user')}
      <button class="btn ghost block mt" data-act="logout">${I('logout')} Sign out</button>
      <button class="u-delacc" data-act="acc-delete">Delete my account</button></div>`; }
  // Delete my account: what is wiped and what is kept, then the customer types DELETE (Google Play account-deletion rule)
  PL.actions['acc-delete'] = async () => { const c = await PL.run(() => PL.api('/api/customer/account/delete')); if (!c) return;
    if (c.blockers.length) return PL.modal(`<h3>Not yet</h3>${c.blockers.map((b) => `<p>${e(b.text)}</p>`).join('')}<button class="btn block mt" data-act="close-modal">OK</button>`);
    PL.modal(`<h3>Delete your account?</h3>
      <p class="small">This permanently deletes your Pakka Local account: your name, mobile number, saved addresses and delivery details, and the devices that get your notifications. You will be signed out.</p>
      <p class="small mute">Bills of past orders (amounts only, without your name, number or address) are kept as tax and accounting law requires. Signing in again later with the same number starts a new, empty account.</p>
      <form data-form="acc-delete"><label class="small">Why are you leaving? (optional)<select name="reason"><option value="">Choose…</option><option>I don’t use it any more</option><option>Delivery area doesn’t cover me</option><option>Prices or delivery charges</option><option>Problem with an order</option><option>Privacy</option><option>Other</option></select></label>
        <label class="small mt2">Type <b>DELETE</b> to confirm<input name="confirm" autocomplete="off" autocapitalize="characters" required></label>
        <button class="btn danger block mt" type="submit">Delete my account</button><button class="btn ghost block mt2" type="button" data-act="close-modal">Keep my account</button></form>`); };
  PL.forms['acc-delete'] = async (f) => { const d = PL.form(f); if (d.confirm.trim().toUpperCase() !== 'DELETE') return PL.toast('Type DELETE to confirm', 'bad');
    const r = await PL.run(() => PL.post('/api/customer/account/delete', { confirm: d.confirm, reason: d.reason })); if (!r) return;
    try { PL.track && PL.track.stop(); if (PL.push) await PL.push.disable(); } catch {}
    await PL.closeModalAsync(); PL.stopAll(); PL.clearSession(); PL.toast('Your account has been deleted'); PL.boot(); };
  PL.actions['name-edit'] = () => PL.modal(`<h3>Your name</h3><form data-form="name-change"><input name="name" maxlength="60" required autocomplete="name"><button class="btn block mt" type="submit">Save</button></form>`);
  PL.forms['name-change'] = async (f) => { const name = PL.form(f).name.trim(); const r = await PL.run(() => PL.post('/api/auth/name', { name }), 'Name saved'); if (!r) return;
    const s = PL.session(); if (s) { s.user = { ...s.user, ...r.user }; PL.setSession(s); } await PL.closeModalAsync(); PL.rerender(); };
  // order feedback after delivery: food stars (required) and delivery stars. Choices live in S.fb so a timed redraw keeps them.
  const fbStars = (code, k, v, label) => `<div class="u-stars" role="radiogroup" aria-label="${label}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="${n <= (v || 0) ? 'on' : ''}" data-act="fb" data-code="${e(code)}" data-k="${k}" data-v="${n}" role="radio" aria-checked="${n === v}" aria-label="${n} star${n > 1 ? 's' : ''}">${star}</button>`).join('')}</div>`;
  function feedbackCard(o) { const f = o.feedback;
    if (f) return `<div class="u-box"><h3>Your feedback</h3><div class="u-fbsum"><span>Food <b>★ ${f.stars}</b></span>${f.rider_stars ? `<span>Delivery <b>★ ${f.rider_stars}</b></span>` : ''}</div>
      ${[...f.food_tags, ...f.rider_tags].length ? `<div class="u-fbtags">${[...f.food_tags, ...f.rider_tags].map((t) => `<span class="on">${e(t)}</span>`).join('')}</div>` : ''}${f.comment ? `<p class="small" style="margin:8px 0 0">“${e(f.comment)}”</p>` : ''}
      <div class="u-note ok">${I('check')}<span>Thanks! Our team reads every feedback. If something went wrong, we may call you.</span></div></div>`;
    const tg = o.feedback_tags || { food: [], rider: [] }, c = o.order_code, d = (S.fb ||= {})[c] ||= {};
    return `<div class="u-box u-fb"><h3>How was your order?</h3><div class="small mute">Tap the stars. Helps us and the restaurant improve.</div>
      <div class="u-fbwho"><b>Food</b> · ${e(o.restaurant)}</div>${fbStars(c, 'stars', d.stars, 'Food rating')}
      ${tg.rider.length ? `<div class="u-fbsep"></div><div class="u-fbwho"><b>Delivery</b>${o.rider?.name ? ` · ${e(o.rider.name)}` : ''}</div>${fbStars(c, 'rider_stars', d.rider_stars, 'Delivery rating')}` : ''}
      
      <button class="btn block mt" data-act="fb-send" data-code="${e(c)}" ${d.stars ? '' : 'disabled'}>${d.stars ? 'Send feedback' : 'Tap the food stars to rate'}</button></div>`; }
  PL.actions.fb = (el) => { const d = (S.fb ||= {})[el.dataset.code] ||= {}; d[el.dataset.k] = Number(el.dataset.v);
    PL.rerender(); };
  PL.actions['fb-send'] = async (el) => { const c = el.dataset.code, d = S.fb?.[c]; if (!d?.stars) return;
    const r = await PL.run(() => PL.post(`/api/customer/orders/${c}/rating`, { stars: d.stars, ...(d.rider_stars && { rider_stars: d.rider_stars }) }), 'Thanks for your feedback');
    if (r) { delete S.fb[c]; PL.rerender(); } };
  PL.actions.goorder = (el) => { const m = /orders\/([A-Z0-9]+)/.exec(el.dataset.link); if (m) PL.go('/orders/' + m[1]); };

  PL.start({ portal: 'user', name: 'Pakka Local', home: '/home', loginView, guest: { routes: ['/home', '/search', '/r/:id'], prompt: guestPrompt },
    tabs: [{ path: '/home', label: 'Home', icon: 'home' }, { path: '/search', label: 'Search', icon: 'search' }, { path: '/orders', label: 'Orders', icon: 'orders' }, { path: '/me', label: 'Account', icon: 'avatar' }],
    onReady: () => { checkName(); const tick = async () => { if (document.hidden || !PL.session()) return; try { const { orders } = await PL.api('/api/customer/orders'); PL.badge('/orders', orders.filter((o) => ACTIVE.includes(o.status)).length); } catch {} }; tick(); const iv = setInterval(tick, 20000); PL.hooks.stop = [() => clearInterval(iv)]; },
    routes: { '/home': { title: 'Home', render: home, poll: 15000, after: homeAfter, skel: 'cards' }, '/search': { title: 'Search', render: search, after: () => { runSearch(); const i = PL.$('#s-q'); if (i && !S.sq) i.focus(); }, skel: 'list' },
      '/payreturn/:code': { title: 'Payment', render: payReturn, noNav: true, after: () => { if (S.prCode) prCheck(S.prCode); } },
      '/r/:id': { title: 'Menu', render: menu, poll: 15000, noNav: true, after: () => { filterMenu(); S.popId = null; focusDish(); }, skel: 'menu' }, '/cart': { title: 'Cart', render: cart, poll: 15000, noNav: true, after: () => { S.popId = null; }, skel: 'detail' }, '/pay/:code': { title: 'Payment', render: pay, noNav: true, skel: 'detail' },
      '/orders': { title: 'My orders', render: orders, poll: 10000 }, '/orders/:code': { title: 'Track order', render: track, poll: 5000, skel: 'detail', after: () => { PL.track.customerMount(); mountLottie(); } }, '/me': { title: 'Account', render: account }, '/addresses': { title: 'Delivery addresses', render: addresses }, '/places': { title: 'Find your place', render: placesView }, '/addresses/:id': { title: 'Delivery address', render: addressForm },
      '/support': { title: 'Help & support', render: support, after: () => { const l = PL.$('#hb-log'); if (l) l.scrollTop = l.scrollHeight; } }, '/support/new': { title: 'Contact the team', render: supportNew },
      '/help/:code': { title: 'Help with this order', render: orderHelpView },
      '/support/:code': { title: 'Support ticket', render: supportTicket, poll: 6000, after: () => { const l = PL.$('#tk-log'); if (l) l.scrollTop = l.scrollHeight; } } } });
})();
