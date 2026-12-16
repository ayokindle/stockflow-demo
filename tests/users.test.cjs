const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../users.cjs');
const createWarehouseAccess = require('../warehouse-access.cjs');
function fixture({ target = { id: 2, full_name: 'Staff User', email: 'staff@example.com', role: 'staff', is_active: true, email_verified: true }, actor, count = 2 } = {}) {
  const queries = [], routes = {};
  const sent = [];
  const current = actor || { role: 'admin', is_active: true, email_verified: true, session_version: 0 };
  const query = async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('SELECT role,')) return { rows: [current] };
    if (sql.includes('COUNT(*)')) return { rows: [{ count }] };
    if (sql.startsWith('SELECT warehouse_id')) return { rows: [{ warehouse_id: 2 }] };
    if (sql.startsWith('SELECT id, name FROM warehouses')) return { rows: args[0].map(id => ({ id, name: `Warehouse ${id}` })), rowCount: args[0].length };
    if (sql.startsWith('UPDATE')) return { rows: [{ ...target, role: args[0], is_active: args[1] }] };
    return { rows: target ? [target] : [], rowCount: target ? 1 : 0 };
  };
  install({ get(path, ...handlers) { routes.get = handlers; }, patch(path, ...handlers) { routes.patch = handlers; } }, {
    pool: { query, async connect() { return { query, release() {} }; } },
    requireAuth(req, res, next) { return req.session.user ? next() : res.status(401).json({}); },
    requireAdmin(req, res, next) { return req.session.user?.role === 'admin' ? next() : res.status(403).json({}); },
    requireManager(req, res, next) { return !req.session.user ? res.status(401).json({}) : ['admin', 'manager'].includes(req.session.user.role) ? next() : res.status(403).json({}); },
    warehouseAccess: createWarehouseAccess({ query }),
    async sendMail(...args) { sent.push(args); }
  });
  return { queries, sent, async call({ method = 'patch', id = '2', body = { role: 'manager', isActive: true }, user = { id: 1, role: 'admin', sessionVersion: 0 } } = {}) {
    body = { ...body, warehouseIds: body.warehouseIds ?? (body.role === 'admin' ? [] : [2]) };
    const req = { params: { id }, body, session: { user }, is: () => true };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, set() {} };
    let index = 0; const next = () => routes[method][index++]?.(req, res, next);
    await next(); return res;
  } };
}
test('staff cannot list users, and only administrators can change them', async () => {
  for (const [method, user, status] of [['get', null, 401], ['patch', null, 401], ['get', { id: 1, role: 'staff' }, 403], ['patch', { id: 1, role: 'staff' }, 403], ['patch', { id: 1, role: 'manager' }, 403]]) {
    const f=fixture(); assert.equal((await f.call({method,user})).statusCode,status); assert.equal(f.queries.length,0);
  }
});
test('a manager lists only the staff and warehouses they are assigned to', async () => {
  const f = fixture(); assert.equal((await f.call({ method: 'get', user: { id: 7, role: 'manager' } })).statusCode, 200);
  assert.equal(f.queries.length, 2);
  for (const { sql, args } of f.queries) { assert.deepEqual(args, [7]); assert.match(sql, /is_admin_only = FALSE AND EXISTS \(SELECT 1 FROM user_warehouse_access uwa WHERE uwa\.user_id = \$1/); }
  assert.match(f.queries[0].sql, /WHERE role = 'staff' AND EXISTS/); assert.doesNotMatch(f.queries[0].sql, /password_hash|google_sub/);
});
test('invalid role and status cannot reach the database', async () => {
  for (const body of [{role:'owner',isActive:true},{role:'staff',isActive:'false'}]) {
    const f=fixture(); assert.equal((await f.call({body})).statusCode,400); assert.equal(f.queries.length,0);
  }
});
test('staff requires exactly one non-admin warehouse and managers may have several', async () => {
  for (const body of [{ role: 'staff', isActive: true, warehouseIds: [] }, { role: 'staff', isActive: true, warehouseIds: [2, 3] }]) {
    const f = fixture(); assert.equal((await f.call({ body })).statusCode, 400);
  }
  const f = fixture(); assert.equal((await f.call({ body: { role: 'manager', isActive: true, warehouseIds: [2, 3] } })).statusCode, 200);
});
test('staff can be deactivated without a warehouse but not given several', async () => {
  const f = fixture(); assert.equal((await f.call({ body: { role: 'staff', isActive: false, warehouseIds: [] } })).statusCode, 200);
  const several = fixture(); assert.equal((await several.call({ body: { role: 'staff', isActive: false, warehouseIds: [2, 3] } })).statusCode, 400);
});
test('administrators are implicit warehouse owners', async () => {
  const f = fixture(); assert.equal((await f.call({ body: { role: 'admin', isActive: true, warehouseIds: [2] } })).statusCode, 400);
});
test('admin cannot demote or deactivate self', async () => {
  for (const body of [{role:'staff',isActive:true},{role:'admin',isActive:false}]) {
    const f=fixture({target:{id:1,role:'admin',is_active:true,email_verified:true}});
    assert.equal((await f.call({id:'1',body})).statusCode,409);
    assert.ok(!f.queries.some(q=>q.sql.startsWith('UPDATE')));
  }
});
test('last usable admin cannot be removed', async () => {
  const f=fixture({target:{id:2,role:'admin',is_active:true,email_verified:true},count:1});
  assert.equal((await f.call()).statusCode,409);
});
test('stale administrator rights are rechecked inside transaction', async () => {
  const f=fixture({actor:{role:'staff',is_active:true,email_verified:true,session_version:1}});
  assert.equal((await f.call()).statusCode,403);
  assert.ok(!f.queries.some(q=>q.sql.startsWith('UPDATE')));
});
test('role and activation changes invalidate sessions and return safe columns', async () => {
  const f=fixture();
  assert.equal((await f.call({body:{role:'manager',isActive:false}})).statusCode,200);
  const update=f.queries.find(q=>q.sql.startsWith('UPDATE'));
  assert.match(update.sql,/session_version=session_version\+1/);
  assert.doesNotMatch(update.sql,/password_hash|google_sub/);
  assert.deepEqual(update.args,['manager',false,2]);
  assert.equal(f.queries.at(-1).sql,'COMMIT');
});
test('assignment changes invalidate sessions even without a role change', async () => {
  const f = fixture(); await f.call({ body: { role: 'staff', isActive: true, warehouseIds: [3] } });
  const update = f.queries.find(q => q.sql.startsWith('UPDATE'));
  assert.match(update.sql, /session_version=session_version\+1/);
  assert.ok(f.queries.some(q => q.sql.startsWith('DELETE FROM user_warehouse_access')));
});
test('role and warehouse changes notify an active user with a dashboard login link', async () => {
  const f = fixture();
  assert.equal((await f.call({ body: { role: 'manager', isActive: true, warehouseIds: [3] } })).statusCode, 200);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0][0], 'staff@example.com');
  assert.match(f.sent[0][1], /access has been updated/i);
  assert.match(f.sent[0][2], /Log in to your dashboard/);
  assert.match(f.sent[0][2], /Warehouse 3/);
});
test('unchanged values do not revoke sessions', async () => {
  const f=fixture(); await f.call({body:{role:'staff',isActive:true}});
  assert.ok(!f.queries.some(q=>q.sql.startsWith('UPDATE')));
});
test('missing users return 404', async () => {
  const f=fixture({target:null}); assert.equal((await f.call()).statusCode,404);
});
