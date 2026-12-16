import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { flushSync } from 'react-dom';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';
import App from './App.jsx';
import { preparePhoto } from './photo.js';
import { vatTotals } from './vat.js';
import vatCases from '../../tests/vat-cases.json';
import AppProviders from './theme.jsx';

// jsdom cannot decode or draw images.
vi.mock('./photo.js', async original => ({ ...await original(), preparePhoto: vi.fn() }));

const renderApp = () => render(<AppProviders env="test"><App /></AppProviders>);

const vatRates = [{ code: 'standard', label: 'Standard (20%)', rate: 20 }, { code: 'zero', label: 'Zero-rated (0%)', rate: 0 }];
const payload = '<img src=x onerror="window.hacked=true">" onmouseover="window.hacked=true';
const product = { id: 1, name: payload, sku: 'W-1', category: payload, unit_price: '2.50', reorder_level: 5, stock: 3 };
const layout = [['stock-value', 0, 0, 8], ['stock-by-category', 8, 0, 4], ['stock-by-warehouse', 0, 7, 6], ['top-movers', 6, 7, 6], ['low-stock', 0, 14, 6], ['activity', 6, 14, 6]].map(([id, x, y, w]) => ({ id, x, y, w, h: 7, hidden: false }));
let replies, calls;
const person = role => ({ id: 1, name: 'Test Person', email: 'test@example.com', role });

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  // jsdom also lacks these, which Mantine uses.
  Element.prototype.scrollIntoView = () => {};
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  notifications.clean();
  window.history.replaceState(null, '', '/');
  calls = [];
  replies = {
    'GET /api/auth/me': { user: null },
    'GET /api/auth/google/config': { enabled: false },
    'GET /api/demo': { accounts: [] },
    'GET /api/options': { categories: [{ id: 1, name: 'Office' }], warehouses: [{ id: 2, name: payload }], vatRates },
    'GET /api/workspace': { workspace: { currency: 'GBP' } },
    'GET /api/dashboard': { total_products: 1, warehouses: 1, stock_value: '7.50', low_stock: 1 },
    'GET /api/dashboard/layout': { layout, defaults: layout },
    'GET /api/dashboard/stock-value': { points: [{ day: '2026-01-01', value: 5 }, { day: '2026-01-02', value: 7.5 }] },
    'GET /api/dashboard/stock-by-category': { total: 3, categories: [{ id: 1, name: payload, units: 3 }], other: null },
    'GET /api/dashboard/stock-by-warehouse': { warehouses: [{ id: 2, name: payload, units: 3, value: 7.5 }] },
    'GET /api/dashboard/low-stock': { total: 1, warehouses: [{ id: 2, name: payload, low: 1 }], products: [{ id: 1, name: payload, sku: 'W-1', available: 3, reorder_level: 5, warehouse_id: 2, warehouse: payload }] },
    'GET /api/dashboard/activity': { items: [{ id: 1, name: payload, movement_type: 'stock_in', quantity: 3, created_at: '2026-01-01', warehouse: payload, person: payload }] },
    'GET /api/dashboard/top-movers': { products: [{ id: 1, name: payload, sku: 'W-1', units: 2 }] },
    'GET /api/products': { products: [product] }
  };
  vi.stubGlobal('fetch', async (url, { method = 'GET', body } = {}) => {
    calls.push({ method, url, ...(body instanceof Blob ? { file: body } : { json: body && JSON.parse(body) }) });
    const reply = replies[`${method} ${url.split('?')[0]}`];
    if (!reply) throw new Error(`Unexpected request: ${method} ${url}`);
    const { status = 200, ...data } = reply;
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function openProducts(role) {
  replies['GET /api/auth/me'] = { user: person(role) };
  window.history.replaceState(null, '', '/products');
  renderApp();
  await screen.findByText('W-1');
}
async function logIn() {
  await userEvent.type(await screen.findByLabelText('Email address'), 'test@example.com');
  await userEvent.type(screen.getByLabelText('Password'), 'Password12');
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
}

test('product, category and warehouse names are shown as text, never as HTML', async () => {
  await openProducts('admin');
  await userEvent.click(screen.getByTitle('Low stock alerts'));
  expect(screen.getAllByText(payload).length).toBeGreaterThan(2);
  await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
  // The tiles and widgets load separately.
  await waitFor(() => expect(screen.getAllByText('£7.50').length).toBe(2));
  await waitFor(() => expect(screen.getAllByText(payload).length).toBeGreaterThan(3));
  expect(document.querySelector('img, [onmouseover], [onerror]')).toBeNull();
  expect(window.hacked).toBeUndefined();
});
test('the low stock alerts stay open after the click that opens them', async () => {
  await openProducts('admin');
  // Browsers let React update the page before a click reaches the document, and
  // jsdom does not. Without this, a panel that closes itself goes unnoticed.
  const updateEarly = () => flushSync(() => {});
  document.body.addEventListener('click', updateEarly);
  const bell = screen.getByRole('button', { name: 'Low stock alerts' });
  await userEvent.click(bell);
  expect(screen.getByText('3 left')).toBeTruthy();
  expect(bell.getAttribute('aria-expanded')).toBe('true');
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByText('3 left')).toBeNull();
  await userEvent.click(bell);
  await userEvent.click(screen.getByText('W-1'));
  expect(screen.queryByText('3 left')).toBeNull();
  document.body.removeEventListener('click', updateEarly);
});
test('staff see only their pages and no product management buttons', async () => {
  await openProducts('staff');
  for (const name of ['+ Add product', '⤴ Import CSV']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(within(screen.getByRole('navigation')).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/dashboard', '/products', '/warehouses', '/sales-orders']);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(calls.find(call => call.url.startsWith('/api/products?') && call.url.includes('sort=')).url).toContain('warehouse=2');
});
test('an account waiting for access stays on the login screen with the reason', async () => {
  replies['POST /api/auth/login'] = { user: person('staff') };
  replies['GET /api/options'] = { status: 403, code: 'ACCESS_PENDING', message: 'Waiting for an administrator.' };
  renderApp();
  await logIn();
  await screen.findByText('Waiting for an administrator.');
  expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy();
});
test('unverified accounts can ask for another verification email until the form changes', async () => {
  replies['POST /api/auth/login'] = { status: 403, code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email before logging in.' };
  renderApp();
  await logIn();
  await screen.findByRole('button', { name: 'Resend verification email' });
  await userEvent.type(screen.getByLabelText('Email address'), 'x');
  expect(screen.queryByRole('button', { name: 'Resend verification email' })).toBeNull();
});
test('an expired session returns to the login screen with the reason', async () => {
  await openProducts('admin');
  replies['GET /api/products'] = { status: 401, message: 'Please log in again.' };
  await userEvent.click(screen.getByRole('button', { name: '↻ Refresh' }));
  await screen.findByText('Please log in again.');
  expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy();
});
test('a reset link opens the reset form, sends its token and removes it from the URL', async () => {
  window.history.replaceState(null, '', '/#action=password_reset&token=abc123');
  replies['POST /api/auth/reset-password'] = { message: 'Password reset. You can now log in.' };
  renderApp();
  expect(window.location.hash).toBe('');
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.type(dialog.getByLabelText('New password'), 'Password12');
  await userEvent.type(dialog.getByLabelText('Confirm password'), 'Password12');
  await userEvent.click(dialog.getByRole('button', { name: 'Save password' }));
  await dialog.findByText('Password reset. You can now log in.');
  expect(calls.at(-1).json).toEqual({ password: 'Password12', confirmPassword: 'Password12', token: 'abc123' });
});
test('a used email link does not open again after logging out', async () => {
  window.history.replaceState(null, '', '/#action=email_verification&token=abc123');
  replies['POST /api/auth/verify-email'] = { message: 'Email verified.' };
  replies['POST /api/auth/login'] = { user: person('admin') };
  replies['POST /api/auth/logout'] = {};
  renderApp();
  await userEvent.click(await screen.findByRole('button', { name: 'Verify email' }));
  await screen.findByText('Email verified.');
  await userEvent.click(screen.getByRole('button', { name: 'Back to login' }));
  await logIn();
  await userEvent.click(await screen.findByRole('button', { name: /^Account menu/ }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Log out' }));
  await screen.findByRole('button', { name: 'Log in' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
test('bulk removal leaves out products hidden by a filter', async () => {
  replies['GET /api/products'] = { products: [product, { ...product, id: 2, name: 'Second', sku: 'W-2' }] };
  replies['POST /api/products/archive'] = { message: '1 product removed from active inventory.', productIds: [1] };
  await openProducts('admin');
  await userEvent.click(screen.getByLabelText('Select all products on this page'));
  await screen.findByText('2 selected');
  replies['GET /api/products'] = { products: [product] };
  await userEvent.selectOptions(screen.getByLabelText('Stock status'), 'low');
  await screen.findByText('1 selected');
  await userEvent.click(screen.getByRole('button', { name: 'Remove selected' }));
  expect(calls.some(call => call.url === '/api/products/archive')).toBe(false);
  await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(calls.find(call => call.url === '/api/products/archive').json).toEqual({ productIds: [1] }));
  // Undo restores exactly what was removed.
  replies['POST /api/products/restore'] = { message: '1 product restored.', productIds: [1] };
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await screen.findByText('1 product restored.');
  expect(calls.find(call => call.url === '/api/products/restore').json).toEqual({ productIds: [1] });
});
test('a CSV is checked first and only saved after confirming', async () => {
  replies['POST /api/products/import'] = { imported: 2, skipped: 1, errors: ['Row 4: name is required.'] };
  await openProducts('admin');
  await userEvent.upload(screen.getByLabelText('CSV file'), new File(['name,unit_price'], 'items.csv', { type: 'text/csv' }));
  await screen.findByText('Row 4: name is required.');
  const imports = () => calls.filter(call => call.url === '/api/products/import').map(call => call.json);
  expect(imports()).toEqual([{ csv: 'name,unit_price', preview: true }]);
  await userEvent.click(screen.getByRole('button', { name: 'Import 2 products' }));
  await screen.findByText('2 products imported, 1 skipped.');
  expect(imports()[1]).toEqual({ csv: 'name,unit_price' });
});
test('adding stock sends whole numbers and confirms what was added', async () => {
  replies['POST /api/products/1/movements'] = { movement: { id: 1 } };
  await openProducts('staff');
  await userEvent.click(screen.getByRole('button', { name: /^Add stock to/ }));
  const quantity = await screen.findByLabelText(/Quantity to add/);
  await userEvent.clear(quantity); await userEvent.type(quantity, '12');
  await userEvent.click(screen.getByRole('button', { name: 'Add stock' }));
  await screen.findByText(/^Added 12 units of/);
  expect(calls.find(call => call.method === 'POST').json).toEqual({ warehouseId: 2, movementType: 'stock_in', quantity: 12, note: 'Quick stock update' });
});
test('long lists are split into pages and searching returns to the first', async () => {
  const many = Array.from({ length: 60 }, (_, index) => ({ ...product, id: index + 1, name: `Item ${index + 1}`, sku: `W-${index + 1}` }));
  replies['GET /api/products'] = { products: many };
  await openProducts('admin');
  expect(screen.queryByText('W-26')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Page 2' }));
  await screen.findByText('W-26');
  await userEvent.type(screen.getByLabelText('Search'), 'item');
  await waitFor(() => expect(calls.some(call => call.url.includes('search=item'))).toBe(true));
  await screen.findByText('W-1');
});
test('a failed load can be tried again', async () => {
  await openProducts('admin');
  replies['GET /api/products'] = { status: 500, message: 'Database unavailable.' };
  await userEvent.click(screen.getByRole('button', { name: '↻ Refresh' }));
  await screen.findByText('Database unavailable.');
  replies['GET /api/products'] = { products: [product] };
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('W-1');
});
test('pages have their own address and work with Back and Forward', async () => {
  await openProducts('admin');
  expect(document.title).toBe('Products | StockFlow');
  await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(window.location.pathname).toBe('/dashboard');
  window.history.back();
  await screen.findByRole('heading', { name: 'Products' });
  expect(window.location.pathname).toBe('/products');
  window.history.forward();
  await screen.findByRole('heading', { name: 'Dashboard' });
});
test('an address the role cannot open goes to the dashboard', async () => {
  replies['GET /api/auth/me'] = { user: person('staff') };
  window.history.replaceState(null, '', '/users');
  renderApp();
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(window.location.pathname).toBe('/dashboard');
});
test('logging out clears the address for the next person', async () => {
  replies['POST /api/auth/logout'] = {};
  await openProducts('admin');
  await userEvent.click(screen.getByRole('button', { name: /^Account menu/ }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Log out' }));
  await screen.findByRole('button', { name: 'Log in' });
  expect(window.location.pathname).toBe('/');
});
const depot = { id: 2, name: 'Depot', location: 'Leeds', product_count: 1, total_stock: 3 };
const held = { ...product, name: 'Held item' };
const notHeld = { ...product, id: 2, name: 'Elsewhere item', sku: 'W-2', stock: 0 };
test('a warehouse opens at its own address, counts only what it holds, and Back returns to the list', async () => {
  replies['GET /api/auth/me'] = { user: person('admin') };
  replies['GET /api/warehouses'] = { warehouses: [depot] };
  replies['GET /api/warehouses/2/inventory'] = { warehouse: depot, inventory: [held, notHeld] };
  window.history.replaceState(null, '', '/warehouses');
  renderApp();
  await userEvent.click(await screen.findByRole('link', { name: 'Depot' }));
  await screen.findByText('Held item');
  expect(window.location.pathname).toBe('/warehouses/2');
  screen.getByText('1 product in stock');
  expect(screen.queryByText('Elsewhere item')).toBeNull();
  await userEvent.click(screen.getByLabelText('Include products with no stock here'));
  await screen.findByText('Elsewhere item');
  window.history.back();
  await screen.findByRole('link', { name: 'Depot' });
  expect(window.location.pathname).toBe('/warehouses');
});
test('editing a warehouse saves it without opening its inventory', async () => {
  replies['GET /api/auth/me'] = { user: person('admin') };
  replies['GET /api/warehouses'] = { warehouses: [depot] };
  replies['PUT /api/warehouses/2'] = { warehouse: depot };
  window.history.replaceState(null, '', '/warehouses');
  renderApp();
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Depot' }));
  const name = await screen.findByLabelText(/^Name/);
  await userEvent.clear(name); await userEvent.type(name, 'North');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText('North was updated.');
  expect(calls.find(call => call.method === 'PUT').json).toEqual({ name: 'North', location: 'Leeds' });
  expect(window.location.pathname).toBe('/warehouses');
});
test('a transfer offers only stock the source holds and never more than it has', async () => {
  replies['GET /api/auth/me'] = { user: person('manager') };
  replies['GET /api/options'] = { categories: [], warehouses: [{ id: 2, name: 'Depot' }, { id: 3, name: 'Shop' }] };
  replies['GET /api/warehouses/2/inventory'] = { warehouse: depot, inventory: [held, notHeld] };
  replies['GET /api/stock-transfers/history'] = { transfers: [] };
  replies['POST /api/stock-transfers'] = { message: 'Transfer complete.' };
  window.history.replaceState(null, '', '/stock-transfers');
  renderApp();
  await userEvent.selectOptions(await screen.findByLabelText(/^From warehouse/), '2');
  const destination = screen.getByLabelText(/^To warehouse/);
  expect([...destination.options].map(option => option.text)).toEqual(['Select destination…', 'Shop']);
  await userEvent.selectOptions(destination, '3');
  const picker = await screen.findByPlaceholderText('Search by name or SKU');
  await userEvent.click(picker);
  expect((await screen.findAllByRole('option')).map(option => option.textContent)).not.toContain('Elsewhere item (W-2)');
  await userEvent.click(screen.getByRole('option', { name: 'Held item (W-1)' }));
  const quantity = screen.getByLabelText(/^Quantity/);
  await userEvent.type(quantity, '4');
  await screen.findByText('Only 3 units available');
  expect(screen.getByRole('button', { name: 'Transfer stock' }).disabled).toBe(true);
  await userEvent.clear(quantity); await userEvent.type(quantity, '2');
  await userEvent.click(screen.getByRole('button', { name: 'Transfer stock' }));
  await screen.findByText('Moved 2 units of Held item from Depot to Shop.');
  expect(calls.find(call => call.method === 'POST').json).toEqual({ productId: 1, fromWarehouseId: 2, toWarehouseId: 3, quantity: 2, note: '' });
});
const member = { id: 5, full_name: 'Ada Staff', email: 'ada@example.com', role: 'manager', is_active: true, email_verified: true, warehouse_ids: [2, 3] };
const team = { currentUserId: 1, warehouses: [{ id: 1, name: 'Main', is_admin_only: true }, { id: 2, name: 'Depot' }, { id: 3, name: 'Shop' }], users: [{ ...member, id: 1, full_name: 'Test Person', role: 'admin', warehouse_ids: [] }, member] };
async function openAs(role, path) {
  replies['GET /api/auth/me'] = { user: person(role) };
  window.history.replaceState(null, '', path);
  renderApp();
}
test('a user can be moved to staff with exactly one assignable warehouse', async () => {
  replies['GET /api/users'] = team;
  replies['PATCH /api/users/5'] = { user: { ...member, role: 'staff', warehouse_ids: [3] }, message: 'ok' };
  await openAs('admin', '/users');
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Ada Staff' }));
  expect(screen.queryByRole('button', { name: 'Edit Test Person' })).toBeNull();
  const save = await screen.findByRole('button', { name: 'Save changes' });
  expect(save.disabled).toBe(true);
  await userEvent.selectOptions(screen.getByLabelText('Role'), 'staff');
  const warehouse = screen.getByLabelText(/^Warehouse/);
  expect([...warehouse.options].map(option => option.text)).toEqual(['Choose a warehouse', 'Depot', 'Shop']);
  await userEvent.selectOptions(warehouse, '3');
  screen.getByText('Saving signs them out and emails them about the change.');
  await userEvent.click(save);
  await screen.findByText('Ada Staff was updated.');
  expect(calls.find(call => call.method === 'PATCH').json).toEqual({ role: 'staff', isActive: true, warehouseIds: [3] });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  screen.getByRole('cell', { name: 'Shop' });
});
test('someone who never had a warehouse can be deactivated without choosing one', async () => {
  const pending = { ...member, role: 'staff', warehouse_ids: [] };
  replies['GET /api/users'] = { ...team, users: [pending] };
  replies['PATCH /api/users/5'] = { user: { ...pending, is_active: false }, message: 'ok' };
  await openAs('admin', '/users');
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Ada Staff' }));
  await userEvent.click(await screen.findByLabelText('Account is active'));
  expect(screen.getByLabelText(/^Warehouse/).required).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText('Ada Staff was updated.');
  expect(calls.find(call => call.method === 'PATCH').json).toEqual({ role: 'staff', isActive: false, warehouseIds: [] });
});
test('creating an account checks the passwords, then explains the next step', async () => {
  replies['POST /api/auth/register'] = { verificationRequired: true, message: 'Account created. Check your email.' };
  renderApp();
  await userEvent.click(await screen.findByRole('button', { name: 'Create account' }));
  await userEvent.type(screen.getByLabelText('First name'), 'Ada'); await userEvent.type(screen.getByLabelText('Last name'), 'Obi');
  await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com');
  await userEvent.type(screen.getByLabelText('Password'), 'Password12');
  await userEvent.type(screen.getByLabelText('Confirm password'), 'Password1');
  await screen.findByText('Passwords do not match.');
  expect(screen.getByLabelText('Confirm password').validity.customError).toBe(true);
  await userEvent.type(screen.getByLabelText('Confirm password'), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByText('Account created. Check your email.');
  screen.getByRole('button', { name: 'Resend verification email' });
  expect(calls.find(call => call.method === 'POST').json).toEqual({ firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', password: 'Password12', confirmPassword: 'Password12' });
});
test('settings save only real changes and can be discarded', async () => {
  replies['GET /api/workspace'] = { workspace: { company_name: 'Acme', currency: 'GBP', vat_registered: true } };
  replies['PUT /api/workspace'] = { workspace: { company_name: 'Acme', currency: 'GBP', vat_registered: false } };
  await openAs('admin', '/settings');
  const company = await screen.findByLabelText(/^Company name/);
  const save = screen.getByRole('button', { name: 'Save settings' });
  expect(save.disabled).toBe(true);
  await userEvent.type(company, ' Ltd');
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
  expect(company.value).toBe('Acme'); expect(save.disabled).toBe(true);
  await userEvent.click(screen.getByLabelText(/^VAT registered/));
  await userEvent.click(save);
  await screen.findByText('Settings saved.');
  expect(calls.find(call => call.method === 'PUT').json.vatRegistered).toBe(false);
  await waitFor(() => expect(save.disabled).toBe(true));
});
const supplier = { id: 4, name: 'Acme' };
const placed = { id: 7, order_number: 'PO-00007', status: 'sent', supplier_id: 4, supplier: 'Acme', warehouse_id: 2, warehouse: 'Depot', expected_at: null, subtotal: '20.00', tax_amount: '4.00', total: '24.00', ordered: 10, received: 4, note: null, created_by: 'Test Person',
  items: [{ id: 70, product_id: 1, name: 'Held item', sku: 'W-1', quantity_ordered: 10, quantity_received: 4, unit_cost: '2.00', line_total: '20.00' }] };
test('a purchase order is checked, saved and placed, and Back skips the empty form', async () => {
  replies['GET /api/options'] = { categories: [], warehouses: [{ id: 2, name: 'Depot' }], vatRates };
  replies['GET /api/workspace'] = { workspace: { currency: 'GBP', vat_registered: true } };
  replies['GET /api/products'] = { products: [{ ...held, vat_code: 'standard', vat_rate: 20 }] };
  replies['GET /api/purchase-orders'] = { orders: [] };
  replies['GET /api/suppliers'] = { suppliers: [supplier] };
  replies['POST /api/purchase-orders'] = { order: { ...placed, status: 'draft', received: 0 } };
  replies['POST /api/purchase-orders/7/place'] = { order: placed };
  replies['GET /api/purchase-orders/7'] = { order: placed };
  await openAs('admin', '/purchase-orders');
  await userEvent.click(await screen.findByRole('button', { name: '+ New order' }));
  expect(window.location.pathname).toBe('/purchase-orders/new');
  await waitFor(() => expect(screen.getByLabelText(/^Supplier/).disabled).toBe(false));
  await userEvent.selectOptions(screen.getByLabelText(/^Supplier/), '4');
  await userEvent.click(screen.getByPlaceholderText('Search or scan a barcode'));
  await userEvent.click(await screen.findByRole('option', { name: 'Held item (W-1)' }));
  await userEvent.type(screen.getByLabelText(/^Quantity/), '10');
  await userEvent.type(screen.getByLabelText(/^Cost excl. VAT/), '2');
  screen.getByText('£24.00');
  await userEvent.click(screen.getByRole('button', { name: 'Place order' }));
  expect(calls.some(call => call.method === 'POST')).toBe(false);
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Place order' }));
  await screen.findByText('PO-00007 was placed.');
  expect(calls.filter(call => call.method === 'POST').map(call => call.url)).toEqual(['/api/purchase-orders', '/api/purchase-orders/7/place']);
  expect(calls.find(call => call.method === 'POST').json).toEqual({ supplierId: '4', warehouseId: '2', expectedAt: '', note: '', items: [{ productId: 1, quantity: 10, unitCost: 2 }] });
  await screen.findByRole('button', { name: 'Receive delivery' });
  expect(window.location.pathname).toBe('/purchase-orders/7');
  window.history.back();
  await screen.findByRole('button', { name: '+ New order' });
});
test('a delivery can be part of an order but never more than is still to come', async () => {
  replies['GET /api/purchase-orders/7'] = { order: placed };
  replies['POST /api/purchase-orders/7/receive'] = { order: { ...placed, received: 9, items: [{ ...placed.items[0], quantity_received: 9 }] } };
  await openAs('manager', '/purchase-orders/7');
  await userEvent.click(await screen.findByRole('button', { name: 'Receive delivery' }));
  const quantity = await screen.findByRole('textbox', { name: 'Quantity of Held item' });
  expect(quantity.value).toBe('6');
  await userEvent.clear(quantity); await userEvent.type(quantity, '7');
  expect(screen.getByRole('button', { name: 'Add 7 units to stock' }).disabled).toBe(true);
  await userEvent.clear(quantity); await userEvent.type(quantity, '5');
  await userEvent.click(screen.getByRole('button', { name: 'Add 5 units to stock' }));
  await screen.findByText('Added 5 units to Depot.');
  screen.getByText('9 of 10 units received');
  expect(calls.find(call => call.method === 'POST').json).toEqual({ items: [{ itemId: 70, quantity: 5, alreadyReceived: 4 }] });
});
const sale = { id: 8, order_number: 'SO-00008', status: 'confirmed', customer_id: null, customer: null, warehouse_id: 2, warehouse: 'Depot', payment_method: null, subtotal: '5.00', tax_amount: '1.00', total: '6.00', quantity: 2, note: null, served_by: 'Test Person', created_at: '2026-12-01', fulfilled_at: null,
  items: [{ id: 80, product_id: 1, name: 'Held item', sku: 'W-1', quantity: 2, unit_price: '2.50', line_total: '5.00', in_stock: 3 }] };
test('staff can record a walk-in sale at the product price and are warned when stock is short', async () => {
  replies['GET /api/options'] = { categories: [], warehouses: [{ id: 2, name: 'Depot' }], vatRates };
  replies['GET /api/workspace'] = { workspace: { currency: 'GBP', vat_registered: true } };
  replies['GET /api/products'] = { products: [{ ...held, vat_code: 'standard', vat_rate: 20 }] };
  replies['POST /api/sales-orders'] = { order: { ...sale, status: 'pending' } };
  replies['POST /api/sales-orders/8/confirm'] = { order: sale };
  replies['GET /api/sales-orders/8'] = { order: sale };
  await openAs('staff', '/sales-orders/new');
  await waitFor(() => expect(screen.getByPlaceholderText('Search or scan a barcode').disabled).toBe(false));
  await userEvent.click(screen.getByPlaceholderText('Search or scan a barcode'));
  await userEvent.click(await screen.findByRole('option', { name: 'Held item (W-1)' }));
  const price = screen.getByLabelText(/^Price incl. VAT/);
  expect(Number(price.value)).toBe(Number(held.unit_price));
  const quantity = screen.getByLabelText(/^Quantity/);
  await userEvent.type(quantity, String(held.stock + 1));
  screen.getByText(/You can save a draft, but not confirm it/);
  await userEvent.clear(quantity); await userEvent.type(quantity, '2');
  expect(screen.queryByText(/not confirm it/)).toBeNull();
  expect(screen.getByText('VAT at 20%').nextSibling.textContent).toBe(`£${(Math.round(Number(held.unit_price) * 200 / 6) / 100).toFixed(2)}`); // One sixth of the price.
  await userEvent.click(screen.getByRole('button', { name: 'Confirm order' }));
  await screen.findByRole('button', { name: 'Fulfil order' });
  expect(calls.filter(call => call.method === 'POST').map(call => call.url)).toEqual(['/api/sales-orders', '/api/sales-orders/8/confirm']);
  expect(calls.find(call => call.method === 'POST').json).toEqual({ customerId: '', warehouseId: '2', paymentMethod: '', note: '', items: [{ productId: 1, quantity: 2, unitPrice: Number(held.unit_price) }] });
});
test('fulfilling a sale asks first, and is blocked while stock is short', async () => {
  replies['GET /api/sales-orders/8'] = { order: { ...sale, items: [{ ...sale.items[0], in_stock: 1 }] } };
  await openAs('staff', '/sales-orders/8');
  expect((await screen.findByRole('button', { name: 'Fulfil order' })).disabled).toBe(true);
  replies['GET /api/sales-orders/8'] = { order: sale };
  await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Fulfil order' }).disabled).toBe(false));
  await userEvent.click(screen.getByRole('button', { name: 'Fulfil order' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(calls.some(call => call.method === 'POST')).toBe(false);
  replies['POST /api/sales-orders/8/fulfil'] = { order: { ...sale, status: 'fulfilled', payment_method: 'cash', fulfilled_at: '2026-12-02' } };
  await userEvent.selectOptions(dialog.getByLabelText('Payment method'), 'cash');
  await userEvent.click(dialog.getByRole('button', { name: 'Fulfil order' }));
  await screen.findByText('Took 2 units out of Depot.');
  expect(calls.find(call => call.method === 'POST').json).toEqual({ paymentMethod: 'cash' });
  expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
});
test('editing a product saves its barcode and new photo, and a scan does not submit the form', async () => {
  replies['GET /api/products'] = { products: [{ ...product, name: 'Lamp', category_id: 1, vat_code: 'zero', vat_rate: 0 }] };
  replies['PUT /api/products/1'] = { product: { id: 1 } };
  replies['PUT /api/products/1/photo'] = { status: 413, message: 'The photo must be smaller than 1 MB.' };
  await openProducts('admin');
  await userEvent.click(screen.getByRole('button', { name: 'Edit Lamp' }));
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.type(dialog.getByLabelText('Barcode'), '5012345678900{Enter}');
  expect(calls.some(call => call.method === 'PUT')).toBe(false);
  preparePhoto.mockRejectedValueOnce(new Error('Not a photo.'));
  const file = new File(['x'], 'lamp.png', { type: 'image/png' });
  await userEvent.upload(dialog.getByLabelText('Photo file'), file);
  expect((await dialog.findByRole('alert')).textContent).toBe('Not a photo.');
  const blob = new Blob(['jpeg'], { type: 'image/jpeg' });
  preparePhoto.mockResolvedValueOnce({ blob, preview: 'data:image/jpeg;base64,AA==' });
  await userEvent.upload(dialog.getByLabelText('Photo file'), file);
  await dialog.findByRole('button', { name: 'Remove photo' });
  await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await screen.findByText('Lamp was saved, but its photo was not changed. The photo must be smaller than 1 MB.');
  expect(calls.find(call => call.url === '/api/products/1').json).toMatchObject({ name: 'Lamp', sku: 'W-1', barcode: '5012345678900', categoryId: '1', vatCode: 'zero' });
  expect(calls.find(call => call.url === '/api/products/1/photo').file).toBe(blob);
});
test('VAT is worked out the same way as on the server', () => {
  for (const { lines, included, subtotal, tax, total } of vatCases) expect(vatTotals(lines, included)).toMatchObject({ subtotal, tax, total });
});
test('a business that is not VAT registered sees no VAT on a sale', async () => {
  replies['GET /api/workspace'] = { workspace: { currency: 'GBP', vat_registered: false } };
  replies['GET /api/sales-orders/8'] = { order: { ...sale, subtotal: '5.00', tax_amount: '0.00', total: '5.00' } };
  await openAs('staff', '/sales-orders/8');
  expect((await screen.findByText('Total')).closest('dl').textContent).toBe('Total£5.00');
});
test('reserved stock is shown, and cannot be transferred', async () => {
  const partly = { ...held, stock: 10, reserved: 4 }, fully = { ...notHeld, stock: 5, reserved: 5 };
  replies['GET /api/products'] = { products: [partly, fully] };
  replies['GET /api/options'] = { categories: [], warehouses: [{ id: 2, name: 'Depot' }, { id: 3, name: 'Shop' }], vatRates };
  replies['GET /api/warehouses/2/inventory'] = { warehouse: depot, inventory: [partly, fully] };
  replies['GET /api/stock-transfers/history'] = { transfers: [] };
  await openProducts('manager');
  expect(screen.getByRole('row', { name: /Held item/ }).textContent).toContain('4 reserved6 available');
  within(screen.getByRole('row', { name: /Elsewhere item/ })).getByText('All reserved');
  await userEvent.click(screen.getByRole('link', { name: 'Stock transfers' }));
  await userEvent.selectOptions(await screen.findByLabelText(/^From warehouse/), '2');
  await userEvent.click(await screen.findByPlaceholderText('Search by name or SKU'));
  expect((await screen.findAllByRole('option')).map(option => option.textContent).filter(name => name.includes('item'))).toEqual(['Held item (W-1)']);
  await userEvent.click(screen.getByRole('option', { name: 'Held item (W-1)' }));
  screen.getByText('6 units available, 4 reserved');
  await userEvent.type(screen.getByLabelText(/^Quantity/), '7');
  await screen.findByText('Only 6 units available');
});

async function openDashboard() {
  // jsdom has no page layout, so the grid is told how wide it is.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  replies['GET /api/auth/me'] = { user: person('staff') };
  renderApp();
  await userEvent.click(await screen.findByRole('button', { name: 'Customise' }));
}
test('dashboard widgets can be moved by keyboard, hidden and saved', async () => {
  await openDashboard();
  const save = screen.getByRole('button', { name: 'Save layout' });
  expect(save.disabled).toBe(true);
  screen.getByRole('button', { name: 'Move Stock by warehouse' }).focus();
  await userEvent.keyboard('{ArrowUp}{Shift>}{ArrowRight}{/Shift}');
  await userEvent.click(screen.getByRole('button', { name: 'Hide Top movers' }));
  expect(screen.queryByRole('region', { name: 'Top movers' })).toBeNull();
  replies['PUT /api/dashboard/layout'] = { layout, defaults: layout };
  await userEvent.click(save);
  await screen.findByText('Your dashboard was saved.');
  const sent = Object.fromEntries(calls.find(call => call.method === 'PUT').json.layout.map(item => [item.id, item]));
  expect(Object.keys(sent).length).toBe(6);
  expect(sent['stock-by-warehouse']).toMatchObject({ x: 0, y: 0, w: 7 });
  expect(sent['stock-value'].y).toBe(7);
  expect(sent['top-movers'].hidden).toBe(true);
});
test('cancelling a dashboard change puts it back, and resetting removes the saved layout', async () => {
  replies['GET /api/dashboard/layout'] = { layout: layout.map(item => ({ ...item, hidden: item.id === 'activity' })), defaults: layout };
  await openDashboard();
  await userEvent.click(screen.getByRole('button', { name: 'Hide Low stock items' }));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('heading', { name: 'Low stock items' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Recent activity' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Customise' }));
  await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
  replies['DELETE /api/dashboard/layout'] = { layout, defaults: layout };
  await userEvent.click(screen.getByRole('button', { name: 'Save layout' }));
  expect(await screen.findByRole('heading', { name: 'Recent activity' })).toBeTruthy();
  expect(calls.some(call => call.method === 'DELETE' && call.url === '/api/dashboard/layout')).toBe(true);
});
test('one widget failing leaves the others working', async () => {
  replies['GET /api/dashboard/activity'] = { status: 500, message: 'Unable to load recent activity.' };
  await openDashboard();
  await screen.findByText('Unable to load recent activity.');
  expect(await screen.findByText('Reorder at')).toBeTruthy();
});
test('managers see their staff without any way to change them', async () => {
  replies['GET /api/users'] = { ...team, users: [{ ...member, role: 'staff', warehouse_ids: [2] }] };
  await openAs('manager', '/users');
  await screen.findByText('Ada Staff');
  screen.getByRole('heading', { name: 'Staff' }); screen.getByRole('cell', { name: 'Depot' });
  expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
});
test('only managers and administrators can open customers', async () => {
  replies['GET /api/sales-orders'] = { orders: [] };
  await openAs('staff', '/sales-orders/customers');
  await screen.findByRole('heading', { name: 'Sales orders' });
  expect(screen.queryByRole('button', { name: 'Customers' })).toBeNull();
  expect(calls.some(call => call.url.startsWith('/api/customers'))).toBe(false);
  cleanup();
  replies['GET /api/customers'] = { customers: [] };
  await openAs('manager', '/sales-orders/customers');
  await screen.findByRole('heading', { name: 'Customers' });
});
test('managers receive deliveries but cannot order, or change products', async () => {
  replies['GET /api/purchase-orders'] = { orders: [placed] };
  replies['GET /api/purchase-orders/7'] = { order: placed };
  await openAs('manager', '/purchase-orders/new');
  await userEvent.click(await screen.findByRole('link', { name: 'PO-00007' }));
  await screen.findByRole('button', { name: 'Receive delivery' });
  expect(screen.queryByRole('button', { name: /^(Cancel|Close) order$/ })).toBeNull();
  cleanup();
  await openProducts('manager');
  for (const name of ['+ Add product', '⤴ Import CSV', `Edit ${payload}`]) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(calls.some(call => call.url.startsWith('/api/suppliers'))).toBe(false);
});
test('an administrator can see which warehouse is running low', async () => {
  const low = (id, warehouse_id, warehouse, available) => ({ id, name: `Item ${id}`, sku: `I-${id}`, available, reorder_level: 5, warehouse_id, warehouse });
  replies['GET /api/dashboard/low-stock'] = { total: 3, warehouses: [{ id: 2, name: 'Depot', low: 2 }, { id: 3, name: 'Shop', low: 1 }], products: [low(1, 2, 'Depot', 0), low(1, 3, 'Shop', 1), low(2, 2, 'Depot', 4)] };
  await openAs('admin', '/dashboard');
  const widget = within(await screen.findByRole('region', { name: 'Low stock items', busy: false }));
  await userEvent.selectOptions(await widget.findByLabelText('Show low stock in'), '3');
  expect(widget.getAllByRole('row').length).toBe(2);
  widget.getByRole('cell', { name: 'Shop' }); widget.getByRole('button', { name: 'Order stock' });
  await userEvent.click(screen.getByRole('button', { name: 'Low stock alerts' }));
  expect(screen.getByText('0 left').parentElement.textContent).toContain('Depot');
});
test('demo mode offers roles instead of a login form', async () => {
  replies['GET /api/demo'] = { accounts: [{ role: 'admin', name: 'Alex Morgan', description: 'Everything' }, { role: 'staff', name: 'Sam Taylor', description: 'One store' }] };
  replies['POST /api/demo/login'] = { status: 503, message: 'The demo data is missing.' };
  renderApp();
  await userEvent.click(await screen.findByRole('button', { name: 'Open as staff' }));
  expect((await screen.findByRole('alert')).textContent).toContain('The demo data is missing.');
  expect(screen.queryByLabelText('Password')).toBeNull();
  replies['POST /api/demo/login'] = { user: person('staff') };
  await userEvent.click(screen.getByRole('button', { name: 'Open as staff' }));
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(calls.filter(call => call.method === 'POST').at(-1).json).toEqual({ role: 'staff' });
});
test('the bell covers every warehouse a manager has, even when one has many low items', async () => {
  const low = (id, warehouse_id, available) => ({ id, name: `Item ${id}`, sku: `I-${id}`, available, reorder_level: 9, warehouse_id, warehouse: `W${warehouse_id}` });
  replies['GET /api/dashboard/low-stock'] = { total: 31, warehouses: [{ id: 2, name: 'W2', low: 30 }, { id: 3, name: 'W3', low: 1 }], products: [...Array.from({ length: 20 }, (_, id) => low(id + 1, 2, 0)), low(50, 3, 7)] };
  await openProducts('manager');
  await userEvent.click(screen.getByRole('button', { name: 'Low stock alerts' }));
  expect(screen.getByText('7 left').parentElement.textContent).toContain('W3');
  screen.getByText('The lowest 20 in each warehouse, out of 31 in all.');
  expect(calls.filter(call => call.url.includes('low')).map(call => call.url)).toEqual(['/api/dashboard/low-stock']);
});
