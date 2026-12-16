const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../sales-orders.cjs');
// Runs the routes against a stubbed order for 3 and 2 units, with `stock` held.
function fixture({ role = 'staff', customer = null, visible = true, status = 'confirmed', stock = { 1: 3, 2: 2 }, reserved = {}, access = true } = {}) {
  const routes = {}, guards = {}, queries = [];
  const rowsFor = sql => {
    if (sql.includes('FOR UPDATE')) return [{ id: 8, order_number: 'SO-00008', status, customer_id: customer }];
    if (sql.startsWith('SELECT 1 FROM customers c')) return visible ? [{}] : [];
    if (sql.startsWith('SELECT id, product_id')) return [{ id: 80, product_id: 2, warehouse_id: 2, quantity: 2 }, { id: 81, product_id: 1, warehouse_id: 2, quantity: 3 }];
    if (sql.includes('AS on_hand')) return [1, 2].map(id => ({ id, on_hand: stock[id] || 0, reserved: reserved[id] || 0 }));
    if (sql.startsWith('SELECT id, vat_code')) return [{ id: 1, vat_code: 'standard' }];
    if (sql.startsWith('SELECT i.id')) return [];
    if (sql.includes('FOR NO KEY UPDATE')) return [{ id: 1, name: 'Lamp' }, { id: 2, name: 'Chair' }];
    return [{ id: 8, warehouse_id: 2 }];
  };
  const query = async (sql, args) => { queries.push({ sql, args }); const rows = rowsFor(sql); return { rows, rowCount: rows.length }; };
  const add = method => (path, guard, handler) => { routes[`${method} ${path}`] = handler; guards[`${method} ${path}`] = guard; };
  install({ get: add('GET'), post: add('POST'), put: add('PUT') }, { pool: { query, async connect() { return { query, release() {} }; } }, requireMember: 'member', requireManager: 'manager', warehouseAccess: { canAccess: async () => access, accessibleWarehouseClause: user => user.role === 'admin' ? { sql: 'TRUE', values: [] } : { sql: 'w.allowed = $1', values: [user.id] } } });
  return {
    queries, guards, all: start => queries.filter(entry => entry.sql.startsWith(start)),
    async call(route, body) {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
      await routes[route]({ params: { id: '8' }, body, session: { user: { id: 9, role } } }, res); return res;
    }
  };
}
const FULFIL = 'POST /api/sales-orders/:id/fulfil';
const order = change => ({ warehouseId: 2, items: [{ productId: 1, quantity: 3, unitPrice: 1.15 }], ...change });

test('fulfilling locks the products, then takes every item out of stock', async () => {
  const f = fixture(); assert.equal((await f.call(FULFIL, { paymentMethod: 'cash' })).statusCode, 200);
  assert.deepEqual(f.all('INSERT INTO stock_movements').map(entry => entry.args), [[2, 2, 9, 2, 'Sales order SO-00008'], [1, 2, 9, 3, 'Sales order SO-00008']]);
  const at = text => f.queries.findIndex(entry => entry.sql.includes(text));
  assert.ok(at('FOR NO KEY UPDATE') < at('SUM(CASE') && at('SUM(CASE') < at('INSERT INTO stock_movements'));
});
test('a sale that is short of any item takes nothing', async () => {
  for (const stock of [{ 1: 2, 2: 2 }, { 1: 3 }, { 1: 3, 2: -4 }]) {
    const f = fixture({ stock }), res = await f.call(FULFIL, {}); assert.equal(res.statusCode, 409); assert.match(res.body.message, /^Not enough stock: /);
    assert.equal(f.all('INSERT').length, 0); assert.equal(f.all('COMMIT').length, 0);
  }
});
test('confirming needs stock that no other sale has reserved', async () => {
  const CONFIRM = 'POST /api/sales-orders/:id/confirm';
  let f = fixture({ status: 'pending' }); assert.equal((await f.call(CONFIRM)).statusCode, 200); assert.equal(f.all('INSERT INTO stock_movements').length, 0);
  f = fixture({ status: 'pending', reserved: { 2: 1 } }); const res = await f.call(CONFIRM);
  assert.equal(res.statusCode, 409); assert.equal(res.body.message, 'Not enough stock: Chair (1 available, 2 needed).'); assert.equal(f.all('UPDATE').length, 0);
  // Its own reservation must not count against it when it is fulfilled.
  assert.equal((await fixture({ reserved: { 1: 3, 2: 2 } }).call(FULFIL, {})).statusCode, 200);
});
test('each action is only allowed at the right stage', async () => {
  for (const [action, status, code] of [['confirm', 'pending', 200], ['confirm', 'confirmed', 409], ['fulfil', 'pending', 409], ['fulfil', 'fulfilled', 409], ['fulfil', 'cancelled', 409], ['cancel', 'confirmed', 200], ['cancel', 'fulfilled', 409]]) {
    const f = fixture({ status }); assert.equal((await f.call(`POST /api/sales-orders/:id/${action}`, {})).statusCode, code, `${action} ${status}`);
    if (action !== 'fulfil') assert.equal(f.all('INSERT INTO stock_movements').length, 0);
  }
  assert.equal((await fixture().call('PUT /api/sales-orders/:id', order())).statusCode, 409);
});
test('people without access to the warehouse cannot use its sales', async () => {
  for (const [route, body] of [['GET /api/sales-orders/:id'], ['POST /api/sales-orders', order()], ['POST /api/sales-orders/:id/cancel'], [FULFIL, {}]]) {
    const f = fixture({ access: false }); assert.equal((await f.call(route, body)).statusCode, 403, route); assert.equal(f.all('INSERT').length, 0);
  }
});
test('invalid sales never reach the database, and password hashes are never read', async () => {
  for (const body of [order({ warehouseId: '' }), order({ customerId: 'x' }), order({ paymentMethod: 'iou' }), order({ items: [] }), order({ items: [{ productId: 1, quantity: 1, unitPrice: '' }] })]) {
    const f = fixture(); assert.equal((await f.call('POST /api/sales-orders', body)).statusCode, 400, JSON.stringify(body)); assert.equal(f.queries.length, 0);
  }
  const f = fixture({ role: 'manager' }); await f.call('GET /api/customers'); assert.doesNotMatch(f.queries[0].sql, /password|\*/);
});
test('customer details are only for managers and administrators', () => {
  const { guards } = fixture();
  for (const route of ['GET /api/customers', 'POST /api/customers', 'PUT /api/customers/:id']) assert.equal(guards[route], 'manager', route);
});
test('managers see only customers linked to their warehouses, and administrators see all', async () => {
  const manager = fixture({ role: 'manager' }); await manager.call('GET /api/customers');
  assert.match(manager.queries[0].sql, /w\.allowed = \$1/); assert.match(manager.queries[0].sql, /c\.created_by = \$1 AND NOT EXISTS/); assert.deepEqual(manager.queries[0].args, [9]);
  const admin = fixture({ role: 'admin' }); await admin.call('GET /api/customers'); assert.match(admin.queries[0].sql, /WHERE TRUE ORDER/);
  const other = fixture({ role: 'manager', visible: false });
  assert.equal((await other.call('PUT /api/customers/:id', { fullName: 'Changed' })).statusCode, 404); assert.equal(other.all('UPDATE').length, 0);
  assert.equal((await other.call('POST /api/sales-orders', order({ customerId: 5 }))).statusCode, 400); assert.equal(other.all('INSERT').length, 0);
});
test('staff cannot attach a customer, and leave the one on a draft alone', async () => {
  let f = fixture(); assert.equal((await f.call('POST /api/sales-orders', order({ customerId: 5 }))).statusCode, 403); assert.equal(f.all('INSERT').length, 0);
  f = fixture({ status: 'pending', customer: 5 }); assert.equal((await f.call('PUT /api/sales-orders/:id', order({ customerId: 6 }))).statusCode, 403); assert.equal(f.all('UPDATE').length, 0);
  for (const customerId of ['', 5]) { f = fixture({ status: 'pending', customer: 5 }); await f.call('PUT /api/sales-orders/:id', order({ customerId })); assert.equal(f.all('UPDATE sales_orders')[0]?.args[1], 5); }
});
