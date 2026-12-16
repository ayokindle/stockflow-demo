import { useEffect, useRef, useState } from 'react';
import { Alert, Anchor, Button, Center, Loader, Group, PasswordInput, Progress, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { formValues, request } from '../api.js';
import { passwordStrength } from '../format.js';
import { showPasswordLabel } from '../theme.jsx';
import DemoLogin from '../components/DemoLogin.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import RecoveryDialog from '../components/RecoveryDialog.jsx';

const strengthColours = [null, 'red', 'yellow.7', 'green'];
const noMessage = { text: '', tone: 'red' };
// Every field here is needed, so the asterisks would only add clutter.
const needed = { required: true, withAsterisk: false };

export default function AuthScreen({ initialMessage, emailLink, onEmailLinkClosed, onLogin }) {
  const [registering, setRegistering] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState({ text: initialMessage, tone: 'blue' });
  const [busy, setBusy] = useState(false);
  const [resend, setResend] = useState(null); // null, 'offer', 'sending' or 'sent'
  const [recovery, setRecovery] = useState({ opened: Boolean(emailLink), ...emailLink });
  const [demoAccounts, setDemoAccounts] = useState(null); // null until the server replies.
  const edits = useRef(0);
  const confirmInput = useRef(null);
  const mismatch = registering && confirmation.length > 0 && password !== confirmation;
  const strength = passwordStrength(password);
  const fail = text => setMessage({ text, tone: 'red' });
  const inform = text => setMessage({ text, tone: 'blue' });

  useEffect(() => { confirmInput.current?.setCustomValidity(mismatch ? 'Passwords do not match.' : ''); }, [mismatch, registering]);

  useEffect(() => { request('/api/demo').then(({ accounts }) => setDemoAccounts(accounts)).catch(() => setDemoAccounts([])); }, []);

  function switchMode(next) { setRegistering(next); setConfirmation(''); setResend(null); setMessage(noMessage); }
  // Used by both password and Google sign-in.
  async function finish(payload) {
    if (!payload.verificationRequired) return onLogin(payload.user);
    switchMode(false); setPassword(''); inform(payload.message);
    if (email) setResend('offer');
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const json = formValues(event.currentTarget);
    const editsAtSubmit = edits.current;
    setMessage(noMessage); setResend(null); setBusy(true);
    try { await finish(await request(registering ? '/api/auth/register' : '/api/auth/login', { method: 'POST', json })); }
    catch (error) {
      fail(error.message);
      // Only offer this while the form still holds the details that were checked.
      if (error.code === 'EMAIL_NOT_VERIFIED' && edits.current === editsAtSubmit) setResend('offer');
    }
    setBusy(false);
  }
  async function resendVerification() {
    setResend('sending');
    try {
      inform((await request('/api/auth/resend-verification', { method: 'POST', json: { email: email.trim() } })).message);
      setResend('sent');
    } catch (error) { fail(error.message); setResend('offer'); }
  }

  return <>
    <main className="auth-screen">
      <div className="brand-panel"><span className="brand-mark">S</span><p className="brand-name">STOCKFLOW</p><h1>Control every item, from anywhere.</h1><p>One reliable place for products, warehouses, and stock movement.</p></div>
      {!demoAccounts ? <Center className="auth-card"><Loader aria-label="Loading" /></Center> : demoAccounts.length ? <DemoLogin accounts={demoAccounts} onLogin={onLogin} /> : <form className="auth-card" onSubmit={submit} onInput={() => { edits.current++; setResend(null); }}><Stack>
        <div>
          <span className="brand-mark mobile-mark">S</span>
          <Title order={2}>{registering ? 'Create your account' : 'Welcome back'}</Title>
          <Text c="dimmed" mt={4}>{registering ? 'The first account runs the workspace. Later accounts wait for an administrator to give them access.' : 'Log in to your inventory workspace.'}</Text>
        </div>
        {registering && <SimpleGrid cols={{ base: 1, xs: 2 }}>
          <TextInput label="First name" name="firstName" autoComplete="given-name" {...needed} />
          <TextInput label="Last name" name="lastName" autoComplete="family-name" {...needed} />
        </SimpleGrid>}
        <TextInput label="Email address" name="email" type="email" autoComplete="email" {...needed} value={email} onChange={event => setEmail(event.currentTarget.value)} />
        <PasswordInput
          label="Password" name="password" minLength={8} {...needed} autoComplete={registering ? 'new-password' : 'current-password'}
          description={registering ? 'At least 8 characters, including a letter and a number' : undefined} pattern={registering ? '(?=.*[A-Za-z])(?=.*[0-9]).{8,}' : undefined}
          visibilityToggleButtonProps={showPasswordLabel} value={password} onChange={event => setPassword(event.currentTarget.value)}
        />
        {registering && password && <div>
          <Progress value={strength.score * 100 / 3} color={strengthColours[strength.score]} size="sm" aria-hidden="true" />
          <Text size="xs" c="dimmed" mt={4} role="status">Password strength: {strength.label} (estimate)</Text>
        </div>}
        {registering && <PasswordInput
          ref={confirmInput} label="Confirm password" name="confirmPassword" autoComplete="new-password" {...needed} error={mismatch && 'Passwords do not match.'}
          visibilityToggleButtonProps={showPasswordLabel} value={confirmation} onChange={event => setConfirmation(event.currentTarget.value)}
        />}
        {!registering && <Group justify="flex-end" mt={-8}><Anchor component="button" type="button" size="sm" fw={600} onClick={() => setRecovery({ opened: true, action: 'forgot-password', email })}>Forgot password?</Anchor></Group>}
        {message.text && <Alert color={message.tone} role="status">{message.text}</Alert>}
        {resend && <Button variant="default" fullWidth loading={resend === 'sending'} onClick={resendVerification}>{resend === 'sent' ? 'Verification email requested' : 'Resend verification email'}</Button>}
        <Button type="submit" size="md" fullWidth loading={busy}>{registering ? 'Create account' : 'Log in'}</Button>
        <GoogleButton onResult={finish} onMessage={fail} />
        <Group justify="center" gap={6}>
          <Text size="sm">{registering ? 'Already have an account?' : 'New to StockFlow?'}</Text>
          <Anchor component="button" type="button" size="sm" fw={600} onClick={() => switchMode(!registering)}>{registering ? 'Log in instead' : 'Create account'}</Anchor>
        </Group>
      </Stack></form>}
    </main>
    <RecoveryDialog {...recovery} onClose={() => { setRecovery(current => ({ ...current, opened: false })); onEmailLinkClosed(); }} />
  </>;
}
