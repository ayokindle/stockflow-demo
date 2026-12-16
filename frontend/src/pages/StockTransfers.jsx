import { useState } from 'react';
import { Alert, Button, NativeSelect, NumberInput, Paper, Select, SimpleGrid, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { request } from '../api.js';
import { availableOf, plural } from '../format.js';
import { notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { useSubmit } from '../useSubmit.js';
import { LoadError, PlainHeader, SkeletonRows } from '../components/DataTable.jsx';

export default function StockTransfers({ user, options, onDataChanged, onNavigate }) {
  const { warehouses } = options;
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  return <>
    <div className="page-intro"><div><p className="eyebrow">LOGISTICS</p><h2>Stock transfers</h2><p>Move stock between warehouse locations.</p></div></div>
    <div className="transfer-layout">
      <Paper component="section" aria-label="New transfer" withBorder p="lg" style={{ alignSelf: 'start' }}><Stack>
        <div><Title order={3} size="h5">New transfer</Title><Text size="sm" c="dimmed">Choose where the stock is now, then what to move.</Text></div>
        {warehouses.length < 2
          ? <Alert color="yellow" title="Two warehouses are needed">
              <Text size="sm">You need access to at least two warehouses to transfer stock.</Text>
              {user.role === 'admin' && <Button mt="sm" size="xs" variant="light" onClick={() => onNavigate('warehouses')}>Go to Warehouses</Button>}
            </Alert>
          : <TransferForm warehouses={warehouses} onTransferred={() => { reload(); onDataChanged(); }} />}
      </Stack></Paper>
      <History loads={loads} onReload={reload} />
    </div>
  </>;
}

function TransferForm({ warehouses, onTransferred }) {
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [productId, setProductId] = useState(null);
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  const [stock] = useLoad(async () => {
    if (!fromId) return null;
    const { inventory } = await request(`/api/warehouses/${fromId}/inventory`);
    return { fromId, products: inventory.filter(product => availableOf(product) > 0) };
  }, [fromId, loads]);
  // Ignore the previous warehouse's stock until the new one has loaded.
  const products = stock.data?.fromId === fromId ? stock.data.products : null;
  const product = products?.find(item => String(item.id) === productId);
  const tooMany = product && Number(quantity) > availableOf(product);
  const nameOf = id => warehouses.find(warehouse => String(warehouse.id) === id)?.name;
  const choices = (first, items) => [{ value: '', label: first }, ...items.map(({ id, name }) => ({ value: String(id), label: name }))];

  const { busy, error, onSubmit } = useSubmit(async () => {
    if (!product) throw new Error('Choose a product to move.');
    if (!Number.isInteger(Number(quantity)) || Number(quantity) < 1) throw new Error('Enter a positive whole quantity.');
    if (tooMany) throw new Error(`Only ${plural(availableOf(product), 'unit')} available in ${nameOf(fromId)}.`);
    try {
      await request('/api/stock-transfers', { method: 'POST', json: { productId: product.id, fromWarehouseId: Number(fromId), toWarehouseId: Number(toId), quantity: Number(quantity), note } });
    } catch (failure) { reload(); throw failure; } // Someone else may have moved the stock.
    notifySuccess(`Moved ${plural(Number(quantity), 'unit')} of ${product.name} from ${nameOf(fromId)} to ${nameOf(toId)}.`);
    // Keeps the warehouses, so several products can be moved in a row.
    setProductId(null); setQuantity(''); setNote('');
    reload(); onTransferred();
  });

  function chooseSource(id) {
    setFromId(id); setProductId(null); setQuantity('');
    if (id === toId) setToId('');
  }
  const placeholder = !fromId ? 'Choose a source warehouse first' : !products ? 'Loading products…' : products.length ? 'Search by name or SKU' : 'No stock in this warehouse';
  return <form onSubmit={onSubmit}><Stack>
    <SimpleGrid cols={{ base: 1, xs: 2 }}>
      <NativeSelect label="From warehouse" required value={fromId} data={choices('Select source…', warehouses)} onChange={event => chooseSource(event.currentTarget.value)} />
      <NativeSelect label="To warehouse" required value={toId} data={choices('Select destination…', warehouses.filter(warehouse => String(warehouse.id) !== fromId))} onChange={event => setToId(event.currentTarget.value)} />
    </SimpleGrid>
    {stock.error
      ? <LoadError title="Products could not be loaded" error={stock.error} loading={stock.loading} onRetry={reload} />
      : <Select
          label="Product" required searchable limit={50} value={productId} placeholder={placeholder} disabled={!products?.length} nothingFoundMessage="No products match"
          data={(products || []).map(item => ({ value: String(item.id), label: `${item.name} (${item.sku})` }))}
          onChange={id => { setProductId(id); setQuantity(''); }}
        />}
    <SimpleGrid cols={{ base: 1, xs: 2 }}>
      <NumberInput
        label="Quantity" required min={1} clampBehavior="none" allowDecimal={false} allowNegative={false} value={quantity} onChange={setQuantity} disabled={!product}
        description={product ? `${plural(availableOf(product), 'unit')} available${product.reserved ? `, ${product.reserved} reserved` : ''}` : 'Choose a product to see what is available'} error={tooMany && `Only ${plural(availableOf(product), 'unit')} available`}
      />
      <TextInput label="Note" description="Optional" maxLength={255} placeholder="Reason for transfer" value={note} onChange={event => setNote(event.currentTarget.value)} />
    </SimpleGrid>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Button type="submit" loading={busy} disabled={Boolean(tooMany)} style={{ alignSelf: 'start' }}>Transfer stock</Button>
  </Stack></form>;
}

function History({ loads, onReload }) {
  const [{ data, error, loading }] = useLoad(() => request('/api/stock-transfers/history'), [loads]);
  return <Paper component="section" aria-label="Recent transfers" withBorder style={{ minWidth: 0, overflow: 'hidden', alignSelf: 'start' }}>
    <div style={{ padding: 'var(--mantine-spacing-lg)' }}><Title order={3} size="h5">Recent transfers</Title><Text size="sm" c="dimmed">Last 20 stock movements between locations.</Text></div>
    {error
      ? <LoadError m="md" title="Transfers could not be loaded" error={error} loading={loading} onRetry={onReload} />
      : <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader>
          <Table.Thead><Table.Tr>{['Product', 'From', 'To', 'Qty', 'By', 'Date'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
          <Table.Tbody>
            {!data && <SkeletonRows columns={6} rows={5} />}
            {data?.transfers.map((transfer, index) => <Table.Tr key={index}>
              <Table.Td>{transfer.product}</Table.Td><Table.Td>{transfer.from_warehouse}</Table.Td><Table.Td>{transfer.to_warehouse}</Table.Td><Table.Td>{transfer.quantity}</Table.Td>
              <Table.Td>{transfer.transferred_by || 'System'}</Table.Td><Table.Td>{new Date(transfer.created_at).toLocaleDateString()}</Table.Td>
            </Table.Tr>)}
            {data && !data.transfers.length && <Table.Tr><Table.Td colSpan={6}><Text ta="center" py="xl" fw={600}>No transfers yet</Text></Table.Td></Table.Tr>}
          </Table.Tbody>
        </Table></div>}
  </Paper>;
}
