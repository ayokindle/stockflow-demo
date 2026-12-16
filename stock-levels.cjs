// SQL shared by every page and check that needs to know how much stock there is.
// `quantity` is signed by movement type, so adding it up gives what is on hand.
const signedQuantity = (table = '') => `CASE WHEN ${table}movement_type IN ('stock_in', 'transfer_in', 'adjustment_in') THEN ${table}quantity ELSE -${table}quantity END`;

// Confirmed sales hold their stock until they are fulfilled or cancelled.
// Nothing else is stored, so a reservation can never outlive its order.
const RESERVED = `SELECT i.product_id, i.warehouse_id, SUM(i.quantity)::int AS quantity
  FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id WHERE o.status = 'confirmed' GROUP BY i.product_id, i.warehouse_id`;

// What one warehouse has of each product, as a Map of id to { onHand, reserved, available }.
// Lock the products first if the answer decides whether stock can be used.
async function stockLevels(client, productIds, warehouseId) {
  const { rows } = await client.query(`SELECT p.id, COALESCE(s.quantity, 0)::int AS on_hand, COALESCE(r.quantity, 0)::int AS reserved
    FROM unnest($1::int[]) AS p(id)
    LEFT JOIN (SELECT product_id, SUM(${signedQuantity()}) AS quantity FROM stock_movements WHERE product_id = ANY($1::int[]) AND warehouse_id = $2 GROUP BY product_id) s ON s.product_id = p.id
    LEFT JOIN (${RESERVED}) r ON r.product_id = p.id AND r.warehouse_id = $2`, [productIds, warehouseId]);
  return new Map(rows.map(row => [row.id, { onHand: row.on_hand, reserved: row.reserved, available: row.on_hand - row.reserved }]));
}

module.exports = { signedQuantity, RESERVED, stockLevels };
