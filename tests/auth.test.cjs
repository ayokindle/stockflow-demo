const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../auth.cjs');
function fixture(query, mailError) {
  const routes = {};
  const app = { use() {}, post(path, handler) { routes[path] = handler; } };
  const pool = { query, async connect() { return { query, release() {} }; } };
  const sent = [];
  const helpers = install(app, { pool, bcrypt: { async hash() { return 'hashed-password'; } }, async sendMail(...args) { const error = typeof mailError === 'function' ? mailError() : mailError; if (error) throw error; sent.push(args); } });
  return { helpers, sent, async call(path, body) {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await routes['/api/auth/' + path]({ body }, res); return res;
  } };
}
test('password rules reject short, missing letters/numbers, and bcrypt overflow', () => {
  const { helpers } = fixture();
  for (const value of ['abc1', 'abcdefgh', '12345678', 'a1' + 'x'.repeat(71), null]) assert.equal(helpers.validPassword(value), false);
  assert.equal(helpers.validPassword('LongPassword42!'), true);
});
test('malformed tokens and mismatching passwords do not access database', async () => {
  const f = fixture(() => { throw new Error('Unexpected database access'); });
  assert.equal((await f.call('verify-email', { token: 'bad' })).statusCode, 400);
  assert.equal((await f.call('reset-password', { token: 'a'.repeat(64), password: 'Password12', confirmPassword: 'different' })).statusCode, 400);
});
test('expired or already consumed token rolls back', async () => {
  const queries = [];
  const f = fixture(async sql => { queries.push(sql); return { rows: [], rowCount: 0 }; });
  assert.equal((await f.call('verify-email', { token: 'a'.repeat(64) })).statusCode, 400);
  assert.ok(queries.includes('ROLLBACK'));
  assert.ok(!queries.some(sql => sql.startsWith('UPDATE')));
});
test('password reset updates password and session version before commit', async () => {
  const queries = [];
  const f = fixture(async (sql, values) => { queries.push({ sql, values }); return { rows: sql.startsWith('DELETE') ? [{ user_id: 7 }] : [], rowCount: 1 }; });
  const res = await f.call('reset-password', { token: 'a'.repeat(64), password: 'Password12', confirmPassword: 'Password12' });
  assert.equal(res.statusCode, 200);
  const update = queries.find(q => q.sql.startsWith('UPDATE'));
  assert.match(update.sql, /session_version=session_version\+1/);
  assert.deepEqual(update.values, ['hashed-password', 7]);
  assert.equal(queries.at(-1).sql, 'COMMIT');
  assert.notEqual(queries.find(q => q.sql.startsWith('DELETE')).values[0], 'a'.repeat(64));
});
test('verification marks account verified in the transaction', async () => {
  const queries = [];
  const f = fixture(async sql => { queries.push(sql); return { rows: [{ user_id: 7 }], rowCount: 1 }; });
  assert.equal((await f.call('verify-email', { token: 'b'.repeat(64) })).statusCode, 200);
  assert.ok(queries.some(sql => sql.includes('SET email_verified=TRUE')));
  assert.equal(queries.at(-1), 'COMMIT');
});
test('staff receive the warehouse-access follow-up after their verification is committed', async () => {
  const queries = [];
  const f = fixture(async sql => {
    queries.push(sql);
    if (sql.startsWith('DELETE')) return { rows: [{ user_id: 7 }], rowCount: 1 };
    if (sql.startsWith('UPDATE')) return { rows: [{ id: 7, email: 'staff@example.com', full_name: 'Staff User', role: 'staff' }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  assert.equal((await f.call('verify-email', { token: 'c'.repeat(64) })).statusCode, 200);
  assert.equal(queries.at(-1), 'COMMIT');
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0][0], 'staff@example.com');
  assert.equal(f.sent[0][3].purpose, 'staff_email_verified');
  assert.match(f.sent[0][2], /administrator will notify you/i);
});
// Runs a recovery request against one stored user, with optional failures.
async function requestEmail(path, user, { issued = 1, mailError, queryError } = {}) {
  const queries = [];
  const f = fixture(async sql => {
    queries.push(sql);
    if (queryError) throw queryError;
    return sql.startsWith('SELECT') ? { rows: user ? [user] : [] } : { rows: [], rowCount: issued };
  }, mailError);
  const res = await f.call(path, { email: 'person@example.com' });
  return { res, queries, sent: f.sent };
}
const member = { id: 7, email: 'person@example.com', full_name: 'Person', email_verified: true, is_active: true };
test('recovery requests report each account status and only send when allowed', async () => {
  const cases = [
    ['forgot-password', null, {}, 404, /No StockFlow account/, 0],
    ['forgot-password', { ...member, is_active: false }, {}, 403, /disabled/, 0],
    ['forgot-password', member, {}, 200, /Password reset email sent to person@example\.com.*30 minutes/, 1],
    ['forgot-password', member, { issued: 0 }, 429, /less than a minute ago/, 0],
    ['resend-verification', null, {}, 404, /No StockFlow account/, 0],
    ['resend-verification', member, {}, 409, /already verified/, 0],
    ['resend-verification', { ...member, email_verified: false }, {}, 200, /Verification email sent.*24 hours/, 1]
  ];
  for (const [path, user, options, status, message, sent] of cases) {
    const result = await requestEmail(path, user, options);
    assert.equal(result.res.statusCode, status);
    assert.match(result.res.body.message, message);
    assert.equal(result.sent.length, sent);
  }
});
test('a failed send is reported and its token is removed', async () => {
  const { res, queries } = await requestEmail('forgot-password', member, { mailError: new Error('smtp-secret-detail') });
  assert.equal(res.statusCode, 502);
  assert.match(res.body.message, /could not be sent/);
  assert.doesNotMatch(res.body.message, /smtp-secret-detail/);
  assert.ok(queries.at(-1).startsWith('DELETE FROM auth_tokens'));
});
test('a failed account lookup is not reported as a missing account', async () => {
  const { res, sent } = await requestEmail('forgot-password', member, { queryError: new Error('database down') });
  assert.equal(res.statusCode, 500);
  assert.equal(sent.length, 0);
});
test('each account gets at most three emails an hour, and failed sends do not count', async () => {
  let mailFails = true;
  const f = fixture(async sql => sql.startsWith('SELECT') ? { rows: [member] } : { rows: [], rowCount: 1 }, () => mailFails && new Error('down'));
  const ask = () => f.call('forgot-password', { email: member.email });
  assert.equal((await ask()).statusCode, 502);
  mailFails = false;
  for (let i = 0; i < 3; i++) assert.equal((await ask()).statusCode, 200);
  const res = await ask();
  assert.equal(res.statusCode, 429);
  assert.match(res.body.message, /Several emails were already sent.*60 minutes/);
  assert.equal(f.sent.length, 3);
});
test('account lookups are limited to ten per address', async () => {
  const f = fixture(async () => ({ rows: [] }));
  for (let i = 0; i < 10; i++) assert.equal((await f.call('forgot-password', { email: `guess${i}@example.com` })).statusCode, 404);
  assert.equal((await f.call('resend-verification', { email: 'guess@example.com' })).statusCode, 429);
});
test('login limits apply per address and per account, ignoring email case', () => {
  const { loginLimit } = fixture().helpers;
  for (let i = 0; i < 5; i++) loginLimit.hit('A@Example.com', 'ip1');
  assert.ok(loginLimit.wait('a@example.com', 'ip1') > 0);
  assert.equal(loginLimit.wait('a@example.com', 'ip2'), 0);
  assert.equal(loginLimit.wait('b@example.com', 'ip1'), 0);
  for (let i = 0; i < 15; i++) loginLimit.hit('a@example.com', `other${i}`);
  assert.ok(loginLimit.wait('a@example.com', 'ip2') > 0);
  loginLimit.clear('a@example.com', 'ip1');
  assert.equal(loginLimit.wait('a@example.com', 'ip1'), 0);
});
test('a limit ends when its window does', t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const limiter = require('../rate-limit.cjs')({ max: 1, minutes: 15 });
  limiter.hit('key');
  assert.equal(limiter.wait('key'), 15);
  t.mock.timers.tick(15 * 60000);
  assert.equal(limiter.wait('key'), 0);
});
test('a completed password reset lifts the login limit', async () => {
  const f = fixture(async sql => sql.startsWith('DELETE') ? { rows: [{ user_id: 7 }], rowCount: 1 } : { rows: [{ id: 7, email: 'a@example.com' }], rowCount: 1 });
  for (let i = 0; i < 5; i++) f.helpers.loginLimit.hit('a@example.com', undefined);
  assert.ok(f.helpers.loginLimit.wait('a@example.com', undefined) > 0);
  assert.equal((await f.call('reset-password', { token: 'd'.repeat(64), password: 'Password12', confirmPassword: 'Password12' })).statusCode, 200);
  assert.equal(f.helpers.loginLimit.wait('a@example.com', undefined), 0);
});
