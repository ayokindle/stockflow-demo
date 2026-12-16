const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const renderAuthEmail = require('./email-templates/render.cjs');
const createLimiter = require('./rate-limit.cjs');
const { waitText } = createLimiter;
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
const validPassword = value => typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value) <= 72 && /[A-Za-z]/.test(value) && /[0-9]/.test(value);

function installAuth(app, { pool, bcrypt, sendMail }) {
  const attempts = new Map();
  const timer = setInterval(() => { for (const [key, value] of attempts) if (value.until < Date.now()) attempts.delete(key); }, 60000);
  timer.unref();
  app.use('/api/auth', (req, res, next) => {
    if (req.method !== 'POST') return next();
    const key = req.ip;
    const now = Date.now();
    let entry = attempts.get(key);
    if (!entry || entry.until < now) { entry = { count: 0, until: now + 15 * 60000 }; attempts.set(key, entry); }
    if (++entry.count > 30) return res.status(429).json({ message: 'Too many attempts. Please try again in 15 minutes.' });
    next();
  });
  // Failed logins: a tight limit per account and IP address, plus a wider one
  // per account for guessing spread across many addresses.
  const loginByIp = createLimiter({ max: 5, minutes: 15 });
  const loginByAccount = createLimiter({ max: 20, minutes: 15 });
  const accountKey = email => email.trim().toLowerCase().slice(0, 150);
  const loginLimit = {
    wait: (email, ip) => Math.max(loginByIp.wait(`${ip} ${accountKey(email)}`), loginByAccount.wait(accountKey(email))),
    hit(email, ip) { loginByIp.hit(`${ip} ${accountKey(email)}`); loginByAccount.hit(accountKey(email)); },
    clear(email, ip) { loginByIp.clear(`${ip} ${accountKey(email)}`); loginByAccount.clear(accountKey(email)); }
  };
  // Reset and verification requests: lookups per IP address, emails per account.
  const lookups = createLimiter({ max: 10, minutes: 15 });
  const emailsSent = createLimiter({ max: 3, minutes: 60 });
  function appUrl() {
    const base = new URL(process.env.APP_URL || 'http://localhost:3001');
    if (!['http:', 'https:'].includes(base.protocol) || (process.env.NODE_ENV === 'production' && (!process.env.APP_URL || base.protocol !== 'https:'))) throw new Error('Configure APP_URL with the public HTTPS URL');
    return base;
  }
  async function issue(user, purpose) {
    const base = appUrl();
    const token = crypto.randomBytes(32).toString('hex');
    const minutes = purpose === 'password_reset' ? 30 : 1440;
    const result = await pool.query(`INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3,NOW() + $4 * INTERVAL '1 minute') ON CONFLICT (user_id, purpose) DO UPDATE SET token_hash=EXCLUDED.token_hash, expires_at=EXCLUDED.expires_at, created_at=NOW() WHERE auth_tokens.created_at < NOW() - INTERVAL '1 minute' RETURNING id`, [user.id, purpose, hashToken(token), minutes]);
    if (!result.rowCount) return false;
    base.pathname = '/'; base.search = ''; base.hash = new URLSearchParams({ action: purpose, token }).toString();
    const title = purpose === 'password_reset' ? 'Reset your password' : 'Verify your email';
    try {
      await sendMail(user.email, `StockFlow: ${title}`, renderAuthEmail({ actionUrl: base.href, email: user.email, purpose }), { purpose, actionUrl: base.href, name: user.full_name || 'there' });
    } catch (error) {
      await pool.query('DELETE FROM auth_tokens WHERE token_hash=$1', [hashToken(token)]);
      throw error;
    }
    return true;
  }
  // These replies deliberately say whether an account exists, so people get a
  // clear answer. The lookup limit above slows down guessing.
  for (const [route, purpose] of [['forgot-password', 'password_reset'], ['resend-verification', 'email_verification']]) {
    app.post(`/api/auth/${route}`, async (req, res) => {
      const email = req.body?.email;
      if (typeof email !== 'string' || email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ message: 'Enter a valid email address.' });
      const blocked = lookups.wait(req.ip);
      if (blocked) return res.status(429).json({ message: `Too many requests. Please try again in ${waitText(blocked)}.` });
      lookups.hit(req.ip);
      const reset = purpose === 'password_reset';
      let user;
      try {
        ({ rows: [user] } = await pool.query('SELECT id, email, full_name, email_verified, is_active FROM users WHERE email=LOWER($1)', [email.trim()]));
      } catch (error) {
        console.error('Auth account lookup failed:', error.code || error.name);
        return res.status(500).json({ message: 'We could not check this account. Please try again.' });
      }
      if (!user) return res.status(404).json({ message: 'No StockFlow account uses this email. Check the spelling or create an account.' });
      if (!user.is_active) return res.status(403).json({ message: 'This account is disabled. Contact your administrator.' });
      if (!reset && user.email_verified) return res.status(409).json({ message: 'This email is already verified. You can log in.' });
      const emailWait = emailsSent.wait(user.id);
      if (emailWait) return res.status(429).json({ message: `Several emails were already sent to this address. Check your inbox and spam folder, or try again in ${waitText(emailWait)}.` });
      try {
        if (!await issue(user, purpose)) return res.status(429).json({ message: 'An email was requested less than a minute ago. Check your inbox and spam folder, or try again in a minute.' });
      } catch (error) {
        console.error('Auth email request failed:', error.code || error.name);
        return res.status(502).json({ message: 'Your account was found, but the email could not be sent. Please try again later or contact your administrator.' });
      }
      emailsSent.hit(user.id);
      res.json({ message: `${reset ? 'Password reset' : 'Verification'} email sent to ${user.email}. The link expires in ${reset ? '30 minutes' : '24 hours'}. Check your spam folder if you do not see it.` });
    });
  }
  for (const [route, purpose] of [['verify-email', 'email_verification'], ['reset-password', 'password_reset']]) {
    app.post(`/api/auth/${route}`, async (req, res) => {
      const { token, password, confirmPassword } = req.body || {};
      if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return res.status(400).json({ message: 'This link is invalid or expired. Request a new email.' });
      if (purpose === 'password_reset' && (!validPassword(password) || password !== confirmPassword)) return res.status(400).json({ message: 'Passwords must match and contain at least 8 characters, a letter and a number (maximum 72 bytes).' });
      let connection;
      try {
        const passwordHash = purpose === 'password_reset' ? await bcrypt.hash(password, 12) : null;
        connection = await pool.connect();
        await connection.query('BEGIN');
        const { rows } = await connection.query('DELETE FROM auth_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>NOW() RETURNING user_id', [hashToken(token), purpose]);
        if (!rows.length) { await connection.query('ROLLBACK'); return res.status(400).json({ message: 'This link is invalid or expired. Request a new email.' }); }
        const updated = purpose === 'password_reset'
          ? await connection.query('UPDATE users SET password_hash=$1, session_version=session_version+1 WHERE id=$2 AND is_active=TRUE RETURNING id, email', [passwordHash, rows[0].user_id])
          : await connection.query('UPDATE users SET email_verified=TRUE WHERE id=$1 AND is_active=TRUE RETURNING id, email, full_name, role', [rows[0].user_id]);
        if (!updated.rowCount) { await connection.query('ROLLBACK'); return res.status(400).json({ message: 'This link is invalid or expired. Request a new email.' }); }
        await connection.query('COMMIT');
        // A completed reset lets the owner back in straight away.
        if (purpose === 'password_reset' && updated.rows[0]?.email) loginLimit.clear(updated.rows[0].email, req.ip);
        if (purpose === 'email_verification' && updated.rows[0].role === 'staff') {
          try {
            const base = appUrl();
            base.pathname = '/'; base.search = ''; base.hash = '';
            const user = updated.rows[0];
            await sendMail(user.email, 'StockFlow: Your email is verified', renderAuthEmail({ actionUrl: base.href, email: user.email, purpose: 'staff_email_verified' }), { purpose: 'staff_email_verified', actionUrl: base.href, name: user.full_name || 'there' });
          } catch (error) { console.error('Staff verification follow-up email failed:', error.code || error.name); }
        }
        res.json({ message: purpose === 'password_reset' ? 'Password reset. You can now log in.' : 'Email verified. You can now log in.' });
      } catch (error) {
        if (connection) await connection.query('ROLLBACK').catch(() => {});
        console.error('Auth token operation failed:', error.code || error.name);
        res.status(500).json({ message: 'Unable to complete the request. Please try again.' });
      } finally { connection?.release(); }
    });
  }
  return { issue, validPassword, loginLimit };
}

// -----------------------------------------------------------------------------
// Google sign-in routes
// -----------------------------------------------------------------------------
function installGoogleAuth(app, { pool, userSession, issueAuthEmail, bootstrapData, secret, env = process.env, verifier = new OAuth2Client() }) {
  const enabled = () => !!env.GOOGLE_CLIENT_ID?.trim();
  const saveSession = req => new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
  // The nonce lives in a short-lived signed cookie, so anonymous page views do
  // not create server-side sessions.
  const cookieName = 'google_nonce';
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: env.NODE_ENV === 'production', path: '/api/auth/google' };
  const sign = value => crypto.createHmac('sha256', secret).update(`google-nonce:${value}`).digest('hex');
  const usedNonces = new Map();
  function pendingNonce(req) {
    const match = /(?:^|;\s*)google_nonce=([0-9a-f]{64})\.(\d{13})\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
    if (!match) return null;
    const [, nonce, expires, signature] = match;
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(sign(`${nonce}.${expires}`)))) return null;
    return Number(expires) < Date.now() || usedNonces.has(nonce) ? null : { nonce, expires: Number(expires) };
  }
  app.get('/api/auth/google/config', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!enabled()) return res.json({ enabled: false });
    const nonce = crypto.randomBytes(32).toString('hex');
    const value = `${nonce}.${Date.now() + 10 * 60000}`;
    res.cookie(cookieName, `${value}.${sign(value)}`, { ...cookieOptions, maxAge: 10 * 60000 });
    res.json({ enabled: true, clientId: env.GOOGLE_CLIENT_ID, nonce });
  });
  app.post('/api/auth/google', async (req, res) => {
    if (!enabled()) return res.status(503).json({ message: 'Google sign-in is not configured yet.' });
    const pending = pendingNonce(req);
    const { credential, nonce } = req.body || {};
    // A browser-bound random nonce protects the custom JSON callback from CSRF.
    if (!req.is('application/json') || !pending || typeof nonce !== 'string' || nonce !== pending.nonce || typeof credential !== 'string' || credential.length > 20000) {
      return res.status(400).json({ message: 'Google sign-in expired. Please try again.' });
    }
    res.clearCookie(cookieName, cookieOptions);
    let connection;
    try {
      let profile;
      try {
        const ticket = await verifier.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
        profile = ticket.getPayload();
      } catch { return res.status(401).json({ message: 'Google could not verify this sign-in. Please try again.' }); }
      if (!profile || profile.nonce !== nonce || typeof profile.sub !== 'string' || !profile.sub || profile.sub.length > 255 || profile.email_verified !== true || typeof profile.email !== 'string' || profile.email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) {
        return res.status(401).json({ message: 'A verified Google email is required.' });
      }
      // Each verified nonce works once. Entries expire with the nonce itself.
      if (usedNonces.has(nonce)) return res.status(400).json({ message: 'Google sign-in expired. Please try again.' });
      for (const [used, expires] of usedNonces) if (expires < Date.now()) usedNonces.delete(used);
      usedNonces.set(nonce, pending.expires);
      const email = profile.email.toLowerCase();
      // Google is authoritative for Gmail and verified Workspace addresses.
      const authoritative = email.endsWith('@gmail.com') || (typeof profile.hd === 'string' && profile.hd.length > 0);
      connection = await pool.connect();
      await connection.query('BEGIN');
      // Serializes creation/linking with other writers, including password signup.
      await connection.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
      let { rows: [user] } = await connection.query('SELECT * FROM users WHERE google_sub=$1', [profile.sub]);
      let created = false;
      if (!user) {
        const existing = await connection.query('SELECT * FROM users WHERE LOWER(email)=$1', [email]);
        user = existing.rows[0];
        if (user) {
          if (!user.is_active || !user.email_verified || !authoritative || user.google_sub) {
            await connection.query('ROLLBACK');
            return res.status(409).json({ message: 'An account already uses this email. Please sign in with your password, or use Forgot password. Verify its email before using Google sign-in.' });
          }
          ({ rows: [user] } = await connection.query('UPDATE users SET google_sub=$1 WHERE id=$2 RETURNING *', [profile.sub, user.id]));
        } else {
          const { rows: [counts] } = await connection.query('SELECT COUNT(*)::int AS count FROM users');
          const name = (typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : email.split('@')[0]).slice(0, 120);
          ({ rows: [user] } = await connection.query('INSERT INTO users (full_name,email,password_hash,role,email_verified,google_sub) VALUES ($1,$2,NULL,$3,$4,$5) RETURNING *', [name, email, counts.count === 0 ? 'admin' : 'staff', authoritative, profile.sub]));
          created = true;
        }
      }
      if (!user.is_active) { await connection.query('ROLLBACK'); return res.status(403).json({ message: 'This account is disabled. Contact your administrator.' }); }
      await connection.query('COMMIT');
      connection.release(); connection = null;
      if (created) await bootstrapData();
      if (!user.email_verified) {
        try { await issueAuthEmail(user, 'email_verification'); }
        catch { return res.json({ verificationRequired: true, message: 'Please verify your email before signing in. The email could not be sent; try Google sign-in again shortly.' }); }
        return res.json({ verificationRequired: true, message: 'Check your inbox to verify this email address, then continue with Google again.' });
      }
      await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
      req.session.user = userSession(user);
      await saveSession(req);
      res.json({ user: req.session.user });
    } catch (error) {
      if (connection) await connection.query('ROLLBACK').catch(() => {});
      console.error('Google sign-in failed:', error.code || error.name);
      res.status(500).json({ message: 'Unable to complete Google sign-in. Please try again.' });
    } finally { connection?.release(); }
  });
}

module.exports = installAuth;
module.exports.installGoogleAuth = installGoogleAuth;
module.exports.waitText = waitText;
