import { useState } from 'react';
import { Alert, Badge, Button, Group, NativeSelect, Pagination, Skeleton, Table, Text } from '@mantine/core';
import { availableOf, stockStatus } from '../format.js';

// Table parts shared by the list pages.

export function SortButton({ field, label, sort, onSort }) {
  const direction = sort.field === field ? ` sort-${sort.dir}` : '';
  // Sorting the same column again reverses it.
  const next = { field, dir: sort.field === field && sort.dir === 'asc' ? 'desc' : 'asc' };
  return <button type="button" className={`sortable${direction}`} onClick={() => onSort(next)}>{label}</button>;
}
export function SortHeaders({ columns, sort, onSort }) {
  return columns.map(([field, label]) => <Table.Th key={field} aria-sort={sort.field !== field ? 'none' : sort.dir === 'asc' ? 'ascending' : 'descending'}>
    <SortButton field={field} label={label} sort={sort} onSort={onSort} />
  </Table.Th>);
}
export const PlainHeader = ({ children }) => <Table.Th><span className="th-plain">{children}</span></Table.Th>;

const badgeColours = { good: 'green', low: 'orange', out: 'red' };
export function StockBadge({ product }) {
  const { level, label } = stockStatus(product);
  return <Badge miw="max-content" variant="light" color={badgeColours[level]} tt="none">{label}</Badge>;
}

// What is on hand, and how much of it confirmed sales have reserved.
export function StockAmount({ product }) {
  return <>{product.stock}{product.reserved > 0 && <Text size="xs" c="dimmed">{product.reserved} reserved<br />{availableOf(product)} available</Text>}</>;
}

export function SkeletonRows({ columns, rows = 8 }) {
  return Array.from({ length: rows }, (_, row) => <Table.Tr key={row}>
    {Array.from({ length: columns }, (_, cell) => <Table.Td key={cell}><Skeleton height={12} /></Table.Td>)}
  </Table.Tr>);
}

export function LoadError({ title, error, loading, onRetry, ...props }) {
  return <Alert color="red" title={title} role="alert" {...props}>
    <Text size="sm" mb="sm">{error}</Text>
    <Button size="xs" color="red" variant="light" loading={loading} onClick={onRetry}>Try again</Button>
  </Alert>;
}

let lastPageSize = 25; // Kept while moving between pages.
export function usePaging(items) {
  const [wantedPage, setPage] = useState(1);
  const [size, setSize] = useState(lastPageSize);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(wantedPage, pages);
  const start = (page - 1) * size;
  return {
    visible: items.slice(start, start + size), start, total: items.length, page, pages, size, setPage,
    setSize(next) { lastPageSize = next; setSize(next); setPage(1); }
  };
}
export function PagingFooter({ paging }) {
  const { visible, start, total, page, pages, size, setPage, setSize } = paging;
  if (!total) return null;
  return <Group justify="space-between" p="sm" className="table-footer">
    <Group gap="xs">
      <Text size="xs" c="dimmed">Showing {start + 1}–{start + visible.length} of {total}</Text>
      <NativeSelect size="xs" aria-label="Rows per page" value={size} data={[25, 50, 100].map(count => ({ value: String(count), label: `${count} per page` }))} onChange={event => setSize(Number(event.currentTarget.value))} />
    </Group>
    {pages > 1 && <Pagination size="sm" total={pages} value={page} onChange={setPage} getControlProps={control => ({ 'aria-label': `${control[0].toUpperCase()}${control.slice(1)} page` })} getItemProps={number => ({ 'aria-label': `Page ${number}` })} />}
  </Group>;
}
