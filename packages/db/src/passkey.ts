import { getDb } from "./provider";
import type { PrismaTransaction } from "./transaction";

export async function deletePasskey({
  credentialID,
  userId,
  prisma,
}: {
  credentialID: string;
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  await db.passkey.delete({
    where: {
      credentialID,
      userId,
    },
  });
}

export async function updatePasskeyName({
  credentialID,
  userId,
  name,
  prisma,
}: {
  credentialID: string;
  userId: string;
  name: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  await db.passkey.update({
    where: {
      credentialID,
      userId,
    },
    data: {
      name,
    },
  });
}

export async function getPasskeysByUserId({
  userId,
  prisma,
}: {
  userId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma || (await getDb());
  return await db.passkey.findMany({
    where: {
      userId,
    },
    select: {
      id: true,
      credentialID: true,
      name: true,
      aaguid: true,
      deviceType: true,
      backedUp: true,
      createdAt: true,
      usedAt: true,
    },
  });
}

const PASSKEY_CONFIRMATION_MS = 5 * 60_000;

/** True when the user has no passkey, or when this session was signed in with one just now. */
export async function hasRecentPasskeyConfirmation({
  userId,
  sessionId,
  now = new Date(),
}: {
  userId: string;
  sessionId: string;
  now?: Date;
}): Promise<boolean> {
  const db = await getDb();
  if (!(await db.passkey.count({ where: { userId } }))) return true;
  const session = await db.session.findUnique({ where: { id: sessionId } });
  return (
    !!session?.passkeyVerifiedAt &&
    now.getTime() - session.passkeyVerifiedAt.getTime() <= PASSKEY_CONFIRMATION_MS
  );
}
