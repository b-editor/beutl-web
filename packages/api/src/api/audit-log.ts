import { trustedClientAddress } from "@beutl/core";
import { createAuditLog, type PrismaTransaction } from "@beutl/db";

export { auditLogActions } from "@beutl/db";

/**
 * Records a change made through the API as `addAuditLog` (@beutl/next/audit-log) records the same change made in
 * the dashboard. That helper reads Next's `headers()`, which a Hono route does not have, so the address, user agent
 * and port come from the request's own headers here, by the same rules.
 */
export async function addRequestAuditLog(
  request: Request,
  { userId, action, details }: { userId: string; action: string; details: string },
  prisma?: PrismaTransaction,
) {
  const headers = request.headers;
  await createAuditLog({
    userId,
    action,
    details,
    ipAddress: trustedClientAddress(headers),
    userAgent: headers.get("User-Agent"),
    port: headers.get("Mod-CF-Client-Port"),
    prisma,
  });
}
