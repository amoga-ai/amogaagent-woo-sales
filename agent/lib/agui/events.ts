// Shared AG-UI events: turns an Eve session turn into AG-UI events. Used by /agui and the Slack channel.
import { parseAnswers } from "eve/client";

export const AI_UI_CONTEXT = "UI mode: ai. Show results with the render_ui tool.";
export const FIXED_UI_CONTEXT = "UI mode: fixed. Never call render_ui; the app shows tool results as cards.";

export type EveEvent = { type: string; data?: any };
export type AgUiEvent = { type: string } & Record<string, unknown>;

type Delivery = { sessionId: string; stream(options: { signal?: AbortSignal }): AsyncIterable<EveEvent> };
type Session = { stream(options: { startIndex?: number; follow?: boolean }): AsyncIterable<EveEvent> };

// The parts of an Eve channel route context we need (from the route handler's second argument).
export type EveRouteCtx = {
  from(threadId: string): {
    send(message: string, options: Record<string, unknown>): Promise<Delivery>;
    respond(answers: unknown, options: Record<string, unknown>): Promise<Delivery>;
  };
  attachSession(sessionId: string): Session;
};

// Maps each callId to its tool name from the session's recent events (needed after an approval).
export async function recentToolNames(session: Session) {
  const names = new Map<string, string>();
  for await (const event of session.stream({ startIndex: -50, follow: false })) {
    if (event.type === "call.requested") names.set(event.data?.callId, event.data?.capability?.name ?? "");
  }
  return names;
}

// Turns one delivery's Eve events into AG-UI events (text, reasoning, tool calls, questions).
export async function* toAgUi(
  events: AsyncIterable<EveEvent>,
  threadId: string,
  runId: string,
  knownToolNames = new Map<string, string>(),
): AsyncGenerator<AgUiEvent> {
  yield { type: "RUN_STARTED", threadId, runId };
  const partKinds = new Map<string, string>();
  const openText = new Set<string>();
  const openThinking = new Set<string>();
  const toolNames = new Map(knownToolNames);
  const startedCalls = new Set<string>();
  const pendingCalls: string[] = [];
  let status = "completed";

  try {
    for await (const event of events) {
      const data = event.data ?? {};

      if (event.type === "call.requested") {
        const name = data.capability?.name ?? "";
        toolNames.set(data.callId, name);
        startedCalls.add(data.callId);
        pendingCalls.push(data.callId);
        yield { type: "TOOL_CALL_START", toolCallId: data.callId, toolCallName: name };
        if (data.input !== undefined) yield { type: "TOOL_CALL_ARGS", toolCallId: data.callId, delta: JSON.stringify(data.input) };
        yield { type: "TOOL_CALL_END", toolCallId: data.callId };
      }

      if (event.type === "content.delta") {
        if (data.kind) partKinds.set(data.partId, data.kind);
        const kind = partKinds.get(data.partId);
        // Reply text.
        if (kind === "text") {
          if (!openText.has(data.partId)) {
            openText.add(data.partId);
            yield { type: "TEXT_MESSAGE_START", messageId: data.partId, role: "assistant" };
          }
          yield { type: "TEXT_MESSAGE_CONTENT", messageId: data.partId, delta: data.delta };
        }
        // The model's reasoning ("thinking"), if the model returns it.
        if (kind === "reasoning") {
          if (!openThinking.has(data.partId)) {
            openThinking.add(data.partId);
            yield { type: "THINKING_TEXT_MESSAGE_START", messageId: data.partId };
          }
          yield { type: "THINKING_TEXT_MESSAGE_CONTENT", messageId: data.partId, delta: data.delta };
        }
      }
      if (event.type === "content.completed") {
        if (openText.has(data.partId)) {
          openText.delete(data.partId);
          yield { type: "TEXT_MESSAGE_END", messageId: data.partId };
        }
        if (openThinking.has(data.partId)) {
          openThinking.delete(data.partId);
          yield { type: "THINKING_TEXT_MESSAGE_END", messageId: data.partId };
        }
      }

      if (event.type === "call.settled") {
        const pendingIndex = pendingCalls.indexOf(data.callId);
        if (pendingIndex !== -1) pendingCalls.splice(pendingIndex, 1);
        if (!startedCalls.has(data.callId)) {
          startedCalls.add(data.callId);
          yield { type: "TOOL_CALL_START", toolCallId: data.callId, toolCallName: toolNames.get(data.callId) ?? "" };
          yield { type: "TOOL_CALL_END", toolCallId: data.callId };
        }
        const content = data.outcome === "completed" ? data.output ?? null : { outcome: data.outcome };
        yield { type: "TOOL_CALL_RESULT", messageId: `result-${data.callId}`, toolCallId: data.callId, role: "tool", content: JSON.stringify(content) };
      }

      // Questions: with options (buttons) or without (free text).
      if (event.type === "interaction.opened" && data.request) {
        const options = (data.request.options ?? []).map((o: { id: string; label: string; style?: string }) => ({ id: o.id, label: o.label, style: o.style }));
        yield {
          type: "CUSTOM",
          name: "approval_request",
          value: {
            interactionId: data.interactionId,
            toolCallId: data.callId ?? pendingCalls[pendingCalls.length - 1],
            title: data.request.title ?? "",
            prompt: data.request.prompt,
            options,
            input: options.length ? undefined : "text",
          },
        };
      }

      if (event.type === "turn.paused") { status = "paused"; break; }
      if (event.type === "turn.settled") break;
    }
    for (const id of openThinking) yield { type: "THINKING_TEXT_MESSAGE_END", messageId: id };
    for (const id of openText) yield { type: "TEXT_MESSAGE_END", messageId: id };
    yield { type: "RUN_FINISHED", threadId, runId, result: { status } };
  } catch (error) {
    console.error("agui failed:", error);
    yield { type: "RUN_ERROR", message: "Agent error." };
  }
}

// One AI turn as AG-UI events: a new message, or an answer (button or typed text). Used by every channel.
export async function runAiTurn(
  ctx: EveRouteCtx,
  opts: {
    threadId: string;
    runId: string;
    uiMode: "fixed" | "ai";
    message?: string;
    answer?: { interactionId: string; optionId?: string; text?: string };
    auth?: unknown;
    signal?: AbortSignal;
  },
): Promise<AsyncGenerator<AgUiEvent>> {
  const context = [opts.uiMode === "ai" ? AI_UI_CONTEXT : FIXED_UI_CONTEXT];
  if (opts.answer) {
    const value = opts.answer.optionId ? { optionId: opts.answer.optionId } : { text: opts.answer.text ?? "" };
    const delivery = await ctx.from(opts.threadId).respond(parseAnswers([{ interactionId: opts.answer.interactionId, ...value }]), { auth: opts.auth, context });
    const toolNames = await recentToolNames(ctx.attachSession(delivery.sessionId));
    return toAgUi(delivery.stream({ signal: opts.signal }), opts.threadId, opts.runId, toolNames);
  }
  const delivery = await ctx.from(opts.threadId).send(opts.message ?? "", { auth: opts.auth, context });
  return toAgUi(delivery.stream({ signal: opts.signal }), opts.threadId, opts.runId);
}