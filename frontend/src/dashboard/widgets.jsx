import { useState } from 'react';
import { Button, Group, NativeSelect, SegmentedControl, Table, Text, Timeline, Tooltip as Hint } from '@mantine/core';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { canOrderStock } from '../access.js';
import { formatCurrency, formatMovement, plural } from '../format.js';

// Every widget: its title, what it loads, and how it shows that. The server's
// dashboard-layout.cjs has the same ids. `period` widgets follow the page's period.
export const widgets = {
  'stock-value': { title: 'Stock value over time', note: 'Stock on hand each day, at today’s prices', period: true, Content: StockValue },
  'stock-by-category': { title: 'Stock by category', note: 'Units on hand', Content: StockByCategory },
  'stock-by-warehouse': { title: 'Stock by warehouse', note: 'Units on hand', Content: StockByWarehouse },
  'low-stock': { title: 'Low stock items', note: 'At or below the reorder level in a warehouse', Content: LowStock },
  activity: { title: 'Recent activity', note: 'Latest changes to stock', Content: Activity },
  'top-movers': { title: 'Top movers', note: 'Most units sold or taken out', period: true, Content: TopMovers }
};

const Empty = ({ children }) => <Text size="sm" c="dimmed">{children}</Text>;
const number = new Intl.NumberFormat('en-GB');
const axisText = { fontSize: 12, fill: '#6b6972' };
const readDay = day => new Date(`${day}T00:00`);
const shortDay = day => readDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const longDay = day => readDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// The box shown while pointing at a chart.
function ChartHint({ active, payload, describe }) {
  if (!active || !payload?.length) return null;
  const [title, ...lines] = describe(payload[0].payload);
  return <div className="chart-hint"><strong>{title}</strong>{lines.map(line => <span key={line}>{line}</span>)}</div>;
}

function StockValue({ data: { points }, currency }) {
  const [view, setView] = useState('chart');
  const money = value => formatCurrency(value, currency);
  const compact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP', notation: 'compact', maximumFractionDigits: 1 });
  const first = points[0], last = points.at(-1), change = last.value - first.value;
  return <>
    <Group justify="space-between" mb="sm" wrap="nowrap">
      <div><Text fz="lg" fw={800} lh={1.2}>{money(last.value)}</Text><Text size="xs" c="dimmed">{Math.abs(change) < 0.005 ? 'No change' : `${change > 0 ? 'Up' : 'Down'} ${money(Math.abs(change))}`} since {longDay(first.day)}</Text></div>
      <SegmentedControl size="xs" aria-label="Show stock value as" value={view} onChange={setView} data={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
    </Group>
    {view === 'chart'
      ? <div className="chart"><ResponsiveContainer>
          <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#ebe9e7" />
            <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={48} tick={axisText} tickLine={false} axisLine={{ stroke: '#d8d5d2' }} />
            <YAxis tickFormatter={value => compact.format(value)} tick={axisText} tickLine={false} axisLine={false} width={58} domain={[0, 'auto']} tickCount={4} />
            <Tooltip content={<ChartHint describe={point => [money(point.value), longDay(point.day)]} />} cursor={{ stroke: '#8d8a93' }} />
            <Area dataKey="value" type="stepAfter" stroke="#f56218" strokeWidth={2} fill="#f56218" fillOpacity={0.12} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer></div>
      : <div className="widget-scroll" tabIndex={0} role="region" aria-label="Stock value by day"><Table stickyHeader>
          <Table.Thead><Table.Tr><Table.Th>Day</Table.Th><Table.Th ta="right">Stock value</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>{[...points].reverse().map(point => <Table.Tr key={point.day}><Table.Td>{longDay(point.day)}</Table.Td><Table.Td ta="right">{money(point.value)}</Table.Td></Table.Tr>)}</Table.Tbody>
        </Table></div>}
  </>;
}

// Checked for colour blindness in this order. The legend gives every value, so
// nothing depends on telling the colours apart.
const categoryColours = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
const OTHER_COLOUR = '#a5a2aa';
function StockByCategory({ data: { total, categories, other } }) {
  if (!total) return <Empty>No stock to show yet.</Empty>;
  // Colours go by category, not by size, so a change in the order does not swap them.
  const ids = categories.map(category => category.id ?? Infinity).sort((a, b) => a - b);
  const slices = categories.map(category => ({ ...category, fill: categoryColours[ids.indexOf(category.id ?? Infinity)] }));
  if (other) slices.push({ name: `Other (${other.count === 1 ? '1 category' : `${other.count} categories`})`, units: other.units, fill: OTHER_COLOUR });
  const share = units => units / total < 0.01 ? '<1%' : `${Math.round(units / total * 100)}%`;
  return <div className="donut">
    <div className="donut-chart">
      <ResponsiveContainer>
        <PieChart>
          <Pie data={slices} dataKey="units" nameKey="name" innerRadius="66%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} isAnimationActive={false} />
          <Tooltip content={<ChartHint describe={slice => [slice.name, `${plural(slice.units, 'unit')} (${share(slice.units)})`]} />} />
        </PieChart>
      </ResponsiveContainer>
      <div className="donut-total"><strong>{number.format(total)}</strong><span>units</span></div>
    </div>
    <ul className="legend">{slices.map(slice => <li key={slice.name}>
      <span className="key" style={{ background: slice.fill }} aria-hidden="true" /><span className="legend-name">{slice.name}</span>
      <strong>{number.format(slice.units)}</strong><span className="legend-share">{share(slice.units)}</span>
    </li>)}</ul>
  </div>;
}

// Kept on one line: a chart breaks labels at ordinary spaces.
const shorten = name => (name.length > 18 ? `${name.slice(0, 17).trim()}…` : name).replaceAll(' ', '\u00a0');
function StockByWarehouse({ data: { warehouses }, currency }) {
  if (!warehouses.length) return <Empty>No warehouses to show yet.</Empty>;
  return <div className="widget-scroll"><div className="chart" style={{ minHeight: warehouses.length * 38 }}><ResponsiveContainer>
    <BarChart data={warehouses} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }}>
      <XAxis type="number" hide domain={[0, 'dataMax']} />
      <YAxis type="category" dataKey="name" width={140} interval={0} tickFormatter={shorten} tick={{ ...axisText, fontSize: 13, fill: '#25242a' }} tickLine={false} axisLine={{ stroke: '#d8d5d2' }} />
      <Tooltip cursor={{ fill: '#f7f7f8' }} content={<ChartHint describe={item => [item.name, plural(item.units, 'unit'), `Worth ${formatCurrency(item.value, currency)}`]} />} />
      <Bar dataKey="units" fill="#f56218" maxBarSize={22} radius={[0, 4, 4, 0]} isAnimationActive={false}>
        <LabelList dataKey="units" position="right" formatter={units => number.format(units)} style={{ fontSize: 13, fontWeight: 700, fill: '#25242a' }} />
      </Bar>
    </BarChart>
  </ResponsiveContainer></div></div>;
}

const NOT_STOCKED = 'Not stocked yet'; // Has never been in any warehouse.
const SHOWN = 20;
function LowStock({ data: { total, warehouses, products }, user, onNavigate }) {
  const [chosen, setChosen] = useState('');
  if (!total) return <Empty>Everything is above its reorder level.</Empty>;
  // A warehouse that has been restocked leaves the list, so fall back to all.
  const warehouse = warehouses.find(item => String(item.id) === chosen);
  const shown = products.filter(product => !warehouse || product.warehouse_id === warehouse.id).slice(0, SHOWN);
  const count = warehouse ? warehouse.low : total;
  return <>
    <div className="widget-scroll" tabIndex={0} role="region" aria-label="Products to restock"><Table stickyHeader>
      <Table.Thead><Table.Tr><Table.Th>Product</Table.Th><Table.Th>Warehouse</Table.Th><Table.Th ta="right">Available</Table.Th><Table.Th ta="right" style={{ whiteSpace: 'nowrap' }}>Reorder at</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{shown.map(product => <Table.Tr key={`${product.id} ${product.warehouse_id}`}>
        <Table.Td><Text size="sm" fw={600}>{product.name}</Text><span className="sku">{product.sku}</span></Table.Td>
        <Table.Td><Text size="sm">{product.warehouse || NOT_STOCKED}</Text></Table.Td>
        <Table.Td ta="right"><Text size="sm" fw={700} c={product.available ? undefined : 'red.8'}>{product.available}</Text></Table.Td>
        <Table.Td ta="right">{product.reorder_level}</Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table></div>
    <Group justify="space-between" mt="xs">
      <Group gap="xs">
        {warehouses.length > 1 && <NativeSelect size="xs" w={190} aria-label="Show low stock in" value={warehouse ? chosen : ''} onChange={event => setChosen(event.currentTarget.value)}
          data={[{ value: '', label: `All warehouses (${total})` }, ...warehouses.map(({ id, name, low }) => ({ value: String(id), label: `${name || NOT_STOCKED} (${low})` }))]} />}
        {(warehouses.length === 1 || count > shown.length) && <Text size="xs" c="dimmed">{count > shown.length ? `Lowest ${shown.length} shown` : `${count} to restock`}</Text>}
      </Group>
      {canOrderStock(user)
        ? <Button variant="subtle" size="compact-sm" onClick={() => onNavigate('purchase-orders', 'new')}>Order stock</Button>
        : <Button variant="subtle" size="compact-sm" onClick={() => onNavigate('products')}>View products</Button>}
    </Group>
  </>;
}

function Activity({ data: { items } }) {
  if (!items.length) return <Empty>No stock activity yet. Add a product, then record stock.</Empty>;
  return <div className="widget-scroll" tabIndex={0} role="region" aria-label="Recent activity"><Timeline bulletSize={12} lineWidth={2} active={items.length}>
    {items.map(item => <Timeline.Item key={item.id} title={<Text size="sm" fw={700}>{item.name}</Text>}>
      <Text size="sm">{formatMovement(item.movement_type)} · {plural(item.quantity, 'unit')} · {item.warehouse}</Text>
      <Text size="xs" c="dimmed">{new Date(item.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}{item.person && ` by ${item.person}`}</Text>
    </Timeline.Item>)}
  </Timeline></div>;
}

// One colour: the names identify the bars, so colour has nothing to add.
function TopMovers({ data: { products } }) {
  if (!products.length) return <Empty>Nothing was sold or taken out in this period.</Empty>;
  return <div className="widget-scroll" tabIndex={0} role="region" aria-label="Top movers"><ul className="bar-list">{products.map(product => <Hint key={product.id} label={`${product.name} (${product.sku}): ${plural(product.units, 'unit')}`} withArrow>
    <li>
      <Text size="sm" truncate>{product.name}</Text>
      <span className="track" aria-hidden="true"><span style={{ width: `${product.units / products[0].units * 100}%` }} /></span>
      <Text size="sm" fw={700} ta="right">{number.format(product.units)}</Text>
    </li>
  </Hint>)}</ul></div>;
}
