// agent/instrumentation/signoz.ts: Sends spans to SigNoz. On/off and which span groups come from settings.json "observability"; the endpoint comes from OTEL_EXPORTER_OTLP_* env vars. Off when either is missing.
import { OTLPHttpProtoTraceExporter } from "@vercel/otel";
import { disableInstrumentation } from "eve/instrumentation";
import { otelIntegration } from "eve/instrumentation/otel";
import { settings } from "../lib/agent-config.js";

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

// Turns "key1=value1,key2=value2" into a headers object.
function parseHeaders(raw: string | undefined) {
  const headers: Record<string, string> = {};
  for (const pair of (raw ?? "").split(",")) {
    const i = pair.indexOf("=");
    if (i > 0) headers[pair.slice(0, i).trim()] = decodeURIComponent(pair.slice(i + 1).trim());
  }
  return headers;
}

// Span groups. A span name starts with its type, for example "invoke_agent flight" or "bot.flow daily-sales".
const SPAN_GROUPS: Record<string, string[]> = {
  agent: ["invoke_agent", "agent.step", "agent.action", "chat", "execute_tool"], // AI agents (Eve sessions)
  bot: ["bot.flow", "bot.action"], // bot flows (agentType "bot")
};

const observability = settings.observability ?? { enabled: true, spans: ["agent"] };
const keep = new Set(observability.spans.flatMap((group) => SPAN_GROUPS[group] ?? []));

export default endpoint && observability.enabled
  ? otelIntegration({
      exportPolicy: {
        span: ({ name }) => ({ emit: keep.has(name.split(" ")[0]) }),
      },
      traceExporter: new OTLPHttpProtoTraceExporter({
        url: `${endpoint.replace(/\/$/, "")}/v1/traces`,
        headers: parseHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS),
      }),
    })
  : disableInstrumentation();