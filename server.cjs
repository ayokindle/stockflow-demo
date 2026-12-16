require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const sessionSecret = process.env.SESSION_SECRET?.trim() || 'development-only-secret';
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET?.trim()) {
  console.error('SESSION_SECRET is required in production. Set it in the hosting environment and restart.');
  process.exit(1);
}
const express = require('express');
const session = require('express-session');
const SessionStore = require('connect-pg-simple')(session);
const bcrypt = require('bcrypt');
const path = require('path');
const { Pool } = require('pg');
const nodemailer = require('nodemailer');

const mailer = nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 465, secure: (Number(process.env.SMTP_PORT) || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});
const sendMail = require('./email.cjs')({ smtp: mailer });

const app = express();
app.set('trust proxy', 1);
const port = process.env.PORT || 3001;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// Without this, losing an idle connection would stop the whole app.
pool.on('error', error => console.error('Database connection lost:', error.code || error.name));

app.use(require('./security-headers.cjs')());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'client')));
// Sessions are kept in the database, so a restart does not log anyone out. Only
// the API needs them. Expired ones are deleted about every 15 minutes.
app.use('/api', session({
  store: new SessionStore({ pool, tableName: 'user_sessions', errorLog: (text, error) => console.error(text, error?.code || error?.name) }),
  secret: sessionSecret,
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 24 * 7 }
}), (error, _req, res, next) => {
  if (error.status) return next(error); // Not from the sessions, such as JSON that can't be read.
  console.error('Session unavailable:', error.code || error.name);
  res.status(503).json({ message: error.code === '42P01' ? 'Logging in needs a database update. Ask your administrator to run db/update-tables.sql.' : 'The database is not available. Please try again in a moment.' });
});

// Before the account routes, because demo mode turns most of them off.
require('./demo.cjs').installDemo(app, { pool, userSession });
const auth = require('./auth.cjs');
const { issue: issueAuthEmail, validPassword, loginLimit } = auth(app, { pool, bcrypt, sendMail });
auth.installGoogleAuth(app, { pool, userSession, issueAuthEmail, bootstrapData, secret: sessionSecret });
app.use('/api', async (req, res, next) => {
  if (!req.session.user) return next();
  try {
    const { rows } = await pool.query('SELECT session_version, email_verified, is_active, role FROM users WHERE id=$1', [req.session.user.id]);
    const user = rows[0];
    if (!user || !user.is_active || !user.email_verified || (req.session.user.sessionVersion ?? 0) !== user.session_version) {
      return req.session.destroy(() => res.status(401).json({ message: 'Please log in again.' }));
    }
    req.session.user.role = user.role;
    next();
  } catch (error) { next(error); }
});

const requireAuth = (req, res, next) => req.session.user ? next() : res.status(401).json({ message: 'Please log in first.' });
const requireAdmin = (req, res, next) => req.session.user?.role === 'admin' ? next() : res.status(403).json({ message: 'Admin access required.' });
const warehouseAccess = require('./warehouse-access.cjs')(pool);
const requireMember = [requireAuth, warehouseAccess.requireApproval];
const requireManager = [requireAuth, (req, res, next) => ['admin', 'manager'].includes(req.session.user.role) ? next() : res.status(403).json({ message: 'Only administrators and managers can do this.' })];
require('./stock.cjs')(app, { pool, requireMember, warehouseAccess });
require('./users.cjs')(app, { pool, requireAuth, requireAdmin, requireManager, warehouseAccess, sendMail });
require('./purchase-orders.cjs')(app, { pool, requireManager, requireAdmin: [requireAuth, requireAdmin], warehouseAccess });
require('./sales-orders.cjs')(app, { pool, requireMember, requireManager, warehouseAccess });
require('./dashboard.cjs')(app, { pool, requireMember, warehouseAccess });
const installProducts = require('./products.cjs');
const { readBarcode, readVatCode, productRoute } = installProducts;
const { signedQuantity, RESERVED } = require('./stock-levels.cjs');
const { VAT_RATES, rateOf } = require('./vat.cjs');
installProducts(app, { pool, requireMember, requireAdmin: [requireAuth, requireAdmin] });

function userSession(user) { return ({ id: user.id, name: user.full_name, email: user.email, role: user.role, sessionVersion: user.session_version ?? 0 }); }

async function bootstrapData() {
  await pool.query(`INSERT INTO categories (name, colour) VALUES
    ('Electronics', '#2563eb'), ('Office supplies', '#16a34a'), ('Furniture', '#eab308'), ('Accessories', '#dc2626') ON CONFLICT (name) DO NOTHING`);
  await pool.query(`INSERT INTO warehouses (name, location) VALUES
    ('Main warehouse', 'London'), ('North depot', 'Manchester') ON CONFLICT (name) DO NOTHING`);
  await pool.query("UPDATE warehouses SET is_admin_only=TRUE WHERE name='Main warehouse'");
}

app.post('/api/auth/register', async (req, res) => {
  const { firstName, lastName, email, password, confirmPassword } = req.body;
  if (![firstName, lastName, email, password].every(value => typeof value === 'string' && value.trim())) return res.status(400).json({ message: 'First name, last name, email, and password are required.' });
  if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ message: 'Enter a valid email address.' });
  const fullName = `${firstName.trim()} ${lastName.trim()}`;
  if (fullName.length > 120) return res.status(400).json({ message: 'Your full name must be 120 characters or fewer.' });
  if (!validPassword(password)) return res.status(400).json({ message: 'Password must be at least 8 characters and include a letter and a number (maximum 72 bytes).' });
  if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const role = (await pool.query('SELECT COUNT(*)::int AS count FROM users')).rows[0].count === 0 ? 'admin' : 'staff';
    const result = await pool.query('INSERT INTO users (full_name, email, password_hash, role) VALUES ($1, LOWER($2), $3, $4) RETURNING id, full_name, email, role, session_version', [fullName.trim(), email.trim(), hash, role]);
    await bootstrapData();
    try { await issueAuthEmail(result.rows[0], 'email_verification'); }
    catch (error) {
      console.error('Signup email failed:', error.code || error.name);
      return res.status(201).json({ verificationRequired: true, message: 'Account created, but the verification email could not be sent. Use Resend verification email to try again.' });
    }
    res.status(201).json({ verificationRequired: true, message: 'Account created. Check your email to verify your account before logging in.' });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ message: 'An account with this email already exists.' });
    console.error(error); res.status(500).json({ message: 'Unable to create the account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (typeof req.body?.email !== 'string' || typeof req.body?.password !== 'string') return res.status(400).json({ message: 'Email and password are required.' });
  const { email } = req.body;
  const wait = loginLimit.wait(email, req.ip);
  if (wait) return res.status(429).json({ message: `Too many failed logins for this account. Try again in ${auth.waitText(wait)}, or use Forgot password.` });
  // Counted before the password check so simultaneous guesses cannot slip through.
  loginLimit.hit(email, req.ip);
  try {
    const result = await pool.query('SELECT * FROM users WHERE email = LOWER($1) AND is_active = TRUE', [req.body.email || '']);
    const user = result.rows[0];
    if (!user || !user.password_hash || !(await bcrypt.compare(req.body.password || '', user.password_hash))) return res.status(401).json({ message: 'Invalid email or password.' });
    loginLimit.clear(email, req.ip);
    if (!user.email_verified) return res.status(403).json({ code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email before logging in. Request a verification email to continue.' });
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.user = userSession(user); res.json({ user: req.session.user });
  } catch (error) { console.error(error); res.status(500).json({ message: 'Unable to log in.' }); }
});
app.post('/api/auth/logout', (req, res) => req.session.destroy(() => { res.clearCookie('connect.sid'); res.status(204).end(); }));
app.get('/api/auth/me', (req, res) => res.json({ user: req.session.user || null }));

app.get('/api/workspace', requireMember, async (_req, res) => {
  const result = await pool.query('SELECT * FROM workspace LIMIT 1');
  res.json({ workspace: result.rows[0] });
});

app.put('/api/workspace', requireAuth, requireAdmin, async (req, res) => {
  const { companyName, address, phone, vatNumber, currency, vatRegistered } = req.body;
  if (!companyName?.trim()) return res.status(400).json({ message: 'Company name is required.' });
  if (typeof vatRegistered !== 'boolean') return res.status(400).json({ message: 'Say whether the business is VAT registered.' });
  try {
    const result = await pool.query(`UPDATE workspace SET company_name=$1, address=$2, phone=$3, vat_number=$4, currency=$5, vat_registered=$6, updated_at=NOW() RETURNING *`,
      [companyName.trim(), address?.trim() || null, phone?.trim() || null, vatNumber?.trim() || null, currency || 'GBP', vatRegistered]);
    res.json({ workspace: result.rows[0] });
  } catch (error) { console.error(error); res.status(500).json({ message: 'Unable to save settings.' }); }
});

app.get('/api/options', requireMember, async (req, res) => {
  const access = warehouseAccess.accessibleWarehouseClause(req.session.user);
  const [categories, warehouses] = await Promise.all([pool.query('SELECT id, name, colour FROM categories ORDER BY name'), pool.query(`SELECT w.id, w.name FROM warehouses w WHERE ${access.sql} ORDER BY w.name`, access.values)]);
  res.json({ categories: categories.rows, warehouses: warehouses.rows, vatRates: VAT_RATES });
});

// Warehouses API
app.get('/api/warehouses', requireMember, async (req, res) => {
  const access = warehouseAccess.accessibleWarehouseClause(req.session.user);
  const result = await pool.query(`
    SELECT w.id, w.name, w.location, w.is_admin_only, w.created_at,
      COUNT(DISTINCT sm.product_id)::int AS product_count,
      COALESCE(SUM(${signedQuantity('sm.')}), 0)::int AS total_stock
    FROM warehouses w LEFT JOIN stock_movements sm ON sm.warehouse_id = w.id
    WHERE ${access.sql}
    GROUP BY w.id ORDER BY w.name`, access.values);
  res.json({ warehouses: result.rows });
});

app.get('/api/warehouses/:id/inventory', requireMember, productRoute('Unable to load the inventory', async (req, res) => {
  const warehouseId = Number(req.params.id);
  if (!(await warehouseAccess.requireAccess(req, res, warehouseId))) return;
  const warehouseResult = await pool.query('SELECT id, name, location FROM warehouses WHERE id = $1', [warehouseId]);
  if (!warehouseResult.rows.length) return res.status(404).json({ message: 'Warehouse not found.' });
  const inventory = await pool.query(`
    SELECT p.id, p.name, p.sku, p.unit_price, p.reorder_level, c.name AS category, c.colour,
      COALESCE(SUM(${signedQuantity('sm.')}), 0)::int AS stock,
      COALESCE(MAX(r.quantity), 0)::int AS reserved
    FROM products p LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN (${RESERVED}) r ON r.product_id = p.id AND r.warehouse_id = $1
    LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.warehouse_id = $1
    WHERE p.is_archived = FALSE GROUP BY p.id, c.name, c.colour ORDER BY p.name`, [warehouseId]);
  res.json({ warehouse: warehouseResult.rows[0], inventory: inventory.rows });
}));

app.get('/api/stock-transfers/history', requireMember, async (req, res) => {
  const access = warehouseAccess.accessibleWarehouseClause(req.session.user, 'wf');
  const destinationAccess = warehouseAccess.accessibleWarehouseClause(req.session.user, 'wt');
  const result = await pool.query(`
    SELECT p.name AS product, wf.name AS from_warehouse, wt.name AS to_warehouse,
      tout.quantity, u.full_name AS transferred_by, tout.created_at
    FROM stock_movements tout
    JOIN stock_movements tin ON tin.product_id = tout.product_id AND tin.movement_type = 'transfer_in'
      AND tin.created_at = tout.created_at AND tin.user_id IS NOT DISTINCT FROM tout.user_id
    JOIN products p ON p.id = tout.product_id
    JOIN warehouses wf ON wf.id = tout.warehouse_id
    JOIN warehouses wt ON wt.id = tin.warehouse_id
    LEFT JOIN users u ON u.id = tout.user_id
    WHERE tout.movement_type = 'transfer_out' AND ${access.sql} AND ${destinationAccess.sql}
    ORDER BY tout.created_at DESC LIMIT 20`, access.values);
  res.json({ transfers: result.rows });
});

app.post('/api/warehouses', requireAuth, requireAdmin, async (req, res) => {
  const { name, location } = req.body;
  if (!name?.trim()) return res.status(400).json({ message: 'Name is required.' });
  try {
    const result = await pool.query('INSERT INTO warehouses (name, location) VALUES ($1, $2) RETURNING id, name, location, created_at', [name.trim(), location?.trim() || null]);
    res.status(201).json({ warehouse: result.rows[0] });
  } catch (err) { if (err.code === '23505') return res.status(409).json({ message: 'A warehouse with this name already exists.' }); console.error(err); res.status(500).json({ message: 'Unable to save warehouse.' }); }
});

app.put('/api/warehouses/:id', requireAuth, requireAdmin, async (req, res) => {
  const { name, location } = req.body;
  if (!name?.trim()) return res.status(400).json({ message: 'Name is required.' });
  try {
    const result = await pool.query('UPDATE warehouses SET name=$1, location=$2 WHERE id=$3 RETURNING id, name, location, created_at', [name.trim(), location?.trim() || null, req.params.id]);
    if (!result.rows.length) return res.status(404).json({ message: 'Warehouse not found.' });
    res.json({ warehouse: result.rows[0] });
  } catch (err) { if (err.code === '23505') return res.status(409).json({ message: 'A warehouse with this name already exists.' }); console.error(err); res.status(500).json({ message: 'Unable to update warehouse.' }); }
});

app.get('/api/products', requireMember, productRoute('Unable to load products', async (req, res) => {
  const { search = '', category = '', warehouse = '', status = '', sort = 'name', direction = 'asc' } = req.query;
  const warehouseId = warehouse ? Number(warehouse) : null;
  if (warehouse && (!Number.isSafeInteger(warehouseId) || warehouseId < 1)) return res.status(400).json({ message: 'Provide a valid warehouse filter.' });
  if (req.session.user.role !== 'admin' && !(await warehouseAccess.requireAccess(req, res, warehouseId))) return;
  const sortFields = { name: 'p.name', sku: 'p.sku', category: 'c.name', price: 'p.unit_price', stock: 'stock' };
  const sortField = sortFields[sort] || sortFields.name;
  const sortDirection = direction === 'desc' ? 'DESC' : 'ASC';
  const result = await pool.query(`
    WITH stock AS (SELECT product_id, SUM(${signedQuantity()}) AS quantity FROM stock_movements WHERE $4::int IS NULL OR warehouse_id = $4 GROUP BY product_id),
         reserved AS (SELECT product_id, SUM(quantity) AS quantity FROM (${RESERVED}) held WHERE $4::int IS NULL OR warehouse_id = $4 GROUP BY product_id)
    SELECT p.id, p.name, p.sku, p.unit_price, p.reorder_level, p.is_archived, p.barcode, p.description, p.category_id, p.vat_code,
      c.name AS category, c.colour, ph.updated_at AS photo_updated_at,
      COALESCE(s.quantity, 0)::int AS stock, COALESCE(r.quantity, 0)::int AS reserved
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN product_photos ph ON ph.product_id = p.id
    LEFT JOIN stock s ON s.product_id = p.id
    LEFT JOIN reserved r ON r.product_id = p.id
    WHERE p.is_archived = FALSE
      AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.sku ILIKE '%' || $1 || '%' OR p.barcode LIKE '%' || $1 || '%')
      AND ($2 = '' OR c.id = $2::int)
      AND ($3 = '' OR ($3 = 'low' AND COALESCE(s.quantity, 0) - COALESCE(r.quantity, 0) <= p.reorder_level) OR ($3 = 'out' AND COALESCE(s.quantity, 0) - COALESCE(r.quantity, 0) <= 0))
    ORDER BY ${sortField} ${sortDirection}, p.id ASC`, [search, category, status, warehouseId]);
  res.json({ products: result.rows.map(product => ({ ...product, vat_rate: rateOf(product.vat_code) })) });
}));

app.post('/api/products/import', requireAuth, requireAdmin, productRoute('Unable to import products', async (req, res) => {
  // With `preview`, every row is checked but nothing is saved.
  const { csv, preview = false } = req.body;
  if (!csv?.trim()) return res.status(400).json({ message: 'No CSV data provided.' });
  const lines = csv.trim().split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
  if (lines.length < 2) return res.status(400).json({ message: 'CSV has no data rows.' });
  const headers = lines[0].toLowerCase().split(',').map(h => h.trim());
  const col = name => headers.indexOf(name);
  if (col('name') === -1) return res.status(400).json({ message: 'CSV must have a name column.' });
  if (col('unit_price') === -1) return res.status(400).json({ message: 'CSV must have a unit_price column.' });
  const { rows: cats } = await pool.query('SELECT id, LOWER(name) AS name FROM categories');
  const catMap = Object.fromEntries(cats.map(c => [c.name, c.id]));
  const validCats = cats.map(c => c.name);
  const { rows: existing } = preview ? await pool.query('SELECT sku, barcode FROM products') : { rows: [] };
  const takenSkus = new Set(existing.map(product => product.sku));
  const takenBarcodes = new Set(existing.map(product => product.barcode).filter(Boolean));
  let imported = 0; const errors = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',').map(c => c.trim().replace(/^"|"$/g, ''));
    const name = cells[col('name')]?.trim();
    if (!name) { errors.push(`Row ${i + 1}: name is required.`); continue; }
    if (name.length > 160) { errors.push(`Row ${i + 1}: name must be 160 characters or fewer.`); continue; }
    const rawPrice = col('unit_price') !== -1 ? cells[col('unit_price')]?.trim() : '';
    if (!rawPrice || isNaN(Number(rawPrice))) { errors.push(`Row ${i + 1}: unit_price is required and must be a number.`); continue; }
    if (!(Number(rawPrice) >= 0 && Number(rawPrice) < 1e10)) { errors.push(`Row ${i + 1}: unit_price must be between 0 and 9999999999.`); continue; }
    const rawCat = col('category') !== -1 ? cells[col('category')]?.trim().toLowerCase() : '';
    if (rawCat && !validCats.includes(rawCat)) { errors.push(`Row ${i + 1}: category "${cells[col('category')]?.trim()}" is not valid. Must be one of: ${cats.map(c => c.name).join(', ')}.`); continue; }
    const categoryId = catMap[rawCat] || null;
    const rawSku = col('sku') !== -1 ? cells[col('sku')]?.trim().toUpperCase() : '';
    const sku = rawSku || `SKU-${Date.now()}-${i}`;
    if (sku.length > 60) { errors.push(`Row ${i + 1}: SKU must be 60 characters or fewer.`); continue; }
    const rawReorder = col('reorder_level') !== -1 ? cells[col('reorder_level')]?.trim() : '';
    const reorderLevel = rawReorder ? Number(rawReorder) : 5;
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0 || reorderLevel > 2147483647) { errors.push(`Row ${i + 1}: reorder_level must be a whole number, 0 or more.`); continue; }
    const rawBarcode = col('barcode') !== -1 ? cells[col('barcode')]?.trim() : '';
    const rawVat = col('vat_rate') !== -1 ? cells[col('vat_rate')]?.trim() : '';
    let barcode, vatCode;
    try { barcode = readBarcode(rawBarcode); vatCode = readVatCode(rawVat || 'standard'); } catch (error) { errors.push(`Row ${i + 1}: ${error.message}`); continue; }
    if (preview) {
      if (takenSkus.has(sku)) errors.push(`Row ${i + 1}: SKU "${sku}" already exists.`);
      else if (takenBarcodes.has(barcode)) errors.push(`Row ${i + 1}: barcode "${rawBarcode}" already exists.`);
      else { takenSkus.add(sku); if (barcode) takenBarcodes.add(barcode); imported++; }
      continue;
    }
    try {
      await pool.query(`INSERT INTO products (name, sku, category_id, unit_price, reorder_level, barcode, vat_code) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [name, sku, categoryId, Number(rawPrice), reorderLevel, barcode, vatCode]);
      imported++;
    } catch (err) {
      if (err.code === '23505') errors.push(`Row ${i + 1}: ${err.constraint === 'products_barcode_key' ? `barcode "${rawBarcode}"` : `SKU "${sku}"`} already exists.`);
      else if (err.code === '42703') throw err;
      else { console.error(err); errors.push(`Row ${i + 1}: unexpected error.`); }
    }
  }
  res.json({ imported, skipped: errors.length, errors });
}));

// Products are archived rather than physically deleted because stock movements
// are an inventory audit trail and reference the product record.
app.delete('/api/products/:id', requireAuth, requireAdmin, async (req, res) => {
  const productId = Number(req.params.id);
  if (!Number.isSafeInteger(productId) || productId < 1) return res.status(400).json({ message: 'Provide a valid product.' });
  try {
    const result = await pool.query(`UPDATE products SET is_archived=TRUE, updated_at=NOW()
      WHERE id=$1 AND is_archived=FALSE RETURNING id, name`, [productId]);
    if (!result.rowCount) return res.status(404).json({ message: 'Product not found or already removed.' });
    res.json({ message: `${result.rows[0].name} was removed from active inventory.` });
  } catch (error) {
    console.error('Archive product failed:', error.code || error.name);
    res.status(500).json({ message: 'Unable to remove this product.' });
  }
});

// Archiving and restoring return the products that changed, so an undo only
// restores what that removal archived.
function installArchiveRoute(route, archive, done, failed) {
  app.post(route, requireAuth, requireAdmin, async (req, res) => {
    const { productIds } = req.body || {};
    if (!Array.isArray(productIds) || !productIds.length || productIds.length > 100 || new Set(productIds).size !== productIds.length || !productIds.every(id => Number.isSafeInteger(id) && id > 0)) {
      return res.status(400).json({ message: 'Select between 1 and 100 valid products.' });
    }
    try {
      const result = await pool.query(`UPDATE products SET is_archived=$2, updated_at=NOW()
        WHERE id = ANY($1::int[]) AND is_archived<>$2 RETURNING id`, [productIds, archive]);
      if (!result.rowCount) return res.status(404).json({ message: failed });
      res.json({ productIds: result.rows.map(product => product.id), message: `${result.rowCount} product${result.rowCount === 1 ? '' : 's'} ${done}.` });
    } catch (error) {
      console.error(`${route} failed:`, error.code || error.name);
      res.status(500).json({ message: 'Unable to update the selected products.' });
    }
  });
}
installArchiveRoute('/api/products/archive', true, 'removed from active inventory', 'The selected products were already removed or no longer exist.');
installArchiveRoute('/api/products/restore', false, 'restored', 'The selected products were already restored or no longer exist.');

// client/ is generated from frontend/ by `npm run build`.
app.get('/{*splat}', (_req, res) => res.sendFile(path.join(__dirname, 'client', 'index.html')));
module.exports = app.listen(port, () => console.log(`StockFlow running at http://localhost:${port}`));
