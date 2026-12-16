import { useState } from 'react';
import { Alert, Button, Group, NativeSelect, Paper, SimpleGrid, Stack, Text, Textarea, Title } from '@mantine/core';
import { request } from '../api.js';
import { canSeeCustomers } from '../access.js';
import { availableOf, formatCurrency } from '../format.js';
import { notifyError, notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { useSubmit } from '../useSubmit.js';
import { useUnsavedWarning } from '../useUnsavedWarning.js';
import CustomerDialog from '../components/CustomerDialog.jsx';
import { LoadError } from '../components/DataTable.jsx';
import OrderLines, { newLine } from '../components/OrderLines.jsx';
import PageLink from '../components/PageLink.jsx';
import { paymentChoices, WALK_IN } from '../components/SaleStatus.jsx';

const choices = (first, items, name) => [{ value: '', label: first }, ...items.map(item => ({ value: String(item.id), label: item[name] }))];

// Creates an order, or edits the draft passed as `order`.
export default function SalesOrderForm({ order, user, options, workspace, onNavigate, onSaved, onDataChanged }) {
  const { warehouses } = options;
  const [values, setValues] = useState(() => ({
    customerId: String(order?.customer_id || ''), warehouseId: String(order?.warehouse_id || (warehouses.length === 1 ? warehouses[0].id : '')),
    paymentMethod: order?.payment_method || '', note: order?.note || ''
  }));
  const [lines, setLines] = useState(() => order ? order.items.map(item => newLine(item.product_id, item.quantity, item.unit_price)) : [newLine()]);
  const [changed, setChanged] = useState(false);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  useUnsavedWarning(changed);

  const { warehouseId } = values;
  const choosesCustomer = canSeeCustomers(user);
  const [customers, setCustomers] = useLoad(async () => choosesCustomer ? request('/api/customers') : { customers: [] }, [loads]);
  const [stock] = useLoad(async () => warehouseId ? { warehouseId, ...await request(`/api/products?warehouse=${warehouseId}`) } : null, [warehouseId, loads]);
  // Ignore the previous warehouse's stock until the new one has loaded.
  const products = stock.data?.warehouseId === warehouseId ? stock.data.products : null;
  const loadError = customers.error || stock.error;

  const set = (key, value) => { setChanged(true); setValues(current => ({ ...current, [key]: value })); };
  const field = key => ({ value: values[key], onChange: event => set(key, event.currentTarget.value) });
  const changeLines = update => { setChanged(true); setLines(update); };
  const stockNote = (product, quantity) => {
    const reserved = product.reserved > 0 && ` (${product.stock} in stock, ${product.reserved} reserved for other sales)`;
    return quantity > availableOf(product)
      ? <Text size="xs" c="red.9" role="status">Only {availableOf(product)} available{reserved}. You can save a draft, but not confirm it until there is enough.</Text>
      : <Text size="xs" c="dimmed">{availableOf(product)} available{reserved}</Text>;
  };

  async function save() {
    const json = { ...values, items: lines.map(({ productId, quantity, price }) => ({ productId: Number(productId), quantity, unitPrice: price })) };
    const result = await request(order ? `/api/sales-orders/${order.id}` : '/api/sales-orders', { method: order ? 'PUT' : 'POST', json });
    setChanged(false);
    return result.order;
  }
  // A new order replaces the empty form in the browser history.
  const show = saved => order ? onSaved(saved) : onNavigate('sales-orders', saved.id, { replace: true });
  // Pressing Enter saves a draft, because a confirmed order cannot be edited.
  const draft = useSubmit(async () => { const saved = await save(); notifySuccess(`${saved.order_number} was saved as a draft.`); show(saved); });
  const confirming = useSubmit(async () => {
    let saved = await save();
    try {
      saved = (await request(`/api/sales-orders/${saved.id}/confirm`, { method: 'POST' })).order;
      notifySuccess(`${saved.order_number} was confirmed and its stock is reserved.`);
      onDataChanged();
    } catch (failure) { notifyError(`${saved.order_number} was saved as a draft, but not confirmed. ${failure.message}`); }
    show(saved);
  });
  const error = draft.error || confirming.error;

  const vatRegistered = workspace?.vat_registered !== false;
  const ready = Boolean(customers.data && products);
  return <>
    <div className="page-intro"><div>
      <PageLink className="back-link" page="sales-orders" onNavigate={onNavigate}>← All sales orders</PageLink>
      <h2>{order ? order.order_number : 'New sale'}</h2><p>{order ? 'Draft. You can change anything until you confirm it.' : 'Confirming an order reserves its stock. Fulfilling it takes the stock out.'}</p>
    </div></div>
    {!warehouses.length && <Alert color="yellow" title="A warehouse is needed">You need access to a warehouse before you can sell from it.</Alert>}
    {warehouses.length > 0 && loadError && <LoadError mb="md" title="The order form could not be loaded" error={loadError} loading={customers.loading || stock.loading} onRetry={reload} />}
    {warehouses.length > 0 && <form onSubmit={draft.onSubmit}><Stack maw={960}>
      <Paper component="section" aria-label="Order details" withBorder p="lg"><Stack>
        <Title order={3} size="h5">Order details</Title>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          {choosesCustomer ? <div>
            <NativeSelect label="Customer" disabled={!customers.data} data={choices(customers.data ? WALK_IN : 'Loading…', customers.data?.customers || [], 'full_name')} {...field('customerId')} />
            <Button mt={6} variant="subtle" size="compact-xs" disabled={!customers.data} onClick={() => setAddingCustomer(true)}>+ New customer</Button>
          </div> : <div><Text size="sm" fw={600}>Customer</Text><Text size="sm" mt={6}>{order?.customer || WALK_IN}</Text></div>}
          <NativeSelect label="Sell from" required data={choices('Choose a warehouse', warehouses, 'name')} {...field('warehouseId')} />
          <NativeSelect label="Payment method" data={paymentChoices} {...field('paymentMethod')} />
        </SimpleGrid>
        <Textarea label="Note" autosize minRows={2} maxLength={1000} placeholder="Optional" {...field('note')} />
      </Stack></Paper>
      <OrderLines lines={lines} onChange={changeLines} products={products} placeholder={warehouseId ? 'Loading…' : 'Choose a warehouse first'} priceLabel={vatRegistered ? 'Price incl. VAT' : 'Unit price'} priceOf={product => product.unit_price}
        noteFor={stockNote} vat={vatRegistered ? 'included' : 'none'} money={value => formatCurrency(value, workspace?.currency)} />
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Group>
        <Button loading={confirming.busy} disabled={draft.busy || !ready} onClick={event => { if (event.currentTarget.form.reportValidity()) confirming.onSubmit(event); }}>Confirm order</Button>
        <Button type="submit" variant="default" loading={draft.busy} disabled={confirming.busy || !ready}>Save draft</Button>
      </Group>
    </Stack></form>}
    <CustomerDialog opened={addingCustomer} onClose={() => setAddingCustomer(false)} onSaved={saved => {
      setAddingCustomer(false);
      setCustomers(current => ({ customers: [...current.customers, saved] }));
      set('customerId', String(saved.id));
    }} />
  </>;
}
