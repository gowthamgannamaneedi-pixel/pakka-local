// Pakka Local – coming-soon page: reveal on scroll, 3D tilt, and the "Notify me" form.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  $('#yr').textContent = new Date().getFullYear();

  // solid header after scrolling
  const nav = $('.nav'), onScroll = () => nav.classList.toggle('solid', scrollY > 40);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // reveal sections as they come into view
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    $$('.rv').forEach((el) => io.observe(el));
  } else $$('.rv').forEach((el) => el.classList.add('in'));

  if (!calm) {
    // the 3D food ring leans toward the pointer (or the phone's tilt)
    const scene = $('#scene'), lean = (x, y) => { scene.style.setProperty('--ry', `${x * 18}deg`); scene.style.setProperty('--rx', `${-10 - y * 12}deg`); };
    if (fine) addEventListener('pointermove', (e) => { if (scrollY < innerHeight) lean(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5); }, { passive: true });
    else addEventListener('deviceorientation', (e) => { if (e.gamma != null && scrollY < innerHeight) lean(Math.max(-1, Math.min(1, e.gamma / 30)) / 2, Math.max(-1, Math.min(1, (e.beta - 45) / 30)) / 2); }, { passive: true });

    // cards, posters and the phone tilt in 3D under the pointer
    if (fine) $$('.tilt').forEach((el) => {
      const base = el.classList.contains('phone') ? [-16, 6] : [0, 0];
      el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `rotateY(${base[0] + x * 14}deg) rotateX(${base[1] - y * 12}deg) translateZ(0)`; });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });
  }

  // "Notify me when it's live"
  const form = $('#nform'), msg = $('#nmsg'), inp = $('#ncontact'), btn = form.querySelector('button');
  const say = (t, ok) => { msg.textContent = t; msg.className = 'nmsg ' + (ok ? 'ok' : 'err'); };
  try { if (localStorage.getItem('pl.launch.notify')) { $('.nbox').classList.add('done'); say("You're on the list. We'll tell you the moment Pakka Local goes live.", true); } } catch {}
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const v = inp.value.trim();
    if (!v) { say('Enter your mobile number or e-mail.'); inp.focus(); return; }
    btn.disabled = true;
    try {
      const r = await fetch('/api/launch/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contact: v }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { say(j.error || 'Something went wrong. Please try again.'); return; }
      try { localStorage.setItem('pl.launch.notify', '1'); } catch {}
      $('.nbox').classList.add('done'); say("You're on the list! We'll tell you the moment Pakka Local goes live. 🎉", true);
    } catch { say('No internet connection. Please try again.'); }
    finally { btn.disabled = false; }
  });
})();
