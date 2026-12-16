import { useState } from 'react';

// Shared submit handling: shows the error and blocks double submissions.
export function useSubmit(action) {
  const [state, setState] = useState({ busy: false, error: '' });
  async function onSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (state.busy) return;
    setState({ busy: true, error: '' });
    try { await action(form); setState({ busy: false, error: '' }); }
    catch (error) { setState({ busy: false, error: error.message }); }
  }
  return { ...state, onSubmit };
}
