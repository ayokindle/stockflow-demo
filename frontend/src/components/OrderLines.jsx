import { Fragment } from 'react';
import { ActionIcon, Button, Group, NumberInput, Paper, Select, Stack, Text, Title } from '@mantine/core';
import { toPennies, vatTotals } from '../vat.js';

// The product lines and totals shared by purchase and sales orders.
let nextKey = 1;
export const newLine = (productId = null, quantity = '', price = '') => ({ key: nextKey++, productId: productId && String(productId), quantity, price: price === '' ? '' : Number(price) });
const linePennies = line => toPennies(line.price) * Number(line.quantity || 0);
// Scanners report a 12-digit UPC with or without its leading 0.
const matches = (product, text) => `${product.name} (${product.sku})`.toLowerCase().includes(text) || Boolean(product.barcode?.includes(text));
// `vat` says how the prices treat it: 'included', 'added' on top, or 'none'.
export function orderTotals(lines, products, vat) {
  const rates = new Map((products || []).map(product => [String(product.id), product.vat_rate]));
  return vatTotals(lines.map(line => ({ rate: vat === 'none' ? null : rates.get(line.productId) ?? null, pennies: linePennies(line) })), vat === 'included');
}

// `products` is null while loading. `priceOf` suggests a price for a chosen
// product, and `noteFor` adds a message under a line; both are optional.
export default function OrderLines({ lines, onChange, products, placeholder = 'Loading…', priceLabel, priceOf, noteFor, vat, money }) {
  const setLine = (key, change) => onChange(current => current.map(line => line.key === key ? { ...line, ...change } : line));
  const totals = orderTotals(lines, products, vat);
  const byId = new Map((products || []).map(product => [String(product.id), product]));
  const filter = ({ options, search, limit }) => options.filter(option => matches(byId.get(option.value), search.trim().toLowerCase())).slice(0, limit);
  return <Paper component="section" aria-label="Products" withBorder p="lg"><Stack>
    <Title order={3} size="h5">Products</Title>
    {lines.map((line, index) => {
      const usedElsewhere = new Set(lines.filter(other => other.key !== line.key).map(other => other.productId));
      const product = byId.get(line.productId);
      return <div className="order-line" key={line.key} role="group" aria-label={`Line ${index + 1}`}>
        <Select label="Product" required searchable allowDeselect={false} selectFirstOptionOnChange filter={filter} limit={50} disabled={!products} placeholder={products ? 'Search or scan a barcode' : placeholder} nothingFoundMessage="No products match" value={line.productId}
          data={(products || []).filter(item => !usedElsewhere.has(String(item.id))).map(item => ({ value: String(item.id), label: `${item.name} (${item.sku})` }))}
          onChange={productId => setLine(line.key, { productId, ...(priceOf && productId && { price: Number(priceOf(byId.get(productId))) }) })} />
        <NumberInput label="Quantity" required min={1} allowDecimal={false} allowNegative={false} value={line.quantity} onChange={quantity => setLine(line.key, { quantity })} />
        <NumberInput label={priceLabel} required min={0} decimalScale={2} allowNegative={false} value={line.price} onChange={price => setLine(line.key, { price })} />
        <div className="order-line-total"><Text size="xs" c="dimmed">Line total</Text><Text fw={700}>{money(linePennies(line) / 100)}</Text></div>
        <ActionIcon variant="subtle" color="gray" size="lg" aria-label={`Remove line ${index + 1}`} disabled={lines.length === 1} onClick={() => onChange(current => current.filter(other => other.key !== line.key))}>✕</ActionIcon>
        {product && noteFor && <div className="order-line-note">{noteFor(product, Number(line.quantity || 0))}</div>}
      </div>;
    })}
    <Group justify="space-between" align="flex-start">
      <Button variant="light" size="xs" onClick={() => onChange(current => [...current, newLine()])}>+ Add another product</Button>
      <Totals totals={totals} money={money} />
    </Group>
  </Stack></Paper>;
}

// `totals` is in pennies. VAT is left out when there is none to show.
export function Totals({ totals: { subtotal, tax, total, breakdown }, money }) {
  const charged = breakdown.filter(group => group.rate > 0);
  const rows = charged.length ? charged.map(group => [`VAT at ${group.rate}%`, group.tax]) : [['VAT', tax]];
  return <dl className="order-totals">
    {(tax > 0 || breakdown.length > 0) && [['Total excluding VAT', subtotal], ...rows].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{money(value / 100)}</dd></Fragment>)}
    <dt><strong>Total</strong></dt><dd><strong>{money(total / 100)}</strong></dd>
  </dl>;
}
