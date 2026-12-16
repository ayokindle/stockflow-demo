export const formatCurrency = (value, currency) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(value);

const movements = { stock_in: 'Stock received', stock_out: 'Stock removed', adjustment: 'Stock adjusted down', adjustment_in: 'Stock adjusted up', transfer_in: 'Transferred in', transfer_out: 'Transferred out' };
export const formatMovement = type => movements[type] || type;

export const initials = name => name.split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase();
export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Stock that confirmed sales have not reserved. A stock count can find less than that.
export const availableOf = ({ stock, reserved = 0 }) => Math.max(0, stock - reserved);

export function stockStatus(product) {
  const available = availableOf(product), reorderLevel = product.reorder_level;
  if (!available) return product.stock > 0 ? { level: 'out', label: 'All reserved' } : { level: 'out', label: 'Out of stock' };
  if (available <= reorderLevel) return { level: 'low', label: 'Low stock' };
  return { level: 'good', label: 'In stock' };
}

export function passwordStrength(password) {
  const meetsMinimum = password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password);
  const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(pattern => pattern.test(password)).length;
  const score = !meetsMinimum || variety < 3 ? 1 : password.length >= 14 ? 3 : password.length >= 10 ? 2 : 1;
  return { score, label: ['Weak', 'Moderate', 'Strong'][score - 1] };
}
