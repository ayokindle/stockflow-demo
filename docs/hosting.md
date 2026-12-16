# Hosting the demo

These steps are for cPanel with Node.js and PostgreSQL. Give the demo its own
subdomain, folder, database and database user, so it can never reach the data of
another app on the same account.

1. **Subdomain:** create one, such as `demo.example.com`, with HTTPS.
2. **Database:** create a PostgreSQL database and a user, and add the user to the
   database. The database name must contain `demo`.
3. **App:** in Setup Node.js App, create one with Node.js 20 or later, production
   mode, an application root of `stockflow-demo`, the subdomain as its URL, and
   `server.cjs` as its startup file.
4. **Settings:** create `.env` in the application root:

```
DATABASE_URL=postgresql://<demo-user>:<password>@localhost/<demo-database>
SESSION_SECRET=<a long random value>
NODE_ENV=production
DEMO_MODE=true
```

5. **Deployment:** create an FTP account that can only open the application root.
   In the GitHub repository, add the secrets `FTP_HOST`, `FTP_USERNAME` and
   `FTP_PASSWORD`, then the variable `DEPLOY_DEMO` with the value `true`. Every
   push to `main` that passes the tests is then uploaded.
6. **First start:** run NPM Install, run the `demo:data` script, then restart.

## Nightly reset

Add a cron job that runs `scripts/demo-data.cjs` once a night, using the command
shown at the top of the app's page in cPanel:

```
/bin/bash -c 'source <path>/bin/activate && cd <application root> && node scripts/demo-data.cjs' >/dev/null
```

The new data replaces the old in one step, so the demo stays up. Visitors are
logged out and choose a role again. If a reset fails, the old data stays and cron
emails the error.

## After an update

Restart the app when any `.cjs` file changes. Run NPM Install first if
`package.json` changed. Run `demo:data` if `db/create-tables.sql` changed.

## If the data can't be loaded

- **permission denied for schema public:** as the database owner, run
  `GRANT USAGE, CREATE ON SCHEMA public TO <demo-user>;`
- **must be owner of table:** the tables were created by another user. Drop them
  and let `demo:data` create them.
