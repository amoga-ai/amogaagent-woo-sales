// agent/instrumentation/otel.ts: Labels all traces with the service name, project and environment, so the flight agent shows as its own service in SigNoz.
import { otel } from "eve/instrumentation/otel";

export default otel({
  resource: {
    "service.name": process.env.OTEL_SERVICE_NAME ?? "amogaagent-woo-sales",
    "service.namespace": "amogaevewebchat",
    "deployment.environment": process.env.DEPLOY_ENV ?? "development",
  },
});