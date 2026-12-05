// API request limits, counted per PERSON rather than per internet address.
// A hostel, PG or college Wi-Fi usually reaches us from ONE public address, so a single per-address limit made a few
// dozen students on the same Wi-Fi slow each other down ("Too many requests"). Now:
//   - a signed-in person (valid sign-in token) has their own allowance, wherever they connect from;
//   - visitors who are not signed in share an allowance per address (as before);
//   - every address also has a much larger ceiling, so one place cannot flood the server with many accounts.
// Only the token's signature is checked here (cheap); the full sign-in check still happens in the routes.
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';

export function apiLimiters({ jwtSecret, perUser = 300, perGuest = 600, perNetwork = 6000, windowMs = 60_000 }) {
  const subOf = (req) => {
    if (req._plSub !== undefined) return req._plSub;
    const h = req.get('authorization') || '';
    let sub = null;
    if (h.startsWith('Bearer ')) { try { sub = jwt.verify(h.slice(7), jwtSecret, { algorithms: ['HS256'] }).sub ?? null; } catch { sub = null; } }
    req._plSub = sub; return sub;
  };
  const message = { error: 'Too many requests. Please slow down.' };
  const person = rateLimit({ windowMs, standardHeaders: true, legacyHeaders: false, message,
    max: (req) => (subOf(req) != null ? perUser : perGuest),
    keyGenerator: (req) => (subOf(req) != null ? `u:${subOf(req)}` : `ip:${req.ip}`) });
  const network = rateLimit({ windowMs, standardHeaders: false, legacyHeaders: false, message, max: perNetwork,
    keyGenerator: (req) => `net:${req.ip}` });
  return [network, person];
}
