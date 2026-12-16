import { useState } from 'react';
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout';
import { ActionIcon, Group, Paper, Skeleton, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { request } from '../api.js';
import { useLoad } from '../useLoad.js';
import { LoadError } from '../components/DataTable.jsx';
import { COLUMNS, fromGrid, inReadingOrder, nudge, setHidden, toGrid } from './layout.js';
import { widgets } from './widgets.jsx';

const GAP = 16, ROW = 32;
const grid = { cols: COLUMNS, rowHeight: ROW, margin: [GAP, GAP], containerPadding: [0, 0] };
const NARROW = 700; // Below this width the widgets are one column, in order.

// `onChange` receives a new layout while editing. `content` goes to every widget.
export default function WidgetGrid({ layout, editing, onChange, content }) {
  const { width, mounted, containerRef } = useContainerWidth({ measureBeforeMount: true });
  const [announcement, setAnnouncement] = useState('');
  const visible = layout.filter(item => !item.hidden);
  const narrow = width < NARROW;

  function onKey(event, id) {
    if (!event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const next = nudge(layout, id, event.key, event.shiftKey), item = next.find(other => other.id === id);
    if (next !== layout) onChange(next);
    setAnnouncement(next === layout ? `${widgets[id].title} cannot go further that way.` : `${widgets[id].title}: column ${item.x + 1}, row ${item.y + 1}, ${item.w} wide, ${item.h} high.`);
  }
  const widget = ({ id }) => <Widget id={id} {...content} editing={editing} movable={editing && !narrow} onKey={event => onKey(event, id)} onHide={() => onChange(setHidden(layout, id, true))} />;
  const onPlaced = placed => onChange(fromGrid(layout, placed));

  return <div ref={containerRef}>
    <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
    {!visible.length && <Paper withBorder p="xl"><Text c="dimmed" ta="center">Every widget is hidden. {editing ? 'Tick the ones you want above.' : 'Choose Customise to bring some back.'}</Text></Paper>}
    {mounted && narrow && <div className="widget-stack">{inReadingOrder(visible).map(item => <div key={item.id}>{widget(item)}</div>)}</div>}
    {mounted && !narrow && visible.length > 0 && <ReactGridLayout
      className={editing ? 'editing' : ''} width={width} layout={toGrid(layout)} gridConfig={grid}
      dragConfig={{ enabled: editing, handle: '.widget-handle' }} resizeConfig={{ enabled: editing, handles: ['se'] }}
      onDragStop={onPlaced} onResizeStop={onPlaced}
    >{visible.map(item => <div key={item.id}>{widget(item)}</div>)}</ReactGridLayout>}
  </div>;
}

function Widget({ id, user, days, dataVersion, currency, onNavigate, editing, movable, onKey, onHide }) {
  const { title, note, period, Content } = widgets[id];
  const [tries, setTries] = useState(0);
  const [{ data, error, loading }] = useLoad(() => request(`/api/dashboard/${id}${period ? `?days=${days}` : ''}`), [dataVersion, tries, period && days]);
  return <Paper component="section" aria-label={title} withBorder className="widget" aria-busy={loading}>
    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" mb="md">
      <div><Title order={3} size="h5">{title}</Title><Text size="sm" c="dimmed">{note}</Text></div>
      {editing && <Group gap={4} wrap="nowrap">
        {movable && <button type="button" className="widget-handle" title="Drag to move" aria-label={`Move ${title}`} aria-describedby="widget-keys" onKeyDown={onKey}>⠿</button>}
        <ActionIcon variant="subtle" color="gray" title="Hide" aria-label={`Hide ${title}`} onClick={onHide}>✕</ActionIcon>
      </Group>}
    </Group>
    {/* Nothing inside reacts while widgets are being moved. */}
    <div className="widget-body" inert={editing} data-reloading={loading && data ? true : undefined}>
      {error ? <LoadError title="This could not be loaded" error={error} loading={loading} onRetry={() => setTries(count => count + 1)} />
        : data ? <Content data={data} user={user} currency={currency} onNavigate={onNavigate} />
        : <Stack gap="sm">{[1, 2, 3].map(key => <Skeleton key={key} height={16} />)}</Stack>}
    </div>
  </Paper>;
}
