#!/usr/bin/env node
// Fills the demo database with a year of trading for a made-up grocery business.
// It EMPTIES StockFlow's tables first, so it only accepts one with "demo" in its name.
// Run it again at any time to start afresh: the dates always lead up to today.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { Client } = require('pg');
const { ACCOUNTS, checkDemoDatabase } = require('../demo.cjs');
const { vatTotals } = require('../order-helpers.cjs');
const { rateOf } = require('../vat.cjs');

const DAYS = 365;
const DAY = 86400;

// The same numbers every time, so two people see the same demo.
let seed = 20;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const between = (low, high) => low + Math.floor(random() * (high - low + 1));
const pick = list => list[between(0, list.length - 1)];
const some = (list, count) => [...list].map(item => [random(), item]).sort((a, b) => a[0] - b[0]).slice(0, count).map(([, item]) => item);

const USERS = [
  ...ACCOUNTS.map(({ name, email, role }) => ({ name, email, role, warehouses: { admin: [], manager: [2, 3], staff: [2] }[role] })),
  { name: 'Dana Cole', email: 'dana@example.com', role: 'manager', warehouses: [4] },
  { name: 'Jo Evans', email: 'jo@example.com', role: 'staff', warehouses: [3] },
  { name: 'Chris Bailey', email: 'chris@example.com', role: 'staff', warehouses: [4] },
  { name: 'Robin Hart', email: 'robin@example.com', role: 'staff', warehouses: [] } // Waiting for access.
].map((user, index) => ({ ...user, id: index + 1 }));
const ADMIN = 1;

const WAREHOUSES = [['Main warehouse', 'Fareham', true], ['Portsmouth store', 'Portsmouth', false], ['Southampton store', 'Southampton', false], ['Winchester store', 'Winchester', false]];
const MAIN = 1;
const STORES = [{ id: 2, share: 1 }, { id: 3, share: 0.85 }, { id: 4, share: 0.6 }];

const SUPPLIERS = [
  ['Hillside Dairy', 'Megan Price'], ['Crumb & Co Bakery', 'Tom Ashby'], ['Solent Drinks', 'Aisha Khan'],
  ['Pantry Wholesale', 'Luke Fenton'], ['Frostline Foods', 'Grace Osei'], ['Cleanwell Supplies', 'Harry Dunn']
];

// [name, price including VAT, VAT rate, units sold a day in the busiest store]
const CATALOGUE = [
  ['Dairy', '#2563eb', 1, [['Semi-skimmed milk 2L', 1.65, 'zero', 16], ['Whole milk 1L', 1.2, 'zero', 8], ['Mature cheddar 400g', 3.75, 'zero', 5], ['Salted butter 250g', 2.2, 'zero', 6], ['Natural yoghurt 500g', 1.45, 'zero', 4], ['Free range eggs, 12', 3.1, 'zero', 7]]],
  ['Bakery', '#d97706', 2, [['Sourdough loaf', 2.95, 'zero', 7], ['Wholemeal bread 800g', 1.35, 'zero', 11], ['Croissants, 4 pack', 2.1, 'zero', 5], ['Bagels, 5 pack', 1.6, 'zero', 4], ['Crumpets, 6 pack', 1.1, 'zero', 4], ['Fruit scones, 4 pack', 1.75, 'zero', 2]]],
  ['Drinks', '#16a34a', 3, [['Orange juice 1L', 1.95, 'standard', 7], ['Sparkling water, 6 pack', 2.85, 'standard', 5], ['Apple juice 1L', 1.7, 'standard', 4], ['Ground coffee 227g', 4.5, 'zero', 4], ['Tea bags, 80', 2.75, 'zero', 5], ['Ginger beer, 4 pack', 3.2, 'standard', 3], ['Elderflower cordial 500ml', 3.4, 'standard', 2]]],
  ['Snacks', '#dc2626', 4, [['Sea salt crisps 150g', 1.85, 'standard', 8], ['Milk chocolate bar 100g', 1.5, 'standard', 9], ['Oat biscuits 300g', 1.3, 'zero', 5], ['Salted peanuts 200g', 1.6, 'standard', 3], ['Dark chocolate bar 100g', 1.9, 'standard', 4], ['Cereal bars, 6 pack', 2.4, 'standard', 3]]],
  ['Store cupboard', '#7c3aed', 4, [['Penne pasta 500g', 1.05, 'zero', 8], ['Basmati rice 1kg', 2.9, 'zero', 4], ['Chopped tomatoes 400g', 0.75, 'zero', 12], ['Olive oil 500ml', 6.95, 'zero', 2], ['Baked beans, 4 pack', 2.8, 'zero', 5], ['Plain flour 1.5kg', 1.25, 'zero', 3], ['Strawberry jam 340g', 1.95, 'zero', 2]]],
  ['Frozen', '#0891b2', 5, [['Garden peas 900g', 2.05, 'zero', 4], ['Fish fingers, 10', 3.25, 'zero', 4], ['Margherita pizza', 3.5, 'zero', 5], ['Vanilla ice cream 1L', 3.6, 'standard', 3], ['Oven chips 1.5kg', 2.95, 'zero', 5]]],
  ['Household', '#475569', 6, [['Washing-up liquid 500ml', 1.4, 'standard', 5], ['Kitchen roll, 2 pack', 2.6, 'standard', 5], ['Toilet roll, 9 pack', 5.25, 'standard', 6], ['Laundry capsules, 30', 7.5, 'standard', 2], ['Bin bags, 20', 2.3, 'standard', 3], ['Surface cleaner 750ml', 2.15, 'standard', 3]]],
  ['Toiletries', '#db2777', 6, [['Toothpaste 75ml', 2.25, 'standard', 4], ['Shampoo 400ml', 3.95, 'standard', 3], ['Shower gel 250ml', 1.95, 'standard', 4], ['Hand soap 250ml', 1.25, 'standard', 4]]],
  ['Pet food', '#ca8a04', 4, [['Dog biscuits 1kg', 3.85, 'standard', 2], ['Cat food pouches, 12', 4.6, 'standard', 4], ['Cat litter 10L', 5.5, 'standard', 1.5]]]
];

const CUSTOMERS = [['Harbour Lane Café', 2], ['Northbrook Primary School', 2], ['Eleanor Whitfield', 2], ['The Anchor Guest House', 3], ['Marcus Adeyemi', 3], ['Westgate Community Centre', 3], ['St Swithun Tea Rooms', 4], ['Ivy Cottage B&B', 4], ['Daniel Okafor', 4]];

// GS1 keeps codes starting with 2 for use inside a shop, so these are nobody's.
function barcode(id) {
  const digits = `2000000${String(id).padStart(5, '0')}`;
  const sum = [...digits].reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0);
  return digits + (10 - sum % 10) % 10;
}

// Trades one day at a time. Each entry in `events` is [day, what happened], in
// order, and the times are added afterwards.
function trade() {
  const categories = [], products = [];
  for (const [category, colour, supplier, items] of CATALOGUE) {
    categories.push({ name: category, colour });
    for (const [name, price, vat, daily] of items) {
      const id = products.length + 1;
      products.push({
        id, name, price, vat, daily, supplier, category: categories.length, barcode: barcode(id),
        sku: `${category.slice(0, 3).toUpperCase()}-${String(id).padStart(3, '0')}`,
        level: Math.max(4, Math.round(daily * 4)), cost: Math.round(price * 100 / (1 + rateOf(vat) / 100) * 0.62) / 100,
        stores: STORES.filter(store => store.id === 2 || random() < 0.85)
      });
    }
  }
  const perDay = product => product.stores.reduce((sum, store) => sum + product.daily * store.share, 0);
  const people = id => USERS.filter(user => user.warehouses.includes(id));
  const managerOf = id => people(id).find(user => user.role === 'manager').id;

  const stock = new Map(), held = new Map(), events = [], purchases = [], sales = [];
  let today = [];
  const at = (product, warehouse) => stock.get(`${product.id} ${warehouse}`) || 0;
  const free = (product, warehouse) => at(product, warehouse) - (held.get(`${product.id} ${warehouse}`) || 0);
  const move = (product, warehouse, type, quantity, user, note) => {
    const sign = ['stock_in', 'transfer_in', 'adjustment_in'].includes(type) ? 1 : -1;
    stock.set(`${product.id} ${warehouse}`, at(product, warehouse) + sign * quantity);
    if (at(product, warehouse) < 0) throw new Error(`The demo data took ${product.name} below zero.`);
    return { product: product.id, warehouse, type, quantity, user, note };
  };

  function order(supplier, day, lines, changes = {}) {
    const purchase = { id: purchases.length + 1, supplier, warehouse: MAIN, status: 'sent', day, due: day - 4, lines: lines.map(line => ({ ...line, received: 0 })), ...changes };
    purchase.number = `PO-${String(purchase.id).padStart(5, '0')}`;
    purchases.push(purchase);
    today.push({ stamp: time => { purchase.created = purchase.updated = time; } });
    return purchase;
  }
  function receive(purchase, share = 1) {
    const movements = purchase.lines.map(line => {
      const quantity = Math.min(line.quantity - line.received, Math.round(line.quantity * share));
      line.received += quantity;
      return quantity && move(line.product, purchase.warehouse, 'stock_in', quantity, purchase.warehouse === MAIN ? ADMIN : managerOf(purchase.warehouse), `Purchase order ${purchase.number}`);
    }).filter(Boolean);
    const complete = purchase.lines.every(line => line.received === line.quantity);
    if (complete) purchase.status = 'received';
    today.push({ movements, stamp: time => { purchase.updated = time; if (complete) purchase.received = time; } });
  }
  function sell(store, day, status, customer) {
    const range = products.filter(product => product.stores.some(({ id }) => id === store) && free(product, store) > 8);
    const lines = some(range, between(2, 5)).map(product => ({ product, quantity: between(1, customer ? Math.min(12, free(product, store) - 4) : 3) }));
    const sale = {
      id: sales.length + 1, store, status, customer, lines, number: `SO-${String(sales.length + 1).padStart(5, '0')}`,
      // Only managers and administrators can choose a customer.
      user: customer ? managerOf(store) : pick(people(store)).id, payment: status === 'fulfilled' ? customer ? pick(['card', 'transfer']) : pick(['card', 'card', 'cash']) : null
    };
    sales.push(sale);
    today.push({ stamp: time => { sale.created = sale.updated = time; } });
    if (status === 'confirmed') for (const { product, quantity } of lines) held.set(`${product.id} ${store}`, (held.get(`${product.id} ${store}`) || 0) + quantity);
    if (status === 'fulfilled') today.push({
      movements: lines.map(({ product, quantity }) => move(product, store, 'stock_out', quantity, sale.user, `Sales order ${sale.number}`)),
      stamp: time => { sale.fulfilled = sale.updated = time; }
    });
  }

  for (let day = DAYS; day >= 0; day--) {
    today = [];
    if (day === DAYS) for (const product of products) {
      today.push({ movements: [move(product, MAIN, 'stock_in', Math.round(perDay(product) * between(20, 38)), ADMIN, 'Opening stock')] });
      for (const store of product.stores) today.push({ movements: [move(product, store.id, 'stock_in', Math.round(product.daily * store.share * between(8, 16)) + 2, ADMIN, 'Opening stock')] });
    }

    // Deliveries from suppliers. The last few are handled by hand below.
    for (const purchase of purchases) if (purchase.status === 'sent' && purchase.due === day && !purchase.late) receive(purchase);
    SUPPLIERS.forEach((_, index) => {
      if (day === DAYS || day < 5 || (day + index * 4) % 25) return;
      const lines = products.filter(product => product.supplier === index + 1)
        .map(product => ({ product, quantity: Math.ceil((perDay(product) * between(36, 44) - at(product, MAIN)) / 6) * 6 })).filter(line => line.quantity > 0);
      if (lines.length) order(index + 1, day, lines);
    });

    // Each store is topped up from the main warehouse twice a week, though not
    // always in the last fortnight. That leaves a few things to restock.
    for (const store of STORES) if ((day + store.id) % 3 === 0) for (const product of products) {
      if (!product.stores.includes(store)) continue;
      const daily = product.daily * store.share, have = at(product, store.id);
      if (have > daily * 8 || (day < 14 && random() < 0.42)) continue;
      const quantity = Math.min(Math.ceil(daily * between(12, 16)), free(product, MAIN));
      if (quantity > 0) today.push({ movements: [move(product, MAIN, 'transfer_out', quantity, ADMIN, 'Store top-up'), move(product, store.id, 'transfer_in', quantity, ADMIN, 'Store top-up')] });
    }

    // Till sales are entered for each product every few days, not one by one.
    const season = 1 + 0.18 * Math.sin((DAYS - day) / 58);
    for (const store of STORES) for (const product of products) {
      if (!product.stores.includes(store) || random() > 0.22) continue;
      const quantity = Math.min(free(product, store.id), Math.round(product.daily * store.share * season * (2.5 + random() * 4)));
      if (quantity > 0) today.push({ movements: [move(product, store.id, 'stock_out', quantity, pick(people(store.id)).id, 'Till sales')] });
    }
    if (random() < 0.3) {
      const store = pick(STORES), product = pick(products), lost = random() < 0.75;
      if (at(product, store.id) > 12) today.push({ movements: [move(product, store.id, lost ? 'adjustment' : 'adjustment_in', between(1, 4), managerOf(store.id), lost ? pick(['Damaged', 'Out of date', 'Stock count']) : 'Stock count')] });
    }

    // Sales orders, for customers and the odd walk-in.
    if (day <= 45 && day > 0) for (let count = between(0, 2); count > 0; count--) {
      const store = pick(STORES).id;
      sell(store, day, random() < 0.06 ? 'cancelled' : 'fulfilled', random() < 0.7 ? pick(CUSTOMERS.map(([, home], index) => ({ id: index + 1, home })).filter(({ home }) => home === store)).id : null);
    }
    const lowest = supplier => products.filter(product => product.supplier === supplier).sort((a, b) => at(a, MAIN) / perDay(a) - at(b, MAIN) / perDay(b));
    const lines = (supplier, count) => lowest(supplier).slice(0, count).map(product => ({ product, quantity: Math.ceil(perDay(product) * 14 / 6) * 6 }));
    // Fresh goods sometimes go straight to a store, where its manager receives them.
    const direct = supplier => products.filter(product => product.supplier === supplier).map(product => ({ product, quantity: Math.ceil(product.daily) * 3 }));
    if ([30, 16].includes(day)) order(2, day, direct(2), { warehouse: 2 });
    if (day === 9) order(4, day, lines(4, 5), { late: true, due: 3, note: 'Second half of the delivery is on back order.' });
    if (day === 4) receive(purchases.find(purchase => purchase.late), 0.5);
    if (day === 3) order(6, day, lines(6, 3), { status: 'cancelled', note: 'Ordered twice by mistake.' });
    if (day === 2) { order(1, day, direct(1), { late: true, due: 0, warehouse: 2 }); sell(2, day, 'confirmed', 1); }
    if (day === 1) { order(5, day, lines(5, 3), { late: true, due: -5 }); sell(3, day, 'confirmed', 4); sell(2, day, 'confirmed', 2); }
    if (day === 0) { order(2, day, lines(2, 4), { status: 'draft', due: -6, note: 'Check the bagel price before placing.' }); sell(4, day, 'pending', 8); sell(2, day, 'pending', null); }
    for (const event of today) events.push({ day, ...event });
  }
  return { categories, products, events, purchases, sales };
}

// Spreads each day's events between 7am and 7pm. Today's are fitted in before
// now, so nothing is dated in the future. Times are seconds before midnight today.
function setTimes(events, now) {
  const days = new Map();
  for (const event of events) days.set(event.day, [...days.get(event.day) || [], event]);
  for (const [day, list] of days) list.forEach((event, index) => {
    const part = (index + 0.1 + random() * 0.8) / list.length;
    event.time = day ? -day * DAY + Math.round(7 * 3600 + part * 12 * 3600) : Math.floor(Math.min(7 * 3600, now / 2) + part * (Math.min(19 * 3600, now) - Math.min(7 * 3600, now / 2)));
    event.stamp?.(event.time);
  });
}

async function save(client, { categories, products, events, purchases, sales }) {
  // Inserts rows given as objects. `time` columns hold seconds from midnight today.
  async function insert(table, columns, rows) {
    const names = columns.map(([name]) => name);
    for (let from = 0; from < rows.length; from += 2000) {
      const part = rows.slice(from, from + 2000);
      await client.query(`INSERT INTO ${table} (${names.join()}) SELECT ${columns.map(([name, type]) => type === 'time' ? `CURRENT_DATE + ${name} * INTERVAL '1 second'` : type === 'day' ? `CURRENT_DATE - ${name}` : name).join()}
        FROM unnest(${columns.map(([, type], index) => `$${index + 1}::${{ time: 'float8', day: 'int' }[type] || type}[]`).join()}) WITH ORDINALITY AS t(${names.join()}, n) ORDER BY n`,
      columns.map((_, index) => part.map(row => row[index] ?? null)));
    }
  }
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10); // Nobody knows these passwords.
  await insert('users', [['full_name', 'text'], ['email', 'text'], ['password_hash', 'text'], ['role', 'text'], ['email_verified', 'bool'], ['created_at', 'time']], USERS.map(user => [user.name, user.email, unusable, user.role, true, -(DAYS + 5) * DAY]));
  await insert('warehouses', [['name', 'text'], ['location', 'text'], ['is_admin_only', 'bool']], WAREHOUSES);
  await insert('user_warehouse_access', [['user_id', 'int'], ['warehouse_id', 'int']], USERS.flatMap(user => user.warehouses.map(id => [user.id, id])));
  await insert('categories', [['name', 'text'], ['colour', 'text']], categories.map(({ name, colour }) => [name, colour]));
  // example.com and these phone numbers are set aside for made-up people.
  const contact = (name, index) => [`${name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`, `01632 960${String(100 + index)}`];
  await insert('suppliers', [['name', 'text'], ['contact_name', 'text'], ['email', 'text'], ['phone', 'text']], SUPPLIERS.map(([name, person], index) => [name, person, ...contact(name, index)]));
  await insert('customers', [['full_name', 'text'], ['email', 'text'], ['phone', 'text'], ['created_by', 'int'], ['created_at', 'time']], CUSTOMERS.map(([name, store], index) => [name, ...contact(name, 50 + index), USERS.find(user => user.role === 'manager' && user.warehouses.includes(store)).id, -(60 + index) * DAY]));
  await insert('products', [['name', 'text'], ['sku', 'text'], ['category_id', 'int'], ['supplier_id', 'int'], ['unit_price', 'numeric'], ['reorder_level', 'int'], ['barcode', 'text'], ['vat_code', 'text'], ['created_at', 'time']],
    products.map(product => [product.name, product.sku, product.category, product.supplier, product.price, product.level, product.barcode, product.vat, -(DAYS + 1) * DAY]));
  await insert('stock_movements', [['product_id', 'int'], ['warehouse_id', 'int'], ['user_id', 'int'], ['movement_type', 'text'], ['quantity', 'int'], ['note', 'text'], ['created_at', 'time']],
    events.flatMap(({ movements = [], time }) => movements.map(item => [item.product, item.warehouse, item.user, item.type, item.quantity, item.note, time])));

  const pennies = value => Math.round(value * 100);
  const totals = (lines, price, included) => {
    const { subtotal, tax, total } = vatTotals(lines.map(({ product, quantity }) => ({ rate: rateOf(product.vat), pennies: pennies(product[price]) * quantity })), included);
    return [subtotal / 100, tax / 100, total / 100];
  };
  const money = [['subtotal', 'numeric'], ['tax_amount', 'numeric'], ['total', 'numeric']];
  await insert('purchase_orders', [['order_number', 'text'], ['supplier_id', 'int'], ['created_by', 'int'], ['status', 'text'], ['expected_at', 'day'], ['note', 'text'], ['created_at', 'time'], ['updated_at', 'time'], ['received_at', 'time'], ...money],
    purchases.map(order => [order.number, order.supplier, ADMIN, order.status, order.due, order.note, order.created, order.updated, order.received, ...totals(order.lines, 'cost', false)]));
  await insert('purchase_order_items', [['order_id', 'int'], ['product_id', 'int'], ['warehouse_id', 'int'], ['quantity_ordered', 'int'], ['quantity_received', 'int'], ['unit_cost', 'numeric'], ['line_total', 'numeric'], ['vat_code', 'text'], ['vat_rate', 'numeric']],
    purchases.flatMap(order => order.lines.map(({ product, quantity, received }) => [order.id, product.id, order.warehouse, quantity, received, product.cost, pennies(product.cost) * quantity / 100, product.vat, rateOf(product.vat)])));
  await insert('sales_orders', [['order_number', 'text'], ['order_type', 'text'], ['customer_id', 'int'], ['served_by', 'int'], ['status', 'text'], ['payment_method', 'text'], ['created_at', 'time'], ['updated_at', 'time'], ['fulfilled_at', 'time'], ...money],
    sales.map(order => [order.number, 'pos', order.customer, order.user, order.status, order.payment, order.created, order.updated, order.fulfilled, ...totals(order.lines, 'price', true)]));
  await insert('sales_order_items', [['order_id', 'int'], ['product_id', 'int'], ['warehouse_id', 'int'], ['quantity', 'int'], ['unit_price', 'numeric'], ['line_total', 'numeric'], ['vat_code', 'text'], ['vat_rate', 'numeric']],
    sales.flatMap(order => order.lines.map(({ product, quantity }) => [order.id, product.id, order.store, quantity, product.price, pennies(product.price) * quantity / 100, product.vat, rateOf(product.vat)])));
  await client.query("UPDATE workspace SET company_name='Greenway Grocers', address='1 Example Street, Portsmouth', phone='01632 960000', vat_number='GB 000 0000 00'");
}

async function connect(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}
// Creates the database if it does not exist yet.
async function open(url, name) {
  try { return await connect(url); }
  catch (error) {
    if (error.code !== '3D000') throw error;
    const server = new URL(url); server.pathname = '/postgres';
    const client = await connect(server.href);
    try { await client.query(`CREATE DATABASE "${name}"`); } finally { await client.end(); }
    return connect(url);
  }
}

async function main() {
  const name = checkDemoDatabase(process.env.DATABASE_URL);
  const client = await open(process.env.DATABASE_URL, name);
  try {
    // All or nothing: a running demo keeps its old data until the new data is ready.
    await client.query('BEGIN');
    // Only its own tables, because a hosted database user rarely owns the schema.
    const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'create-tables.sql'), 'utf8');
    const tables = [...schema.matchAll(/^CREATE TABLE (\w+)/gm)].map(([, table]) => table);
    await client.query(`DROP TABLE IF EXISTS ${tables.join()} CASCADE`);
    await client.query(schema);
    const { rows: [{ now }] } = await client.query('SELECT EXTRACT(EPOCH FROM LOCALTIME)::float8 AS now');
    const data = trade();
    setTimes(data.events, now);
    await save(client, data);
    await client.query('COMMIT');
    console.log(`${name} is ready: ${data.products.length} products, ${data.events.reduce((sum, event) => sum + (event.movements?.length || 0), 0)} stock movements, ${data.purchases.length} purchase orders and ${data.sales.length} sales.`);
  } finally { await client.end(); }
}

module.exports = { trade, setTimes };
if (require.main === module) main().catch(error => { console.error('The demo data could not be loaded:', error.message); process.exitCode = 1; });
