const { readFileSync } = require('node:fs');
const path = require('node:path');
const templates = {
  password_reset: readFileSync(path.join(__dirname, 'password-reset.html'), 'utf8'),
  email_verification: readFileSync(path.join(__dirname, 'email-verification.html'), 'utf8'),
  staff_email_verified: readFileSync(path.join(__dirname, 'staff-email-verified.html'), 'utf8'),
  account_access_changed: readFileSync(path.join(__dirname, 'account-access-changed.html'), 'utf8')
};
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
module.exports = function renderAuthEmail({ actionUrl, email, purpose = 'password_reset', ...details }) {
  if (!Object.hasOwn(templates, purpose)) throw new Error('Unknown email purpose');
  const url = new URL(actionUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid authentication link protocol');
  const values = { action_url: url.href, website_url: url.origin + '/', to_email: email, ...details };
  return templates[purpose].replace(/{{(\w+)}}/g, (_, key) => escapeHtml(values[key]));
};
