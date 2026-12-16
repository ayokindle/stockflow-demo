const { test } = require('node:test');
const assert = require('node:assert/strict');
const { vatTotals, checkAndTotal } = require('../order-helpers.cjs');
const { readVatCode } = require('../products.cjs');

// The front end runs the same cases.
test('VAT is taken out of selling prices and added to supplier costs, once for each rate', () => {
  for (const { lines, included, ...expected } of require('./vat-cases.json')) assert.deepEqual(vatTotals(lines, included), expected);
});
test('VAT rates can be given as a code or a percentage', () => {
  for (const [value, code] of [['standard', 'standard'], ['20', 'standard'], ['20%', 'standard'], ['20.00', 'standard'], ['5', 'reduced'], ['0', 'zero'], ['Zero-rated', 'zero'], [' Exempt ', 'exempt']]) assert.equal(readVatCode(value), code, value);
  for (const value of ['', null, '17.5', '-20', 'luxury']) assert.throws(() => readVatCode(value), /VAT rate/, String(value));
});
test('sales only carry VAT when the business is registered, but purchases always do', async () => {
  const total = async (selling, registered) => {
    const order = { warehouseId: 2, items: [{ productId: 1, lineTotal: 12 }, { productId: 2, lineTotal: 3 }] };
    const client = { query: async sql => sql.includes('vat_code') ? { rows: [{ id: 2, vat_code: 'zero' }, { id: 1, vat_code: 'standard' }] } : { rows: [{ vat_registered: registered }], rowCount: 1 } };
    return { totals: await checkAndTotal(client, order, { selling }), vat: order.items.map(item => [item.vatCode, item.vatRate]) };
  };
  const both = [['standard', 20], ['zero', 0]], none = [[null, null], [null, null]];
  assert.deepEqual(await total(true, true), { totals: [13, 2, 15], vat: both });
  assert.deepEqual(await total(true, false), { totals: [15, 0, 15], vat: none });
  assert.deepEqual(await total(false, false), { totals: [15, 2.4, 17.4], vat: both });
});
