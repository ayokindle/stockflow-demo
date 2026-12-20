# StockFlow demo

StockFlow is an inventory management system for a shop with several stock locations. It tracks products, suppliers, purchases, sales and stock from one dashboard.

**Try it live:** [stockflows.top](https://stockflows.top)  
**Email:** `demo@stockflows.top` · **Password:** `Test12User34==`

The live login is a manager account that everyone shares, so please don't enter real personal details. Its data is reset from time to time.

![The live dashboard, with stock by category and warehouse, stock value over time and low stock items](docs/screenshots/dashboard.png)

*The live app. The copy in this repo has an earlier dashboard design.*

You can also run the demo on your own computer. It comes with a year of trading for Greenway Grocers, a made-up business with a main warehouse and three stores, and you choose a role instead of creating an account.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or later and [PostgreSQL](https://www.postgresql.org).

```bash
npm install
npm run build
cp .env.example .env    # then put your PostgreSQL password in DATABASE_URL
npm run demo:data       # creates the stockflow_demo database and fills it
npm start
```

Open http://localhost:3002 and choose a role:

| Role | Can use |
|---|---|
| **Administrator** | Everything: products, suppliers, orders, users and settings |
| **Manager** | Stock, transfers, deliveries, sales and customers for two stores |
| **Staff** | Stock and walk-in sales in one store |

Change whatever you like. `npm run demo:data` puts everything back, with dates that lead up to today. It also logs everyone out.

### Things to try

- As the **administrator**, open the part-received order on Purchase orders and receive the rest. The stock value and low stock change with it.
- As the **manager**, receive the dairy delivery waiting for the Portsmouth store.
- Confirm a draft sale and see its stock become reserved, so it can't be sold twice.
- Choose **Customise** on the dashboard to move, resize and hide widgets.
- Open the same pages as **staff** to see what each role is shown.

| Choosing a role | Purchase orders |
|---|---|
| ![Three buttons: open as administrator, manager or staff](docs/screenshots/choose-a-role.png) | ![A list of purchase orders with their status](docs/screenshots/purchase-orders.png) |

## Features

- **Products:** photos, barcodes, categories, CSV import with a preview, and search by name, SKU or scanned barcode
- **Dashboard:** charts of stock value, categories, warehouses and top movers, in a layout each person can drag, resize and save
- **Stock:** levels for each warehouse, transfers and low stock alerts
- **Purchase orders:** order from suppliers and receive full or part deliveries
- **Sales orders:** customers or walk-in sales, with stock reserved when an order is confirmed
- **UK VAT:** a rate for each product, with the VAT shown on every order
- **Accounts:** email verification, password reset, Google sign-in, and admin, manager and staff roles limited to their own warehouses

## Engineering highlights

- **Stock can't be oversold.** Changes to a product's stock run in a transaction that locks the product, so two sales confirmed at the same moment can't both take the last item.
- **Stock is never stored as a number.** It is worked out from a history of movements, and reservations from confirmed orders, so the figures always have an explanation.
- **Permissions are enforced on the server,** for each role and warehouse. The front end only decides what to show.
- **Safe database updates.** One script brings any earlier version of the database up to date, and can be run again without harm.
- **Tests run on the server and the front end.** GitHub runs all of them on every push.

## How demo mode works

- `DEMO_MODE=true` replaces the login with a choice of roles. Signing up, emails, password resets, changes to users and photo uploads are turned off, because visitors share the same accounts.
- The server won't start in demo mode, and `demo:data` won't run, unless the database has `demo` in its name. `demo:data` empties StockFlow's tables first, so this protects real ones.
- The sample data follows the same rules as the app. Stock never goes below zero, every delivery and sale has matching stock movements, and people only work in their own warehouses.
- Each visitor can make up to 150 changes in 15 minutes, so a script can't fill a hosted demo. See [Hosting the demo](docs/hosting.md).
- People, businesses, email addresses and phone numbers are made up. Barcodes use numbers kept for use inside a shop.

## Technology

| Layer | Technology |
|---|---|
| Server | Node.js, Express 5 |
| Database | PostgreSQL |
| Front end | React 19, Vite, Mantine, Recharts, react-grid-layout |
| Login | express-session with sessions in PostgreSQL, bcrypt, optional Google sign-in (off in the demo) |
| Tests | Node's test runner, Vitest, Testing Library |

`npm test` runs all the tests. How each feature works is described in [db/docs](db/docs).

## Database Schema

### Tables

| Table | Purpose |
|---|---|
| `users` | Authentication and role management |
| `categories` | Product groupings with hex colour |
| `suppliers` | Supplier contact records |
| `warehouses` | Physical stock locations |
| `products` | Catalogue items with SKU, barcode, price, VAT rate, reorder level |
| `product_photos` | One JPEG photo for each product that has one |
| `stock_movements` | Append-only ledger; stock is always derived via SUM |
| `purchase_orders` | Orders to suppliers, with status and totals |
| `purchase_order_items` | Products on each order: ordered, received, unit cost |
| `customers` | Customer contact records |
| `sales_orders` | Sales, with status, payment method and totals |
| `sales_order_items` | Products on each sale: quantity and unit price |
| `user_sessions` | Who is logged in. Rows are deleted after they expire |
| `dashboard_layouts` | Each person's dashboard layout, as JSON |
| `workspace` | Single-row company settings (name, currency, VAT registration) |

### Key Conventions
- All tables have `id SERIAL PRIMARY KEY` and `created_at TIMESTAMPTZ`
- Stock quantity is never stored — always computed with a CTE:
```sql
SUM(CASE WHEN movement_type IN ('stock_in', 'transfer_in', 'adjustment_in') THEN quantity ELSE -quantity END)
```
- Reserved stock is not stored either. It is the total of confirmed sales orders (`stock-levels.cjs`)
- Products use `is_archived = FALSE` soft delete — never hard-deleted
- SKUs are always stored uppercase
- Money values use `NUMERIC(12, 2)` with `CHECK (value >= 0)`

## API Routes

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/register` | No | Create account (first user becomes admin) |
| POST | `/api/auth/login` | No | Start session |
| POST | `/api/auth/logout` | No | Destroy session |
| GET | `/api/auth/me` | No | Return current session user or null |
| GET | `/api/demo` | No | Demo roles to choose from |
| POST | `/api/demo/login` | No | Open the demo as one of them |
| GET | `/api/options` | Yes | Categories and warehouses for form selects |
| GET | `/api/workspace` | Yes | Get workspace settings |
| PUT | `/api/workspace` | Yes + Admin | Update workspace settings |
| GET | `/api/products` | Yes | Filtered product list with computed stock |
| POST | `/api/products` | Yes + Admin | Create product |
| PUT | `/api/products/:id` | Yes + Admin | Update a product |
| GET | `/api/products/:id/photo` | Yes | Product photo (JPEG) |
| PUT, DELETE | `/api/products/:id/photo` | Yes + Admin | Replace or remove the photo |
| POST | `/api/products/import` | Yes + Admin | Bulk import products via CSV |
| POST | `/api/products/:id/movements` | Yes | Record a stock movement |
| GET | `/api/warehouses` | Yes | List warehouses with stock totals |
| GET | `/api/warehouses/:id/inventory` | Yes | Inventory for a specific warehouse |
| POST | `/api/warehouses` | Yes + Admin | Create warehouse |
| PUT | `/api/warehouses/:id` | Yes + Admin | Update warehouse |
| GET | `/api/stock-transfers/history` | Yes | Recent transfer history |
| POST | `/api/stock-transfers` | Yes | Transfer stock between warehouses |
| GET | `/api/dashboard` | Yes | Totals at the top of the dashboard |
| GET | `/api/dashboard/stock-value?days=` | Yes | Stock value for each day (30, 90 or 365) |
| GET | `/api/dashboard/stock-by-category` | Yes | Units in the top five categories, and the rest |
| GET | `/api/dashboard/stock-by-warehouse` | Yes | Units and value in each warehouse |
| GET | `/api/dashboard/low-stock` | Yes | Products to restock in each warehouse |
| GET | `/api/dashboard/activity` | Yes | Latest stock movements |
| GET | `/api/dashboard/top-movers?days=` | Yes | Products with the most units out |
| GET, PUT, DELETE | `/api/dashboard/layout` | Yes | Your own layout: read, save or reset |
| GET, POST | `/api/suppliers` | Yes + Admin | List or add suppliers |
| PUT | `/api/suppliers/:id` | Yes + Admin | Update a supplier |
| GET | `/api/purchase-orders`, `/api/purchase-orders/:id` | Yes + Manager | List orders or open one |
| POST | `/api/purchase-orders` | Yes + Admin | Create a draft |
| PUT | `/api/purchase-orders/:id` | Yes + Admin | Edit a draft |
| POST | `/api/purchase-orders/:id/place` | Yes + Admin | Place a draft |
| POST | `/api/purchase-orders/:id/receive` | Yes + Manager | Record a delivery and add it to stock |
| POST | `/api/purchase-orders/:id/cancel` | Yes + Admin | Cancel before anything arrives |
| POST | `/api/purchase-orders/:id/close` | Yes + Admin | End a part-received order |
| GET, POST | `/api/customers` | Yes + Manager | List or add customers |
| PUT | `/api/customers/:id` | Yes + Manager | Update a customer |
| GET, POST | `/api/sales-orders` | Yes | List orders or create a draft |
| GET, PUT | `/api/sales-orders/:id` | Yes | Open an order or edit a draft |
| POST | `/api/sales-orders/:id/confirm` | Yes | Confirm a draft |
| POST | `/api/sales-orders/:id/fulfil` | Yes | Take the order out of stock |
| POST | `/api/sales-orders/:id/cancel` | Yes | Cancel before it is fulfilled |

"Manager" routes also allow administrators. See [Dashboard](db/docs/dashboard.md), [VAT](db/docs/vat.md), [Product photos and barcodes](db/docs/product-photos-and-barcodes.md), [Purchase orders](db/docs/purchase-orders.md) and [Sales orders](db/docs/sales-orders.md).

## Future development

StockFlow works as it is, and could be developed further:

- **Shop API:** limited access for other apps, each with its own key
- **Online shop:** customers browse the same products, photos and stock, with unpaid orders releasing their stock after a time limit
- **Self-checkout:** scan a barcode or choose a product by its photo, then pay
- **Card payments and refunds** through a payment provider
- **Products sold by weight,** such as loose fruit
- **Sales and VAT reports**
- **Mobile app** for stock counts and deliveries
