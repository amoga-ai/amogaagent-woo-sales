# Guardrails

| Rule | How |
|---|---|
| No AI model; only the steps in botflows/*.json run | agentType "bot" |
| Question state can't be changed by the client | Signed token (BOT_STATE_SECRET), 7-day expiry |
| WooCommerce is read only | getDailySales only reads orders |