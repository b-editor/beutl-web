import { Hono } from "hono";
import { v2 } from "@beutl/api/app";

// @deprecated Legacy single-route shim that 307s into the native-auth flow.
// Kept for old desktop builds; remove once client telemetry confirms it is unused.
const app = new Hono().basePath("/api/v2").route("/", v2);

// Next passes the route context as the second argument, which app.fetch()
// would take as the bindings, so only the request goes through.
function fetchV2(request: Request): Response | Promise<Response> {
  return app.fetch(request);
}

export const GET = fetchV2;
