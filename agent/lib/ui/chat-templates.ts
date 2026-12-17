// Standard Slack UX templates (Chat SDK cards → Block Kit): tool call box, question/approval, answered state, send buttons, footer, generic card.
import { Actions, Button, Card, CardText, Divider, Field, Fields, Table, type CardChild, type CardElement } from "chat";

export const ACTION_ANSWER = "agui_answer"; // button answers a question: value "<key>|<optionId>"
export const ACTION_SEND = "agui_send"; // button sends a message as the user: value "<text>"

export type QuestionOption = { id: string; label: string; style?: string };

const show = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : String(v));
const human = (name: string) => name.replace(/[_-]+/g, " ");

// Short summary of a tool's input, e.g. `from: SFO`  `to: LAX`  `date: 2026-12-20`.
function inputSummary(input: unknown) {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
    .slice(0, 4)
    .map(([k, v]) => `\`${k}: ${String(v).slice(0, 40)}\``)
    .join("  ");
}

// Tool call box: name, state and a short summary of the input. Posted when the call starts, edited when it ends.
export function toolBox(name: string, state: "running" | "done" | "failed", input?: unknown): CardElement {
  const icon = state === "running" ? "⏳" : state === "done" ? "✅" : "⚠️";
  const children: CardChild[] = [CardText(`${icon} *\`${name}\`*   _tool call · ${state === "running" ? "running" : state}_`)];
  const summary = inputSummary(input);
  if (summary) children.push(CardText(summary, { style: "muted" }));
  return Card({ children });
}

// Footer for the last card of a turn: tools used and how long the turn took, e.g. "search_flights · book_flight · 3.4s".
export function footer(tools: string[], ms: number) {
  const list = [...new Set(tools)].join(" · ");
  return CardText(`${list ? `${list} · ` : ""}${(ms / 1000).toFixed(1)}s`, { style: "muted" });
}

// Question or approval: optional details (e.g. booking fields), the prompt, then buttons or a "reply in thread" hint.
export function questionCard(opts: {
  prompt: string;
  options: QuestionOption[];
  key: string;
  details?: CardElement | null;
  textAnswer?: boolean;
}): CardElement {
  const children: CardChild[] = [];
  if (opts.details) children.push(...opts.details.children, Divider(), CardText(opts.prompt, { style: "bold" }));
  if (opts.options.length) {
    children.push(
      Actions(
        opts.options.map((o, i) =>
          Button({
            id: `${ACTION_ANSWER}_${i}`,
            label: o.label,
            value: `${opts.key}|${o.id}`,
            style: o.style === "danger" ? "danger" : o.style === "primary" ? "primary" : "default",
          }),
        ),
      ),
    );
  }
  if (opts.textAnswer) children.push(CardText("Reply in this thread to answer.", { style: "muted" }));
  return Card({ title: opts.details?.title ?? opts.prompt, children });
}

// The same card after a click or reply: buttons replaced by the result and who gave it ("Approved by @user").
export function answeredCard(opts: { prompt: string; details?: CardElement | null; answer: string; optionId?: string; by?: string }): CardElement {
  const denied = ["deny", "cancel", "reject"].includes(opts.optionId ?? "");
  const approved = opts.optionId === "approve";
  const icon = approved ? "✅" : denied ? "❌" : "💬";
  const result = approved ? "Approved" : denied ? "Denied" : opts.answer;
  const who = opts.by ? ` by ${opts.by}` : "";  
  const children: CardChild[] = [];
  if (opts.details) children.push(...opts.details.children, Divider());
  children.push(CardText(`${icon} ${result}${who}`, { style: "muted" }));
  return Card({ title: opts.details?.title ?? opts.prompt, children });
}

// Buttons that send a message as the user (e.g. "Book UA543").
export function sendButtons(items: { label: string; text: string }[]) {
  return Actions(items.slice(0, 5).map((item, i) => Button({ id: `${ACTION_SEND}_${i}`, label: item.label, value: item.text })));
}

// Any result as a card: scalar values as fields, the first list of objects as a table.
export function genericCard(title: string, data: unknown, maxRows = 10): CardElement {
  const obj = (data && typeof data === "object" && !Array.isArray(data) ? data : { value: data }) as Record<string, unknown>;
  const fields = Object.entries(obj)
    .filter(([, v]) => v !== null && typeof v !== "object" && show(v) !== undefined)
    .slice(0, 10)
    .map(([k, v]) => Field({ label: human(k), value: show(v)! }));
  const list = Object.values(obj).find((v) => Array.isArray(v) && v.length && typeof v[0] === "object") as
    | Record<string, unknown>[]
    | undefined;
  const children: CardChild[] = [];
  if (fields.length) children.push(Fields(fields));
  if (list) {
    const headers = Object.keys(list[0]).slice(0, 6);
    children.push(Table({ headers: headers.map(human), rows: list.slice(0, maxRows).map((row) => headers.map((h) => show(row[h]) ?? "")) }));
  }
  if (!children.length) children.push(CardText("No details."));
  return Card({ title: human(title), children });
}