import { useState } from 'react';
import { Button, Paper, Stack, Table, Text } from '@mantine/core';
import { request } from '../api.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PlainHeader, SkeletonRows } from '../components/DataTable.jsx';
import PageLink from '../components/PageLink.jsx';
import CustomerDialog from '../components/CustomerDialog.jsx';

export default function Customers({ user, onNavigate }) {
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  const [{ data, error, loading }] = useLoad(() => request('/api/customers'), [loads]);
  const [dialog, setDialog] = useState({ opened: false, customer: null });
  const openDialog = (customer = null) => setDialog({ opened: true, customer });
  const closeDialog = () => setDialog(current => ({ ...current, opened: false }));
  return <>
    <div className="page-intro">
      <div><PageLink className="back-link" page="sales-orders" onNavigate={onNavigate}>← All sales orders</PageLink><h2>Customers</h2><p>{user.role === 'admin' ? 'The people and companies you sell to.' : 'Customers who have ordered from your warehouses, and any you have added.'}</p></div>
      <Button onClick={() => openDialog()}>+ Add customer</Button>
    </div>
    {error
      ? <LoadError title="Customers could not be loaded" error={error} loading={loading} onRetry={reload} />
      : <Paper component="section" aria-label="Customers" withBorder style={{ overflow: 'hidden' }}><div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover>
          <Table.Thead><Table.Tr>{['Customer', 'Email', 'Phone', 'Address', 'Action'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
          <Table.Tbody>
            {!data && <SkeletonRows columns={5} rows={4} />}
            {data?.customers.map(customer => <Table.Tr key={customer.id}>
              <Table.Td><span className="product-name">{customer.full_name}</span></Table.Td><Table.Td>{customer.email || '—'}</Table.Td><Table.Td>{customer.phone || '—'}</Table.Td><Table.Td>{customer.address || '—'}</Table.Td>
              <Table.Td><Button variant="light" size="compact-xs" aria-label={`Edit ${customer.full_name}`} onClick={() => openDialog(customer)}>Edit</Button></Table.Td>
            </Table.Tr>)}
            {data && !data.customers.length && <Table.Tr><Table.Td colSpan={5}><Stack align="center" gap="xs" py="xl">
              <Text fw={600}>No customers yet</Text><Button variant="light" size="xs" onClick={() => openDialog()}>Add your first customer</Button>
            </Stack></Table.Td></Table.Tr>}
          </Table.Tbody>
        </Table></div></Paper>}
    <CustomerDialog {...dialog} onClose={closeDialog} onSaved={() => { closeDialog(); reload(); }} />
  </>;
}
