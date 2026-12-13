// Postgres connection and schema. Every table is created on start if missing.
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost')
    ? { rejectUnauthorized: false } : false,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  created_at    TIMESTAMPTZ NOT NULL,
  cancelled     BOOLEAN DEFAULT FALSE,
  total         NUMERIC(12,2) DEFAULT 0,   -- current total after edits/refunds
  cod_amount    NUMERIC(12,2) DEFAULT 0,   -- still to be collected on delivery
  prepaid_amount NUMERIC(12,2) DEFAULT 0,  -- paid online (PayU / Razorpay)
  jars          INTEGER DEFAULT 0,
  fulfilled     BOOLEAN DEFAULT FALSE,
  financial_status TEXT,
  synced_at     TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at);

CREATE TABLE IF NOT EXISTS ad_spend (
  day        DATE PRIMARY KEY,
  spend      NUMERIC(12,2) DEFAULT 0,
  purchases  INTEGER DEFAULT 0,
  purchase_value NUMERIC(12,2) DEFAULT 0,
  synced_at  TIMESTAMPTZ DEFAULT now()
);

-- Everything typed in by people: payments, bills, stock arrivals, bank balance, Mondescape.
CREATE TABLE IF NOT EXISTS ledger (
  id         SERIAL PRIMARY KEY,
  day        DATE NOT NULL,
  kind       TEXT NOT NULL,     -- see KINDS in server.js
  party      TEXT,              -- vendor name, bank account, etc.
  amount     NUMERIC(12,2) DEFAULT 0,
  quantity   NUMERIC(12,3) DEFAULT 0,  -- jars or kg for stock entries
  note       TEXT,
  added_by   TEXT NOT NULL,
  added_at   TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS calvin_suggestions (
  id          SERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ DEFAULT now(),
  target      TEXT NOT NULL,     -- ad set / ad name
  change_text TEXT NOT NULL,     -- e.g. "Budget ₹3,000 → ₹2,000"
  reason      TEXT,
  score       INTEGER,
  status      TEXT DEFAULT 'pending',  -- pending / approved / declined
  decided_by  TEXT,
  decided_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sync_log (
  id         SERIAL PRIMARY KEY,
  source     TEXT,
  ok         BOOLEAN,
  message    TEXT,
  ran_at     TIMESTAMPTZ DEFAULT now()
);
`;

async function init() {
  await pool.query(SCHEMA);
}

module.exports = { pool, init };
