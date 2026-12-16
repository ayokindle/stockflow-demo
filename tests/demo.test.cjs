const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { checkDemoDatabase, installDemo } = require('../demo.cjs');
const { trade, setTimes } = require('../scripts/demo-data.cjs');

async function open(env, check) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { regenerate: done => done() }; next(); });
  const pool = { query: async (_sql, [email, role]) => ({ rows: [{ id: 1, email, role }] }) };
  installDemo(app, { pool, userSession: user => user, env: { DATABASE_URL: 'postgres://localhost/stockflow_demo', ...env } });
  app.use((_req, res) => res.status(299).json({ reached: true })); // Stands in for the real routes.
  const server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
  const call = async (method, path, body) => { const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
  try { await check(call); } finally { server.closeAllConnections(); server.close(); }
}

test('only a database with demo in its name is accepted', () => {
  assert.equal(checkDemoDatabase('postgres://u:p@localhost/stockflow_demo'), 'stockflow_demo');
  for (const url of ['postgres://localhost/stockflow', 'postgres://demo:demo@demo.example.com/stockflow', 'postgres://localhost/', 'postgres://localhost/demo"x', '', undefined]) assert.throws(() => checkDemoDatabase(url), /"demo" in its name/, String(url));
  assert.throws(() => installDemo({}, { env: { DEMO_MODE: 'true', DATABASE_URL: 'postgres://localhost/stockflow' } }), /"demo" in its name/);
});
test('without demo mode nobody can skip the login', () => open({}, async call => {
  assert.deepEqual((await call('GET', '/api/demo')).body, { accounts: [] });
  for (const [method, path] of [['POST', '/api/demo/login'], ['POST', '/api/auth/login'], ['PATCH', '/api/users/1']]) assert.equal((await call(method, path, { role: 'admin' })).status, 299, path);
}));
test('demo mode opens only its own accounts, and protects them', () => open({ DEMO_MODE: 'true' }, async call => {
  const { body } = await call('GET', '/api/demo');
  assert.deepEqual(body.accounts.map(account => account.role), ['admin', 'manager', 'staff']); assert.doesNotMatch(JSON.stringify(body), /@|password/);
  assert.equal((await call('POST', '/api/demo/login', { role: 'staff' })).body.user.role, 'staff');
  for (const role of ['owner', '', null, ['admin']]) assert.equal((await call('POST', '/api/demo/login', { role })).status, 400);
  for (const [method, path] of [['POST', '/api/auth/login'], ['POST', '/API/Auth/Register/'], ['POST', '/api/auth/forgot-password'], ['POST', '/api/auth/reset-password'], ['POST', '/api/auth/google'], ['PATCH', '/api/users/2'], ['PUT', '/api/products/1/photo']]) assert.equal((await call(method, path, {})).status, 403, path);
  assert.equal((await call('POST', '/api/auth/logout')).status, 299); assert.equal((await call('POST', '/api/sales-orders', {})).status, 299);
}));
test('one visitor can only make so many changes, and can still look around', () => open({ DEMO_MODE: 'true' }, async call => {
  const statuses = [];
  for (let i = 0; i < 155; i++) statuses.push((await call('POST', '/api/customers', {})).status);
  assert.equal(statuses.filter(status => status === 299).length, 150); assert.equal(statuses.filter(status => status === 429).length, 5);
  assert.match((await call('DELETE', '/api/dashboard/layout')).body.message, /try again in 15 minutes/);
  assert.equal((await call('GET', '/api/products')).status, 299);
}));
test('the demo data follows the rules of the app, whatever the time of day', () => {
  for (const now of [30, 9 * 3600, 23 * 3600]) {
    const { products, events, purchases, sales } = trade(); // Throws if stock goes below zero.
    setTimes(events, now);
    assert.ok(events.every((event, index) => event.time <= now && (!index || event.time >= events[index - 1].time)), 'in order, and not in the future');
    assert.equal(new Set(products.map(product => product.sku)).size, products.length);
    for (const order of purchases) assert.ok(order.lines.length && order.lines.every(line => line.quantity > 0 && line.received <= line.quantity), order.number);
    for (const order of sales) assert.ok(order.lines.length && order.lines.every(line => line.quantity > 0), order.number);
  }
});
