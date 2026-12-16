import { useEffect } from 'react';

// The browser asks before closing or refreshing the tab with unsaved changes.
export function useUnsavedWarning(changed) {
  useEffect(() => {
    if (!changed) return;
    const warn = event => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);
}
