(function () {
  const e = PL.esc, rs = PL.rs, S = PL.state; let pending = [];
  const paise = (v) => Math.round(Number(v || 0) * 100);

  // ---------- Pakka Local Restaurant Android app (when the portal runs inside it) ----------
  // The app rings for new orders in the background and on the lock screen. The page hands it the session, lets its
  // alarm-volume ringer play while new orders wait on screen, checks the phone settings, and offers app updates.
  const RN = () => (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.KitchenNative) || null;
  let nsig = '', ringNative = null, ringWant = null;
  const nativeSync = () => { const p = RN(); if (!p) return; const tok = PL.session()?.token || ''; if (tok === nsig) return; nsig = tok;
    p.sync({ token: tok, api: location.origin }).catch(() => {}); };
  const ringFor = (on) => { const p = RN();
    if (!p || ringNative === false) { PL.sound.sync(on); return; }
    if (on === ringWant && ringNative) return; ringWant = on;
    p.ring({ on }).then((x) => { ringNative = x?.ok ? true : null; PL.sound.sync(ringNative ? false : on); if (!ringNative) ringWant = null; })
      .catch(() => { ringNative = false; PL.sound.sync(on); }); };
  PL.hooks.beforeLogout = async () => { const p = RN(); if (p) { nsig = ''; await p.sync({ token: '', api: '' }).catch(() => {}); } };
  // phone settings the ringer needs, with a button to fix each one (read from Android, nothing guessed)
  let bgAt = 0;
  const bgCheck = async () => { const p = RN(); if (!p || Date.now() - bgAt < 8000) return; bgAt = Date.now(); let s; try { s = await p.getStatus(); } catch { return; }
    const rows = [[s.notifications, 'Notifications', 'Needed to ring for new orders', 'notifications'], [s.battery, 'Background running', 'Let the app run without battery restrictions', 'battery'],
      [s.fullScreen !== false, 'Ring on lock screen', 'Allow “Full screen notifications” so orders show over the lock screen', 'fullscreen'], [s.overlay !== false, 'Floating icon', s.sdk >= 33 ? 'Allow “Display over other apps”. If Android says “App was denied access”: App info → ⋮ → Allow restricted settings, then allow again' : 'Allow “Display over other apps” for the round side icon', 'overlay'], [s.running, 'Listening for orders', 'Not running. Tap Restart.', 'restart']];
    const bad = rows.filter((x) => !x[0]);
    S.kbgHtml = bad.length ? `<div class="card" style="border-color:#f3cbc7"><b>Fix these so new orders ring with the phone locked</b>${bad.map(([, t, why, w]) => `<div class="row between mt2" style="gap:10px"><div class="grow"><b class="small" style="color:var(--bad)">✗ ${t}</b><div class="small mute">${why}</div></div><button class="btn sm" data-act="k-fix" data-w="${w}">${w === 'restart' ? 'Restart' : 'Fix'}</button></div>`).join('')}</div>` : '';
    const el = PL.$('#kbg'); if (el && el.innerHTML !== S.kbgHtml) el.innerHTML = S.kbgHtml; };
  PL.actions['k-fix'] = async (el) => { const p = RN(); if (!p) return; if (el.dataset.w === 'restart') { nsig = ''; nativeSync(); bgAt = 0; setTimeout(bgCheck, 1500); return; } await p.openSettings({ what: el.dataset.w }).catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { bgAt = 0; setTimeout(bgCheck, 600); } });
  // app updates (required): restaurant-app/latest.json on our own server
  const upd = { busy: false, shown: false };
  const checkUpdate = async () => { const rn = RN(); if (!rn || upd.shown) return; let cur; try { cur = await rn.appInfo(); } catch { return; }
    let L; try { L = await (await fetch('/restaurant-app/latest.json', { cache: 'no-store' })).json(); } catch { return; }
    if (!L?.versionCode || !L.url || !(L.versionCode > (cur.versionCode || 0))) return; upd.shown = true; upd.L = L; upd.cur = cur;
    const open = () => PL.modal(`<div class="cf upd"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="56" height="56" style="border-radius:14px"></span><h3>Update required</h3>
      <p class="small mute">Pakka Local Restaurant ${e(L.versionName)} is ready (you have ${e(cur.versionName || 'an older version')}).</p>${L.notes?.length ? `<ul class="upd-notes">${L.notes.map((n) => `<li>${e(n)}</li>`).join('')}</ul>` : ''}
      <div class="upd-bar hide" id="upd-bar"><i id="upd-fill"></i></div><p class="small mute hide" id="upd-msg"></p></div><button class="btn block lg mt" id="upd-go" data-act="kupd-go">${PL.icon('refresh')} Download update</button>
      ${PL.updHelp((x) => x)}
      <p class="small mute mt2" style="text-align:center">Android will ask you to confirm <b>Update</b>. You stay signed in.</p>`, { cls: 'upd-ov', onClose: () => setTimeout(open, 300) });
    open(); };
  PL.actions['kupd-go'] = async () => { const rn = RN(); if (!rn || upd.busy) return; const go = PL.$('#upd-go'), bar = PL.$('#upd-bar'), fill = PL.$('#upd-fill'), msg = PL.$('#upd-msg');
    if (upd.cur.versionCode < 4 && PL.updRunning()) { if (msg) { msg.textContent = 'The last download is still finishing. Wait 2 minutes, or tap “Download with browser”.'; msg.classList.remove('hide'); } PL.updHelpOpen(); return; }
    upd.busy = true; PL.updRunning(true); if (go) { go.disabled = true; go.textContent = 'Downloading…'; } bar?.classList.remove('hide'); msg?.classList.add('hide');
    const h = await rn.addListener('updateProgress', (d) => { if (fill && d.pct >= 0) fill.style.width = d.pct + '%'; if (go && d.pct >= 0) go.textContent = `Downloading… ${d.pct}%`; });
    try { await rn.installUpdate({ url: new URL(upd.L.url, location.origin).href }); if (msg) { msg.textContent = 'Tap “Update” on the Android screen.'; msg.classList.remove('hide'); } if (go) { go.disabled = false; go.innerHTML = `${PL.icon('refresh')} Download again`; } bar?.classList.add('hide'); PL.updHelpOpen(); }
    catch (x) { if (msg) { msg.textContent = x?.code === 'NEED_PERMISSION' ? 'Turn on “Allow from this source” for Pakka Local Restaurant, come back, then tap Download update again.' : (x?.message || 'Download failed. Check your internet and try again.'); msg.classList.remove('hide'); }
      if (go) { go.disabled = false; go.innerHTML = `${PL.icon('refresh')} Download update`; } bar?.classList.add('hide'); if (x?.code !== 'NEED_PERMISSION') PL.updHelpOpen(); }
    finally { h?.remove?.(); upd.busy = false; PL.updRunning(false); } };
  PL.actions['upd-web'] = () => PL.updWeb(upd.L.url);

  // ---------- real-time alerts (1s poll; backend is the authority) ----------
  // One alert card at a time, docked above the bottom navigation. Every PLACED order stays in the queue (and in the
  // "New" tab) until the server says it is no longer PLACED; the queue only changes which one is shown.
  let curId = null, collapsed = false;
  const setAlertSpace = (box) => document.documentElement.style.setProperty('--alert-h', box.classList.contains('hide') ? '0px' : box.offsetHeight + 'px');
  async function alertTick() {
    let d, list; try { d = await PL.api('/api/restaurant/orders'); list = d.orders; } catch { return; }
    S.timeout = d.accept_timeout_sec; S.skew = Date.parse(d.server_time) - Date.now();      // server clock is the reference
    pending = list.filter((o) => o.status === 'PLACED').sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);   // oldest first: it has waited longest
    PL.badge('/orders', pending.length);
    const snap = {}; for (const x of list) snap[x.id] = { st: x.status, rider: x.rider?.name || null, code: String(x.order_code).slice(-6) };
    if (S.snap) for (const [id, x] of Object.entries(snap)) { const p = S.snap[id]; if (!p) continue;
      const msg = !p.rider && x.rider ? `Delivery partner ${x.rider} is coming for #${x.code}` : p.st !== 'PICKED_UP' && x.st === 'PICKED_UP' ? `#${x.code} picked up by the delivery partner` : p.st !== 'DELIVERED' && x.st === 'DELIVERED' ? `#${x.code} delivered` : p.st !== 'CANCELLED' && x.st === 'CANCELLED' ? `#${x.code} was cancelled by Pakka Local` : null;
      if (msg) { PL.chime(); PL.toast(msg, x.st === 'CANCELLED' ? true : 'ok'); } }
    const sig = Object.entries(snap).map(([id, x]) => `${id}:${x.st}:${x.rider || ''}`).join('|');
    if (S.ordSig != null && sig !== S.ordSig && /^#\/(orders)?$|^$/.test(location.hash) && !document.querySelector('.ov [role=dialog]') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) PL.rerender();
    S.ordSig = sig; S.snap = snap;
    if (S.prevN != null && pending.length > S.prevN) { try { navigator.vibrate?.([220, 120, 220]); } catch {} }
    S.prevN = pending.length; document.title = pending.length ? `(${pending.length}) New order · Pakka Local` : 'Restaurant · Pakka Local';
    const box = PL.$('#alerts'); if (!box) return;
    box.classList.add('rq');
    let i = pending.findIndex((o) => o.id === curId); if (i < 0) i = 0;
    const o = pending[i]; curId = o ? o.id : null; if (!o) collapsed = false;
    const n = pending.length;
    const soundBtn = PL.sound.unlocked ? '' : `<button class="btn ghost sm block mt2" data-act="sound-on">${PL.icon('sound', 'width="18" height="18"')} Tap here to turn on the ring</button>`;
    const html = !o ? '' : collapsed
      ? `<div class="card rq-bar" role="status"><span class="dot"></span><b class="grow">${n} new order${n > 1 ? 's' : ''} waiting</b><button class="btn sm" data-act="rq-expand">Show</button></div>`
      : `<div class="card" role="alertdialog" aria-label="New order ${i + 1} of ${n}">
      <div class="row between"><b>New order${n > 1 ? ` <span class="mute">· ${i + 1} of ${n}</span>` : ''}</b><div class="row" style="gap:4px">${n > 1 ? `<button class="iconbtn" data-act="rq-prev" aria-label="Previous order" ${i === 0 ? 'disabled' : ''}>‹</button><button class="iconbtn" data-act="rq-next" aria-label="Next order" ${i === n - 1 ? 'disabled' : ''}>›</button>` : ''}<button class="iconbtn" data-act="rq-collapse" aria-label="Minimise alert" title="Minimise">${PL.icon('x')}</button></div></div>
      ${n > 1 ? `<div class="rq-list" role="tablist">${pending.map((p, k) => `<button role="tab" aria-selected="${k === i}" class="${k === i ? 'on' : ''}" data-act="rq-pick" data-id="${p.id}">${e(String(p.order_code).slice(-6))} · ${rs(p.total_items_paise)}</button>`).join('')}</div>` : ''}
      <div class="row between mt2 wrap">${PL.code(o.order_code)}<span class="small mute">Placed ${e(PL.time(o.placed_at || o.created_at))}</span></div>
      <div class="timer" data-placed="${e(o.placed_at || o.created_at)}" aria-live="polite"></div>
      <div class="rq-items">${o.items.map((it) => `<div class="kv"><span>${it.qty} × ${e(it.name)}</span><span class="mute small">~${it.prep_time_min} min</span></div>`).join('')}</div>
      <div class="kv tot"><span>Order amount</span><span>${rs(o.total_items_paise)}</span></div><div class="small mute">${o.pl_offer ? "Pakka Local 3rd-order offer: the amount for this order goes to Pakka Local, you receive ₹0" : `You receive ${rs(o.payout_paise)} after commission`}</div>
      ${soundBtn}<div class="row mt2"><button class="btn danger grow" data-act="reject" data-id="${o.id}">Reject</button><button class="btn green grow" data-act="accept" data-id="${o.id}">${PL.icon('check')} Accept</button></div></div>`;
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
    // on the Orders screen the "New orders" box is the alert (same buttons); the pop-up is for the other screens. The ring plays everywhere.
    const onOrders = document.body.dataset.route === '/orders';
    box.classList.toggle('hide', !n || onOrders); setAlertSpace(box); ringFor(n > 0); nativeSync(); bgCheck(); paintTimers();
    const sb = PL.$('#k-sound'); if (sb) sb.classList.toggle('hide', PL.sound.unlocked);
  }
  // Response timer. The limit is the admin setting "restaurant_accept_timeout_min"; with no setting only the waiting time is shown.
  // Only the text is updated each second (the card itself is not redrawn, so buttons never move under a finger).
  const mmss = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  function paintTimers() { const now = Date.now() + (S.skew || 0);
    document.querySelectorAll('[data-placed]').forEach((el) => { const waited = Math.max(0, Math.floor((now - Date.parse(el.dataset.placed)) / 1000));
      if (!S.timeout) { el.className = 'timer'; const m = Math.floor(waited / 60), long = m >= 1440 ? `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h` : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
        el.innerHTML = `${PL.icon('clock', 'width="16" height="16"')} Waiting ${waited < 60 ? 'less than a minute' : long}`; el.classList.toggle('over', m >= 30); return; }
      const left = S.timeout - waited, pct = Math.max(0, Math.min(100, (left / S.timeout) * 100));
      el.className = 'timer ' + (left <= 0 ? 'over' : left <= 60 ? 'soon' : '');
      el.innerHTML = left > 0 ? `<span>${PL.icon('clock', 'width="16" height="16"')} Respond within <b>${mmss(left)}</b></span><i style="width:${pct}%"></i>` : `<span>${PL.icon('clock', 'width="16" height="16"')} Response time passed ${mmss(-left)} ago. Accept or reject now.</span>`; }); }
  setInterval(paintTimers, 1000);
  const move = (d) => { const i = pending.findIndex((o) => o.id === curId); const nx = pending[Math.min(pending.length - 1, Math.max(0, i + d))]; if (nx) curId = nx.id; alertTick(); };
  PL.actions['rq-prev'] = () => move(-1);
  PL.actions['rq-next'] = () => move(1);
  PL.actions['rq-pick'] = (el) => { curId = Number(el.dataset.id); alertTick(); };
  PL.actions['rq-collapse'] = () => { collapsed = true; alertTick(); };
  PL.actions['rq-expand'] = () => { collapsed = false; alertTick(); };
  addEventListener('resize', () => { const b = PL.$('#alerts'); if (b) setAlertSpace(b); });
  PL.actions['sound-on'] = async () => { await PL.sound.enable(); alertTick(); };
  // one tap: accept and start cooking (the customer sees both steps); if the second step fails the order still shows under Cooking
  PL.actions.accept = (el) => PL.busy(el, async () => { const id = el.dataset.id; const r = await PL.run(() => PL.post(`/api/restaurant/orders/${id}/accept`));
    if (r) { await PL.post(`/api/restaurant/orders/${id}/preparing`).catch(() => {}); PL.toast('Order accepted. Start cooking!'); } await alertTick(); PL.rerender(); });
  PL.actions.reject = (el) => PL.modal(`<h3>Reject this order?</h3><p class="small mute">The customer is notified and a refund is started.</p><form data-form="reject" data-id="${el.dataset.id}"><label>Reason</label><select name="reason" required><option value="">Choose a reason</option>${['Items unavailable', 'Restaurant too busy', 'Restaurant temporarily closed', 'Technical issue', 'Other'].map((r) => `<option>${r}</option>`).join('')}</select><label>Details (optional)</label><textarea name="note" maxlength="300"></textarea><button class="btn danger block mt" type="submit">Reject order</button></form>`);
  PL.forms.reject = async (f) => { const v = PL.form(f); const r = await PL.run(() => PL.post(`/api/restaurant/orders/${f.dataset.id}/reject`, { reason: v.reason, note: v.note }), 'Order rejected'); if (r) { PL.closeModal(); await alertTick(); setTimeout(PL.rerender, 80); } };
  PL.actions.step = (el) => PL.busy(el, async () => { await PL.run(() => PL.post(`/api/restaurant/orders/${el.dataset.id}/${el.dataset.step}`), el.dataset.step === 'ready' ? 'Food is ready. Give the code to the rider.' : 'Cooking started'); PL.rerender(); });

  // ---------- orders + open/close ----------
  PL.actions['toggle-open'] = async () => { S.et = null; const me = await PL.api('/api/restaurant/me'); if (!me.status.is_open && !hasLoc(me.restaurant)) { PL.toast('Add your restaurant location first. It is required before opening.', 'info'); return PL.actions['loc-open'](); } if (!me.status.is_open) { const r = await PL.run(() => PL.post('/api/restaurant/status', { open: true }), 'Restaurant is open'); if (r) PL.rerender(); return; }
    PL.modal(`<h3>Close restaurant</h3><p class="small mute">Customers can’t order while you’re closed.</p><form data-form="close"><label class="row" style="font-weight:700"><input type="radio" name="mode" value="auto" checked style="width:22px;min-height:22px"> Reopen automatically after</label>
      <div class="grid" style="grid-template-columns:repeat(3,1fr)"><div><label>Days</label><input name="days" type="number" min="0" max="30" value="0"></div><div><label>Hours</label><input name="hours" type="number" min="0" max="23" value="1"></div><div><label>Minutes</label><input name="minutes" type="number" min="0" max="59" value="0"></div></div>
      <label class="row mt" style="font-weight:700"><input type="radio" name="mode" value="manual" style="width:22px;min-height:22px"> Stay closed until I reopen manually</label><button class="btn block mt" type="submit">Close restaurant</button></form>`); };
  PL.forms.close = async (f) => { const v = PL.form(f); const b = { open: false, mode: v.mode }; if (v.mode === 'auto') Object.assign(b, { days: +v.days || 0, hours: +v.hours || 0, minutes: +v.minutes || 0 });
    const r = await PL.run(() => PL.post('/api/restaurant/status', b), 'Restaurant closed'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 80); } };
  // ---------- orders: one screen, three boxes, two taps (Accept -> Food is ready). No tabs. ----------
  const COOK = ['ACCEPTED', 'PREPARING'], PAST = ['PICKED_UP', 'DELIVERED', 'REJECTED', 'CANCELLED'];
  const sc = (o) => '#' + e(String(o.order_code).slice(-6));
  // full order ID + rider on every card, so several orders at once are never mixed up
  const ids = (o, riderTxt) => `<div class="k-ids"><span><small>Order ID</small><b>${e(o.order_code)}</b></span><span class="${o.rider ? 'on' : ''}"><small>Rider</small><b>${PL.icon('bike')}${o.rider ? e(o.rider.name) : riderTxt}</b>${o.rider?.vehicle ? `<small class="k-veh">${e(o.rider.vehicle)}</small>` : ''}</span></div>
      ${o.rider?.phone ? `<a class="btn ghost sm k-call" href="tel:${e(o.rider.phone)}">${PL.icon('phone', 'width="16" height="16"')} Call ${e(String(o.rider.name || 'rider').split(' ')[0])}</a>` : ''}`;
  const itemsList = (o) => `<ul class="k-items">${o.items.map((i) => `<li><b>${i.qty}×</b><span>${e(i.name)}</span></li>`).join('')}</ul>`;
  const newCard = (o) => `<div class="k-card k-new"><div class="k-top"><b class="k-code">${sc(o)}</b><span class="timer" data-placed="${e(o.placed_at || o.created_at)}"></span></div>
      ${ids(o, 'Assigned after you accept')}${itemsList(o)}<div class="k-pay"><span>You get</span><b>${rs(o.payout_paise)}</b></div>${o.pl_offer ? '<div class="small mute">Pakka Local 3rd-order offer: the amount for this order goes to Pakka Local.</div>' : ""}
      <div class="k-acts"><button class="btn danger" data-act="reject" data-id="${o.id}">Reject</button><button class="btn green lg" data-act="accept" data-id="${o.id}">${PL.icon('check')} Accept</button></div></div>`;
  const cookCard = (o) => `<div class="k-card k-cook"><div class="k-top"><b class="k-code">${sc(o)}</b><span class="small mute">Accepted ${e(PL.ago(o.created_at))}</span></div>
      ${ids(o, 'Finding a rider…')}${itemsList(o)}<button class="btn block lg k-big" data-act="step" data-step="ready" data-id="${o.id}">${PL.icon('box')} Food is ready</button></div>`;
  const readyCard = (o) => `<div class="k-card k-ready"><div class="k-top"><b class="k-code">${sc(o)}</b><span class="k-rider">${PL.icon('bike')} ${o.rider ? `${e(o.rider.name)} is coming` : 'Finding a rider…'}</span></div>
      ${ids(o, 'Finding a rider…')}${itemsList(o)}<div class="k-pick"><span>Give this code to the rider</span><div class="k-otp">${String(o.pickup_otp || '').split('').map((d) => `<i>${e(d)}</i>`).join('')}</div></div></div>`;
  const pastRow = (o) => `<div class="k-past"><div class="grow"><b>${e(o.order_code)}</b> <span class="small mute">${e(PL.dt(o.created_at))}</span><div class="small">${o.items.map((i) => `${i.qty}× ${e(i.name)}`).join(', ')}</div>
      ${o.rejection_reason ? `<div class="small" style="color:var(--bad)">${o.status === 'CANCELLED' ? '' : 'Rejected: '}${e(o.rejection_reason)}${o.refund ? ' ' + PL.chip(o.refund) : ''}</div>` : ''}${['PICKED_UP', 'DELIVERED'].includes(o.status) && o.rider ? `<div class="small mute">${o.status === 'DELIVERED' ? 'Delivered' : 'Picked up'} by ${e(o.rider.name)}</div>` : ''}</div>
      <div class="right">${PL.chip(o.status)}<div class="small mt2">${['REJECTED', 'CANCELLED'].includes(o.status) ? '' : rs(o.payout_paise)}</div></div></div>`;
  const anyCard = (o) => (o.status === 'PLACED' ? newCard(o) : COOK.includes(o.status) ? cookCard(o) : o.status === 'READY' ? readyCard(o) : `<div class="k-card">${pastRow(o)}</div>`);
  const box = (cls, title, hint, list, card, emptyText) => `<section class="k-sec ${cls}"><div class="k-h"><h2>${title}</h2><span class="k-n">${list.length}</span></div><p class="k-hint">${hint}</p>
      ${list.length ? `<div class="k-list">${list.map(card).join('')}</div>` : `<div class="k-empty">${emptyText}</div>`}</section>`;
  // today's earnings change only when an order is delivered: refresh at most every 30 s, not on every 2 s order refresh
  const earnToday = async () => { if (!S.et || Date.now() - S.et.t > 30000) { try { S.et = { t: Date.now(), d: (await PL.api('/api/restaurant/earnings')).today }; } catch { S.et = S.et || { t: Date.now(), d: null }; } } return S.et.d; };
  const headCard = (me, today) => { const st = me.status, r = me.restaurant;
    return `<div class="card r-head"><div class="row">${PL.img(r.logo_path, 'r-logo')}<div class="grow"><h2 class="ellip">${e(r.name)}</h2><div class="small mute">${today ? `Earned today <b style="color:var(--ok)">${rs(today.payout_paise)}</b>` : e(r.cuisine || '')}</div></div>
      <div class="r-open ${st.is_open ? 'on' : ''}"><span><i></i>${st.is_open ? 'Open' : 'Closed'}</span><button class="sw ${st.is_open ? 'on' : ''}" data-act="toggle-open" aria-label="${st.is_open ? 'Close restaurant' : 'Open restaurant'}"><i></i></button></div></div>
      ${!st.is_open ? `<div class="small mute mt2">${st.reopen_mode === 'auto' && st.reopen_at ? `Temporarily closed · reopens automatically ${whenOpen(st.reopen_at)}` : 'Customers can’t order until you reopen.'}</div>` : ''}
      <button class="r-cust small mt2" data-act="hours-open">${custLine(me)} <u>Hours</u></button></div>`; };
  // ---------- restaurant location (required before opening): GPS, map pin or typed coordinates + full address ----------
  const hasLoc = (r) => r.pickup_lat != null && !!r.location_confirmed_at;
  const locCard = () => `<div class="card r-loc"><div class="row" style="gap:12px;align-items:flex-start"><span class="r-loc-ic">${PL.icon('pin')}</span><div class="grow"><b>Add your restaurant location</b>
    <div class="small mute">Required before customers can order. Riders use it to find you, and customers see the right distance and delivery time.</div></div></div>
    <button class="btn block mt2" data-act="loc-open">${PL.icon('pin', 'width="18" height="18"')} Set location</button></div>`;
  PL.actions['loc-open'] = async () => { const r = (await PL.api('/api/restaurant/me')).restaurant;
    PL.locPicker({ title: 'Restaurant location', current: { lat: r.pickup_lat, lng: r.pickup_lng, source: r.location_source, address: { line: r.address, building: r.addr_building, area: r.addr_area, city: r.addr_city, state: r.addr_state, pin: r.addr_pin } },
      save: (b) => PL.run(() => PL.put('/api/restaurant/location', b), 'Restaurant location saved') }); };
  const SRC = { gps: 'phone GPS', map: 'map pin', manual: 'typed coordinates', admin: 'set by Pakka Local' };

  // ---------- opening hours (Asia/Kolkata): each day on/off with its own times; past midnight allowed ----------
  const t12 = (hm) => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
  const whenOpen = (iso) => { if (!iso) return ''; const d = new Date(iso), now = new Date(), tm = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    const day = (x) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); const tmr = new Date(now.getTime() + 864e5);
    return day(d) === day(now) ? `today ${tm}` : day(d) === day(tmr) ? `tomorrow ${tm}` : `${d.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' })} ${tm}`; };
  const hoursRow = (d) => `<div class="r-hrow ${d.closed ? 'off' : ''}" data-dow="${d.dow}"><label class="r-hday"><input type="checkbox" name="on${d.dow}" ${d.closed ? '' : 'checked'}> ${d.name}</label>
    <div class="r-htimes"><input type="time" name="o${d.dow}" value="${e(d.open || '10:00')}" aria-label="${d.name} opens"><span>to</span><input type="time" name="c${d.dow}" value="${e(d.close || '22:00')}" aria-label="${d.name} closes"></div><span class="r-hclosed">Closed</span></div>`;
  PL.actions['hours-open'] = async () => { const { days } = await PL.api('/api/restaurant/hours'); const order = [1, 2, 3, 4, 5, 6, 0].map((i) => days[i]);
    PL.modal(`<h3>Opening hours</h3><p class="small mute">India time. Untick a day to stay closed. A closing time earlier than the opening time means you close after midnight (e.g. 6:00 PM to 2:00 AM).</p>
      <form data-form="hours">${order.map(hoursRow).join('')}<button type="button" class="btn ghost sm mt2" data-act="hrs-copy">Copy Monday’s hours to every open day</button><button class="btn block mt" type="submit">Save hours</button></form>`); };
  document.addEventListener('change', (ev) => { const row = ev.target.closest('.r-hrow'); if (row && ev.target.type === 'checkbox') row.classList.toggle('off', !ev.target.checked); });
  PL.actions['hrs-copy'] = (el) => { const f = el.closest('form'), o = f.o1.value, c = f.c1.value; for (let i = 0; i < 7; i++) if (f['on' + i].checked) { f['o' + i].value = o; f['c' + i].value = c; } PL.toast('Copied. Check and save.'); };
  PL.forms.hours = async (f) => { const days = [0, 1, 2, 3, 4, 5, 6].map((dow) => f['on' + dow].checked ? { dow, closed: false, open: f['o' + dow].value, close: f['c' + dow].value } : { dow, closed: true });
    if (days.every((d) => d.closed)) { const go = await PL.confirm('Closed every day?', 'Save anyway', { text: 'Customers will not be able to order on any day until you set opening hours again.', danger: false }); if (!go) return; }
    const r = await PL.run(() => PL.put('/api/restaurant/hours', { days }), 'Opening hours saved'); if (r) { await PL.closeModalAsync(); PL.rerender(); } };
  // what customers see right now, in words (the dashboard shows this under the Open switch)
  const custLine = (me) => { const a = me.availability || {}, t = a.today;
    const today = t ? (t.closed ? 'Closed today' : `Today ${t12(t.open)} – ${t12(t.close)}`) : 'No opening hours set';
    if (a.open) return `<span class="ok-t">Customers can order now</span> · ${today}`;
    if (a.reason === 'outside_hours') return `<span class="bad-t">Switch is on, but you are outside your opening hours</span> — customers see Closed${a.next_open_at ? `, opens ${whenOpen(a.next_open_at)}` : ''}. ${today}`;
    if (a.reason === 'no_location') return '<span class="bad-t">Customers can’t order until your location is set</span>';
    if (a.reason === 'hidden') return '<span class="bad-t">Hidden from customers by Pakka Local</span>';
    return `Customers see Closed. ${today}`; };

  async function orders() {
    const [me, { orders }, today] = await Promise.all([PL.api('/api/restaurant/me'), PL.api('/api/restaurant/orders'), earnToday()]);
    const warn = !me.restaurant.admin_visible || !me.restaurant.approved ? '<div class="banner warn">Pakka Local has hidden your restaurant from customers. Contact support.</div>' : '';
    const fresh = orders.filter((o) => o.status === 'PLACED').sort((a, b) => a.id - b.id), cook = orders.filter((o) => COOK.includes(o.status)).sort((a, b) => a.id - b.id), ready = orders.filter((o) => o.status === 'READY').sort((a, b) => a.id - b.id);
    const dayKey = (t) => new Date(String(t).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(t) ? '' : 'Z')).toDateString(), todayKey = new Date().toDateString();
    const doneToday = orders.filter((o) => PAST.includes(o.status) && dayKey(o.created_at) === todayKey).length;
    const onWay = orders.filter((o) => o.status === 'PICKED_UP').sort((a, b) => a.id - b.id), delivered = orders.filter((o) => o.status === 'DELIVERED' && dayKey(o.created_at) === todayKey).length;
    // one glance: how many orders are at each step right now
    const strip = `<div class="k-strip">${[['s-new', 'New', fresh.length, 'new'], ['s-cook', 'Cooking', cook.length, 'cook'], ['s-ready', 'Ready', ready.length, 'ready'], ['s-way', 'On the way', onWay.length, 'way'], ['', 'Delivered today', delivered, 'done']]
      .map(([id, t, n, c]) => `<button type="button" class="k-st ${c} ${n ? 'has' : ''}" ${id ? `data-act="k-jump" data-to="${id}"` : 'data-act="go" data-path="/past"'}><b>${n}</b><span>${t}</span></button>`).join('')}</div>`;
    const wayCard = (o) => `<div class="k-card k-way"><div class="k-top"><b class="k-code">${sc(o)}</b><span class="k-rider">${PL.icon('bike')} ${o.rider ? e(o.rider.name) : 'Delivery partner'} · on the way</span></div>${ids(o, '—')}<div class="small mute">${o.items.map((i) => `${i.qty}× ${e(i.name)}`).join(', ')}</div></div>`;
    const r0 = me.restaurant, noLoc = !hasLoc(r0);
    return `${warn}${RN() ? `<div id="kbg">${S.kbgHtml || ''}</div>` : ''}${noLoc ? locCard() : ''}${!RN() && /Android/i.test(navigator.userAgent) ? `<div class="card row" style="gap:12px;align-items:center"><img src="/assets/icon-192.png" alt="" width="48" height="48" style="border-radius:12px"><div class="grow"><b>Get the Pakka Local Restaurant app</b><div class="small mute">New orders ring at full volume until you accept them, even with the phone locked.</div></div><a class="btn sm" href="/restaurant-app/PakkaRestaurant.apk" download>Download</a></div>` : ''}${S.push === 'on' || RN() ? '' : PL.push.card('restaurant')}${headCard(me, today)}
      <button id="k-sound" class="btn block mt2 ${!PL.sound.unlocked ? '' : 'hide'}" data-act="sound-on">${PL.icon('sound')} Sound is off on this device — tap to turn on the order ring</button>
      ${strip}<div class="k-board">
      ${box('s-new', 'New orders', 'Check the items, then tap Accept. Cooking starts right away.', fresh, newCard, me.status.is_open ? 'No new orders. New orders ring and appear here.' : 'You are closed. Open the restaurant to get orders.')}
      ${box('s-cook', 'Cooking', 'When the food is packed, tap “Food is ready”.', cook, cookCard, 'Nothing cooking right now.')}
      ${box('s-ready', 'Ready – give code to rider', 'Show the code to the rider when they arrive. It moves to “On the way” once picked up.', ready, readyCard, 'No orders waiting for pickup.')}
      ${onWay.length ? box('s-way', 'On the way to the customer', 'Picked up. You will see it under Delivered when the customer gets it.', onWay, wayCard, '') : ''}</div>
      <button class="k-pastlink" data-act="go" data-path="/past">${PL.icon('receipt')}<span class="grow"><b>Past orders</b><small>${doneToday} finished today · picked up, delivered and rejected orders</small></span>${PL.icon('chev')}</button>`;
  }
  PL.actions['k-jump'] = (el) => document.querySelector('.k-sec.' + el.dataset.to)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  async function past() { const { orders } = await PL.api('/api/restaurant/orders'); const list = orders.filter((o) => PAST.includes(o.status));
    return `<p class="small mute">Your last ${list.length} finished orders (picked up, delivered or rejected).</p>${list.map((o) => `<div class="card">${pastRow(o)}</div>`).join('') || '<div class="empty">No past orders yet.</div>'}`; }
  // deep link target for notification taps
  async function oneOrder({ id }) { try { const { order } = await PL.api('/api/restaurant/orders/' + id); return `<div class="k-board">${anyCard(order)}</div><button class="btn ghost block mt" data-act="go" data-path="/orders">All orders</button>`; } catch { return '<div class="empty">That order was not found.<br><button class="btn mt" data-act="go" data-path="/orders">Back to orders</button></div>'; } }

  // ---------- menu ----------
  async function menu() { const { items, categories } = await PL.api('/api/restaurant/menu'); const known = new Set(categories.map((c) => c.id)), noPhoto = items.filter((i) => !i.image_path && i.available).length;
    const row = (i) => `<div class="r-dish ${i.available ? '' : 'off'}">${PL.dishImg(i, 'r-dimg')}<div class="grow"><b class="ellip" style="display:block">${e(i.name)}</b><div class="small mute">${i.diet ? `<span class="diet ${i.diet}" title="${{ veg: 'Veg', nonveg: 'Non-veg', egg: 'Contains egg' }[i.diet]}"></span> ` : ''}${i.base_price_paise ? rs(i.base_price_paise) : 'No price yet'} · ${i.prep_time_min} min</div><div class="row" style="gap:4px;margin-top:4px">${i.available ? '<span class="chip ok">In stock</span>' : i.base_price_paise ? '<span class="chip bad">Sold out</span>' : '<span class="chip warn">Set the price to show it</span>'}${PL.hasDishPic(i) ? '' : `<span class="chip warn">${i.available ? 'Photo needed' : 'No photo'}</span>`}</div></div>
      <div class="r-dact"><button class="sw ${i.available ? 'on' : ''}" data-act="item-avail" data-id="${i.id}" data-v="${i.available ? 0 : 1}" aria-label="${i.available ? 'Mark ' + e(i.name) + ' sold out' : 'Mark ' + e(i.name) + ' available'}"><i></i></button><button class="btn ghost sm" data-act="item-edit" data-id="${i.id}">Edit</button></div></div>`;
    const groups = [...categories.map((c) => [c.name, items.filter((i) => i.category_id === c.id)]), [categories.length ? 'Uncategorised' : '', items.filter((i) => !known.has(i.category_id))]].filter((g) => g[1].length);
    return `${noPhoto ? `<div class="banner warn">${noPhoto} dish${noPhoto > 1 ? 'es are' : ' is'} shown without a photo (added before photos became required). Add photos so customers can see them; new dishes need a photo before they can be shown.</div>` : ''}<div class="row between"><h2>Menu</h2><div class="row"><button class="btn ghost sm" data-act="cats">Categories</button><button class="btn sm" data-act="item-edit">${PL.icon('plus', 'width="18" height="18"')} Add item</button></div></div><p class="small mute mt2">${items.length} dish${items.length === 1 ? '' : 'es'} · ${items.filter((i) => !i.available).length} sold out. Use the switch to mark a dish sold out instantly.</p>${PL.groupSwitch(items, categories, '/api/restaurant/menu/group-available')}<div class="mt2">${groups.map(([n, l]) => (n ? `<div class="sec">${e(n)}</div>` : '') + `<div class="r-menu">${l.map(row).join('')}</div>`).join('') || '<div class="empty">Add your first item.</div>'}</div>`; }
  PL.actions.cats = async () => { const { categories } = await PL.api('/api/restaurant/menu');
    PL.modal(`<h3>Menu categories</h3>${categories.map((c) => `<div class="card row"><div class="grow"><b>${e(c.name)}</b></div><button class="btn ghost sm" data-act="cat-rename" data-id="${c.id}" data-n="${e(c.name)}">Rename</button><button class="btn danger sm" data-act="cat-del" data-id="${c.id}">Delete</button></div>`).join('') || '<p class="mute">No categories yet (e.g. Starters, Mains, Drinks).</p>'}
      <div class="sec">Quick add</div><div class="chips">${(await PL.api('/api/restaurant/category-presets')).presets.filter((p) => !categories.some((c) => c.name.toLowerCase() === p.toLowerCase())).map((p) => `<button class="chipbtn" data-act="cat-preset" data-n="${e(p)}">+ ${e(p)}</button>`).join('') || '<span class="small mute">All suggested categories are added.</span>'}</div>
      <div class="sec">Your own category</div><form data-form="cat" class="row"><input name="name" placeholder="e.g. Chef’s specials" maxlength="40" required><button class="btn" type="submit">Add</button></form>`); };
  PL.actions['cat-preset'] = async (el) => { const r = await PL.run(() => PL.post('/api/restaurant/categories', { name: el.dataset.n, sort_order: 50 }), `${el.dataset.n} added`); if (r) { PL.closeModal(); setTimeout(() => { PL.rerender(); PL.actions.cats(); }, 120); } };
  PL.forms.cat = async (f) => { const r = await PL.run(() => PL.post('/api/restaurant/categories', { name: PL.form(f).name, sort_order: 50 }), 'Category added'); if (r) { PL.closeModal(); setTimeout(() => { PL.rerender(); PL.actions.cats(); }, 120); } };
  PL.actions['cat-rename'] = (el) => PL.modal(`<h3>Rename category</h3><form data-form="cat-ren" data-id="${el.dataset.id}"><input name="name" value="${e(el.dataset.n)}" maxlength="40" required><button class="btn block mt" type="submit">Save</button></form>`);
  PL.forms['cat-ren'] = async (f) => { const r = await PL.run(() => PL.put('/api/restaurant/categories/' + f.dataset.id, { name: PL.form(f).name }), 'Saved'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 100); } };
  PL.actions['cat-del'] = async (el) => { if (!(await PL.confirm('Delete this category? Items stay on the menu, uncategorised.', 'Delete'))) return; const r = await PL.run(() => PL.api('/api/restaurant/categories/' + el.dataset.id, { method: 'DELETE' }), 'Deleted'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 100); } };
  PL.actions['item-edit'] = async (el) => { const it = el.dataset.id ? (await PL.api('/api/restaurant/menu')).items.find((x) => x.id === Number(el.dataset.id)) : {};
    PL.modal(`<h3>${it.id ? 'Edit' : 'Add'} item</h3><form data-form="item" data-id="${it.id || ''}"><label>Name</label><input name="name" value="${e(it.name || '')}" required maxlength="80"><label>Description</label><textarea name="description" maxlength="300">${e(it.description || '')}</textarea>
      <div class="grid g2"><div><label>Your price (₹)</label><input name="price" inputmode="decimal" value="${it.base_price_paise ? it.base_price_paise / 100 : ''}" required></div><div><label>Cooking time (min)</label><input name="prep" type="number" min="1" max="180" value="${it.prep_time_min || 15}" required></div></div>
      <label>Food type <span class="small mute">(shown to customers)</span></label><div class="chips" role="radiogroup">${[['', 'Not set'], ['veg', 'Veg'], ['nonveg', 'Non-veg'], ['egg', 'Contains egg']].map(([v, l]) => `<label class="chipbtn"><input type="radio" name="diet" value="${v}" ${(it.diet || '') === v ? 'checked' : ''} style="width:auto;min-height:0;margin-right:6px">${l}</label>`).join('')}</div><label>Category</label><select name="category"><option value="">No category</option>${(await PL.api('/api/restaurant/menu')).categories.map((c) => `<option value="${c.id}" ${it.category_id === c.id ? 'selected' : ''}>${e(c.name)}</option>`).join('')}</select><label>Photo ${PL.hasDishPic(it) ? '' : '<span class="chip warn">required to show the dish</span>'}</label>${PL.hasDishPic(it) ? PL.dishImg(it, 'thumb lg') : ''}<input type="file" name="image" accept="image/jpeg,image/png,image/webp"><p class="small mute">JPG, PNG or WebP, up to 3 MB. A clear photo of the actual dish.</p><label class="row" style="font-weight:600"><input type="checkbox" name="available" ${it.available !== 0 || !it.base_price_paise ? 'checked' : ''} style="width:22px;min-height:22px"> Available</label><button class="btn block mt" type="submit">Save</button>${it.id ? `<button type="button" class="btn danger block mt2" data-act="item-del" data-id="${it.id}">Delete item</button>` : ''}</form>`); };
  PL.forms.item = async (f) => { const v = PL.form(f), file = f.image.files[0]; let image; if (file && !/^image\/(jpeg|png|webp)$/.test(file.type)) return PL.toast('Use a JPG, PNG or WebP photo.', true); try { if (file) image = await PL.readFile(file, { photo: true }); } catch (x) { return PL.toast(x.message, true); }
    const b = { name: v.name, description: v.description, base_price_paise: paise(v.price), prep_time_min: +v.prep, available: !!f.available.checked, category_id: v.category ? Number(v.category) : null, diet: v.diet || null, image };
    const r = await PL.run(() => (f.dataset.id ? PL.put('/api/restaurant/menu/' + f.dataset.id, b) : PL.post('/api/restaurant/menu', b)), 'Saved'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 80); } };
  PL.actions['item-del'] = async (el) => { if (!(await PL.confirm('Delete this item?', 'Delete'))) return; const r = await PL.run(() => PL.api('/api/restaurant/menu/' + el.dataset.id, { method: 'DELETE' }), 'Deleted'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 80); } };
  PL.actions['item-avail'] = async (el) => { el.classList.toggle('on', el.dataset.v === '1'); const it = (await PL.api('/api/restaurant/menu')).items.find((x) => x.id === Number(el.dataset.id)); await PL.run(() => PL.put('/api/restaurant/menu/' + it.id, { name: it.name, available: el.dataset.v === '1' }), el.dataset.v === '1' ? `${it.name} is available` : `${it.name} marked sold out`); PL.rerender(); };

  // ---------- earnings ----------
  const dayName = (d, i) => (i === 0 ? 'Today' : i === 1 ? 'Yesterday' : new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }));
  async function earnings() { const d = await PL.api('/api/restaurant/earnings'), t = d.today, y = d.yesterday;
    const max = Math.max(1, ...d.daily.map((x) => x.payout_paise));
    return `<div class="e-hero"><span>You earn today</span><b>${rs(t.payout_paise)}</b><div class="e-sub"><span><b>${t.orders}</b> order${t.orders === 1 ? '' : 's'} delivered</span><span>Sales <b>${rs(t.sales_paise)}</b></span><span>Commission <b>${rs(t.commission_paise)}</b></span></div></div>
      <p class="small mute">Yesterday you earned <b>${rs(y.payout_paise)}</b> from ${y.orders} order${y.orders === 1 ? '' : 's'}. Earnings count when an order is delivered (India time).</p>
      <div class="sec">Last 14 days</div><div class="card">${d.daily.map((x, i) => `<div class="dayrow"><span class="dn">${dayName(x.date, i)}</span><span class="bar"><i style="width:${(100 * x.payout_paise / max).toFixed(1)}%"></i></span><span class="right"><b>${rs(x.payout_paise)}</b><div class="small mute">${x.orders} order${x.orders === 1 ? '' : 's'} · sales ${rs(x.sales_paise)} − ${rs(x.commission_paise)}</div></span></div>`).join('')}</div>
      <div class="sec">Balance</div>${PL.balanceCards(d.balance, `<div class="stat"><div class="v">${rs(d.sales_paise)}</div><div class="l">All-time sales</div></div><div class="stat"><div class="v">${rs(d.commission_paise)}</div><div class="l">All-time commission</div></div>`)}
      <button class="btn block mt" data-act="cashout-new" data-ep="/api/restaurant/cashouts" data-methods="${e(d.methods.join(','))}" data-avail="${d.balance.available}" ${d.balance.available < 100 ? 'disabled' : ''}>Request cashout</button>
      <div class="sec">Cashouts</div>${PL.cashoutList(d.cashouts)}<div class="sec">Delivered orders</div>${d.orders.map((o) => `<div class="card"><div class="row between"><span>${PL.code(o.order_code)}</span><b>${rs(o.restaurant_payout_paise)}</b></div><div class="small mute">Sales ${rs(o.items_base_paise)} − commission ${rs(o.commission_paise)} · ${PL.dt(o.updated_at)}</div></div>`).join('') || '<div class="empty">Earnings appear after orders are delivered.</div>'}`; }

  // ---------- more: search, surge, profile ----------
  async function more() { const me = await PL.api('/api/restaurant/me'); const r = me.restaurant;
    return `<div class="card row">${PL.img(r.logo_path)}<div class="grow"><h3>${e(r.name)}</h3><div class="small mute">${e(r.address || '')}</div></div></div>
      <div class="card"><h3>Find an order</h3><form data-form="osearch" class="row mt2"><input name="code" placeholder="PL20261104A1B2C3" required style="text-transform:uppercase"><button class="btn" type="submit">Search</button></form><div id="sres"></div></div>

      <button class="card row" style="width:100%;text-align:left;cursor:pointer" data-act="loc-open"><span style="color:var(--brand)">${PL.icon('pin')}</span><div class="grow"><b>Restaurant location</b><div class="small mute">${hasLoc(r) ? `${e([r.addr_building, r.addr_area, r.addr_city].filter(Boolean).join(', ') || 'Set')} · ${SRC[r.location_source] || 'confirmed'}` : '<span style="color:var(--bad)">Required: not set yet</span>'}</div></div></button>
      ${hasLoc(r) ? `<div class="card flat r-locmap" id="r-locmap"></div>` : ''}
      <button class="card row" style="width:100%;text-align:left;cursor:pointer" data-act="hours-open"><span style="color:var(--brand)">${PL.icon('clock')}</span><div class="grow"><b>Opening hours</b><div class="small mute">${custLine(me)}</div></div></button>
      <button class="card row" style="width:100%;text-align:left;cursor:pointer" data-act="edit-profile"><span style="color:var(--brand)">${PL.icon('shop')}</span><div class="grow"><b>Restaurant profile</b><div class="small mute">Name, address, contact, photos</div></div></button>${PL.push.card('restaurant')}<button class="btn ghost block mt" data-act="logout">Sign out</button>`; }
  PL.forms.osearch = async (f) => { const code = PL.form(f).code.trim().toUpperCase(); try { const { order: o } = await PL.api('/api/restaurant/orders/by-code/' + encodeURIComponent(code));
    PL.$('#sres').innerHTML = `<div class="mt2"><div class="row between">${PL.code(o.order_code)}${PL.chip(o.status)}</div>${o.items.map((i) => `<div class="kv"><span>${i.qty} × ${e(i.name)}</span></div>`).join('')}<div class="small mute">Payout ${rs(o.payout_paise)}</div>${o.events.map((x) => `<div class="small mute">${PL.dt(x.created_at)} · ${e(x.event_type.replace(/_/g, ' ').toLowerCase())}</div>`).join('')}</div>`; } catch (x) { PL.$('#sres').innerHTML = `<div class="banner bad mt2">${e(x.message)}</div>`; } };
  PL.actions['edit-profile'] = async () => { const r = (await PL.api('/api/restaurant/me')).restaurant;
    PL.modal(`<h3>Restaurant profile</h3><form data-form="profile"><label>Name</label><input name="name" value="${e(r.name)}" required><label>Cuisine</label><input name="cuisine" value="${e(r.cuisine || '')}"><label>Description</label><textarea name="description">${e(r.description || '')}</textarea><label>Notes for customers</label><input name="operating_info" maxlength="200" value="${e(r.operating_info || '')}" placeholder="e.g. Pure veg kitchen"><p class="small mute">Address: More → Restaurant location. Opening hours: More → Opening hours.</p><label>Contact phone</label><input name="phone" value="${e(r.phone || '')}"><label>Logo</label><input type="file" name="logo" accept="image/*"><label>Cover photo</label><input type="file" name="image" accept="image/*"><button class="btn block mt" type="submit">Save</button></form>`); };
  PL.forms.profile = async (f) => { const v = PL.form(f); let logo, image; try { if (f.logo.files[0]) logo = await PL.readFile(f.logo.files[0], { max: 600 }); if (f.image.files[0]) image = await PL.readFile(f.image.files[0], { photo: true }); } catch (x) { return PL.toast(x.message, true); }
    const r = await PL.run(() => PL.put('/api/restaurant/me', { ...v, logo, image }), 'Profile saved'); if (r) { PL.closeModal(); setTimeout(PL.rerender, 80); } };
  // (restaurant surge-charge requests were removed)

  // No mute button: new-order alerts always ring once sound is allowed. An old "muted" choice from the removed button is cleared.
  try { if (localStorage.getItem('pl.sound') === '0') localStorage.removeItem('pl.sound'); } catch {}
  PL.start({ portal: 'restaurant', name: 'Restaurant', home: '/orders', loginView: (root) => PL.staffLogin(root, { title: 'Restaurant portal', blurb: 'Manage your menu, orders and payouts.' }),
    tabs: [{ path: '/orders', label: 'Orders', icon: 'orders' }, { path: '/menu', label: 'Menu', icon: 'menu' }, { path: '/earnings', label: 'Earnings', icon: 'wallet' }, { path: '/more', label: 'More', icon: 'gear' }],
    onReady: () => { nativeSync(); setTimeout(checkUpdate, 1500); alertTick(); const iv = setInterval(alertTick, 1000); PL.hooks.stop = [() => { clearInterval(iv); const b = PL.$('#alerts'); if (b) { b.innerHTML = ''; b.dataset.h = ''; b.classList.add('hide'); setAlertSpace(b); } }]; },
    routes: { '/orders': { title: 'Orders', render: orders, poll: 2000, skel: 'dash', after: () => alertTick() }, '/order/:id': { title: 'Order', render: oneOrder, poll: 2000 }, '/past': { title: 'Past orders', render: past, poll: 10000 }, '/menu': { title: 'Menu', render: menu }, '/earnings': { title: 'Earnings', render: earnings, poll: 5000, skel: 'dash' }, '/more': { title: 'More', render: more, after: () => { const el = document.getElementById('r-locmap'); if (el) PL.api('/api/restaurant/me').then((m) => PL.locPreview(el, m.restaurant.pickup_lat, m.restaurant.pickup_lng)); } } } });
})();
