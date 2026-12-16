const { Refused, positiveInt, routeWrapper, transaction, readContact, readNote, readLines, checkAndTotal } = require('./order-helpers.cjs');
const { stockLevels } = require('./stock-levels.cjs');
const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'other'];

// Everyone with warehouse access can sell, but only from their own warehouses.
// Customers' details are for managers and administrators.
module.exports = function installSalesOrders(app, { pool, requireMember, requireManager, warehouseAccess }) {
  const route = routeWrapper('Sales orders need a database update. Ask your administrator to run db/update-tables.sql.');

  // --- Customers ---
  function readCustomer(body) {
    const customer = readContact(body, [['fullName', 'Customer name', 120], ['email', 'Email', 150], ['phone', 'Phone', 40], ['address', 'Address', 500]]);
    if (!customer.fullName) throw new Refused(400, 'Customer name is required.');
    return customer;
  }
  // Managers see the customers who have ordered from their warehouses, and those
  // they added who have not ordered yet. Administrators see everyone. `sql` is
  // for a query on `customers c`, and its values come first.
  function visibleCustomers(user) {
    if (user.role === 'admin') return { sql: 'TRUE', values: [] };
    const access = warehouseAccess.accessibleWarehouseClause(user);
    return { sql: `(EXISTS (SELECT 1 FROM sales_orders o JOIN sales_order_items i ON i.order_id = o.id JOIN warehouses w ON w.id = i.warehouse_id WHERE o.customer_id = c.id AND ${access.sql})
      OR (c.created_by = $1 AND NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.customer_id = c.id)))`, values: access.values };
  }
  async function canUseCustomer(client, user, id) {
    const visible = visibleCustomers(user);
    return (await client.query(`SELECT 1 FROM customers c WHERE ${visible.sql} AND c.id = $${visible.values.length + 1}`, [...visible.values, id])).rowCount > 0;
  }
  const customerColumns = 'id, full_name, email, phone, address'; // Never password_hash.
  async function saveCustomer(customer, id, sql, values) {
    const duplicate = new Refused(409, 'A customer with this email address already exists. If you cannot see them, ask an administrator.');
    if (customer.email && (await pool.query('SELECT 1 FROM customers WHERE LOWER(email)=LOWER($1) AND id<>$2', [customer.email, id])).rowCount) throw duplicate;
    try { return (await pool.query(`${sql} RETURNING ${customerColumns}`, values)).rows[0]; }
    catch (error) { throw error.code === '23505' ? duplicate : error; } // Added by someone else just now.
  }
  app.get('/api/customers', requireManager, route('Unable to load customers', async (req, res) => {
    const visible = visibleCustomers(req.session.user);
    res.json({ customers: (await pool.query(`SELECT ${customerColumns} FROM customers c WHERE ${visible.sql} ORDER BY LOWER(full_name), id`, visible.values)).rows });
  }));
  app.post('/api/customers', requireManager, route('Unable to save the customer', async (req, res) => {
    const customer = readCustomer(req.body);
    const saved = await saveCustomer(customer, 0, 'INSERT INTO customers (full_name, email, phone, address, created_by) VALUES ($1,$2,$3,$4,$5)', [customer.fullName, customer.email, customer.phone, customer.address, req.session.user.id]);
    res.status(201).json({ customer: saved });
  }));
  app.put('/api/customers/:id', requireManager, route('Unable to save the customer', async (req, res) => {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid customer.');
    const customer = readCustomer(req.body);
    if (!(await canUseCustomer(pool, req.session.user, id))) throw new Refused(404, 'Customer not found.');
    const saved = await saveCustomer(customer, id, 'UPDATE customers SET full_name=$1, email=$2, phone=$3, address=$4 WHERE id=$5', [customer.fullName, customer.email, customer.phone, customer.address, id]);
    if (!saved) throw new Refused(404, 'Customer not found.');
    res.json({ customer: saved });
  }));

  // --- Reading orders ---
  async function checkWarehouse(user, warehouseId) {
    if (!(await warehouseAccess.canAccess(user, warehouseId))) throw new Refused(403, 'You do not have access to this warehouse.');
  }
  const orderColumns = `so.id, so.order_number, so.status, so.customer_id, c.full_name AS customer, w.id AS warehouse_id, w.name AS warehouse,
    so.payment_method, so.subtotal, so.tax_amount, so.total, so.created_at, so.fulfilled_at, i.quantity`;
  const orderTables = `sales_orders so
    JOIN (SELECT order_id, MIN(warehouse_id) AS warehouse_id, SUM(quantity)::int AS quantity FROM sales_order_items GROUP BY order_id) i ON i.order_id = so.id
    JOIN warehouses w ON w.id = i.warehouse_id LEFT JOIN customers c ON c.id = so.customer_id`;
  // Each item's `in_stock` is what the warehouse holds now, reserved or not.
  async function loadOrder(id, user) {
    const { rows: [order] } = await pool.query(`SELECT ${orderColumns}, so.note, u.full_name AS served_by FROM ${orderTables} LEFT JOIN users u ON u.id = so.served_by WHERE so.id = $1`, [id]);
    if (!order) throw new Refused(404, 'Sales order not found.');
    await checkWarehouse(user, order.warehouse_id);
    const { rows: items } = await pool.query(`SELECT i.id, i.product_id, p.name, p.sku, i.quantity, i.unit_price, i.line_total, i.vat_code, i.vat_rate
      FROM sales_order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1 ORDER BY i.id`, [id]);
    const levels = await stockLevels(pool, items.map(item => item.product_id), order.warehouse_id);
    return { ...order, items: items.map(item => ({ ...item, in_stock: levels.get(item.product_id).onHand })) };
  }
  app.get('/api/sales-orders', requireMember, route('Unable to load sales orders', async (req, res) => {
    const access = warehouseAccess.accessibleWarehouseClause(req.session.user);
    const { rows } = await pool.query(`SELECT ${orderColumns} FROM ${orderTables} WHERE ${access.sql} ORDER BY so.id DESC`, access.values);
    res.json({ orders: rows });
  }));
  app.get('/api/sales-orders/:id', requireMember, route('Unable to load the sales order', async (req, res) => {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid sales order.');
    res.json({ order: await loadOrder(id, req.session.user) });
  }));

  // --- Writing drafts ---
  function readPayment(value) {
    if (!value) return null;
    if (!PAYMENT_METHODS.includes(value)) throw new Refused(400, 'Choose a valid payment method.');
    return value;
  }
  function readOrder(body = {}) {
    const order = { customerId: positiveInt(body.customerId), warehouseId: positiveInt(body.warehouseId), paymentMethod: readPayment(body.paymentMethod), note: readNote(body.note) };
    if (body.customerId && !order.customerId) throw new Refused(400, 'Choose a valid customer.');
    if (!order.warehouseId) throw new Refused(400, 'Choose the warehouse the stock will come from.');
    order.items = readLines(body.items, 'unitPrice', 'unit price');
    return order;
  }
  // `currentCustomer` is already on the draft. Staff cannot look customers up, so
  // theirs are walk-in sales, and they leave the customer on a draft as it is.
  async function prepare(client, order, user, currentCustomer = null) {
    if (user.role === 'staff') {
      if (order.customerId && order.customerId !== currentCustomer) throw new Refused(403, 'Only managers and administrators can choose a customer.');
      order.customerId = currentCustomer;
    } else if (order.customerId && order.customerId !== currentCustomer && !(await canUseCustomer(client, user, order.customerId))) throw new Refused(400, 'This customer is not available. Choose another one.');
    return checkAndTotal(client, order, { selling: true });
  }
  async function saveItems(client, orderId, order) {
    for (const item of order.items) {
      await client.query('INSERT INTO sales_order_items (order_id, product_id, warehouse_id, quantity, unit_price, line_total, vat_code, vat_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [orderId, item.productId, order.warehouseId, item.quantity, item.price, item.lineTotal, item.vatCode, item.vatRate]);
    }
  }
  // Locks the order so two people cannot change it at the same moment.
  async function lockOrder(client, req, allowed, refusal) {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid sales order.');
    const { rows: [order] } = await client.query('SELECT id, order_number, status, customer_id FROM sales_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order) throw new Refused(404, 'Sales order not found.');
    const { rows: items } = await client.query('SELECT id, product_id, warehouse_id, quantity FROM sales_order_items WHERE order_id=$1 ORDER BY id', [id]);
    await checkWarehouse(req.session.user, items[0]?.warehouse_id);
    if (!allowed.includes(order.status)) throw new Refused(409, refusal);
    return { ...order, items };
  }

  app.post('/api/sales-orders', requireMember, route('Unable to save the sales order', async (req, res) => {
    const order = readOrder(req.body);
    await checkWarehouse(req.session.user, order.warehouseId);
    const id = await transaction(pool, async client => {
      const totals = await prepare(client, order, req.session.user);
      const { rows: [saved] } = await client.query(`INSERT INTO sales_orders (id, order_number, order_type, customer_id, served_by, payment_method, note, subtotal, tax_amount, total)
        SELECT n, 'SO-' || LPAD(n::text, GREATEST(5, LENGTH(n::text)), '0'), 'pos', $1, $2, $3, $4, $5, $6, $7 FROM nextval('sales_orders_id_seq') AS n RETURNING id`,
      [order.customerId, req.session.user.id, order.paymentMethod, order.note, ...totals]);
      await saveItems(client, saved.id, order);
      return saved.id;
    });
    res.status(201).json({ order: await loadOrder(id, req.session.user) });
  }));
  app.put('/api/sales-orders/:id', requireMember, route('Unable to save the sales order', async (req, res) => {
    const order = readOrder(req.body);
    await checkWarehouse(req.session.user, order.warehouseId);
    const id = await transaction(pool, async client => {
      const current = await lockOrder(client, req, ['pending'], 'Only a draft can be edited.');
      const totals = await prepare(client, order, req.session.user, current.customer_id);
      await client.query('UPDATE sales_orders SET customer_id=$2, payment_method=$3, note=$4, subtotal=$5, tax_amount=$6, total=$7, updated_at=NOW() WHERE id=$1', [current.id, order.customerId, order.paymentMethod, order.note, ...totals]);
      await client.query('DELETE FROM sales_order_items WHERE order_id=$1', [current.id]);
      await saveItems(client, current.id, order);
      return current.id;
    });
    res.json({ order: await loadOrder(id, req.session.user) });
  }));

  // --- Moving an order along ---
  const step = (name, failure, work) => app.post(`/api/sales-orders/:id/${name}`, requireMember, route(failure, async (req, res) => {
    const id = await transaction(pool, client => work(client, req));
    res.json({ order: await loadOrder(id, req.session.user) });
  }));
  async function setStatus(client, id, status) {
    await client.query('UPDATE sales_orders SET status=$2, updated_at=NOW() WHERE id=$1', [id, status]);
    return id;
  }
  // Refuses the whole order if any item is short. stock.cjs takes the same locks,
  // so stock cannot change until this is saved. The fixed order of the locks stops
  // two sales from waiting for each other.
  async function checkStock(client, order, level) {
    const productIds = order.items.map(item => item.product_id);
    const { rows: products } = await client.query('SELECT id, name FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR NO KEY UPDATE', [productIds]);
    const levels = await stockLevels(client, productIds, order.items[0].warehouse_id);
    const left = item => Math.max(0, levels.get(item.product_id)[level]);
    const short = order.items.filter(item => left(item) < item.quantity);
    if (!short.length) return;
    const list = short.slice(0, 3).map(item => `${products.find(product => product.id === item.product_id)?.name} (${left(item)} available, ${item.quantity} needed)`);
    throw new Refused(409, `Not enough stock: ${list.join(', ')}${short.length > 3 ? ` and ${short.length - 3} more` : ''}.`);
  }
  // Confirming reserves the stock, so it has to be free. See RESERVED in stock-levels.cjs.
  step('confirm', 'Unable to confirm the order', async (client, req) => {
    const order = await lockOrder(client, req, ['pending'], 'This order has already been confirmed or cancelled.');
    await checkStock(client, order, 'available');
    return setStatus(client, order.id, 'confirmed');
  });
  step('cancel', 'Unable to cancel the order', async (client, req) => {
    const order = await lockOrder(client, req, ['pending', 'confirmed'], 'This order can no longer be cancelled.');
    return setStatus(client, order.id, 'cancelled');
  });
  // Takes every item out of stock, or none of them if any is short.
  step('fulfil', 'Unable to fulfil the order', async (client, req) => {
    const paymentMethod = readPayment(req.body?.paymentMethod);
    const order = await lockOrder(client, req, ['confirmed'], 'Only a confirmed order can be fulfilled.');
    // The order's own reservation covers it, unless a stock count has since found less.
    await checkStock(client, order, 'onHand');
    for (const item of order.items) {
      await client.query("INSERT INTO stock_movements (product_id, warehouse_id, user_id, movement_type, quantity, note) VALUES ($1,$2,$3,'stock_out',$4,$5)", [item.product_id, item.warehouse_id, req.session.user.id, item.quantity, `Sales order ${order.order_number}`]);
    }
    await client.query("UPDATE sales_orders SET status='fulfilled', payment_method=$2, fulfilled_at=NOW(), updated_at=NOW() WHERE id=$1", [order.id, paymentMethod]);
    return order.id;
  });
};
