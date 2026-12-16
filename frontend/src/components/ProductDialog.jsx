import { useRef, useState } from 'react';
import { Alert, Button, Group, Modal, NativeSelect, NumberInput, SimpleGrid, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { notifyError, notifySuccess } from '../notify.jsx';
import { photoUrl, preparePhoto } from '../photo.js';
import { useSubmit } from '../useSubmit.js';
import ProductPhoto from './ProductPhoto.jsx';

// Pass a product to edit it, or leave it out to add one.
export default function ProductDialog({ opened, product, options, workspace, onClose, onSaved }) {
  return <Modal opened={opened} onClose={onClose} title={product ? 'Edit product' : 'Add product'}>
    <ProductForm product={product} options={options} workspace={workspace} onClose={onClose} onSaved={onSaved} />
  </Modal>;
}

function ProductForm({ product, options, workspace, onClose, onSaved }) {
  // undefined keeps the saved photo, null removes it.
  const [photo, setPhoto] = useState();
  const { busy, error, onSubmit } = useSubmit(async form => {
    const values = formValues(form);
    const { product: saved } = await request(product ? `/api/products/${product.id}` : '/api/products', { method: product ? 'PUT' : 'POST', json: values });
    const name = values.name.trim();
    try {
      if (photo) await request(`/api/products/${saved.id}/photo`, { method: 'PUT', file: photo.blob });
      else if (photo === null && product?.photo_updated_at) await request(`/api/products/${saved.id}/photo`, { method: 'DELETE' });
      notifySuccess(`${name} was ${product ? 'updated' : 'added'}.`);
    } catch (failure) { notifyError(`${name} was saved, but its photo was not changed. ${failure.message}`); }
    onSaved();
  });
  const noCategory = { value: '', label: product && !product.category_id ? 'Uncategorised' : 'Choose a category' };
  return <form onSubmit={onSubmit}><Stack>
    <TextInput label="Product name" name="name" required maxLength={160} defaultValue={product?.name} data-autofocus />
    <PhotoField src={photo === undefined ? photoUrl(product) : photo?.preview} onChange={setPhoto} />
    <SimpleGrid cols={{ base: 1, xs: 2 }}>
      <TextInput label="SKU" name="sku" required maxLength={60} placeholder="e.g. LAP-001" defaultValue={product?.sku} />
      {/* A scanner types the number and presses Enter, which should not save the form. */}
      <TextInput label="Barcode" name="barcode" inputMode="numeric" maxLength={20} placeholder="Scan or type it" defaultValue={product?.barcode || ''} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
      <NativeSelect label="Category" name="categoryId" required={!product || Boolean(product.category_id)} defaultValue={String(product?.category_id || '')} data={[noCategory, ...options.categories.map(({ id, name }) => ({ value: String(id), label: name }))]} />
      <NumberInput label={workspace?.vat_registered === false ? 'Unit price' : 'Price including VAT'} name="unitPrice" min={0} decimalScale={2} allowNegative={false} defaultValue={Number(product?.unit_price ?? 0)} />
      <NativeSelect label="VAT rate" name="vatCode" defaultValue={product?.vat_code || 'standard'} data={options.vatRates.map(({ code, label }) => ({ value: code, label }))} />
      <NumberInput label="Low stock threshold" name="reorderLevel" min={0} allowDecimal={false} allowNegative={false} defaultValue={product?.reorder_level ?? 5} />
    </SimpleGrid>
    <Textarea label="Description" name="description" autosize minRows={3} defaultValue={product?.description || ''} />
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end">
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button type="submit" loading={busy}>{product ? 'Save changes' : 'Save product'}</Button>
    </Group>
  </Stack></form>;
}

function PhotoField({ src, onChange }) {
  const fileInput = useRef(null);
  const [state, setState] = useState({ busy: false, error: '' });
  async function choose(event) {
    const input = event.currentTarget, file = input.files[0];
    if (!file) return;
    setState({ busy: true, error: '' });
    try { onChange(await preparePhoto(file)); setState({ busy: false, error: '' }); }
    catch (failure) { setState({ busy: false, error: failure.message }); }
    input.value = ''; // Lets the same file be chosen again.
  }
  return <Group wrap="nowrap" role="group" aria-label="Photo">
    <ProductPhoto src={src} size={84} />
    <div>
      <Group gap="xs">
        <Button variant="default" size="xs" loading={state.busy} onClick={() => fileInput.current.click()}>{src ? 'Change photo' : 'Add photo'}</Button>
        {src && <Button variant="subtle" color="red" size="xs" onClick={() => onChange(null)}>Remove photo</Button>}
      </Group>
      <Text size="xs" c={state.error ? 'red.9' : 'dimmed'} role={state.error ? 'alert' : undefined} mt={6}>{state.error || 'JPEG, PNG or WebP. Large photos are made smaller for you.'}</Text>
    </div>
    <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Photo file" onChange={choose} />
  </Group>;
}
