const express = require('express');
const { Refused, positiveInt, optionalText, routeWrapper } = require('./order-helpers.cjs');
const { VAT_RATES } = require('./vat.cjs');

const productRoute = routeWrapper('Products need a database update. Ask your administrator to run db/update-tables.sql.');
const MAX_INT = 2147483647;
const MAX_PRICE = 9999999999.99; // NUMERIC(12, 2)

// Checks a printed EAN-8, UPC (12 digits) or EAN-13 barcode, including its last
// digit, which catches typing mistakes. A UPC is stored as an EAN-13 with a
// leading 0, because scanners report the same code either way.
function readBarcode(value) {
  const digits = String(value ?? '').replace(/[\s-]/g, '');
  if (!digits) return null;
  if (!/^(\d{8}|\d{12,13})$/.test(digits)) throw new Refused(400, 'The barcode must be 8, 12 or 13 digits.');
  const sum = [...digits].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  if (sum % 10) throw new Refused(400, 'This barcode is not valid. Check it for a mistyped digit.');
  return digits.length === 12 ? `0${digits}` : digits;
}

// Accepts a code, or a percentage from a CSV file. 0 means zero-rated.
function readVatCode(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/(-rated|\s*%)$/, '');
  const match = VAT_RATES.find(vat => vat.code === text) || (/^\d+(\.0+)?$/.test(text) && VAT_RATES.find(vat => vat.rate === Number(text)));
  if (!match) throw new Refused(400, 'The VAT rate must be standard (20), reduced (5), zero (0) or exempt.');
  return match.code;
}

function readNumber(value, fallback, valid, message) {
  const number = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!valid(number)) throw new Refused(400, message);
  return number;
}

// Returns the values in the order both queries below use them.
function readProduct(body, isNew) {
  const name = optionalText(body?.name), sku = optionalText(body?.sku)?.toUpperCase(), description = optionalText(body?.description);
  const categoryId = positiveInt(body?.categoryId);
  if (!name || !sku || (isNew && !categoryId)) throw new Refused(400, isNew ? 'Name, SKU, and category are required.' : 'Name and SKU are required.');
  if (body.categoryId && !categoryId) throw new Refused(400, 'Choose a valid category.');
  if (name.length > 160) throw new Refused(400, 'The name must be 160 characters or fewer.');
  if (sku.length > 60) throw new Refused(400, 'The SKU must be 60 characters or fewer.');
  const price = readNumber(body.unitPrice, 0, number => number >= 0 && number <= MAX_PRICE, 'Enter a unit price of 0 or more.');
  const reorderLevel = readNumber(body.reorderLevel, 0, number => Number.isInteger(number) && number >= 0 && number <= MAX_INT, 'The low stock threshold must be a whole number, 0 or more.');
  return [name, sku, categoryId, price, reorderLevel, description, readBarcode(body.barcode), readVatCode(body.vatCode ?? (isNew ? 'standard' : ''))];
}

function installProducts(app, { pool, requireMember, requireAdmin }) {
  // Turns a rejected SKU, barcode or category into a message the user can act on.
  async function save(sql, values) {
    try { return await pool.query(sql, values); }
    catch (error) {
      if (error.code === '23503') throw new Refused(400, 'This category no longer exists.');
      if (error.code !== '23505') throw error;
      if (error.constraint !== 'products_barcode_key') throw new Refused(409, 'This SKU already exists.');
      const { rows: [other] } = await pool.query('SELECT name, is_archived FROM products WHERE barcode=$1', [values[6]]);
      throw new Refused(409, other ? `This barcode already belongs to ${other.name}${other.is_archived ? ', which was removed' : ''}.` : 'This barcode is already in use.');
    }
  }
  const productId = req => {
    const id = positiveInt(req.params.id);
    if (!id) throw new Refused(400, 'Provide a valid product.');
    return id;
  };
  const notFound = () => new Refused(404, 'Product not found. It may have been removed.');

  app.post('/api/products', requireAdmin, productRoute('Unable to save product', async (req, res) => {
    const { rows } = await save(`INSERT INTO products (name, sku, category_id, unit_price, reorder_level, description, barcode, vat_code)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, readProduct(req.body, true));
    res.status(201).json({ product: rows[0] });
  }));

  // Orders keep the price they were saved with, so a new price only affects new ones.
  app.put('/api/products/:id', requireAdmin, productRoute('Unable to save product', async (req, res) => {
    const id = productId(req);
    const { rows } = await save(`UPDATE products SET name=$1, sku=$2, category_id=$3, unit_price=$4, reorder_level=$5, description=$6, barcode=$7, vat_code=$8, updated_at=NOW()
      WHERE id=$9 AND is_archived=FALSE RETURNING id`, [...readProduct(req.body, false), id]);
    if (!rows.length) throw notFound();
    res.json({ product: rows[0] });
  }));

  // The browser shrinks each photo and converts it to JPEG before sending it.
  const photoBody = express.raw({ type: 'image/jpeg', limit: '1mb' });
  const readPhoto = (req, res, next) => photoBody(req, res, error => {
    if (!error) return next();
    res.status(error.status === 413 ? 413 : 400).json({ message: error.status === 413 ? 'The photo must be smaller than 1 MB.' : 'The photo could not be read. Please try again.' });
  });
  app.put('/api/products/:id/photo', requireAdmin, readPhoto, productRoute('Unable to save the photo', async (req, res) => {
    const id = productId(req);
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) throw new Refused(400, 'The photo must be a JPEG image.');
    const { rowCount } = await pool.query(`INSERT INTO product_photos (product_id, data)
      SELECT id, $2 FROM products WHERE id=$1 AND is_archived=FALSE
      ON CONFLICT (product_id) DO UPDATE SET data=EXCLUDED.data, updated_at=NOW()`, [id, req.body]);
    if (!rowCount) throw notFound();
    res.json({ message: 'Photo saved.' });
  }));
  app.delete('/api/products/:id/photo', requireAdmin, productRoute('Unable to remove the photo', async (req, res) => {
    await pool.query('DELETE FROM product_photos WHERE product_id=$1', [productId(req)]);
    res.json({ message: 'Photo removed.' });
  }));
  app.get('/api/products/:id/photo', requireMember, productRoute('Unable to load the photo', async (req, res) => {
    const { rows } = await pool.query('SELECT data FROM product_photos WHERE product_id=$1', [productId(req)]);
    if (!rows.length) throw new Refused(404, 'This product has no photo.');
    // `v` changes with the photo, so that address can be kept by the browser.
    res.set('Cache-Control', req.query.v ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    res.type('image/jpeg').send(rows[0].data);
  }));
}

module.exports = Object.assign(installProducts, { readBarcode, readVatCode, productRoute });
