import { useState } from 'react';
import { Alert, Button, Group, NativeSelect, Paper, SimpleGrid, Skeleton, Stack, Switch, Text, Textarea, TextInput, Title } from '@mantine/core';
import { request } from '../api.js';
import { notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { useSubmit } from '../useSubmit.js';
import { useUnsavedWarning } from '../useUnsavedWarning.js';
import { LoadError } from '../components/DataTable.jsx';

export default function Settings({ onWorkspaceSaved }) {
  const [loads, setLoads] = useState(0);
  const [{ data, error, loading }] = useLoad(() => request('/api/workspace'), [loads]);
  return <>
    <div className="page-intro"><div><p className="eyebrow">ADMIN</p><h2>Settings</h2><p>Manage your workspace configuration.</p></div></div>
    {error && <LoadError title="Settings could not be loaded" error={error} loading={loading} onRetry={() => setLoads(count => count + 1)} />}
    {!data && !error && <Stack maw={700}><Skeleton height={300} /><Skeleton height={150} /></Stack>}
    {data && <SettingsForm workspace={data.workspace || {}} onSaved={onWorkspaceSaved} />}
  </>;
}

const toForm = workspace => ({
  companyName: workspace.company_name || '', phone: workspace.phone || '', address: workspace.address || '',
  vatNumber: workspace.vat_number || '', currency: workspace.currency || 'GBP', vatRegistered: workspace.vat_registered !== false
});

function SettingsForm({ workspace, onSaved }) {
  const [saved, setSaved] = useState(() => toForm(workspace));
  const [values, setValues] = useState(saved);
  const changed = Object.keys(saved).some(key => values[key] !== saved[key]);
  const set = (key, value) => setValues(current => ({ ...current, [key]: value }));
  const field = key => ({ value: values[key], onChange: event => set(key, event.currentTarget.value) });
  const { busy, error, onSubmit } = useSubmit(async () => {
    const result = await request('/api/workspace', { method: 'PUT', json: values });
    setSaved(toForm(result.workspace)); setValues(toForm(result.workspace));
    onSaved(result.workspace); notifySuccess('Settings saved.');
  });
  useUnsavedWarning(changed);

  return <form onSubmit={onSubmit}><Stack maw={700}>
    <Paper withBorder p="lg"><Stack>
      <div><Title order={3} size="h5">Company information</Title><Text size="sm" c="dimmed">Your business details used on invoices and receipts.</Text></div>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <TextInput label="Company name" required maxLength={150} {...field('companyName')} />
        <TextInput label="Phone" type="tel" maxLength={40} {...field('phone')} />
      </SimpleGrid>
      <Textarea label="Address" autosize minRows={3} {...field('address')} />
      <SimpleGrid cols={{ base: 1, xs: 2 }}><TextInput label="VAT number" maxLength={40} {...field('vatNumber')} /></SimpleGrid>
    </Stack></Paper>
    <Paper withBorder p="lg"><Stack>
      <div><Title order={3} size="h5">Currency &amp; VAT</Title><Text size="sm" c="dimmed">Controls how prices and totals are displayed across the system.</Text></div>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <NativeSelect
          label="Currency" description="Changes the symbol only. Prices are not converted." {...field('currency')}
          data={[{ value: 'GBP', label: 'GBP — British Pound' }, { value: 'USD', label: 'USD — US Dollar' }, { value: 'EUR', label: 'EUR — Euro' }, { value: 'NGN', label: 'NGN — Nigerian Naira' }]}
        />
      </SimpleGrid>
      <Switch label="VAT registered" description="Your selling prices include VAT, at the rate set on each product. Turn this off if the business is not registered for VAT, and sales will show none." checked={values.vatRegistered} onChange={event => set('vatRegistered', event.currentTarget.checked)} />
    </Stack></Paper>
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group>
      <Button type="submit" loading={busy} disabled={!changed}>Save settings</Button>
      {changed && <>
        <Button variant="default" disabled={busy} onClick={() => setValues(saved)}>Discard changes</Button>
        <Text size="sm" c="dimmed" role="status">You have unsaved changes.</Text>
      </>}
    </Group>
  </Stack></form>;
}
