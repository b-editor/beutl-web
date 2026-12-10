import { Hono } from "hono";
import { v1 } from "@beutl/api/app";

const app = new Hono().basePath("/api/v1").route("/", v1);

// Next passes the route context as the second argument, which app.fetch()
// would take as the bindings, so only the request goes through.
function fetchV1(request: Request): Response | Promise<Response> {
  return app.fetch(request);
}

export const GET = fetchV1;
export const POST = fetchV1;
