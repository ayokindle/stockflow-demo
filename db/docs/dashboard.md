# Dashboard

Four totals stay at the top. Below them are widgets that each person can arrange
for themselves.

| Widget | Shows |
|---|---|
| Stock value over time | Stock on hand at the end of each day, worked out from `stock_movements` |
| Stock by category | Units on hand: the five largest categories, and the rest as Other |
| Stock by warehouse | Units on hand in each warehouse |
| Low stock items | Products at or below their reorder level, checked in each warehouse |
| Recent activity | The latest 15 stock movements |
| Top movers | Products with the most units sold or taken out |

Stock value uses today's prices for every day, because earlier prices are not
stored. Changing a price therefore changes the whole chart. Archived products are
left out, and the last day always equals the Inventory value total. Top movers
does not count transfers or stock counts.

Low stock compares what is available in each warehouse with the product's reorder
level, so a warehouse that is running out shows up even if another has plenty. A
product counts once for each warehouse that is low. Only warehouses that have held
the product are checked. Administrators also see products that have never been
stocked. The total at the top and the bell use the same figures.

## Who sees what

Every figure uses the same warehouse access rules as the rest of StockFlow (see
[Warehouse access](warehouse-access.md)). Administrators see every warehouse, and
everyone else sees only those assigned to them. Choosing which widgets to show
never changes that.

## Layouts

**Customise** lets a person drag, resize, hide and show widgets, with a mouse,
touch or a keyboard. Widgets are in one column on a phone, where they can be
hidden but not moved.

Layouts are saved in `dashboard_layouts`, one row for each person. Without a row,
people get the default for their role, from `dashboard-layout.cjs`:

- **Admin:** every widget, starting with stock value
- **Manager:** every widget, starting with low stock and top movers
- **Staff:** stock value and stock by warehouse start hidden

**Reset to default** deletes the row when the layout is saved.

To add a widget, add its route to `dashboard.cjs`, its place for each role to
`dashboard-layout.cjs`, and its content to `frontend/src/dashboard/widgets.jsx`,
with the same id in all three. Saved layouts get it at the bottom.
