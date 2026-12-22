import type { Context } from "hono";
import {
  consumeAuthEmailSendLimits,
  pruneAuthEmailSendLimits,
  type AuthEmailSendLimit,
} from "@beutl/db";

/** Count a request in the shared counters. A refused request already has its Retry-After header. */
export async function consumeRateLimits(
  c: Context,
  limits: readonly AuthEmailSendLimit[],
): Promise<boolean> {
  const now = new Date();
  const result = await consumeAuthEmailSendLimits(limits, now);
  if (result.allowed) await pruneAuthEmailSendLimits(now);
  else c.header("Retry-After", String(result.retryAfter));
  return result.allowed;
}
