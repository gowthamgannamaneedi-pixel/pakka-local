import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { decrypt, verifyTotp } from './totp.js';

export const signToken = (user) =>
  jwt.sign({ sub: user.id, role: user.role, tv: user.token_version }, config.jwtSecret,
    { expiresIn: user.role === 'customer' ? config.customerTokenTtl : user.role === 'admin' ? config.adminTokenTtl : config.staffTokenTtl, algorithm: 'HS256' });

const RENEW_AFTER_SEC = 24 * 3600;

// Verifies signature, loads the user from the DB on EVERY request (so deactivation / logout-all
// take effect immediately) and checks the token's role matches the stored role.
export const authenticate = (db) => (req, res, next) => {
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    const user = db.prepare('SELECT id, role, name, phone, active, token_version FROM users WHERE id = ?').get(p.sub);
    // each reason is logged (account number and reason only, never the token) so a sign-out can always be explained
    const why = !user ? 'NO_ACCOUNT' : !user.active ? 'ACCOUNT_OFF' : user.role !== p.role ? 'ROLE_CHANGED' : user.token_version !== p.tv ? 'SIGNED_OUT_BY_CHANGE' : null;
    if (why) { console.warn(`sign-in ended: user ${p.sub} (${p.role}) ${why}`);
      return res.status(401).json({ error: why === 'SIGNED_OUT_BY_CHANGE' ? 'You were signed out because your password, mobile number or account was changed. Please sign in again.'
        : why === 'ACCOUNT_OFF' ? 'This account has been switched off. Contact Pakka Local.' : 'Your session has expired. Please sign in again.', code: 'SESSION_' + why }); }
    req.user = user;
    // Sliding sign-in: while someone keeps using the app, a fresh token is handed back once a day (header
    // X-Renew-Token), so a busy restaurant, rider or customer is never signed out in the middle of work.
    // Sign-out happens only on Sign out, another account signing in on that portal, a password / mobile change,
    // deactivation, or after a long time without opening the app.
    if (p.iat && Date.now() / 1000 - p.iat > RENEW_AFTER_SEC) res.set('X-Renew-Token', signToken(user));
    next();
  } catch (e) { const why = e?.name === 'TokenExpiredError' ? 'EXPIRED' : 'BAD_TOKEN'; console.warn(`sign-in ended: ${why}`);
    res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'SESSION_' + why }); }
};

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'You do not have access to this resource.' });

// Fresh authentication for exceptional / sensitive admin actions: the admin re-enters their password (and their
// authenticator code when MFA is on) in the same request. Wrong attempts are audited. The values are never stored.
export const requireFreshAuth = (db) => (req, res, next) => {
  const pw = req.body?.reauth_password, code = req.body?.reauth_totp;
  const u = db.prepare('SELECT password_hash, mfa_enabled, mfa_secret, mfa_last_step FROM users WHERE id=?').get(req.user.id);
  const fail = (msg, codeName) => { audit(db, req, 'auth.reauth_failed', 'user', req.user.id, { path: req.originalUrl }); return res.status(401).json({ error: msg, code: codeName }); };
  if (typeof pw !== 'string' || !pw) return res.status(401).json({ error: 'Confirm your password to continue.', code: 'REAUTH_REQUIRED' });
  if (!u || !bcrypt.compareSync(pw, u.password_hash)) return fail('Password is incorrect.', 'REAUTH_FAILED');
  if (u.mfa_enabled) {
    if (!code) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: 'REAUTH_MFA_REQUIRED' });
    const step = verifyTotp(decrypt(u.mfa_secret), String(code));
    if (step === null || step <= u.mfa_last_step) return fail('That code is not valid.', 'REAUTH_FAILED');
    db.prepare('UPDATE users SET mfa_last_step=? WHERE id=?').run(step, req.user.id);
  }
  delete req.body.reauth_password; delete req.body.reauth_totp; next();
};

export const audit = (db, req, action, targetType, targetId, metadata) =>
  db.prepare(`INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id, metadata, ip)
    VALUES (?,?,?,?,?,?,?)`).run(req.user?.id ?? null, req.user?.role ?? null, action, targetType ?? null,
    targetId == null ? null : String(targetId), metadata ? JSON.stringify(metadata) : null, req.ip);
