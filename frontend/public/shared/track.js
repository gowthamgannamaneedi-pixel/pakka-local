/* Priority 2: live tracking client. Rider side shares location ONLY while a delivery is assigned; map side never shows an old position as live. */
(function () {
  const e = PL.esc, T = (PL.track = { state: 'off', lastSentAt: 0 });
  let watchId = null, timer = null, latest = null, sentStamp = 0, wake = null, busy = false, every = 7000;

  // ---------- rider: share location during an active delivery ----------
  const wakeOn = async () => { try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { /* not supported or not allowed: tracking still works while the screen is on */ } };
  const set = (s) => { if (T.state !== s) { T.state = s; PL.rerender && PL.$('#view') && PL.rerender(); } };
  async function flush() {
    if (busy || !latest || latest.timestamp === sentStamp || !PL.session()) return;
    busy = true; const p = latest, c = p.coords;
    try {
      const r = await PL.api('/api/tracking/rider/location', { method: 'POST', body: { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy ?? undefined, heading: Number.isFinite(c.heading) ? c.heading : undefined, speed: Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : undefined, recorded_at: Math.min(p.timestamp, Date.now()) } });
      sentStamp = p.timestamp; T.lastSentAt = Date.now(); if (r.next_ms && r.next_ms !== every) { every = r.next_ms; clearInterval(timer); timer = setInterval(flush, every); } set('sharing');
    } catch (x) { if (x.code === 'NOT_TRACKING' || x.code === 'NOT_ALLOWED') T.stop(); else if (x.code !== 'TOO_FREQUENT' && x.code !== 'OLD_FIX') set('retrying'); }
    finally { busy = false; }
  }
  T.start = () => {
    if (watchId !== null) return;
    if (!navigator.geolocation) return set('unsupported');
    set('starting'); wakeOn();
    watchId = navigator.geolocation.watchPosition((p) => { latest = p; if (!sentStamp || Date.now() - T.lastSentAt >= every) flush(); },
      (err) => { if (err.code === 1) { T.stop(false); set('denied'); }      /* browser-side failure: keep the last position on the server so it shows as old, not as missing */ else if (T.state !== 'sharing' || Date.now() - T.lastSentAt > 30000) set('nofix'); },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    timer = setInterval(flush, every);
  };
  T.stop = (tellServer = true) => { if (watchId !== null) { navigator.geolocation.clearWatch(watchId); if (tellServer && PL.session()) PL.api('/api/tracking/rider/stop', { method: 'POST' }).catch(() => {}); }      /* ask the server to forget the last position straight away */
    watchId = null; clearInterval(timer); timer = null; latest = null; sentStamp = 0; if (wake) { wake.release().catch(() => {}); wake = null; } set('off'); };
  // called by the rider portal: above 0 while the rider is online or has an unfinished delivery
  T.sync = (active) => { if (active > 0) { if (watchId === null && T.state !== 'denied' && T.state !== 'unsupported') T.start(); } else if (watchId !== null || T.state === 'denied') { T.stop(); } };
  let hiddenAt = 0;
  // inside the Pakka Rider Android app (1.2+) a native service keeps sharing while the app is in the background
  const nativeBg = () => !!(window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.RiderNative);
  document.addEventListener('visibilitychange', () => { if (watchId === null) return; if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 20000 && !nativeBg()) PL.toast('Location sharing was paused while this screen was off or in the background. Keep the app open during deliveries.', true);      /* never pretend it kept running */
    hiddenAt = 0; wakeOn(); flush(); });

  const tr = (s) => (PL.tr ? PL.tr(s) : s);      // the rider app translates (rider/i18n.js); other portals stay in English
  T.card = () => ({ off: '', starting: `<div class="banner info">${tr('Getting your location…')}</div>`,
    sharing: `<div class="card flat row"><span style="color:var(--ok)">${PL.icon('pin')}</span><div class="grow"><b>${tr('Sharing live location')}</b><div class="small mute">${nativeBg() ? tr('Only during this delivery. It keeps updating while you use Maps or lock the phone, as long as you stay online in Pakka Rider.') : tr('Only during this delivery, and only while this screen is open and switched on. If you lock the phone, switch apps or close Chrome, sharing pauses and the customer sees your last position marked as old.')}</div></div></div>`,
    nofix: `<div class="banner warn">${tr('No GPS signal yet. Move to open sky and keep this screen on.')}</div>`, retrying: `<div class="banner warn">${tr('Can’t reach the server. Your location will resume when the connection is back.')}</div>`,
    denied: `<div class="banner bad">${tr('Location is blocked, so the customer can’t see where you are. Allow location for this site in Chrome settings, then tap')} <button class="btn sm" data-act="track-retry">${tr('Try again')}</button></div>`,
    unsupported: `<div class="banner bad">${tr('This browser cannot share location.')}</div>` }[T.state] || '');
  PL.actions['track-retry'] = () => { T.state = 'off'; T.start(); };

  // ---------- maps (Leaflet, vendored under /vendor/leaflet; degrades to text when it is not available) ----------
  let cfgP = null; const cfg = () => (cfgP = cfgP || PL.api('/api/tracking/config').catch(() => { cfgP = null; return {}; }));
  // road route: solid Pakka orange while the position is live, grey when it may be out of date
  const ROUTE = (c) => (c === '#1e8e3e' ? '#d0450b' : '#9aa0aa');
  const COLORS = { live: '#1e8e3e', stale: '#e9a100', offline: '#8a8a8a', unavailable: '#8a8a8a' };
  const mmss = (s) => (s == null ? '' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`);
  T.label = (st, age) => ({ live: 'Live', stale: `Last seen ${mmss(age)}`, offline: `Offline · last seen ${mmss(age)}`, unavailable: 'Location not available yet' }[st] || '');
  async function makeMap(el, admin) {
    const c = await cfg(), why = !window.L ? 'The map library (Leaflet) is not installed on this server. Run node scripts/vendor-leaflet.mjs and redeploy.' : !c.tile_url ? 'No map tile provider is configured. Set MAP_TILE_URL on the server.' : '';
    if (why) { el.style.height = 'auto'; el.innerHTML = `<div class="empty small" style="padding:20px 10px">${admin ? e(why) : 'The map is not available right now. The live status shown here is still accurate.'}</div>`; return null; }
    const map = L.map(el, { zoomControl: true, attributionControl: true }).setView([17.385, 78.4867], 13); const layer = L.tileLayer(c.tile_url, { maxZoom: 19, attribution: c.attribution, referrerPolicy: 'strict-origin-when-cross-origin' }); layer.addTo(map);   // tile servers (OpenStreetMap policy) need the site origin as Referer; never the page path or order code
    let bad = 0; layer.on && layer.on('tileerror', () => { if (++bad === 4) { const n = document.createElement('div'); n.className = 'small'; n.style.cssText = 'position:absolute;z-index:500;left:8px;right:8px;top:8px;padding:6px 10px;border-radius:8px;background:#fff;color:#8a1c1c'; n.textContent = 'Map images are not loading. Positions and status are still correct.'; el.appendChild(n); } });
    const marks = {}; let fitted = '';
    const lines = {};
    return { map, put(key, lat, lng, color, title, big, heading, kind) { let m = marks[key]; const hd = Number.isFinite(heading) ? Math.round(heading / 10) * 10 : null, sig = color + '|' + hd, ic = () => (big ? riderIcon(color, hd) : kind === 'shop' ? shopIcon() : dropIcon());
        if (!m) { m = marks[key] = L.marker([lat, lng], { icon: ic(), keyboard: false, riseOnHover: true, zIndexOffset: big ? 500 : 0 }).addTo(map); m._c = sig; }
        m.setLatLng([lat, lng]); if (m._c !== sig) { m.setIcon(ic()); m._c = sig; } if (title) { m.unbindTooltip(); m.bindTooltip(title); } },
      // road route from the delivery partner to the drop-off (points from the server's routing service); no route = no line
      line(key, pts, color) { if (!pts || pts.length < 2) { if (lines[key]) { lines[key].forEach((l) => map.removeLayer(l)); delete lines[key]; } return; }
        if (!lines[key]) { lines[key] = [L.polyline(pts, { color: '#fff', weight: 10, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false, className: 'pl-route-case' }).addTo(map), L.polyline(pts, { color: ROUTE(color), weight: 5, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false, className: 'pl-route' }).addTo(map)]; }
        else lines[key].forEach((l, i) => { l.setLatLngs(pts); if (i) l.setStyle({ color: ROUTE(color) }); }); },
      keep(keys) { for (const k of Object.keys(marks)) if (!keys.includes(k)) { map.removeLayer(marks[k]); delete marks[k]; } for (const k of Object.keys(lines)) if (!keys.includes(k)) { lines[k].forEach((l) => map.removeLayer(l)); delete lines[k]; } },
      // fit keeps the markers and the whole road route in view
      fit() { const pts = [...Object.values(marks).map((m) => m.getLatLng()), ...Object.values(lines).flatMap((l) => l[0].getLatLngs())], sig = [...Object.keys(marks), ...Object.keys(lines)].sort().join(','); if (!pts.length || sig === fitted) return; fitted = sig; pts.length === 1 ? map.setView(pts[0], 16) : map.fitBounds(L.latLngBounds(pts).pad(0.3)); } };
  }
  // Map markers: delivery partner = scooter badge whose ring colour shows live / last seen / offline; drop-off = home pin.
  // Inline SVG (no image download); class names let tests and screen readers tell them apart.
  const SCOOTER = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="17" r="2.6"/><circle cx="18" cy="17" r="2.6"/><path d="M8.6 17h6.8M15 17l-2-7h-3M13 10h3l2.2 4.6M6 14.4l2-4.4"/><path d="M15.5 6.5h2.5"/></svg>';
  const HOME = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-7 8 7v9h-5v-6h-6v6H4z"/></svg>';
  // Delivery partner: a shaded 3D rider on a scooter (side view) with the Pakka box, a soft shadow, and a glow on the ground
  // in the live / last-seen / offline colour. Faces right when heading east, left when heading west. Our own drawing.
  const RIDER = `<svg class="rb" viewBox="0 0 70 56" width="64" height="51" aria-hidden="true"><defs>
    <radialGradient id="plr-hel" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#ffb37a"/><stop offset=".45" stop-color="#f26b25"/><stop offset="1" stop-color="#a83707"/></radialGradient>
    <linearGradient id="plr-jac" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a4c"/><stop offset="1" stop-color="#b83c08"/></linearGradient>
    <linearGradient id="plr-box" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a52"/><stop offset=".6" stop-color="#e35a12"/><stop offset="1" stop-color="#a83707"/></linearGradient>
    <linearGradient id="plr-boxs" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b84309"/><stop offset="1" stop-color="#8a2e04"/></linearGradient>
    <linearGradient id="plr-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#dfe3ea"/><stop offset="1" stop-color="#8d93a1"/></linearGradient>
    <radialGradient id="plr-tyre" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#4a4f5c"/><stop offset="1" stop-color="#111318"/></radialGradient></defs>
    <circle cx="15" cy="43" r="7.5" fill="url(#plr-tyre)"/><circle cx="15" cy="43" r="3" fill="#c8ccd4"/><circle cx="15" cy="43" r="1.2" fill="#555"/>
    <circle cx="54" cy="43" r="7.5" fill="url(#plr-tyre)"/><circle cx="54" cy="43" r="3" fill="#c8ccd4"/><circle cx="54" cy="43" r="1.2" fill="#555"/>
    <path d="M8 40Q9 31 19 30L37 30Q41 30 42 34L44 40Q32 43 22 41Q14 45 8 40Z" fill="url(#plr-body)" stroke="#fff" stroke-width=".8"/>
    <path d="M42 34L50 18L54 18" stroke="#2b2f3a" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M44 40Q50 34 56 36L58 41Q55 37 50 41Z" fill="url(#plr-body)" stroke="#fff" stroke-width=".6"/>
    <path d="M47 23L52 21L53 30L47 33Z" fill="url(#plr-body)" stroke="#fff" stroke-width=".6"/><circle cx="53.5" cy="25" r="1.7" fill="#fff8c4" stroke="#c9a400" stroke-width=".4"/>
    <rect x="3" y="17" width="17" height="15" rx="2.5" fill="url(#plr-boxs)"/><rect x="3.5" y="16" width="16" height="14" rx="2.5" fill="url(#plr-box)" stroke="#fff" stroke-width=".9"/>
    <text x="11.5" y="27" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="8" fill="#fff">P</text>
    <path d="M24 31L22 21Q22 16 27 16L33 16Q37 17 36 22L34 30Z" fill="url(#plr-jac)" stroke="#fff" stroke-width=".7"/>
    <path d="M33 19L42 22L48 19" stroke="url(#plr-jac)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <path d="M25 30L36 31L40 40" stroke="#2b3a66" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <circle cx="29.5" cy="10" r="7" fill="url(#plr-hel)" stroke="#fff" stroke-width=".9"/><path d="M31 6.5Q37 8 36.5 12L31.5 12Z" fill="#1d2230"/><ellipse cx="27" cy="7" rx="2.6" ry="1.4" fill="#fff" opacity=".75"/></svg>`;
  const riderIcon = (color, heading) => L.divIcon({ className: `pl-mk pl-mk-rider pl-mk-b${heading != null && heading > 180 && heading < 360 ? ' west' : ''}`, html: `<span class="gl" style="--c:${color}"></span><span class="bd">${RIDER}</span>`, iconSize: [64, 56], iconAnchor: [32, 50], tooltipAnchor: [0, -44] });
  const SHOP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9l1-5h14l1 5M4 9v11h16V9M4 9h16M9 20v-6h6v6"/></svg>';
  const shopIcon = () => L.divIcon({ className: 'pl-mk pl-mk-drop pl-mk-shop', html: `<span class="pin">${SHOP}</span>`, iconSize: [32, 40], iconAnchor: [16, 38], tooltipAnchor: [0, -36] });
  const dropIcon = () => L.divIcon({ className: 'pl-mk pl-mk-drop', html: `<span class="pin">${HOME}</span>`, iconSize: [32, 40], iconAnchor: [16, 38], tooltipAnchor: [0, -36] });
  const live = (el, fn, ms, admin) => { if (!el || el._pl) return; el._pl = true; let m; const run = async () => { if (!document.body.contains(el)) return clearInterval(iv); if (m === undefined) m = await makeMap(el, admin); if (!document.hidden) fn(m); }; const iv = setInterval(run, ms); run(); };

  // customer: card on the order page, shown only while the order is out for delivery
  T.customerCard = (o) => (o.status === 'PICKED_UP' ? `<div class="card"><div class="row between"><h3>Live tracking</h3><span class="chip" id="trkst">Checking…</span></div><div id="trkmap" data-code="${e(o.order_code)}" style="height:260px;border-radius:12px;margin-top:10px;overflow:hidden;background:#eee9df"></div><div class="small mute mt2" id="trknote"></div></div>` : '');
  T.customerMount = () => { const el = PL.$('#trkmap'); live(el, async (m) => {
    let d; try { d = await PL.api('/api/tracking/orders/' + el.dataset.code); } catch { return; }
    const st = PL.$('#trkst'), note = PL.$('#trknote'); if (!st) return;
    if (!d.tracking) { st.textContent = 'Not tracking'; st.className = 'chip'; return; }
    st.textContent = T.label(d.state, d.age_sec); st.className = 'chip ' + ({ live: 'ok', stale: 'warn' }[d.state] || '');
    note.textContent = d.state === 'live' ? 'Your delivery partner’s position updates every few seconds.' : d.state === 'stale' ? 'We have not heard from your delivery partner’s phone for a short while. The position shown may be out of date.' : d.state === 'offline' ? 'Your delivery partner’s phone is not sending its location. The marker shows the last known position, not where they are now.' : 'Your delivery partner’s location has not arrived yet.';
    if (!m) return; const keys = [];
    const et = PL.$('#trketa'); if (et) et.innerHTML = d.eta ? `<b>${d.eta.minutes <= 1 ? 'Arriving now' : `~${d.eta.minutes} min`}</b><span>${(() => { const m = d.route ? d.route.distance_m : d.eta.straight_m; return m < 1000 ? m + ' m' : (m / 1000).toFixed(1) + ' km'; })()} ${d.route ? 'by road' : 'away'}${d.eta.from === 'stale' ? ' · last known position' : ' · live'}</span>` : '';
    if (d.rider) { m.put('rider', d.rider.lat, d.rider.lng, COLORS[d.state], 'Delivery partner · ' + T.label(d.state, d.age_sec), true, d.rider.heading); keys.push('rider'); }
    if (d.destination) { m.put('dest', d.destination.lat, d.destination.lng, '#d4500f', 'Delivery location'); keys.push('dest'); }
    if (d.route && d.state !== 'offline') { m.line('route', d.route.coords, COLORS[d.state]); keys.push('route'); }
    m.keep(keys); m.fit(); if (d.rider && d.state === 'live' && !m.map.getBounds().pad(-0.15).contains([d.rider.lat, d.rider.lng])) m.map.panTo([d.rider.lat, d.rider.lng], { animate: true });      // follow the rider only when near the edge
  }, 5000); };

  // admin order page: this order's delivery partner, live, with the restaurant and the drop-off (only while the order is active and has a rider)
  T.adminOrderCard = (o) => (o.rider_id && ['ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(o.status) ? `<div class="card"><div class="row between"><h3>Delivery partner location</h3><span class="chip" id="aotst">Checking…</span></div><div id="aotmap" data-id="${o.id}" style="height:280px;border-radius:12px;margin-top:10px;overflow:hidden;background:#eee9df"></div><div class="small mute mt2" id="aotnote"></div></div>` : '');
  T.adminOrderMount = () => { const el = PL.$('#aotmap'); live(el, async (m) => {
    let d; try { d = await PL.api('/api/tracking/admin/orders/' + el.dataset.id); } catch { return; }
    const st = PL.$('#aotst'), note = PL.$('#aotnote'); if (!st) return;
    if (!d.tracking) { st.textContent = 'Not tracking'; st.className = 'chip'; note.textContent = 'This order is no longer with a delivery partner.'; return; }
    st.textContent = T.label(d.state, d.age_sec); st.className = 'chip ' + ({ live: 'ok', stale: 'warn' }[d.state] || '');
    const at = d.location?.accuracy_m ? ` · accurate to about ${Math.round(d.location.accuracy_m)} m` : '';
    note.innerHTML = d.location ? `<b>${e(d.rider.name)}</b> · ${d.status === 'PICKED_UP' ? 'on the way to the customer' : 'heading to the restaurant'}${at}. Updates every few seconds. <a href="https://www.google.com/maps?q=${d.location.lat},${d.location.lng}" target="_blank" rel="noopener">Open in Google Maps</a>`
      : `<b>${e(d.rider.name)}</b>'s phone has not sent a location yet. It appears once the Pakka Rider app shares it.`;
    if (!m) return; const keys = [];
    if (d.location) { m.put('rider', d.location.lat, d.location.lng, COLORS[d.state], `${d.rider.name} · ${T.label(d.state, d.age_sec)}`, true, d.location.heading); keys.push('rider'); }
    if (d.pickup && d.status !== 'PICKED_UP') { m.put('shop', d.pickup.lat, d.pickup.lng, '#d4500f', 'Restaurant', false, null, 'shop'); keys.push('shop'); }
    if (d.destination?.lat != null) { m.put('dest', d.destination.lat, d.destination.lng, '#d4500f', 'Drop-off'); keys.push('dest'); }
    if (d.route) { m.line('route', d.route, COLORS[d.state]); keys.push('route'); }
    m.keep(keys); m.fit();
  }, 5000, true); };

  // admin: all active deliveries
  T.adminMount = () => { const el = PL.$('#admap'); live(el, async (m) => {
    let d; try { d = await PL.api('/api/tracking/admin/active'); } catch { return; }
    const list = PL.$('#admlist'); if (!list) return; const keys = [];
    list.innerHTML = d.deliveries.map((x) => `<div class="card"><div class="row between"><div>${PL.code(x.order_code)}</div>${PL.chip(x.status)}</div><div class="small"><b>${e(x.rider.name)}</b> · <a href="tel:${e(x.rider.phone)}">${e(x.rider.phone)}</a> · ${e(x.restaurant)}</div><div class="small mute">To: ${e(x.destination.text || '')}</div><div class="mt2"><span class="chip ${{ live: 'ok', stale: 'warn', offline: 'bad' }[x.state] || ''}">${e(T.label(x.state, x.age_sec))}</span></div></div>`).join('') || '<div class="empty">No deliveries are in progress.</div>';
    if (!m) return;
    for (const x of d.deliveries) { if (x.location) { m.put('r' + x.rider.id, x.location.lat, x.location.lng, COLORS[x.state], `${x.rider.name} · ${x.order_code} · ${T.label(x.state, x.age_sec)}`, true); keys.push('r' + x.rider.id); }
      if (x.destination.lat != null) { m.put('d' + x.id, x.destination.lat, x.destination.lng, '#d4500f', `Drop-off · ${x.order_code}`); keys.push('d' + x.id); }
      if (x.route) { m.line('l' + x.id, x.route, COLORS[x.state]); keys.push('l' + x.id); } }
    for (const x of d.free || []) { if (keys.includes('r' + x.rider.id)) continue; m.put('r' + x.rider.id, x.location.lat, x.location.lng, COLORS[x.state], `${x.rider.name} · free · ${T.label(x.state, x.age_sec)}`, true, x.location.heading); keys.push('r' + x.rider.id); }
    if (d.free?.length) list.insertAdjacentHTML('beforeend', `<div class="card"><h3>Online, no delivery (${d.free.length})</h3>${d.free.map((x) => `<div class="row between small" style="padding:6px 0;border-top:1px solid var(--line)"><span><b>${e(x.rider.name)}</b> · <a href="tel:${e(x.rider.phone)}">${e(x.rider.phone)}</a></span><span class="chip ${{ live: 'ok', stale: 'warn', offline: 'bad' }[x.state] || ''}">${e(T.label(x.state, x.age_sec))}</span></div>`).join('')}</div>`);
    m.keep(keys); m.fit();
  }, 5000, true); };
})();
