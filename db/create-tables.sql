CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255),
  google_sub VARCHAR(255) UNIQUE,
  CONSTRAINT users_auth_method_check CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
  role VARCHAR(20) NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'manager', 'staff')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  session_version INTEGER NOT NULL DEFAULT 0,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE auth_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('email_verification', 'password_reset')),
  token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, purpose),
  CHECK (expires_at > created_at)
);

CREATE INDEX auth_tokens_expires_idx ON auth_tokens(expires_at);

-- Who is logged in. connect-pg-simple reads and writes these rows, and deletes
-- them once they expire. `sess` must stay JSON, and `sid` must stay the key.
CREATE TABLE user_sessions (
  sid VARCHAR PRIMARY KEY,
  sess JSON NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);

CREATE INDEX user_sessions_expire_idx ON user_sessions(expire);

CREATE TABLE categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  colour VARCHAR(7) NOT NULL DEFAULT '#f97316',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE suppliers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  contact_name VARCHAR(120),
  email VARCHAR(150),
  phone VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE warehouses (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  location VARCHAR(180),
  is_admin_only BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE user_warehouse_access (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, warehouse_id)
);

CREATE INDEX user_warehouse_access_warehouse_idx ON user_warehouse_access(warehouse_id);

CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  sku VARCHAR(60) NOT NULL UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
  description TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- EAN-8 or EAN-13. A 12-digit UPC is stored with a leading 0.
  barcode VARCHAR(13) UNIQUE CHECK (barcode ~ '^([0-9]{8}|[0-9]{13})$'),
  -- The percentages are in vat.cjs. unit_price includes the VAT.
  vat_code VARCHAR(10) NOT NULL DEFAULT 'standard' CHECK (vat_code IN ('standard', 'reduced', 'zero', 'exempt'))
);

-- Kept apart from products so that listing products never reads the images.
CREATE TABLE product_photos (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE stock_movements (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  movement_type VARCHAR(20) NOT NULL CHECK (movement_type IN ('stock_in', 'stock_out', 'adjustment', 'adjustment_in', 'transfer_in', 'transfer_out')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  note VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 'sent' means the order was placed. It stays 'sent' while deliveries are
-- incomplete; purchase_order_items shows how much has arrived.
CREATE TABLE purchase_orders (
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
CREATE TABLE purchase_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity_ordered INTEGER NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INTEGER NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
  unit_cost NUMERIC(12, 2) NOT NULL,
  line_total NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- The product's VAT when the order was saved. unit_cost excludes it.
  vat_code VARCHAR(10),
  vat_rate NUMERIC(5, 2)
);

-- password_hash is for a future online shop. Nothing in StockFlow sets it yet.
CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(150) UNIQUE,
  phone VARCHAR(40),
  address TEXT,
  password_hash VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Who added them. Managers use this to find customers who have not ordered yet.
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- 'pending' is a draft. Stock leaves the warehouse when an order is 'fulfilled'.
-- Orders made in StockFlow are 'pos'; 'online' is for a future online shop.
-- An order without a customer is a walk-in sale.
CREATE TABLE sales_orders (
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
CREATE TABLE sales_order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL,
  line_total NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- The product's VAT when the order was saved. unit_price includes it. Empty
  -- when the business was not VAT registered.
  vat_code VARCHAR(10),
  vat_rate NUMERIC(5, 2)
);

-- Where each person has put their dashboard widgets. People without a row get
-- their role's default, from dashboard-layout.cjs.
CREATE TABLE dashboard_layouts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  layout JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workspace (
  id SERIAL PRIMARY KEY,
  company_name VARCHAR(150) NOT NULL DEFAULT 'My Company',
  address TEXT,
  phone VARCHAR(40),
  vat_number VARCHAR(40),
  currency VARCHAR(10) NOT NULL DEFAULT 'GBP',
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 20, -- No longer used. Each product has its own VAT.
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  vat_registered BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO workspace (company_name) VALUES ('My Company');

CREATE INDEX products_category_idx ON products(category_id);
CREATE INDEX movements_product_warehouse_idx ON stock_movements(product_id, warehouse_id);
CREATE INDEX movements_created_idx ON stock_movements(created_at DESC);
CREATE INDEX purchase_orders_supplier_idx ON purchase_orders(supplier_id);
CREATE INDEX purchase_orders_status_idx ON purchase_orders(status);
CREATE INDEX purchase_items_order_idx ON purchase_order_items(order_id);
CREATE INDEX sales_orders_customer_idx ON sales_orders(customer_id);
CREATE INDEX sales_orders_status_idx ON sales_orders(status);
CREATE INDEX sales_orders_created_idx ON sales_orders(created_at DESC);
CREATE INDEX sales_items_order_idx ON sales_order_items(order_id);
CREATE INDEX sales_items_product_idx ON sales_order_items(product_id);
