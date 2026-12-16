import { useState } from 'react';
import { Badge, Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput } from '@mantine/core';
import { request } from '../api.js';
import { useLoad } from '../useLoad.js';
import { LoadError, PlainHeader, SkeletonRows } from '../components/DataTable.jsx';
import UserDialog from '../components/UserDialog.jsx';

const isWaiting = user => user.is_active && user.role === 'staff' && !user.warehouse_ids.length;
const views = {
  all: { label: 'All users', test: () => true },
  waiting: { label: 'Awaiting access', test: isWaiting },
  inactive: { label: 'Inactive', test: user => !user.is_active }
};

// Administrators manage everyone. Managers see the staff of their own warehouses.
export default function Users({ user: viewer }) {
  const isAdmin = viewer.role === 'admin';
  const shownViews = Object.entries(views).filter(([key]) => isAdmin || key !== 'waiting');
  const columns = ['User', 'Role', 'Account', 'Warehouse access', ...(isAdmin ? ['Action'] : [])];
  const [loads, setLoads] = useState(0);
  const [{ data, error, loading }, setData] = useLoad(() => request('/api/users'), [loads]);
  const [search, setSearch] = useState('');
  const [view, setView] = useState('all');
  const [dialog, setDialog] = useState({ opened: false, user: null });
  const closeDialog = () => setDialog(current => ({ ...current, opened: false }));
  const users = data?.users || [];
  const term = search.trim().toLowerCase();
  const filtered = users.filter(user => views[view].test(user) && `${user.full_name} ${user.email}`.toLowerCase().includes(term));

  function showSaved(saved) {
    setData(current => ({ ...current, users: current.users.map(user => user.id === saved.id ? saved : user) }));
    closeDialog();
  }
  return <>
    <div className="page-intro"><div><p className="eyebrow">{isAdmin ? 'ADMINISTRATION' : 'YOUR TEAM'}</p><h2>{isAdmin ? 'Users' : 'Staff'}</h2><p>{isAdmin ? 'Manage team roles and account access.' : 'The staff in your warehouses. Only an administrator can change their access.'}</p></div></div>
    {error
      ? <LoadError title={isAdmin ? 'Users could not be loaded' : 'Staff could not be loaded'} error={error} loading={loading} onRetry={() => setLoads(count => count + 1)} />
      : <Paper component="section" aria-label={isAdmin ? 'User accounts' : 'Staff accounts'} withBorder style={{ overflow: 'hidden' }}>
          <Group justify="space-between" align="flex-end" p="md">
            <Text size="sm" c="dimmed" role="status">{data ? `${filtered.length} of ${users.length} ${isAdmin ? 'users' : 'staff'}` : 'Loading…'}</Text>
            <Group align="flex-end">
              <TextInput size="xs" type="search" label="Search" placeholder="Name or email" value={search} onChange={event => setSearch(event.currentTarget.value)} />
              <NativeSelect size="xs" label="Show" value={view} data={shownViews.map(([value, { label, test }]) => ({ value, label: `${value === 'all' && !isAdmin ? 'All staff' : label} (${users.filter(test).length})` }))} onChange={event => setView(event.currentTarget.value)} />
            </Group>
          </Group>
          <div className="table-scroll" aria-busy={loading}><Table className="data-table" stickyHeader highlightOnHover>
            <Table.Thead><Table.Tr>{columns.map(label => <PlainHeader key={label}>{label}</PlainHeader>)}</Table.Tr></Table.Thead>
            <Table.Tbody>
              {!data && <SkeletonRows columns={columns.length} rows={5} />}
              {filtered.map(user => <UserRow key={user.id} user={user} warehouses={data.warehouses} isSelf={user.id === data.currentUserId} onEdit={isAdmin ? () => setDialog({ opened: true, user }) : null} />)}
              {data && !filtered.length && <Table.Tr><Table.Td colSpan={columns.length}><Stack align="center" gap="xs" py="xl">
                <Text fw={600}>{users.length ? 'No one matches' : 'No staff in your warehouses yet'}</Text>
                {users.length > 0 && <Button variant="light" size="xs" onClick={() => { setSearch(''); setView('all'); }}>Show everyone</Button>}
              </Stack></Table.Td></Table.Tr>}
            </Table.Tbody>
          </Table></div>
        </Paper>}
    <UserDialog {...dialog} warehouses={data?.warehouses || []} onClose={closeDialog} onSaved={showSaved} />
  </>;
}

function UserRow({ user, warehouses, isSelf, onEdit }) {
  const names = warehouses.filter(warehouse => user.warehouse_ids.includes(warehouse.id)).map(warehouse => warehouse.name);
  const tag = (color, label) => <Badge miw="max-content" variant="light" color={color} tt="none">{label}</Badge>;
  return <Table.Tr>
    <Table.Td><Group gap="xs" wrap="nowrap"><span className="product-name">{user.full_name}</span>{isSelf && tag('blue', 'You')}</Group><span className="sku">{user.email}</span></Table.Td>
    <Table.Td tt="capitalize">{user.role}</Table.Td>
    <Table.Td><Group gap={6} wrap="nowrap">{user.is_active ? tag('green', 'Active') : tag('red', 'Inactive')}{!user.email_verified && tag('orange', 'Email not verified')}</Group></Table.Td>
    <Table.Td style={{ whiteSpace: 'normal', minWidth: 160 }}>{user.role === 'admin' ? 'All warehouses' : names.length ? names.join(', ') : isWaiting(user) ? tag('orange', 'Awaiting access') : 'None'}</Table.Td>
    {onEdit && <Table.Td>{isSelf
      ? <Text size="xs" c="dimmed">You can’t change your own access</Text>
      : <Button variant="light" size="compact-xs" aria-label={`Edit ${user.full_name}`} onClick={onEdit}>Edit</Button>}</Table.Td>}
  </Table.Tr>;
}
