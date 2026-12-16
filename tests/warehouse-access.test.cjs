const { test } = require('node:test');
const assert = require('node:assert/strict');
const createWarehouseAccess = require('../warehouse-access.cjs');

test('administrators have unrestricted warehouse access', async () => {
  const access = createWarehouseAccess({ query: async () => { throw new Error('Admins do not need assignments'); } });
  assert.equal(await access.canAccess({ id: 1, role: 'admin' }, 1), true);
  assert.equal(access.accessibleWarehouseClause({ id: 1, role: 'admin' }).sql, 'TRUE');
});

test('non-admin access always excludes admin-only warehouses', () => {
  const access = createWarehouseAccess({ query: async () => ({ rowCount: 0 }) });
  const clause = access.accessibleWarehouseClause({ id: 7, role: 'staff' });
  assert.match(clause.sql, /is_admin_only = FALSE/);
  assert.deepEqual(clause.values, [7]);
});

test('unassigned or invalid warehouses return a safe denial', async () => {
  const access = createWarehouseAccess({ query: async () => ({ rowCount: 0 }) });
  for (const warehouseId of [2, 'bad']) {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    assert.equal(await access.requireAccess({ session: { user: { id: 7, role: 'staff' } } }, res, warehouseId), false);
    assert.ok([400, 403].includes(res.statusCode));
  }
});

test('assigned non-admin access checks that the warehouse is not admin-only', async () => {
  let sql;
  const access = createWarehouseAccess({ query: async value => { sql = value; return { rowCount: 1 }; } });
  assert.equal(await access.canAccess({ id: 7, role: 'manager' }, 3), true);
  assert.match(sql, /w\.is_admin_only = FALSE/);
});
