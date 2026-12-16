import { Badge } from '@mantine/core';

export const saleStatuses = {
  pending: { label: 'Draft', color: 'gray' }, confirmed: { label: 'Confirmed', color: 'blue' },
  fulfilled: { label: 'Fulfilled', color: 'green' }, cancelled: { label: 'Cancelled', color: 'red' }
};
export const SaleStatus = ({ status }) => <Badge miw="max-content" variant="light" color={saleStatuses[status].color} tt="none">{saleStatuses[status].label}</Badge>;
export const WALK_IN = 'Walk-in customer';
export const paymentChoices = [{ value: '', label: 'Not recorded' }, { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'transfer', label: 'Bank transfer' }, { value: 'other', label: 'Other' }];
