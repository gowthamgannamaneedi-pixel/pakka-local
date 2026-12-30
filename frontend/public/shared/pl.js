/* Pakka Local shared kit. No secrets here; the API base comes from config.js. */
(function () {
  const PL = (window.PL = { actions: {}, forms: {}, state: {} });
  const API = (window.PL_CONFIG && window.PL_CONFIG.API_BASE) || '';
  PL.API = API;
  PL.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const e = PL.esc;
  PL.rs = (p) => { p = p || 0; return (p < 0 ? '-' : '') + '₹' + (Math.abs(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: Math.abs(p) % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
  PL.time = (i) => (i ? new Date(i).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');
  PL.dt = (i) => (i ? new Date(i).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  PL.$ = (s, r = document) => r.querySelector(s);

  const ICONS = { chat: 'M4 5h16v11H9l-5 4z M8 10h8 M8 13h5',
    card: 'M3 6h18v12H3zM3 10h18M7 15h4', bank: 'M3 9l9-5 9 5M5 10v7M9.7 10v7M14.3 10v7M19 10v7M3 20h18',
    home: 'M3 11l9-8 9 8M5 10v10h14V10', orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6', bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4', clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z', alert: 'M12 3l10 18H2zM12 10v5M12 18h.01',
    cart: 'M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01', menu: 'M4 6h16M4 12h16M4 18h10', wallet: 'M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7l12-3v3M16 14h2', bike: 'M5 18a3 3 0 100-6 3 3 0 000 6zM19 18a3 3 0 100-6 3 3 0 000 6zM12 18l-2-6h6l3 6M8 8h3',
    ticket: 'M3 9a3 3 0 010 6v3a1 1 0 001 1h16a1 1 0 001-1v-3a3 3 0 010-6V6a1 1 0 00-1-1H4a1 1 0 00-1 1zM14 5v2M14 11v2M14 17v2', tag: 'M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8zM7.5 7.5h.01',
    search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5', globe: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', shop: 'M4 9l1-5h14l1 5M4 9v11h16V9M4 9a3 3 0 006 0 3 3 0 006 0 3 3 0 004 0', pin: 'M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11zM12 12a2 2 0 100-4 2 2 0 000 4z',
    chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2', check: 'M5 12l5 5 9-10', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', mobile: 'M7 2.5h10a1.5 1.5 0 011.5 1.5v16a1.5 1.5 0 01-1.5 1.5H7A1.5 1.5 0 015.5 20V4A1.5 1.5 0 017 2.5zM10.5 18.5h3', lock: 'M5 11h14v10H5zM8 11V7a4 4 0 018 0v4', gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1l2-1.6-2-3.4-2.4 1a7 7 0 00-1.7-1L14.5 3h-4l-.4 3a7 7 0 00-1.7 1l-2.4-1-2 3.4 2 1.6a7 7 0 000 2l-2 1.6 2 3.4 2.4-1a7 7 0 001.7 1l.4 3h4l.4-3a7 7 0 001.7-1l2.4 1 2-3.4-2-1.6c.1-.3.1-.7.1-1z',
    sound: 'M4 9v6h4l5 4V5L8 9zM16 8a5 5 0 010 8', mute: 'M4 9v6h4l5 4V5L8 9zM17 9l4 6M21 9l-4 6', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', chev: 'M9 5l7 7-7 7', logout: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h11', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
    users: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 010 7.5M18 15c2.4.6 4 2.4 4 6', map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14', trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
    receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6M9 16h3', info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01', filter: 'M3 5h18M6 12h12M10 19h4', nav: 'M3 11l18-8-8 18-2-8z',
    refresh: 'M20 11a8 8 0 10-2.3 5.7M20 5v6h-6', chef: 'M7 14h10v6H7zM7 14a4 4 0 01-1-7.9A5 5 0 0116 5a4 4 0 011 9', box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', percent: 'M19 5L5 19M7 9a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z', phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z'
  };
  PL.icon = (n, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}><path d="${ICONS[n] || ''}"/></svg>`;

  // ---------- sessions: one independent slot per portal ----------
  PL.portal = null;
  const key = () => `pl.session.${PL.portal}`;
  // The sign-in is kept in localStorage AND in a same-site backup cookie (read only by this page, never used by the server for
  // sign-in), so a phone that clears or evicts site storage under low space does not sign a rider or kitchen out.
  const ck = () => `pl_s_${PL.portal}`;
  const ckGet = () => { try { const m = document.cookie.match(new RegExp('(?:^|; )' + ck() + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; } catch { return null; } };
  const ckSet = (v) => { try { document.cookie = `${ck()}=${v ? encodeURIComponent(v) : ''}; path=/; max-age=${v ? 90 * 864e2 : 0}; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`; } catch {} };
  PL.session = () => { let raw = null; try { raw = localStorage.getItem(key()); } catch {}
    if (!raw) { raw = ckGet(); if (raw) try { localStorage.setItem(key(), raw); } catch {} }
    try { return JSON.parse(raw); } catch { return null; } };
  // a new sign-in (new token) shows the "Install the app" sheet again
  PL.setSession = (s) => { const old = PL.session(); const v = JSON.stringify(s); try { localStorage.setItem(key(), v); } catch {} ckSet(v); if (!old || old.token !== s?.token) { try { sessionStorage.removeItem('pl.install.asked.' + PL.portal); } catch {} } };
  PL.clearSession = () => { try { localStorage.removeItem(key()); } catch {} ckSet(null); };
  // A 401 signs out only when the sign-in is really over: the same token is checked once more on /api/auth/me. A newer token
  // saved meanwhile (renewal), a network hiccup or a server restart never signs anyone out.
  const reallyEnded = async (s) => { if (PL.session()?.token !== s.token) return false;
    try { const r = await fetch(API + '/api/auth/me', { headers: { Authorization: 'Bearer ' + s.token } }); return r.status === 401 && PL.session()?.token === s.token; } catch { return false; } };

  // Weak internet: reading is given up after 30 s and tried once more by itself. Anything that changes something (an order, a
  // payment, a status) is never sent twice by itself; after 60 s the person is told to check first. Photo uploads get no limit.
  const SLOW_MSG = 'The internet is very slow right now. Please check whether it went through before trying again.';
  PL.api = async (path, opts = {}) => {
    const s = PL.session(), read = !opts.method || opts.method === 'GET', body = opts.body ? JSON.stringify(opts.body) : undefined;
    const limit = read ? 30_000 : (body?.length || 0) > 50_000 ? 0 : 60_000, ac = new AbortController(), kill = limit && setTimeout(() => ac.abort(), limit), done = PL.slow.begin();
    let res;
    try {
      res = await fetch(API + path, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', ...(s ? { Authorization: 'Bearer ' + s.token } : {}) }, body, signal: ac.signal });
      if (read) { const text = await res.text(); res.json = async () => JSON.parse(text); }      // the limit covers the whole answer, not only its start
    } catch {
      if (read && !opts.again && navigator.onLine) { await new Promise((r) => setTimeout(r, 1200)); return PL.api(path, { ...opts, again: true }); }
      throw new Error(ac.signal.aborted && !read ? SLOW_MSG : ac.signal.aborted ? 'The internet is too slow to load this. Please try again.' : 'No connection. Please check your internet.');
    } finally { clearTimeout(kill); done(); }
    const renew = res.headers.get('X-Renew-Token'); if (renew && s && PL.session()?.token === s.token) PL.setSession({ ...s, token: renew });
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    // the hosting's "Checking your browser" page (or any non-app page) is not a lost session: wait and try again once
    if (!isJson && !res.ok && !opts.retried && [403, 429, 502, 503, 504].includes(res.status)) { await new Promise((r) => setTimeout(r, 2500)); return PL.api(path, { ...opts, retried: true }); }
    const data = await res.json().catch(() => ({}));
    if (!isJson && !res.ok) throw Object.assign(new Error('The server is busy for a moment. Please try again in a few seconds.'), { status: res.status });
    if (res.status === 401 && s && !path.startsWith('/api/auth/') && !/^REAUTH/.test(data.code || '')) {   /* a wrong confirmation password is not a lost session */
      if (!(await reallyEnded(s))) { if (!opts.retried401 && PL.session()) return PL.api(path, { ...opts, retried401: true }); throw new Error('Could not load right now. Please try again.'); }
      PL.clearSession(); PL.stopAll(); PL.boot(); throw new Error(data.error || 'Your session has expired. Please sign in again.'); }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status, code: data.code, retryAfterSec: data.retryAfterSec, data });
    return data;
  };
  PL.post = (p, body) => PL.api(p, { method: 'POST', body: body || {} });
  PL.put = (p, body) => PL.api(p, { method: 'PUT', body });

  // ---------- toasts: stacked, typed (ok | bad | info), announced to screen readers, optional action ----------
  // PL.toast(msg)            success style
  // PL.toast(msg, true)      error style (kept for older calls)
  // PL.toast(msg, 'info', { title, path, label, ms })
  const toastBox = () => PL.$('#toasts') || (() => { const b = document.createElement('div'); b.id = 'toasts'; b.className = 'toasts'; b.setAttribute('aria-live', 'polite'); b.setAttribute('role', 'status'); document.body.append(b); return b; })();
  const TICON = { ok: 'check', bad: 'alert', info: 'bell' };
  PL.toast = (msg, kind, o = {}) => {
    const k = kind === true ? 'bad' : kind || 'ok', box = toastBox(), key = k + '|' + (o.title || '') + '|' + msg;
    [...box.children].forEach((x) => { if (x.dataset.k === key) x.remove(); });            // never stack the same message twice
    while (box.children.length >= 3) box.firstElementChild.remove();
    const t = document.createElement('div'); t.className = 'toast t-' + k; t.dataset.k = key; if (k === 'bad') t.setAttribute('role', 'alert');
    const ms = o.ms || (k === 'bad' ? 5200 : o.title ? 5200 : 3000); t.style.setProperty('--tms', ms + 'ms');
    t.innerHTML = `<i class="tp" aria-hidden="true"></i><span class="ti">${PL.icon(TICON[k] || 'check')}</span><span class="tx">${o.title ? `<b>${e(o.title)}</b>` : ''}<span>${e(msg)}</span></span>${o.path ? `<button class="ta" data-act="go" data-path="${e(o.path)}">${e(o.label || 'View')}</button>` : ''}<button class="tc" aria-label="Dismiss">${PL.icon('x')}</button>`;
    const out = () => { if (!t.isConnected || t.classList.contains('out')) return; t.classList.add('out'); setTimeout(() => t.remove(), 220); };
    t.querySelector('.tc').onclick = out; t.addEventListener('click', (ev) => { if (ev.target.closest('.ta')) out(); });
    box.append(t); setTimeout(out, ms); return t;
  };
  // run an action, toast on failure, only show success text when the backend says OK
  PL.run = async (fn, ok) => { try { const r = await fn(); if (ok) PL.toast(ok, 'ok'); return r; } catch (err) { PL.toast(err.message, true); return null; } };
  // Full-screen result animation (order placed, payment, delivery done). Call ONLY after the backend confirmed the result.
  PL.celebrate = ({ ok = true, title, sub = '', ms = 1900 } = {}) => new Promise((done) => {
    const d = document.createElement('div'); d.className = 'celebrate ' + (ok ? 'ok' : 'bad'); d.setAttribute('role', 'alert');
    d.innerHTML = `<div class="cb"><svg class="mark" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/>${ok ? '<path d="M15 27l7 7 15-16"/>' : '<path d="M18 18l16 16M34 18L18 34"/>'}</svg><h2>${e(title || (ok ? 'Done' : 'Something went wrong'))}</h2>${sub ? `<p>${e(sub)}</p>` : ''}</div>${ok ? '<i class="burst" aria-hidden="true">' + Array.from({ length: 12 }, (_, i) => `<b style="--a:${i * 30}deg"></b>`).join('') + '</i>' : ''}`;
    const close = () => { if (!d.isConnected) return; d.classList.add('out'); setTimeout(() => { d.remove(); done(); }, 240); };
    d.addEventListener('click', close); document.body.append(d); setTimeout(close, ms);
  });
  // button busy state for actions that are not forms (forms get it automatically)
  PL.busy = async (el, fn) => { if (!el || el.classList.contains('busy')) return; el.classList.add('busy'); el.disabled = true; try { return await fn(); } finally { if (el.isConnected) { el.classList.remove('busy'); el.disabled = false; } } };
  // skeleton placeholders shaped like the screen that is loading
  PL.skel = (kind = 'list') => {
    const line = (w, h = 12) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
    const row = () => `<div class="sk-row"><i class="sk sk-sq"></i><div class="grow">${line('62%', 14)}${line('38%')}</div>${line('48px', 14)}</div>`;
    const card = () => `<div><i class="sk sk-img"></i>${line('70%', 15)}${line('45%')}</div>`;
    if (kind === 'cards') return `<div class="sk-wrap">${line('46%', 22)}${line('100%', 46)}<div class="sk-grid">${card()}${card()}${card()}</div></div>`;
    if (kind === 'dash') return `<div class="sk-wrap"><div class="sk-tiles">${'<i class="sk sk-tile"></i>'.repeat(4)}</div><i class="sk" style="height:180px;border-radius:16px"></i>${row()}${row()}${row()}</div>`;
    if (kind === 'detail') return `<div class="sk-wrap"><i class="sk" style="height:132px;border-radius:18px"></i>${line('40%', 16)}${row()}${row()}<i class="sk" style="height:96px;border-radius:16px"></i></div>`;
    if (kind === 'menu') return `<div class="sk-wrap">${line('55%', 24)}${line('35%')}<i class="sk" style="height:56px;border-radius:14px"></i>${'<div class="sk-dish"><div class="grow">' + line('60%', 15) + line('25%') + line('85%') + '</div><i class="sk sk-ph"></i></div>'.repeat(3)}</div>`;
    return `<div class="sk-wrap">${row()}${row()}${row()}${row()}</div>`;
  };
  // Clipboard API first; older Android browsers fall back to a hidden textarea; if both fail, show the text to copy by hand.
  PL.copy = async (t) => { try { await navigator.clipboard.writeText(t); return PL.toast('Copied'); } catch {}
    try { const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:-100px;opacity:0'; document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); if (ok) return PL.toast('Copied'); } catch {}
    PL.modal(`<h3>Copy this</h3><p class="small mute">Press and hold the text, then choose Copy.</p><textarea readonly style="min-height:90px">${e(t)}</textarea><button class="btn block mt" data-act="close-modal">Done</button>`); };
  PL.code = (c) => `<span class="code">${e(c)}</span><button class="copy" data-act="copy" data-v="${e(c)}">Copy</button>`;
  PL.chip = (s) => { const m = { DELIVERED: 'ok', PICKED_UP: 'brand', READY: 'brand', PREPARING: 'warn', ACCEPTED: 'warn', PLACED: 'warn', REJECTED: 'bad', EXPIRED: 'bad', PAYMENT_FAILED: 'bad', approved: 'ok', pending: 'warn', rejected: 'bad', suspended: 'bad', corrections_requested: 'warn', draft: '', reverification_required: 'warn', PAID: 'ok', APPROVED: 'brand', PENDING: 'warn', REFUND_COMPLETED: 'ok', REFUND_INITIATED: 'warn', REFUND_FAILED: 'bad' }; return `<span class="chip ${m[s] || ''}">${e(PL.LABEL[s] || String(s).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()))}</span>`; };
  // agent verification states, worded the same way in every portal
  PL.LABEL = { draft: 'Application not submitted', pending: 'Pending verification', approved: 'Approved', rejected: 'Rejected', corrections_requested: 'Corrections requested', suspended: 'Suspended', reverification_required: 'Re-verification required' };
  // private file (identity document, proof): fetched with the session token and opened in a new tab; never a public URL
  PL.openDoc = async (url) => { const w = window.open('', '_blank'); try { const r = await fetch(API + url, { headers: { Authorization: 'Bearer ' + PL.session().token } }); if (!r.ok) throw new Error(); const b = URL.createObjectURL(await r.blob()); if (w) w.location = b; else location.href = b; } catch { if (w) w.close(); PL.toast('Could not open the document.', true); } };
  // sensitive admin actions: ask for the password (and authenticator code if MFA is on) and send them with the request
  PL.reauth = (title, run) => new Promise((done) => { const id = 'ra' + Date.now(); PL.forms[id] = async (f) => { const v = PL.form(f); const r = await PL.run(() => run({ reauth_password: v.pw, ...(v.totp ? { reauth_totp: v.totp } : {}) })); if (r) { PL.closeModal(); done(r); } };
    PL.modal(`<h3>${e(title)}</h3><p class="small mute">This action is logged. Confirm it is you.</p><form data-form="${id}"><label>Your password</label><input name="pw" type="password" autocomplete="current-password" required><label>Authenticator code (only if you turned on two-step sign-in)</label><input name="totp" inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button class="btn block mt" type="submit">Confirm</button></form>`, { onClose: () => done(null) }); });
  // a dish's photo: its own uploaded photo, else the same sample photo customers see (labelled "Sample photo" here)
  PL.dishImg = (it, cls = 'thumb') => { if (it?.image_path) return PL.img(it.image_path, cls); if (it?.no_photo) return `<div class="${cls} pl-nopic" title="Shown without a picture">No picture</div>`; const src = window.PLFood?.small?.(window.PLFood.dishPic(it?.name)) || '';
    return src ? `<span class="pl-sample"><img class="${cls}" loading="lazy" alt="" src="${e(src)}"><em>Sample</em></span>` : PL.img(null, cls); };
  // one-click section switch on the menu screens (restaurant portal and admin), e.g. "Biryanis out of stock" when the biryani is
  // finished: every biryani dish (name or category) at once. Back on brings only the dishes this button switched off.
  PL.groupSwitch = (items, categories, url, word = 'biryani', label = 'biryanis') => {
    const cat = Object.fromEntries((categories || []).map((c) => [c.id, String(c.name).toLowerCase()]));
    const m = items.filter((i) => String(i.name).toLowerCase().includes(word) || (cat[i.category_id] || '').includes(word));
    if (m.length < 2) return '';
    const paused = m.filter((i) => i.bulk_off && !i.available).length, on = m.filter((i) => i.available).length, Lbl = label[0].toUpperCase() + label.slice(1);
    return `<div class="grp-sw ${paused ? 'off' : ''}"><div class="grow"><b>All ${PL.esc(label)}</b><div class="small mute">${paused ? `${paused} switched off with this button${on ? ` · ${on} still in stock` : ''}` : `${on} of ${m.length} in stock`}</div></div>
      <button class="btn sm ${paused ? 'green' : 'danger'}" data-act="grp-sw" data-url="${PL.esc(url)}" data-word="${PL.esc(word)}" data-label="${PL.esc(label)}" data-v="${paused ? 1 : 0}">${paused ? `Turn ${PL.esc(label)} back on` : `${PL.esc(Lbl)} out of stock`}</button></div>`; };
  PL.actions['grp-sw'] = async (el) => { const on = el.dataset.v === '1', l = el.dataset.label;
    const r = await PL.run(() => PL.post(el.dataset.url, { word: el.dataset.word, available: on }));
    if (r) { PL.toast(on ? `${r.changed} ${l} back in stock` : `${r.changed} ${l} marked out of stock`, 'ok'); PL.rerender(); } };
  PL.hasDishPic = (it) => !!it?.image_path || !!window.PLFood?.DPIC?.has?.(window.PLFood.slugOf(it?.name));   // own upload, or our dish photo for that name
  PL.img = (p, cls = 'thumb') => (p ? `<img class="${cls}" loading="lazy" alt="" src="${API}/api/files/public/${e(p)}">` : `<div class="${cls}" style="display:grid;place-items:center;color:#b9b3a8">${PL.icon('shop', 'width="28" height="28"')}</div>`);
  PL.mapsBtn = (url, label) => (url ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="${e(url)}">${PL.icon('pin', 'width="18" height="18"')} ${e(label)}</a>` : '');

  // authenticated images (private files)
  const AVATAR = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#f1ece4"/><circle cx="32" cy="25" r="11" fill="#c9bfae"/><path d="M10 60c2-14 12-20 22-20s20 6 22 20z" fill="#c9bfae"/></svg>');
  const blobCache = {};
  PL.hydrate = (root = document) => root.querySelectorAll('img[data-authimg]').forEach(async (img) => {
    const u = img.dataset.authimg; if (!u) return;
    try { if (!blobCache[u]) blobCache[u] = fetch(API + u, { headers: { Authorization: 'Bearer ' + PL.session().token } }).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => URL.createObjectURL(b)); img.src = await blobCache[u]; img.removeAttribute('data-authimg'); img.dataset.authdone = u; } catch { img.src = AVATAR; delete blobCache[u]; }
  });
  // photo: true is for food and cover photos shown in the apps: at most 1000 px, saved as WebP (about 3x lighter than before) so they
  // load fast on phones; documents, payment proofs and rider papers keep the sharper 1400 px JPG
  // Payout proof (owner, 23 Dec): up to 15 files per payout, so each photo or screenshot is made small first: long side at most
  // 1600 px and short side at most 900 px (a phone screenshot stays readable), WebP (JPG where the browser has no WebP), about
  // 100-200 KB each. PDFs are sent as they are (up to 2 MB). Gives { name, kind, b64, bytes, was, url }.
  PL.readProof = (file) => new Promise((ok, no) => {
    if (!file) return no(new Error('Choose a file first.'));
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (pdf && file.size > 2e6) return no(new Error(`${file.name}: a PDF can be up to 2 MB.`));
    if (!pdf && !String(file.type).startsWith('image/')) return no(new Error(`${file.name}: only photos, screenshots or PDFs.`));
    if (file.size > 30e6) return no(new Error(`${file.name} is too large.`));
    const fr = new FileReader();
    fr.onerror = () => no(new Error(`Could not read ${file.name}.`));
    fr.onload = () => {
      if (pdf) { const b64 = String(fr.result).split(',')[1] || ''; return ok({ name: file.name, kind: 'pdf', b64, bytes: Math.floor(b64.length * 3 / 4), was: file.size }); }
      const im = new Image(); im.onerror = () => no(new Error(`${file.name} is not a picture this phone can open (try a screenshot or JPG).`));
      im.onload = () => { const L = Math.max(im.width, im.height), S = Math.min(im.width, im.height), k = Math.min(1, 1600 / L, 900 / S), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        const enc = (q) => { const u = c.toDataURL('image/webp', q); return u.startsWith('data:image/webp') ? u : c.toDataURL('image/jpeg', q); };
        let u = enc(0.7); if (u.length > 800_000) u = enc(0.5);       // a busy photo: a little lower quality, still under the 700 KB limit
        const b64 = u.split(',')[1]; ok({ name: file.name, kind: 'image', b64, bytes: Math.floor(b64.length * 3 / 4), was: file.size, url: u }); };
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
  PL.readFile = (file, { max = 1400, photo = false } = {}) => new Promise((ok, no) => {
    if (!file) return no(new Error('Choose a file first.'));
    if (file.size > 6e6) return no(new Error('File is too large (max 6 MB).'));
    const fr = new FileReader();
    fr.onerror = () => no(new Error('Could not read file.'));
    fr.onload = () => {
      if (!file.type.startsWith('image/')) return ok(String(fr.result).split(',')[1]);
      const im = new Image(); im.onerror = () => no(new Error('Not a valid image.'));
      im.onload = () => { const k = Math.min(1, (photo ? Math.min(max, 1000) : max) / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        let u = photo ? c.toDataURL('image/webp', 0.8) : ''; if (!u.startsWith('data:image/webp')) u = c.toDataURL('image/jpeg', photo ? 0.8 : 0.85); ok(u.split(',')[1]); };
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
  PL.form = (f) => { const o = {}; new FormData(f).forEach((v, k) => { if (!(v instanceof File)) o[k] = v; }); return o; };

  // ---------- history-aware navigation + modals ----------
  let routes = [], cfg, view, idx = 0, pollT = null, lastHtml = ''; const modals = [];
  const compile = (p) => { const names = []; const re = new RegExp('^' + p.replace(/:([a-z]+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$'); return { re, names }; };
  const here = () => (location.hash.slice(1) || cfg.home).split('?')[0];
  PL.go = (path, replace) => { const st = { idx: replace ? idx : idx + 1 }; if (replace) history.replaceState(st, '', '#' + path); else history.pushState(st, '', '#' + path); idx = st.idx; render(); };
  PL.back = () => { if (modals.length) return PL.closeModal(); if (idx > 0) history.back(); else PL.go(cfg.home, true); };
  // customer Account tab: an orange circle with the customer's first letter; a smiling face when signed out
  const avKey = () => { const n = (PL.session()?.user?.name || '').trim(); return n ? [...n][0].toUpperCase() : ''; };
  PL.avatarIcon = () => { const k = avKey(), esc = (c) => c.replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
    return `<svg class="av" data-k="${esc(k)}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" class="av-bg"/>${k
      ? `<text x="12" y="16.3" text-anchor="middle" class="av-t">${esc(k)}</text>`
      : '<circle cx="8.8" cy="10.3" r="1.25" class="av-f"/><circle cx="15.2" cy="10.3" r="1.25" class="av-f"/><path d="M8.3 14c2 2.3 5.4 2.3 7.4 0" class="av-s"/>'}</svg>`; };
  PL.rerender = () => render(true);
  // Timed updates change only what changed (text, numbers, chips), so the screen does not flash, photos do not reload, and an
  // open section, the scroll of a table or a focused button stay as they are. Screens with a live map or animation are still
  // redrawn in full, and so are screens with their own after-paint code (it starts timers and listeners on the new content).
  const keepAttr = (el, name) => (el.tagName === 'DETAILS' && name === 'open');
  const sameNode = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || (a.id || '') === (b.id || ''));
  const morph = (cur, next) => {
    if (cur.nodeType === 3 || cur.nodeType === 8) { if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue; return; }
    if (cur.tagName === 'IMG' && cur.dataset.authdone && next.getAttribute('data-authimg') === cur.dataset.authdone) return;   // same private photo, already shown
    for (const a of [...cur.attributes]) if (!next.hasAttribute(a.name) && !keepAttr(cur, a.name) && !(a.name === 'data-authdone')) cur.removeAttribute(a.name);
    for (const a of [...next.attributes]) if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(cur.tagName) && cur !== document.activeElement && 'value' in next && cur.value !== next.value) cur.value = next.value;
    if (cur.tagName !== 'TEXTAREA') kids(cur, next);
  };
  const kids = (cur, next) => { const a = [...cur.childNodes], b = [...next.childNodes];
    b.forEach((n, i) => { const c = a[i]; if (!c) cur.appendChild(n); else if (sameNode(c, n)) morph(c, n); else cur.replaceChild(n, c); });
    for (let i = b.length; i < a.length; i++) a[i].remove();
  };
  const morphView = (html) => { if (view.querySelector('.leaflet-container,canvas,svg[data-lottie],[data-keep]')) return false;
    const t = document.createElement('div'); t.innerHTML = html; kids(view, t); return true; };
  // guest browsing (customer app): without a session, only the routes in cfg.guest.routes open; others show a log-in prompt
  PL.isGuest = () => !PL.session() && !!cfg?.guest;
  const guestOk = (p) => (cfg.guest.routes || []).some((g) => compile(g).re.test(p));
  PL.modal = (html, { onClose, cls = '' } = {}) => {
    const ov = document.createElement('div'); ov.className = 'ov ' + cls;
    ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab" aria-hidden="true"><i></i></div>${html}</div>`; ov.addEventListener('mousedown', (ev) => { if (ev.target === ov) PL.closeModal(); });
    // drag the handle down to dismiss (phones); Escape closes on keyboards
    const sh = ov.firstElementChild, g = sh.querySelector('.grab'); let y0 = null;
    g.addEventListener('pointerdown', (ev) => { y0 = ev.clientY; g.setPointerCapture(ev.pointerId); sh.style.transition = 'none'; });
    g.addEventListener('pointermove', (ev) => { if (y0 != null) sh.style.transform = `translateY(${Math.max(0, ev.clientY - y0)}px)`; });
    g.addEventListener('pointerup', (ev) => { if (y0 == null) return; const dy = ev.clientY - y0; y0 = null; sh.style.transition = ''; sh.style.transform = ''; if (dy > 90) PL.closeModal(); });
    setTimeout(() => sh.querySelector('input:not([type=hidden]):not([readonly]),select,textarea')?.focus({ preventScroll: true }), 260);
    document.body.append(ov); modals.push({ ov, onClose }); history.pushState({ idx, modal: modals.length }, ''); PL.hydrate(ov); return ov;
  };
  const dropTop = () => { const m = modals.pop(); if (m) { m.ov.remove(); m.onClose && m.onClose(); } };
  // Idempotent: a second close request while history.back() is still in flight must not pop another real page.
  let closing = false;
  PL.closeModal = () => { if (!modals.length || closing) return; if (history.state && history.state.modal) { closing = true; history.back(); setTimeout(() => { closing = false; }, 500); } else dropTop(); };
  // close the top modal and wait until it is really gone (closing goes through history.back, which is asynchronous)
  PL.closeModalAsync = () => new Promise((done) => { const n = modals.length; if (!n) return done(); PL.closeModal(); const t0 = Date.now(), iv = setInterval(() => { if (modals.length < n || Date.now() - t0 > 1000) { clearInterval(iv); setTimeout(done, 30); } }, 20); });
  // Confirmation dialog. Destructive wording ("Delete", "Reject", "Remove", "Sign out", "Cancel order"...) gets the red style automatically.
  PL.confirm = (msg, label = 'Confirm', { text = '', danger } = {}) => new Promise((ok) => { let done = false; const bad = danger ?? /delete|remove|reject|cancel|sign out|suspend|unassign|disable|turn off/i.test(label);
    const ov = PL.modal(`<div class="cf ${bad ? 'bad' : ''}"><span class="cf-ic">${PL.icon(bad ? 'alert' : 'check')}</span><h3>${e(msg)}</h3>${text ? `<p class="small mute">${e(text)}</p>` : ''}</div><div class="row mt"><button class="btn ghost grow" data-x="0">Go back</button><button class="btn grow ${bad ? 'danger solid' : ''}" data-x="1">${e(label)}</button></div>`, { onClose: () => !done && ok(false), cls: 'ov-cf' });
    ov.addEventListener('click', (ev) => { const b = ev.target.closest('[data-x]'); if (b) { done = true; ok(b.dataset.x === '1'); PL.closeModal(); } }); });
  window.addEventListener('popstate', (ev) => {
    const st = ev.state || { idx: 0 };
    closing = false;
    if (modals.length > (st.modal || 0)) { dropTop(); return; }
    idx = st.idx || 0; render();
  });

  async function render(soft) {
    const av = PL.$('#nav svg.av'); if (av && av.dataset.k !== avKey()) av.outerHTML = PL.avatarIcon();      // signed in / out or renamed: refresh the Account initial
    if (!view || !document.body.contains(view)) return PL.boot();      // came back from the full-screen login
    const path = here(); let match = null;
    for (const r of routes) { const m = r.re.exec(path); if (m) { match = { r, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) }; break; } }
    if (!match) return PL.go(cfg.home, true);
    const { r, params } = match; clearInterval(pollT); const token = ++PL.state.rtoken;     // a newer navigation supersedes this one
    const top = PL.$('#top .title'); if (top) top.textContent = typeof r.def.title === 'function' ? r.def.title(params) : r.def.title || cfg.name;
    PL.$('#top .back').classList.toggle('hidden', cfg.tabs.some((t) => t.path === path) && idx === 0);
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', path === b.dataset.path || path.startsWith(b.dataset.path + '/')));
    document.querySelector('.shell').classList.toggle('nonav', !!r.def.noNav);
    PL.$('#nav').classList.toggle('hide', !!r.def.noNav);
    const guestBlock = PL.isGuest() && !guestOk(path);
    const paint = async (first) => {
      const sig = ++PL.state.sig; PL.state.busy = sig;
      try {
        const html = guestBlock ? cfg.guest.prompt(path) : await r.def.render(params);
        if (sig !== PL.state.sig) return;
        if (html !== lastHtml || first) { const keepY = window.scrollY; if (first || r.def.after || !morphView(html)) { const live = first ? [] : [...view.querySelectorAll('[data-live]')]; view.innerHTML = html;
          for (const x of live) view.querySelector(`[data-live="${CSS.escape(x.dataset.live)}"]`)?.replaceWith(x); }      /* a live map is kept, not built again, when the words around it change */ lastHtml = html; PL.hydrate(view); r.def.after && r.def.after(view, params); if (!first) window.scrollTo(0, keepY);
          if (first && !soft) { view.classList.remove('pg-in'); void view.offsetWidth; view.classList.add('pg-in'); } }
      } catch (err) { if (first) view.innerHTML = `<div class="state-err">${PL.icon('alert')}<b>Couldn’t load this screen</b><span>${e(err.message)}</span><button class="btn mt" data-act="reload">Try again</button></div>`; }
      finally { if (PL.state.busy === sig) PL.state.busy = 0; }
    };
    document.body.dataset.route = r.p;
    if (!soft) { PL.listReset?.(); lastHtml = ''; view.innerHTML = `<div class="loading" aria-busy="true" aria-label="Loading">${PL.skel(r.def.skel)}</div>`; window.scrollTo(0, 0); }
    await paint(true);
    if (token !== PL.state.rtoken) return;          // superseded while loading: never start a poll for a stale route
    // timed refresh; skipped while hidden, while a dialog is open, or while the user is typing / has typed into a form
    const tick = () => { const a = document.activeElement; if (PL.state.busy || document.hidden || modals.length || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && view.contains(a)) || [...view.querySelectorAll('form[data-form] input[type=text],form[data-form] input:not([type])')].some((i) => i.value)) return; paint(false); };
    PL.state.tick = r.def.poll ? tick : null;
    if (r.def.poll && !guestBlock) pollT = setInterval(tick, r.def.poll);
  }
  PL.state.sig = 0; PL.state.rtoken = 0;
  PL.stopAll = () => { clearInterval(pollT); (PL.hooks.stop || []).forEach((f) => f()); PL.sound.sync(false); PL.inbox?.stop(); };
  PL.hooks = {};

  // ---------- sound & alerts ----------
  // The loud ringer is only for the restaurant and delivery-partner portals. Customers (and admins) never load or play it,
  // not even the silent unlock test, which some phones played out loud.
  const ringPortal = () => PL.portal === 'restaurant' || PL.portal === 'rider';
  let audioEl = null;
  const A = () => { if (!audioEl) { audioEl = new Audio('/assets/ringing_sound.mp3'); audioEl.loop = true; audioEl.preload = 'auto'; } return audioEl; };
  let want = false, probing = false;
  // Unlock test: play once (muted) and stop. While it runs, the once-a-second alert refresh must not pause the element,
  // or the browser aborts the play and sound looks "blocked" although it is allowed.
  const probe = async (muted) => {
    if (!ringPortal()) return false;
    const audio = A(); probing = true; audio.muted = muted; audio.volume = muted ? 0 : 1;
    try { await audio.play(); audio.pause(); audio.currentTime = 0; PL.sound.unlocked = true; return true; }
    catch { return false; } finally { audio.muted = false; audio.volume = 1; probing = false; }
  };
  PL.sound = {
    enabled: () => localStorage.getItem('pl.sound') !== '0',      // on unless someone turned it off
    unlocked: false, playing: () => !!audioEl && !audioEl.paused,
    async enable() { if (!ringPortal()) { localStorage.setItem('pl.sound', '1'); return true; } if (await probe(false)) { localStorage.setItem('pl.sound', '1'); PL.sound.sync(want, true); return true; } PL.toast('Your browser blocked sound. Tap again.', true); return false; },
    disable() { localStorage.setItem('pl.sound', '0'); PL.sound.sync(false, true); },
    // one loop for ALL outstanding alerts; stops the moment nothing needs action
    // keeps ringing while the tab is in the background or the screen is off (the browser allows it once sound was unlocked by a tap)
    sync(active, keep) { if (!keep) want = active; if (probing) return; if (active && ringPortal() && PL.sound.enabled() && PL.sound.unlocked) A().play().catch(() => {}); else if (audioEl) { audioEl.pause(); audioEl.currentTime = 0; } }
  };
  // short two-note chime for updates that need attention but not a ring (rider assigned, picked up, delivered, new message)
  let actx = null;
  const ctx = () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); return actx; } catch { return null; } };
  PL.chime = () => { if (!PL.sound.enabled()) return; const c = ctx(); if (!c || c.state !== 'running') return;
    const t = c.currentTime; [[880, 0], [1320, 0.16]].forEach(([f, d]) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.35, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35); o.connect(g).connect(c.destination); o.start(t + d); o.stop(t + d + 0.4); }); };
  document.addEventListener('visibilitychange', () => PL.sound.sync(want, true));
  // back to the app (phone unlocked, tab reopened): refresh the live screen now instead of on the next timed tick
  document.addEventListener('visibilitychange', () => { if (!document.hidden && PL.state.tick && PL.session()) PL.state.tick(); });
  // "Sound on" is remembered, but the browser's permission to play is not. Re-unlock quietly: right away (works in the
  // Android app, which allows playback without a tap) and on the first touch (normal browsers need a tap).
  const quietUnlock = async () => {
    ctx();
    if (PL.sound.unlocked || probing || !PL.sound.enabled()) return;
    if (await probe(true)) PL.sound.sync(want, true);
  };
  quietUnlock();
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, quietUnlock, { passive: true }));

  PL.actions.copy = (el) => PL.copy(el.dataset.v);
  PL.actions['pw-eye'] = (el) => { const i = el.parentElement.querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; el.textContent = show ? 'Hide' : 'Show'; el.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); };
  PL.actions.back = () => PL.back();
  PL.actions.reload = () => render();
  PL.actions.nav = (el) => { if (here() !== el.dataset.path) PL.go(el.dataset.path); };
  PL.actions.go = (el) => PL.go(el.dataset.path);
  PL.actions['close-modal'] = () => PL.closeModal();
  PL.actions.logout = async () => { if (!(await PL.confirm('Sign out of this portal?', 'Sign out'))) return; try { PL.track && PL.track.stop(); if (PL.push) await PL.push.disable(); if (PL.hooks.beforeLogout) await PL.hooks.beforeLogout(); } catch {}      /* a signed-out device must stop sharing location and stop receiving this account's notifications */
    PL.stopAll(); PL.clearSession(); PL.boot(); };     // signs out this device only; other phones stay signed in
  PL.actions['sound-toggle'] = async (el) => { if (PL.sound.enabled() && PL.sound.unlocked) { PL.sound.disable(); } else await PL.sound.enable(); el.innerHTML = PL.icon(PL.sound.enabled() ? 'sound' : 'mute'); };

  document.addEventListener('click', (ev) => { const el = ev.target.closest('[data-act]'); if (!el) return; const a = PL.actions[el.dataset.act]; if (a) { ev.preventDefault(); a(el, ev); } });
  document.addEventListener('submit', (ev) => { const f = ev.target.closest('form[data-form]'); if (!f) return; ev.preventDefault(); const h = PL.forms[f.dataset.form]; if (h) { const b = f.querySelector('button[type=submit]'); if (b?.disabled) return; if (b) { b.disabled = true; b.classList.add('busy'); } Promise.resolve(h(f, ev)).finally(() => { if (b) { b.disabled = false; b.classList.remove('busy'); } }); } });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && modals.length) PL.closeModal(); });
  // connection status: a persistent strip while offline, a short confirmation when it comes back
  const net = () => { let b = PL.$('#netbar'); if (navigator.onLine) { if (b) { b.remove(); PL.toast('Back online', 'ok'); } return; }
    if (!b) { b = document.createElement('div'); b.id = 'netbar'; b.className = 'netbar'; b.setAttribute('role', 'status'); b.innerHTML = `${PL.icon('alert')}<span>You’re offline. We’ll update this screen when you reconnect.</span>`; document.body.append(b); } };
  addEventListener('online', net); addEventListener('offline', net);
  // weak internet: when something has been loading for more than 7 seconds, say so (the app is still working); it goes away by itself
  PL.slow = { n: 0, t: null, begin() { this.n++; this.t ||= setTimeout(() => this.show(), 7000); let over = false; return () => { if (over) return; over = true; if (--this.n <= 0) this.clear(); else { clearTimeout(this.t); this.t = setTimeout(() => this.show(), 7000); PL.$('#slowbar')?.remove(); } }; },
    show() { this.t = null; if (!navigator.onLine || document.hidden || PL.$('#netbar') || PL.$('#slowbar')) return; const b = document.createElement('div'); b.id = 'slowbar'; b.className = 'netbar'; b.setAttribute('role', 'status'); b.innerHTML = '<span>Slow internet. Still loading…</span>'; document.body.append(b); },
    clear() { this.n = 0; clearTimeout(this.t); this.t = null; PL.$('#slowbar')?.remove(); } };
  // the map library is large and only some screens show a map: it is loaded when a map is really needed
  let mapLib = null;
  PL.needMap = () => (window.L ? Promise.resolve(true) : (mapLib ||= new Promise((ok) => {
    const c = document.createElement('link'), s = document.createElement('script'); let left = 2; const one = () => { if (!--left) ok(!!window.L); };
    c.rel = 'stylesheet'; c.href = '/vendor/leaflet/leaflet.css'; c.onload = c.onerror = one; s.src = '/vendor/leaflet/leaflet.js'; s.onload = one; s.onerror = () => { mapLib = null; s.remove(); c.remove(); ok(false); };
    document.body.append(c, s); })));
  // Service worker helpers: (1) it showed saved restaurants or menus because the internet was slow, and the new ones are here now;
  // (2) tell it what this page loaded, so the next opening is quick even when this was the first visit.
  if ('serviceWorker' in navigator) {
    let again = null; navigator.serviceWorker.addEventListener('message', (ev) => { if (ev.data?.type === 'fresh') { clearTimeout(again); const go = () => (PL.state.busy ? (again = setTimeout(go, 1500)) : PL.state.tick?.()); again = setTimeout(go, 400); } });
    const keep = () => setTimeout(() => { if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'keep', v: PL.V, urls: [location.pathname, ...performance.getEntriesByType('resource').map((r) => r.name)].filter((u) => u.startsWith('/') || u.startsWith(location.origin)) }); }, 4000);
    addEventListener('load', keep); navigator.serviceWorker.addEventListener('controllerchange', keep); }

  // ---------- notification centre: bell + unread badge + drawer, for every portal ----------
  // Reads the account's own notifications from the server. A toast is shown only for notifications that really arrived
  // since the last check; order offers and new-order alerts are skipped here because their own alert cards handle them.
  const NOTOAST = new Set(['restaurant_new', 'rider_offer', 'promo', 'admin_payment', 'admin_alert']);      // admin: the pop-up shows these
  const I = (PL.inbox = { list: [], unread: 0, max: null, t: null,
    btn: () => `<button class="iconbtn nc-btn" data-act="inbox" aria-label="Notifications${I.unread ? `, ${I.unread} unread` : ''}" title="Notifications">${PL.icon('bell')}<i class="nc-n ${I.unread ? '' : 'hide'}">${I.unread > 9 ? '9+' : I.unread || ''}</i></button>`,
    async load() { if (!PL.session()) return; let d; try { d = await PL.api('/api/push/inbox'); } catch { return; }
      const fresh = I.max == null ? [] : d.notifications.filter((n) => n.id > I.max && !n.read_at);
      I.list = d.notifications; I.unread = d.unread; I.max = Math.max(I.max ?? 0, ...d.notifications.map((n) => n.id), 0);
      document.querySelectorAll('.nc-n').forEach((b) => { b.textContent = I.unread > 9 ? '9+' : I.unread; b.classList.toggle('hide', !I.unread); b.parentElement.setAttribute('aria-label', 'Notifications' + (I.unread ? `, ${I.unread} unread` : '')); });
      fresh.filter((n) => !NOTOAST.has(n.kind)).slice(0, 2).forEach((n) => PL.toast(n.body, 'info', { title: n.title, path: pathOf(n.deep_link), label: 'View' }));
      if (fresh.length && PL.onInbox) PL.onInbox(fresh);
      const open = PL.$('.nc-list'); if (open) open.outerHTML = listHtml(); },
    start() { clearInterval(I.t); I.max = null; I.load(); I.t = setInterval(() => { if (!document.hidden) I.load(); }, PL.portal === 'admin' ? 5000 : 20000); },
    stop() { clearInterval(I.t); I.max = null; }
  });
  // deep links look like "/user/orders/X" or "/restaurant/#/order/5": open them inside this portal when they belong to it
  const pathOf = (u) => { if (!u) return ''; try { const x = new URL(u, location.origin); if (x.pathname.split('/')[1] !== location.pathname.split('/')[1]) return ''; if (x.hash.startsWith('#/')) return x.hash.slice(1); const seg = x.pathname.split('/').filter(Boolean); return seg.length > 1 ? '/' + seg.slice(1).join('/') : ''; } catch { return ''; } };
  const ago = (t) => { const ms = Date.now() - Date.parse(String(t).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(t) ? '' : 'Z')), m = Math.max(0, Math.round(ms / 60000)); return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : PL.dt(new Date(Date.now() - ms).toISOString()); };
  PL.ago = ago;
  // what a notification is about: icon and colour (green orders, red problems, blue support, amber money, purple offers)
  const toneOf = (n) => { const t = `${n.title} ${n.body}`;
    if (n.kind === 'admin_alert' || /switched OFF|cancel|reject|fail|no delivery partner|not accepted|turned it down|couldn.t|could not/i.test(t)) return ['alert', 'r'];
    if (n.kind === 'promo') return ['percent', 'p'];
    if (n.kind !== 'admin_payment' && /refund|cashout|payout|settle|wallet/i.test(t)) return ['wallet', 'y'];
    if (/ticket|support|repl(y|ied)|message/i.test(n.title)) return ['chat', 'b'];
    if (n.kind === 'rider_offer' || /picked|on its way|on the way|delivery partner/i.test(t)) return ['bike', 'g'];
    if (/deliver/i.test(n.title)) return ['check', 'g'];
    if (/ready|packed/i.test(t)) return ['box', 'g'];
    if (/prepar|cooking/i.test(t)) return ['chef', 'g'];
    if (['admin_payment', 'restaurant_new'].includes(n.kind) || /new order|placed|paid|received|accepted|confirmed/i.test(t)) return ['receipt', 'g'];
    return [n.kind === 'test' ? 'check' : 'bell', n.kind === 'test' ? 'b' : 'n']; };
  // older notifications carry the order code and "TEST:" inside the text: show those as small tags instead
  const isTest = (n) => /^(TEST:|🧪)/.test(n.title || '');
  const clean = (s) => String(s || '').replace(/^TEST:\s*/, '').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').replace(/\s*\(PL[\w-]{6,}\)/, '').replace(/\s*·\s*PL[\w-]{6,}$/, '').trim();
  const tms = (t) => Date.parse(String(t).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(t) ? '' : 'Z'));
  const dayOf = (t) => { const d = tms(t), s = new Date(); s.setHours(0, 0, 0, 0); return d >= +s ? 'Today' : d >= s - 864e5 ? 'Yesterday' : 'Earlier'; };
  const when = (t) => { const d = new Date(tms(t)), m = Math.max(0, Math.round((Date.now() - d) / 60000)), g = dayOf(t);
    return m < 1 ? 'now' : m < 60 ? `${m} min` : g === 'Today' ? `${Math.floor(m / 60)} h` : g === 'Yesterday' ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };
  const short = (c) => (c.length > 12 ? `${c.slice(0, 2)}…${c.slice(-6)}` : c);
  const actOf = (p) => (/riders|agents/.test(p) ? 'Open agents' : /live/.test(p) ? 'Open live map' : /support|ticket|help/.test(p) ? 'Open ticket' : /payout|earn/.test(p) ? 'Open payouts' : /order/.test(p) ? (PL.portal === 'user' ? 'Track order' : 'Open order') : 'Open');
  const FILT = { user: [['all', 'All'], ['orders', 'Orders'], ['offers', 'Offers']], admin: [['all', 'All'], ['unread', 'Unread'], ['orders', 'Orders'], ['alerts', 'Alerts']] };
  const chips = () => FILT[PL.portal] || [['all', 'All'], ['unread', 'Unread']];
  const pass = (n) => { const f = I.f || 'all'; return f === 'all' || (f === 'unread' ? !n.read_at : f === 'offers' ? n.kind === 'promo' : f === 'alerts' ? toneOf(n)[1] === 'r' : f === 'orders' ? !!n.order_id && n.kind !== 'admin_alert' : true); };
  const itemHtml = (n) => { const p = pathOf(n.deep_link), [ic, t] = toneOf(n), body = clean(n.body), code = n.order_code && !body.includes(n.order_code) ? n.order_code : '';
    return `<button class="nc-item ${n.read_at ? '' : 'new'}" data-act="inbox-go" data-id="${n.id}" data-path="${e(p)}"><span class="nc-ic t-${t}">${PL.icon(ic)}</span><span class="grow"><span class="nc-tt"><b>${e(clean(n.title))}</b><small>${e(when(n.created_at))}</small>${n.read_at ? '' : '<i class="nc-dot" aria-label="Unread"></i>'}</span><span class="nc-bd">${e(body)}</span>${code || isTest(n) ? `<span class="nc-tags">${code ? `<i title="${e(code)}">${e(short(code))}</i>` : ''}${isTest(n) ? '<i class="test">Test payment</i>' : ''}</span>` : ''}${!n.read_at && p ? `<span class="nc-act">${e(n.kind === 'promo' ? 'See offer' : actOf(p))} →</span>` : ''}</span></button>`; };
  // customer: one order's updates sit together as a small timeline, newest on top
  const groupHtml = (g) => { const h = g[0], p = pathOf(h.deep_link), un = g.some((n) => !n.read_at), [ic, t] = toneOf(h);
    return `<button class="nc-og ${un ? 'new' : ''}" data-act="inbox-go" data-id="${g.map((n) => n.id).join(',')}" data-path="${e(p)}"><span class="nc-oh"><span class="nc-ic t-${t}">${PL.icon(ic)}</span><span class="grow"><b>${e(h.restaurant || 'Your order')}</b><small>${g.length} updates</small></span>${p ? `<span class="nc-act">${e(actOf(p))} →</span>` : ''}</span><span class="nc-tl">${g.slice(0, 6).map((n, i) => `<span class="${i ? '' : 'cur'}${n.read_at ? '' : ' un'}"><i></i><span class="grow">${e(clean(n.title))}${i ? '' : `<em>${e(clean(n.body))}</em>`}</span><small>${e(when(n.created_at))}</small></span>`).join('')}</span></button>`; };
  const listHtml = () => { const L = I.list.filter(pass).sort((a, z) => tms(z.created_at) - tms(a.created_at)), rows = [], at = new Map(); let out = '', last = '';
    for (const n of L) { if (PL.portal === 'user' && n.order_id && n.kind !== 'promo') { if (at.has(n.order_id)) { at.get(n.order_id).push(n); continue; } at.set(n.order_id, rows[rows.push([n]) - 1]); } else rows.push([n]); }
    for (const g of rows) { const d = dayOf(g[0].created_at); if (d !== last) { out += `<div class="nc-grp">${d}</div>`; last = d; } out += g.length > 1 ? groupHtml(g) : itemHtml(g[0]); }
    const f = I.f || 'all', ch = I.list.length ? `<div class="nc-chips" role="tablist" aria-label="Show">${chips().map(([k, l]) => `<button class="nc-chip ${f === k ? 'on' : ''}" data-act="inbox-f" data-f="${k}" role="tab" aria-selected="${f === k}">${l}${k === 'unread' && I.unread ? `<i>${I.unread > 99 ? '99+' : I.unread}</i>` : ''}</button>`).join('')}</div>` : '';
    return `<div class="nc-list">${ch}${out || (I.list.length ? `<div class="nc-empty">${PL.icon('filter')}<b>Nothing here</b><span>Try another filter.</span></div>` : `<div class="nc-empty">${PL.icon('bell')}<b>You’re all caught up</b><span>Order updates and alerts will appear here.</span></div>`)}</div>`; };
  PL.actions['inbox-f'] = (el) => { I.f = el.dataset.f; const open = PL.$('.nc-list'); if (open) open.outerHTML = listHtml(); };
  PL.actions.inbox = async () => { await I.load();
    PL.modal(`<div class="nc-head"><h3>Notifications</h3>${I.unread ? `<button class="nc-all" data-act="inbox-read">Mark all as read</button>` : ''}</div>${PL.push ? `<div class="nc-push">${PL.push.card(PL.portal === 'user' ? 'user' : PL.portal)}</div>` : ''}${listHtml()}`, { cls: 'ov-nc' }); };
  PL.actions['inbox-read'] = async (el) => { const r = await PL.run(() => PL.post('/api/push/inbox/read')); if (!r) return; el.remove(); I.list.forEach((n) => { n.read_at = n.read_at || 'now'; }); I.unread = 0; await I.load(); };
  // opening a notification marks it read (dot and counter update at once), then goes to its screen if it has one
  const markRead = (id) => { const n = I.list.find((x) => String(x.id) === String(id)); if (!n || n.read_at) return; n.read_at = 'now'; I.unread = Math.max(0, I.unread - 1);
    const badge = () => document.querySelectorAll('.nc-n').forEach((b) => { b.textContent = I.unread > 9 ? '9+' : I.unread; b.classList.toggle('hide', !I.unread); }); badge();
    // the server's count is the true one (customers: last 7 days only), so the badge follows it
    PL.post(`/api/push/inbox/${id}/read`).then((r) => { if (typeof r?.unread === 'number') { I.unread = r.unread; badge(); } }).catch(() => {}); };
  PL.markInboxRead = markRead;
  PL.actions['inbox-go'] = async (el) => { el.dataset.id.split(',').forEach(markRead);
    if (!el.dataset.path) { el.classList.remove('new'); el.querySelectorAll('.nc-dot,.nc-act').forEach((x) => x.remove()); return; }
    await PL.closeModalAsync(); PL.go(el.dataset.path); };
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => { if (ev.data?.type === 'push') I.load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) I.load(); });

  // ---------- shell ----------
  // cfg: { portal, name, home, tabs:[{path,label,icon,badge?}], routes:{path:{title,render,after,poll,noNav}}, loginView(), onReady(), right() }
  // An open page picks up a new release by itself: when the new service worker takes over, reload (now if nothing is being
  // typed, otherwise the next time the page is shown) so riders and kitchens never keep running old screens.
  // Admin and restaurant get their own registration, so their alerts are not taken over when another portal (for example the
  // customer app) is opened in the same browser: one registration can only alert one account.
  PL.swScope = () => (['admin', 'restaurant'].includes(PL.portal) ? `/${PL.portal}/` : '/');
  // The release this page is running; always the same number as V in /sw.js (a test checks it).
  PL.V = 'pl-static-v244';
  // On a normal connection a freshly opened page already runs the newest release when the new service worker takes over a
  // moment later: nothing to do, nothing to show. A page left open across a release, or opened from the phone's own copy on
  // weak internet, is old.
  // It is never reloaded under the user: it updates once the app is in the background (switched away, screen off), unless
  // they are in the middle of something. The small bar is the last resort, for a screen that stays in use for 30 minutes.
  const midTask = () => modals.length > 0 || !!document.querySelector('button.busy, .btn.busy, .u-otp6, [autocomplete="one-time-code"]')
    || [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]),textarea')].some((i) => (i.type === 'file' ? i.files.length > 0 || i === document.activeElement : i.value !== i.defaultValue));
  const swReload = () => { let old = false;
    const refresh = () => { if (old && document.hidden && !midTask()) { old = false; location.reload(); } };
    const updBar = () => { if (document.hidden || midTask() || document.getElementById('pl-upd')) return; const d = document.createElement('div'); d.id = 'pl-upd'; d.className = 'pl-upd'; d.setAttribute('role', 'status');
      d.innerHTML = '<span>A new version is ready</span><button type="button" class="btn sm">Refresh</button>'; d.querySelector('button').onclick = () => location.reload(); document.body.appendChild(d); };
    const check = async () => { if (old) return;
      const v = await fetch('/sw.js', { cache: 'no-store' }).then((r) => r.text()).then((t) => /pl-static-v\d+/.exec(t)?.[0]).catch(() => null);
      if (old || !v || v === PL.V) return; old = true; refresh(); setInterval(updBar, 30 * 60_000); };
    document.addEventListener('visibilitychange', refresh);
    navigator.serviceWorker.addEventListener('controllerchange', check); };
  // ---------- app updates (Restaurant and Rider apps) ----------
  // Help under the update button: shown after a download or a failure, so nobody is left with "App not installed" and a dead button.
  PL.updHelp = (t) => `<div class="upd-help hide" id="upd-help"><b>${t('Did Android say “App not installed”?')}</b><ol><li>${t('Close that message and tap Download again.')}</li><li>${t('Still not? Free some space on the phone (about 100 MB) and try again.')}</li><li>${t('Still not? Download it with your browser, then open the file and tap Update.')}</li></ol><button type="button" class="btn ghost block sm" data-act="upd-web">${t('Download with browser')}</button></div>`;
  PL.updHelpOpen = () => PL.$('#upd-help')?.classList.remove('hide');
  // a www. link leaves the app, so the phone's own browser downloads the file
  PL.updWeb = (url) => { location.href = 'https://www.pakkalocal.online' + new URL(url, location.origin).pathname; };
  // Older apps write every download to one file: a second download while the first still runs (app closed and opened again)
  // spoils it, and Android refuses the update. PL.updRunning() = was one started in the last 2 minutes and not finished?
  PL.updRunning = (on) => { const k = 'pl.upd.at'; try { if (on === undefined) return Date.now() - Number(localStorage.getItem(k) || 0) < 120_000; if (on) localStorage.setItem(k, String(Date.now())); else localStorage.removeItem(k); } catch { return false; } };
  // no zooming (iPhone Safari ignores user-scalable=no): block pinch gestures and two-finger zoom; ctrl+wheel stays for desktop accessibility
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (ev) => ev.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (ev) => { if (ev.touches && ev.touches.length > 1) ev.preventDefault(); }, { passive: false });
  // still zoomed in somehow (a double tap, the keyboard on an iPhone): snap back to normal size once the finger is lifted
  if (window.visualViewport) { const vm = document.querySelector('meta[name=viewport]'); let zt;
    visualViewport.addEventListener('resize', () => { if (!vm || visualViewport.scale <= 1.01) return; clearTimeout(zt);
      zt = setTimeout(() => { if (visualViewport.scale <= 1.01 || document.activeElement?.matches?.('input,textarea,select')) return; const c = vm.content;
        vm.content = c.replace(/initial-scale=[\d.]+/, 'initial-scale=1.0001'); requestAnimationFrame(() => { vm.content = c; }); }, 350); }); }
  PL.start = (c) => { cfg = c; PL.portal = c.portal; document.body.classList.add("p-" + c.portal); try { navigator.storage?.persist?.().catch(() => {}); } catch {} { const s0 = PL.session(); if (s0 && !ckGet()) ckSet(JSON.stringify(s0)); } if ('serviceWorker' in navigator) { swReload(); navigator.serviceWorker.register('/sw.js', { scope: PL.swScope() }).then((r) => { setInterval(() => r.update().catch(() => {}), 10 * 60_000); document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); }); }).catch(() => {}); } PL.boot(); };
  // ---------- "Install the app" sheet (customer, restaurant and admin portals) ----------
  // Shown after every sign-in and once on every new visit, unless the app is already installed. Chrome/Edge give a real install
  // prompt (beforeinstallprompt, which only fires when the app is NOT installed); iPhone Safari and others get the exact manual steps.
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };
  const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} }, del: (k) => { try { sessionStorage.removeItem(k); } catch {} } };
  PL.installEvt = window.__plBip || null;      // caught by the page's first script if it came before this file loaded
  addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); PL.installEvt = ev; ls.del('pl.installed.' + PL.portal); document.dispatchEvent(new Event('pl-installable')); });
  addEventListener('appinstalled', () => { ls.set('pl.installed.' + PL.portal, '1'); PL.installEvt = null; document.querySelectorAll('.pl-install').forEach((x) => x.closest('.ov') ? PL.closeModal() : x.remove()); PL.toast('Installed. Open it from your home screen.', 'ok'); });
  // opened from the Pakka Local Android app (Google Play): it starts the site with ?src=android and Chrome sets an android-app:// referrer;
  // remembered on this device so the app never offers to "install" itself
  try { if (/[?&]src=android\b/.test(location.search) || document.referrer.startsWith('android-app://com.pakkalocal.')) ls.set('pl.androidapp', '1'); } catch {}
  PL.isAndroidApp = () => ls.get('pl.androidapp') === '1';
  PL.isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || PL.isAndroidApp();
  PL.isInstalled = () => PL.isStandalone() || (!PL.installEvt && ls.get('pl.installed.' + PL.portal) === '1');
  PL.isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // iPhone/iPad: Apple lets no website install itself in one tap (no install prompt in Safari, Chrome or any iOS browser).
  // The closest: an Install button that opens a short picture guide for the browser in use, with an arrow at its Share button.
  PL.iosBrowser = () => { const u = navigator.userAgent;
    if (/FBAN|FBAV|Instagram|Line\/|Snapchat|LinkedInApp|GSA\/|WhatsApp/i.test(u)) return 'inapp';
    return /CriOS/.test(u) ? 'chrome' : /FxiOS/.test(u) ? 'firefox' : /EdgiOS/.test(u) ? 'edge' : /Safari/.test(u) ? 'safari' : 'inapp'; };
  const SHARE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  const MORE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  const ADD_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  PL.iosGuide = () => { const b = PL.iosBrowser(), ipad = /ipad/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const name = APPNAME[PL.portal] || 'Pakka Local';
    if (b === 'inapp') {
      PL.modal(`<div class="cf pl-ios"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="60" height="60" style="border-radius:16px"></span><h3>Open in Safari to install</h3>
        <p class="small mute">This app’s built-in browser can’t add apps to your home screen. Copy the link, open <b>Safari</b>, paste it, then tap <b>Install</b> again.</p></div>
        <button class="btn block lg mt" data-act="pl-ios-copy">Copy link</button><button class="btn ghost block mt2" data-act="close-modal">Close</button>`); return; }
    // Safari 26 (iOS 26, 2025 on) moved Share into the ••• button next to the address bar; its version is in "Version/26"
    const v26 = b === 'safari' && (Number((navigator.userAgent.match(/Version\/(\d+)/) || [])[1]) || 0) >= 26;
    const where = b === 'safari' ? (ipad ? 'at the top right' : 'in the bar at the bottom of the screen') : b === 'chrome' ? 'at the top right, next to the address bar' : b === 'edge' ? 'in the menu (☰) at the bottom' : 'in the menu (☰)';
    const step = (n, html) => `<li class="pl-iosstep"><span class="n">${n}</span><span>${html}</span></li>`;
    const steps = v26
      ? step(1, `Tap <span class="pl-iosico">${MORE_SVG}</span> ${ipad ? 'at the top right' : 'at the bottom right, next to the address bar'} (if you see <span class="pl-iosico">${SHARE_SVG}</span> <b>Share</b> directly, tap that and skip step 2).`)
        + step(2, `Tap <span class="pl-iosico">${SHARE_SVG}</span> <b>Share</b>.`) + step(3, `Scroll down and tap <span class="pl-iosico">${ADD_SVG}</span> <b>Add to Home Screen</b> (under <b>More</b> if you don’t see it).`)
        + step(4, 'Keep <b>Open as Web App</b> switched on and tap <b>Add</b>. Done!')
      : step(1, `Tap <span class="pl-iosico">${SHARE_SVG}</span> <b>Share</b> ${where}.`) + step(2, `Scroll down a little and tap <span class="pl-iosico">${ADD_SVG}</span> <b>Add to Home Screen</b>.`) + step(3, 'Tap <b>Add</b> at the top right. Done!');
    const bottom = b === 'safari' && !ipad;
    PL.modal(`<div class="cf pl-ios"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="60" height="60" style="border-radius:16px"></span><h3>Add ${name} to your home screen</h3>
      <p class="small mute">Apple lets apps like this be added only from the browser’s menu. ${v26 ? 'A few quick taps' : '2 quick taps'}, then it opens like an app, full screen, with notifications.</p>
      <ol class="pl-iossteps">${steps}</ol></div>
      <button class="btn block mt" data-act="close-modal" ${bottom ? 'style="margin-bottom:74px"' : ''}>Got it</button>`);
    // an arrow pointing at the Share (or •••) button while the guide is open
    const arrow = document.createElement('div'); arrow.className = `pl-iosarrow ${bottom ? (v26 ? 'pl-at-bottom pl-at-right' : 'pl-at-bottom') : 'pl-at-top'}`; arrow.innerHTML = v26 ? MORE_SVG : SHARE_SVG; document.body.append(arrow);
    const gone = () => { if (!document.querySelector('.ov .pl-ios')) { arrow.remove(); clearInterval(t); } }, t = setInterval(gone, 400); };
  PL.actions['pl-ios-copy'] = async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname); PL.toast('Link copied. Open Safari and paste it.', 'ok'); } catch { PL.toast(location.origin + location.pathname, 'info'); } };
  const APPNAME = { user: 'Pakka Local', restaurant: 'Pakka Local Restaurant', admin: 'Pakka Local Admin' };
  // Install = the browser's own one-tap install (no instructions). The button is only shown when the browser offers it
  // (PL.canInstall); iPhone is the one exception: Apple allows no direct install, so there the Share-button guide opens.
  PL.canInstall = () => !!PL.installEvt || PL.isIOS();
  PL.install = async () => { const ev = PL.installEvt; if (!ev) { if (PL.isIOS()) PL.iosGuide(); return; }
    PL.installEvt = null; ev.prompt(); const r = await ev.userChoice.catch(() => null); if (r?.outcome === 'accepted') ls.set('pl.installed.' + PL.portal, '1'); if (document.querySelector('.ov .pl-install')) PL.closeModal();
    document.dispatchEvent(new Event('pl-installable')); };
  PL.actions['pl-install'] = () => PL.install();
  // customers are asked even before signing in (guests); staff portals after sign-in. If another pop-up is open, try again a bit later.
  let askTries = 0;
  const installAsk = () => {
    if (!APPNAME[PL.portal] || (!PL.session() && PL.portal !== 'user') || PL.isInstalled() || ss.get('pl.install.asked.' + PL.portal)) return;
    if (!PL.canInstall()) { if (++askTries < 40) setTimeout(installAsk, 4000); return; }      // wait for the browser's install offer: never show steps
    if (document.querySelector('.ov')) { if (++askTries < 40) setTimeout(installAsk, 4000); return; }
    ss.set('pl.install.asked.' + PL.portal, '1');
    // iPhone/iPad: no install prompt exists there, so the steps (with the arrow at the button) open straight away, no extra tap
    if (!PL.installEvt && PL.isIOS()) return PL.iosGuide();
    const how = '';
    PL.modal(`<div class="cf pl-install"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="56" height="56" style="border-radius:14px"></span><h3>Install ${APPNAME[PL.portal]}</h3>
      <p class="small mute">Open it in one tap from your home screen, full screen, with alerts.</p>${how}</div>
      <button class="btn block lg mt" data-act="pl-install">${PL.icon('plus')} Install</button>${PL.portal === 'user' ? '' : '<button class="btn ghost block mt2" data-act="close-modal">Not now</button>'}`); };
  // Chrome sends its install event a moment after the page loads: wait a little so the real Install button can be offered
  PL.installAskSoon = () => setTimeout(installAsk, PL.installEvt || PL.isIOS() ? 900 : 3500);
  PL.boot = () => {
    // the customer app keeps its own descriptive page title (search results showed "Pakka Local · Pakka Local"); other portals: "Admin · Pakka Local"
    if (cfg.name !== 'Pakka Local') document.title = `${cfg.name} · Pakka Local`; else if (!/[–|]/.test(document.title)) document.title = 'Pakka Local – food delivery to your PG, hostel or college';
    const root = PL.$('#root'); modals.splice(0).forEach((m) => m.ov.remove());
    const guest = PL.isGuest();
    if (!PL.session() && !guest) { clearInterval(pollT); root.innerHTML = ''; return cfg.loginView(root); }
    routes = Object.entries({ ...cfg.routes, ...(PL.extraRoutes || {}) }).map(([p, def]) => ({ ...compile(p), p, def }));
    PL.installAskSoon(); PL.pushAsk && PL.pushAsk();
    const s = PL.session(), who = s?.user?.name || '';
    root.innerHTML = `<header class="top" id="top"><button class="back" data-act="back" aria-label="Back">${PL.icon('chev', 'class="flip"')}<span>Back</span></button><div class="title"></div><div class="side"><div class="row" id="side" style="gap:4px">${cfg.right ? cfg.right() : ''}</div>${guest ? '' : PL.inbox.btn()}</div></header>
      <div class="shell"><main id="view"></main></div>
      <nav class="bottom" id="nav" aria-label="Main">${cfg.tabs.map((t) => `${t.group ? `<span class="nav-h">${e(t.group)}</span>` : ''}<button data-act="nav" data-path="${t.path}" class="${t.desk ? 'desk' : t.mobile ? 'mob' : ''}">${t.icon === 'avatar' ? PL.avatarIcon() : PL.icon(t.icon)}<span>${e(t.label)}</span><i class="badge hide" id="bd-${t.path.slice(1)}"></i></button>`).join('')}
        <div class="nav-foot"><span class="nav-av">${e((who || cfg.name).trim().charAt(0).toUpperCase())}</span><span class="grow"><b>${e(who || cfg.name)}</b><small>${e(cfg.name)} portal</small></span>${guest ? '<button class="btn sm" data-act="to-login">Log in</button>' : `<button class="iconbtn" data-act="logout" aria-label="Sign out" title="Sign out">${PL.icon('logout')}</button>`}</div></nav>`;
    view = PL.$('#view'); idx = (history.state && history.state.idx) || 0;
    history.replaceState({ idx }, '', location.hash || '#' + cfg.home);
    if (guest) { PL.inbox.stop?.(); render(); return; }
    cfg.onReady && cfg.onReady(); render(); PL.push && PL.push.boot(); PL.inbox.start();
  };
  PL.badge = (path, n) => { const b = PL.$('#bd-' + path.slice(1)); if (b) { if (b.textContent !== String(n)) { b.textContent = n; b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; } b.classList.toggle('hide', !n); } };

  // Order chat (customer <-> assigned delivery partner). One sheet for both apps; refreshes every 4 s while open.
  PL.chat = { open(url, title, sub) {
    let busy = false, iv = null, last = '';
    const ov = PL.modal(`<div class="ch-head"><span class="ch-ic">${PL.icon('chat')}</span><span><h3>${e(title)}</h3><small class="mute">${e(sub || 'Messages are only for this order.')}</small></span></div>
      <div class="ch-list" id="ch-list" aria-live="polite"><div class="ch-empty">Loading…</div></div>
      <form data-form="chat-send" class="ch-form" data-url="${e(url)}"><input name="body" maxlength="500" placeholder="Type a message" autocomplete="off" aria-label="Message"><button class="btn" type="submit" aria-label="Send">${PL.icon('chev')}</button></form>`,
      { cls: 'ch-ov', onClose: () => { clearInterval(iv); PL.chat.reload = null; } });
    const load = async () => { if (busy) return; busy = true;
      try { const d = await PL.api(url), el = ov.querySelector('#ch-list'); if (!el) return;
        const html = d.messages.length ? d.messages.map((m) => `<div class="ch-m ${m.mine ? 'me' : ''}"><div class="b">${e(m.body)}</div><small>${m.mine ? '' : e(m.from) + ' · '}${PL.time(m.created_at)}${m.mine ? (m.read_at ? ' · Seen' : ' · Sent') : ''}</small></div>`).join('')
          : '<div class="ch-empty">No messages yet. Say where to meet, a gate number or a landmark.</div>';
        if (html !== last) { el.innerHTML = html; last = html; el.scrollTop = el.scrollHeight; }
        const f = ov.querySelector('.ch-form'); f.classList.toggle('hide', !d.can_send);
        if (!d.can_send && !ov.querySelector('.ch-closed')) f.insertAdjacentHTML('afterend', '<p class="small mute center ch-closed">Chat is closed for this order.</p>');
      } catch (x) { const el = ov.querySelector('#ch-list'); if (el && !last) el.innerHTML = `<div class="ch-empty">${e(x.message)}</div>`; } finally { busy = false; } };
    PL.chat.reload = load; load(); iv = setInterval(load, 4000); } };
  PL.forms['chat-send'] = async (f) => { const i = f.querySelector('input'), body = i.value.trim(); if (!body || f.dataset.busy) return; f.dataset.busy = 1;
    try { await PL.post(f.dataset.url, { body }); i.value = ''; PL.chat.reload && await PL.chat.reload(); } catch (x) { PL.toast(x.message, true); } finally { delete f.dataset.busy; i.focus(); } };

  // ---------- Admin brand screen: animated Pakka Local identity (CSS only, light on low-end devices, calm with reduced motion) ----------
  const brandMark = () => `<div class="bm"><span class="bm-ring r1"></span><span class="bm-ring r2"></span><span class="bm-orbit"><i></i></span><div class="bm-card"><img src="/assets/logo.webp" alt="Pakka Local"><span class="bm-shine"></span></div></div>`;
  const brandRoute = () => `<svg class="br" viewBox="0 0 320 70" aria-hidden="true"><path id="br-p" d="M24 46 C 90 6, 140 64, 200 30 S 280 20, 296 40" fill="none"/><path class="br-dash" d="M24 46 C 90 6, 140 64, 200 30 S 280 20, 296 40" fill="none"/>
      <circle class="br-dot" r="6"><animateMotion dur="3.6s" repeatCount="indefinite" rotate="auto"><mpath href="#br-p"/></animateMotion></circle>
      <g class="br-n" transform="translate(24 46)"><circle r="9"/><text y="24">Kitchen</text></g><g class="br-n" transform="translate(200 30)"><circle r="9"/><text y="-16">Rider</text></g><g class="br-n end" transform="translate(296 40)"><circle r="9"/><text y="24">Door</text></g></svg>`;
  function adminLogin(root, { title, blurb }) {
    const feats = [['chart', 'Live orders, revenue and analytics'], ['bike', 'Riders online now, on the map'], ['users', 'Restaurants, riders and customers'], ['shield', 'Every action audited and secure']];
    root.innerHTML = `<div class="auth adm"><aside class="adm-hero"><span class="adm-glow g1"></span><span class="adm-glow g2"></span><span class="adm-grid"></span>
      <div class="adm-in">${brandMark()}<p class="adm-kick">Pakka Local</p><h2 class="adm-h">${['Your', 'neighbourhood,', 'delivered.'].map((w, i) => `<span style="--i:${i}">${w}</span>`).join(' ')}</h2>
        <p class="adm-sub">Control centre for local food delivery: kitchens, riders and customers in one place.</p>${brandRoute()}
        <ul class="adm-f">${feats.map(([i, t], k) => `<li style="--i:${k}">${PL.icon(i)}<span>${e(t)}</span></li>`).join('')}</ul></div></aside>
      <div class="loginbox"><h1>${e(title)}</h1><p class="mute">${e(blurb)}</p>
      <form data-form="login"><label for="lg-p">Username or mobile number</label><div class="field"><input id="lg-p" name="phone" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Username or 98765 43210" required></div>
      <label for="lg-w">Password</label><div class="field"><input id="lg-w" name="password" type="password" autocomplete="current-password" required><button type="button" class="eye" data-act="pw-eye" aria-label="Show password">Show</button></div><div id="mfa" class="hide"><label>Authenticator code</label><input name="totp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6-digit code"></div><button class="btn block lg mt" type="submit">Sign in</button></form>
      <p class="center mt2"><button type="button" class="linkbtn" data-act="adm-forgot">Forgot password?</button></p><p class="small mute mt center">${PL.icon('shield')} Secure admin access. Every action is logged.</p></div></div>`;
  }
  // a short brand moment after signing in (about 1.6 s, tap to skip)
  PL.brandIntro = () => { if (document.querySelector('.adm-intro')) return; const d = document.createElement('div'); d.className = 'adm-intro';
    d.innerHTML = `<span class="adm-glow g1"></span><span class="adm-glow g2"></span><div class="adm-in">${brandMark()}<p class="adm-kick">Welcome back</p><div class="adm-load"><i></i></div></div>`;
    const out = () => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }; d.onclick = out; document.body.append(d); setTimeout(out, 1600); };

  // Staff login (restaurant / rider / admin): accounts are created by an admin, no sign-up.
  PL.staffLogin = (root, { title, blurb }) => {
    const pts = { restaurant: [['receipt', 'New orders ring instantly'], ['chef', 'Kitchen status in one tap'], ['wallet', 'Daily earnings and payouts']], rider: [['bike', 'Delivery offers near you'], ['nav', 'One-tap navigation'], ['wallet', 'Earnings paid next day']], admin: [['chart', 'Live orders and revenue'], ['users', 'Approve riders and restaurants'], ['shield', 'Every action is logged']] }[PL.portal] || [];
    if (PL.portal === 'admin') adminLogin(root, { title, blurb });          // the brand screen; Sign in + Forgot password are wired below
    else root.innerHTML = `<div class="auth"><aside class="auth-art"><img src="/assets/logo.webp" alt=""><h2>${e(title)}</h2><ul>${pts.map(([i, t]) => `<li>${PL.icon(i)}<span>${e(t)}</span></li>`).join('')}</ul></aside>
      <div class="loginbox"><img class="logo" src="/assets/logo.webp" alt="Pakka Local"><h1>${e(title)}</h1><p class="mute">${e(blurb)}</p>
      <form data-form="login">${PL.portal === 'admin' ? '<label for="lg-p">Username or mobile number</label><div class="field"><input id="lg-p" name="phone" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Username or 98765 43210" required></div>' : '<label for="lg-p">Mobile number</label><div class="field pre"><span>+91</span><input id="lg-p" name="phone" inputmode="tel" autocomplete="username" placeholder="98765 43210" required></div>'}
      <label for="lg-w">Password</label><div class="field"><input id="lg-w" name="password" type="password" autocomplete="current-password" required><button type="button" class="eye" data-act="pw-eye" aria-label="Show password">Show</button></div><div id="mfa" class="hide"><label>Authenticator code</label><input name="totp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6-digit code"></div><button class="btn block lg mt" type="submit">Sign in</button></form>
      ${PL.portal === 'admin' ? '<p class="center mt2"><button type="button" class="linkbtn" data-act="adm-forgot">Forgot password?</button></p>' : ''}<p class="small mute mt center">Accounts are created by Pakka Local. Contact the team if you need access.</p></div></div>`;
    PL.actions['adm-forgot'] = () => PL.modal(`<h3>Reset admin password</h3><p class="small mute">Enter your mobile number. We will e-mail a 6-digit code to the address saved on your admin account.</p><form data-form="adm-forgot"><label>Mobile number</label><div class="field ph91"><span class="cc">+91</span><input name="phone" inputmode="numeric" maxlength="10" placeholder="98765 43210" required autocomplete="username"></div><button class="btn block mt" type="submit">Send code</button></form>`);
    PL.forms['adm-forgot'] = async (f) => { const phone = f.phone.value.replace(/\D/g, ''); if (!/^\d{10}$/.test(phone)) return PL.toast('Enter the 10-digit mobile number.', true);
      const r = await PL.run(() => PL.post('/api/auth/admin/reset/request', { phone })); if (!r) return; await PL.closeModalAsync();
      PL.modal(`<h3>Check your e-mail</h3><p class="small mute">${e(r.message)}</p><form data-form="adm-reset" data-p="${phone}"><label>6-digit code</label><input name="code" inputmode="numeric" maxlength="6" required autocomplete="one-time-code"><label>New password (10+ characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password"><button class="btn block mt" type="submit">Set new password</button></form>`); };
    PL.forms['adm-reset'] = async (f) => { const v = PL.form(f); const r = await PL.run(() => PL.post('/api/auth/admin/reset/verify', { phone: f.dataset.p, code: v.code.trim(), password: f.password.value }), 'Password changed. Sign in with the new one.'); if (r) PL.closeModal(); };
    PL.forms.login = async (f) => { const v = PL.form(f); let phone = v.phone.replace(/[\s-]/g, ''); if (/^\d{10}$/.test(phone)) phone = '+91' + phone;
      const body = { portal: PL.portal, password: v.password }; if (PL.portal === 'admin' && !/^\+?\d{10,15}$/.test(phone)) body.username = v.phone.trim(); else body.phone = phone; if (v.totp) body.totp = v.totp;
      try { const r = await PL.post('/api/auth/login', body); PL.setSession(r); ss.del('pl.install.asked.' + PL.portal); history.replaceState({ idx: 0 }, '', location.hash || '#'); if (PL.portal === 'admin') PL.brandIntro(); PL.boot(); }
      catch (err) { if (err.code === 'MFA_REQUIRED') { PL.$('#mfa').classList.remove('hide'); PL.$('#mfa input').focus(); } PL.toast(err.message, !!v.totp || err.code !== 'MFA_REQUIRED'); } };
  };
})();
