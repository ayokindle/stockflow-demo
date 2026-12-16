# Warehouse access

New managers and staff have no warehouse access until an administrator gives
them some.

Log in as an administrator and open **Users**. Choose
**Edit** beside each staff member, pick one warehouse, then click Save changes.
Active staff must have exactly one assignment; an inactive account may have
none. A manager can have several assignments. Administrators access every
warehouse automatically, so they have nothing to choose. Main warehouse is for
admins only, so it is not offered.

The server checks access for warehouse lists, warehouse inventory, options,
stock adjustments, transfers, product stock filtering, dashboard stock metrics,
and transfer history. A direct API request cannot grant access to Main warehouse
or an unassigned warehouse. Access, role, and status changes revoke the affected
user's sessions.

Staff cannot use the stock-transfer page because a transfer requires access to
both locations. Managers can transfer stock only between warehouses assigned to
them. Product records remain a shared catalogue; non-admin product stock is
always queried for one permitted warehouse at a time.
