// Runs the real server with PostgreSQL and SMTP replaced by stubs.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const bcrypt = require('bcrypt');
let server, base, role = 'staff', assigned = false;
const user = () => ({ id: 9, full_name: 'Test', email: 'test@example.com', role, session_version: 0, email_verified: true, is_active: true, password_hash: bcrypt.hashSync('Password12', 4) });
const writes = [], sessions = new Map();
let sessionsFail = null;
const query = async (sql, values) => {
  if (/"user_sessions"/.test(sql)) {
    if (sessionsFail) throw Object.assign(new Error('sessions'), { code: sessionsFail });
    if (/^INSERT/.test(sql)) sessions.set(values[2], JSON.parse(JSON.stringify(values[0])));
    if (/^DELETE/.test(sql)) sessions.delete(values[0]);
    return { rows: /^SELECT/.test(sql) && sessions.has(values[0]) ? [{ sess: sessions.get(values[0]) }] : [] };
  }
  if (/^(INSERT INTO products|UPDATE (products|workspace))/.test(sql)) writes.push({ sql, values });
  if (/SELECT id, LOWER\(name\)/.test(sql)) return { rows: [{ id: 1, name: 'office' }] };
  if (/^SELECT sku, barcode FROM products/.test(sql)) return { rows: [{ sku: 'TAKEN', barcode: '5012345678900' }] };
  if (/FROM users WHERE (email|id)/.test(sql)) return { rows: [user()], rowCount: 1 };
  if (/FROM user_warehouse_access WHERE user_id/.test(sql)) return { rows: [], rowCount: assigned ? 1 : 0 };
  return { rows: [{ id: 1 }], rowCount: 1 };
};
before(async () => {
  Object.assign(process.env, { PORT: '0', SESSION_SECRET: 'test', NODE_ENV: 'test', DEMO_MODE: 'false', GOOGLE_CLIENT_ID: 'client', DATABASE_URL: 'postgres://stub' });
  const load = Module._load;
  Module._load = function (name, ...rest) {
    if (name === 'pg') return { Pool: class { on() {} query(...args) { return query(...args); } async connect() { return { query, release() {} }; } } };
    if (name === 'nodemailer') return { createTransport: () => ({ sendMail: async () => {} }) };
    return load.call(this, name, ...rest);
  };
  server = require('../server.cjs'); Module._load = load;
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
async function as(nextRole, nextAssigned) {
  role = nextRole; assigned = nextAssigned;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'Password12' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return (path, body, method = body ? 'POST' : 'GET') => fetch(base + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
}
const product = { name: 'Widget', sku: 'W-1', categoryId: 1 };
const reads = ['/api/workspace', '/api/options', '/api/warehouses', '/api/warehouses/1/inventory', '/api/stock-transfers/history', '/api/products?warehouse=1', '/api/dashboard', ...['stock-value', 'stock-by-category', 'stock-by-warehouse', 'low-stock', 'activity', 'top-movers', 'layout'].map(name => `/api/dashboard/${name}`)];

test('new staff accounts are held until a warehouse is assigned', async () => {
  const call = await as('staff', false);
  for (const path of reads) { const res = await call(path); assert.equal(res.status, 403, path); assert.equal((await res.json()).code, 'ACCESS_PENDING'); }
  for (const path of ['/api/products', '/api/products/import', '/api/products/1/movements', '/api/stock-transfers']) assert.equal((await call(path, {})).status, 403, path);
});
test('assigned staff keep workspace access but cannot add products', async () => {
  const call = await as('staff', true);
  assert.equal((await call('/api/workspace')).status, 200);
  assert.equal((await call('/api/products', product)).status, 403);
  assert.equal((await call('/api/products/import', { csv: 'name,unit_price\na,1' })).status, 403);
});
test('only administrators add, import or edit products', async () => {
  const manager = await as('manager', true);
  for (const [path, body, method] of [['/api/products', product], ['/api/products/import', { csv: 'name,unit_price\na,1' }], ['/api/products/1', product, 'PUT'], ['/api/products/1/photo', undefined, 'DELETE']]) assert.equal((await manager(path, body, method)).status, 403, path);
  assert.equal((await manager('/api/workspace')).status, 200);
  const admin = await as('admin', false); assert.equal((await admin('/api/products', product)).status, 201);
});
test('an import preview reports every problem and saves nothing', async () => {
  const call = await as('admin', false);
  const csv = ['name,sku,category,unit_price,reorder_level,barcode,vat_rate', 'Good,A-1,Office,2,0,96385074,5', 'Taken,taken,Office,2,1', 'Repeat,a-1,Office,2,1', 'Bad category,A-2,Toys,2,1', 'Bad price,A-3,Office,-2,1', 'Bad level,A-4,Office,2,1.5', 'Taken barcode,A-5,Office,2,1,5012345678900', 'Repeat barcode,A-6,Office,2,1,9638-5074', 'Bad barcode,A-7,Office,2,1,5012345678901', 'Bad VAT,A-8,Office,2,1,,17.5'].join('\n');
  writes.length = 0;
  const preview = await (await call('/api/products/import', { csv, preview: true })).json();
  assert.equal(preview.imported, 1); assert.equal(preview.skipped, 9); assert.equal(preview.errors.length, 9);
  assert.equal(writes.length, 0);
  await call('/api/products/import', { csv: 'name,sku,unit_price,reorder_level,barcode,vat_rate\nGood,A-1,2,0,036000291452,0%\nNone,A-2,2,0,,' });
  assert.deepEqual(writes.map(write => write.values), [['Good', 'A-1', null, 2, 0, '0036000291452', 'zero'], ['None', 'A-2', null, 2, 0, null, 'standard']]);
});
test('the VAT registration setting must be yes or no', async () => {
  const call = await as('admin', false);
  const save = vatRegistered => call('/api/workspace', { companyName: 'Acme', vatRegistered }, 'PUT');
  writes.length = 0;
  assert.equal((await save(false)).status, 200); assert.equal(writes[0].values.at(-1), false);
  for (const value of [undefined, null, 'no', 0]) assert.equal((await save(value)).status, 400, String(value));
  assert.equal(writes.length, 1);
});
test('only administrators can remove and restore products', async () => {
  for (const [path, archived] of [['/api/products/archive', true], ['/api/products/restore', false]]) {
    const manager = await as('manager', true);
    assert.equal((await manager(path, { productIds: [1] })).status, 403, path);
    const admin = await as('admin', false);
    for (const productIds of [[], [1, 1], ['1'], Array.from({ length: 101 }, (_, index) => index + 1)]) assert.equal((await admin(path, { productIds })).status, 400, path);
    writes.length = 0;
    const res = await admin(path, { productIds: [1] });
    assert.equal(res.status, 200); assert.deepEqual((await res.json()).productIds, [1]);
    assert.deepEqual(writes[0].values, [[1], archived]);
  }
});
test('security headers block inline scripts and framing', async () => {
  const { headers } = await fetch(`${base}/api/auth/me`);
  const csp = headers.get('content-security-policy');
  assert.doesNotMatch(csp.match(/script-src [^;]+/)[0], /unsafe-inline/);
  assert.match(csp, /script-src-attr 'none'/); assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff'); assert.equal(headers.get('x-frame-options'), 'DENY'); assert.equal(headers.get('x-powered-by'), null);
});
test('the Google config route sets only its own cookie, not a session', async () => {
  const cookies = (await fetch(`${base}/api/auth/google/config`)).headers.getSetCookie();
  assert.equal(cookies.length, 1); assert.match(cookies[0], /^google_nonce=.*HttpOnly/);
});
test('sessions are kept in the database, and end there on logout', async () => {
  sessions.clear();
  assert.equal((await fetch(`${base}/api/auth/me`)).status, 200); assert.equal(sessions.size, 0, 'visitors get no session');
  const call = await as('admin', false);
  assert.deepEqual([...sessions.values()].map(saved => [saved.user.id, saved.user.role]), [[9, 'admin']]);
  assert.doesNotMatch(JSON.stringify([...sessions.values()]), /password|\$2b\$/);
  assert.equal((await call('/api/auth/logout', {})).status, 204); assert.equal(sessions.size, 0);
  assert.equal((await (await call('/api/auth/me')).json()).user, null);
});
test('a problem with the session table is explained, and other errors are not mistaken for it', async () => {
  const call = await as('admin', false);
  for (const [code, message] of [['42P01', /update-tables\.sql/], ['ECONNREFUSED', /not available/]]) {
    sessionsFail = code;
    const res = await call('/api/auth/me'); sessionsFail = null;
    assert.equal(res.status, 503); assert.match((await res.json()).message, message);
  }
  const broken = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(broken.status, 400);
});
test('simultaneous wrong passwords are cut off after five, and a good login clears the count', async () => {
  // Its own address, so that the logins above don't count towards the limit for one address.
  const login = password => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ email: 'test@example.com', password }) });
  role = 'admin';
  for (let i = 0; i < 4; i++) assert.equal((await login('Wrong1234')).status, 401);
  assert.equal((await login('Password12')).status, 200);
  const statuses = (await Promise.all(Array.from({ length: 12 }, () => login('Wrong1234')))).map(res => res.status);
  assert.equal(statuses.filter(status => status === 401).length, 5);
  assert.equal(statuses.filter(status => status === 429).length, 7);
  const locked = await login('Password12');
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).message, /Try again in 15 minutes, or use Forgot password/);
});
