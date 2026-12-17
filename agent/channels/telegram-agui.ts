// Telegram channel over AG-UI: the shared AG-UI chat engine with the Telegram adapter.
// Cards render as formatted text + inline buttons (Telegram has no colours). Webhook URL: <agent url>/telegram-agui
// The bot is created on the first request, so building the agent doesn't need the Telegram env.
import { createMemoryState } from "@chat-adapter/state-memory";
import { createTelegramAdapter } from "@chat-adapter/telegram";
import { Chat } from "chat";
import { defineChannel, POST } from "eve/channels";
import { channelUx } from "../lib/agent-config.js";
import { createAguiChat } from "../lib/channels/agui-chat.js";

let instance: { bot: Chat; chat: ReturnType<typeof createAguiChat> } | null = null;
function getTelegram() {
  if (instance) return instance;
  const bot = new Chat({
    userName: process.env.TELEGRAM_BOT_USERNAME ?? "agent",
    adapters: {
      telegram: createTelegramAdapter({
        botToken: process.env.TELEGRAM_BOT_TOKEN,
        secretToken: process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN,
        userName: process.env.TELEGRAM_BOT_USERNAME,
        mode: "webhook",
      }),
    },
    state: createMemoryState(),
  });
  const chat = createAguiChat({
    channel: "telegram",
    bot,
    // Telegram: post the card as a normal message (text + inline buttons); edits replace it.
    postCard: async (thread, card) => {
      const sent = await thread.post(card);
      return { edit: (next) => sent.edit(next) };
    },
    mention: (a) => (a.userName ? `@${a.userName}` : a.fullName ?? "someone"),
  });
  instance = { bot, chat };
  return instance;
}

export default defineChannel({
  routes: [
    POST("/telegram-agui", async (request, ctx) => {
      if (!channelUx("telegram").enabled) return Response.json({ error: "Telegram is turned off for this agent" }, { status: 404 });
      const { bot, chat } = getTelegram();
      chat.setRouteCtx(ctx);
      return bot.webhooks.telegram(request, { waitUntil: (task) => void task.catch((e) => console.error("telegram-agui failed:", e)) });
    }),
  ],
});