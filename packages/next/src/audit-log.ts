import "server-only";
import { trustedClientAddress } from "@beutl/core";
import { createAuditLog, type PrismaTransaction } from "@beutl/db";
import { headers } from "next/headers";

export { auditLogActions } from "@beutl/db";

export async function addAuditLog({
  userId,
  action,
  details,
  prisma,
}: {
  userId: string | null;
  action: string;
  details?: string;
  // 監査対象の書き込みと同じトランザクションに載せるために渡す。
  prisma?: PrismaTransaction;
}) {
  const h = await headers();

  // The owner API's addRequestAuditLog records the address by the same rule.
  const ipAddress = trustedClientAddress(h);
  const userAgent = h.get("User-Agent");
  const port = h.get("Mod-CF-Client-Port");
  await createAuditLog({
    userId,
    action,
    details,
    ipAddress,
    userAgent,
    port,
    prisma,
  });
}
