import { auditLogActions } from "./audit-log";
import { getDb } from "./provider";
import type { PrismaTransaction } from "./transaction";

// Better Auth uses accountId and providerId instead of providerAccountId and provider
export async function retrieveAccounts({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.account.findMany({
    where: {
      userId: userId,
    },
    select: {
      accountId: true,
      providerId: true,
    },
  });
}

export async function retrieveAccountsWithIdToken({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.account.findMany({
    where: {
      userId: userId,
    },
    select: {
      accountId: true,
      providerId: true,
      idToken: true,
    },
  });
}

export async function deleteAccount({
  userId,
  accountId,
  providerId,
  prisma,
}: {
  userId: string;
  accountId: string;
  providerId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  const deleted = await db.account.deleteMany({
    where: {
      userId,
      accountId,
      providerId,
    },
  });
  return deleted.count === 1;
}

type SignInMethod = { userId: string; providerId: string; accountId: string };

/** The audit entry is the record that a user removed this identity, so both sides build it here. */
export const removedSignInMethodDetails = ({
  providerId,
  accountId,
}: Pick<SignInMethod, "providerId" | "accountId">) =>
  `provider: ${providerId}, accountId: ${accountId}`;

export async function wasSignInMethodRemoved(method: SignInMethod): Promise<boolean> {
  const removal = await (
    await getDb()
  ).auditLog.findFirst({
    where: {
      userId: method.userId,
      action: auditLogActions.account.signInMethodDeleted,
      details: removedSignInMethodDetails(method),
    },
    select: { id: true },
  });
  return removal !== null;
}
