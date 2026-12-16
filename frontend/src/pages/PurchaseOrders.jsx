import { useState } from 'react';
import { Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput } from '@mantine/core';
import { canOrderStock } from '../access.js';
import { request } from '../api.js';
import { formatCurrency } from '../format.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PagingFooter, PlainHeader, SkeletonRows, usePaging } from '../components/DataTable.jsx';
import OrderStatus, { formatDay, orderState, orderStates } from '../components/OrderStatus.jsx';
import PageLink from '../components/PageLink.jsx';
import PurchaseOrder from './PurchaseOrder.jsx';
import PurchaseOrderForm from './PurchaseOrderForm.jsx';
import Suppliers from './Suppliers.jsx';

// `detail` comes from the address: nothing, "new", "suppliers" or an order's id.
export default function PurchaseOrders({ detail, ...props }) {
  const canOrder = canOrderStock(props.user);
  if (detail === 'suppliers' && canOrder) return <Suppliers {...props} />;
  if (detail === 'new' && canOrder) return <PurchaseOrderForm {...props} />;
  return Number(detail) ? <PurchaseOrder orderId={detail} {...props} /> : <OrderList {...props} />;
}

function OrderList({ user, workspace, onNavigate }) {
  const [loads, setLoads] = useState(0);
  const [{ data, error, loading }] = useLoad(() => request('/api/purchase-orders'), [loads]);
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const orders = data?.orders || [];
  const term = search.trim().toLowerCase();
  const matches = orders.filter(order => (!state || orderState(order) === state) && `${order.order_number} ${order.supplier || ''}`.toLowerCase().includes(term));
  const paging = usePaging(matches);
  const open = detail => onNavigate('purchase-orders', detail);
  const canOrder = canOrderStock(user);
  return <>
    <div className="page-intro">
      <div><p className="eyebrow">PURCHASING</p><h2>Purchase orders</h2><p>{canOrder ? 'Order stock from suppliers and record what arrives.' : 'Orders coming to your warehouses. Record what arrives.'}</p></div>
      {canOrder && <Group gap="sm"><Button variant="default" onClick={() => open('suppliers')}>Suppliers</Button><Button onClick={() => open('new')}>+ New order</Button></Group>}
    </div>
    {error
      ? <LoadError title="Purchase orders could not be loaded" error={error} loading={loading} onRetry={() => setLoads(count => count + 1)} />
      : <Paper component="section" aria-label="Purchase orders" withBorder style={{ overflow: 'hidden' }}>
          <Group justify="space-between" align="flex-end" p="md">
            <Text size="sm" c="dimmed" role="status">{data ? `${matches.length} of ${orders.length} orders` : 'Loading orders…'}</Text>
            <Group align="flex-end">
              <TextInput size="xs" type="search" label="Search" placeholder="Order or supplier" value={search} onChange={event => { setSearch(event.currentTarget.value); paging.setPage(1); }} />
              <NativeSelect size="xs" label="Status" value={state} onChange={event => { setState(event.currentTarget.value); paging.setPage(1); }}
                data={[{ value: '', label: `All (${orders.length})` }, ...Object.entries(orderStates).map(([value, { label }]) => ({ value, label: `${label} (${orders.filter(order => orderState(order) === value).length})` }))]} />
            </Group>
          </Group>
          <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover>
            <Table.Thead><Table.Tr>{['Order', 'Supplier', 'Deliver to', 'Expected', 'Received', 'Total', 'Status'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
            <Table.Tbody>
              {!data && <SkeletonRows columns={7} rows={5} />}
              {paging.visible.map(order => <Table.Tr key={order.id}>
                <Table.Td><PageLink className="row-link" page="purchase-orders" detail={order.id} onNavigate={onNavigate}>{order.order_number}</PageLink></Table.Td>
                <Table.Td>{order.supplier || 'Deleted supplier'}</Table.Td><Table.Td>{order.warehouse}</Table.Td><Table.Td>{formatDay(order.expected_at)}</Table.Td>
                <Table.Td>{order.received} of {order.ordered}</Table.Td><Table.Td>{formatCurrency(order.total, workspace?.currency)}</Table.Td><Table.Td><OrderStatus order={order} /></Table.Td>
              </Table.Tr>)}
              {data && !matches.length && <Table.Tr><Table.Td colSpan={7}><Stack align="center" gap="xs" py="xl">
                <Text fw={600}>{orders.length ? 'No orders match' : 'No purchase orders yet'}</Text>
                {orders.length
                  ? <Button variant="light" size="xs" onClick={() => { setSearch(''); setState(''); }}>Show all orders</Button>
                  : canOrder && <Button variant="light" size="xs" onClick={() => open('new')}>Create your first order</Button>}
              </Stack></Table.Td></Table.Tr>}
            </Table.Tbody>
          </Table></div>
          <PagingFooter paging={paging} />
        </Paper>}
  </>;
}
