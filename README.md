# Onward dashboard

Money dashboard for Onward Skin: daily sales (COD vs prepaid, AOV), ad spend, cash, vendors,
what Onward owes Mondescape, live inventory and Calvin's ad suggestions.

## Runs on Render
- Web service: `npm install` then `npm start`
- Postgres database: `DATABASE_URL`

## Settings (Render → Environment)
| Key | What it is |
|---|---|
| `DATABASE_URL` | Filled in by Render from the database |
| `SESSION_SECRET` | Any long random text |
| `DASHBOARD_USERS` | JSON list of `{email, role, password}`; role `admin` or `editor` |
| `SHOPIFY_STORE` | `xxxx.myshopify.com` |
| `SHOPIFY_ADMIN_TOKEN` | Shopify admin → Settings → Apps → Develop apps → custom app, `read_orders` |
| `META_AD_ACCOUNT` | `act_1605372604018616` |
| `META_ACCESS_TOKEN` | Business Manager → System users → token with `ads_read` |
| `SYNC_START` | First day to count, `2026-11-17` |

Shiprocket, Shadowfax and PayU are added once their access keys exist.

Keys go only into Render's Environment page, never into chat or this repository.
