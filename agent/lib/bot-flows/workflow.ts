// Eve workflow: runs one bot-flow segment (until the next question or the end). Each action is a "use step".
import { FatalError } from "eve/workflow";
import { startFlow, resumeFlow, type Answer, type Flows, type RunResult } from "./engine.js";
import type { FlowState } from "./schema.js";
import { actions } from "../actions/index.js";
import { withSpan } from "./telemetry.js";

export type SegmentInput =
  | { flows: Flows; start: { flowId: string; vars?: Record<string, unknown> } }
  | { flows: Flows; resume: { state: FlowState; answer: Answer } };

export async function runBotSegment(input: SegmentInput): Promise<RunResult> {
  "use workflow";
  // The engine stays runtime-neutral; Eve plugs in its step here.
  const runAction = (name: string, actionInput: Record<string, unknown>) =>
    runActionStep(name, actionInput);

  if ("start" in input) {
    return startFlow(input.flows, input.start.flowId, runAction, input.start.vars ?? {});
  }
  return resumeFlow(input.flows, input.resume.state, input.resume.answer, runAction);
}

async function runActionStep(name: string, input: Record<string, unknown>): Promise<unknown> {
  "use step";
  const fn = actions[name];
  if (!fn) throw new FatalError(`Unknown action: ${name}`); // no retry for a typo
  return withSpan(`bot.action ${name}`, { "bot.action.name": name }, () => fn(input));
}