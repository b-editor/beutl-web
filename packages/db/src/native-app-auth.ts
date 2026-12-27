import { getDb } from "./provider";
import type { PrismaTransaction } from "./transaction";

export async function updateNativeAppAuthCode({
  id: identifier,
  userId,
  codeExpires,
  code,
  prisma,
}: {
  id: string;
  userId: string;
  codeExpires: Date;
  code: string;
  prisma?: PrismaTransaction;
}): Promise<boolean> {
  const db = prisma ?? (await getDb());
  const updated = await db.nativeAppAuth.updateMany({
    where: {
      id: identifier,
      code: null,
      userId: null,
    },
    data: {
      userId,
      codeExpires,
      code,
    },
  });
  return updated.count === 1;
}

export async function createNativeAppAuth({
  continueUrl,
  prisma,
}: {
  continueUrl: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.nativeAppAuth.create({
    data: {
      continueUrl,
    },
  });
}

export async function findNativeAppAuthById({
  id: identifier,
  prisma,
}: {
  id: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.nativeAppAuth.findFirst({
    where: {
      id: identifier,
    },
  });
}

export async function findNativeAppAuthBySessionId({
  sessionId,
  prisma,
}: {
  sessionId: string;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  return await db.nativeAppAuth.findFirst({
    where: {
      sessionId,
    },
  });
}

/** Consume only the exact, still-valid authorization observed by the exchange. */
export async function consumeNativeAppAuthCode({
  id,
  sessionId,
  userId,
  code,
  now = new Date(),
  prisma,
}: {
  id: string;
  sessionId: string;
  userId: string;
  code: string;
  now?: Date;
  prisma: PrismaTransaction;
}): Promise<boolean> {
  const consumed = await prisma.nativeAppAuth.deleteMany({
    where: { id, sessionId, userId, code, codeExpires: { gt: now } },
  });
  return consumed.count === 1;
}
