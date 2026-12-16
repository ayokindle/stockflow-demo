import { useEffect, useState } from 'react';

// Loads data whenever deps change and ignores replies that arrive out of order.
// While reloading, the previous data stays available and `loading` is true.
// Returns the state and a function for updating the loaded data in place.
export function useLoad(load, deps) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  useEffect(() => {
    let current = true;
    setState(previous => previous.loading ? previous : { ...previous, loading: true });
    load().then(
      data => { if (current) setState({ data, error: '', loading: false }); },
      error => { if (current) setState({ data: null, error: error.message, loading: false }); }
    );
    return () => { current = false; };
  }, deps);
  return [state, update => setState(current => ({ ...current, data: update(current.data) }))];
}
