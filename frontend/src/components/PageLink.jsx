import { pathFor } from '../useRoute.js';

// A real link, so it can also be opened in a new tab.
export default function PageLink({ page, detail, onNavigate, ...props }) {
  function onClick(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(page, detail);
  }
  return <a href={pathFor(page, detail)} onClick={onClick} {...props} />;
}
