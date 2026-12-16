import { useState } from 'react';
import { Button, Checkbox, Group, Paper, SegmentedControl, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import { request } from '../api.js';
import { canManageProducts } from '../access.js';
import { formatCurrency } from '../format.js';
import { notifyError, notifySuccess } from '../notify.jsx';
import { useLoad } from '../useLoad.js';
import { useUnsavedWarning } from '../useUnsavedWarning.js';
import { LoadError } from '../components/DataTable.jsx';
import { openLayout, setHidden } from '../dashboard/layout.js';
import { widgets } from '../dashboard/widgets.jsx';
import WidgetGrid from '../dashboard/WidgetGrid.jsx';

const periods = [{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: '12 months' }];
const readLayouts = ({ layout, defaults }) => ({ layout: openLayout(layout), defaults: openLayout(defaults) });
const same = (a, b) => JSON.stringify(openLayout(a)) === JSON.stringify(openLayout(b));

export default function Dashboard({ user, workspace, dataVersion, onAddProduct, onNavigate }) {
  const [loads, setLoads] = useState(0);
  const [days, setDays] = useState('30');
  const [draft, setDraft] = useState(null); // The layout being edited, if any.
  const [saving, setSaving] = useState(false);
  const [{ data: totals, error, loading }] = useLoad(() => request('/api/dashboard'), [dataVersion, loads]);
  const [layouts, updateLayouts] = useLoad(() => request('/api/dashboard/layout').then(readLayouts), [loads]);
  const { layout, defaults } = layouts.data || {};
  const changed = Boolean(draft) && !same(draft, layout);
  useUnsavedWarning(changed);

  async function save() {
    setSaving(true);
    try {
      // Nothing is stored for the default, so a better one later reaches everyone using it.
      const saved = await request('/api/dashboard/layout', same(draft, defaults) ? { method: 'DELETE' } : { method: 'PUT', json: { layout: openLayout(draft) } });
      updateLayouts(() => readLayouts(saved));
      setDraft(null);
      notifySuccess('Your dashboard was saved.');
    } catch (failure) { notifyError(failure.message); }
    setSaving(false);
  }

  const failed = error || layouts.error;
  return <>
    <div className="page-intro">
      <div><p className="eyebrow">OVERVIEW</p><h2>Dashboard</h2><p>Your inventory at a glance — stock levels, value, and recent activity.</p></div>
      <Group>
        {layout && !draft && <Button variant="default" onClick={() => setDraft(layout)}>Customise</Button>}
        {canManageProducts(user) && <Button onClick={onAddProduct}>+ Add product</Button>}
      </Group>
    </div>
    {failed
      ? <LoadError title="The dashboard could not be loaded" error={failed} loading={loading || layouts.loading} onRetry={() => setLoads(count => count + 1)} />
      : <Stack gap="md">
          <SimpleGrid cols={{ base: 2, lg: 4 }} aria-busy={loading}>
            <Metric label="Total products" value={totals?.total_products} note="Across your catalogue" />
            <Metric label="Warehouses" value={totals?.warehouses} note="Active locations" />
            <Metric label="Inventory value" value={totals && formatCurrency(totals.stock_value, workspace?.currency)} note="Current stock on hand" />
            <Metric label="Low stock" value={totals?.low_stock} note="Products to restock, counted for each warehouse" />
          </SimpleGrid>
          {draft && <Customise layout={draft} changed={changed} saving={saving} isDefault={same(draft, defaults)} onChange={setDraft} onReset={() => setDraft(defaults)} onCancel={() => setDraft(null)} onSave={save} />}
          <Group gap="sm">
            <SegmentedControl size="sm" aria-label="Period for stock value and top movers" value={days} onChange={setDays} data={periods} />
            <Text size="sm" c="dimmed">for stock value and top movers</Text>
          </Group>
          {layout && <WidgetGrid layout={draft || layout} editing={Boolean(draft)} onChange={setDraft} content={{ user, days, dataVersion, currency: workspace?.currency, onNavigate }} />}
        </Stack>}
  </>;
}

function Metric({ label, value, note }) {
  return <Paper withBorder p={{ base: 'sm', xs: 'lg' }}>
    <Text size="sm" fw={600}>{label}</Text>
    {value === undefined || value === null ? <Skeleton height={28} width={90} my={8} /> : <Text fz={{ base: 20, xs: 28 }} fw={800} lh={1.5}>{value}</Text>}
    <Text size="xs" c="dimmed">{note}</Text>
  </Paper>;
}

function Customise({ layout, changed, saving, isDefault, onChange, onReset, onCancel, onSave }) {
  const shown = id => !layout.find(item => item.id === id).hidden;
  return <Paper component="section" aria-label="Customise your dashboard" withBorder p="lg" className="customise">
    <Title order={3} size="h5">Customise your dashboard</Title>
    <Text size="sm" c="dimmed" id="widget-keys" visibleFrom="sm">Drag a widget by its ⠿ handle, or pull its bottom corner to resize it. With a keyboard, focus the handle and use the arrow keys to move, or Shift and the arrow keys to resize.</Text>
    <Text size="sm" c="dimmed" hiddenFrom="sm">Choose which widgets to show. Use a wider screen to move or resize them.</Text>
    <Group my="md" gap="lg" role="group" aria-label="Widgets to show">
      {Object.entries(widgets).map(([id, { title }]) => <Checkbox key={id} label={title} checked={shown(id)} onChange={event => onChange(setHidden(layout, id, !event.currentTarget.checked))} />)}
    </Group>
    <Group gap="sm">
      <Button onClick={onSave} loading={saving} disabled={!changed}>Save layout</Button>
      <Button variant="default" onClick={onCancel} disabled={saving}>Cancel</Button>
      <Button variant="subtle" onClick={onReset} disabled={saving || isDefault}>Reset to default</Button>
    </Group>
  </Paper>;
}
