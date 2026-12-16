import { useState } from 'react';
import { Alert, Button, Group, Modal, NativeSelect, Paper, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { request } from '../api.js';
import { formatCurrency, plural } from '../format.js';
import { notifyError, notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { useSubmit } from '../useSubmit.js';
import { useUnsavedWarning } from '../useUnsavedWarning.js';
import { LoadError } from '../components/DataTable.jsx';
import OrderLines, { newLine, orderTotals } from '../components/OrderLines.jsx';
import PageLink from '../components/PageLink.jsx';
import SupplierDialog from '../components/SupplierDialog.jsx';

const choices = (first, items) => [{ value: '', label: first }, ...items.map(({ id, name }) => ({ value: String(id), label: name }))];

// Creates an order, or edits the draft passed as `order`.
export default function PurchaseOrderForm({ order, options, workspace, onNavigate, onSaved }) {
  const { warehouses } = options;
  const [loads, setLoads] = useState(0);
  const [{ data, error: loadError, loading }, setData] = useLoad(async () => {
    if (!warehouses.length) throw new Error('Add a warehouse first, so the order has somewhere to go.');
    const [{ suppliers }, { products }] = await Promise.all([request('/api/suppliers'), request('/api/products')]);
    return { suppliers, products };
  }, [loads]);
  const [values, setValues] = useState(() => ({
    supplierId: String(order?.supplier_id || ''), warehouseId: String(order?.warehouse_id || (warehouses.length === 1 ? warehouses[0].id : '')),
    expectedAt: order?.expected_at || '', note: order?.note || ''
  }));
  const [lines, setLines] = useState(() => order ? order.items.map(item => newLine(item.product_id, item.quantity_ordered, item.unit_cost)) : [newLine()]);
  const [changed, setChanged] = useState(false);
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useUnsavedWarning(changed);

  const set = (key, value) => { setChanged(true); setValues(current => ({ ...current, [key]: value })); };
  const field = key => ({ value: values[key], onChange: event => set(key, event.currentTarget.value) });
  const changeLines = update => { setChanged(true); setLines(update); };
  const { total } = orderTotals(lines, data?.products, 'added');
  const money = value => formatCurrency(value, workspace?.currency);
  const supplier = data?.suppliers.find(item => String(item.id) === values.supplierId);

  async function save() {
    const json = { ...values, items: lines.map(({ productId, quantity, price }) => ({ productId: Number(productId), quantity, unitCost: price })) };
    const result = await request(order ? `/api/purchase-orders/${order.id}` : '/api/purchase-orders', { method: order ? 'PUT' : 'POST', json });
    setChanged(false);
    return result.order;
  }
  // A new order replaces the empty form in the browser history.
  const show = saved => order ? onSaved(saved) : onNavigate('purchase-orders', saved.id, { replace: true });
  const draft = useSubmit(async () => { const saved = await save(); notifySuccess(`${saved.order_number} was saved as a draft.`); show(saved); });
  const placing = useSubmit(async () => {
    let saved;
    try { saved = await save(); } catch (error) { setConfirming(false); throw error; }
    try {
      saved = (await request(`/api/purchase-orders/${saved.id}/place`, { method: 'POST' })).order;
      notifySuccess(`${saved.order_number} was placed.`);
    } catch (error) { notifyError(`${saved.order_number} was saved as a draft, but not placed. ${error.message}`); }
    setConfirming(false);
    show(saved);
  });
  const error = draft.error || placing.error;
  const busy = draft.busy || placing.busy;

  return <>
    <div className="page-intro"><div>
      <PageLink className="back-link" page="purchase-orders" onNavigate={onNavigate}>← All purchase orders</PageLink>
      <h2>{order ? order.order_number : 'New purchase order'}</h2><p>{order ? 'Draft. You can change anything until you place it.' : 'Save it as a draft, or place it when it is ready.'}</p>
    </div></div>
    {loadError && <LoadError title="The order form could not be loaded" error={loadError} loading={loading} onRetry={() => setLoads(count => count + 1)} />}
    {!loadError && <form onSubmit={draft.onSubmit}><Stack maw={960}>
      <Paper component="section" aria-label="Order details" withBorder p="lg"><Stack>
        <Title order={3} size="h5">Order details</Title>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <div>
            <NativeSelect label="Supplier" required disabled={!data} data={choices(data ? 'Choose a supplier' : 'Loading…', data?.suppliers || [])} {...field('supplierId')} />
            <Button mt={6} variant="subtle" size="compact-xs" disabled={!data} onClick={() => setAddingSupplier(true)}>+ New supplier</Button>
          </div>
          <NativeSelect label="Deliver to" required data={choices('Choose a warehouse', warehouses)} {...field('warehouseId')} />
          <TextInput label="Expected date" type="date" {...field('expectedAt')} />
        </SimpleGrid>
        <Textarea label="Note" autosize minRows={2} maxLength={1000} placeholder="Optional, e.g. a quote number" {...field('note')} />
      </Stack></Paper>
      <OrderLines lines={lines} onChange={changeLines} products={data?.products} priceLabel="Cost excl. VAT" vat="added" money={money} />
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <Group>
        <Button type="button" disabled={busy || !data} onClick={event => { if (event.currentTarget.form.reportValidity()) setConfirming(true); }}>Place order</Button>
        <Button type="submit" variant="default" loading={draft.busy} disabled={placing.busy || !data}>Save draft</Button>
      </Group>
    </Stack></form>}
    <Modal opened={confirming} onClose={() => { if (!busy) setConfirming(false); }} title="Place this order?">
      <form onSubmit={placing.onSubmit}><Stack>
        <Text size="sm"><strong>{plural(lines.length, 'product')}</strong> from <strong>{supplier?.name}</strong>, for a total of <strong>{money(total / 100)}</strong>.</Text>
        <Text size="sm">You can’t edit it after this. StockFlow doesn’t contact the supplier, so send them the order yourself.</Text>
        <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={() => setConfirming(false)}>Keep editing</Button><Button type="submit" loading={placing.busy} data-autofocus>Place order</Button></Group>
      </Stack></form>
    </Modal>
    <SupplierDialog opened={addingSupplier} onClose={() => setAddingSupplier(false)} onSaved={saved => {
      setAddingSupplier(false);
      setData(current => ({ ...current, suppliers: [...current.suppliers, saved] }));
      set('supplierId', String(saved.id));
    }} />
  </>;
}
