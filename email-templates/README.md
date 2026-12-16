# StockFlow SMTP email setup

StockFlow sends account emails through Nodemailer using your SMTP server. Token
creation, verification, expiry, and password changes remain on the server.

Add your mail provider's values to the private `.env` file:

```env
SMTP_HOST=mail.example.com
SMTP_PORT=465
SMTP_USER=admin@example.com
SMTP_PASS=your_mailbox_password
MAIL_FROM=notifications@example.com
MAIL_FROM_NAME=StockFlow
```

Keep `APP_URL` set to the intended local or production app URL, then restart
the app after changing `.env`. Test registration, email verification, password
reset, and the staff verification follow-up using an inbox you control.

For deployment include `email.cjs` alongside `auth.cjs`, `server.cjs`, and the
client files. Deploy `email-templates/render.cjs`, `email-templates/password-reset.html`,
`email-templates/email-verification.html`, `email-templates/staff-email-verified.html`, and
`email-templates/account-access-changed.html`:
they are runtime dependencies for Nodemailer emails.
