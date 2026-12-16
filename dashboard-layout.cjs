// The dashboard's widgets, and where each role finds them to begin with. The
// grid has 12 columns. frontend/src/dashboard/widgets.jsx draws each widget.
const { Refused } = require('./order-helpers.cjs');
const COLUMNS = 12, MAX_ROW = 500, MAX_HEIGHT = 40;

const place = (id, x, y, w, h, hidden = false) => ({ id, x, y, w, h, hidden });
const DEFAULTS = {
  // Value and where it is held.
  admin: [
    place('stock-value', 0, 0, 8, 8), place('stock-by-category', 8, 0, 4, 8),
    place('stock-by-warehouse', 0, 8, 6, 7), place('top-movers', 6, 8, 6, 7),
    place('low-stock', 0, 15, 6, 8), place('activity', 6, 15, 6, 8)
  ],
  // What to reorder.
  manager: [
    place('low-stock', 0, 0, 6, 7), place('top-movers', 6, 0, 6, 7),
    place('stock-value', 0, 7, 8, 8), place('stock-by-category', 8, 7, 4, 8),
    place('stock-by-warehouse', 0, 15, 6, 8), place('activity', 6, 15, 6, 8)
  ],
  // The shelves. Staff have one warehouse, so comparing warehouses starts hidden.
  staff: [
    place('low-stock', 0, 0, 6, 8), place('activity', 6, 0, 6, 8),
    place('top-movers', 0, 8, 6, 7), place('stock-by-category', 6, 8, 6, 7),
    place('stock-value', 0, 15, 8, 7, true), place('stock-by-warehouse', 8, 15, 4, 7, true)
  ]
};
const WIDGETS = DEFAULTS.admin.map(item => item.id);
const defaultLayout = role => DEFAULTS[role] || DEFAULTS.staff;

// Checks a layout sent by the browser and keeps only the fields it should have.
function readLayout(value) {
  if (!Array.isArray(value) || value.length !== WIDGETS.length) throw new Refused(400, 'Send a position for every widget.');
  const whole = (number, min, max) => Number.isInteger(number) && number >= min && number <= max;
  const seen = new Set();
  return value.map(item => {
    const { id, x, y, w, h, hidden } = item || {};
    if (!WIDGETS.includes(id) || seen.has(id)) throw new Refused(400, 'The layout has an unknown or repeated widget.');
    if (!whole(w, 1, COLUMNS) || !whole(x, 0, COLUMNS - w) || !whole(y, 0, MAX_ROW) || !whole(h, 1, MAX_HEIGHT) || typeof hidden !== 'boolean') throw new Refused(400, 'A widget has an invalid position or size.');
    seen.add(id);
    return place(id, x, y, w, h, hidden);
  });
}

// A saved layout may be older than the widgets. New ones go at the bottom, and
// any that no longer exist are dropped.
function completeLayout(saved, role) {
  const known = saved.filter(item => WIDGETS.includes(item.id));
  let bottom = Math.max(0, ...known.map(item => item.y + item.h));
  for (const item of defaultLayout(role)) {
    if (known.some(other => other.id === item.id)) continue;
    known.push({ ...item, x: 0, y: bottom });
    bottom += item.h;
  }
  return known;
}

module.exports = { WIDGETS, defaultLayout, readLayout, completeLayout };
