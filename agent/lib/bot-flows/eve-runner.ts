// Bot runner for channels: loads botflows/*.json; runs the engine directly, and as an Eve workflow only when an action runs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "eve/workflow/api";
import type { BotFlow, FlowState } from "./schema.js";
import { resumeFlow, startFlow, type Answer, type Flows, type RunAction, type RunResult } from "./engine.js";
import { runBotSegment } from "./workflow.js";

const BOTFLOWS_DIR = join(process.cwd(), "botflows");

export type BotRun = { runId?: string; result: RunResult }; // runId only when a workflow ran

// Read every botflows/*.json (BOM-safe). Read on each call, so JSON edits apply without a restart.
export function loadFlows(): Flows {
  const flows: Flows = {};
  if (!existsSync(BOTFLOWS_DIR)) return flows;
  for (const file of readdirSync(BOTFLOWS_DIR).filter((f) => f.endsWith(".json"))) {
    const text = readFileSync(join(BOTFLOWS_DIR, file), "utf8").replace(/^\uFEFF/, "");
    const flow = JSON.parse(text) as BotFlow;
    if (!flow.id || !Array.isArray(flow.steps)) {
      throw new Error(`botflows/${file}: needs "id" and "steps"`);
    }
    if (flows[flow.id]) throw new Error(`botflows/${file}: duplicate flow id "${flow.id}"`);
    flows[flow.id] = flow;
  }
  return flows;
}

// Fast path: run the engine in the request. If it reaches an action, stop and rerun this segment
// as an Eve workflow (safe: steps before an action have no side effects).
class NeedsWorkflow extends Error {}
const probe: RunAction = async () => {
  throw new NeedsWorkflow();
};

async function fastOrWorkflow(
  direct: () => Promise<RunResult>,
  viaWorkflow: () => Promise<BotRun>,
): Promise<BotRun> {
  try {
    return { result: await direct() };
  } catch (error) {
    if (error instanceof NeedsWorkflow) return viaWorkflow();
    throw error;
  }
}

export async function runBotStart(flowId: string, vars: Record<string, unknown> = {}): Promise<BotRun> {
  const flows = loadFlows();
  return fastOrWorkflow(
    () => startFlow(flows, flowId, probe, vars),
    async () => {
      const run = await start(runBotSegment, [{ flows, start: { flowId, vars } }]);
      return { runId: run.runId, result: await run.returnValue };
    },
  );
}

export async function runBotResume(state: FlowState, answer: Answer): Promise<BotRun> {
  const flows = loadFlows();
  return fastOrWorkflow(
    () => resumeFlow(flows, state, answer, probe),
    async () => {
      const run = await start(runBotSegment, [{ flows, resume: { state, answer } }]);
      return { runId: run.runId, result: await run.returnValue };
    },
  );
}