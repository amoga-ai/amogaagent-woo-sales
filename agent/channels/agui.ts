import { defineChannel, POST } from "eve/channels";
import { httpBasic, routeAuth } from "eve/channels/auth";
import { settings } from "../lib/agent-config.js";
import { runAiTurn, type AgUiEvent, type EveRouteCtx } from "../lib/agui/events.js";
import { runBotAgUi } from "../lib/bot-flows/agui-bot.js";

// AG-UI channel: POST /agui takes an AG-UI RunAgentInput and streams AG-UI events (SSE).
// Approvals: sent as a CUSTOM "approval_request" event; the chat resumes with forwardedProps.answer.

type RunAgentInput = {
  threadId?: string;
  runId?: string;
  messages?: { id?: string; role?: string; content?: unknown }[];
  forwardedProps?: { uiMode?: unknown; answer?: { interactionId?: string; optionId?: string; text?: string } };
};

// Same login as the other web channels (AGENT_USER / AGENT_PASSWORD).
function chatAuth() {
  return [httpBasic({ username: process.env.AGENT_USER ?? "", password: process.env.AGENT_PASSWORD ?? "" })];
}

function readUiMode(value: unknown): "fixed" | "ai" {
  if (value === "ai" || value === "fixed") return value;
  return settings.ui.mode;
}

// Text of the latest user message (string content or text parts).
function lastUserText(messages: NonNullable<RunAgentInput["messages"]>) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== "user") continue;
    if (typeof m.content === "string") return m.content.trim();
    if (Array.isArray(m.content)) {
      return m.content.map((p: any) => (p?.type === "text" ? String(p.text ?? "") : "")).join("").trim();
    }
  }
  return "";
}

// Writes AG-UI events as Server-Sent Events.
function sse(events: AsyncIterable<AgUiEvent>) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } });
}

export default defineChannel({
  routes: [
    POST("/agui", async (request, ctx) => {
      if (!settings.agui?.enabled) return Response.json({ error: "AG-UI is turned off for this agent" }, { status: 404 });

      const auth = await routeAuth(request, chatAuth());
      if (auth instanceof Response) return auth;

      const input = (await request.json()) as RunAgentInput;
      const threadId = typeof input.threadId === "string" ? input.threadId.trim() : "";
      if (!threadId) return Response.json({ error: "threadId is required" }, { status: 400 });
      const runId = input.runId ?? crypto.randomUUID();
      const answer = input.forwardedProps?.answer;

      // Bot agents: run botflows (no AI model).
      if (settings.agentType === "bot") {
        return sse(runBotAgUi({ threadId, runId, message: lastUserText(input.messages ?? []), answer }));
      }

      const uiMode = readUiMode(input.forwardedProps?.uiMode);

      // Resume after an answer: a button (optionId) or typed text.
      if (answer?.interactionId && (answer.optionId || answer.text)) {
        const events = await runAiTurn(ctx as unknown as EveRouteCtx, {
          threadId, runId, uiMode, auth, signal: request.signal,
          answer: { interactionId: answer.interactionId, optionId: answer.optionId, text: answer.text },
        });
        return sse(events);
      }

      // New user message.
      const message = lastUserText(input.messages ?? []);
      if (!message) return Response.json({ error: "a user message is required" }, { status: 400 });
      return sse(await runAiTurn(ctx as unknown as EveRouteCtx, { threadId, runId, uiMode, auth, message, signal: request.signal }));
    }),
  ],
});