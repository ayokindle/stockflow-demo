const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../dashboard.cjs');
const createWarehouseAccess = require('../warehouse-access.cjs');
const { WIDGETS, defaultLayout, completeLayout } = require('../dashboard-layout.cjs');
// Runs the routes with the real access rule and a stubbed database.
function fixture({ role = 'staff', rows = [{}], error } = {}) {
  const routes = {}, queries = [];
  const pool = { async query(sql, args) { queries.push({ sql, args }); if (error) throw Object.assign(new Error('stub'), { code: error }); return { rows, rowCount: rows.length }; } };
  const add = method => (path, _guard, handler) => { routes[`${method} ${path}`] = handler; };
  install({ get: add('GET'), put: add('PUT'), delete: add('DELETE') }, { pool, requireMember: [], warehouseAccess: createWarehouseAccess(pool) });
  return {
    queries, routes,
    async call(route, { query = {}, body } = {}) {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
      await routes[route]({ query, body, session: { user: { id: 9, role } } }, res); return res;
    }
  };
}
const LAYOUT = '/api/dashboard/layout';

test('every widget reads stock only through the warehouses the person may see', async () => {
  for (const role of ['staff', 'manager']) {
    const f = fixture({ role });
    const reads = Object.keys(f.routes).filter(route => !route.endsWith(LAYOUT));
    assert.equal(reads.length, WIDGETS.length + 1);
    for (const route of reads) {
      f.queries.length = 0; assert.equal((await f.call(route)).statusCode, 200, route);
      const [{ sql, args }] = f.queries;
      assert.match(sql, /WITH allowed AS \(SELECT w\.id, w\.name FROM warehouses w WHERE w\.is_admin_only = FALSE AND EXISTS \(SELECT 1 FROM user_warehouse_access uwa WHERE uwa\.user_id = \$1 /, route);
      assert.equal(args[0], 9, route);
      // Movements and warehouses are read once each, inside the limited parts.
      assert.equal(sql.match(/(FROM|JOIN) stock_movements/g).length, 1, route); assert.match(sql, /FROM stock_movements sm JOIN allowed ON/);
      assert.equal(sql.match(/(FROM|JOIN) warehouses/g).length, 1, route);
    }
  }
});
test('a period must be one that is offered', async () => {
  for (const path of ['stock-value', 'top-movers']) {
    const f = fixture();
    for (const days of ['7', '30 days', '-30', ['30', '90']]) assert.equal((await f.call(`GET /api/dashboard/${path}`, { query: { days } })).statusCode, 400, `${path} ${days}`);
    assert.equal(f.queries.length, 0);
    await f.call(`GET /api/dashboard/${path}`, { query: { days: '90' } }); assert.deepEqual(f.queries[0].args, [9, 90]);
  }
});
test('categories after the fifth are added together as Other', async () => {
  const rows = [60, 50, 40, 30, 20, 7, 3].map((units, id) => ({ id, name: `C${id}`, units }));
  const { body } = await fixture({ rows }).call('GET /api/dashboard/stock-by-category');
  assert.equal(body.total, 210); assert.equal(body.categories.length, 5); assert.deepEqual(body.other, { count: 2, units: 10 });
  assert.equal((await fixture({ rows: rows.slice(0, 5) }).call('GET /api/dashboard/stock-by-category')).body.other, null);
});
test('a layout is always saved for the person logged in', async () => {
  const f = fixture(), layout = defaultLayout('staff');
  assert.equal((await f.call(`PUT ${LAYOUT}`, { body: { layout: layout.map(item => ({ ...item, extra: 1 })), userId: 1, user_id: 1 } })).statusCode, 200);
  assert.equal(f.queries[0].args[0], 9); assert.deepEqual(JSON.parse(f.queries[0].args[1]), layout);
  await f.call(`DELETE ${LAYOUT}`); assert.deepEqual(f.queries[1].args, [9]);
});
test('a layout with a wrong widget, position or size is refused', async () => {
  const [first, ...rest] = defaultLayout('admin');
  for (const bad of [undefined, 'x', rest, [rest[0], ...rest], [null, ...rest], ...[{ id: 'other' }, { x: 9 }, { x: -1 }, { y: 1e9 }, { w: 13 }, { h: 0 }, { h: 1.5 }, { hidden: 'no' }].map(change => [{ ...first, ...change }, ...rest])]) {
    const f = fixture(); assert.equal((await f.call(`PUT ${LAYOUT}`, { body: { layout: bad } })).statusCode, 400, JSON.stringify(bad)); assert.equal(f.queries.length, 0);
  }
});
test('each role has its own default, which does not overlap', () => {
  for (const role of ['admin', 'manager', 'staff']) {
    const layout = defaultLayout(role); assert.deepEqual(layout.map(item => item.id).sort(), [...WIDGETS].sort());
    for (const a of layout) for (const b of layout) if (a !== b) assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, `${role}: ${a.id} and ${b.id}`);
  }
  assert.deepEqual(defaultLayout('staff').filter(item => item.hidden).map(item => item.id), ['stock-value', 'stock-by-warehouse']);
});
test('an older layout gains new widgets at the bottom and loses retired ones', () => {
  const layout = completeLayout([{ id: 'activity', x: 2, y: 0, w: 10, h: 9, hidden: false }, { id: 'retired', x: 0, y: 9, w: 4, h: 5, hidden: false }], 'admin');
  assert.deepEqual(layout.map(item => item.id).sort(), [...WIDGETS].sort()); assert.equal(layout[0].w, 10);
  assert.ok(layout.slice(1).every(item => item.y >= 9));
});
test('before the database update the default is shown and saving explains why it cannot', async () => {
  assert.deepEqual((await fixture({ error: '42P01' }).call(`GET ${LAYOUT}`)).body.layout, defaultLayout('staff'));
  const res = await fixture({ error: '42P01' }).call(`PUT ${LAYOUT}`, { body: { layout: defaultLayout('staff') } });
  assert.equal(res.statusCode, 503); assert.match(res.body.message, /update-tables\.sql/);
});
test('low stock is counted for each warehouse, even when only some of it is sent', async () => {
  const row = (id, warehouse_id, low) => ({ id, name: `P${id}`, sku: 'S', available: 1, reorder_level: 5, warehouse_id, warehouse: warehouse_id && `W${warehouse_id}`, low, place: 1 });
  const { body } = await fixture({ role: 'admin', rows: [row(1, 2, 30), row(1, 3, 2), row(2, 3, 2), row(3, null, 1)] }).call('GET /api/dashboard/low-stock');
  assert.equal(body.total, 33); assert.deepEqual(body.warehouses.map(item => [item.name, item.low]), [['W2', 30], ['W3', 2], [null, 1]]);
  assert.equal(body.products.length, 4); assert.equal('place' in body.products[0], false);
});
