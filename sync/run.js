// Runs every sync once. Used by the Sync button, the hourly job and `npm run sync`.
const { pool, init } = require('../db');
const { syncShopify } = require('./shopify');
const { syncMeta } = require('./meta');

// Shiprocket, Shadowfax and PayU are added once their access keys exist.
const SOURCES = { shopify: syncShopify, meta: syncMeta };

async function runAll() {
  const results = {};
  for (const [name, fn] of Object.entries(SOURCES)) {
    try {
      const r = await fn();
      results[name] = r;
      await pool.query('INSERT INTO sync_log (source, ok, message) VALUES ($1, $2, $3)',
        [name, !r.skipped, JSON.stringify(r)]);
    } catch (e) {
      results[name] = { error: e.message };
      await pool.query('INSERT INTO sync_log (source, ok, message) VALUES ($1, false, $2)',
        [name, e.message.slice(0, 500)]);
    }
  }
  return results;
}

module.exports = { runAll };

if (require.main === module) {
  init().then(runAll).then((r) => { console.log(JSON.stringify(r, null, 2)); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
