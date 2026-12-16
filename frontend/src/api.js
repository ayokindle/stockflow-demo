let onSessionEnded = () => {};
// The app registers what to do when the server says the session is over.
export function setSessionEndedHandler(handler) { onSessionEnded = handler; }

// Sends `json`, or a `file` as it is.
export async function request(url, { method = 'GET', json, file } = {}) {
  const response = await fetch(url, json === undefined
    ? { method, ...(file && { headers: { 'Content-Type': file.type }, body: file }) }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
  if (response.status === 204) return {};
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(`The server returned an unexpected response (${response.status}). Restart the StockFlow Node.js app, then try again.`);
  }
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) onSessionEnded(data.message || 'Please log in again.');
    const error = new Error(data.message || 'Something went wrong.');
    error.code = data.code;
    throw error;
  }
  return data;
}

export const formValues = form => Object.fromEntries(new FormData(form));
