import { useEffect, useRef, useState } from 'react';
import { Divider } from '@mantine/core';
import { request } from '../api.js';

let scriptPromise;
function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  scriptPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => { script.remove(); scriptPromise = null; reject(new Error('Google sign-in could not load. Please use email login or refresh.')); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// Google draws its own button. Each attempt needs a fresh nonce from the server.
export default function GoogleButton({ onResult, onMessage }) {
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const container = useRef(null);
  const handlers = useRef({});
  handlers.current = { onResult, onMessage };

  useEffect(() => {
    let current = true;
    async function setUp() {
      const config = await request('/api/auth/google/config');
      if (!config.enabled || !current) return;
      document.querySelector('meta[name="referrer"]')?.setAttribute('content', window.location.hostname === 'localhost' ? 'no-referrer-when-downgrade' : 'strict-origin-when-cross-origin');
      await loadGoogleScript();
      if (!current) return;
      window.google.accounts.id.initialize({
        client_id: config.clientId, nonce: config.nonce, auto_select: false,
        callback: async ({ credential }) => {
          setReady(false);
          handlers.current.onMessage('');
          try { await handlers.current.onResult(await request('/api/auth/google', { method: 'POST', json: { credential, nonce: config.nonce } })); }
          catch (error) { handlers.current.onMessage(error.message); }
          if (current) setAttempt(value => value + 1);
        }
      });
      container.current.replaceChildren();
      window.google.accounts.id.renderButton(container.current, { type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular' });
      setReady(true);
    }
    setUp().catch(error => { if (current && attempt === 0) handlers.current.onMessage(error.message); });
    return () => { current = false; };
  }, [attempt]);

  return <div hidden={!ready}><Divider label="or" mb="sm" /><div id="google-signin-button" ref={container} /></div>;
}
