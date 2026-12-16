import { Alert, Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { notifySuccess } from '../notify.jsx';
import { useSubmit } from '../useSubmit.js';

// Pass a warehouse to edit it, or leave it out to add one.
export default function WarehouseDialog({ opened, warehouse, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title={warehouse ? 'Edit warehouse' : 'Add warehouse'}>
    <WarehouseForm warehouse={warehouse} onClose={onClose} onSaved={onSaved} />
  </Modal>;
}

function WarehouseForm({ warehouse, onClose, onSaved }) {
  const { busy, error, onSubmit } = useSubmit(async form => {
    const values = formValues(form);
    await request(warehouse ? `/api/warehouses/${warehouse.id}` : '/api/warehouses', { method: warehouse ? 'PUT' : 'POST', json: values });
    notifySuccess(`${values.name.trim()} was ${warehouse ? 'updated' : 'added'}.`);
    onSaved();
  });
  return <form onSubmit={onSubmit}><Stack>
    <TextInput label="Name" name="name" required maxLength={100} defaultValue={warehouse?.name} data-autofocus />
    <TextInput label="Location" name="location" maxLength={180} defaultValue={warehouse?.location || ''} placeholder="Optional, e.g. a town or address" />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy}>{warehouse ? 'Save changes' : 'Add warehouse'}</Button>
    </Group>
  </Stack></form>;
}
