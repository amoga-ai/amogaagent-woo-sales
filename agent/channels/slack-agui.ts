// Slack channel over AG-UI: the shared AG-UI chat engine with the Slack adapter.
// Slack-specific: cards are posted through Slack's API so they get a coloured edge. Request URL: <agent url>/slack-agui
import { cardToBlockKit, cardToFallbackText, createSlackAdapter } from "@chat-adapter/slack";
import { createMemoryState } from "@chat-adapter/state-memory";
import { Chat, type CardElement } from "chat";
import { defineChannel, POST } from "eve/channels";
import { createAguiChat, type AnyThread, type Sent } from "../lib/channels/agui-chat.js";
import { channelUx } from "../lib/agent-config.js";

async function slackApi(method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.AGUI_SLACK_BOT_TOKEN}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; error?: string; ts?: string };
  if (!json.ok) throw new Error(`Slack ${method} failed: ${json.error}`);
  return json;
}

// Posts a card with a coloured left edge in the thread (Chat SDK Slack thread ids are "slack:<channel>:<thread ts>").
async function postCard(thread: AnyThread, card: CardElement, color: string): Promise<Sent> {
  const [, channel, threadTs] = thread.id.split(":");
  const attachment = (c: CardElement, col: string) => [{ color: col, blocks: cardToBlockKit(c), fallback: cardToFallbackText(c) }];
  const res = await slackApi("chat.postMessage", { channel, thread_ts: threadTs, attachments: attachment(card, color) });
  return { edit: (next, nextColor) => slackApi("chat.update", { channel, ts: res.ts, attachments: attachment(next, nextColor ?? color) }) };
}

let instance: { bot: Chat; chat: ReturnType<typeof createAguiChat> } | null = null;
function getSlack() {
  if (instance) return instance;
  const bot = new Chat({
    userName: "agent",
    adapters: {
      slack: createSlackAdapter({
        botToken: process.env.AGUI_SLACK_BOT_TOKEN,
        signingSecret: process.env.AGUI_SLACK_SIGNING_SECRET,
      }),
    },
    state: createMemoryState(),
  });
  const chat = createAguiChat({ channel: "slack", bot, postCard, mention: (a) => `<@${a.userId}>` });
  instance = { bot, chat };
  return instance;
}

export default defineChannel({
  routes: [
    POST("/slack-agui", async (request, ctx) => {
      if (!channelUx("slack").enabled) return Response.json({ error: "Slack is turned off for this agent" }, { status: 404 });
      const { bot, chat } = getSlack();
      chat.setRouteCtx(ctx);
      // Answer Slack within 3 seconds; keep handling the message in the background.
      return bot.webhooks.slack(request, { waitUntil: (task) => void task.catch((e) => console.error("slack-agui failed:", e)) });
    }),
  ],
});