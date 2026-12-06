// Keeps the browser's install offer if it arrives before the app scripts load (used by shared/pl.js).
addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__plBip = e; });
