-- Brings an existing StockFlow database up to date. Back it up first, then run
-- this whole file as the owner of the tables. It is safe to run again: anything
-- already there is skipped, and no products, stock, orders or accounts are lost.
-- If any part fails, nothing is changed.
--
-- A new, empty database needs create-tables.sql instead. Later changes to the
-- tables go in both files.
BEGIN;

-- == Email verification and password reset ==
-- Accounts that exist when this is first added count as verified.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ALTER COLUMN email_verified SET DEFAULT FALSE;

-- Store SHA-256 hashes only, never the tokens sent in emails.
-- Reissuing a token replaces the row for that user and purpose.
-- The server must check expiry and delete a token atomically when consuming it.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('email_verification', 'password_reset')),
  token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, purpose),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS auth_tokens_expires_idx ON auth_tokens(expires_at);

-- == Google sign-in ==
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users(google_sub);
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='users'::regclass AND conname='users_auth_method_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_auth_method_check CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL);
  END IF;
END $$;

-- == Warehouse access ==
-- 'Main warehouse' is restricted to administrators when this is first added. A
-- later run leaves your warehouses as they are.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'warehouses' AND column_name = 'is_admin_only') THEN
    ALTER TABLE warehouses ADD COLUMN is_admin_only BOOLEAN NOT NULL DEFAULT FALSE;
    UPDATE warehouses SET is_admin_only = TRUE WHERE name = 'Main warehouse';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS user_warehouse_access (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, warehouse_id)
);

CREATE INDEX IF NOT EXISTS user_warehouse_access_warehouse_idx ON user_warehouse_access(warehouse_id);

-- == Stock adjustments ==
-- 'adjustment_in' increases stock. 'adjustment' still means a decrease.
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('stock_in', 'stock_out', 'adjustment', 'adjustment_in', 'transfer_in', 'transfer_out'));

-- == Purchase orders ==
CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  contact_name VARCHAR(120),
  email VARCHAR(150),
  phone VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 'sent' means the order was placed. It stays 'sent' while deliveries are
-- incomplete; purchase_order_items shows how much has arrived.
CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  order_number VARCHAR(30) NOT NULL UNIQUE,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'received', 'cancelled')),
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  expected_at DATE,
  received_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Every item on an order has the same warehouse_id: where it will be delivered.
CREATE TABLE IF NOT EXISTS purchase_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity_ordered INTEGER NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INTEGER NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
  unit_cost NUMERIC(12, 2) NOT NULL,
  line_total NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS purchase_orders_supplier_idx ON purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS purchase_orders_status_idx ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS purchase_items_order_idx ON purchase_order_items(order_id);

-- == Sales orders ==
-- password_hash is for a future online shop. Nothing in StockFlow sets it yet.
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(150) UNIQUE,
  phone VARCHAR(40),
  address TEXT,
  password_hash VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 'pending' is a draft. Stock leaves the warehouse when an order is 'fulfilled'.
-- Orders made in StockFlow are 'pos'; 'online' is for a future online shop.
-- An order without a customer is a walk-in sale.
CREATE TABLE IF NOT EXISTS sales_orders (
  id SERIAL PRIMARY KEY,
  order_number VARCHAR(30) NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  served_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  order_type VARCHAR(10) NOT NULL CHECK (order_type IN ('pos', 'online')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'fulfilled', 'cancelled')),
  payment_method VARCHAR(20) CHECK (payment_method IN ('cash', 'card', 'transfer', 'other')),
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  note TEXT,
  fulfilled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Every item on an order has the same warehouse_id: where its stock comes from.
CREATE TABLE IF NOT EXISTS sales_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL,
  line_total NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS sales_orders_customer_idx ON sales_orders(customer_id);
CREATE INDEX IF NOT EXISTS sales_orders_status_idx ON sales_orders(status);
CREATE INDEX IF NOT EXISTS sales_orders_created_idx ON sales_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS sales_items_order_idx ON sales_order_items(order_id);
CREATE INDEX IF NOT EXISTS sales_items_product_idx ON sales_order_items(product_id);

-- == Product photos and barcodes ==
-- EAN-8 or EAN-13. A 12-digit UPC is stored with a leading 0.
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode VARCHAR(13) UNIQUE CHECK (barcode ~ '^([0-9]{8}|[0-9]{13})$');

-- Kept apart from products so that listing products never reads the images.
CREATE TABLE IF NOT EXISTS product_photos (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- == VAT ==
-- Products start at the standard rate, and their price now includes the VAT.
-- Orders saved before this keep their totals, where tax was added on top.
ALTER TABLE products ADD COLUMN IF NOT EXISTS vat_code VARCHAR(10) NOT NULL DEFAULT 'standard' CHECK (vat_code IN ('standard', 'reduced', 'zero', 'exempt'));
ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS vat_code VARCHAR(10);
ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2);
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS vat_code VARCHAR(10);
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2);

-- A workspace that charged 0% tax starts as not VAT registered. A later run
-- leaves the setting as it is.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'workspace' AND column_name = 'vat_registered') THEN
    ALTER TABLE workspace ADD COLUMN vat_registered BOOLEAN NOT NULL DEFAULT TRUE;
    UPDATE workspace SET vat_registered = FALSE WHERE tax_rate = 0;
  END IF;
END $$;

-- == Dashboard layouts ==
-- Where each person has put their dashboard widgets. People without a row get
-- their role's default, from dashboard-layout.cjs.
CREATE TABLE IF NOT EXISTS dashboard_layouts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  layout JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- == Customers for each manager ==
-- Who added them. Managers use this to find customers who have not ordered yet.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- == Sessions ==
-- Who is logged in. connect-pg-simple reads and writes these rows, and deletes
-- them once they expire. `sess` must stay JSON, and `sid` must stay the key.
CREATE TABLE IF NOT EXISTS user_sessions (
  sid VARCHAR PRIMARY KEY,
  sess JSON NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS user_sessions_expire_idx ON user_sessions(expire);

COMMIT;
