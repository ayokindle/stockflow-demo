import { useState } from 'react';
import { Alert, Button, Stack, Text, Title } from '@mantine/core';
import { request } from '../api.js';

const roles = { admin: 'administrator', manager: 'manager', staff: 'staff' };

// Replaces the login form in demo mode.
export default function DemoLogin({ accounts, onLogin }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function open(role) {
    if (busy) return;
    setBusy(role); setError('');
    try { await onLogin((await request('/api/demo/login', { method: 'POST', json: { role } })).user); }
    catch (failure) { setError(failure.message); setBusy(''); }
  }
  return <section className="auth-card" aria-label="Choose a demo account"><Stack>
    <div>
      <span className="brand-mark mobile-mark">S</span>
      <Title order={2}>Try StockFlow</Title>
      <Text c="dimmed" mt={4}>Choose a role to look around. The business and its data are made up, so change whatever you like.</Text>
      <Text c="dimmed" size="sm" mt="xs">Everyone who opens this demo shares the same data, so please don’t enter real names or contact details. It is reset regularly.</Text>
    </div>
    {accounts.map(({ role, name, description }) => <div key={role}>
      <Button variant={role === 'admin' ? 'filled' : 'default'} size="md" fullWidth loading={busy === role} onClick={() => open(role)}>Open as {roles[role]}</Button>
      <Text size="sm" c="dimmed" mt={4}>{name}. {description}.</Text>
    </div>)}
    {error && <Alert color="red" role="alert">{error}</Alert>}
  </Stack></section>;
}
