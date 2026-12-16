import { useState } from 'react';
import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Stack, Switch, Text } from '@mantine/core';
import { request } from '../api.js';
import { notifySuccess } from '../notify.jsx';
import { useSubmit } from '../useSubmit.js';

export default function UserDialog({ opened, user, warehouses, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title="Edit user">
    {user && <UserForm user={user} warehouses={warehouses.filter(warehouse => !warehouse.is_admin_only)} onClose={onClose} onSaved={onSaved} />}
  </Modal>;
}

const sameItems = (a, b) => a.length === b.length && a.every(item => b.includes(item));

function UserForm({ user, warehouses, onClose, onSaved }) {
  const [role, setRole] = useState(user.role);
  const [isActive, setIsActive] = useState(user.is_active);
  const [chosen, setChosen] = useState(user.warehouse_ids.map(String));
  // The server's rules: administrators have no list, and active staff have exactly one.
  const assigned = role === 'admin' ? [] : chosen;
  const accessChanged = role !== user.role || !sameItems(assigned.map(Number), user.warehouse_ids);
  const changed = accessChanged || isActive !== user.is_active;

  function changeRole(next) {
    setRole(next);
    if (next === 'staff' && chosen.length > 1) setChosen([]);
  }
  const { busy, error, onSubmit } = useSubmit(async () => {
    const result = await request(`/api/users/${user.id}`, { method: 'PATCH', json: { role, isActive, warehouseIds: assigned.map(Number) } });
    notifySuccess(`${user.full_name} was updated.`);
    onSaved(result.user);
  });
  return <form onSubmit={onSubmit}><Stack>
    <div><Text fw={700}>{user.full_name}</Text><Text size="sm" c="dimmed">{user.email}</Text></div>
    <NativeSelect label="Role" value={role} data={[{ value: 'admin', label: 'Admin' }, { value: 'manager', label: 'Manager' }, { value: 'staff', label: 'Staff' }]} onChange={event => changeRole(event.currentTarget.value)} data-autofocus />
    {role === 'admin' && <Text size="sm" c="dimmed">Admins can use every warehouse, so there is nothing to choose.</Text>}
    {role === 'staff' && <NativeSelect
      label="Warehouse" description={isActive ? 'Staff work in exactly one warehouse' : 'Optional while the account is inactive'} required={isActive} value={chosen[0] || ''}
      data={[{ value: '', label: 'Choose a warehouse' }, ...warehouses.map(({ id, name }) => ({ value: String(id), label: name }))]}
      onChange={event => setChosen(event.currentTarget.value ? [event.currentTarget.value] : [])}
    />}
    {role === 'manager' && <Checkbox.Group label="Warehouses" description="Managers can have several" value={chosen} onChange={setChosen}>
      <Stack gap="xs" mt="xs">{warehouses.map(({ id, name }) => <Checkbox key={id} value={String(id)} label={name} />)}</Stack>
    </Checkbox.Group>}
    <Switch label="Account is active" checked={isActive} onChange={event => setIsActive(event.currentTarget.checked)} />
    {role === 'admin' && user.role !== 'admin' && <Alert color="yellow" title="This gives full control">{user.full_name} will be able to manage all stock, users and settings.</Alert>}
    {!isActive && user.is_active && <Alert color="yellow" title="This blocks their account">{user.full_name} won’t be able to log in until you make the account active again.</Alert>}
    {changed && <Text size="sm" c="dimmed" role="status">Saving signs them out{accessChanged && isActive ? ' and emails them about the change' : ''}.</Text>}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy} disabled={!changed}>Save changes</Button>
    </Group>
  </Stack></form>;
}
