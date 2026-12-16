const { stockLevels } = require('./stock-levels.cjs');
const MAX_QUANTITY = 2147483647;
const positiveId = value => { const id = Number(value); return Number.isSafeInteger(id) && id > 0 && id <= MAX_QUANTITY ? id : null; };

module.exports = function installStock(app, { pool, requireMember, warehouseAccess }) {
  // Records movements for one product in a single transaction. Locking the product
  // row makes concurrent changes wait, so the balance checked here is still correct
  // when the movements are saved. `takeFrom` names the warehouse losing stock.
  // Reserved stock can't be moved or removed, but `counted` corrections can reach
  // it, because they record what is really on the shelf.
  async function record(res, { productId, userId, note, movements, takeFrom }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR NO KEY UPDATE', [productId]);
      if (!product.rowCount) { await client.query('ROLLBACK'); res.status(404).json({ message: 'Product not found.' }); return null; }
      if (takeFrom) {
        const level = (await stockLevels(client, [productId], takeFrom.warehouseId)).get(productId);
        const limit = Math.max(0, takeFrom.counted ? level.onHand : level.available);
        if (limit < takeFrom.quantity) {
          await client.query('ROLLBACK');
          const held = !takeFrom.counted && level.reserved ? ` Another ${level.reserved} reserved for confirmed sales.` : '';
          res.status(400).json({ message: `Only ${limit} unit${limit === 1 ? '' : 's'} available in this warehouse.${held}` }); return null;
        }
      }
      let last;
      for (const { warehouseId, type, quantity } of movements) {
        ({ rows: [last] } = await client.query('INSERT INTO stock_movements (product_id, warehouse_id, user_id, movement_type, quantity, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [productId, warehouseId, userId, type, quantity, note]));
      }
      await client.query('COMMIT');
      return last;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Stock movement failed:', error.code || error.name);
      res.status(500).json({ message: 'Unable to update stock.' }); return null;
    } finally { client.release(); }
  }
  const cleanNote = note => typeof note === 'string' && note.trim() ? note.trim().slice(0, 255) : null;

  app.post('/api/stock-transfers', requireMember, async (req, res) => {
    const { note } = req.body || {};
    const productId = positiveId(req.body?.productId), from = positiveId(req.body?.fromWarehouseId), to = positiveId(req.body?.toWarehouseId);
    const quantity = Number(req.body?.quantity);
    if (!productId || !from || !to) return res.status(400).json({ message: 'Product, source, destination and quantity are required.' });
    if (from === to) return res.status(400).json({ message: 'Source and destination must be different.' });
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return res.status(400).json({ message: 'Quantity must be a positive whole number.' });
    if (!(await warehouseAccess.requireAccess(req, res, from)) || !(await warehouseAccess.requireAccess(req, res, to))) return;
    const saved = await record(res, {
      productId, userId: req.session.user.id, note: cleanNote(note), takeFrom: { warehouseId: from, quantity },
      movements: [{ warehouseId: from, type: 'transfer_out', quantity }, { warehouseId: to, type: 'transfer_in', quantity }]
    });
    if (saved) res.status(201).json({ message: 'Transfer complete.' });
  });

  // Adjustments take a signed quantity: 5 adds five units, -5 removes five.
  app.post('/api/products/:id/movements', requireMember, async (req, res) => {
    const { movementType, note } = req.body || {};
    const productId = positiveId(req.params.id), warehouseId = positiveId(req.body?.warehouseId);
    const amount = Number(req.body?.quantity);
    const validAmount = Number.isInteger(amount) && Math.abs(amount) <= MAX_QUANTITY && (movementType === 'adjustment' ? amount !== 0 : amount > 0);
    if (!productId || !warehouseId || !['stock_in', 'stock_out', 'adjustment'].includes(movementType) || !validAmount) {
      return res.status(400).json({ message: 'Provide a product, warehouse, movement type, and whole quantity. Only adjustments can be negative.' });
    }
    if (!(await warehouseAccess.requireAccess(req, res, warehouseId))) return;
    const quantity = Math.abs(amount);
    const type = movementType === 'adjustment' && amount > 0 ? 'adjustment_in' : movementType;
    const removes = type === 'stock_out' || type === 'adjustment';
    const movement = await record(res, {
      productId, userId: req.session.user.id, note: cleanNote(note), movements: [{ warehouseId, type, quantity }],
      takeFrom: removes ? { warehouseId, quantity, counted: type === 'adjustment' } : null
    });
    if (movement) res.status(201).json({ movement });
  });
};
