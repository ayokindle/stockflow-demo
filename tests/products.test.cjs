const { test } = require('node:test');
const assert = require('node:assert/strict');
const install = require('../products.cjs');
const { readBarcode } = install;

function fixture(query = async () => ({ rows: [{ id: 5 }], rowCount: 1 })) {
  const routes = {}, queries = [];
  const add = method => (path, guard, ...handlers) => { routes[`${method} ${path}`] = { guard, handler: handlers.at(-1) }; };
  install({ get: add('GET'), post: add('POST'), put: add('PUT'), delete: add('DELETE') }, {
    requireMember: 'member', requireAdmin: 'admin', pool: { query: async (sql, values) => { queries.push({ sql, values }); return query(sql, values); } }
  });
  return {
    routes, queries,
    async call(route, body, { id = '5', query: search = {} } = {}) {
      const res = { statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, set(name, value) { this.headers[name] = value; return this; }, type() { return this; }, send(value) { this.body = value; return this; } };
      await routes[route].handler({ params: { id }, body, query: search }, res); return res;
    }
  };
}
const CREATE = 'POST /api/products', EDIT = 'PUT /api/products/:id', PHOTO = 'PUT /api/products/:id/photo';
const product = change => ({ name: ' Milk ', sku: 'milk-1', categoryId: '1', unitPrice: '1.45', reorderLevel: '3', barcode: '', ...change });

test('barcodes are checked, and a UPC is stored as the matching EAN-13', () => {
  assert.equal(readBarcode('5012345 678900'), '5012345678900'); assert.equal(readBarcode('96385074'), '96385074');
  assert.equal(readBarcode('036000291452'), '0036000291452'); assert.equal(readBarcode('0036000291452'), '0036000291452');
  for (const empty of ['', ' ', null, undefined]) assert.equal(readBarcode(empty), null);
  for (const wrong of ['5012345678901', '5012345678090', '123', '5.01235E+12', '50123456789000']) assert.throws(() => readBarcode(wrong), /barcode/, wrong);
});
test('only administrators change products and photos', () => {
  const { routes } = fixture();
  for (const [route, { guard }] of Object.entries(routes)) assert.equal(guard, route.startsWith('GET') ? 'member' : 'admin', route);
});
test('saving a product cleans its details and refuses invalid ones', async () => {
  const f = fixture(); assert.equal((await f.call(CREATE, product())).statusCode, 201);
  assert.deepEqual(f.queries[0].values, ['Milk', 'MILK-1', 1, 1.45, 3, null, null, 'standard']);
  assert.equal((await f.call(EDIT, product({ categoryId: '', vatCode: 'zero' }))).statusCode, 200);
  assert.equal((await fixture().call(EDIT, product())).statusCode, 400); // An edit never guesses the VAT rate. assert.equal(f.queries[1].values.at(-1), 5);
  const bad = fixture();
  for (const change of [{ name: ' ' }, { sku: '' }, { categoryId: '' }, { unitPrice: -1 }, { unitPrice: 'x' }, { reorderLevel: 1.5 }, { barcode: '123' }, { vatCode: 'luxury' }, { name: 'a'.repeat(161) }]) assert.equal((await bad.call(CREATE, product(change))).statusCode, 400, JSON.stringify(change));
  assert.equal(bad.queries.length, 0);
});
test('a barcode in use names the product that has it', async () => {
  const taken = constraint => async sql => { if (sql.startsWith('SELECT name')) return { rows: [{ name: 'Old milk', is_archived: true }] }; throw Object.assign(new Error(), { code: '23505', constraint }); };
  let res = await fixture(taken('products_barcode_key')).call(EDIT, product({ barcode: '5012345678900', vatCode: 'zero' }));
  assert.equal(res.statusCode, 409); assert.equal(res.body.message, 'This barcode already belongs to Old milk, which was removed.');
  res = await fixture(taken('products_sku_key')).call(EDIT, product({ vatCode: 'zero' })); assert.equal(res.body.message, 'This SKU already exists.');
});
test('photos must be JPEG and belong to a product that exists', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const f = fixture(); assert.equal((await f.call(PHOTO, jpeg)).statusCode, 200); assert.deepEqual(f.queries[0].values, [5, jpeg]);
  for (const body of [undefined, {}, Buffer.alloc(0), Buffer.from('<svg onload=alert(1)>')]) assert.equal((await fixture().call(PHOTO, body)).statusCode, 400);
  const none = () => fixture(async () => ({ rows: [], rowCount: 0 }));
  assert.equal((await none().call(PHOTO, jpeg)).statusCode, 404); assert.equal((await none().call('GET /api/products/:id/photo')).statusCode, 404);
});
test('a database that has not been updated is explained', async () => {
  const res = await fixture(async () => { throw Object.assign(new Error(), { code: '42703' }); }).call(CREATE, product());
  assert.equal(res.statusCode, 503); assert.match(res.body.message, /update-tables\.sql/);
});
