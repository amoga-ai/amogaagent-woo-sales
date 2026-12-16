// Bot path for the AG-UI channel: runs botflows (no AI) and streams the results as AG-UI events.
import { createHmac, timingSafeEqual } from "node:crypto";
import { findFlowByTrigger, mainFlows, type Output, type RunResult } from "./engine.js";
import { loadFlows, runBotResume, runBotStart, type BotRun } from "./eve-runner.js";
import { withSpan } from "./telemetry.js";
import type { FlowState, Option } from "./schema.js";

type AgUiEvent = { type: string } & Record<string, unknown>;
export type BotAnswer = { interactionId?: string; optionId?: string; text?: string };

const MENU_ID = "bot:menu";                     // answer id for the "pick a flow" menu
const STATE_PREFIX = "bs:";                     // signed state tokens start with this
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;     // a question can be answered for 7 days

// ---------- signed state token ----------

function secret(): string {
  const s = process.env.BOT_STATE_SECRET || process.env.AGENT_PASSWORD;
  if (!s) throw new Error("Set BOT_STATE_SECRET to sign bot-flow state");
  return s;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

export function encodeState(state: FlowState): string {
  const body = Buffer.from(JSON.stringify({ ...state, iat: Date.now() })).toString("base64url");
  return `${STATE_PREFIX}${body}.${sign(body)}`;
}

// Returns null if the token was changed, is not ours, or is too old.
export function decodeState(token: string): FlowState | null {
  if (!token.startsWith(STATE_PREFIX)) return null;
  const [body, sig] = token.slice(STATE_PREFIX.length).split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const { iat, ...state } = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (typeof iat !== "number" || Date.now() - iat > MAX_AGE_MS) return null;
  return state as FlowState;
}

// ---------- event helpers ----------

function* textEvents(text: string): Generator<AgUiEvent> {
  const messageId = crypto.randomUUID();
  yield { type: "TEXT_MESSAGE_START", messageId, role: "assistant" };
  yield { type: "TEXT_MESSAGE_CONTENT", messageId, delta: text };
  yield { type: "TEXT_MESSAGE_END", messageId };
}

function questionEvent(interactionId: string, prompt: string, options: Option[] | undefined): AgUiEvent {
  return {
    type: "CUSTOM",
    name: "approval_request",
    value: {
      interactionId,
      toolCallId: `q-${crypto.randomUUID()}`,
      title: "",
      prompt,
      options: options ?? [],
      input: options?.length ? undefined : "text", // no options = free text answer
    },
  };
}

function* menuEvents(): Generator<AgUiEvent> {
  const flows = loadFlows();
  const list = mainFlows(flows).length ? mainFlows(flows) : Object.values(flows);
  if (!list.length) {
    yield* textEvents("No bot flows are set up yet.");
    return;
  }
  yield questionEvent(
    MENU_ID,
    "What would you like to do?",
    list.map((f) => ({ id: f.id, label: f.title, style: "default" as const })),
  );
}

function* outputEvents(result: RunResult): Generator<AgUiEvent> {
  for (const out of result.outputs as Output[]) {
    if (out.kind === "message") yield* textEvents(out.text);

    if (out.kind === "card") {
      // Drawn by the chat's agent UI registry, keyed by the card id (same as a tool result).
      const toolCallId = `card-${crypto.randomUUID()}`;
      yield { type: "TOOL_CALL_START", toolCallId, toolCallName: out.card };
      yield { type: "TOOL_CALL_END", toolCallId };
      yield {
        type: "TOOL_CALL_RESULT",
        messageId: `result-${toolCallId}`,
        toolCallId,
        role: "tool",
        content: JSON.stringify(out.data ?? null),
      };
    }

    // The engine only stops at a question, so it is always the last output and waiting is set.
    if (out.kind === "question" && result.waiting) {
      yield questionEvent(encodeState(result.waiting), out.prompt, out.options);
    }
  }
}

function traced(flowId: string, request: "start" | "resume", fn: () => Promise<BotRun>): Promise<BotRun> {
  return withSpan(`bot.flow ${flowId}`, { "bot.flow.id": flowId, "bot.request": request }, async (span) => {
    const run = await fn();
    span.setAttribute("bot.status", run.result.waiting ? "paused" : "completed");
    if (run.result.waiting) span.setAttribute("bot.step", run.result.waiting.step);
    if (run.runId) span.setAttribute("bot.workflow_run_id", run.runId);
    return run;
  });
}

// ---------- main entry ----------

export async function* runBotAgUi(opts: {
  threadId: string;
  runId: string;
  message: string;
  answer?: BotAnswer;
}): AsyncGenerator<AgUiEvent> {
  const { threadId, runId, message, answer } = opts;
  yield { type: "RUN_STARTED", threadId, runId };

  try {
    let run: BotRun | null = null;

    if (answer?.interactionId === MENU_ID) {
      // Picked a flow from the menu.
      const flowId = answer.optionId ?? "";
      if (loadFlows()[flowId]) run = await traced(flowId, "start", () => runBotStart(flowId));
      else yield* menuEvents();
    } else if (answer?.interactionId) {
      // Answered a question: check the signed state, then continue the flow.
      const state = decodeState(answer.interactionId);
      if (state) {
        run = await traced(state.flow, "resume", () => runBotResume(state, { optionId: answer.optionId, text: answer.text }));
      } else {
        yield* textEvents("This question has expired. Please start again.");
        yield* menuEvents();
      }
    } else {
      // New message: start the matching flow, or show the menu.
      const flow = findFlowByTrigger(loadFlows(), message);
      if (flow) run = await traced(flow.id, "start", () => runBotStart(flow.id));
      else yield* menuEvents();
    }

    if (run) yield* outputEvents(run.result);
    const status = run && !run.result.waiting ? "completed" : "paused";
    yield { type: "RUN_FINISHED", threadId, runId, result: { status, workflowRunId: run?.runId } };
  } catch (error) {
    console.error("bot flow failed:", error);
    yield { type: "RUN_ERROR", message: "Bot flow error." };
  }
}