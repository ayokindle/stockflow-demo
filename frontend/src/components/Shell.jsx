import { useEffect, useState } from 'react';
import { Burger, Drawer, Menu, Popover, Text, UnstyledButton } from '@mantine/core';
import { request } from '../api.js';
import { initials } from '../format.js';
import { useLoad } from '../useLoad.js';
import PageLink from './PageLink.jsx';

const icons = { dashboard: '▦', products: '◈', warehouses: '⌂', 'stock-transfers': '⇄', 'purchase-orders': '▣', 'sales-orders': '▤', users: '♙', settings: '⚙' };

// `visit` gives each opened page fresh data and starts it at the top.
export default function Shell({ user, page, visit, pages, titles, dataVersion, onNavigate, onLogout, children }) {
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [visit]);
  const links = { page, pages, titles, onNavigate };
  return <section className="app-shell">
    <aside className="sidebar"><Navigation {...links} /></aside>
    <Drawer
      opened={menuOpen} onClose={() => setMenuOpen(false)} title="StockFlow" size={260} hiddenFrom="md"
      classNames={{ content: 'nav-drawer', header: 'nav-drawer' }} closeButtonProps={{ 'aria-label': 'Close menu' }}
    ><Navigation {...links} /></Drawer>
    <main className="main">
      <header>
        <Burger hiddenFrom="md" size="sm" opened={menuOpen} onClick={() => setMenuOpen(true)} aria-label="Open menu" />
        <PageLink className="header-brand" page="dashboard" onNavigate={onNavigate} aria-label="StockFlow home"><span className="brand-mark">S</span><span className="header-wordmark">StockFlow</span></PageLink>
        <div className="header-actions">
          <LowStockAlerts dataVersion={dataVersion} />
          <Menu position="bottom-end" width={200}>
            <Menu.Target><UnstyledButton className="user-menu" aria-label={`Account menu for ${user.name}`}>
              <span className="avatar">{initials(user.name)}</span>
              <span className="user-info"><strong>{user.name}</strong><span>{user.role}</span></span>
            </UnstyledButton></Menu.Target>
            <Menu.Dropdown>
              <Menu.Label><span className="user-info"><strong>{user.name}</strong><span>{user.role}</span></span></Menu.Label>
              <Menu.Item onClick={onLogout}>Log out</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </div>
      </header>
      <div className="page" key={visit}>{children}</div>
    </main>
  </section>;
}

function Navigation({ page, pages, titles, onNavigate }) {
  return <nav aria-label="Main">
    {pages.map(target => <PageLink key={target} className={`nav-link${target === page ? ' active' : ''}`} aria-current={target === page ? 'page' : undefined} page={target} onNavigate={onNavigate}>
      <span className="nav-icon" aria-hidden="true">{icons[target]}</span>{titles[target]}
    </PageLink>)}
  </nav>;
}

// The same figures as the dashboard's low stock widget: every warehouse the user
// can see, with up to 20 products from each.
function LowStockAlerts({ dataVersion }) {
  const [{ data }] = useLoad(() => request('/api/dashboard/low-stock'), [dataVersion]);
  const products = data?.products || [];
  return <Popover position="bottom-end" shadow="md" width={280} radius="md" trapFocus returnFocus>
    <Popover.Target><button type="button" className="notif-btn" title="Low stock alerts" aria-label="Low stock alerts">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
      {products.length > 0 && <span className="notif-badge" />}
    </button></Popover.Target>
    <Popover.Dropdown className="notif-dropdown">
      <p className="notif-title">Low stock alerts</p>
      {products.length
        ? <ul>{products.map(product => <li key={`${product.id} ${product.warehouse_id}`}><div>{product.name}<small>{product.warehouse || 'Not stocked yet'}</small></div><span>{product.available} left</span></li>)}</ul>
        : <Text size="sm" c="dimmed">No low stock items</Text>}
      {data?.total > products.length && <Text size="xs" c="dimmed" mt="xs">The lowest 20 in each warehouse, out of {data.total} in all.</Text>}
    </Popover.Dropdown>
  </Popover>;
}
