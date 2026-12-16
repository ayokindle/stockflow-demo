const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { installGoogleAuth: install } = require('../auth.cjs');
const NONCE = 'a'.repeat(64);
const profile = { sub: 'google-user-1', nonce: NONCE, email: 'user@gmail.com', email_verified: true, name: 'Test User' };
function fixture({ claims = profile, query = async () => ({ rows: [] }), disabled = false, badToken = false } = {}) {
  const routes = {}; let verified = 0, emailed = 0;
  install({ get(path, handler) { routes[path] = handler; }, post(path, handler) { routes[path] = handler; } }, {
    secret: 'test-secret', env: { GOOGLE_CLIENT_ID: disabled ? '' : 'client-id' },
    pool: { async connect() { return { query, release() {} }; } },
    userSession: user => ({ id: user.id, role: user.role }),
    issueAuthEmail: async () => { emailed++; }, bootstrapData: async () => {},
    verifier: { async verifyIdToken(options) { verified++; assert.equal(options.audience, 'client-id'); if (badToken) throw new Error('bad signature'); return { getPayload: () => claims }; } }
  });
  const session = { save(cb) { cb(); }, regenerate(cb) { cb(); } };
  const signedCookie = (expires, secret = 'test-secret') => { const value = `${NONCE}.${expires}`; return `google_nonce=${value}.${crypto.createHmac('sha256', secret).update(`google-nonce:${value}`).digest('hex')}`; };
  const headers = { cookie: signedCookie(Date.now() + 10000) };
  return { session, headers, signedCookie, get verified() { return verified; }, get emailed() { return emailed; }, async call(body = { credential: 'signed-token', nonce: NONCE }, path = '/api/auth/google') {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, set() {}, cookie(name, value) { this.cookies = { ...this.cookies, [name]: value }; }, clearCookie() {} };
    await routes[path]({ body, session, headers, is: () => true }, res); return res;
  } };
}
test('disabled Google config leaves password login available', async () => {
  const f = fixture({ disabled: true });
  assert.deepEqual((await f.call({}, '/api/auth/google/config')).body, { enabled: false });
});
test('Google config issues a signed cookie without touching the session', async () => {
  const f = fixture();
  const before = { ...f.session };
  const res = await f.call({}, '/api/auth/google/config');
  assert.ok(res.cookies.google_nonce.startsWith(`${res.body.nonce}.`));
  assert.deepEqual({ ...f.session }, before);
});
test('CSRF nonce mismatch and expired session are rejected before token verification', async () => {
  const f = fixture();
  assert.equal((await f.call({ credential: 'token', nonce: 'wrong' })).statusCode, 400);
  f.headers.cookie = f.signedCookie(Date.now() - 1000);
  assert.equal((await f.call()).statusCode, 400);
  f.headers.cookie = f.signedCookie(Date.now() + 10000, 'forged-secret');
  assert.equal((await f.call()).statusCode, 400);
  f.headers.cookie = '';
  assert.equal((await f.call()).statusCode, 400); assert.equal(f.verified, 0);
});
test('invalid Google tokens and nonce claims are rejected', async () => {
  for (const options of [{ badToken: true }, { claims: { ...profile, nonce: 'wrong' } }, { claims: { ...profile, email_verified: false } }]) {
    assert.equal((await fixture(options).call()).statusCode, 401);
  }
});
test('returning Google user logs in by subject and challenge cannot be replayed', async () => {
  const f = fixture({ query: async sql => ({ rows: sql.includes('WHERE google_sub') ? [{ id: 4, role: 'staff', is_active: true, email_verified: true }] : [] }) });
  const result = await f.call(); assert.equal(result.statusCode, 200); assert.equal(result.body.user.id, 4);
  assert.equal((await f.call()).statusCode, 400);
});
test('unverified existing password account cannot be taken over by email matching', async () => {
  const queries = [];
  const f = fixture({ query: async sql => { queries.push(sql); return { rows: sql.includes('LOWER(email)') ? [{ id: 4, is_active: true, email_verified: false }] : [] }; } });
  assert.equal((await f.call()).statusCode, 409);
  assert.ok(!queries.some(sql => sql.startsWith('UPDATE')));
  assert.ok(queries.includes('ROLLBACK'));
});
test('verified existing account can link an authoritative Google identity', async () => {
  const user = { id: 4, role: 'admin', is_active: true, email_verified: true };
  const f = fixture({ query: async sql => ({ rows: sql.includes('LOWER(email)') || sql.startsWith('UPDATE') ? [user] : [] }) });
  assert.equal((await f.call()).body.user.role, 'admin');
});
test('new Google accounts use verified provider claims and existing role policy', async () => {
  for (const email of ['user@gmail.com', 'user@example.com']) {
    let insertion;
    const f = fixture({ claims: { ...profile, email }, query: async (sql, values) => {
      if (sql.includes('COUNT(*)')) return { rows: [{ count: 2 }] };
      if (sql.startsWith('INSERT')) { insertion = values; return { rows: [{ id: 5, email, role: values[2], is_active: true, email_verified: values[3] }] }; }
      return { rows: [] };
    } });
    const res = await f.call();
    assert.equal(insertion[2], 'staff');
    assert.equal(insertion[4], profile.sub);
    if (email.endsWith('@gmail.com')) { assert.equal(res.body.user.id, 5); assert.equal(f.emailed, 0); }
    else { assert.equal(res.body.verificationRequired, true); assert.equal(f.emailed, 1); }
  }
});
test('disabled Google account cannot sign in', async () => {
  const f = fixture({ query: async sql => ({ rows: sql.includes('WHERE google_sub') ? [{ id: 4, is_active: false }] : [] }) });
  assert.equal((await f.call()).statusCode, 403);
});
