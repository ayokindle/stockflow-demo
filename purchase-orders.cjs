const { Refused, positiveInt, optionalText, routeWrapper, transaction, readContact, readNote, readLines, checkAndTotal } = require('./order-helpers.cjs');

// Administrators order from suppliers. Managers follow the orders that are coming
// to their warehouses, and record what arrives.
module.exports = function installPurchaseOrders(app, { pool, requireManager, requireAdmin, warehouseAccess }) {
  const route = routeWrapper('Purchase orders need a database update. Ask your administrator to run db/update-tables.sql.');

  // --- Suppliers ---
  function readSupplier(body) {
    const supplier = readContact(body, [['name', 'Supplier name', 150], ['contactName', 'Contact name', 120], ['email', 'Email', 150], ['phone', 'Phone', 40]]);
    if (!supplier.name) throw new Refused(400, 'Supplier name is required.');
    return supplier;
  }
  const supplierColumns = 'id, name, contact_name, email, phone';
  async function refuseDuplicateName(name, exceptId) {
    const { rowCount } = await pool.query('SELECT 1 FROM suppliers WHERE LOWER(name)=LOWER($1) AND id<>$2', [name, exceptId]);
    if (rowCount) throw new Refused(409, 'A supplier with this name already exists.');
  }
  app.get('/api/suppliers', requireAdmin, route('Unable to load suppliers', async (_req, res) => {
    res.json({ suppliers: (await pool.query(`SELECT ${supplierColumns} FROM suppliers ORDER BY LOWER(name)`)).rows });
  }));
  app.post('/api/suppliers', requireAdmin, route('Unable to save the supplier', async (req, res) => {
    const supplier = readSupplier(req.body);
    await refuseDuplicateName(supplier.name, 0);
    const { rows } = await pool.query(`INSERT INTO suppliers (name, contact_name, email, phone) VALUES ($1,$2,$3,$4) RETURNING ${supplierColumns}`, [supplier.name, supplier.contactName, supplier.email, supplier.phone]);
    res.status(201).json({ supplier: rows[0] });
  }));
  app.put('/api/suppliers/:id', requireAdmin, route('Unable to save the supplier', async (req, res) => {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid supplier.');
    const supplier = readSupplier(req.body);
    await refuseDuplicateName(supplier.name, id);
    const { rows } = await pool.query(`UPDATE suppliers SET name=$1, contact_name=$2, email=$3, phone=$4 WHERE id=$5 RETURNING ${supplierColumns}`, [supplier.name, supplier.contactName, supplier.email, supplier.phone, id]);
    if (!rows.length) throw new Refused(404, 'Supplier not found.');
    res.json({ supplier: rows[0] });
  }));

  // --- Reading orders ---
  async function checkWarehouse(user, warehouseId) {
    if (!(await warehouseAccess.canAccess(user, warehouseId))) throw new Refused(403, 'You do not have access to this warehouse.');
  }
  // The date is sent as text so time zones cannot move it to another day.
  const orderColumns = `po.id, po.order_number, po.status, po.supplier_id, s.name AS supplier, w.id AS warehouse_id, w.name AS warehouse,
    to_char(po.expected_at, 'YYYY-MM-DD') AS expected_at, po.subtotal, po.tax_amount, po.total, po.created_at, po.received_at, i.ordered, i.received`;
  const orderTables = `purchase_orders po
    JOIN (SELECT order_id, MIN(warehouse_id) AS warehouse_id, SUM(quantity_ordered)::int AS ordered, SUM(quantity_received)::int AS received FROM purchase_order_items GROUP BY order_id) i ON i.order_id = po.id
    JOIN warehouses w ON w.id = i.warehouse_id LEFT JOIN suppliers s ON s.id = po.supplier_id`;

  async function loadOrder(id, user) {
    const { rows: [order] } = await pool.query(`SELECT ${orderColumns}, po.note, u.full_name AS created_by FROM ${orderTables} LEFT JOIN users u ON u.id = po.created_by WHERE po.id = $1`, [id]);
    if (!order) throw new Refused(404, 'Purchase order not found.');
    await checkWarehouse(user, order.warehouse_id);
    const { rows: items } = await pool.query(`SELECT i.id, i.product_id, p.name, p.sku, i.quantity_ordered, i.quantity_received, i.unit_cost, i.line_total, i.vat_code, i.vat_rate
      FROM purchase_order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1 ORDER BY i.id`, [id]);
    return { ...order, items };
  }
  app.get('/api/purchase-orders', requireManager, route('Unable to load purchase orders', async (req, res) => {
    const access = warehouseAccess.accessibleWarehouseClause(req.session.user);
    const { rows } = await pool.query(`SELECT ${orderColumns} FROM ${orderTables} WHERE ${access.sql} ORDER BY po.id DESC`, access.values);
    res.json({ orders: rows });
  }));
  app.get('/api/purchase-orders/:id', requireManager, route('Unable to load the purchase order', async (req, res) => {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid purchase order.');
    res.json({ order: await loadOrder(id, req.session.user) });
  }));

  // --- Writing drafts ---
  function readOrder(body = {}) {
    const order = { supplierId: positiveInt(body.supplierId), warehouseId: positiveInt(body.warehouseId), expectedAt: optionalText(body.expectedAt), note: readNote(body.note) };
    if (!order.supplierId) throw new Refused(400, 'Choose a supplier.');
    if (!order.warehouseId) throw new Refused(400, 'Choose the warehouse this will be delivered to.');
    const date = order.expectedAt && new Date(`${order.expectedAt}T00:00:00Z`);
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(order.expectedAt) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== order.expectedAt)) throw new Refused(400, 'Enter a valid expected date.');
    order.items = readLines(body.items, 'unitCost', 'unit cost');
    return order;
  }
  async function prepare(client, order) {
    if (!(await client.query('SELECT 1 FROM suppliers WHERE id=$1', [order.supplierId])).rowCount) throw new Refused(400, 'This supplier no longer exists.');
    return checkAndTotal(client, order, { selling: false });
  }
  async function saveItems(client, orderId, order) {
    for (const item of order.items) {
      await client.query('INSERT INTO purchase_order_items (order_id, product_id, warehouse_id, quantity_ordered, unit_cost, line_total, vat_code, vat_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [orderId, item.productId, order.warehouseId, item.quantity, item.price, item.lineTotal, item.vatCode, item.vatRate]);
    }
  }
  // Locks the order so two people cannot change it at the same moment.
  async function lockOrder(client, req, allowed, refusal) {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid purchase order.');
    const { rows: [order] } = await client.query('SELECT id, order_number, status FROM purchase_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order) throw new Refused(404, 'Purchase order not found.');
    const { rows: items } = await client.query('SELECT id, product_id, warehouse_id, quantity_ordered, quantity_received FROM purchase_order_items WHERE order_id=$1 ORDER BY id', [id]);
    await checkWarehouse(req.session.user, items[0]?.warehouse_id);
    if (!allowed.includes(order.status)) throw new Refused(409, refusal);
    return { ...order, items };
  }

  app.post('/api/purchase-orders', requireAdmin, route('Unable to save the purchase order', async (req, res) => {
    const order = readOrder(req.body);
    await checkWarehouse(req.session.user, order.warehouseId);
    const id = await transaction(pool, async client => {
      const totals = await prepare(client, order);
      const { rows: [saved] } = await client.query(`INSERT INTO purchase_orders (id, order_number, supplier_id, created_by, expected_at, note, subtotal, tax_amount, total)
        SELECT n, 'PO-' || LPAD(n::text, GREATEST(5, LENGTH(n::text)), '0'), $1, $2, $3, $4, $5, $6, $7 FROM nextval('purchase_orders_id_seq') AS n RETURNING id`,
      [order.supplierId, req.session.user.id, order.expectedAt, order.note, ...totals]);
      await saveItems(client, saved.id, order);
      return saved.id;
    });
    res.status(201).json({ order: await loadOrder(id, req.session.user) });
  }));
  app.put('/api/purchase-orders/:id', requireAdmin, route('Unable to save the purchase order', async (req, res) => {
    const order = readOrder(req.body);
    await checkWarehouse(req.session.user, order.warehouseId);
    const id = await transaction(pool, async client => {
      const current = await lockOrder(client, req, ['draft'], 'Only a draft can be edited.');
      const totals = await prepare(client, order);
      await client.query('UPDATE purchase_orders SET supplier_id=$2, expected_at=$3, note=$4, subtotal=$5, tax_amount=$6, total=$7, updated_at=NOW() WHERE id=$1', [current.id, order.supplierId, order.expectedAt, order.note, ...totals]);
      await client.query('DELETE FROM purchase_order_items WHERE order_id=$1', [current.id]);
      await saveItems(client, current.id, order);
      return current.id;
    });
    res.json({ order: await loadOrder(id, req.session.user) });
  }));

  // --- Moving an order along ---
  const step = (name, failure, work, guard = requireAdmin) => app.post(`/api/purchase-orders/:id/${name}`, guard, route(failure, async (req, res) => {
    const id = await transaction(pool, client => work(client, req));
    res.json({ order: await loadOrder(id, req.session.user) });
  }));
  async function setStatus(client, id, status) {
    await client.query("UPDATE purchase_orders SET status=$2::varchar, received_at=CASE WHEN $2::varchar='received' THEN NOW() ELSE received_at END, updated_at=NOW() WHERE id=$1", [id, status]);
    return id;
  }
  step('place', 'Unable to place the order', async (client, req) => {
    const order = await lockOrder(client, req, ['draft'], 'This order has already been placed or cancelled.');
    return setStatus(client, order.id, 'sent');
  });
  step('cancel', 'Unable to cancel the order', async (client, req) => {
    const order = await lockOrder(client, req, ['draft', 'sent'], 'This order can no longer be cancelled.');
    if (order.items.some(item => item.quantity_received > 0)) throw new Refused(409, 'Some of this order has arrived, so close it instead of cancelling it.');
    return setStatus(client, order.id, 'cancelled');
  });
  // Ends an order whose remaining items will never arrive.
  step('close', 'Unable to close the order', async (client, req) => {
    const order = await lockOrder(client, req, ['sent'], 'Only an order that is waiting for deliveries can be closed.');
    if (!order.items.some(item => item.quantity_received > 0)) throw new Refused(409, 'Nothing has arrived yet, so cancel this order instead.');
    return setStatus(client, order.id, 'received');
  });
  // Each line says how many had already arrived when the user looked, so sending
  // the same delivery twice is refused rather than added twice.
  step('receive', 'Unable to record the delivery', async (client, req) => {
    const lines = Array.isArray(req.body?.items) ? req.body.items.filter(line => Number(line?.quantity) !== 0) : [];
    if (!lines.length) throw new Refused(400, 'Enter how many items arrived.');
    if (new Set(lines.map(line => Number(line.itemId))).size !== lines.length) throw new Refused(400, 'Each line can only be received once per delivery.');
    const order = await lockOrder(client, req, ['sent'], 'Only an order that has been placed can be received.');
    for (const line of lines) {
      const item = order.items.find(candidate => candidate.id === Number(line.itemId));
      const quantity = positiveInt(line.quantity);
      if (!item || !quantity) throw new Refused(400, 'Enter whole quantities for products on this order.');
      if (Number(line.alreadyReceived) !== item.quantity_received) throw new Refused(409, 'This order has changed since you opened it. Check the latest quantities and try again.');
      if (quantity > item.quantity_ordered - item.quantity_received) throw new Refused(400, 'You cannot receive more than is still outstanding.');
      item.quantity_received += quantity;
      await client.query('UPDATE purchase_order_items SET quantity_received=$2 WHERE id=$1', [item.id, item.quantity_received]);
      await client.query("INSERT INTO stock_movements (product_id, warehouse_id, user_id, movement_type, quantity, note) VALUES ($1,$2,$3,'stock_in',$4,$5)", [item.product_id, item.warehouse_id, req.session.user.id, quantity, `Purchase order ${order.order_number}`]);
    }
    const complete = order.items.every(item => item.quantity_received >= item.quantity_ordered);
    return setStatus(client, order.id, complete ? 'received' : 'sent');
  }, requireManager);
};
