# Woo Sales bot

This agent runs bot flows only (settings.json "agentType": "bot"). No AI model is used.

- Flows: botflows/*.json (daily-sales)
- Actions: agent/lib/actions (getDailySales → WooCommerce)
- Channel: POST /agui