import { useState } from 'react';
import { Alert, Button, Group, Modal, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { formValues, request } from '../api.js';
import { showPasswordLabel } from '../theme.jsx';

const text = {
  'forgot-password': { title: 'Reset your password', copy: 'Enter your account email address and we will send you a link.', button: 'Send email' },
  'verify-email': { title: 'Verify your email', copy: 'Click below to verify your email address.', button: 'Verify email' },
  'reset-password': { title: 'Choose a new password', copy: 'Enter and confirm your new password.', button: 'Save password' }
};

// Clicking outside does not close it, so a typed password or link is not lost.
export default function RecoveryDialog({ opened, action, token = '', email = '', onClose }) {
  return <Modal opened={opened} onClose={onClose} closeOnClickOutside={false} title={text[action]?.title}>
    {action && <RecoveryForm action={action} token={token} email={email} onClose={onClose} />}
  </Modal>;
}

function RecoveryForm({ action, token, email, onClose }) {
  const [state, setState] = useState({ busy: false, message: '', failed: false, done: false });
  const { copy, button } = text[action];
  const usesLink = action !== 'forgot-password';
  async function submit(event) {
    event.preventDefault();
    if (state.busy) return;
    const json = { ...formValues(event.currentTarget), token };
    setState({ busy: true, message: '', failed: false, done: false });
    try {
      const { message } = await request(`/api/auth/${action}`, { method: 'POST', json });
      setState({ busy: false, message, failed: false, done: usesLink });
    } catch (error) { setState({ busy: false, message: error.message, failed: true, done: false }); }
  }
  return <form onSubmit={submit}><Stack>
    {!state.done && <Text size="sm">{copy}</Text>}
    {action === 'forgot-password' && <TextInput label="Email address" name="email" type="email" autoComplete="email" required withAsterisk={false} defaultValue={email} data-autofocus />}
    {action === 'reset-password' && !state.done && <>
      <PasswordInput label="New password" description="At least 8 characters, including a letter and a number" name="password" autoComplete="new-password" minLength={8} required withAsterisk={false} visibilityToggleButtonProps={showPasswordLabel} data-autofocus />
      <PasswordInput label="Confirm password" name="confirmPassword" autoComplete="new-password" required withAsterisk={false} visibilityToggleButtonProps={showPasswordLabel} />
    </>}
    {state.message && <Alert color={state.failed ? 'red' : 'green'} role="status">{state.message}</Alert>}
    <Group justify="flex-end">
      <Button variant={state.done ? 'filled' : 'default'} onClick={onClose}>Back to login</Button>
      {!state.done && <Button type="submit" loading={state.busy}>{button}</Button>}
    </Group>
  </Stack></form>;
}
