import { useState } from 'react';
import { Alert, Button, Group, Modal, NumberInput, Paper, SimpleGrid, Skeleton, Stack, Table, Text, Title } from '@mantine/core';
import { canOrderStock } from '../access.js';
import { request } from '../api.js';
import { formatCurrency, plural } from '../format.js';
import { notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { orderVat, vatLabel } from '../vat.js';
import { useSubmit } from '../useSubmit.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { LoadError, PlainHeader } from '../components/DataTable.jsx';
import { Totals } from '../components/OrderLines.jsx';
import OrderStatus, { formatDay } from '../components/OrderStatus.jsx';
import PageLink from '../components/PageLink.jsx';
import PurchaseOrderForm from './PurchaseOrderForm.jsx';

const endings = {
  cancel: { title: 'Cancel this order?', text: 'Nothing has arrived, so your stock will not change. You can’t reopen a cancelled order.', button: 'Cancel order', done: 'was cancelled' },
  close: { title: 'Close this order?', text: 'Do this when the rest will never arrive. Stock you have already received stays, and no more can be added to this order.', button: 'Close order', done: 'was closed' }
};

export default function PurchaseOrder({ orderId, ...props }) {
  const { user, workspace, onNavigate, onDataChanged } = props;
  const canOrder = canOrderStock(user);
  const [loads, setLoads] = useState(0);
  const reload = () => setLoads(count => count + 1);
  const [{ data, error, loading }, setData] = useLoad(() => request(`/api/purchase-orders/${orderId}`), [orderId, loads]);
  const [receiving, setReceiving] = useState(false);
  const [ending, setEnding] = useState({ opened: false, action: 'cancel' });
  const order = data?.order;
  const show = saved => setData(() => ({ order: saved }));
  const back = <PageLink className="back-link" page="purchase-orders" onNavigate={onNavigate}>← All purchase orders</PageLink>;

  if (!order) return <>
    <div className="page-intro"><div>{back}<h2>Purchase order</h2></div></div>
    {error ? <LoadError title="This order could not be loaded" error={error} loading={loading} onRetry={reload} /> : <Skeleton height={300} />}
  </>;
  if (order.status === 'draft' && canOrder) return <>
    <PurchaseOrderForm order={order} {...props} onSaved={show} />
    <Button mt="md" variant="subtle" color="red" onClick={() => setEnding({ opened: true, action: 'cancel' })}>Cancel this draft</Button>
    <EndDialog {...ending} order={order} onClose={() => setEnding(current => ({ ...current, opened: false }))} onEnded={show} />
  </>;

  const money = value => formatCurrency(value, workspace?.currency);
  const waiting = order.status === 'sent';
  const facts = [['Supplier', order.supplier || 'Deleted supplier'], ['Deliver to', order.warehouse], ['Expected', formatDay(order.expected_at)], ['Created by', order.created_by || 'Deleted user']];
  return <>
    <div className="page-intro">
      <div>{back}<Group gap="sm"><h2>{order.order_number}</h2><OrderStatus order={order} /></Group><p>{order.received} of {plural(order.ordered, 'unit')} received</p></div>
      {waiting && <Group gap="sm">
        {canOrder && <Button variant="default" onClick={() => setEnding({ opened: true, action: order.received ? 'close' : 'cancel' })}>{order.received ? 'Close order' : 'Cancel order'}</Button>}
        <Button onClick={() => setReceiving(true)}>Receive delivery</Button>
      </Group>}
    </div>
    <Stack>
      <Paper component="section" aria-label="Order details" withBorder p="lg">
        <SimpleGrid cols={{ base: 2, md: 4 }}>{facts.map(([label, value]) => <div key={label}><Text size="xs" c="dimmed">{label}</Text><Text fw={600}>{value}</Text></div>)}</SimpleGrid>
        {order.note && <div style={{ marginTop: 16 }}><Text size="xs" c="dimmed">Note</Text><Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{order.note}</Text></div>}
      </Paper>
      <Paper component="section" aria-label="Products" withBorder style={{ overflow: 'hidden' }}>
        <Title order={3} size="h5" p="md">Products</Title>
        <div className="table-scroll"><Table className="data-table" stickyHeader>
          <Table.Thead><Table.Tr>{['Product', 'SKU', 'Ordered', 'Received', 'Unit cost', 'VAT', 'Line total'].map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
          <Table.Tbody>{order.items.map(item => <Table.Tr key={item.id}>
            <Table.Td><span className="product-name">{item.name}</span></Table.Td><Table.Td className="sku">{item.sku}</Table.Td><Table.Td>{item.quantity_ordered}</Table.Td><Table.Td>{item.quantity_received}</Table.Td>
            <Table.Td>{money(item.unit_cost)}</Table.Td><Table.Td>{vatLabel(item)}</Table.Td><Table.Td>{money(item.line_total)}</Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table></div>
        <Group justify="flex-end" p="md"><Totals totals={orderVat(order, false)} money={money} /></Group>
      </Paper>
    </Stack>
    <Modal opened={receiving} onClose={() => setReceiving(false)} title="Receive delivery" size="lg">
      <ReceiveForm order={order} onClose={() => setReceiving(false)} onOutdated={reload} onReceived={saved => { setReceiving(false); show(saved); onDataChanged(); }} />
    </Modal>
    <EndDialog {...ending} order={order} onClose={() => setEnding(current => ({ ...current, opened: false }))} onEnded={show} />
  </>;
}

function ReceiveForm({ order, onClose, onReceived, onOutdated }) {
  const outstanding = order.items.map(item => ({ ...item, left: item.quantity_ordered - item.quantity_received })).filter(item => item.left > 0);
  const [arrived, setArrived] = useState(() => Object.fromEntries(outstanding.map(item => [item.id, item.left])));
  const total = outstanding.reduce((sum, item) => sum + Number(arrived[item.id] || 0), 0);
  const tooMany = outstanding.some(item => Number(arrived[item.id] || 0) > item.left);
  const { busy, error, onSubmit } = useSubmit(async () => {
    const items = outstanding.map(item => ({ itemId: item.id, quantity: Number(arrived[item.id] || 0), alreadyReceived: item.quantity_received }));
    let result;
    try { result = await request(`/api/purchase-orders/${order.id}/receive`, { method: 'POST', json: { items } }); }
    catch (failure) { onOutdated(); throw failure; } // Shows the latest quantities before another try.
    notifySuccess(`Added ${plural(total, 'unit')} to ${order.warehouse}.`);
    onReceived(result.order);
  });
  return <form onSubmit={onSubmit}><Stack>
    <Text size="sm">Enter what arrived. It will be added to stock in <strong>{order.warehouse}</strong>. Use 0 for anything that is still to come.</Text>
    {outstanding.map(item => <Group key={item.id} justify="space-between" wrap="nowrap">
      <div style={{ minWidth: 0 }}><Text size="sm" fw={700} truncate>{item.name}</Text><Text size="xs" c="dimmed">{item.left} still to come</Text></div>
      <NumberInput aria-label={`Quantity of ${item.name}`} w={150} style={{ flexShrink: 0 }} min={0} clampBehavior="none" allowDecimal={false} allowNegative={false} value={arrived[item.id] ?? ''} error={Number(arrived[item.id] || 0) > item.left && `Only ${item.left} to come`} onChange={value => setArrived(current => ({ ...current, [item.id]: value }))} />
    </Group>)}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={!total || tooMany}>Add {plural(total, 'unit')} to stock</Button></Group>
  </Stack></form>;
}

function EndDialog({ opened, action, order, onClose, onEnded }) {
  const { title, text, button, done } = endings[action];
  async function end() {
    const result = await request(`/api/purchase-orders/${order.id}/${action}`, { method: 'POST' });
    notifySuccess(`${order.order_number} ${done}.`);
    onClose(); onEnded(result.order);
  }
  return <ConfirmDialog opened={opened} title={title} button={button} color="red" keepLabel="Keep order" onClose={onClose} onConfirm={end}><Text size="sm">{text}</Text></ConfirmDialog>;
}
