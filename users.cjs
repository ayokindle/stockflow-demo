const renderEmail = require('./email-templates/render.cjs');

module.exports = function installUsers(app, { pool, requireAuth, requireAdmin, requireManager, warehouseAccess, sendMail = async () => {} }) {
  const columns = 'id, full_name, email, role, is_active, email_verified, created_at';
  // Administrators see everyone. Managers see only the staff of their own
  // warehouses, and nothing about any other warehouse.
  app.get('/api/users', requireManager, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { user } = req.session;
    try {
      if (user.role !== 'admin') {
        const access = warehouseAccess.accessibleWarehouseClause(user);
        const [staff, own] = await Promise.all([
          pool.query(`SELECT ${columns}, (SELECT array_agg(a.warehouse_id) FROM user_warehouse_access a JOIN warehouses w ON w.id = a.warehouse_id WHERE a.user_id = users.id AND ${access.sql}) AS warehouse_ids
            FROM users WHERE role = 'staff' AND EXISTS (SELECT 1 FROM user_warehouse_access a JOIN warehouses w ON w.id = a.warehouse_id WHERE a.user_id = users.id AND ${access.sql}) ORDER BY LOWER(full_name), id`, access.values),
          pool.query(`SELECT w.id, w.name FROM warehouses w WHERE ${access.sql} ORDER BY w.name`, access.values)
        ]);
        return res.json({ users: staff.rows, warehouses: own.rows, currentUserId: user.id });
      }
      const [users, assignments, warehouses] = await Promise.all([
        pool.query(`SELECT ${columns} FROM users ORDER BY created_at DESC, id DESC`),
        pool.query('SELECT user_id, warehouse_id FROM user_warehouse_access'),
        pool.query('SELECT id, name, is_admin_only FROM warehouses ORDER BY name')
      ]);
      const accessByUser = new Map();
      for (const assignment of assignments.rows) {
        const assigned = accessByUser.get(assignment.user_id) || [];
        assigned.push(assignment.warehouse_id); accessByUser.set(assignment.user_id, assigned);
      }
      res.json({ users: users.rows.map(user => ({ ...user, warehouse_ids: accessByUser.get(user.id) || [] })), warehouses: warehouses.rows, currentUserId: req.session.user.id });
    } catch (error) {
      console.error('List users failed:', error.code || error.name);
      res.status(500).json({ message: 'Unable to load users.' });
    }
  });
  app.patch('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const { role, isActive, warehouseIds } = req.body || {};
    const validWarehouseIds = Array.isArray(warehouseIds) && warehouseIds.every(value => Number.isSafeInteger(value) && value > 0) && new Set(warehouseIds).size === warehouseIds.length;
    if (!req.is('application/json') || !Number.isSafeInteger(id) || id < 1 || !['admin', 'manager', 'staff'].includes(role) || typeof isActive !== 'boolean' || !validWarehouseIds) {
      return res.status(400).json({ message: 'Provide a valid user, role, active status, and warehouse assignments.' });
    }
    // An inactive account may have none, so an unwanted sign-up can be turned away.
    if (role === 'staff' && (warehouseIds.length > 1 || (isActive && !warehouseIds.length))) return res.status(400).json({ message: 'Staff must be assigned to exactly one warehouse.' });
    if (role === 'admin' && warehouseIds.length) return res.status(400).json({ message: 'Administrators automatically access every warehouse and cannot have assignments.' });
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      // Serialize administrator changes so concurrent demotions cannot remove
      // the last usable admin. Recheck the actor after acquiring the lock.
      await client.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
      const { rows: [actor] } = await client.query('SELECT role, is_active, email_verified, session_version FROM users WHERE id=$1', [req.session.user.id]);
      if (!actor || actor.role !== 'admin' || !actor.is_active || !actor.email_verified || actor.session_version !== (req.session.user.sessionVersion ?? 0)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ message: 'Your administrator access has changed. Please log in again.' });
      }
      const { rows: [target] } = await client.query(`SELECT ${columns} FROM users WHERE id=$1`, [id]);
      if (!target) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'User not found.' }); }
      if (id === req.session.user.id && (role !== 'admin' || !isActive)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'You cannot remove your own administrator access or deactivate your account.' });
      }
      if (target.role === 'admin' && target.is_active && target.email_verified && (role !== 'admin' || !isActive)) {
        const { rows: [counts] } = await client.query("SELECT COUNT(*)::int AS count FROM users WHERE role='admin' AND is_active=TRUE AND email_verified=TRUE");
        if (counts.count <= 1) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'At least one active, verified administrator must remain.' }); }
      }
      const currentAssignments = await client.query('SELECT warehouse_id FROM user_warehouse_access WHERE user_id=$1 ORDER BY warehouse_id', [id]);
      const currentWarehouseIds = currentAssignments.rows.map(row => row.warehouse_id);
      const nextWarehouseIds = [...warehouseIds].sort((a, b) => a - b);
      const warehouseChanged = currentWarehouseIds.join(',') !== nextWarehouseIds.join(',');
      const roleChanged = role !== target.role;
      if (!roleChanged && isActive === target.is_active && !warehouseChanged) {
        await client.query('COMMIT'); return res.json({ user: { ...target, warehouse_ids: warehouseIds }, message: 'No changes to save.' });
      }
      let assignedWarehouses = [];
      if (warehouseIds.length) {
        const validWarehouses = await client.query('SELECT id, name FROM warehouses WHERE is_admin_only=FALSE AND id = ANY($1::int[]) ORDER BY name', [warehouseIds]);
        if (validWarehouses.rowCount !== warehouseIds.length) { await client.query('ROLLBACK'); return res.status(400).json({ message: 'One or more selected warehouses are not available for assignment.' }); }
        assignedWarehouses = validWarehouses.rows.map(warehouse => warehouse.name);
      }
      await client.query('DELETE FROM user_warehouse_access WHERE user_id=$1', [id]);
      if (warehouseIds.length) await client.query('INSERT INTO user_warehouse_access (user_id, warehouse_id) SELECT $1, id FROM unnest($2::int[]) AS id', [id, warehouseIds]);
      const { rows: [user] } = await client.query(`UPDATE users SET role=$1, is_active=$2, session_version=session_version+1 WHERE id=$3 RETURNING ${columns}`, [role, isActive, id]);
      await client.query('COMMIT');
      if (user.is_active && user.email && (roleChanged || warehouseChanged)) {
        try {
          const loginUrl = new URL(process.env.APP_URL || 'http://localhost:3001');
          loginUrl.pathname = '/'; loginUrl.search = ''; loginUrl.hash = '';
          const roleLabel = role[0].toUpperCase() + role.slice(1);
          const warehouseSummary = role === 'admin' ? 'All warehouses' : assignedWarehouses.length ? assignedWarehouses.join(', ') : 'No warehouse is currently assigned';
          await sendMail(user.email, 'StockFlow: Your access has been updated', renderEmail({
            purpose: 'account_access_changed', actionUrl: loginUrl.href, email: user.email,
            name: user.full_name, role_label: roleLabel, warehouse_summary: warehouseSummary
          }));
        } catch (error) { console.error('User access notification failed:', error.code || error.name); }
      }
      res.json({ user: { ...user, warehouse_ids: warehouseIds }, message: 'User updated. Their existing sessions have been revoked.' });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('Update user failed:', error.code || error.name);
      res.status(500).json({ message: 'Unable to update user. Please try again.' });
    } finally { client?.release(); }
  });
};
