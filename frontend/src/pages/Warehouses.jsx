import { useState } from 'react';
import { Button, Checkbox, Group, Paper, Skeleton, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { request } from '../api.js';
import { formatCurrency, plural } from '../format.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PagingFooter, PlainHeader, SkeletonRows, SortHeaders, StockAmount, StockBadge, usePaging } from '../components/DataTable.jsx';
import PageLink from '../components/PageLink.jsx';
import WarehouseDialog from '../components/WarehouseDialog.jsx';

// `detail` is the id in an address such as /warehouses/2.
export default function Warehouses({ detail, ...props }) {
  return detail ? <Inventory warehouseId={detail} {...props} /> : <WarehouseList {...props} />;
}

function WarehouseList({ user, onNavigate, onWarehousesLoaded }) {
  const isAdmin = user.role === 'admin';
  const [loads, setLoads] = useState(0);
  const [dialog, setDialog] = useState({ opened: false, warehouse: null });
  const reload = () => setLoads(count => count + 1);
  const openDialog = (warehouse = null) => setDialog({ opened: true, warehouse });
  const closeDialog = () => setDialog(current => ({ ...current, opened: false }));
  const [{ data, error, loading }] = useLoad(async () => {
    const result = await request('/api/warehouses');
    onWarehousesLoaded(result.warehouses);
    return result;
  }, [loads]);
  return <>
    <div className="page-intro">
      <div><p className="eyebrow">LOCATIONS</p><h2>Warehouses</h2><p>Manage storage locations and view stock per location.</p></div>
      {isAdmin && <Button onClick={() => openDialog()}>+ Add warehouse</Button>}
    </div>
    {error && <LoadError title="Warehouses could not be loaded" error={error} loading={loading} onRetry={reload} />}
    <div className="warehouse-grid" aria-busy={loading}>
      {!data && !error && [1, 2, 3].map(key => <Skeleton key={key} height={250} radius="lg" />)}
      {data?.warehouses.map(warehouse => <WarehouseCard key={warehouse.id} warehouse={warehouse} onNavigate={onNavigate} onEdit={isAdmin ? () => openDialog(warehouse) : null} />)}
    </div>
    {data && !data.warehouses.length && <Stack align="center" gap="xs" py="xl">
      <Text fw={600}>No warehouses yet</Text>
      {isAdmin ? <Button variant="light" size="xs" onClick={() => openDialog()}>Add your first warehouse</Button> : <Text size="sm" c="dimmed">Ask an administrator to give you access to one.</Text>}
    </Stack>}
    <WarehouseDialog {...dialog} onClose={closeDialog} onSaved={() => { closeDialog(); reload(); }} />
  </>;
}

// The name is the link, and CSS stretches it over the whole card.
function WarehouseCard({ warehouse, onNavigate, onEdit }) {
  return <article className="warehouse-card">
    <div className="warehouse-card-head">
      <svg className="warehouse-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 9.5L12 4l9 5.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M9 21V12h6v9" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
      {onEdit && <Button className="warehouse-edit" variant="light" size="compact-sm" aria-label={`Edit ${warehouse.name}`} onClick={onEdit}>Edit</Button>}
    </div>
    <h3><PageLink className="warehouse-link" page="warehouses" detail={warehouse.id} onNavigate={onNavigate}>{warehouse.name}</PageLink></h3>
    <p>{warehouse.location || 'No location set'}</p>
    <div className="warehouse-stats">
      <div className="warehouse-stat-box"><strong>{warehouse.product_count}</strong><span>Products</span></div>
      <div className="warehouse-stat-box"><strong>{warehouse.total_stock}</strong><span>Total units</span></div>
    </div>
    <p className="warehouse-hint" aria-hidden="true">View inventory →</p>
  </article>;
}

const columns = [['name', 'Product'], ['sku', 'SKU'], ['category', 'Category'], ['stock', 'Stock'], ['unit_price', 'Price']];
let lastSort = { field: 'name', dir: 'asc' }; // Kept while moving between pages.

function sortInventory(inventory, { field, dir }) {
  const numeric = ['stock', 'unit_price'].includes(field);
  return [...inventory].sort((a, b) => {
    const order = numeric ? Number(a[field]) - Number(b[field]) : String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
    return dir === 'asc' ? order : -order;
  });
}

function Inventory({ warehouseId, workspace, onNavigate }) {
  const [loads, setLoads] = useState(0);
  const [sort, setSort] = useState(lastSort);
  const [search, setSearch] = useState('');
  const [showEmpty, setShowEmpty] = useState(false);
  const [{ data, error, loading }] = useLoad(() => request(`/api/warehouses/${warehouseId}/inventory`), [warehouseId, loads]);
  // The server lists every product, including those this warehouse does not hold.
  const inventory = data?.inventory || [];
  const inStock = inventory.filter(product => product.stock > 0);
  const term = search.trim().toLowerCase();
  const matches = (showEmpty ? inventory : inStock).filter(product => `${product.name} ${product.sku}`.toLowerCase().includes(term));
  const paging = usePaging(sortInventory(matches, sort));
  const reload = () => setLoads(count => count + 1);
  return <>
    <div className="page-intro">
      <div>
        <PageLink className="back-link" page="warehouses" onNavigate={onNavigate}>← All warehouses</PageLink>
        <h2>{data?.warehouse.name || 'Warehouse inventory'}</h2>
        <p>{data ? data.warehouse.location || 'No location set' : error ? '' : 'Loading…'}</p>
      </div>
    </div>
    {error
      ? <LoadError title="This warehouse could not be loaded" error={error} loading={loading} onRetry={reload} />
      : <Paper component="section" aria-label="Inventory" withBorder style={{ overflow: 'hidden' }}>
          <Group justify="space-between" p="md">
            <div>
              <Title order={3} size="h5">Inventory</Title>
              <Text size="xs" c="dimmed" role="status">{data ? `${plural(inStock.length, 'product')} in stock` : 'Loading inventory…'}</Text>
            </div>
            <Group>
              <Checkbox size="xs" label="Include products with no stock here" checked={showEmpty} onChange={event => { setShowEmpty(event.currentTarget.checked); paging.setPage(1); }} />
              <TextInput type="search" size="xs" aria-label="Search this warehouse" placeholder="Name or SKU" value={search} onChange={event => { setSearch(event.currentTarget.value); paging.setPage(1); }} />
              <Button variant="default" size="xs" loading={loading && Boolean(data)} onClick={reload}>↻ Refresh</Button>
            </Group>
          </Group>
          <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover data-reloading={(loading && Boolean(data)) || undefined}>
            <Table.Thead><Table.Tr>
              <SortHeaders columns={columns} sort={sort} onSort={next => { lastSort = next; setSort(next); paging.setPage(1); }} />
              <PlainHeader>Status</PlainHeader>
            </Table.Tr></Table.Thead>
            <Table.Tbody>
              {!data && <SkeletonRows columns={6} />}
              {paging.visible.map(product => <Table.Tr key={product.id}>
                <Table.Td><span className="product-name">{product.name}</span></Table.Td><Table.Td className="sku">{product.sku}</Table.Td><Table.Td>{product.category || 'Uncategorised'}</Table.Td>
                <Table.Td><StockAmount product={product} /></Table.Td><Table.Td>{formatCurrency(product.unit_price, workspace?.currency)}</Table.Td><Table.Td><StockBadge product={product} /></Table.Td>
              </Table.Tr>)}
              {data && !matches.length && <Table.Tr><Table.Td colSpan={6}><Stack align="center" gap="xs" py="xl">
                <Text fw={600}>{term ? 'No products match your search' : 'No stock in this warehouse'}</Text>
                {term ? <Button variant="light" size="xs" onClick={() => setSearch('')}>Clear search</Button> : <Text size="sm" c="dimmed">Add stock from the Products page, or transfer some here.</Text>}
              </Stack></Table.Td></Table.Tr>}
            </Table.Tbody>
          </Table></div>
          <PagingFooter paging={paging} />
        </Paper>}
  </>;
}
