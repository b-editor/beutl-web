import { Hono, type Context } from "hono";
import { z } from "zod";
import { createHash, MAX_AGENT_FEEDBACK_REQUEST_BYTES } from "@beutl/core";
import {
  consumeAuthEmailSendLimits,
  createFeedback,
  getDb,
  pruneAuthEmailSendLimits,
} from "@beutl/db";
import { getUserId } from "../api/auth";
import { apiErrorResponse, type ApiErrorCode } from "../api/error";
import { parseJsonWithBodyLimit } from "../ai/upload-limits";

// The feedback form is the only sender with an email address, so an agent report
// has no reply address. The body cap is shared with the Worker boundary.
const MAX_TITLE_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 8000;
const MAX_CONTEXT_VALUE_LENGTH = 200;
const ANONYMOUS_AGENT_NAME = "Beutl Agent";
const ANONYMOUS_AGENT_EMAIL = "noreply@beditor.net";

const feedbackRequestSchema = z
  .object({
    category: z.enum(["bug_report", "feature_request", "question", "other"]),
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
    // The desktop agent names the failing tool and its error code so a report can
    // be reproduced without project content or paths.
    tool: z.string().trim().max(MAX_CONTEXT_VALUE_LENGTH).optional(),
    errorCode: z.string().trim().max(MAX_CONTEXT_VALUE_LENGTH).optional(),
    traceId: z.string().trim().max(MAX_CONTEXT_VALUE_LENGTH).optional(),
    appVersion: z.string().trim().max(MAX_CONTEXT_VALUE_LENGTH).optional(),
    os: z.string().trim().max(MAX_CONTEXT_VALUE_LENGTH).optional(),
  })
  .strict();

type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

const categoryMap = {
  bug_report: "BUG_REPORT",
  feature_request: "FEATURE_REQUEST",
  question: "QUESTION",
  other: "OTHER",
} as const;

async function failure(
  c: Context,
  errorCode: ApiErrorCode,
  status: 400 | 429,
) {
  return c.json(await apiErrorResponse(errorCode), status);
}

function formatMessage(input: FeedbackRequest) {
  const context = [
    input.tool ? `tool: ${input.tool}` : null,
    input.errorCode ? `error: ${input.errorCode}` : null,
    input.appVersion ? `version: ${input.appVersion}` : null,
    input.os ? `os: ${input.os}` : null,
    input.traceId ? `trace: ${input.traceId}` : null,
  ].filter((line): line is string => line !== null);

  const head = `[Agent feedback] ${input.title}\n\n${input.message}`;
  return context.length === 0 ? head : `${head}\n\n---\n${context.join("\n")}`;
}

// An authenticated report belongs to the account that ran the agent. Anonymous
// reports use a name the admin dashboard can recognize as an agent instead of
// inventing a sender address the team cannot reply to.
async function resolveIdentity(userId: string | null) {
  if (userId) {
    const db = await getDb();
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true },
    });
    if (user) {
      return {
        userId,
        name: (user.name?.trim() || "Beutl user").slice(0, 100),
        email: user.email,
      };
    }
  }

  return { userId: null, name: ANONYMOUS_AGENT_NAME, email: ANONYMOUS_AGENT_EMAIL };
}

async function consumeFeedbackLimit(c: Context, userId: string | null) {
  // Only Cloudflare's overwritten header may establish an IP quota identity.
  // Without it (local development), every caller shares one quota.
  const ip = c.req.header("cf-connecting-ip")?.trim() || "no-trusted-ip";
  const [ipKey, userKey] = await Promise.all([
    createHash(ip),
    userId ? createHash(userId) : Promise.resolve(null),
  ]);
  const limits = [
    { key: `agent-feedback-ip-hour:${ipKey}`, max: 20, windowMilliseconds: 60 * 60_000 },
    { key: "agent-feedback-global-hour", max: 200, windowMilliseconds: 60 * 60_000 },
  ];
  if (userKey) {
    limits.push({
      key: `agent-feedback-user-hour:${userKey}`,
      max: 20,
      windowMilliseconds: 60 * 60_000,
    });
  }

  const now = new Date();
  const result = await consumeAuthEmailSendLimits(limits, now);
  if (result.allowed) await pruneAuthEmailSendLimits(now);
  return result;
}

// Agent-initiated feedback from the desktop app. The web form keeps its Server
// Action; this endpoint is the programmatic path for an agent that decides a
// Beutl defect or missing capability is worth reporting on its own.
const feedback = new Hono().post("/", async (c) => {
  c.header("Cache-Control", "no-store");

  let body: unknown;
  try {
    body = await parseJsonWithBodyLimit<unknown>(c.req, MAX_AGENT_FEEDBACK_REQUEST_BYTES);
  } catch {
    // A body over the cap or not valid JSON cannot be a report; the caller gets
    // the same 400 as any other unreadable request.
    return failure(c, "invalidRequestBody", 400);
  }

  const parsed = feedbackRequestSchema.safeParse(body);
  if (!parsed.success) {
    return failure(c, "invalidRequestBody", 400);
  }
  const input = parsed.data;

  const userId = await getUserId(c);
  const limit = await consumeFeedbackLimit(c, userId);
  if (!limit.allowed) {
    c.header("Retry-After", String(limit.retryAfter));
    return failure(c, "feedbackRateLimited", 429);
  }

  const identity = await resolveIdentity(userId);
  const created = await createFeedback({
    name: identity.name,
    email: identity.email,
    category: categoryMap[input.category],
    message: formatMessage(input),
    userId: identity.userId,
  });

  return c.json({ id: created.id }, 201);
});

export default feedback;
