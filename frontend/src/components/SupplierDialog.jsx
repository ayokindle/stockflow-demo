import { Alert, Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { notifySuccess } from '../notify.jsx';
import { useSubmit } from '../useSubmit.js';

// Pass a supplier to edit it, or leave it out to add one.
export default function SupplierDialog({ opened, supplier, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title={supplier ? 'Edit supplier' : 'Add supplier'}>
    <SupplierForm supplier={supplier} onClose={onClose} onSaved={onSaved} />
  </Modal>;
}

function SupplierForm({ supplier, onClose, onSaved }) {
  const { busy, error, onSubmit } = useSubmit(async form => {
    const result = await request(supplier ? `/api/suppliers/${supplier.id}` : '/api/suppliers', { method: supplier ? 'PUT' : 'POST', json: formValues(form) });
    notifySuccess(`${result.supplier.name} was ${supplier ? 'updated' : 'added'}.`);
    onSaved(result.supplier);
  });
  return <form onSubmit={onSubmit}><Stack>
    <TextInput label="Supplier name" name="name" required maxLength={150} defaultValue={supplier?.name} data-autofocus />
    <TextInput label="Contact name" name="contactName" maxLength={120} defaultValue={supplier?.contact_name || ''} />
    <TextInput label="Email" name="email" type="email" maxLength={150} defaultValue={supplier?.email || ''} />
    <TextInput label="Phone" name="phone" type="tel" maxLength={40} defaultValue={supplier?.phone || ''} />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy}>{supplier ? 'Save changes' : 'Add supplier'}</Button>
    </Group>
  </Stack></form>;
}
