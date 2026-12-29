(function () {
  const e = PL.esc, rs = PL.rs, S = PL.state, t = PL.tr; S.dismissed = new Set(); S.me = null; S.chk = {};
  try { localStorage.setItem('pl.sound', '1'); } catch {}      // riders always get the new-offer sound (no mute button)
  // Pakka Rider Android app: tell the native side when the rider is online / on a delivery, so offers, ringing,
  // the floating side icon and delivery location keep working while the app is in the background.
  // In a normal browser there is no native side and nothing happens.
  const RN = () => (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.RiderNative) || null;
  // Offer ringing: in the Pakka Rider app (1.11+) the phone's own ringer plays at alarm volume, loops and vibrates until
  // Accept / Not now (same sound as on the lock screen). Older apps and the browser use the page sound.
  let ringNative = null, ringWant = null;
  const ringFor = (on) => { const p = RN();
    if (!p || ringNative === false) { PL.sound.sync(on); return; }
    if (on === ringWant && ringNative) return; ringWant = on;
    p.ring({ on }).then((r) => { ringNative = r?.ok ? true : null; PL.sound.sync(ringNative ? false : on); if (!ringNative) ringWant = null; })
      .catch(() => { ringNative = false; PL.sound.sync(on); }); };
  let nsig = '';
  // ---------- in-app update (Pakka Rider APK) ----------
  // On every app start the app compares its own version with /rider-app/latest.json. If a newer APK is there it offers
  // "Download update": the app downloads it and Android shows its normal "Update" screen (no uninstall, sign-in kept).
  // required: true in latest.json hides "Later" so the rider must update before continuing.
  const upd = { busy: false, shown: false };
  const updBox = (L, cur) => `<div class="cf upd"><span class="cf-ic" style="background:none"><img src="/assets/icon-192.png" alt="" width="56" height="56" style="border-radius:14px"></span>
      <h3>${L.required ? t('Update required') : t('Update available')}</h3><p class="small mute">${t('Pakka Rider {x} is ready (you have {y}).', { x: e(L.versionName), y: e(cur.versionName || t('an older version')) })}${L.required ? ' ' + t('Please update to continue.') : ''}</p>
      ${L.notes?.length ? `<ul class="upd-notes">${L.notes.map((n) => `<li>${e(n)}</li>`).join('')}</ul>` : ''}
      <div class="upd-bar hide" id="upd-bar"><i id="upd-fill"></i></div><p class="small mute hide" id="upd-msg"></p></div>
    <button class="btn block lg mt" id="upd-go" data-act="upd-go">${PL.icon('refresh')} ${t('Download update')}</button>${cur.old ? '' : PL.updHelp(t)}${L.required ? '' : `<button class="btn ghost block mt2" data-act="close-modal">${t('Later')}</button>`}
    <p class="small mute mt2" style="text-align:center">${t('Android will ask you to confirm Update. You stay signed in.')}</p>`;
  const checkUpdate = async () => {
    const rn = RN(); if (!rn || upd.shown) return;
    // v1.8 and older have no updater inside: they still get the box, and the download opens in the phone's browser
    let cur; try { cur = typeof rn.appInfo === 'function' ? await rn.appInfo() : null; } catch { cur = null; }
    if (!cur) cur = { versionCode: 9, versionName: '', old: true };
    let L; try { L = await (await fetch('/rider-app/latest.json', { cache: 'no-store' })).json(); } catch { return; }
    if (!L?.versionCode || !L.url || !(L.versionCode > (cur.versionCode || 0))) return;
    L.required = true;      // every update is required: no 'Later' (riders must be on the latest app to take deliveries)
    upd.shown = true; upd.L = L; upd.cur = cur;
    const open = () => PL.modal(updBox(L, cur), { cls: 'upd-ov', onClose: () => { if (L.required) setTimeout(open, 300); else upd.shown = false; } });
    open();
  };
  PL.actions['upd-go'] = async () => { const rn = RN(); if (!rn || upd.busy) return;
    const go = PL.$('#upd-go'), bar = PL.$('#upd-bar'), fill = PL.$('#upd-fill'), msg = PL.$('#upd-msg');
    if (upd.cur.old) {      // older app: a www. link leaves the app, so the phone's browser downloads the APK
      location.href = 'https://www.pakkalocal.online' + new URL(upd.L.url, location.origin).pathname;
      if (msg) { msg.textContent = t('Your browser is downloading the update. When it finishes, tap Open, then Update. If Android asks, allow installs from your browser.'); msg.classList.remove('hide'); }
      if (go) go.innerHTML = `${PL.icon('refresh')} ${t('Download again')}`; return; }
    if (upd.cur.versionCode < 16 && PL.updRunning()) { if (msg) { msg.textContent = t('The last download is still finishing. Wait 2 minutes, or tap “Download with browser”.'); msg.classList.remove('hide'); } PL.updHelpOpen(); return; }
    upd.busy = true; PL.updRunning(true);
    if (go) { go.disabled = true; go.textContent = t('Downloading…'); } bar?.classList.remove('hide'); msg?.classList.add('hide');
    const h = await rn.addListener('updateProgress', (d) => { if (fill && d.pct >= 0) fill.style.width = d.pct + '%'; if (go && d.pct >= 0) go.textContent = `${t('Downloading…')} ${d.pct}%`; });
    try { await rn.installUpdate({ url: new URL(upd.L.url, location.origin).href }); if (msg) { msg.textContent = t('Tap “Update” on the Android screen'); msg.classList.remove('hide'); } if (go) { go.disabled = false; go.innerHTML = `${PL.icon('refresh')} ${t('Download again')}`; } bar?.classList.add('hide'); PL.updHelpOpen(); }
    catch (x) { const need = x?.code === 'NEED_PERMISSION'; if (msg) { msg.textContent = need ? t('Turn on “Allow from this source” for Pakka Rider, come back, then tap Download update again.') : (x?.message || t('Download failed. Check your internet and try again.')); msg.classList.remove('hide'); }
      if (go) { go.disabled = false; go.innerHTML = `${PL.icon('refresh')} ${t('Download update')}`; } bar?.classList.add('hide'); if (!need) PL.updHelpOpen(); }
    finally { h?.remove?.(); upd.busy = false; PL.updRunning(false); } };
  PL.actions['upd-web'] = () => PL.updWeb(upd.L.url);
  setTimeout(checkUpdate, 1500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !upd.shown) checkUpdate(); });
  PL.hooks.beforeLogout = async () => { if (S.fcmTok) { await PL.post('/api/push/fcm/remove', { token: S.fcmTok }).catch(() => {}); S.fcmTok = S.fcmSent = null; } };      // this phone stops getting this rider's pushes
  // "Background check" (app only): what the phone allows, with a button to fix each item. Read from Android, nothing is guessed.
  const MAKERS = { xiaomi: 'Xiaomi / Redmi / POCO', redmi: 'Redmi', poco: 'POCO', oppo: 'OPPO', realme: 'realme', oneplus: 'OnePlus', vivo: 'vivo', iqoo: 'iQOO', huawei: 'Huawei', honor: 'Honor', samsung: 'Samsung', motorola: 'Motorola', infinix: 'Infinix', tecno: 'TECNO' };
  let bgAt = 0;
  const bgCheck = async (force) => { const p = RN(); if (!p || (!force && Date.now() - bgAt < 5000)) return; bgAt = Date.now();
    let s; try { s = await p.getStatus(); } catch { return; }
    if (s.notifications === undefined) { S.bgBad = true; const h = `<div class="card flat small"><b>${t('Update Pakka Rider')}</b><div class="mute mt2">${t('Install the latest Pakka Rider app (1.3 or newer) for the background check and more reliable background alerts.')}</div></div>`; S.bgHtml = h; const el = PL.$('#bgcheck'); if (el && el.innerHTML !== h) el.innerHTML = h; return; }
    const online = !!S.me?.is_online, active = S.last?.active?.length || 0;
    const rows = [[s.locationOn && s.locationPermission, 'Location', s.locationOn ? 'Allow location for Pakka Rider' : 'Turn on your phone’s Location', 'location'],
      [s.notifications, 'Notifications', 'Needed to ring for new offers', 'notifications'],
      [s.battery, 'Background running', 'Allow Pakka Rider to run without battery restrictions', 'battery'],
      [s.fullScreen !== false, 'Ring on lock screen', 'Allow “Full screen notifications” so offers ring and show over the lock screen like a call', 'fullscreen'],
      [s.overlay, 'Floating icon', s.sdk >= 33 ? 'If Android says “App was denied access”: App info → ⋮ → Allow restricted settings, then allow again' : 'Allow “Display over other apps”', 'overlay'],
      [!(online || active) || s.running, 'Running in background', 'Not running. Tap Restart.', 'restart']].map(([ok, a, b, w]) => [ok, t(a), t(b), w]);
    const bad = rows.filter((r) => !r[0]); S.bgBad = bad.length > 0; const maker = Object.keys(MAKERS).find((k) => (s.maker || '').includes(k));
    const tip = maker ? `<div class="small mute mt2">${t('{x} phones can also stop apps on their own: open App info → Battery and turn on Allow background activity / Auto-launch for Pakka Rider.', { x: MAKERS[maker] })}</div><button class="btn ghost sm mt2" data-act="bg-fix" data-w="app">${t('Open App info')}</button>` : '';
    const html = !bad.length
      ? `<div class="card flat row" style="gap:10px"><span style="color:var(--ok)">${PL.icon('check')}</span><div class="grow"><b>${t('Background alerts ready')}</b><div class="small mute">${online ? t('Offers ring and your location updates even when you switch apps or lock the phone.') : t('Go online to start receiving offers in the background.')}</div>${tip ? `<details class="small mt2"><summary>${t('{x} phone tips', { x: MAKERS[maker] })}</summary>${tip}</details>` : ''}</div></div>`
      : `<div class="card" style="border-color:#f3cbc7"><b>${t('Background check')}</b><div class="small mute">${t('Fix these so offers keep ringing when you use other apps or lock the phone.')}</div>${rows.map(([ok, nm, why, w]) => `<div class="row between mt2" style="align-items:flex-start;gap:10px"><div class="grow"><b class="small" style="color:${ok ? 'var(--ok)' : 'var(--bad)'}">${ok ? '✓' : '✗'} ${nm}</b>${ok ? '' : `<div class="small mute">${why}</div>`}</div>${ok ? '' : `<button class="btn sm" data-act="bg-fix" data-w="${w}">${w === 'restart' ? t('Restart') : t('Fix')}</button>`}</div>`).join('')}${tip}</div>`;
    S.bgHtml = html; const el = PL.$('#bgcheck'); if (el && el.innerHTML !== html) el.innerHTML = html; };
  PL.actions['bg-fix'] = async (el) => { const p = RN(); if (!p) return; const w = el.dataset.w;
    if (w === 'restart') { nativeSync(true); setTimeout(() => bgCheck(true), 1500); return; }
    await p.openSettings({ what: w }).catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); setTimeout(() => bgCheck(true), 600); } });
  const nativeSync = (force) => { const p = RN(); if (!p) return; const s = PL.session(); const online = !!S.me?.is_online, active = S.last?.active?.length || 0, tok = s?.token || '';
    const sig = [online, active, tok].join('|'); if (sig === nsig && !force) return; nsig = sig;
    p.sync({ online, active, token: tok, api: location.origin }).catch(() => {});
    if (tok && p.getPushToken) p.getPushToken().then((r) => { if (r?.token && S.fcmSent !== r.token + tok) PL.post('/api/push/fcm', { token: r.token, label: 'Pakka Rider app' }).then(() => { S.fcmSent = r.token + tok; S.fcmTok = r.token; }).catch(() => {}); }).catch(() => {}); };

  // restaurant -> customer distance: by road when measured, otherwise the straight line between the two saved points (labelled)
  const tripTxt = (o) => (o.trip ? (o.trip.by_road ? `${o.trip.km} km by road · ` : `~${o.trip.km} km (straight line) · `) : o.distance_km ? o.distance_km + ' km · ' : '');
  const detail = (o, full) => `<div class="row between"><div>${PL.code(o.order_code)}</div><span class="d-fee">${rs(o.fee_paise)}<small>${t('you earn')}</small></span></div>${pickNote(o)}
    <div class="small mute">${tripTxt(o)}${o.eta_at ? t('Customer expects ~{x}', { x: PL.time(o.eta_at) }) : ''}</div>
    <div class="sec">${t('Pickup')}</div><b>${e(o.restaurant.name)}</b><div class="small">${e(o.restaurant.address || '')}</div><div class="row wrap mt2">${PL.mapsBtn(o.restaurant.maps_link, t('Navigate'))}${o.restaurant.phone ? `<a class="btn ghost sm" href="tel:${e(o.restaurant.phone)}">${PL.icon('phone', 'width="18" height="18"')} ${t('Call')}</a>` : ''}</div>
    <div class="sec">${t('Items')}</div>${o.items.map((i) => `<div class="kv"><span>${i.qty} × ${e(i.name)}</span></div>`).join('')}
    <div class="sec">${t('Drop-off')}</div>${o.destination.area_only ? `<b>${e(o.destination.text)}</b><div class="small mute">${t('Exact address, phone number and instructions appear after you accept.')}</div>`
      : destCard(o)}`;
  // Assigned delivery: where exactly to go. Coordinates and the navigation link come only from the server for the assigned rider.
  function destCard(o) { const d = o.destination, cell = (v, l) => (v ? `<div><b>${e(v)}</b><span>${l}</span></div>` : '');
    const line = (ic, label, v) => (v ? `<div class="dest-line">${PL.icon(ic, 'width="18" height="18"')}<div><span class="small mute">${label}</span><div>${e(v)}</div></div></div>` : '');
    const has = d.lat != null && d.lng != null, coords = has ? `${(+d.lat).toFixed(6)},${(+d.lng).toFixed(6)}` : '';
    return `<div class="dest-card"><div class="small mute">${e(o.customer.name || t('Customer'))}${d.label ? ' · ' + e({ home: 'Home', hostel: 'Hostel', pg: 'PG', college: 'College', other: 'Other' }[d.label] || d.label) : ''}</div>
      <div class="place">${e(d.place_name || d.building || d.text || 'Customer location')}</div>${d.place_name && d.building ? `<div class="small">${e(d.building)}</div>` : ''}
      ${d.block || d.floor || d.room ? `<div class="dest-grid">${cell(d.block, t('Block'))}${cell(d.floor, t('Floor'))}${cell(d.room, t('Room'))}</div>` : ''}
      ${line('pin', t('Gate / entrance'), d.entrance)}${line('shop', t('Landmark'), d.landmark)}${line('bell', t('Instructions'), o.instructions)}
      ${d.nav_url ? `<a class="btn block nav-btn" href="${e(d.nav_url)}" target="_blank" rel="noopener" data-nav>${PL.icon('pin')} ${t('NAVIGATE IN GOOGLE MAPS')}</a>`
        : `<div class="banner warn mt2" style="margin-bottom:0">${t('This order has no usable GPS point. Call the customer for directions.')}</div>`}
      ${has ? `<div class="coords"><span>GPS ${coords}${d.accuracy_m != null ? ` · ±${Math.round(d.accuracy_m)} m` : ''}</span><span class="row" style="gap:4px"><button class="copy" data-act="copy" data-v="${coords}">${t('Copy GPS')}</button>${d.nav_url ? `<button class="copy" data-act="copy" data-v="${e(d.nav_url)}">${t('Copy link')}</button>` : ''}</span></div>` : ''}
      ${o.customer.phone ? `<a class="btn ghost block mt2" href="tel:${e(o.customer.phone)}">${PL.icon('phone', 'width="18" height="18"')} ${t('Call customer')}</a>` : ''}</div>`; }

  // ---------- offers: alert layer, 1s poll ----------
  // One offer card at a time, docked above the bottom navigation (same queue layout as the restaurant portal).
  // Every open offer stays in the queue and in "Available offers" on the Deliveries tab; the queue only changes which one is shown.
  let curId = null, collapsed = false;
  const setAlertSpace = (box) => document.documentElement.style.setProperty('--alert-h', box.classList.contains('hide') ? '0px' : box.offsetHeight + 'px');
  // the only partner online cannot turn orders down (the server refuses it too); he can take as many as he wants
  const soleNote = () => (S.last?.sole ? `<div class="r-sole">${PL.icon('info', 'width="18" height="18"')}<span><b>${t('You’re the only delivery partner online.')}</b> ${t('Please accept every order. You can take as many as you want at once.')}</span></div>` : '');
  const notNow = (o, cls = 'btn ghost grow') => (S.last?.sole ? '' : `<button class="${cls}" data-act="dismiss" data-id="${o.id}">${t('Not now')}</button>`);
  const onWay = (o) => (o.on_the_way ? `<div class="d-onway">${PL.icon('nav')}<span><b>${t('On your way')}</b> · ${t('restaurant {a} km and drop-off {b} km from your current delivery', { a: o.on_the_way.pickup_km, b: o.on_the_way.drop_km })}</span></div>` : '');
  // swipe to accept: drag the knob to the end (or tap / press Enter on it). Stops accidental taps from a pocket or while riding.
  const swipe = (o) => `<div class="r-swipe" data-id="${o.id}"><span class="r-swipe-t">${t('Swipe to accept')} · ${rs(o.fee_paise)}</span><button class="r-knob" data-act="claim" data-id="${o.id}" aria-label="${t('Accept')} ${rs(o.fee_paise)}">${PL.icon('chev')}</button></div>`;
  const itemsN = (o) => { const n = o.items.reduce((k, i) => k + i.qty, 0); return n === 1 ? t('1 item') : t('{n} items', { n }); };
  const alertHtml = (o, i, n) => { const km = kmOf(o);
    return `<div class="r-alert" role="alertdialog" aria-label="${t('New order!')}">
      <div class="r-al-top">${n > 1 ? `<button class="r-al-nav" data-act="rq-prev" aria-label="${t('Previous order')}" ${i === 0 ? 'disabled' : ''}>‹</button>` : '<span></span>'}
        <span class="r-al-tag">${n > 1 ? t('New order {i} of {n}', { i: i + 1, n }) : t('New order!')}</span>
        <span class="row" style="gap:6px">${n > 1 ? `<button class="r-al-nav" data-act="rq-next" aria-label="${t('Next order')}" ${i === n - 1 ? 'disabled' : ''}>›</button>` : ''}<button class="r-al-nav" data-act="rq-collapse" aria-label="${t('Minimise')}">${PL.icon('x', 'width="18" height="18"')}</button></span></div>
      <div class="r-al-pulse"><span class="r-al-ring"></span><span class="r-al-ring b"></span><span class="r-al-ic">${PL.icon('bike', 'width="40" height="40"')}</span></div>
      <div class="r-al-amt"><small>${t('You earn')}</small><b>${rs(o.fee_paise)}</b>${km != null ? `<span>${km} km · ${itemsN(o)}</span>` : `<span>${itemsN(o)}</span>`}</div>
      ${pickNote(o)}${onWay(o)}
      <div class="r-al-route"><div><span class="r-al-dot a">${PL.icon('shop', 'width="18" height="18"')}</span><div><small>${t('Pickup')}</small><b>${e(o.restaurant.name)}</b><span>${e(o.restaurant.address || '')}</span></div></div>
        <div><span class="r-al-dot b">${PL.icon('pin', 'width="18" height="18"')}</span><div><small>${t('Drop-off')}</small><b>${e(o.destination.text || t('Customer'))}</b><span>${o.eta_at ? t('expected ~{x}', { x: PL.time(o.eta_at) }) : ''}</span></div></div></div>
      <div class="r-al-note">${t('Address, phone and map open after you accept.')}</div>
      ${PL.sound.unlocked ? '' : `<button class="r-al-snd" data-act="sound-on">${PL.icon('sound', 'width="18" height="18"')} ${t('Tap to turn on the alert sound')}</button>`}
      ${soleNote()}
      <div class="r-al-foot">${swipe(o)}${notNow(o, 'r-al-no')}</div></div>`; };
  async function tick() {
    let d; try { d = await PL.api('/api/rider/offers'); } catch { return; }
    S.last = d; PL.track?.sync?.(d.active.length || (S.me?.is_online ? 1 : 0)); nativeSync(); bgCheck();      // share location while online or delivering
    const offers = d.offers.filter((o) => !S.dismissed.has(o.id)); PL.badge('/jobs', d.active.length + offers.length);
    if (S.prevN != null && offers.length > S.prevN) { try { navigator.vibrate?.([250, 120, 250, 120, 250]); } catch {} } S.prevN = offers.length;
    const box = PL.$('#alerts'); if (!box) return;
    box.classList.add('rq');
    let i = offers.findIndex((o) => o.id === curId); if (i < 0) i = 0;
    const o = offers[i], n = offers.length; curId = o ? o.id : null; if (!o) collapsed = false;
    const html = !o ? '' : collapsed
      ? `<div class="card rq-bar" role="status"><span class="dot"></span><b class="grow">${n > 1 ? t('{n} orders waiting', { n }) : t('1 order waiting')}</b><button class="btn sm" data-act="rq-expand">${t('Show')}</button></div>`
      : alertHtml(o, i, n);
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
    box.classList.toggle('hide', !n); box.classList.toggle('full', !!o && !collapsed); document.body.classList.toggle('r-alerting', !!o && !collapsed); setAlertSpace(box); ringFor(n > 0);
  }
  const move = (dlt) => { const offers = (S.last?.offers || []).filter((o) => !S.dismissed.has(o.id)); const i = offers.findIndex((o) => o.id === curId); const nx = offers[Math.min(offers.length - 1, Math.max(0, i + dlt))]; if (nx) curId = nx.id; tick(); };
  PL.actions['rq-prev'] = () => move(-1);
  PL.actions['rq-next'] = () => move(1);
  PL.actions['act-pick'] = (el) => { S.actSel = Number(el.dataset.id); PL.rerender(); window.scrollTo(0, 0); };
  PL.actions['rq-pick'] = (el) => { curId = Number(el.dataset.id); tick(); };
  PL.actions['rq-collapse'] = () => { collapsed = true; tick(); };
  PL.actions['rq-expand'] = () => { collapsed = false; tick(); };
  addEventListener('resize', () => { const b = PL.$('#alerts'); if (b) setAlertSpace(b); });
  PL.actions['sound-on'] = async () => { await PL.sound.enable(); tick(); };
  // swipe: drag the knob past 80% of the track to accept; let go earlier and it slides back. A plain tap still accepts
  // (keyboard / screen readers), but a drag that did not reach the end never does.
  let drag = null, eatClick = false;
  document.addEventListener('pointerdown', (ev) => { const k = ev.target.closest?.('.r-knob'); if (!k || k.disabled) return;
    const w = k.parentElement, max = w.clientWidth - k.offsetWidth - 10; w.style.setProperty('--sw-w', w.clientWidth + 'px');
    drag = { k, w, x0: ev.clientX, max, dx: 0 }; k.classList.add('drag'); try { k.setPointerCapture(ev.pointerId); } catch {} });
  document.addEventListener('pointermove', (ev) => { if (!drag) return; drag.dx = Math.max(0, Math.min(drag.max, ev.clientX - drag.x0));
    drag.k.style.transform = `translateX(${drag.dx}px)`; drag.w.querySelector('.r-swipe-t').style.opacity = String(1 - drag.dx / drag.max * .8); });
  const endDrag = () => { if (!drag) return; const { k, w, dx, max } = drag; drag = null; k.classList.remove('drag');
    w.querySelector('.r-swipe-t').style.opacity = '';
    if (dx < 8) { k.style.transform = ''; return; }        // a tap: the click that follows accepts
    eatClick = true; setTimeout(() => { eatClick = false; }, 400);
    if (dx >= max * 0.8) { k.style.transform = ''; try { navigator.vibrate?.(40); } catch {} PL.actions.claim(k); } else k.style.transform = ''; };
  document.addEventListener('pointerup', endDrag); document.addEventListener('pointercancel', endDrag);
  document.addEventListener('click', (ev) => { if (eatClick && ev.target.closest?.('.r-knob')) { ev.stopPropagation(); ev.preventDefault(); eatClick = false; } }, true);
  // one accept request per order at a time: a double tap (or the pop-up and the list together) must not send a second one
  const claiming = new Set();
  PL.actions.claim = async (el) => {
    const id = Number(el.dataset.id); if (claiming.has(id)) return; claiming.add(id);
    document.querySelectorAll(`[data-act="claim"][data-id="${id}"]`).forEach((b) => { b.disabled = true; if (!b.classList.contains('r-knob')) b.textContent = t('Accepting…'); });
    document.querySelectorAll(`.r-swipe[data-id="${id}"]`).forEach((w) => w.classList.add('done'));
    try { const r = await PL.run(() => PL.post(`/api/rider/orders/${id}/accept`), t('Order accepted')); await tick(); if (r) PL.go('/jobs'); else PL.rerender(); }
    finally { claiming.delete(id); }
  };
  // "Not now" needs a reason (Pakka Local sees it; turning down many offers is reviewed). The offer keeps ringing until it is sent.
  const WHY = [['too_far', 'Too far'], ['low_pay', 'Payout too low'], ['busy', 'Busy with another order'], ['break', 'Taking a break'], ['vehicle', 'Vehicle or fuel problem'], ['weather', 'Bad weather / unsafe'], ['other', 'Other']].map(([k, l]) => [k, t(l)]);
  PL.actions.dismiss = (el) => PL.modal(`<h3>${t('Why not this one?')}</h3><p class="small mute">${t('Pick a reason. Pakka Local uses it to send better orders.')}</p>
    <form data-form="dismiss" data-id="${el.dataset.id}"><div class="why-list">${WHY.map(([k, l]) => `<label class="why"><input type="radio" name="reason" value="${k}" required><span>${l}</span></label>`).join('')}</div>
    <label class="mt2">${t('Details')} <span class="mute">${t('(needed for “Other”)')}</span></label><input name="note" maxlength="200" placeholder="${t('e.g. tyre puncture')}">
    <div class="row mt"><button type="button" class="btn ghost grow" data-act="close-modal">${t('Back to order')}</button><button class="btn danger grow" type="submit">${t('Turn down')}</button></div></form>`);
  PL.forms.dismiss = async (f) => { const v = PL.form(f), id = Number(f.dataset.id);
    if (!v.reason) return PL.toast('Pick a reason.', true); if (v.reason === 'other' && String(v.note || '').trim().length < 3) return PL.toast('Write the reason in a few words.', true);
    const r = await PL.run(() => PL.post(`/api/rider/orders/${id}/dismiss`, { reason: v.reason, note: v.note || undefined })); if (!r) return;
    S.dismissed.add(id); await PL.closeModalAsync(); tick(); };

  // ---------- online switch ----------
  const sw = () => (S.me && !S.me.can_take_orders ? '' : `<button class="sw ${S.me?.is_online ? 'on' : ''}${S.me?.is_online && S.lastAct?.length ? ' locked' : ''}" id="onl" data-act="online" aria-label="Online or offline"><span>${S.me?.is_online ? t('Online') : t('Offline')}</span><i></i></button>`) + PL.langBtn();
  async function refreshMe() { try { S.me = (await PL.api('/api/rider/me')).rider; const s = PL.$('#side'); if (s) s.innerHTML = sw(); nativeSync(); } catch {} }
  // Location must be allowed before going online (and staying online): a rider who cannot share location is never shown as available.
  // App: read from Android. Browser: the Permissions API, then one real location request. Returns null when OK, else what to fix.
  const locProblem = async (ask) => { const p = RN();
    if (p) { try { const s = await p.getStatus(); if (!s.locationOn) return [t('Turn on Location'), t('Your phone’s Location (GPS) is off. Turn it on in quick settings, then go online.'), 'location']; if (!s.locationPermission) return [t('Allow location'), t('Pakka Rider needs location permission (“Allow all the time” is best) to show you offers and share delivery progress.'), 'location']; } catch {} return null; }
    if (!navigator.geolocation) return ['Location not available', 'This browser cannot share location. Use the Pakka Rider app or Chrome.', null];
    try { const st = (await navigator.permissions?.query({ name: 'geolocation' }))?.state; if (st === 'denied') return ['Location is blocked', 'Allow location for this site: tap the lock icon next to the web address → Permissions → Location → Allow, then try again.', null]; if (st === 'granted' || !ask) return null; } catch { if (!ask) return null; }
    return new Promise((ok) => navigator.geolocation.getCurrentPosition(() => ok(null), (er) => ok(er.code === 1 ? [t('Location is blocked'), t('You chose not to share location. Allow it to go online.'), null] : null), { timeout: 12000, maximumAge: 60000 })); };
  const locGuide = ([hd, why, w]) => PL.modal(`<div class="cf bad"><span class="cf-ic">${PL.icon('pin')}</span><h3>${e(hd)}</h3><p class="small mute">${e(why)}</p></div>${w && RN() ? `<button class="btn block mt" data-act="loc-fix" data-w="${w}">${t('Open settings')}</button>` : ''}<button class="btn ghost block mt2" data-act="close-modal">${t('OK')}</button>`);
  PL.actions['loc-fix'] = async (el) => { PL.closeModal(); await RN()?.openSettings({ what: el.dataset.w }).catch(() => {}); };
  // while online: if location is switched off or blocked, go offline (with a clear message) instead of looking available
  const locWatch = async () => { if (!PL.session() || !S.me?.is_online || S.locBusy) return; S.locBusy = true;
    try { const bad = await locProblem(false); if (bad && S.me?.is_online && !(S.last?.active?.length)) { await PL.post('/api/rider/online', { online: false }).catch(() => {}); await refreshMe(); PL.rerender(); locGuide([t('{x} — you are offline', { x: bad[0] }), bad[1], bad[2]]); } } finally { S.locBusy = false; } };
  setInterval(locWatch, 20000);
  // where the partner is (one point, overwritten): offers are only for partners inside the delivery area
  // quick = for the delivery-area check when going online: an approximate, recent position is enough (the area is km wide)
  // and arrives in about a second; the precise position follows in the background (posCheck)
  const sendPos = (quick) => new Promise((ok) => { if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition(async (p) => { try { const r = await PL.post('/api/rider/position', { lat: p.coords.latitude, lng: p.coords.longitude }); S.posAt = quick ? 0 : Date.now(); S.area = r.area; ok(r.area); } catch { ok(null); } },
      () => ok(null), quick ? { enableHighAccuracy: false, timeout: 5000, maximumAge: 600000 } : { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }); });
  const posCheck = () => { if (PL.session() && S.me?.is_online && !document.hidden && !S.posBusy && Date.now() - (S.posAt || 0) > 120000) { S.posBusy = true;
    sendPos().then((a) => { S.posBusy = false; if (a) { S.areaBad = !a.ok; tick(); } }); } };
  setTimeout(posCheck, 2500); setInterval(posCheck, 30000); document.addEventListener('visibilitychange', () => setTimeout(posCheck, 800));
  PL.actions.online = async (el) => { const on = !S.me?.is_online;
    if (!on && S.last?.active?.length) return PL.toast(t('You have an order to deliver. You can go offline after you deliver it.'), true);   // the server refuses it too
    el?.classList.add('busy');
    if (on) { const bad = await locProblem(true); if (bad) { el?.classList.remove('busy'); return locGuide(bad); }
      // position sent in the last 2 minutes and inside the area: no need to wait for GPS again
      const recent = S.area?.ok && Date.now() - (S.posAt || S.quickAt || 0) < 120000;
      if (!recent) { const a = await sendPos(true); S.quickAt = Date.now(); if (a && !a.ok) { el?.classList.remove('busy'); S.areaBad = true; return locGuide([t('Outside the delivery area'), a.message, null]); } } }
    if (on && !PL.sound.unlocked) Promise.resolve(PL.sound.enable()).catch(() => {});      // no need to wait for the sound to unlock
    const r = await PL.run(() => PL.post('/api/rider/online', { online: on }), on ? t('You are online') : t('You are offline'));
    if (r && S.me) { S.me.is_online = on; PL.rerender(); }      // show the new state at once; the full refresh follows
    refreshMe().then(() => PL.rerender()).catch(() => {}); if (on) setTimeout(posCheck, 300); el?.classList.remove('busy'); };

  // ---------- deliveries ----------
  // ---------- simple screens: payout up front, one step at a time ----------
  let codeForm = () => '';
  const kmOf = (o) => o.pay_parts?.km ?? o.trip?.km ?? o.distance_km ?? null;
  const payNote = (o) => { const p = o.pay_parts; if (!p) return ''; return p.minimum_applied ? t('Includes short-trip guarantee') : t('Includes {x}', { x: e(p.route_name) }); };
  // pay for the partner's own ride to the restaurant (already inside the amount shown)
  const pickM = (p) => (p.m < 1000 ? `${Math.round(p.m / 10) * 10} m` : `${p.km} km`);
  const pickNote = (o) => { const p = o.pickup; if (!p) return '';
    if (p.missing) return `<div class="ro-pick off">${PL.icon('pin', 'width="16" height="16"')}<span>${t('Turn on location to also get paid for the ride to the restaurant.')}</span></div>`;
    return p.paise ? `<div class="ro-pick">${PL.icon('bike', 'width="16" height="16"')}<span>${t('Includes {x} for your {d} ride to the restaurant', { x: `<b>${rs(p.paise)}</b>`, d: pickM(p) })}</span></div>` : ''; };
  // How the payout is made up (partner payout plan, Model A), in whole rupees with no rates or sums shown: Base Delivery
  // Payout, route support (SRSA up to 5 km, ERA above) and, on short trips, the minimum-guarantee top-up. The lines always
  // add up exactly to the total (whole-rupee rounding is folded into the base line). Longer trips pay more, by the metre.
  const legs = (o) => { const p = o.pay_parts, tot = Number(o.fee_paise) || 0; if (!p || !tot) return null;
    const route = Math.round(p.route_paise / 100) * 100, pick = o.pickup?.paise || 0, trip = tot - pick, top = p.minimum_applied ? Math.max(0, trip - Math.round(p.base_paise / 100) * 100 - route) : 0, base = trip - route - top;
    if (base < 0) return null;
    const rows = [[t('Base Delivery Payout'), base], [`${e(p.route_name)} (${e(p.route_label)})`, route]];
    if (top > 0) rows.push([t('Short-trip guarantee'), top]);
    if (pick > 0) rows.push([t('Ride to the restaurant ({d})', { d: pickM(o.pickup) }), pick]);
    return rows; };
  const rp = (v) => PL.rs(v);
  const offerCard = (o, short) => { const km = kmOf(o), l = short ? null : legs(o);
    return `<div class="ro">${onWay(o)}<div class="ro-top"><div><span class="ro-fee">${rs(o.fee_paise)}</span><span class="ro-pay">${payNote(o) || t('you earn')}</span></div>${km != null ? `<span class="ro-km">${km} km</span>` : ''}</div>
      ${l ? `<div class="ro-legs">${l.map(([nm, v]) => `<div><span>${nm}</span><b>${rp(v)}</b></div>`).join('')}<div class="tot"><span>${t('Total you earn')}</span><b>${rs(o.fee_paise)}</b></div></div>` : ''}${l && !o.pickup?.missing ? '' : pickNote(o)}
      <div class="ro-route"><div class="ro-pt"><i class="a"></i><div><b>${e(o.restaurant.name)}</b><small>${e(o.restaurant.address || '')}</small></div></div>
        <div class="ro-pt"><i class="b"></i><div><b>${e(o.destination.text || t('Customer'))}</b><small>${itemsN(o)}${o.eta_at ? ' · ' + t('expected ~{x}', { x: PL.time(o.eta_at) }) : ''}</small></div></div></div></div>`; };
  const STEP_NAMES = () => [t('Accepted'), t('Picked up'), t('Delivered')];
  const stepCard = (o) => { const st = o.status, n = st === 'PICKED_UP' ? 2 : st === 'READY' ? 1 : 0, d = o.destination;
    const titles = [t('Go to the restaurant'), t('Collect the order'), t('Deliver to the customer')], icons = ['shop', 'box', 'pin'];
    const big = (href, icon, label, cls = '') => href ? `<a class="r-bigb ${cls}" href="${e(href)}" ${href.startsWith('tel:') ? '' : 'target="_blank" rel="noopener" data-nav'}><span>${PL.icon(icon, 'width="22" height="22"')}</span>${label}</a>` : '';
    const where = n < 2 ? { name: o.restaurant.name, sub: o.restaurant.address || '', nav: o.restaurant.maps_link, tel: o.restaurant.phone }
      : { name: d.place_name || d.building || d.text || t('Customer'), sub: [d.block && t('Block') + ' ' + d.block, d.floor && t('Floor') + ' ' + d.floor, d.room && t('Room') + ' ' + d.room].filter(Boolean).join(' · ') || d.landmark || '', nav: d.nav_url, tel: o.customer.phone };
    const wait = (st === 'ACCEPTED' || st === 'PREPARING') ? `<div class="rs-wait">${t('The kitchen is preparing. Enter the pickup code here when it’s ready.')}</div>` : '';
    const total = o.items.reduce((k, i) => k + i.qty, 0);
    // the items, always visible: before pickup to cross-check with the restaurant, after pickup to hand over
    const check = `<div class="rs-items"><div class="rs-items-h"><b>${n < 2 ? t('Items to collect') : t('Hand over these items')}</b><span>${t('{n} total', { n: total })}</span></div>
        <div class="rs-chips">${o.items.map((i) => `<span><b>${i.qty}×</b> ${e(i.name)}</span>`).join('')}</div></div>`;
    return `<div class="card rs r-step s${n}">
      <div class="r-steps">${STEP_NAMES().map((l, k) => `<div class="${k < n ? 'done' : k === n ? 'cur' : ''}"><i></i><span>${l}</span></div>`).join('')}</div>
      <div class="r-stephd"><span class="r-step-ic">${PL.icon(icons[n], 'width="30" height="30"')}</span><div class="grow"><small>${t('Step {i} of 3', { i: n + 1 })}</small><h3>${titles[n]}</h3></div><span class="r-step-fee">${rs(o.fee_paise)}</span></div>
      <div class="r-where"><b>${e(where.name)}</b>${where.sub ? `<small>${e(where.sub)}</small>` : ''}</div>
      <div class="r-bigbs">${big(where.nav, 'nav', t('Navigate'), 'go')}${where.tel ? big('tel:' + where.tel, 'phone', t('Call')) : ''}</div>
      ${wait}${codeForm(o)}${check}
      ${chatBtn(o.id, o.unread_messages)}
      <details class="rs-more"><summary>${t('Order details')} · ${PL.code(o.order_code)}</summary>
        ${o.instructions ? `<div class="sec">${t('Instructions')}</div><div class="small">${e(o.instructions)}</div>` : ''}
        ${n < 2 && !d.area_only ? `<div class="sec">${t('Drop-off')}</div>${destCard(o)}` : n === 2 ? `<div class="sec">${t('Address details')}</div>${destCard(o)}` : ''}
        ${payNote(o) ? `<div class="sec">${t('Your payout')}</div><div class="small">${rs(o.fee_paise)} · ${payNote(o)}${kmOf(o) != null ? ` · ${kmOf(o)} km` : ''}</div>` : ''}
      </details></div>`; };
  async function jobs() {
    await refreshMe(); const d = S.last || (await PL.api('/api/rider/offers')); const act = (await PL.api('/api/rider/active')).active, me = S.me;
    const vs = me.verification_status, gate = vs !== 'approved' ? `<div class="card status-card st-${vs}"><b>${e(PL.LABEL[vs] || vs)}</b>
      <p class="small mt2">${{ draft: `${t('Finish your application to start delivering.')}${me.missing_count ? ' ' + t('{x} items still needed.', { x: me.missing_count }) : ''}`, pending: t('Pakka Local is checking your application. You cannot receive deliveries until it is approved.'), corrections_requested: t('Pakka Local asked you to correct some details.'), reverification_required: t('Please update your application. You can finish deliveries you already have, but you will not get new ones until it is approved.'), rejected: t('Your application was not approved.'), suspended: me.suspended_until ? t('Your account is suspended until {x}. You can go online again after that.', { x: PL.dt(me.suspended_until) }) : t('Your account is suspended. Contact Pakka Local.') }[vs] || ''}</p>
      ${['draft', 'corrections_requested', 'reverification_required'].includes(vs) ? `<button class="btn sm mt2" data-act="go" data-path="/profile">${t('Continue my application')}</button>` : vs === 'pending' ? `<button class="btn ghost sm mt2" data-act="go" data-path="/profile">${t('View my application')}</button>` : ''}</div>` : '';
    const offers = d.offers.filter((o) => !S.dismissed.has(o.id) && !act.find((a) => a.id === o.id));
    act.forEach((o) => { S.fee[o.id] = o.fee_paise; }); S.lastAct = act;
    const out = d.out_of_area && me.is_online ? `<div class="banner warn">${PL.icon('pin')} <b>${t('No orders here.')}</b> ${e(d.out_of_area.message)}</div>` : '';
    const today = await earnToday(), can = me.can_take_orders !== false && vs === 'approved', first = (PL.session()?.user?.name || '').trim().split(/\s+/)[0];
    // Swiggy-style: greeting, a big online card (pulsing radar while waiting), today's numbers; during a delivery the step card comes first
    // during a delivery: one slim line instead of the big card, so the delivery steps fit on one screen
    const strip = `<div class="r-strip"><i></i><b>${t('Online')}</b><span>${act.length > 1 ? t('{n} deliveries', { n: act.length }) : t('1 delivery')}</span><small>🔒 ${t('until delivered')}</small></div>`;
    const hero = can && act.length && me.is_online ? strip : can ? `<div class="r-hi"><div><b>${first ? t('Hi {n}', { n: e(first) }) : t('Pakka Local partner')}</b>${first ? `<small>${t('Pakka Local partner')}</small>` : ''}</div></div>
      <div class="r-on ${me.is_online ? 'on' : ''}"><div class="grow"><b>${me.is_online ? t('You’re online') : t('You’re offline')}</b><small>${me.is_online ? (act.length ? t('Finish your delivery. Orders on your way still arrive.') : t('Looking for orders near you…')) : t('Go online to start receiving orders.')}</small>
        ${me.is_online && act.length ? `<button class="r-on-btn locked" data-act="online" aria-disabled="true">${t('Online until delivered')}</button>`
          : `<button class="r-on-btn" data-act="online" aria-pressed="${!!me.is_online}">${me.is_online ? t('Go offline') : t('Go online')}</button>`}</div>
        <span class="r-radar" aria-hidden="true"><i></i><i></i>${PL.icon('bike', 'width="30" height="30"')}</span></div>
      ${act.length ? '' : `<div class="r-kpis"><div><span>${PL.icon('wallet', 'width="18" height="18"')}</span><b>${today ? rs(today.today_paise) : '–'}</b><small>${t('Today')}</small></div><div><span>${PL.icon('bike', 'width="18" height="18"')}</span><b>${today?.today_count ?? '–'}</b><small>${t('Trips today')}</small></div><div><span>${PL.icon('trend', 'width="18" height="18"')}</span><b>${today ? rs(today.week_paise) : '–'}</b><small>${t('Last 7 days')}</small></div></div>`}` : '';
    // the code box comes first (right under the place), as 4 big boxes; typing the 4th digit submits it
    codeForm = (o) => o.status === 'READY' ? `<form data-form="pickup" data-id="${o.id}" class="mt d-code d-code-top"><label>${PL.icon('box')}<span>${t('Ask the restaurant for the pickup code')}</span></label>${digits()}<button class="btn block lg mt2" type="submit">${t('Confirm pickup')}</button></form>`
      : o.status === 'PICKED_UP' ? `<form data-form="deliver" data-id="${o.id}" class="mt d-code d-code-top green"><label>${PL.icon('check')}<span>${t('Ask the customer for the delivery code')}</span></label>${digits()}<button class="btn green block lg mt2" type="submit">${t('Complete delivery')}</button></form>` : '';
    // several orders: one tab per order, only the chosen one is shown (the one that needs you now is picked first)
    const need = (o) => ({ READY: 0, PICKED_UP: 1 }[o.status] ?? 2);
    const sel = act.find((o) => o.id === S.actSel) || [...act].sort((a, b) => need(a) - need(b))[0]; S.actSel = sel?.id;
    const short = (o) => o.status === 'PICKED_UP' ? t('Deliver now') : o.status === 'READY' ? t('Ready to collect') : t('Cooking');
    const tabs = act.length > 1 ? `<div class="r-otabs" role="tablist">${act.map((o, k) => `<button role="tab" aria-selected="${o === sel}" class="${o === sel ? 'on' : ''} n${need(o)}" data-act="act-pick" data-id="${o.id}"><b>${t('Order {n}', { n: k + 1 })} · ${rs(o.fee_paise)}</b><small>${short(o)}</small>${o.unread_messages ? '<i class="dot"></i>' : ''}</button>`).join('')}</div>` : '';
    // while delivering, the "all fine" cards are hidden; only a problem (blocked location, app not running...) is shown
    const trk = act.length && PL.track?.state !== 'sharing' ? (PL.track?.card?.() || '') : '';
    const bg = RN() && (!act.length || S.bgBad) ? `<div id="bgcheck">${S.bgHtml || ''}</div>` : '';
    return `${gate}${hero}${out}${bg}${trk}${S.push === 'on' || RN() || act.length ? '' : (PL.push?.card?.('rider') || '')}${tabs}${sel ? stepCard(sel) : ''}
      ${offers.length ? `<div class="sec">${act.length ? t('Orders on your way') : t('Available orders')}</div>${soleNote()}${offers.map((o) => `<div class="card r-offer">${offerCard(o, act.length > 0)}<div class="r-offer-foot">${swipe(o)}${notNow(o, 'r-al-no')}</div></div>`).join('')}` : ''}
      ${!act.length && !offers.length && can ? `<div class="empty r-empty">${me.is_online ? `<span class="d-radar" aria-hidden="true">${PL.icon('bike')}</span><b>${t('Looking for orders near you…')}</b><span class="small">${t('Keep this screen open. New orders ring and appear here.')}</span>` : `${PL.icon('bike', 'width="36" height="36"')}<b>${t('No active deliveries')}</b>`}</div>` : ''}`;
  }
  // ---------- 4-box code entry (numbers only; paste fills all; 4th digit submits) ----------
  const digits = () => `<div class="d-digits" role="group" aria-label="4-digit code">${[0, 1, 2, 3].map((i) => `<input class="d-dg" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" aria-label="Digit ${i + 1}">`).join('')}<input type="hidden" name="otp"></div>`;
  const dgSync = (box) => { const v = [...box.querySelectorAll('.d-dg')].map((x) => x.value).join(''); box.querySelector('[name=otp]').value = v; box.querySelectorAll('.d-dg').forEach((x) => x.classList.toggle('on', !!x.value)); return v; };
  const dgFill = (box, str, from = 0) => { const ds = [...box.querySelectorAll('.d-dg')], t = String(str).replace(/\D/g, ''); let k = from; for (const c of t) { if (k >= ds.length) break; ds[k++].value = c; }
    const v = dgSync(box); (ds[Math.min(k, ds.length - 1)])?.focus(); if (v.length === 4) { const f = box.closest('form'); if (f && !f.dataset.sent) { f.dataset.sent = 1; f.requestSubmit(); setTimeout(() => { delete f.dataset.sent; }, 1500); } } };
  document.addEventListener('input', (ev) => { const t = ev.target; if (!t.classList?.contains('d-dg')) return; const box = t.closest('.d-digits'), ds = [...box.querySelectorAll('.d-dg')], i = ds.indexOf(t), raw = t.value.replace(/\D/g, ''), prev = t.dataset.v || '';
    const v = raw.length > 1 && prev && raw.startsWith(prev) ? raw.slice(prev.length) : raw.length > 1 && prev && raw.endsWith(prev) ? raw.slice(0, -prev.length) : raw;
    t.value = ''; if (v) dgFill(box, v, raw.length > 1 && prev && v.length === 1 ? i + 1 : i); else dgSync(box); ds.forEach((x) => { x.dataset.v = x.value; }); });
  document.addEventListener('keydown', (ev) => { const t = ev.target; if (!t.classList?.contains('d-dg') || ev.key !== 'Backspace' || t.value) return; const ds = [...t.closest('.d-digits').querySelectorAll('.d-dg')], i = ds.indexOf(t); if (i > 0) { ds[i - 1].value = ''; ds[i - 1].focus(); dgSync(t.closest('.d-digits')); ev.preventDefault(); } });
  document.addEventListener('paste', (ev) => { const t = ev.target; if (!t.classList?.contains('d-dg')) return; ev.preventDefault(); dgFill(t.closest('.d-digits'), (ev.clipboardData || window.clipboardData).getData('text'), 0); });
  const dgCheck = (f) => { const v = PL.form(f).otp || ''; if (!/^\d{4}$/.test(v)) { PL.toast(t('Enter all 4 digits of the code.'), true); f.querySelector('.d-dg')?.focus(); return null; } return v; };
  const dgClear = (f) => { f.querySelectorAll('.d-dg').forEach((x) => { x.value = ''; x.classList.remove('on'); }); f.querySelector('.d-dg')?.focus(); };
  PL.forms.pickup = async (f) => {
    const otp = dgCheck(f); if (!otp) return; const r = await PL.run(() => PL.post(`/api/rider/orders/${f.dataset.id}/pickup`, { otp }), t('Pickup confirmed')); if (r) PL.rerender(); else dgClear(f); };
  PL.forms.deliver = async (f) => { const otp = dgCheck(f); if (!otp) return; const r = await PL.run(() => PL.post(`/api/rider/orders/${f.dataset.id}/deliver`, { otp })); if (!r) { dgClear(f); return; } S.et = null;
    await PL.celebrate({ title: t('Delivered!'), sub: S.fee[f.dataset.id] ? t('{x} added to your earnings.', { x: rs(S.fee[f.dataset.id]) }) : t('Earnings added to your balance.') }); PL.rerender(); };
  S.fee = {};
  const earnToday = async () => { if (!S.et || Date.now() - S.et.t > 30000) { try { S.et = { t: Date.now(), d: await PL.api('/api/rider/earnings') }; } catch { S.et = S.et || { t: Date.now(), d: null }; } } return S.et.d; };


  const chatBtn = (id, n) => `<button class="btn ghost block mt2 r-chat" data-act="rchat" data-id="${id}">${PL.icon('chat', 'width="18" height="18"')} ${n ? `<b>${n > 1 ? t('{n} new messages', { n }) : t('1 new message')}</b>` : t('Message customer')}</button>`;
  PL.actions.rchat = (el) => PL.chat.open(`/api/rider/orders/${el.dataset.id}/messages`, 'Customer', 'Only you and this customer can see these messages.');
  // deep link target for offer notifications: shows the offer only if it is still genuinely available to this rider
  async function oneJob({ id }) {
    let d; try { d = await PL.api('/api/rider/orders/' + id); } catch { return `<div class="empty">${t('This delivery is no longer available.')}<br><button class="btn mt" data-act="go" data-path="/jobs">${t('See my deliveries')}</button></div>`; }
    const o = d.order; if (d.mine) return `<div class="card" style="border-color:var(--brand)"><div class="row between"><b>${t('Your delivery')}</b>${PL.chip(o.status)}</div>${detail(o)}${d.chat ? chatBtn(o.id, d.chat.unread) : ''}<button class="btn block mt" data-act="go" data-path="/jobs">${t('Open delivery steps')}</button></div>`;
    return `<div class="card r-offer">${detail(o)}${soleNote()}<div class="r-offer-foot">${swipe(o)}${notNow(o, 'r-al-no')}</div></div>`;
  }

  // ---------- earnings ----------
  async function earnings() { const d = await PL.api('/api/rider/earnings');
    return `<div class="e-hero"><span>${t('Earned today')}</span><b>${rs(d.today_paise)}</b><div class="e-sub"><span>${t('Last 7 days')} <b>${rs(d.week_paise)}</b></span><span><b>${d.completed_count}</b> ${t('deliveries completed')}</span></div></div>
      <div class="card flat small"><b>${t('How payouts work')}</b><div class="mute mt2">${t('Request a cashout from your available balance. Pakka Local reviews each request and pays it to your UPI or bank account; the payment reference and proof appear below once it is paid.')}</div></div>
      ${PL.balanceCards(d.balance)}
      <button class="btn block mt" data-act="cashout-new" data-ep="/api/rider/cashouts" data-methods="${e(d.methods.join(','))}" data-avail="${d.balance.available}" ${d.balance.available < 100 ? 'disabled' : ''}>${t('Request cashout')}</button><div class="sec">${t('Cashouts')}</div>${PL.cashoutList(d.cashouts)}
      <div class="sec">${t('Completed deliveries')}</div>${d.deliveries.map((x) => `<div class="card row between"><div>${PL.code(x.order_code)}<div class="small mute">${PL.dt(x.created_at)}${x.pickup_paise ? `<br>${t('Includes {x} for your {d} ride to the restaurant', { x: rs(x.pickup_paise), d: pickM({ m: x.pickup_m, km: Math.round(x.pickup_m / 10) / 100 }) })}` : ''}</div></div><b>${rs(x.amount_paise)}</b></div>`).join('') || `<div class="empty">${t('No deliveries yet.')}</div>`}`; }

  // ---------- application + verification (saved on the server as you type; resume any time) ----------
  const STEPS = [['personal', 'Personal details'], ['identity', 'Identity'], ['vehicle', 'Vehicle and licence'], ['payout', 'Payout'], ['review', 'Review and submit']].map(([k, l]) => [k, t(l)]);
  const STATUS_TEXT = {
    draft: t('Fill in every section and submit. Your progress is saved automatically, so you can stop and come back later.'),
    pending: t('Thank you. Pakka Local is checking your documents. You will get delivery offers only after approval.'),
    approved: t('You are verified. Go online from the Deliveries tab to receive delivery offers.'),
    corrections_requested: t('Pakka Local asked you to correct the items marked below. Update them and submit again.'),
    rejected: t('Your application was not approved. Contact Pakka Local if you think this is a mistake.'),
    suspended: t('Your account is suspended. Contact Pakka Local.'),
    reverification_required: t('We now need a few more details from every delivery partner. You can finish deliveries you already have, but you will not get new ones until you complete this and Pakka Local approves it.') };
  let A = null;    // last application snapshot
  const fixes = () => new Set(A?.correction_fields || []);
  const lbl = (key, text) => `<label for="f-${key}">${text}${fixes().has(key) ? ` <span class="chip warn">${t('Needs correction')}</span>` : ''}</label>`;
  const inp = (key, text, v, attrs = '') => `${lbl(key, text)}<input id="f-${key}" name="${key}" value="${e(v ?? '')}" ${attrs} ${A.editable ? '' : 'disabled'}>`;
  const docRow = (kind, opt) => { const have = A.docs[kind], label = t((S.docLabels || {})[kind] || kind);
    return `<div class="doc ${fixes().has(kind) ? 'fix' : ''}"><div class="grow"><b class="small">${e(label)}${opt ? ` <span class="mute">${t('(optional)')}</span>` : ''}</b><div class="small ${have ? 'ok-t' : 'mute'}">${have ? t('Uploaded') : t('Not uploaded yet')}${fixes().has(kind) ? ' · ' + t('needs correction') : ''}</div></div>
      ${have ? `<button type="button" class="btn ghost sm" data-act="doc-view" data-kind="${kind}">${t('View')}</button>` : ''}
      ${A.editable ? `<label class="btn sm" style="margin:0" title="${t('Take a photo with the camera')}">${PL.icon('camera')} ${t('Camera')}<input type="file" hidden data-doc="${kind}" accept="image/*" capture="${kind === 'photo' ? 'user' : 'environment'}"></label>
        <label class="btn sm ghost" style="margin:0">${have ? t('Replace') : t('Upload')}<input type="file" hidden data-doc="${kind}" accept="${kind === 'photo' || kind === 'vehicle_photo' ? 'image/*' : 'image/*,application/pdf'}"></label>` : ''}</div>`; };
  const stepDone = (key) => !A.missing.some((m) => m.section === key);
  // "Admin as delivery partner": for an admin who also delivers. On = the delivery fee of orders taken stays with Pakka Local
  // (no earning, no payout). Turning it on asks for the login password; turning it off does not.
  const adminModeCard = () => { const m = S.am || {}; return `<div class="card mt ${m.on ? 'st-approved' : ''}"><div class="row between"><div class="grow"><b>${t('Admin as delivery partner')}</b><div class="small mute">${m.on ? t('ON since {x}. Delivery fees of the orders you take go to Pakka Local. No payout to you.', { x: PL.dt(m.since) }) : t('For Pakka Local admins who also deliver. When on, the delivery fee of your orders goes to Pakka Local, not to you.')}</div>${m.deliveries ? `<div class="small mt2">${t('{n} deliveries in admin mode · {x} kept by Pakka Local', { n: m.deliveries, x: PL.rs(m.kept_paise) })}</div>` : ''}</div><button class="btn ${m.on ? 'ghost' : ''} sm" data-act="admin-mode" data-on="${m.on ? 0 : 1}">${m.on ? t('Turn off') : t('Turn on')}</button></div></div>`; };
  PL.actions['admin-mode'] = async (el) => { const on = el.dataset.on === '1', r = on ? await PL.reauth(t('Turn on admin as delivery partner'), (a) => PL.post('/api/rider/admin-mode', { on: true, ...a })) : await PL.run(() => PL.post('/api/rider/admin-mode', { on: false }));
    if (!r) return; S.am = r; PL.toast(on ? t('Admin mode is on. Delivery fees go to Pakka Local.') : t('Admin mode is off. You earn delivery fees again.')); PL.rerender(); };
  async function profile({ step } = {}) {
    S.am = await PL.api('/api/rider/admin-mode').catch(() => S.am || null);
    const d = await PL.api('/api/rider/application'); A = d.application; S.docLabels = d.doc_labels; S.idTypes = d.id_types; S.vehicles = d.vehicles;
    const cur = STEPS.find(([k]) => k === step) ? step : (A.missing[0]?.section || 'review'), total = 19, left = A.missing.length, pct = Math.round(100 * Math.max(0, total - left) / total);
    const motor = A.vehicle_category && A.vehicle_category !== 'Bicycle', two = A.id_type === 'aadhaar' || A.id_type === 'voter_id';
    const head = `<div class="card status-card st-${A.status}"><div class="row between wrap"><div><div class="small mute">${t('Verification status')}</div><h2>${e(PL.LABEL[A.status] || A.status)}</h2></div>${PL.chip(A.status)}</div>
      <p class="small mt2">${STATUS_TEXT[A.status] || ''}</p>${A.decision_note && A.status !== 'approved' ? `<div class="banner warn mt2" style="margin-bottom:0"><b>${t('Message from Pakka Local:')}</b> ${e(A.decision_note)}</div>` : ''}
      ${A.editable ? `<div class="progress mt"><i style="width:${pct}%"></i></div><div class="small mute mt2">${left ? t('{x} items still needed', { x: left }) : t('Everything is filled in. Review and submit.')}</div>` : ''}
      ${A.problems.length ? `<div class="banner bad mt2" style="margin-bottom:0">${A.problems.map(e).join('<br>')}</div>` : ''}</div>`;
    const nav = `<div class="steps" role="tablist">${STEPS.map(([k, l], i) => `<button role="tab" aria-selected="${k === cur}" class="${k === cur ? 'on' : ''} ${stepDone(k) ? 'done' : ''}" data-act="go" data-path="/profile/${k}"><span class="n">${stepDone(k) ? '✓' : i + 1}</span>${l}</button>`).join('')}</div>`;
    const missingHere = A.missing.filter((m) => m.section === cur);
    const pending = missingHere.length && A.editable ? `<div class="banner info">${t('Still needed here: {x}', { x: missingHere.map((m) => e(t(m.label))).join(', ') })}</div>` : '';
    const sec = {
      personal: `<form data-form="app" class="autosave"><h3>${t('Personal details')}</h3>${inp('legal_name', t('Full legal name (as on your ID)'), A.legal_name, 'autocomplete="name" maxlength="80"')}
        <div class="grid g2"><div>${inp('date_of_birth', t('Date of birth'), A.date_of_birth, 'type="date"')}</div><div>${inp('emergency_phone', t('Emergency contact number'), A.emergency_phone, 'inputmode="tel" maxlength="16"')}</div></div>
        ${lbl('address', t('Current address with PIN code'))}<textarea id="f-address" name="address" maxlength="300" ${A.editable ? '' : 'disabled'}>${e(A.address || '')}</textarea>
        ${inp('email', t('Email (optional)'), A.email, 'type="email" autocomplete="email"')}</form>
        <div class="card flat mt"><div class="row between wrap"><div><b>${t('Mobile number')}</b><div class="small mute">${e(A.phone)}</div></div>${A.phone_verified ? `<span class="chip ok">${t('Verified')}</span>` : A.editable ? `<button class="btn sm" data-act="phone-code">${t('Send code')}</button>` : `<span class="chip warn">${t('Not verified')}</span>`}</div>
        ${!A.phone_verified && A.editable ? `<form data-form="phone-verify" class="row mt2"><input name="otp" inputmode="numeric" maxlength="6" placeholder="${t('6-digit code')}" autocomplete="one-time-code" required><button class="btn" type="submit">${t('Verify')}</button></form>` : ''}</div>
        <div class="mt">${docRow('photo')}</div><p class="small mute">${t('A clear, recent photo of your face. Customers see it only after you pick up their order.')}</p>`,
      identity: `<form data-form="app" class="autosave"><h3>${t('Identity')}</h3>${lbl('id_type', t('Identity document'))}<select id="f-id_type" name="id_type" ${A.editable ? '' : 'disabled'}><option value="">${t('Choose a document')}</option>${Object.entries(S.idTypes).map(([k, l]) => `<option value="${k}" ${A.id_type === k ? 'selected' : ''}>${e(l)}</option>`).join('')}</select>
        ${inp('id_last4', t('Last 4 characters of the document number'), A.id_last4, 'maxlength="4" autocomplete="off" style="max-width:160px;text-transform:uppercase"')}
        <p class="small mute">We store only the last 4 characters, never the full number. For Aadhaar, upload a <b>masked</b> copy (first 8 digits hidden); you can download one from the UIDAI website.</p></form>
        <div class="mt">${docRow('id_front')}${two ? docRow('id_back') : ''}</div>`,
      vehicle: `<form data-form="app" class="autosave"><h3>${t('Vehicle and licence')}</h3>${lbl('vehicle_category', t('Vehicle type'))}<select id="f-vehicle_category" name="vehicle_category" ${A.editable ? '' : 'disabled'}><option value="">${t('Choose')}</option>${S.vehicles.map((v) => `<option value="${e(v)}" ${A.vehicle_category === v ? 'selected' : ''}>${e(t(v))}</option>`).join('')}</select>
        ${motor ? `<div class="grid g2"><div>${inp('vehicle_make', t('Vehicle company name'), A.vehicle_make, 'maxlength="40" placeholder="' + t('e.g. Hero, Honda, TVS') + '"')}</div><div>${inp('vehicle_model', t('Model'), A.vehicle_model, 'maxlength="40"')}</div></div>
        ${inp('vehicle_reg_no', t('Registration number'), A.vehicle_reg_no, 'maxlength="16" style="text-transform:uppercase" placeholder="TS 09 AB 1234"')}
        <div class="grid g2"><div>${inp('licence_no', t('Driving licence number'), A.licence_no, 'maxlength="20" style="text-transform:uppercase"')}</div><div>${inp('licence_expiry', t('Licence valid until'), A.licence_expiry, 'type="date"')}</div></div>
        ${inp('insurance_no', t('Insurance policy number (optional)'), A.insurance_no, 'maxlength="30"')}` : A.vehicle_category === 'Bicycle' ? `<p class="small mute">${t('No driving licence or registration is needed for a bicycle.')}</p>` : ''}</form>
        <div class="mt">${docRow('vehicle_photo')}${motor ? docRow('rc') + docRow('licence') + docRow('insurance', true) : ''}</div>`,
      payout: `<form data-form="app" class="autosave"><h3>${t('Payout details')}</h3><p class="small mute">${t('Where Pakka Local sends your earnings. Stored encrypted; only the last digits are shown here.')}</p>
        <div class="seg">${[['upi', t('UPI ID')], ['bank', t('Bank account')]].map(([k, l]) => `<label class="${A.payout_method === k ? 'on' : ''}"><input type="radio" name="payout_method" value="${k}" ${A.payout_method === k ? 'checked' : ''} ${A.editable ? '' : 'disabled'}> ${l}</label>`).join('')}</div>
        ${A.payout_method === 'upi' ? `${A.payout_upi_hint ? `<p class="small">${t('Saved:')} <b>${e(A.payout_upi_hint)}</b></p>` : ''}${inp('payout_upi', A.payout_upi_hint ? t('Change UPI ID') : t('UPI ID'), '', 'autocomplete="off" placeholder="name@bank"')}` : ''}
        ${A.payout_method === 'bank' ? `${inp('bank_holder', t('Account holder name'), A.bank_holder, 'maxlength="80"')}${A.bank_account_last4 ? `<p class="small">${t('Saved account ending')} <b>${e(A.bank_account_last4)}</b></p>` : ''}
          ${inp('bank_account', A.bank_account_last4 ? t('Change account number') : t('Account number'), '', 'inputmode="numeric" autocomplete="off" maxlength="18"')}${inp('bank_ifsc', t('IFSC code'), A.bank_ifsc, 'maxlength="11" style="text-transform:uppercase"')}` : ''}</form>`,
      review: `<h3>${t('Review and submit')}</h3>${A.missing.length ? `<div class="banner warn">${t('Complete these before submitting:')}<ul class="miss">${A.missing.map((m) => `<li><a href="#/profile/${m.section}">${e(t(m.label))}</a></li>`).join('')}</ul></div>` : `<div class="banner ok">${t('All required details and documents are in.')}</div>`}
        <dl class="summary">${[['Name', A.legal_name], ['Date of birth', A.date_of_birth], ['Mobile', A.phone + (A.phone_verified ? ' (verified)' : '')], ['Identity', A.id_type ? `${S.idTypes[A.id_type]} ending ${A.id_last4 || '—'}` : ''], ['Vehicle', [A.vehicle_category, A.vehicle_make, A.vehicle_model, A.vehicle_reg_no].filter(Boolean).join(' · ')], ['Licence', A.licence_no ? `${A.licence_no}, valid until ${A.licence_expiry || '—'}` : ''], ['Payout', A.payout_method === 'upi' ? A.payout_upi_hint : A.payout_method === 'bank' ? `${A.bank_holder || ''} · account ending ${A.bank_account_last4 || '—'} · ${A.bank_ifsc || ''}` : '']].map(([k, v]) => `<dt>${k}</dt><dd>${e(v || '—')}</dd>`).join('')}</dl>
        ${A.editable ? `<form data-form="app" class="autosave"><label class="check"><input type="checkbox" name="consent" ${A.consent ? 'checked' : ''}> I confirm these details and documents are true and mine, and I agree that Pakka Local may check them for verification.</label></form>
        <button class="btn block mt" data-act="app-submit" ${A.missing.length || A.problems.length ? 'disabled' : ''}>${A.status === 'draft' ? t('Submit for verification') : t('Submit again')}</button>` : ''}`
    };
    const hist = d.history.length ? `<div class="sec">${t('History')}</div><div class="card">${d.history.map((h) => `<div class="hist"><div class="row between wrap">${PL.chip(h.status)}<span class="small mute">${PL.dt(h.created_at)}</span></div>${h.note ? `<div class="small mt2">${e(h.note)}</div>` : ''}</div>`).join('')}</div>` : '';
    return `${head}${A.status === 'approved' ? adminModeCard() : ''}${A.editable || A.status === 'pending' ? nav : ''}${A.editable || A.status === 'pending' ? `<div class="card app-sec">${pending}${sec[cur]}${A.editable ? `<div class="row between mt"><span class="small mute" id="savest">${A.updated_at ? t('Saved:') + ' ' + PL.dt(A.updated_at) : ''}</span>${cur !== 'review' ? `<button class="btn ghost sm" data-act="go" data-path="/profile/${STEPS[STEPS.findIndex(([k]) => k === cur) + 1][0]}">${t('Next ›')}</button>` : ''}</div>` : ''}</div>` : ''}
      ${A.editable || A.status === 'pending' ? '' : myDetails()}${hist}${RN() ? `<div class="card flat small"><b>${t('Alerts in the Pakka Rider app')}</b><div class="mute mt2">${t('While you are online, new offers ring and show a notification even when you use other apps or the screen is off. The round Pakka Rider icon on the side of the screen brings you back.')}</div></div>` : (PL.push?.card?.('rider') || '')}<button class="btn ghost block mt" data-act="lang-pick">${PL.icon('globe', 'width="18" height="18"')} ${t('Language')}: ${PL.langs.find(([k]) => k === PL.lang())[1]}</button><button class="btn ghost block mt2" data-act="logout">${t('Sign out')}</button>`;
  }
  // once the application is no longer being filled in, the partner still sees their own details (read only; sensitive numbers
  // only by their last digits). Changes go through Pakka Local support.
  const myDetails = () => { const row = (k, v) => (v ? `<div class="kv"><span class="mute">${k}</span><b style="text-align:right">${e(v)}</b></div>` : '');
    const veh = [A.vehicle_category && t(A.vehicle_category), [A.vehicle_make, A.vehicle_model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    const pay = A.payout_method === 'upi' ? (A.payout_upi_hint ? `UPI ${A.payout_upi_hint}` : 'UPI') : A.payout_method === 'bank' ? `Bank ••••${A.bank_account_last4 || ''}${A.bank_ifsc ? ' · ' + A.bank_ifsc : ''}` : '';
    return `<div class="card"><div class="row between"><h3 style="margin:0">${t('My details')}</h3>${A.docs?.photo ? `<span class="chip ok">${t('Photo on file')}</span>` : ''}</div>
      <div class="mt2">${row(t('Name'), A.legal_name || A.name)}${row(t('Mobile'), A.phone)}${row(t('Email'), A.email)}${row(t('Date of birth'), A.date_of_birth)}${row(t('Address'), A.address)}${row(t('Emergency contact'), A.emergency_phone)}</div>
      <div class="small mute mt2" style="font-weight:700;letter-spacing:.04em">${t('VEHICLE AND DOCUMENTS')}</div>
      <div>${row(t('Vehicle'), veh)}${row(t('Number plate'), A.vehicle_reg_no)}${row(t('Licence'), A.licence_no)}${row(t('Licence valid till'), A.licence_expiry)}${row(t('ID'), A.id_type ? `${(S.idTypes || {})[A.id_type] || A.id_type} ••••${A.id_last4 || ''}` : '')}</div>
      <div class="small mute mt2" style="font-weight:700;letter-spacing:.04em">${t('PAYOUTS')}</div><div>${row(t('Paid to'), pay)}${row(t('Account holder'), A.bank_holder)}</div>
      <p class="small mute mt2" style="margin-bottom:0">${t('To change any of these, contact Pakka Local support.')}</p></div>`; };
  // autosave: every change in an application form is sent straight away (only the changed field)
  const saveField = async (f, el) => { const st = PL.$('#savest'); if (st) st.textContent = t('Saving…');
    const v = el.type === 'checkbox' ? el.checked : el.value.trim(); if ((el.name === 'payout_upi' || el.name === 'bank_account') && !v) { if (st) st.textContent = ''; return; }
    try { const r = await PL.put('/api/rider/application', { [el.name]: v }); A = r.application; el.closest('.app-sec')?.classList.remove('err'); if (st) st.textContent = t('Saved just now');
      if (['payout_method', 'vehicle_category', 'id_type', 'payout_upi', 'bank_account', 'consent'].includes(el.name)) PL.rerender(); }
    catch (x) { if (st) st.textContent = ''; PL.toast(x.message, true); el.focus(); } };
  document.addEventListener('change', (ev) => { const el = ev.target; const f = el.closest('form.autosave'); if (f && el.name) return saveField(f, el);
    if (el.dataset?.doc) upload(el); });
  PL.forms.app = () => {};
  async function upload(el) { let data; try { data = await PL.readFile(el.files[0], { max: 1800 }); } catch (x) { return PL.toast(x.message, true); }
    const r = await PL.run(() => PL.post('/api/rider/application/documents', { kind: el.dataset.doc, data }), t('Uploaded')); if (r) PL.rerender(); }
  PL.actions['doc-view'] = (el) => PL.openDoc(`/api/files/rider-doc/${PL.session().user.id}/${el.dataset.kind}`);
  PL.actions['phone-code'] = async () => { const r = await PL.run(() => PL.post('/api/rider/application/phone/request'), t('Code sent to your mobile number')); if (r) PL.$('[name=otp]')?.focus(); };
  PL.forms['phone-verify'] = async (f) => { const r = await PL.run(() => PL.post('/api/rider/application/phone/verify', { otp: PL.form(f).otp }), t('Mobile number verified')); if (r) PL.rerender(); };
  PL.actions['app-submit'] = async () => { if (!(await PL.confirm(t('Submit your application for verification? You cannot edit it while it is being reviewed.'), t('Submit')))) return;
    const r = await PL.run(() => PL.post('/api/rider/application/submit'), t('Submitted for verification')); if (r) PL.go('/profile'); };

  // ---------- sign in / join with an SMS code (like Swiggy / Zomato partner apps) ----------
  // New numbers get a draft application (mobile already verified) and go straight to it; Pakka Local reviews it before any delivery.
  let rlTimer = null;
  const rlPhoneStep = () => `<div class="rl-lang">${PL.langBtn()}</div><h2>${t('Sign in or join')}</h2><p class="mute">${t('Enter your mobile number. We’ll send a 6-digit code by SMS.')}</p>
    <form data-form="rl-req"><div class="field pre"><span>+91</span><input name="phone" inputmode="numeric" maxlength="10" autocomplete="tel-national" placeholder="98765 43210" required autofocus aria-label="Mobile number"></div>
    <button class="btn block lg mt" type="submit">${t('Send OTP')}</button></form>
    <p class="rl-fine">${t('New delivery partner? Sign in with your number, then add your details and documents. Pakka Local checks them before you can take deliveries.')}</p>
    <button class="linkbtn mt2" data-act="rl-pw">${t('Sign in with password instead')}</button>`;
  const rlCodeStep = (phone, wait) => `<h2>${t('Enter the 6-digit code')}</h2><p class="mute">${t('Sent by SMS to')} <b>+91 ${e(phone.slice(-10))}</b></p>
    <form data-form="rl-ver" data-p="${e(phone)}"><input class="rl-otp" name="otp" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" required autofocus aria-label="6-digit code" placeholder="••••••">
    <button class="btn block lg mt" type="submit">${t('Verify and continue')}</button></form>
    <div class="row between mt2"><button class="linkbtn" data-act="rl-back">${t('Change number')}</button><button class="linkbtn" id="rl-resend" data-act="rl-resend" data-p="${e(phone)}" disabled>${t('Resend in {x}s', { x: wait })}</button></div>`;
  const rlSheet = (html) => { const el = PL.$('#rl-sheet'); if (el) { el.innerHTML = html; setTimeout(() => el.querySelector('input:not([type=hidden])')?.focus(), 50); } };
  const rlCount = (wait) => { clearInterval(rlTimer); let t = wait; rlTimer = setInterval(() => { const b = PL.$('#rl-resend'); if (!b) return clearInterval(rlTimer); t--; if (t <= 0) { b.disabled = false; b.textContent = PL.tr('Resend code'); clearInterval(rlTimer); } else b.textContent = PL.tr('Resend in {x}s', { x: t }); }, 1000); };
  const riderLogin = (root) => {
    root.innerHTML = `<div class="rl"><div class="rl-hero"><img class="rl-logo" src="/assets/logo.webp" alt="Pakka Local"><span class="rl-tag">${PL.icon('bike')} ${t('Delivery partner')}</span>
        <h1>${t('Ride with Pakka Local')}</h1><p>${t('Deliver hot food from local kitchens near you.')}</p>
        <ul class="rl-pts"><li>${PL.icon('wallet')}<span>${t('At least ₹20 for every delivery')}</span></li><li>${PL.icon('nav')}<span>${t('See your payout before you accept')}</span></li><li>${PL.icon('check')}<span>${t('Quick sign-up with your mobile number')}</span></li></ul></div>
      <div class="rl-sheet" id="rl-sheet">${rlPhoneStep()}</div></div>`;
  };
  PL.forms['rl-req'] = async (f) => { const d = f.phone.value.replace(/\D/g, '').slice(-10); if (!/^[6-9]\d{9}$/.test(d)) return PL.toast(t('Enter your 10-digit mobile number.'), true);
    const r = await PL.run(() => PL.post('/api/auth/rider/otp/request', { phone: '+91' + d })); if (!r) return; rlSheet(rlCodeStep('+91' + d, r.resendAfterSec || 45)); rlCount(r.resendAfterSec || 45); };
  PL.actions['rl-resend'] = async (el) => { const r = await PL.run(() => PL.post('/api/auth/rider/otp/request', { phone: el.dataset.p }), t('New code sent')); if (r) { rlSheet(rlCodeStep(el.dataset.p, r.resendAfterSec || 45)); rlCount(r.resendAfterSec || 45); } };
  PL.actions['rl-back'] = () => { clearInterval(rlTimer); rlSheet(rlPhoneStep()); };
  PL.actions['rl-pw'] = () => PL.staffLogin(PL.$('#root'), { title: t('Delivery partner'), blurb: 'Sign in with your mobile number and password.' });
  PL.forms['rl-ver'] = async (f) => { const otp = f.otp.value.replace(/\D/g, ''); if (otp.length !== 6) return PL.toast(t('Enter the 6-digit code.'), true);
    const r = await PL.run(() => PL.post('/api/auth/rider/otp/verify', { phone: f.dataset.p, otp })); if (!r) { f.otp.value = ''; f.otp.focus(); return; }
    clearInterval(rlTimer); PL.setSession(r);
    history.replaceState({ idx: 0 }, '', r.is_new ? '#/profile' : '#/jobs');      // new partners go straight to their application
    PL.toast(r.is_new ? t('Welcome! Let’s set up your delivery partner profile.') : t('Welcome back!'), 'ok'); PL.boot(); };
  document.addEventListener('input', (ev) => { if (ev.target.classList?.contains('rl-otp')) { ev.target.value = ev.target.value.replace(/\D/g, '').slice(0, 6); if (ev.target.value.length === 6) ev.target.form?.requestSubmit(); } });

  PL.start({ portal: 'rider', name: 'Rider', home: '/jobs', loginView: riderLogin,
    right: () => '',
    tabs: [{ path: '/jobs', label: t('Deliveries'), icon: 'bike' }, { path: '/earnings', label: t('Earnings'), icon: 'wallet' }, { path: '/profile', label: t('Account'), icon: 'user' }],
    onReady: () => { PL.langAsk(); refreshMe(); tick(); const a = setInterval(tick, 1000), b = setInterval(refreshMe, 15000); PL.hooks.stop = [() => { nsig = ''; RN()?.sync({ online: false, active: 0, token: '', api: '' }).catch(() => {}); S.fcmSent = null; PL.track.stop(); clearInterval(a); clearInterval(b); const x = PL.$('#alerts'); if (x) { x.innerHTML = ''; x.dataset.h = ''; x.classList.add('hide'); setAlertSpace(x); } }]; },
    routes: { '/jobs': { title: t('Deliveries'), render: jobs, poll: 2000, skel: 'dash' }, '/job/:id': { title: t('Delivery'), render: oneJob, poll: 2000 }, '/earnings': { title: t('Earnings'), render: earnings, poll: 6000, skel: 'dash' }, '/profile': { title: t('Account'), render: profile }, '/profile/:step': { title: t('My application'), render: profile } } });
})();
