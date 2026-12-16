// Shared by purchase-orders.cjs, sales-orders.cjs and products.cjs.
const { rateOf } = require('./vat.cjs');
const MAX_INT = 2147483647;
const MAX_MONEY = 9999999999.99; // NUMERIC(12, 2)
const MAX_LINES = 200;
const positiveInt = value => { const number = Number(value); return Number.isInteger(number) && number > 0 && number <= MAX_INT ? number : null; };
const optionalText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const pennies = value => Math.round(Number(value) * 100);

// An expected problem, shown to the user as it is.
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

// Wraps a route so every failure becomes a JSON message. `needsUpdate` is
// shown when the database lacks a table or column that update-tables.sql adds.
const routeWrapper = needsUpdate => (failure, handler) => async (req, res) => {
  try { await handler(req, res); }
  catch (error) {
    if (error instanceof Refused) return res.status(error.status).json({ message: error.message });
    console.error(`${failure}:`, error.code || error.name);
    if (['42P01', '42703'].includes(error.code)) return res.status(503).json({ message: needsUpdate });
    res.status(500).json({ message: `${failure}. Please try again.` });
  }
};

async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
}

// Reads text fields given as [key, label, limit] and checks any email address.
function readContact(body, fields) {
  const contact = {};
  for (const [key, label, limit] of fields) {
    contact[key] = optionalText(body?.[key]);
    if (contact[key]?.length > limit) throw new Refused(400, `${label} must be ${limit} characters or fewer.`);
  }
  if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) throw new Refused(400, 'Enter a valid email address.');
  return contact;
}

function readNote(value) {
  const note = optionalText(value);
  if (note?.length > 1000) throw new Refused(400, 'The note must be 1000 characters or fewer.');
  return note;
}

// `priceKey` is the request's name for the price, and `priceLabel` the user's.
function readLines(items, priceKey, priceLabel) {
  if (!Array.isArray(items) || !items.length) throw new Refused(400, 'Add at least one product.');
  if (items.length > MAX_LINES) throw new Refused(400, `An order can have up to ${MAX_LINES} products.`);
  const lines = items.map((item, index) => {
    const productId = positiveInt(item?.productId), quantity = positiveInt(item?.quantity), given = item?.[priceKey];
    const price = given === '' || given === null || given === undefined ? NaN : Number(given);
    if (!productId) throw new Refused(400, `Line ${index + 1}: choose a product.`);
    if (!quantity) throw new Refused(400, `Line ${index + 1}: enter a whole quantity of 1 or more.`);
    if (!(price >= 0 && price <= MAX_MONEY)) throw new Refused(400, `Line ${index + 1}: enter a ${priceLabel} of 0 or more.`);
    return { productId, quantity, price: pennies(price) / 100, lineTotal: pennies(price) * quantity / 100 };
  });
  if (new Set(lines.map(line => line.productId)).size !== lines.length) throw new Refused(400, 'Each product can only be on the order once.');
  return lines;
}

// Adds up lines of { rate, pennies }, in pennies. VAT is worked out once for each
// rate. `included` means the prices already contain it, as shop prices do. A line
// without a rate has no VAT. frontend/src/vat.js must give the same answers.
function vatTotals(lines, included) {
  const byRate = new Map();
  let sum = 0, tax = 0;
  for (const { rate, pennies: amount } of lines) {
    sum += amount;
    if (rate !== null) byRate.set(rate, (byRate.get(rate) || 0) + amount);
  }
  for (const [rate, amount] of byRate) tax += Math.round(amount * rate / (included ? 100 + rate : 100));
  return included ? { subtotal: sum - tax, tax, total: sum } : { subtotal: sum, tax, total: sum + tax };
}

// Checks the order's warehouse and products, gives each item its VAT, then
// returns [subtotal, VAT, total]. Selling prices include VAT, and a business
// that is not VAT registered has none on its sales. Supplier costs exclude VAT.
async function checkAndTotal(client, order, { selling }) {
  if (!(await client.query('SELECT 1 FROM warehouses WHERE id=$1', [order.warehouseId])).rowCount) throw new Refused(400, 'This warehouse no longer exists.');
  const { rows: products } = await client.query('SELECT id, vat_code FROM products WHERE id = ANY($1::int[]) AND is_archived = FALSE', [order.items.map(item => item.productId)]);
  if (products.length !== order.items.length) throw new Refused(400, 'One or more products are no longer available.');
  const hasVat = !selling || (await client.query('SELECT vat_registered FROM workspace LIMIT 1')).rows[0]?.vat_registered !== false;
  for (const item of order.items) {
    item.vatCode = hasVat ? products.find(product => product.id === item.productId).vat_code : null;
    item.vatRate = hasVat ? rateOf(item.vatCode) : null;
  }
  const totals = vatTotals(order.items.map(item => ({ rate: item.vatRate, pennies: pennies(item.lineTotal) })), selling);
  if (totals.total / 100 > MAX_MONEY) throw new Refused(400, 'The order total is too large.');
  return [totals.subtotal / 100, totals.tax / 100, totals.total / 100];
}

module.exports = { Refused, positiveInt, optionalText, routeWrapper, transaction, readContact, readNote, readLines, vatTotals, checkAndTotal };
