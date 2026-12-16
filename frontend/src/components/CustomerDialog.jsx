import { Alert, Button, Group, Modal, Stack, Textarea, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { notifySuccess } from '../notify.jsx';
import { useSubmit } from '../useSubmit.js';

// Pass a customer to edit it, or leave it out to add one.
export default function CustomerDialog({ opened, customer, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title={customer ? 'Edit customer' : 'Add customer'}>
    <CustomerForm customer={customer} onClose={onClose} onSaved={onSaved} />
  </Modal>;
}

function CustomerForm({ customer, onClose, onSaved }) {
  const { busy, error, onSubmit } = useSubmit(async form => {
    const result = await request(customer ? `/api/customers/${customer.id}` : '/api/customers', { method: customer ? 'PUT' : 'POST', json: formValues(form) });
    notifySuccess(`${result.customer.full_name} was ${customer ? 'updated' : 'added'}.`);
    onSaved(result.customer);
  });
  return <form onSubmit={onSubmit}><Stack>
    <TextInput label="Customer name" name="fullName" required maxLength={120} defaultValue={customer?.full_name} data-autofocus />
    <TextInput label="Email" name="email" type="email" maxLength={150} defaultValue={customer?.email || ''} />
    <TextInput label="Phone" name="phone" type="tel" maxLength={40} defaultValue={customer?.phone || ''} />
    <Textarea label="Address" name="address" autosize minRows={2} maxLength={500} defaultValue={customer?.address || ''} />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy}>{customer ? 'Save changes' : 'Add customer'}</Button>
    </Group>
  </Stack></form>;
}
