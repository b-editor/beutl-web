import { Hono } from "hono";
import { apiErrorResponse } from "../api/error";

// The AI service is discontinued. Beutl 2.0.0-preview.8 to preview.22 still
// have its screens; they show the message of this answer and do not retry a 410.
const app = new Hono().all("*", async (c) =>
  c.json(await apiErrorResponse("aiServiceDiscontinued"), { status: 410 }),
);

export default app;
