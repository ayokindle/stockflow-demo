const { test } = require('node:test');
const assert = require('node:assert/strict');
const createEmailSender = require('../email.cjs');

test('uses a separate sender address when configured for a transactional SMTP provider', async () => {
  let message;
  const sendMail = createEmailSender({
    env: { SMTP_USER: 'resend', MAIL_FROM: 'auth@example.com', MAIL_FROM_NAME: 'StockFlow' },
    smtp: { async sendMail(value) { message = value; } }
  });
  await sendMail('staff@example.com', 'Verify your email', '<p>Verify</p>');
  assert.equal(message.from, '"StockFlow" <auth@example.com>');
  assert.equal(message.to, 'staff@example.com');
});

test('uses the SMTP username as sender for existing mailbox SMTP settings', async () => {
  let message;
  const sendMail = createEmailSender({
    env: { SMTP_USER: 'admin@example.com' },
    smtp: { async sendMail(value) { message = value; } }
  });
  await sendMail('staff@example.com', 'Verify your email', '<p>Verify</p>');
  assert.equal(message.from, '"StockFlow" <admin@example.com>');
});

test('a refused message logs the server reason without addresses, keys or links', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  const refusal = Object.assign(new Error('Message failed'), { code: 'EMESSAGE', response: '550 The example.com domain is not verified for staff@example.com re_secret123 https://example.com/#token=abc' });
  const sendMail = createEmailSender({ env: { SMTP_USER: 'resend', MAIL_FROM: 'auth@example.com' }, smtp: { async sendMail() { throw refusal; } } });
  await assert.rejects(sendMail('staff@example.com', 'Reset', '<p>Reset</p>'), error => error === refusal);
  const line = logged.mock.calls[0].arguments[0];
  assert.match(line, /sender domain: example\.com\): 550 The example\.com domain is not verified/);
  assert.doesNotMatch(line, /staff@|re_secret123|token=abc/);
});
