// Adds up lines of { rate, pennies }, in pennies. VAT is worked out once for each
// rate. `included` means the prices already contain it. A line without a rate has
// no VAT. The server saves its own totals from vatTotals in order-helpers.cjs, so
// both must give the same answers.
export function vatTotals(lines, included) {
  const byRate = new Map();
  let sum = 0;
  for (const { rate, pennies } of lines) {
    sum += pennies;
    if (rate !== null) byRate.set(rate, (byRate.get(rate) || 0) + pennies);
  }
  const breakdown = [...byRate].sort(([a], [b]) => b - a).map(([rate, amount]) => ({ rate, tax: Math.round(amount * rate / (included ? 100 + rate : 100)) }));
  const tax = breakdown.reduce((total, group) => total + group.tax, 0);
  return { breakdown, tax, ...(included ? { subtotal: sum - tax, total: sum } : { subtotal: sum, total: sum + tax }) };
}

export const toPennies = value => Math.round(Number(value || 0) * 100);

// The VAT on a saved order, which keeps the rates it was made with.
const savedRate = item => item.vat_code ? Number(item.vat_rate) : null;
export const orderVat = (order, included) => ({
  subtotal: toPennies(order.subtotal), tax: toPennies(order.tax_amount), total: toPennies(order.total),
  breakdown: vatTotals(order.items.map(item => ({ rate: savedRate(item), pennies: toPennies(item.line_total) })), included).breakdown
});
export const vatLabel = item => item.vat_code === 'exempt' ? 'Exempt' : item.vat_code ? `${Number(item.vat_rate)}%` : '–';
