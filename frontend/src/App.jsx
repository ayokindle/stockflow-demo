import { useEffect, useRef, useState } from 'react';
import { Center, Loader } from '@mantine/core';
import { request, setSessionEndedHandler } from './api.js';
import { allowedPages } from './access.js';
import { useRoute } from './useRoute.js';
import AuthScreen from './pages/AuthScreen.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Products from './pages/Products.jsx';
import Warehouses from './pages/Warehouses.jsx';
import StockTransfers from './pages/StockTransfers.jsx';
import PurchaseOrders from './pages/PurchaseOrders.jsx';
import SalesOrders from './pages/SalesOrders.jsx';
import Users from './pages/Users.jsx';
import Settings from './pages/Settings.jsx';
import Shell from './components/Shell.jsx';
import ProductDialog from './components/ProductDialog.jsx';

const pageTitles = { dashboard: 'Dashboard', products: 'Products', warehouses: 'Warehouses', 'stock-transfers': 'Stock transfers', 'purchase-orders': 'Purchase orders', 'sales-orders': 'Sales orders', users: 'Users', settings: 'Settings' };
const DEFAULT_TITLE = 'StockFlow | Inventory management';

// Reads a verification or reset link once, then removes its token from the URL.
function takeEmailLink() {
  const link = new URLSearchParams(window.location.hash.slice(1));
  const action = { email_verification: 'verify-email', password_reset: 'reset-password' }[link.get('action')];
  if (!action) return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return { action, token: link.get('token') || '' };
}

export default function App() {
  const [emailLink, setEmailLink] = useState(takeEmailLink);
  const [starting, setStarting] = useState(!emailLink);
  const [authMessage, setAuthMessage] = useState('');
  const [session, setSession] = useState(null);
  const inApp = useRef(false);

  async function enterApp(user) {
    const [options, { workspace }] = await Promise.all([request('/api/options'), request('/api/workspace')]);
    inApp.current = true;
    setSession({ user, options, workspace });
  }
  function leaveApp(message = '') {
    inApp.current = false;
    setAuthMessage(message);
    setSession(null);
  }

  useEffect(() => {
    setSessionEndedHandler(message => { if (inApp.current) leaveApp(message); });
    if (emailLink) return;
    request('/api/auth/me')
      .then(({ user }) => user && enterApp(user))
      .catch(error => { if (error.code === 'ACCESS_PENDING') setAuthMessage(error.message); })
      .finally(() => setStarting(false));
  }, []);

  if (starting) return <Center h="100vh"><Loader aria-label="Loading StockFlow" /></Center>;
  if (!session) return <AuthScreen initialMessage={authMessage} emailLink={emailLink} onEmailLinkClosed={() => setEmailLink(null)} onLogin={enterApp} />;
  return <Workspace session={session} setSession={setSession} onLoggedOut={leaveApp} />;
}

function Workspace({ session, setSession, onLoggedOut }) {
  const { user, options, workspace } = session;
  const allowed = allowedPages(user.role);
  const titles = user.role === 'manager' ? { ...pageTitles, users: 'Staff' } : pageTitles;
  const { page, detail, visit, navigate } = useRoute(allowed);
  const [addingProduct, setAddingProduct] = useState(false);
  // Goes up after stock or products change, which reloads lists and alerts.
  const [dataVersion, setDataVersion] = useState(0);
  const onDataChanged = () => setDataVersion(version => version + 1);
  useEffect(() => {
    document.title = `${titles[page]} | StockFlow`;
    return () => { document.title = DEFAULT_TITLE; };
  }, [page]);
  useEffect(() => setAddingProduct(false), [visit]); // Going Back also closes the dialog.

  async function logOut() {
    try {
      await request('/api/auth/logout', { method: 'POST' });
      window.history.replaceState(null, '', '/'); // The next person starts on the dashboard.
      onLoggedOut();
    } catch (error) { window.alert(error.message); }
  }

  const Page = { dashboard: Dashboard, products: Products, warehouses: Warehouses, 'stock-transfers': StockTransfers, 'purchase-orders': PurchaseOrders, 'sales-orders': SalesOrders, users: Users, settings: Settings }[page];
  return <>
    <Shell user={user} page={page} visit={visit} pages={allowed} titles={titles} dataVersion={dataVersion} onNavigate={navigate} onLogout={logOut}>
      <Page
        detail={detail} user={user} options={options} workspace={workspace} dataVersion={dataVersion}
        onDataChanged={onDataChanged} onNavigate={navigate} onAddProduct={() => setAddingProduct(true)}
        onWarehousesLoaded={warehouses => setSession(current => current && { ...current, options: { ...current.options, warehouses } })}
        onWorkspaceSaved={saved => setSession(current => current && { ...current, workspace: saved })}
      />
    </Shell>
    <ProductDialog
      opened={addingProduct} options={options} workspace={workspace} onClose={() => setAddingProduct(false)}
      onSaved={() => { setAddingProduct(false); onDataChanged(); if (page !== 'products') navigate('products'); }}
    />
  </>;
}
