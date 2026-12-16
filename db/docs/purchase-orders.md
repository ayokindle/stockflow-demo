# Purchase orders

Administrators manage suppliers and order stock from them. Managers see the
orders coming to their assigned warehouses and record what arrives, but cannot
create, change, cancel or close an order. Staff have no access.

## How an order moves along

| Shown as | Stored status | What can happen next |
|---|---|---|
| Draft | `draft` | Edit, place or cancel |
| Ordered | `sent` | Receive a delivery or cancel |
| Part received | `sent` | Receive the rest, or close the order if the rest will never arrive |
| Received | `received` | Nothing |
| Closed short | `received` | Nothing. Some of the order never arrived |
| Cancelled | `cancelled` | Nothing |

- Each order is delivered to one warehouse. Receiving a delivery adds a
  `stock_in` movement there for each product, with the order number as its note.
- Placing an order does not contact the supplier.
- Costs exclude VAT, which is added at each product's rate when the order is
  saved. See [VAT](vat.md).
- A delivery is refused if the order changed after the page was opened, so
  sending the same delivery twice cannot add the stock twice.
