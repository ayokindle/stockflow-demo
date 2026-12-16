import { useState } from 'react';
import { Alert, Button, Group, NativeSelect, Paper, SimpleGrid, Skeleton, Stack, Table, Text, Title } from '@mantine/core';
import { request } from '../api.js';
import { formatCurrency, plural } from '../format.js';
import { notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { orderVat, vatLabel } from '../vat.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { LoadError, PlainHeader } from '../components/DataTable.jsx';
import { Totals } from '../components/OrderLines.jsx';
import PageLink from '../components/PageLink.jsx';
import { paymentChoices, SaleStatus, WALK_IN } from '../components/SaleStatus.jsx';
import SalesOrderForm from './SalesOrderForm.jsx';

export default function SalesOrder({ orderId, ...props }) {
  const { workspace, onNavigate, onDataChanged } = props;
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  const [{ data, error, loading }, setData] = useLoad(() => request(`/api/sales-orders/${orderId}`), [orderId, loads]);
  const [dialog, setDialog] = useState(''); // 'fulfil', 'cancel' or nothing.
  const [paymentMethod, setPaymentMethod] = useState('');
  const order = data?.order;
  const show = saved => setData(() => ({ order: saved }));
  const close = () => setDialog('');
  const back = <PageLink className="back-link" page="sales-orders" onNavigate={onNavigate}>← All sales orders</PageLink>;

  if (!order) return <>
    <div className="page-intro"><div>{back}<h2>Sales order</h2></div></div>
    {error ? <LoadError title="This order could not be loaded" error={error} loading={loading} onRetry={reload} /> : <Skeleton height={300} />}
  </>;

  async function cancel() {
    const result = await request(`/api/sales-orders/${order.id}/cancel`, { method: 'POST' });
    notifySuccess(`${order.order_number} was cancelled.`);
    close(); show(result.order); onDataChanged();
  }
  async function fulfil() {
    let result;
    try { result = await request(`/api/sales-orders/${order.id}/fulfil`, { method: 'POST', json: { paymentMethod } }); }
    catch (failure) { reload(); throw failure; } // Shows the latest stock behind the dialog.
    notifySuccess(`Took ${plural(order.quantity, 'unit')} out of ${order.warehouse}.`);
    close(); show(result.order); onDataChanged();
  }
  const cancelDialog = <ConfirmDialog opened={dialog === 'cancel'} title="Cancel this order?" button="Cancel order" color="red" keepLabel="Keep order" onClose={close} onConfirm={cancel}>
    <Text size="sm">{order.status === 'confirmed' ? `The stock reserved for it becomes available again in ${order.warehouse}.` : 'A draft has not reserved any stock, so nothing else changes.'} You can’t reopen a cancelled order.</Text>
  </ConfirmDialog>;

  if (order.status === 'pending') return <>
    <SalesOrderForm order={order} {...props} onSaved={show} />
    <Button mt="md" variant="subtle" color="red" onClick={() => setDialog('cancel')}>Cancel this draft</Button>
    {cancelDialog}
  </>;

  const money = value => formatCurrency(value, workspace?.currency);
  const waiting = order.status === 'confirmed';
  const short = waiting ? order.items.filter(item => item.in_stock < item.quantity) : [];
  const facts = [
    ['Customer', order.customer || WALK_IN], [waiting ? 'Sell from' : 'Sold from', order.warehouse],
    ['Payment method', paymentChoices.find(choice => choice.value === (order.payment_method || '')).label], ['Served by', order.served_by || 'Deleted user']
  ];
  const hasVat = order.items.some(item => item.vat_code);
  const columns = ['Product', 'SKU', 'Quantity', ...(waiting ? ['In stock'] : []), 'Unit price', ...(hasVat ? ['VAT'] : []), 'Line total'];
  return <>
    <div className="page-intro">
      <div>{back}<Group gap="sm"><h2>{order.order_number}</h2><SaleStatus status={order.status} /></Group>
        <p>{order.fulfilled_at ? `Fulfilled on ${new Date(order.fulfilled_at).toLocaleDateString()}` : `Created on ${new Date(order.created_at).toLocaleDateString()}`}</p></div>
      {waiting && <Group gap="sm">
        <Button variant="default" onClick={() => setDialog('cancel')}>Cancel order</Button>
        <Button disabled={short.length > 0} onClick={() => { setPaymentMethod(order.payment_method || ''); setDialog('fulfil'); }}>Fulfil order</Button>
      </Group>}
    </div>
    <Stack>
      {short.length > 0 && <Alert color="yellow" title="Not enough stock to fulfil this order" styles={{ title: { color: 'var(--mantine-color-text)' } }}>
        <Text size="sm" mb="sm">{order.warehouse} is short of {short.map(item => item.name).join(', ')}. The order was confirmed with enough, but a later stock change left less. Receive or transfer more, then check again.</Text>
        <Button size="xs" variant="default" loading={loading} onClick={reload}>Check again</Button>
      </Alert>}
      <Paper component="section" aria-label="Order details" withBorder p="lg">
        <SimpleGrid cols={{ base: 2, md: 4 }}>{facts.map(([label, value]) => <div key={label}><Text size="xs" c="dimmed">{label}</Text><Text fw={600}>{value}</Text></div>)}</SimpleGrid>
        {order.note && <div style={{ marginTop: 16 }}><Text size="xs" c="dimmed">Note</Text><Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{order.note}</Text></div>}
      </Paper>
      <Paper component="section" aria-label="Products" withBorder style={{ overflow: 'hidden' }}>
        <Title order={3} size="h5" p="md">Products</Title>
        <div className="table-scroll"><Table className="data-table" stickyHeader>
          <Table.Thead><Table.Tr>{columns.map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
          <Table.Tbody>{order.items.map(item => <Table.Tr key={item.id}>
            <Table.Td><span className="product-name">{item.name}</span></Table.Td><Table.Td className="sku">{item.sku}</Table.Td><Table.Td>{item.quantity}</Table.Td>
            {waiting && <Table.Td><Text inherit fw={short.includes(item) ? 700 : undefined} c={short.includes(item) ? 'red.9' : undefined}>{Math.max(0, item.in_stock)}{short.includes(item) && ' (short)'}</Text></Table.Td>}
            <Table.Td>{money(item.unit_price)}</Table.Td>{hasVat && <Table.Td>{vatLabel(item)}</Table.Td>}<Table.Td>{money(item.line_total)}</Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table></div>
        <Group justify="flex-end" p="md"><Totals totals={orderVat(order, true)} money={money} /></Group>
      </Paper>
    </Stack>
    <ConfirmDialog opened={dialog === 'fulfil'} title="Fulfil this order?" button="Fulfil order" keepLabel="Not yet" onClose={close} onConfirm={fulfil}>
      <Text size="sm">This takes <strong>{plural(order.quantity, 'unit')}</strong> out of stock in <strong>{order.warehouse}</strong>. You can’t undo it.</Text>
      <NativeSelect label="Payment method" data={paymentChoices} value={paymentMethod} onChange={event => setPaymentMethod(event.currentTarget.value)} />
    </ConfirmDialog>
    {cancelDialog}
  </>;
}
