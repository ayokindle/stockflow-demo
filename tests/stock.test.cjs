const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../stock.cjs');
function fixture({ qty = 5, reserved = 0, product = true } = {}) {
  const routes = {}, queries = [];
  const query = async (sql, args) => {
    queries.push({ sql, args });
    if (sql.startsWith('SELECT id FROM products')) return { rows: [], rowCount: product ? 1 : 0 };
    if (sql.includes('AS on_hand')) return { rows: [{ id: 1, on_hand: qty, reserved }] };
    return { rows: [{ id: 1 }], rowCount: 1 };
  };
  install({ post(path, _guard, handler) { routes[path] = handler; } }, {
    pool: { query() { throw new Error('Stock changes must use one transaction'); }, async connect() { return { query, release() {} }; } },
    requireMember: [], warehouseAccess: { requireAccess: async () => true }
  });
  const call = async (path, body) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await routes[path]({ body, params: { id: '1' }, session: { user: { id: 9 } } }, res); return res;
  };
  return { queries, inserts: () => queries.filter(q => q.sql.startsWith('INSERT')).map(q => [q.args[1], q.args[3], q.args[4]]),
    move: (movementType, quantity) => call('/api/products/:id/movements', { warehouseId: 2, movementType, quantity }),
    transfer: body => call('/api/stock-transfers', { productId: 1, fromWarehouseId: 2, toWarehouseId: 3, quantity: 5, ...body }) };
}
test('removals beyond the balance are rejected and rolled back', async () => {
  for (const run of [f => f.move('stock_out', 6), f => f.move('adjustment', -6), f => f.transfer({ quantity: 6 })]) {
    const f = fixture(); const res = await run(f);
    assert.equal(res.statusCode, 400); assert.match(res.body.message, /Only 5 units/);
    assert.deepEqual(f.inserts(), []); assert.equal(f.queries.at(-1).sql, 'ROLLBACK');
  }
});
test('the product is locked before the balance is read, in one transaction', async () => {
  const f = fixture(); assert.equal((await f.move('stock_out', 5)).statusCode, 201);
  const order = ['BEGIN', 'FOR NO KEY UPDATE', 'AS on_hand', 'INSERT', 'COMMIT'].map(part => f.queries.findIndex(q => q.sql.includes(part)));
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
});
test('adjustments add and subtract', async () => {
  let f = fixture(); await f.move('adjustment', 4); assert.deepEqual(f.inserts(), [[2, 'adjustment_in', 4]]);
  f = fixture(); await f.move('adjustment', -4); assert.deepEqual(f.inserts(), [[2, 'adjustment', 4]]);
});
test('invalid quantities, products and same-warehouse transfers are rejected', async () => {
  for (const [type, quantity] of [['adjustment', 0], ['stock_out', -1], ['stock_in', 1.5], ['stock_in', 1e12], ['adjustment_in', 1]]) assert.equal((await fixture().move(type, quantity)).statusCode, 400);
  assert.equal((await fixture().transfer({ toWarehouseId: '2' })).statusCode, 400);
  assert.equal((await fixture({ product: false }).move('stock_in', 1)).statusCode, 404);
});
test('transfers write both sides', async () => {
  const f = fixture(); assert.equal((await f.transfer()).statusCode, 201);
  assert.deepEqual(f.inserts(), [[2, 'transfer_out', 5], [3, 'transfer_in', 5]]);
});
test('reserved stock cannot be removed or transferred, but a stock count can correct it', async () => {
  for (const run of [f => f.move('stock_out', 2), f => f.transfer({ quantity: 2 })]) {
    const f = fixture({ reserved: 4 }), res = await run(f);
    assert.equal(res.statusCode, 400); assert.equal(res.body.message, 'Only 1 unit available in this warehouse. Another 4 reserved for confirmed sales.'); assert.deepEqual(f.inserts(), []);
  }
  const f = fixture({ reserved: 4 }); assert.equal((await f.move('adjustment', -3)).statusCode, 201);
  assert.equal((await fixture({ reserved: 9 }).move('stock_out', 1)).body.message.startsWith('Only 0 units'), true);
});
