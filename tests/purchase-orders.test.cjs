const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../purchase-orders.cjs');
// Runs the routes against a stubbed order with 10 units, 4 of them received.
function fixture({ status = 'sent', received = 4, access = true } = {}) {
  const routes = {}, guards = {}, queries = [];
  const query = async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: 7, order_number: 'PO-00007', status }], rowCount: 1 };
    if (sql.startsWith('SELECT id, product_id')) return { rows: [{ id: 70, product_id: 1, warehouse_id: 2, quantity_ordered: 10, quantity_received: received }], rowCount: 1 };
    return { rows: [{ id: 7, warehouse_id: 2 }], rowCount: 1 };
  };
  const add = method => (path, guard, handler) => { routes[`${method} ${path}`] = handler; guards[`${method} ${path}`] = guard; };
  install({ get: add('GET'), post: add('POST'), put: add('PUT') }, { pool: { query, async connect() { return { query, release() {} }; } }, requireManager: 'manager', requireAdmin: 'admin', warehouseAccess: { canAccess: async () => access, accessibleWarehouseClause: () => ({ sql: 'TRUE', values: [] }) } });
  return {
    queries, guards, find: start => queries.find(entry => entry.sql.startsWith(start)),
    async call(route, body) {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
      await routes[route]({ params: { id: '7' }, body, session: { user: { id: 9, role: 'manager' } } }, res); return res;
    }
  };
}
const RECEIVE = 'POST /api/purchase-orders/:id/receive';
const delivery = (quantity, alreadyReceived = 4) => ({ items: [{ itemId: 70, quantity, alreadyReceived }] });
const order = change => ({ supplierId: 1, warehouseId: 2, items: [{ productId: 1, quantity: 3, unitCost: 1.15 }], ...change });

test('a delivery adds stock and completes the order only when everything has arrived', async () => {
  for (const [quantity, status] of [[5, 'sent'], [6, 'received']]) {
    const f = fixture(); assert.equal((await f.call(RECEIVE, delivery(quantity))).statusCode, 200);
    assert.deepEqual(f.find('INSERT INTO stock_movements').args, [1, 2, 9, quantity, 'Purchase order PO-00007']);
    assert.deepEqual(f.find('UPDATE purchase_order_items').args, [70, 4 + quantity]);
    assert.deepEqual(f.find('UPDATE purchase_orders').args, [7, status]);
  }
});
test('too many, repeated, empty or invalid deliveries add no stock', async () => {
  for (const [body, code] of [[delivery(7), 400], [delivery(5, 0), 409], [delivery(0), 400], [delivery(-1), 400], [delivery(1.5), 400], [{ items: [{ itemId: 99, quantity: 1, alreadyReceived: 0 }] }, 400], [{}, 400]]) {
    const f = fixture(); assert.equal((await f.call(RECEIVE, body)).statusCode, code, JSON.stringify(body));
    assert.equal(f.find('INSERT INTO stock_movements'), undefined); assert.equal(f.find('COMMIT'), undefined);
  }
});
test('each action is only allowed at the right stage', async () => {
  const cases = [['place', { status: 'draft', received: 0 }, 200], ['place', { status: 'sent' }, 409], ['cancel', { received: 0 }, 200], ['cancel', { received: 4 }, 409], ['close', { received: 4 }, 200], ['close', { received: 0 }, 409], ['close', { status: 'cancelled' }, 409]];
  for (const [action, state, code] of cases) assert.equal((await fixture(state).call(`POST /api/purchase-orders/:id/${action}`)).statusCode, code, `${action} ${JSON.stringify(state)}`);
  assert.equal((await fixture({ status: 'draft' }).call(RECEIVE, delivery(1))).statusCode, 409);
  assert.equal((await fixture().call('PUT /api/purchase-orders/:id', order())).statusCode, 409);
});
test('people without access to the warehouse cannot use its orders', async () => {
  for (const [route, body] of [['GET /api/purchase-orders/:id'], ['POST /api/purchase-orders', order()], ['POST /api/purchase-orders/:id/cancel'], [RECEIVE, delivery(1)]]) {
    const f = fixture({ access: false }); assert.equal((await f.call(route, body)).statusCode, 403, route); assert.equal(f.find('INSERT'), undefined);
  }
});
test('incomplete or invalid orders never reach the database', async () => {
  const line = change => order({ items: [{ productId: 1, quantity: 1, unitCost: 1, ...change }] });
  for (const body of [order({ supplierId: '' }), order({ warehouseId: '' }), order({ items: [] }), order({ expectedAt: '2027-02-30' }), line({ quantity: 0 }), line({ unitCost: '' }), line({ unitCost: -1 }), order({ items: [...line().items, ...line().items] })]) {
    const f = fixture(); assert.equal((await f.call('POST /api/purchase-orders', body)).statusCode, 400, JSON.stringify(body)); assert.equal(f.queries.length, 0);
  }
});
test('managers can follow orders and receive deliveries, and only administrators do the rest', () => {
  const { guards } = fixture();
  const manager = Object.keys(guards).filter(route => guards[route] === 'manager');
  assert.deepEqual(manager.sort(), ['GET /api/purchase-orders', 'GET /api/purchase-orders/:id', RECEIVE]);
  assert.ok(Object.values(guards).every(guard => ['manager', 'admin'].includes(guard)));
});
