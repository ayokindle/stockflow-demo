import { moveElement, verticalCompactor } from 'react-grid-layout';

// Arranging the dashboard. A layout is a list of { id, x, y, w, h, hidden } on a
// 12-column grid, as the server stores it. Every function returns a new one.
export const COLUMNS = 12, MIN_WIDTH = 4, MIN_HEIGHT = 5;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const inReadingOrder = layout => [...layout].sort((a, b) => a.y - b.y || a.x - b.x);

// react-grid-layout's version of the widgets on show.
export const toGrid = layout => layout.filter(item => !item.hidden).map(({ id, x, y, w, h }) => {
  const width = clamp(w, MIN_WIDTH, COLUMNS);
  return { i: id, x: clamp(x, 0, COLUMNS - width), y, w: width, h: Math.max(h, MIN_HEIGHT), minW: MIN_WIDTH, minH: MIN_HEIGHT };
});
export function fromGrid(layout, grid) {
  const places = new Map(grid.map(({ i, x, y, w, h }) => [i, { x, y, w, h }]));
  return layout.map(item => ({ ...item, ...places.get(item.id) }));
}
const closeGaps = layout => fromGrid(layout, verticalCompactor.compact(toGrid(layout), COLUMNS));

// Reading order is also the tab order, so it is only set when a layout is opened.
export const openLayout = layout => inReadingOrder(closeGaps(layout));

export function setHidden(layout, id, hidden) {
  const bottom = Math.max(0, ...layout.filter(item => !item.hidden && item.id !== id).map(item => item.y + item.h));
  return closeGaps(layout.map(item => item.id !== id ? item : { ...item, hidden, ...(!hidden && { y: bottom }) }));
}

function moveTo(layout, id, x, y) {
  const grid = toGrid(layout), item = grid.find(other => other.i === id);
  return closeGaps(fromGrid(layout, moveElement(grid, item, x, y, true, false, 'vertical', COLUMNS)));
}

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// Moves a widget with an arrow key, or resizes it. Returns the same layout if
// there is nowhere to go.
export function nudge(layout, id, key, resize) {
  if (!arrows[key]) return layout;
  const [right, down] = arrows[key], from = toGrid(layout).find(item => item.i === id);
  if (resize) {
    const w = clamp(from.w + right, MIN_WIDTH, COLUMNS - from.x), h = clamp(from.h + down, MIN_HEIGHT, 40);
    return w === from.w && h === from.h ? layout : closeGaps(layout.map(item => item.id === id ? { ...item, w, h } : item));
  }
  if (right) {
    const x = clamp(from.x + right, 0, COLUMNS - from.w);
    return x === from.x ? layout : moveTo(layout, id, x, from.y);
  }
  // Gaps close by themselves, so going up or down means passing the next widget.
  for (let y = from.y + down; y >= 0 && y <= from.y + 40; y += down) {
    const next = moveTo(layout, id, from.x, y), to = next.find(item => item.id === id);
    if (Math.sign(to.y - from.y) === down) return next;
  }
  return layout;
}
