module.exports = function createWarehouseAccess(pool) {
  const accessibleWarehouseClause = (user, column = 'w') => user.role === 'admin'
    ? { sql: 'TRUE', values: [] }
    : { sql: `${column}.is_admin_only = FALSE AND EXISTS (SELECT 1 FROM user_warehouse_access uwa WHERE uwa.user_id = $1 AND uwa.warehouse_id = ${column}.id)`, values: [user.id] };

  async function canAccess(user, warehouseId) {
    if (user.role === 'admin') return true;
    const result = await pool.query(`SELECT 1 FROM user_warehouse_access uwa
      JOIN warehouses w ON w.id = uwa.warehouse_id
      WHERE uwa.user_id = $1 AND uwa.warehouse_id = $2 AND w.is_admin_only = FALSE`, [user.id, warehouseId]);
    return result.rowCount > 0;
  }

  async function requireAccess(req, res, warehouseId) {
    if (!Number.isSafeInteger(Number(warehouseId)) || Number(warehouseId) < 1) {
      res.status(400).json({ message: 'Provide a valid warehouse.' });
      return false;
    }
    if (await canAccess(req.session.user, Number(warehouseId))) return true;
    res.status(403).json({ message: 'You do not have access to this warehouse.' });
    return false;
  }

  // New accounts are staff with no warehouse, so they stay pending until an
  // administrator assigns one or promotes them.
  async function requireApproval(req, res, next) {
    const user = req.session.user;
    if (user.role === 'admin' || user.role === 'manager') return next();
    const result = await pool.query('SELECT 1 FROM user_warehouse_access WHERE user_id = $1 LIMIT 1', [user.id]);
    if (result.rowCount > 0) return next();
    res.status(403).json({ code: 'ACCESS_PENDING', message: 'Your account is waiting for an administrator to assign you a warehouse.' });
  }

  return { requireApproval, accessibleWarehouseClause, canAccess, requireAccess };
};
