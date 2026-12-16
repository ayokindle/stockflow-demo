const createLimiter = require('./rate-limit.cjs');

// Demo mode: visitors pick a role instead of logging in. It is on when
// DEMO_MODE=true, and everything here does nothing otherwise.
const ACCOUNTS = [
  { role: 'admin', name: 'Alex Morgan', email: 'alex@example.com', description: 'Everything: products, suppliers, orders, users and settings' },
  { role: 'manager', name: 'Priya Shah', email: 'priya@example.com', description: 'Two stores: stock, transfers, deliveries, sales and customers' },
  { role: 'staff', name: 'Sam Taylor', email: 'sam@example.com', description: 'One store: stock and walk-in sales' }
];

// Anyone can open a demo as an administrator, and loading its data empties the
// database first. Neither may ever happen to a real one.
function checkDemoDatabase(url) {
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.slice(1)); } catch { /* Refused below. */ }
  if (!/^[a-z0-9_]*demo[a-z0-9_]*$/.test(name)) throw new Error('DATABASE_URL must name a database with "demo" in its name, such as stockflow_demo.');
  return name;
}

function installDemo(app, { pool, userSession, env = process.env }) {
  const enabled = env.DEMO_MODE === 'true';
  if (enabled) checkDemoDatabase(env.DATABASE_URL);
  app.get('/api/demo', (_req, res) => res.json({ accounts: enabled ? ACCOUNTS.map(({ role, name, description }) => ({ role, name, description })) : [] }));
  if (!enabled) return;

  // Plenty for a person, and it stops a script from filling the database.
  const changes = createLimiter({ max: 150, minutes: 15 });
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD'].includes(req.method)) return next();
    if (changes.wait(req.ip)) return res.status(429).json({ message: `You have made a lot of changes. Please try again in ${createLimiter.waitText(changes.wait(req.ip))}.` });
    changes.hit(req.ip);
    next();
  });

  app.post('/api/demo/login', async (req, res) => {
    const account = ACCOUNTS.find(({ role }) => role === req.body?.role);
    if (!account) return res.status(400).json({ message: 'Choose one of the demo accounts.' });
    try {
      const { rows: [user] } = await pool.query('SELECT * FROM users WHERE email=$1 AND role=$2 AND is_active=TRUE', [account.email, account.role]);
      if (!user) return res.status(503).json({ message: 'The demo data is missing. Run npm run demo:data.' });
      await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
      req.session.user = userSession(user);
      res.json({ user: req.session.user });
    } catch (error) { console.error('Demo login failed:', error.code || error.name); res.status(500).json({ message: 'Unable to open the demo.' }); }
  });

  // Visitors share these accounts, so nobody may change them, send email, or
  // leave a picture for the next visitor.
  const refuse = (_req, res) => res.status(403).json({ message: 'This is turned off in the demo.' });
  app.post('/api/auth/{*path}', (req, res, next) => /\/logout\/?$/i.test(req.path) ? next() : refuse(req, res));
  app.patch('/api/users/:id', refuse);
  app.put('/api/products/:id/photo', refuse);
}

module.exports = { ACCOUNTS, checkDemoDatabase, installDemo };
