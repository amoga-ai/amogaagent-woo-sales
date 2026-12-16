import { readFileSync } from "node:fs";
import { join } from "node:path";

// Reads a JSON file from the repo root (standard agent structure). Strips a BOM if present.
function readRootJson<T>(file: string): T {
  const text = readFileSync(join(process.cwd(), file), "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text) as T;
}

export type Models = {
  model: string;
  modelEnv?: string;
  apiKeyEnv?: string;
  contextWindowTokens: number;
  options?: { parallelToolCalls?: boolean };
};

export type Settings = {
  ui: { mode: "fixed" | "ai" };
  agui?: { enabled: boolean };
  agentType?: "ai" | "bot";
  observability?: { enabled: boolean; spans: ("agent" | "bot")[] };
  approvals?: Record<string, string>;
  limits?: { maxTableRows?: number };
  language?: string;
};

export type AgentInfo = {
  name: string;
  displayName: string;
  type: string;
  version: string;
  description: string;
};

export type Welcome = {
  title: string;
  subtitle: string;
  starterPrompts: string[];
};

export const models = readRootJson<Models>("models.json");
export const settings = readRootJson<Settings>("settings.json");
export const agentInfo = readRootJson<AgentInfo>("agent.json");
export const welcome = readRootJson<Welcome>("welcome.json");