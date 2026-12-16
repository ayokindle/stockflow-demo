# Sales orders

Record a sale and take its products out of stock. Administrators, managers and
staff can all use sales orders, but managers and staff only see and create
orders for their assigned warehouses.

## Who can see customers

- **Administrators** see and edit every customer.
- **Managers** see and edit customers who have ordered from their warehouses,
  and any they added who have not ordered yet.
- **Staff** cannot see the customer list or choose a customer, so their sales are
  walk-in sales. An order shows its customer's name, but no other details.

## How an order moves along

| Shown as | Stored status | What can happen next |
|---|---|---|
| Draft | `pending` | Edit, confirm or cancel |
| Confirmed | `confirmed` | Fulfil or cancel |
| Fulfilled | `fulfilled` | Nothing |
| Cancelled | `cancelled` | Nothing |

- Stock leaves the warehouse when an order is fulfilled. Each product gets a
  `stock_out` movement with the order number as its note.
- Confirming an order reserves its stock, so it needs enough that no other order
  has reserved. If any product is short, the order stays a draft.
- Reserved stock is still on the shelf, so it counts as in stock, but it can't be
  sold, transferred or removed. Cancelling the order makes it available again.
- Low stock alerts use what is available, not what is on the shelf.
- A downward stock adjustment can go below what is reserved, because it records
  what is really there. Some confirmed orders may then be short. They can be
  fulfilled once more stock arrives, or cancelled.
- The whole order is fulfilled at once. If any product is short, nothing is
  taken, so stock cannot go below zero.
- A confirmed order holds its stock until someone fulfils or cancels it. There is
  no time limit yet. Online orders will need one.
- The price starts as the product's price and can be changed on the order. It
  includes VAT. See [VAT](vat.md).
- An order without a customer is a walk-in sale.
- Refunds and returns are not recorded. Put returned items back with a stock
  adjustment on the Products page.
