// Pulls daily ad spend and Meta-reported purchases into ad_spend.
// Needs META_ACCESS_TOKEN (system user token) and META_AD_ACCOUNT (act_1605372604018616).
const { pool } = require('../db');

const GRAPH = 'https://graph.facebook.com/v21.0';

async function syncMeta() {
  const token = process.env.META_ACCESS_TOKEN;
  const account = process.env.META_AD_ACCOUNT;
  if (!token || !account) return { skipped: 'Meta keys not set' };

  const since = process.env.SYNC_START || '2026-11-17';
  const until = new Date().toISOString().slice(0, 10);
  let url = `${GRAPH}/${account}/insights?` + new URLSearchParams({
    fields: 'spend,actions,action_values',
    time_increment: '1',
    time_range: JSON.stringify({ since, until }),
    limit: '100',
    access_token: token,
  });

  let days = 0;
  while (url) {
    const res = await fetch(url);
    const body = await res.json();
    if (!res.ok) throw new Error('Meta: ' + JSON.stringify(body.error || body));
    for (const row of body.data) {
      const pick = (arr) => Number((arr || []).find((a) => a.action_type === 'purchase')?.value || 0);
      await pool.query(
        `INSERT INTO ad_spend (day,spend,purchases,purchase_value,synced_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (day) DO UPDATE SET spend=$2,purchases=$3,purchase_value=$4,synced_at=now()`,
        [row.date_start, Number(row.spend || 0), pick(row.actions), pick(row.action_values)]);
      days++;
    }
    url = body.paging?.next || null;
  }
  return { days };
}

module.exports = { syncMeta };
