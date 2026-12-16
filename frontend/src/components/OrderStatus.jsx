import { Badge, Group } from '@mantine/core';

// The server keeps a part-received order as "sent", so this works out the rest.
export function orderState({ status, ordered, received }) {
  if (status === 'draft') return 'draft';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'received') return received < ordered ? 'closed' : 'received';
  return received > 0 ? 'partial' : 'ordered';
}
export const orderStates = {
  draft: { label: 'Draft', color: 'gray' }, ordered: { label: 'Ordered', color: 'blue' }, partial: { label: 'Part received', color: 'orange' },
  received: { label: 'Received', color: 'green' }, closed: { label: 'Closed short', color: 'grape' }, cancelled: { label: 'Cancelled', color: 'red' }
};
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, in local time.
const isOverdue = order => order.status === 'sent' && order.expected_at && order.expected_at < today();
export const formatDay = day => day ? new Date(`${day}T00:00:00`).toLocaleDateString() : '—';

export default function OrderStatus({ order }) {
  const { label, color } = orderStates[orderState(order)];
  return <Group gap={6} wrap="nowrap">
    <Badge miw="max-content" variant="light" color={color} tt="none">{label}</Badge>
    {isOverdue(order) && <Badge miw="max-content" variant="light" color="red" tt="none">Overdue</Badge>}
  </Group>;
}
