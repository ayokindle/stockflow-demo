import { useState } from 'react';
import { Button, Checkbox, Group, Modal, NativeSelect, Paper, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { request } from '../api.js';
import { canManageProducts } from '../access.js';
import { formatCurrency, plural } from '../format.js';
import { notifyError, notifySuccess, notifyUndo } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { vatLabel } from '../vat.js';
import { photoUrl } from '../photo.js';
import ImportProducts from '../components/ImportProducts.jsx';
import ProductDialog from '../components/ProductDialog.jsx';
import ProductPhoto from '../components/ProductPhoto.jsx';
import StockDialog from '../components/StockDialog.jsx';
import { LoadError, PagingFooter, PlainHeader, SkeletonRows, SortHeaders, StockAmount, StockBadge, usePaging } from '../components/DataTable.jsx';

const columns = [['name', 'Product'], ['sku', 'SKU'], ['category', 'Category'], ['stock', 'Stock'], ['price', 'Price']];
const MAX_REMOVED = 100; // The server's limit for one removal.
const asOptions = (first, items) => [{ value: '', label: first }, ...items.map(({ id, name }) => ({ value: String(id), label: name }))];
let lastSort = { field: 'name', dir: 'asc' }; // Kept while moving between pages.

export default function Products({ user, options, workspace, dataVersion, onDataChanged, onAddProduct }) {
  const isAdmin = user.role === 'admin';
  const noFilters = { category: '', warehouse: isAdmin ? '' : String(options.warehouses[0]?.id || ''), status: '' };
  const [filters, setFilters] = useState(noFilters);
  const [search, setSearch] = useState('');
  const [settledSearch] = useDebouncedValue(search.trim(), 300);
  const query = search.trim() && settledSearch; // Clearing the box applies at once.
  const [sort, setSort] = useState(lastSort);
  const [refreshes, setRefreshes] = useState(0);
  const [selected, setSelected] = useState(new Set());
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [stock, setStock] = useState({ opened: false, product: null });
  const [editing, setEditing] = useState({ opened: false, product: null });

  const [{ data, error, loading }] = useLoad(
    () => request(`/api/products?${new URLSearchParams({ ...filters, search: query, sort: sort.field, direction: sort.dir })}`),
    [filters, query, sort, refreshes, dataVersion]
  );
  const products = data?.products || [];
  const paging = usePaging(products);
  const { visible, setPage } = paging;
  // Products that a filter has hidden are never included in a bulk action.
  const chosen = products.filter(product => selected.has(product.id));
  const chosenHere = visible.filter(product => selected.has(product.id)).length;
  const filtered = Boolean(search.trim()) || Object.keys(noFilters).some(key => filters[key] !== noFilters[key]);
  const columnCount = columns.length + (isAdmin ? 3 : 2);

  const filterBy = changes => { setFilters(current => ({ ...current, ...changes })); setPage(1); };
  const clearFilters = () => { setSearch(''); filterBy(noFilters); };
  const refresh = () => setRefreshes(count => count + 1);
  function toggle(items, checked) {
    const next = new Set(chosen.map(product => product.id));
    for (const { id } of items) if (checked) next.add(id); else next.delete(id);
    setSelected(next);
  }
  async function restore(productIds) {
    try {
      const { message } = await request('/api/products/restore', { method: 'POST', json: { productIds } });
      notifySuccess(message); onDataChanged();
    } catch (failure) { notifyError(failure.message); }
  }
  async function removeSelected() {
    setRemoving(true);
    try {
      const { message, productIds } = await request('/api/products/archive', { method: 'POST', json: { productIds: chosen.map(product => product.id) } });
      setSelected(new Set()); onDataChanged();
      notifyUndo(message, () => restore(productIds));
    } catch (failure) { notifyError(failure.message); }
    setRemoving(false); setConfirming(false);
  }

  return <>
    <div className="page-intro">
      <div><p className="eyebrow">CATALOGUE</p><h2>Products</h2><p>Manage your items and keep stock accurate.</p></div>
      {canManageProducts(user) && <Group gap="sm">
        <Tooltip label="A sample file with the columns and categories an import needs" multiline maw={240} withArrow>
          <Button variant="default" onClick={() => downloadTemplate(options.categories)}>↓ CSV template</Button>
        </Tooltip>
        <ImportProducts onImported={onDataChanged} />
        <Button onClick={onAddProduct}>+ Add product</Button>
      </Group>}
    </div>
    {isAdmin && chosen.length > 0 && <Paper withBorder p="sm" mb="md"><Group>
      <Text size="sm" fw={600} role="status">{chosen.length} selected</Text>
      {chosen.length > MAX_REMOVED && <Text size="sm" c="red.8">You can remove up to {MAX_REMOVED} at a time.</Text>}
      <Group ml="auto" gap="xs">
        <Button variant="default" size="xs" onClick={() => setSelected(new Set())}>Clear selection</Button>
        <Button color="red" variant="light" size="xs" disabled={chosen.length > MAX_REMOVED} onClick={() => setConfirming(true)}>Remove selected</Button>
      </Group>
    </Group></Paper>}
    <div className="product-layout">
      <Paper component="aside" aria-label="Filters" withBorder p="md" style={{ alignSelf: 'start' }}><Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h5">Filters</Title>
          <Button variant="subtle" size="compact-xs" disabled={!filtered} onClick={clearFilters}>Clear all</Button>
        </Group>
        <TextInput label="Search" type="search" placeholder="Name, SKU or barcode" value={search} onChange={event => { setSearch(event.currentTarget.value); setPage(1); }} />
        <NativeSelect label="Category" value={filters.category} data={asOptions('All categories', options.categories)} onChange={event => filterBy({ category: event.currentTarget.value })} />
        <NativeSelect label="Warehouse" value={filters.warehouse} data={isAdmin ? asOptions('All warehouses', options.warehouses) : asOptions('Select your warehouse', options.warehouses)} onChange={event => filterBy({ warehouse: event.currentTarget.value })} />
        <NativeSelect label="Stock status" value={filters.status} data={[{ value: '', label: 'All stock' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }]} onChange={event => filterBy({ status: event.currentTarget.value })} />
      </Stack></Paper>
      <Paper component="section" aria-label="Product list" withBorder style={{ minWidth: 0, overflow: 'hidden' }}>
        <Group justify="space-between" p="md">
          <div>
            <Title order={3} size="h5">All products</Title>
            <Text size="xs" c="dimmed" role="status">{data ? plural(products.length, 'item') : loading ? 'Loading products…' : 'Products unavailable'}</Text>
          </div>
          <Button variant="default" size="xs" loading={loading && Boolean(data)} onClick={refresh}>↻ Refresh</Button>
        </Group>
        {error
          ? <LoadError m="md" title="Products could not be loaded" error={error} loading={loading} onRetry={refresh} />
          : <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover data-reloading={(loading && Boolean(data)) || undefined}>
              <Table.Thead><Table.Tr>
                {isAdmin && <Table.Th w={44}><Checkbox
                  size="xs" aria-label="Select all products on this page" checked={visible.length > 0 && chosenHere === visible.length}
                  indeterminate={chosenHere > 0 && chosenHere < visible.length} onChange={event => toggle(visible, event.currentTarget.checked)}
                /></Table.Th>}
                <SortHeaders columns={columns} sort={sort} onSort={next => { lastSort = next; setSort(next); setPage(1); }} />
                <PlainHeader>Status</PlainHeader>
                <PlainHeader>Action</PlainHeader>
              </Table.Tr></Table.Thead>
              <Table.Tbody>
                {!data && <SkeletonRows columns={columnCount} />}
                {visible.map(product => <Table.Tr key={product.id} bg={selected.has(product.id) ? 'brand.0' : undefined}>
                    {isAdmin && <Table.Td><Checkbox size="xs" aria-label={`Select ${product.name}`} checked={selected.has(product.id)} onChange={event => toggle([product], event.currentTarget.checked)} /></Table.Td>}
                    <Table.Td><Group gap="sm" wrap="nowrap"><ProductPhoto src={photoUrl(product)} /><span className="product-name">{product.name}</span></Group></Table.Td>
                    <Table.Td className="sku">{product.sku}</Table.Td>
                    <Table.Td>{product.category || 'Uncategorised'}</Table.Td>
                    <Table.Td><StockAmount product={product} /></Table.Td>
                    <Table.Td>{formatCurrency(product.unit_price, workspace?.currency)}{workspace?.vat_registered !== false && <Text size="xs" c="dimmed">{product.vat_code === 'exempt' ? 'VAT exempt' : `${vatLabel(product)} VAT`}</Text>}</Table.Td>
                    <Table.Td><StockBadge product={product} /></Table.Td>
                    <Table.Td><Group gap={6} wrap="nowrap"><Button
                      variant="light" size="compact-xs" aria-label={`Add stock to ${product.name}`} disabled={!options.warehouses.length}
                      title={options.warehouses.length ? undefined : 'Create a warehouse first'} onClick={() => setStock({ opened: true, product })}
                    >Add stock</Button>
                      {canManageProducts(user) && <Button variant="subtle" size="compact-xs" aria-label={`Edit ${product.name}`} onClick={() => setEditing({ opened: true, product })}>Edit</Button>}
                    </Group></Table.Td>
                  </Table.Tr>)}
                {data && !products.length && <Table.Tr><Table.Td colSpan={columnCount}>
                  <Stack align="center" gap="xs" py="xl">
                    <Text fw={600}>{filtered ? 'No products match these filters' : 'No products yet'}</Text>
                    {filtered
                      ? <Button variant="light" size="xs" onClick={clearFilters}>Clear filters</Button>
                      : canManageProducts(user) && <Button variant="light" size="xs" onClick={onAddProduct}>Add your first product</Button>}
                  </Stack>
                </Table.Td></Table.Tr>}
              </Table.Tbody>
            </Table></div>}
        <PagingFooter paging={paging} />
      </Paper>
    </div>
    <Modal opened={confirming} onClose={() => { if (!removing) setConfirming(false); }} title={`Remove ${plural(chosen.length, 'product')}?`}>
      <Text size="sm">They will leave your active inventory. Their stock history is kept, and you can undo this straight afterwards.</Text>
      <Group justify="flex-end" mt="lg">
        <Button variant="default" disabled={removing} onClick={() => setConfirming(false)} data-autofocus>Cancel</Button>
        <Button color="red" loading={removing} onClick={removeSelected}>Remove</Button>
      </Group>
    </Modal>
    <ProductDialog
      opened={editing.opened} product={editing.product} options={options} workspace={workspace}
      onClose={() => setEditing(current => ({ ...current, opened: false }))}
      onSaved={() => { setEditing(current => ({ ...current, opened: false })); onDataChanged(); }}
    />
    <StockDialog
      opened={stock.opened} product={stock.product} warehouses={options.warehouses} defaultWarehouse={filters.warehouse}
      onClose={() => setStock(current => ({ ...current, opened: false }))}
      onSaved={() => { setStock(current => ({ ...current, opened: false })); onDataChanged(); }}
    />
  </>;
}

function downloadTemplate(categories) {
  const csv = `# Valid categories: ${categories.map(category => category.name).join(', ')}\n# unit_price includes VAT. vat_rate is 20, 5, 0 or exempt, and 20 if left out.\nname,sku,category,unit_price,reorder_level,barcode,vat_rate\nExample Widget,WIDGET-001,Electronics,9.99,5,5012345678900,20\nOffice Chair,,Furniture,149.99,2,,20`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  link.download = 'stockflow-products-template.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
