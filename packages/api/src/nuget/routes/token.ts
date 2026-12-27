import { Hono } from "hono";
import { z } from "zod";
import { addRequestAuditLog, auditLogActions } from "../../api/audit-log";
import { consumeRateLimits } from "../../api/rate-limit";
import { parseJsonWithBodyLimit } from "../../json-body";
import { nugetOrigin, type NugetEnv } from "../protocol";
import {
  createTrustedPublisherKey,
  findTrustedPublisher,
  TrustedPublishingError,
  verifyGitHubWorkflowToken,
} from "../trusted-publishers";

const requestSchema = z.object({
  username: z.string().trim().min(1).max(100),
  tokenType: z.literal("ApiKey"),
});

const routes = new Hono<NugetEnv>();

/**
 * NuGet Trusted Publishing: exchanges the OIDC token of a GitHub Actions run for a short-lived push key. The request,
 * the response and the `error` field are those of nuget.org, so that the NuGet/login action works with this server.
 */
routes.post("/", async (c) => {
  const unauthorized = (error: string) => {
    c.header("WWW-Authenticate", "Bearer");
    return c.json({ error }, 401);
  };
  const token = /^Bearer\s+(\S+)\s*$/iu.exec(c.req.header("Authorization") ?? "")?.[1];
  if (!token) return unauthorized("A bearer token is required");
  // An unreadable body is the caller's error, like one with other fields.
  const json = await parseJsonWithBodyLimit<unknown>(c.req, 4096).catch(() => undefined);
  const body = requestSchema.safeParse(json);
  if (!body.success)
    return c.json({ error: 'The body must have a "username", and "ApiKey" as "tokenType"' }, 400);
  const { username } = body.data;

  try {
    const claims = await verifyGitHubWorkflowToken(token, nugetOrigin(c));
    const publisher = await findTrustedPublisher(username, claims);
    if (publisher) {
      const limit = { max: 100, windowMilliseconds: 60 * 60_000 };
      if (
        !(await consumeRateLimits(c, [
          { key: `nuget-trusted-publishing-hour:${publisher.userId}`, ...limit },
        ]))
      )
        return c.json({ error: "Too many API keys were requested. Try again later." }, 429);
      const key = await createTrustedPublisherKey(publisher.id, claims, (tx, userId, id) =>
        addRequestAuditLog(
          c.req.raw,
          {
            userId,
            action: auditLogActions.account.apiKeyCreated,
            details: `kind: nuget, id: ${id}, scope: push, trustedPublisher: ${publisher.id}, repository: ${claims.repository}, run: ${claims.run_id}`,
          },
          tx,
        ),
      );
      if (key)
        return c.json({
          tokenType: "ApiKey",
          expires: key.expiresAt.toISOString(),
          apiKey: key.secret,
        });
    }
    // Only what the token says, so that the answer tells nothing about the user's settings.
    return unauthorized(
      `No trusted publisher of "${username}" matches the workflow ${claims.job_workflow_ref} ${
        claims.environment ? `in the environment "${claims.environment}"` : "without an environment"
      }`,
    );
  } catch (error) {
    if (error instanceof TrustedPublishingError) return unauthorized(error.message);
    throw error;
  }
});

export default routes;
