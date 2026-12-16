// These only decide what to show. The server enforces every permission.
const pages = {
  admin: ['dashboard', 'products', 'warehouses', 'stock-transfers', 'purchase-orders', 'sales-orders', 'users', 'settings'],
  manager: ['dashboard', 'products', 'warehouses', 'stock-transfers', 'purchase-orders', 'sales-orders', 'users'],
  staff: ['dashboard', 'products', 'warehouses', 'sales-orders']
};
export const allowedPages = role => pages[role] || pages.staff;
export const canManageProducts = user => user.role === 'admin';
export const canOrderStock = user => user.role === 'admin';
export const canSeeCustomers = user => ['admin', 'manager'].includes(user.role);
