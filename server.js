// Onward dashboard: web server, sign-in, and the numbers behind each box.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const { pool, init } = require('./db');
const { runAll } = require('./sync/run');

// DASHBOARD_USERS: JSON list, e.g.
// [{"email":"ashish@mondescapemedia.com","role":"admin","password":"..."}, ...]
// role "admin" can approve Calvin; "editor" can add entries and view.
const USERS = JSON.parse(process.env.DASHBOARD_USERS || '[]');

// What people can log. Each kind feeds one box on the dashboard.
const KINDS = {
  vendor_bill: 'Vendor bill (money owed)',
  vendor_payment: 'Payment to vendor',
  bank_balance: 'Bank balance (snapshot)',
  mondescape_in: 'Money from Mondescape',
  mondescape_repay: 'Repayment to Mondescape',
  jars_in: 'Jars received',
  oil_in: 'Fragrance oil received (kg)',
  oil_used: 'Fragrance oil used (kg)',
};

const OIL_G_PER_JAR = 3.5; // 100 g jar, 3–4 g oil per jar

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieSession({
  name: 'onward',
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  maxAge: 30 * 24 * 3600e3,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
}));

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = USERS.find((x) => x.email.toLowerCase() === String(email || '').toLowerCase());
  if (!u || !safeEqual(u.password, password || '')) return res.status(401).json({ error: 'Wrong email or password' });
  req.session.user = { email: u.email, role: u.role };
  res.json(req.session.user);
});
app.post('/api/logout', (req, res) => { req.session = null; res.json({ ok: true }); });

function auth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Sign in first' });
  next();
}
function admin(req, res, next) {
  if (req.session.user?.role !== 'admin') return res.status(403).json({ error: 'Only the admin can do this' });
  next();
}

app.get('/api/me', auth, (req, res) => res.json(req.session.user));

// All numbers for one day (IST) plus the running totals.
app.get('/api/summary', auth, async (req, res) => {
  const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
  const todayIST = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const day = isDate(req.query.to) ? req.query.to : isDate(req.query.date) ? req.query.date : todayIST;
  const from = isDate(req.query.from) && req.query.from <= day ? req.query.from : day;
  const one = async (sql, params = []) => (await pool.query(sql, params)).rows[0];

  const sales = await one(`
    SELECT count(*)::int AS orders, coalesce(sum(total),0) AS sales,
           coalesce(sum(cod_amount),0) AS cod, coalesce(sum(prepaid_amount),0) AS prepaid,
           coalesce(sum(jars),0)::int AS jars
    FROM orders WHERE NOT cancelled AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2`, [from, day]);
  const ads = await one(`SELECT coalesce(sum(spend),0) AS spend, coalesce(sum(purchase_value),0) AS value FROM ad_spend WHERE day BETWEEN $1 AND $2`, [from, day]);
  const month = await one(`
    SELECT coalesce(sum(total),0) AS sales, coalesce(sum(cod_amount),0) AS cod_pending
    FROM orders WHERE NOT cancelled AND date_trunc('month', created_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', $1::date)`, [day]);
  const monthAds = await one(`SELECT coalesce(sum(spend),0) AS spend FROM ad_spend WHERE date_trunc('month', day) = date_trunc('month', $1::date)`, [day]);
  const ledger = (await pool.query(`SELECT kind, party, sum(amount) AS amount, sum(quantity) AS qty FROM ledger WHERE day <= $1 GROUP BY kind, party`, [day])).rows;
  const sum = (kind, field = 'amount') => ledger.filter((r) => r.kind === kind).reduce((s, r) => s + Number(r[field]), 0);
  const bank = await one(`SELECT amount FROM ledger WHERE kind='bank_balance' AND day <= $1 ORDER BY day DESC, id DESC LIMIT 1`, [day]);
  const jarsSold = await one(`SELECT coalesce(sum(jars),0)::int AS n FROM orders WHERE NOT cancelled AND (created_at AT TIME ZONE 'Asia/Kolkata')::date <= $1`, [day]);
  const monthPaid = await one(`SELECT coalesce(sum(amount),0) AS out FROM ledger WHERE kind='vendor_payment' AND date_trunc('month', day) = date_trunc('month', $1::date)`, [day]);

  // Owed per vendor = bills − payments.
  const vendors = {};
  for (const r of ledger) {
    if (r.kind !== 'vendor_bill' && r.kind !== 'vendor_payment') continue;
    const v = vendors[r.party || 'Other'] ||= { billed: 0, paid: 0 };
    v[r.kind === 'vendor_bill' ? 'billed' : 'paid'] += Number(r.amount);
  }

  const jarsInStock = sum('jars_in', 'qty') - jarsSold.n;
  const oilKg = sum('oil_in', 'qty') - sum('oil_used', 'qty');
  const n = (x) => Number(x);
  const daily = (await pool.query(`
    SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT coalesce(sum(total),0) FROM orders WHERE NOT cancelled AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = d::date) AS sales,
      (SELECT coalesce(sum(spend),0) FROM ad_spend WHERE day = d::date) AS spend
    FROM generate_series($2::date, $1::date, '1 day') d`, [day, process.env.SYNC_START || '2026-11-17'])).rows
    .map((r) => ({ day: r.day, sales: Number(r.sales), spend: Number(r.spend) }));
  res.json({
    day, from, daily,
    sales: { total: n(sales.sales), cod: n(sales.cod), prepaid: n(sales.prepaid), orders: sales.orders,
      aov: sales.orders ? n(sales.sales) / sales.orders : 0, jars: sales.jars },
    ads: { spend: n(ads.spend), roas: n(ads.spend) ? n(ads.value) / n(ads.spend) : 0 },
    cashInHand: bank ? n(bank.amount) : null,
    owedToVendors: Object.values(vendors).reduce((s, v) => s + Math.max(v.billed - v.paid, 0), 0),
    vendors: Object.entries(vendors).map(([name, v]) => ({ name, paid: v.paid, owed: v.billed - v.paid })),
    owedToMondescape: sum('mondescape_in') - sum('mondescape_repay'),
    month: { sales: n(month.sales), codPending: n(month.cod_pending), adSpend: n(monthAds.spend),
      vendorPayments: n(monthPaid.out), profit: n(month.sales) - n(monthAds.spend) - n(monthPaid.out) },
    stock: { jarsInStock, oilKg, jarsFromOil: Math.floor((oilKg * 1000) / OIL_G_PER_JAR) },
    lastSync: (await pool.query(`SELECT source, ok, message, ran_at FROM sync_log WHERE id IN (SELECT max(id) FROM sync_log GROUP BY source)`)).rows,
  });
});

// Ledger: everyone signed in can add; every entry records who and when.
app.get('/api/ledger', auth, async (req, res) => {
  res.json({ kinds: KINDS, rows: (await pool.query('SELECT * FROM ledger ORDER BY day DESC, id DESC LIMIT 300')).rows });
});
app.post('/api/ledger', auth, async (req, res) => {
  const { day, kind, party, amount, quantity, note } = req.body || {};
  if (!KINDS[kind] || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return res.status(400).json({ error: 'Pick a date and a type' });
  const r = await pool.query(
    'INSERT INTO ledger (day, kind, party, amount, quantity, note, added_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [day, kind, party || null, Number(amount) || 0, Number(quantity) || 0, note || null, req.session.user.email]);
  res.json(r.rows[0]);
});

// Calvin: suggestions wait here; only the admin can approve or decline.
app.get('/api/calvin', auth, async (req, res) => {
  res.json((await pool.query('SELECT * FROM calvin_suggestions ORDER BY created_at DESC LIMIT 50')).rows);
});
app.post('/api/calvin/:id/:decision', auth, admin, async (req, res) => {
  const status = { approve: 'approved', decline: 'declined' }[req.params.decision];
  if (!status) return res.status(400).json({ error: 'approve or decline' });
  const r = await pool.query(
    `UPDATE calvin_suggestions SET status=$1, decided_by=$2, decided_at=now() WHERE id=$3 AND status='pending' RETURNING *`,
    [status, req.session.user.email, req.params.id]);
  res.json(r.rows[0] || { error: 'Already decided' });
});

let syncing = null;
app.post('/api/sync', auth, async (req, res) => {
  syncing ||= runAll().finally(() => { syncing = null; });
  res.json(await syncing);
});

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
init().then(() => {
  app.listen(PORT, () => console.log('Onward dashboard on', PORT));
  // Hourly background sync while the server is awake.
  setInterval(() => { syncing ||= runAll().finally(() => { syncing = null; }); }, 3600e3);
}).catch((e) => { console.error(e); process.exit(1); });
