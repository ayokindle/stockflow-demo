const { Refused, routeWrapper } = require('./order-helpers.cjs');
const { signedQuantity, RESERVED } = require('./stock-levels.cjs');
const { defaultLayout, readLayout, completeLayout } = require('./dashboard-layout.cjs');

const PERIODS = [30, 90, 365];
const TOP_CATEGORIES = 5;
const readDays = value => {
  const days = Number(value ?? PERIODS[0]);
  if (!PERIODS.includes(days)) throw new Refused(400, `Choose a period of ${PERIODS.join(', ')} days.`);
  return days;
};

// Each widget has its own route, so hidden ones are never loaded. Every figure
// reads stock through `allowed`, which holds only the warehouses the person may see.
module.exports = function installDashboard(app, { pool, requireMember, warehouseAccess }) {
  const route = routeWrapper('The dashboard needs a database update. Ask your administrator to run db/update-tables.sql.');

  // Runs `sql` after the shared parts below. `values` follow the access rule's
  // own, so `sql` is a function that is given their placeholders.
  //   allowed: the warehouses   moves: their movements, with `change` signed
  //   items: products and how many are on hand, leaving out archived ones
  //   places: one row for each product in each warehouse that has held it, with
  //     what is available there
  // Administrators also get products that have never been in stock anywhere.
  // Their row in `places` has no warehouse.
  async function read(user, sql, ...values) {
    const access = warehouseAccess.accessibleWarehouseClause(user);
    const params = values.map((_, index) => `$${access.values.length + index + 1}`);
    const { rows } = await pool.query(`WITH allowed AS (SELECT w.id, w.name FROM warehouses w WHERE ${access.sql}),
      moves AS (SELECT sm.*, ${signedQuantity('sm.')} AS change FROM stock_movements sm JOIN allowed ON allowed.id = sm.warehouse_id),
      items AS (
        SELECT p.*, COALESCE(s.quantity, 0)::int AS on_hand FROM products p
        ${user.role === 'admin' ? 'LEFT ' : ''}JOIN (SELECT product_id, SUM(change) AS quantity FROM moves GROUP BY product_id) s ON s.product_id = p.id
        WHERE p.is_archived = FALSE
      ), places AS (
        SELECT i.id, i.name, i.sku, i.reorder_level, s.warehouse_id, (COALESCE(s.quantity, 0) - COALESCE(r.quantity, 0))::int AS available
        FROM items i LEFT JOIN (SELECT product_id, warehouse_id, SUM(change) AS quantity FROM moves GROUP BY product_id, warehouse_id) s ON s.product_id = i.id
        LEFT JOIN (${RESERVED}) r ON r.product_id = i.id AND r.warehouse_id = s.warehouse_id
      ) ${sql(...params)}`, [...access.values, ...values]);
    return rows;
  }

  app.get('/api/dashboard', requireMember, route('Unable to load the dashboard', async (req, res) => {
    const [totals] = await read(req.session.user, () => `SELECT COUNT(*)::int AS total_products, (SELECT COUNT(*) FROM allowed)::int AS warehouses,
      COALESCE(SUM(on_hand * unit_price), 0)::numeric(14,2) AS stock_value, (SELECT COUNT(*) FROM places WHERE available <= reorder_level)::int AS low_stock FROM items`);
    res.json(totals);
  }));

  // What was on hand at the end of each day, at today's prices: earlier prices
  // are not stored. The first day includes everything that came before it.
  app.get('/api/dashboard/stock-value', requireMember, route('Unable to load stock value', async (req, res) => {
    const points = await read(req.session.user, days => `, daily AS (
        SELECT GREATEST(m.created_at::date, CURRENT_DATE - ${days}::int + 1) AS day, SUM(m.change * p.unit_price) AS change
        FROM moves m JOIN products p ON p.id = m.product_id AND p.is_archived = FALSE GROUP BY 1
      )
      SELECT to_char(d.day, 'YYYY-MM-DD') AS day, (SUM(COALESCE(daily.change, 0)) OVER (ORDER BY d.day))::float AS value
      FROM generate_series(CURRENT_DATE - ${days}::int + 1, CURRENT_DATE, INTERVAL '1 day') AS d(day) LEFT JOIN daily ON daily.day = d.day::date ORDER BY d.day`, readDays(req.query.days));
    res.json({ points });
  }));

  app.get('/api/dashboard/stock-by-category', requireMember, route('Unable to load stock by category', async (req, res) => {
    const rows = await read(req.session.user, () => `SELECT c.id, COALESCE(c.name, 'Uncategorised') AS name, SUM(i.on_hand)::int AS units
      FROM items i LEFT JOIN categories c ON c.id = i.category_id GROUP BY c.id, c.name HAVING SUM(i.on_hand) > 0 ORDER BY units DESC, name`);
    const others = rows.slice(TOP_CATEGORIES), sum = list => list.reduce((total, row) => total + row.units, 0);
    res.json({ total: sum(rows), categories: rows.slice(0, TOP_CATEGORIES), other: others.length ? { count: others.length, units: sum(others) } : null });
  }));

  app.get('/api/dashboard/stock-by-warehouse', requireMember, route('Unable to load stock by warehouse', async (req, res) => {
    const warehouses = await read(req.session.user, () => `SELECT a.id, a.name, COALESCE(SUM(m.change), 0)::int AS units, COALESCE(SUM(m.change * p.unit_price), 0)::float AS value
      FROM allowed a LEFT JOIN (moves m JOIN products p ON p.id = m.product_id AND p.is_archived = FALSE) ON m.warehouse_id = a.id GROUP BY a.id, a.name ORDER BY units DESC, a.name`);
    res.json({ warehouses });
  }));

  // Each warehouse is checked by itself, so one that is running out is not hidden
  // by plenty in another. Up to 20 are sent for each, with how many there are.
  app.get('/api/dashboard/low-stock', requireMember, route('Unable to load low stock items', async (req, res) => {
    const rows = await read(req.session.user, () => `SELECT * FROM (
        SELECT places.id, places.name, places.sku, GREATEST(places.available, 0) AS available, places.reorder_level, places.warehouse_id, allowed.name AS warehouse,
          (COUNT(*) OVER (PARTITION BY places.warehouse_id))::int AS low, ROW_NUMBER() OVER (PARTITION BY places.warehouse_id ORDER BY places.available, places.name)::int AS place
        FROM places LEFT JOIN allowed ON allowed.id = places.warehouse_id WHERE places.available <= places.reorder_level
      ) ranked WHERE place <= 20 ORDER BY available, name, warehouse`);
    const warehouses = new Map(rows.map(row => [row.warehouse_id, { id: row.warehouse_id, name: row.warehouse, low: row.low }]));
    res.json({
      total: [...warehouses.values()].reduce((sum, warehouse) => sum + warehouse.low, 0),
      warehouses: [...warehouses.values()].sort((a, b) => b.low - a.low),
      products: rows.map(({ low, place, ...product }) => product)
    });
  }));

  app.get('/api/dashboard/activity', requireMember, route('Unable to load recent activity', async (req, res) => {
    const items = await read(req.session.user, () => `SELECT m.id, p.name, m.movement_type, m.quantity, m.created_at, a.name AS warehouse, u.full_name AS person
      FROM moves m JOIN products p ON p.id = m.product_id JOIN allowed a ON a.id = m.warehouse_id LEFT JOIN users u ON u.id = m.user_id ORDER BY m.created_at DESC, m.id DESC LIMIT 15`);
    res.json({ items });
  }));

  // Only stock that left the business: transfers and stock counts are not demand.
  app.get('/api/dashboard/top-movers', requireMember, route('Unable to load top movers', async (req, res) => {
    const products = await read(req.session.user, days => `SELECT p.id, p.name, p.sku, SUM(m.quantity)::int AS units
      FROM moves m JOIN products p ON p.id = m.product_id AND p.is_archived = FALSE
      WHERE m.movement_type = 'stock_out' AND m.created_at >= CURRENT_DATE - ${days}::int + 1 GROUP BY p.id ORDER BY units DESC, p.name LIMIT 8`, readDays(req.query.days));
    res.json({ products });
  }));

  // Layouts always belong to the person logged in: no request can name another.
  const sendLayout = (res, user, saved) => res.json({ layout: saved ? completeLayout(saved, user.role) : defaultLayout(user.role), defaults: defaultLayout(user.role) });

  app.get('/api/dashboard/layout', requireMember, route('Unable to load your dashboard layout', async (req, res) => {
    const { user } = req.session;
    const { rows } = await pool.query('SELECT layout FROM dashboard_layouts WHERE user_id = $1', [user.id]).catch(error => {
      if (error.code !== '42P01') throw error;
      return { rows: [] }; // Before the database update, everyone gets the default.
    });
    sendLayout(res, user, rows[0]?.layout);
  }));

  app.put('/api/dashboard/layout', requireMember, route('Unable to save your dashboard layout', async (req, res) => {
    const { user } = req.session, layout = readLayout(req.body?.layout);
    await pool.query(`INSERT INTO dashboard_layouts (user_id, layout) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = CURRENT_TIMESTAMP`, [user.id, JSON.stringify(layout)]);
    sendLayout(res, user, layout);
  }));

  // Back to the role's default, including any later change to it.
  app.delete('/api/dashboard/layout', requireMember, route('Unable to reset your dashboard layout', async (req, res) => {
    const { user } = req.session;
    await pool.query('DELETE FROM dashboard_layouts WHERE user_id = $1', [user.id]);
    sendLayout(res, user, null);
  }));
};
