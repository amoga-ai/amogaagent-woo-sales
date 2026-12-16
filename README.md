# amogaagent-woo-sales

No-AI bot for WooCommerce sales, built from the amogaagentcore template (Eve 1.11).

## What it does
Daily sales: pick a day (Today / Yesterday / Other date) → loads the day's orders from WooCommerce → card with revenue, orders, items, average order and top orders.

## How it works
- `settings.json` `"agentType": "bot"`: `/agui` runs bot flows, no AI model
- Flows: `botflows/*.json`
- Actions: `agent/lib/actions` (getDailySales → `agent/lib/woo/orders.ts`)
- Runner (from the template): `agent/lib/bot-flows`. Questions run directly; actions run as Eve workflow steps (tracked, retried)
- Chat card: `woo-sales` plugin in amogaaichatcore

## Run locally
`eve dev` can't start our workflows, so use build + start:
1. `pnpm install`
2. Fill `.env.local` (names in `.env.example`)
3. `pnpm exec eve build`, then load the env into the terminal and `pnpm exec eve start --port 2005`

## Deploy
Coolify (Dockerfile). Env values only in Coolify; use its own `WORKFLOW_POSTGRES_JOB_PREFIX` (woo_sales_).

## Template updates
`git pull --no-rebase template main`