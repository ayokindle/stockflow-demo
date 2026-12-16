import { useState } from 'react';
import { Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput } from '@mantine/core';
import { request } from '../api.js';
import { canSeeCustomers } from '../access.js';
import { formatCurrency } from '../format.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PagingFooter, PlainHeader, SkeletonRows, usePaging } from '../components/DataTable.jsx';
import PageLink from '../components/PageLink.jsx';
import { SaleStatus, saleStatuses, WALK_IN } from '../components/SaleStatus.jsx';
import Customers from './Customers.jsx';
import SalesOrder from './SalesOrder.jsx';
import SalesOrderForm from './SalesOrderForm.jsx';

// `detail` comes from the address: nothing, "new", "customers" or an order's id.
export default function SalesOrders({ detail, ...props }) {
  if (detail === 'customers' && canSeeCustomers(props.user)) return <Customers {...props} />;
  if (detail === 'new') return <SalesOrderForm {...props} />;
  return detail && detail !== 'customers' ? <SalesOrder orderId={detail} {...props} /> : <OrderList {...props} />;
}

function OrderList({ user, workspace, onNavigate }) {
  const [loads, setLoads] = useState(0);
  const [{ data, error, loading }] = useLoad(() => request('/api/sales-orders'), [loads]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const orders = data?.orders || [];
  const term = search.trim().toLowerCase();
  const matches = orders.filter(order => (!status || order.status === status) && `${order.order_number} ${order.customer || WALK_IN}`.toLowerCase().includes(term));
  const paging = usePaging(matches);
  const open = detail => onNavigate('sales-orders', detail);
  return <>
    <div className="page-intro">
      <div><p className="eyebrow">SALES</p><h2>Sales orders</h2><p>Record what you sell and take it out of stock.</p></div>
      <Group gap="sm">{canSeeCustomers(user) && <Button variant="default" onClick={() => open('customers')}>Customers</Button>}<Button onClick={() => open('new')}>+ New sale</Button></Group>
    </div>
    {error
      ? <LoadError title="Sales orders could not be loaded" error={error} loading={loading} onRetry={() => setLoads(count => count + 1)} />
      : <Paper component="section" aria-label="Sales orders" withBorder style={{ overflow: 'hidden' }}>
          <Group justify="space-between" align="flex-end" p="md">
            <Text size="sm" c="dimmed" role="status">{data ? `${matches.length} of ${orders.length} orders` : 'Loading orders…'}</Text>
            <Group align="flex-end">
              <TextInput size="xs" type="search" label="Search" placeholder="Order or customer" value={search} onChange={event => { setSearch(event.currentTarget.value); paging.setPage(1); }} />
              <NativeSelect size="xs" label="Status" value={status} onChange={event => { setStatus(event.currentTarget.value); paging.setPage(1); }}
                data={[{ value: '', label: `All (${orders.length})` }, ...Object.entries(saleStatuses).map(([value, { label }]) => ({ value, label: `${label} (${orders.filter(order => order.status === value).length})` }))]} />
            </Group>
          </Group>
          <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover>
            <Table.Thead><Table.Tr>{['Order', 'Customer', 'From', 'Date', 'Units', 'Total', 'Status'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
            <Table.Tbody>
              {!data && <SkeletonRows columns={7} rows={5} />}
              {paging.visible.map(order => <Table.Tr key={order.id}>
                <Table.Td><PageLink className="row-link" page="sales-orders" detail={order.id} onNavigate={onNavigate}>{order.order_number}</PageLink></Table.Td>
                <Table.Td>{order.customer || WALK_IN}</Table.Td><Table.Td>{order.warehouse}</Table.Td><Table.Td>{new Date(order.created_at).toLocaleDateString()}</Table.Td>
                <Table.Td>{order.quantity}</Table.Td><Table.Td>{formatCurrency(order.total, workspace?.currency)}</Table.Td><Table.Td><SaleStatus status={order.status} /></Table.Td>
              </Table.Tr>)}
              {data && !matches.length && <Table.Tr><Table.Td colSpan={7}><Stack align="center" gap="xs" py="xl">
                <Text fw={600}>{orders.length ? 'No orders match' : 'No sales orders yet'}</Text>
                {orders.length
                  ? <Button variant="light" size="xs" onClick={() => { setSearch(''); setStatus(''); }}>Show all orders</Button>
                  : <Button variant="light" size="xs" onClick={() => open('new')}>Record your first sale</Button>}
              </Stack></Table.Td></Table.Tr>}
            </Table.Tbody>
          </Table></div>
          <PagingFooter paging={paging} />
        </Paper>}
  </>;
}
