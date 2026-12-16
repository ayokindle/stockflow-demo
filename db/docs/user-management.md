# Admin user management

Log in as an admin and select **Users** in the sidebar. Search by name or email,
choose Admin, Manager, or Staff, choose Active or Inactive, and click Save in
that user's row. The page also displays email verification status.

Managers see a read-only **Staff** page instead. It lists the staff assigned to
their own warehouses, without other managers, administrators or warehouses. Staff
cannot see any list of users.

API routes:
- GET /api/users lists safe account fields (no password hashes or tokens):
  everyone for an admin, and their own staff for a manager.
- PATCH /api/users/:id is admin-only. It accepts JSON with role, boolean isActive
  and warehouseIds.

Changes revoke the affected user's existing sessions by incrementing
session_version. On their next API request the session is rejected and the
client returns to login. Reactivating an account does not restore old sessions.
Admins cannot demote/deactivate themselves. Transactional locking prevents
concurrent updates from removing the last active, verified administrator, and
the acting admin's current permissions are rechecked inside the transaction.
No-op saves do not revoke sessions. Users are not deleted.

Managers and staff can only change stock and orders in their assigned warehouses.
Only administrators add and edit products and suppliers, which every warehouse
shares, and place purchase orders.
