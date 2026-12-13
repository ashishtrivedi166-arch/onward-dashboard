// Pulls orders from Shopify's Admin GraphQL API into the orders table.
// Needs SHOPIFY_STORE (e.g. onwardskin.myshopify.com) and SHOPIFY_ADMIN_TOKEN.
const { pool } = require('../db');

const API_VERSION = '2025-01';

const QUERY = `
query($cursor: String, $q: String) {
  orders(first: 100, after: $cursor, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount } }
      totalOutstandingSet { shopMoney { amount } }
      lineItems(first: 50) { nodes { currentQuantity } }
    }
  }
}`;

async function gql(query, variables) {
  const res = await fetch(`https://${process.env.SHOPIFY_STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': process.env.SHOPIFY_ADMIN_TOKEN,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error('Shopify: ' + JSON.stringify(body.errors || body));
  return body.data;
}

async function syncShopify() {
  if (!process.env.SHOPIFY_STORE || !process.env.SHOPIFY_ADMIN_TOKEN) {
    return { skipped: 'Shopify keys not set' };
  }
  // Only orders changed since the last successful sync (or everything on first run).
  const last = await pool.query(
    `SELECT max(ran_at) AS t FROM sync_log WHERE source='shopify' AND ok`);
  const since = last.rows[0].t ? new Date(last.rows[0].t.getTime() - 3600e3).toISOString() : null;
  const q = since ? `updated_at:>='${since}'` : null;

  let cursor = null, count = 0;
  do {
    const data = await gql(QUERY, { cursor, q });
    for (const o of data.orders.nodes) {
      const total = Number(o.currentTotalPriceSet.shopMoney.amount);
      const outstanding = Number(o.totalOutstandingSet.shopMoney.amount);
      const jars = o.lineItems.nodes.reduce((s, li) => s + li.currentQuantity, 0);
      await pool.query(
        `INSERT INTO orders (id,name,created_at,cancelled,total,cod_amount,prepaid_amount,jars,fulfilled,financial_status,synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
         ON CONFLICT (id) DO UPDATE SET cancelled=$4,total=$5,cod_amount=$6,prepaid_amount=$7,
           jars=$8,fulfilled=$9,financial_status=$10,synced_at=now()`,
        [o.id, o.name, o.createdAt, !!o.cancelledAt, total, outstanding,
         Math.max(total - outstanding, 0), jars,
         o.displayFulfillmentStatus === 'FULFILLED', o.displayFinancialStatus]);
      count++;
    }
    cursor = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (cursor);
  return { orders: count };
}

module.exports = { syncShopify };
