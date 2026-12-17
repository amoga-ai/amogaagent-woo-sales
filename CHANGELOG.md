# Changelog

## 0.5.0
- agentcore is now a pure template. The flight agent moved to amogaagent-flight.
- Chat channel cards come from agent/lib/agent-cards.ts (empty hooks each agent fills in).
- Removed the old Slack channel (slack.ts) and the AI SDK test channel (chat-test.ts).

## 0.4.0 - 2026-12-16
- Bot flows: no-AI flows from `botflows/*.json` (ask, approval, action, card, message, branch, subflow), main flow + sub flows
- Runner in `agent/lib/bot-flows`: runtime-neutral engine; questions run directly, actions run as Eve workflow steps (tracked, retried)
- `/agui` serves bot flows when `settings.json` has `"agentType": "bot"`; state in a signed token (`BOT_STATE_SECRET`)
- Demo flow: `botflows/leave-approval.json` + `policy-note.json`

## 0.3.0 - 2026-12-15
- AG-UI channel (agent/channels/agui.ts): POST /agui streams AG-UI events (run, text, tool calls, results, approval_request, run finished).
- Approvals over AG-UI: CUSTOM approval_request event (with toolCallId); resume with forwardedProps.answer.
- On/off switch: settings.json agui.enabled.

## 0.2.0 - 2026-12-15
- agent/agent.ts reads model settings from models.json (env can still override).
- New agent/lib/agent-config.ts loads agent.json, settings.json, models.json, welcome.json.
- AI SDK channel uses settings.json ui.mode when the chat sends no uiMode.
- New GET /info endpoint (agent/channels/info.ts) serves agent.json and welcome.json.
- Guardrails added to instructions: no secrets, flights only.
- Automated evals with eve eval (8 evals: booking, deny, lookups, guardrails). Run: pnpm eval.

## 0.1.0 - 2026-12-15
- Restructured the flight booking agent into the amogaagent standard folder.
- Added root files: agent.json, settings.json, models.json, welcome.json, channels.json.
- Includes: Eve web, AI SDK and Slack channels; fixed and AI UI modes (render_ui); SigNoz tracing; Postgres workflow world.


