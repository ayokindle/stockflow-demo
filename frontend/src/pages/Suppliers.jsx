import { useState } from 'react';
import { Button, Paper, Stack, Table, Text } from '@mantine/core';
import { request } from '../api.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PlainHeader, SkeletonRows } from '../components/DataTable.jsx';
import PageLink from '../components/PageLink.jsx';
import SupplierDialog from '../components/SupplierDialog.jsx';

export default function Suppliers({ onNavigate }) {
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  const [{ data, error, loading }] = useLoad(() => request('/api/suppliers'), [loads]);
  const [dialog, setDialog] = useState({ opened: false, supplier: null });
  const openDialog = (supplier = null) => setDialog({ opened: true, supplier });
  const closeDialog = () => setDialog(current => ({ ...current, opened: false }));
  return <>
    <div className="page-intro">
      <div><PageLink className="back-link" page="purchase-orders" onNavigate={onNavigate}>← All purchase orders</PageLink><h2>Suppliers</h2><p>The companies you buy stock from.</p></div>
      <Button onClick={() => openDialog()}>+ Add supplier</Button>
    </div>
    {error
      ? <LoadError title="Suppliers could not be loaded" error={error} loading={loading} onRetry={reload} />
      : <Paper component="section" aria-label="Suppliers" withBorder style={{ overflow: 'hidden' }}><div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover>
          <Table.Thead><Table.Tr>{['Supplier', 'Contact', 'Email', 'Phone', 'Action'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
          <Table.Tbody>
            {!data && <SkeletonRows columns={5} rows={4} />}
            {data?.suppliers.map(supplier => <Table.Tr key={supplier.id}>
              <Table.Td><span className="product-name">{supplier.name}</span></Table.Td><Table.Td>{supplier.contact_name || '—'}</Table.Td><Table.Td>{supplier.email || '—'}</Table.Td><Table.Td>{supplier.phone || '—'}</Table.Td>
              <Table.Td><Button variant="light" size="compact-xs" aria-label={`Edit ${supplier.name}`} onClick={() => openDialog(supplier)}>Edit</Button></Table.Td>
            </Table.Tr>)}
            {data && !data.suppliers.length && <Table.Tr><Table.Td colSpan={5}><Stack align="center" gap="xs" py="xl">
              <Text fw={600}>No suppliers yet</Text><Button variant="light" size="xs" onClick={() => openDialog()}>Add your first supplier</Button>
            </Stack></Table.Td></Table.Tr>}
          </Table.Tbody>
        </Table></div></Paper>}
    <SupplierDialog {...dialog} onClose={closeDialog} onSaved={() => { closeDialog(); reload(); }} />
  </>;
}
