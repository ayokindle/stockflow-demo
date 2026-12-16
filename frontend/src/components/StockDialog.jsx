import { Alert, Button, Group, Modal, NativeSelect, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { plural } from '../format.js';
import { notifySuccess } from '../notify.jsx';
import { useSubmit } from '../useSubmit.js';

export default function StockDialog({ opened, product, warehouses, defaultWarehouse, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title="Add stock">
    {product && <StockForm product={product} warehouses={warehouses} defaultWarehouse={defaultWarehouse} onClose={onClose} onSaved={onSaved} />}
  </Modal>;
}

function StockForm({ product, warehouses, defaultWarehouse, onClose, onSaved }) {
  const { busy, error, onSubmit } = useSubmit(async form => {
    const { warehouseId, quantity, note } = formValues(form);
    if (!Number.isInteger(Number(quantity)) || Number(quantity) < 1) throw new Error('Enter a positive whole quantity.');
    await request(`/api/products/${product.id}/movements`, {
      method: 'POST',
      json: { warehouseId: Number(warehouseId), movementType: 'stock_in', quantity: Number(quantity), note: note.trim() || 'Quick stock update' }
    });
    const warehouse = warehouses.find(item => String(item.id) === warehouseId);
    notifySuccess(`Added ${plural(Number(quantity), 'unit')} of ${product.name} to ${warehouse.name}.`);
    onSaved();
  });
  return <form onSubmit={onSubmit}><Stack>
    <Text fw={700}>{product.name}</Text>
    <NativeSelect label="Warehouse" name="warehouseId" required defaultValue={defaultWarehouse || undefined} data={warehouses.map(({ id, name }) => ({ value: String(id), label: name }))} />
    <NumberInput label="Quantity to add" name="quantity" required min={1} allowDecimal={false} allowNegative={false} defaultValue={1} data-autofocus />
    <TextInput label="Note" name="note" maxLength={255} placeholder="Optional note" />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy}>Add stock</Button>
    </Group>
  </Stack></form>;
}
