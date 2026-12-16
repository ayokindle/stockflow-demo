import { useEffect, useState } from 'react';

// What may follow a page's name, for example /warehouses/2.
const details = { warehouses: /^\d+$/, 'purchase-orders': /^(\d+|new|suppliers)$/, 'sales-orders': /^(\d+|new|customers)$/ };
export const pathFor = (page, detail) => `/${page}${detail ? `/${detail}` : ''}`;

// Keeps the open page in the address bar, so Back, Forward, refresh and
// bookmarks work. Pages outside `allowed` open the first allowed page instead.
// `visit` changes each time a page is opened, so it can be loaded afresh.
export function useRoute(allowed) {
  function resolve(page, detail) {
    if (!allowed.includes(page)) return { page: allowed[0], detail: '' };
    return { page, detail: details[page]?.test(detail) ? String(detail) : '' };
  }
  const fromUrl = () => resolve(...window.location.pathname.split('/').slice(1));
  const [route, setRoute] = useState(() => ({ ...fromUrl(), visit: 0 }));
  const open = target => setRoute(({ visit }) => ({ ...target, visit: visit + 1 }));
  const path = pathFor(route.page, route.detail);

  useEffect(() => {
    const onHistoryMove = () => open(fromUrl());
    window.addEventListener('popstate', onHistoryMove);
    return () => window.removeEventListener('popstate', onHistoryMove);
  }, []);
  // Corrects the address after "/", an unknown page or one this role cannot open.
  useEffect(() => {
    if (window.location.pathname !== path) window.history.replaceState(null, '', path);
  }, [route]);

  // `replace` swaps the current address, so Back skips it.
  function navigate(page, detail, { replace = false } = {}) {
    const target = resolve(page, detail);
    const nextPath = pathFor(target.page, target.detail);
    if (nextPath !== path) window.history[replace ? 'replaceState' : 'pushState'](null, '', nextPath);
    open(target);
  }
  return { ...route, navigate };
}
