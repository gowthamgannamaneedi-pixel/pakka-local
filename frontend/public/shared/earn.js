/* Earnings + cashout UI shared by Restaurant and Rider portals. All amounts come from the backend ledger. */
(function () {
  const e = PL.esc, rs = PL.rs;
  // The rider app shows these in the partner's language (PL.tr from rider/i18n.js); other portals stay in English.
  const t = (s, v = {}) => (PL.tr ? PL.tr(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)));
  // Long lists (owner, 30 Dec): the newest few first, then "Show more" (10 more each time) and "Show less". The number shown
  // survives the page's own refreshes and starts again when another page is opened. total: how many there are on the server.
  let shown = {}; PL.listReset = () => { shown = {}; };
  PL.shownN = (key, first) => shown[key] || first;
  PL.shortList = (key, first, list, row, total = list.length) => { const n = PL.shownN(key, first), part = list.slice(0, n), left = Math.max(total, list.length) > part.length;
    return `<div data-list="${key}">${part.map(row).join('')}${left || n > first ? `<div class="row mt2" style="gap:8px">${left ? `<button class="btn ghost grow" data-act="list-more" data-k="${key}" data-n="${part.length + 10}">${t('Show more')} <span class="small mute">${t('{n} of {x}', { n: part.length, x: Math.max(total, list.length) })}</span></button>` : ''}${n > first ? `<button class="btn ghost ${left ? '' : 'grow'}" data-act="list-less" data-k="${key}">${t('Show less')}</button>` : ''}</div>` : ''}</div>`; };
  PL.actions['list-more'] = (el) => { shown[el.dataset.k] = Number(el.dataset.n); el.disabled = true; PL.rerender(); };
  PL.actions['list-less'] = async (el) => { const k = el.dataset.k; delete shown[k]; await PL.rerender(); const top = document.querySelector(`[data-list="${k}"]`); if (top) window.scrollTo(0, Math.max(0, top.getBoundingClientRect().top + window.scrollY - 120)); };
  PL.balanceCards = (b, extra = '') => `<div class="stats"><div class="stat"><div class="v">${rs(b.available)}</div><div class="l">${t('Available to cash out')}</div></div><div class="stat"><div class="v">${rs(b.pending)}</div><div class="l">${t('Pending cashout')}</div></div><div class="stat"><div class="v">${rs(b.paid)}</div><div class="l">${t('Paid out')}</div></div><div class="stat"><div class="v">${rs(b.earned)}</div><div class="l">${t('Total earned')}</div></div>${extra}</div>`;
  PL.cashoutList = (list) => list.length ? PL.shortList('cashouts', window.innerWidth >= 900 ? 10 : 5, list, (c) => `<div class="card"><div class="row between"><b>${rs(c.amount_paise)}</b>${PL.chip(c.status)}</div><div class="small mute">${t('Request')} #${c.id} · ${c.payout_method.toUpperCase()} · ${PL.dt(c.created_at)}</div>
    ${c.reject_reason ? `<div class="small" style="color:var(--bad)">${t('Reason:')} ${e(c.reject_reason)}</div>` : ''}${c.status === 'PAID' ? `<div class="small mt2">${t('Reference:')} <span class="code">${e(c.txn_reference || '')}</span> · ${t('Paid')} ${PL.dt(c.paid_at)}</div>${c.has_proof ? `<button class="btn ghost sm mt2" data-act="view-proof" data-id="${c.id}">${t('View payment proof')}</button>` : ''}` : ''}</div>`) : `<div class="empty">${t('No cashout requests yet.')}</div>`;
  // A payout can have up to 15 proof files (owner, 23 Dec): every picture is shown, PDFs open in a new tab
  PL.actions['view-proof'] = async (el) => { const id = el.dataset.id; let files = [{ n: 0, kind: 'image' }];
    try { files = (await PL.api(`/api/files/proof/${id}/list`)).files; } catch { /* only the first file */ }
    const u = (n) => `/api/files/proof/${id}/${n}`;
    PL.modal(`<h3>${t('Payment proof')}</h3>${files.length > 1 ? `<p class="small mute">${t('{n} files', { n: files.length })}</p>` : ''}${files.map((f) => (f.kind === 'pdf'
      ? `<button class="btn ghost block mt2" data-act="proof-pdf" data-u="${u(f.n)}">${t('Open PDF')} ${files.length > 1 ? f.n + 1 : ''}</button>`
      : `<img data-authimg="${u(f.n)}" alt="${t('Payment proof')} ${f.n + 1}" style="width:100%;border-radius:12px;margin-top:10px;display:block">`)).join('')}<button class="btn block mt" data-act="close-modal">${t('Close')}</button>`); };
  PL.actions['proof-pdf'] = async (el) => { const w = window.open('', '_blank');
    try { const r = await fetch(((window.PL_CONFIG && window.PL_CONFIG.API_BASE) || '') + el.dataset.u, { headers: { Authorization: 'Bearer ' + PL.session().token } }); if (!r.ok) throw new Error();
      const b = URL.createObjectURL(await r.blob()); if (w) w.location = b; else window.location.href = b; } catch { w?.close(); PL.toast(t('Could not open the file.'), true); } };
  PL.actions['cashout-new'] = (el) => PL.modal(`<h3>${t('Request cashout')}</h3><p class="small mute">${t('Available: {x}. You can have one open request at a time.', { x: rs(Number(el.dataset.avail)) })}</p>
    <form data-form="cashout" data-ep="${e(el.dataset.ep)}"><label>${t('Amount (₹)')}</label><input name="amt" inputmode="decimal" required><label>${t('Payout method')}</label><select name="method">${(el.dataset.methods || 'upi,bank').split(',').map((m) => `<option value="${e(m)}">${e(t({ upi: 'UPI', bank: 'Bank transfer' }[m] || m.toUpperCase()))}</option>`).join('')}</select>
    <label>${t('UPI ID or bank account + IFSC')}</label><input name="ben" required minlength="5" maxlength="120"><button class="btn block mt" type="submit">${t('Submit request')}</button></form>`);
  PL.forms.cashout = async (f) => { const v = PL.form(f); const r = await PL.run(() => PL.post(f.dataset.ep, { amount_paise: Math.round(Number(v.amt) * 100), payout_method: v.method, beneficiary: v.ben }), t('Cashout requested')); if (r) { PL.closeModal(); setTimeout(PL.rerender, 80); } };
})();
