// Shared AG-UI chat engine for chat platforms (Slack, Telegram, …): runs the agent's AG-UI turn (AI or bot)
// and renders it with the standard templates. A channel file only gives its Chat SDK bot, how to post a card,
// and how to mention a user. UX comes from settings.json channels.<name>.
import type { CardElement, Chat, Thread } from "chat";
import { channelUx, settings } from "../agent-config.js";
import { runAiTurn, type AgUiEvent, type EveRouteCtx } from "../agui/events.js";
import { runBotAgUi } from "../bot-flows/agui-bot.js";
import { approvalDetails, toolActions, toolCard } from "../agent-cards.js";
import {
  ACTION_ANSWER, ACTION_SEND, answeredCard, footer, genericCard, questionCard, sendButtons, toolBox, type QuestionOption,
} from "../ui/chat-templates.js";

export type AnyThread = Thread<any, any>;
// A posted card we can edit later (colour is used where the platform supports it).
export type Sent = { edit: (card: CardElement, color?: string) => Promise<unknown> };
export type CardPoster = (thread: AnyThread, card: CardElement, color: string) => Promise<Sent>;
type Author = { userId: string; userName?: string; fullName?: string };

type Answer = { interactionId: string; optionId?: string; text?: string };
type ToolEntry = { name: string; args: string; box?: Sent; show: boolean };
type Pending = { interactionId: string; prompt: string; details: CardElement | null; options: QuestionOption[]; sent: Sent };

const parse = (value: unknown) => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
};
// Removes bot mentions: Slack "<@U123>" and a leading Telegram "@botname".
const clean = (text: string) => text.replace(/<@[A-Z0-9]+>/g, "").replace(/^@\w+\s*/, "").trim();

// Text stream we can push into while Chat SDK posts it live.
function textStream() {
  const chunks: string[] = [];
  let done = false;
  let wake: (() => void) | null = null;
  const notify = () => { wake?.(); wake = null; };
  const iterable: AsyncIterable<string> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (chunks.length) { yield chunks.shift()!; continue; }
        if (done) return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
  return { iterable, push: (text: string) => { chunks.push(text); notify(); }, end: () => { done = true; notify(); } };
}

export function createAguiChat(opts: {
  channel: string; // settings.json channels.<channel>, e.g. "slack", "telegram"
  bot: Chat;
  postCard: CardPoster;
  mention: (author: Author) => string; // how this platform shows a user, e.g. "<@U123>" or "@raju"
}) {
  const ux = channelUx(opts.channel);
  const isBot = settings.agentType === "bot";
  const COLOR = { accent: ux.accent, running: "#9ca3af", done: "#2eb886", failed: "#e01e5a", approved: "#2eb886", denied: "#e01e5a", answered: "#9ca3af" };
  const answerColor = (optionId?: string) =>
    optionId === "approve" ? COLOR.approved : ["deny", "cancel", "reject"].includes(optionId ?? "") ? COLOR.denied : COLOR.answered;

  let routeCtx: EveRouteCtx | null = null;
  const pending = new Map<string, Pending>(); // open questions by short key (button values are size-limited)
  const textQuestion = new Map<string, string>(); // open text question per thread: the next reply answers it
  const toolBoxes = new Map<string, { sent: Sent; args: string }>(); // tool boxes kept across an approval pause

  // Eve auth for chat turns: the channel is the principal (anyone in the thread can continue or approve);
  // the user who acted is kept as an attribute. The platform's signature/secret was checked by Chat SDK.
  const auth = (userId?: string) => ({
    authenticator: `${opts.channel}-agui`,
    principalType: "channel",
    principalId: `${opts.channel}-agui`,
    subject: userId,
    attributes: { platform: opts.channel, userId: userId ?? "" },
  });

  // Posts a question or approval card and remembers it until it's answered.
  async function ask(thread: AnyThread, value: any, tools: Map<string, ToolEntry>) {
    const key = crypto.randomUUID().slice(0, 8);
    const tool = value.toolCallId ? tools.get(value.toolCallId) : undefined;
    const details = tool ? approvalDetails(tool.name, parse(tool.args)) : null;
    const prompt = String(value.prompt || "Please choose");
    const options: QuestionOption[] = value.options ?? [];
    const textAnswer = value.input === "text" || options.length === 0;
    const card = questionCard({ prompt, options, key, details, textAnswer });
    const sent = await opts.postCard(thread, card, COLOR.accent);
    pending.set(key, { interactionId: value.interactionId, prompt, details, options, sent });
    if (textAnswer) textQuestion.set(thread.id, key);
    return { sent, card };
  }

  // Renders one turn's AG-UI events in the thread; the last card gets a footer (tools used · time).
  async function render(thread: AnyThread, events: AsyncIterable<AgUiEvent>, startedAt: number) {
    const streams = new Map<string, { push: (t: string) => void; end: () => void; posting: Promise<unknown> }>();
    const thinking = new Map<string, number>();
    const tools = new Map<string, ToolEntry>();
    const used: string[] = [];
    let thoughtMs = 0;
    let thoughtShown = false;
    let last: { sent: Sent; card: CardElement } | null = null;

    for await (const e of events as AsyncIterable<any>) {
      switch (e.type) {
        // Reply text streams live; a "Thought for Xs" line comes first if the model reasoned.
        case "TEXT_MESSAGE_START": {
          if (ux.showThinking && thoughtMs > 0 && !thoughtShown) {
            thoughtShown = true;
            await thread.post({ markdown: `🧠 _Thought for ${(thoughtMs / 1000).toFixed(1)}s_` });
          }
          const s = textStream();
          streams.set(e.messageId, { ...s, posting: thread.post(s.iterable) });
          break;
        }
        case "TEXT_MESSAGE_CONTENT":
          streams.get(e.messageId)?.push(e.delta ?? "");
          break;
        case "TEXT_MESSAGE_END": {
          const s = streams.get(e.messageId);
          streams.delete(e.messageId);
          s?.end();
          await s?.posting;
          break;
        }

        // The model's reasoning is timed, not shown (it can contain internal instructions).
        case "THINKING_TEXT_MESSAGE_START":
          thinking.set(e.messageId, Date.now());
          break;
        case "THINKING_TEXT_MESSAGE_END": {
          const started = thinking.get(e.messageId);
          thinking.delete(e.messageId);
          if (started) thoughtMs += Date.now() - started;
          break;
        }

        // Tool call boxes (running → done/failed). Bots send cards as tool calls; eve_* and render_ui get no box.
        case "TOOL_CALL_START": {
          const name = String(e.toolCallName ?? "");
          const internal = name.startsWith("eve_") || name === "render_ui";
          const kept = toolBoxes.get(e.toolCallId);
          tools.set(e.toolCallId, { name, args: kept?.args ?? "", box: kept?.sent, show: !isBot && ux.showToolStatus && !internal });
          if (!isBot && !internal) used.push(name);
          break;
        }
        case "TOOL_CALL_ARGS": {
          const tool = tools.get(e.toolCallId);
          if (tool) tool.args += e.delta ?? "";
          break;
        }
        case "TOOL_CALL_END": {
          const tool = tools.get(e.toolCallId);
          if (tool?.show && !tool.box) {
            tool.box = await opts.postCard(thread, toolBox(tool.name, "running", parse(tool.args)), COLOR.running);
            toolBoxes.set(e.toolCallId, { sent: tool.box, args: tool.args });
          }
          break;
        }
        case "TOOL_CALL_RESULT": {
          const tool = tools.get(e.toolCallId);
          if (!tool) break;
          const output = parse(e.content);
          const failed = !!output && typeof output === "object" && Object.keys(output).length === 1 && "outcome" in output;
          await tool.box?.edit(toolBox(tool.name, failed ? "failed" : "done", parse(tool.args)), failed ? COLOR.failed : COLOR.done);
          toolBoxes.delete(e.toolCallId);
          if (failed || tool.name === "render_ui" || tool.name.startsWith("eve_")) break; // fixed mode: AI layouts are not drawn
          // Agent card by tool name; bots fall back to the generic card.
          const card = toolCard(tool.name, output) ?? (isBot ? genericCard(tool.name, output, settings.limits?.maxTableRows ?? 10) : null);
          if (card) {
            const actions = toolActions(tool.name, output);
            if (actions.length) card.children.push(sendButtons(actions));
            last = { sent: await opts.postCard(thread, card, COLOR.accent), card };
          }
          break;
        }

        case "CUSTOM":
          if (e.name === "approval_request") last = await ask(thread, e.value ?? {}, tools);
          break;
        case "RUN_ERROR":
          await thread.post("⚠️ Something went wrong. Please try again.");
          break;
      }
    }

    for (const s of streams.values()) { s.end(); await s.posting; }

    // Footer on the last card: tools used in this turn and how long it took.
    if (last && used.length) {
      last.card.children.push(footer(used, Date.now() - startedAt));
      await last.sent.edit(last.card).catch(() => {});
    }
  }

  // Runs one turn (new message or answer) for this thread and renders it.
  async function turn(thread: AnyThread, input: { message?: string; answer?: Answer; userId?: string }) {
    const startedAt = Date.now();
    const threadId = `${opts.channel}-${thread.id}`.replace(/[^A-Za-z0-9_-]/g, "-");
    const runId = crypto.randomUUID();
    if (ux.showThinking) await thread.startTyping("Working…").catch(() => {});

    if (isBot) {
      await render(thread, runBotAgUi({ threadId, runId, message: input.message ?? "", answer: input.answer }), startedAt);
      return;
    }
    if (!routeCtx) throw new Error(`${opts.channel} channel: no Eve route context yet`);
    // Answers (button or typed text) resume the open question; anything else is a new message.
    const events = await runAiTurn(routeCtx, {
      threadId, runId, uiMode: ux.ui, auth: auth(input.userId),
      message: input.answer ? undefined : input.message ?? "",
      answer: input.answer,
    });
    await render(thread, events, startedAt);
  }

  // @mention (or a new direct chat): follow the thread from now on, then answer.
  opts.bot.onNewMention(async (thread, message) => {
    await thread.subscribe();
    await turn(thread, { message: clean(message.text), userId: message.author.userId });
  });

  // Replies in a followed thread: answer an open text question, or start a new turn.
  opts.bot.onSubscribedMessage(async (thread, message) => {
    if (message.author.isMe) return;
    const key = textQuestion.get(thread.id);
    const open = key ? pending.get(key) : undefined;
    if (key && open) {
      textQuestion.delete(thread.id);
      pending.delete(key);
      const text = clean(message.text);
      await open.sent.edit(answeredCard({ prompt: open.prompt, details: open.details, answer: text, by: opts.mention(message.author) }), COLOR.answered);
      await turn(thread, { answer: { interactionId: open.interactionId, text }, userId: message.author.userId });
      return;
    }
    await turn(thread, { message: clean(message.text), userId: message.author.userId });
  });

  // Button clicks: answer a question, or send a message (e.g. "Book flight UA543").
  opts.bot.onAction(async (event) => {
    const thread = event.thread;
    if (!thread) return;
    if (event.actionId.startsWith(ACTION_SEND)) {
      const text = event.value ?? "";
      await thread.post({ markdown: `💬 ${opts.mention(event.user)}: ${text}` });
      await turn(thread, { message: text, userId: event.user.userId });
      return;
    }
    if (event.actionId.startsWith(ACTION_ANSWER)) {
      const [key, optionId] = (event.value ?? "").split("|");
      const open = pending.get(key);
      if (!open) {
        await thread.post("This question was already answered or has expired.");
        return;
      }
      pending.delete(key);
      textQuestion.delete(thread.id);
      const label = open.options.find((o) => o.id === optionId)?.label ?? optionId;
      await open.sent.edit(
        answeredCard({ prompt: open.prompt, details: open.details, answer: label, optionId, by: opts.mention(event.user) }),
        answerColor(optionId),
      );
      await turn(thread, { answer: { interactionId: open.interactionId, optionId }, userId: event.user.userId });
    }
  });

  return {
    ux,
    // Each request gives the latest Eve route context (from / attachSession).
    setRouteCtx: (ctx: unknown) => { routeCtx = ctx as EveRouteCtx; },
  };
}