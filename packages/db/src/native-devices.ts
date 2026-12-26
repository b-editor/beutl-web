import {
  NATIVE_CLIENT_ID,
  NATIVE_CLIENT_IDS,
  NATIVE_CLIENT_NAME,
  isNativeClientId,
  nativeOAuthConfirmation,
  nativeOAuthConfirmationJkt,
} from "@beutl/core";
import { getDb } from "./provider";
import { startRetryableTransaction, type PrismaTransaction } from "./transaction";

export async function listNativeDevices(userId: string) {
  const db = await getDb();
  const [devices, grants, legacy] = await Promise.all([
    db.nativeDevice.findMany({
      where: { userId, clientId: { in: [...NATIVE_CLIENT_IDS] } },
      orderBy: { createdAt: "desc" },
    }),
    db.oauthRefreshToken.findMany({
      where: {
        userId,
        clientId: { in: [...NATIVE_CLIENT_IDS] },
        revoked: null,
        expiresAt: { gt: new Date() },
      },
      select: { clientId: true, confirmation: true },
    }),
    // Desktop builds from before device sign-in hold a refresh token family and have no name.
    db.refreshTokenFamily.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  // Match the client too: a phone that updates from the desktop client to its own client keeps its key, leaving
  // two registrations with the same thumbprint; only the registration whose own client still has a grant is live.
  const grantKey = (clientId: string, confirmation: string) => `${clientId}\n${confirmation}`;
  const keys = new Set(
    grants.flatMap(({ clientId, confirmation }) =>
      confirmation ? [grantKey(clientId, confirmation)] : [],
    ),
  );
  return [
    ...devices.filter((device) =>
      keys.has(grantKey(device.clientId, nativeOAuthConfirmation(device.keyThumbprint))),
    ),
    ...legacy.map((family) => ({
      ...family,
      name: NATIVE_CLIENT_NAME,
      clientId: NATIVE_CLIENT_ID,
    })),
  ]
    .toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map(({ id, name, clientId, createdAt }) => ({
      id,
      name,
      clientId,
      createdAt: createdAt.toISOString(),
    }));
}

export async function revokeNativeDevice(userId: string, id: string) {
  return startRetryableTransaction(async (tx) => {
    const device = await tx.nativeDevice.findFirst({
      where: { id, userId, clientId: { in: [...NATIVE_CLIENT_IDS] } },
    });
    if (!device) {
      const legacy = await tx.refreshTokenFamily.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (legacy.count !== 1) return false;
      await revokeIssuedGitTokens(tx, userId, id);
      return true;
    }
    await deleteNativeGrants(
      tx,
      userId,
      device.clientId,
      nativeOAuthConfirmation(device.keyThumbprint),
    );
    await tx.nativeDevice.delete({ where: { id } });
    await revokeIssuedGitTokens(tx, userId, id);
    return true;
  });
}

// A Git token never expires, so one that a device created would outlive its disconnection.
async function revokeIssuedGitTokens(tx: PrismaTransaction, ownerId: string, deviceId: string) {
  await tx.gitAccessToken.updateMany({
    where: { ownerId, issuedByDeviceId: deviceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Whether `id`, as listed by listNativeDevices, has not been disconnected. */
export async function isNativeSignInActive(tx: PrismaTransaction, userId: string, id: string) {
  if (await tx.nativeDevice.findFirst({ where: { id, userId }, select: { id: true } })) return true;
  const legacy = await tx.refreshTokenFamily.findFirst({
    where: { id, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  return legacy !== null;
}

// Deletes one device's grants, including rotated tokens: Better Auth treats
// revoked-token reuse as a reason to invalidate every grant for the client/user.
async function deleteNativeGrants(
  tx: PrismaTransaction,
  userId: string,
  clientId: string,
  confirmation: string,
) {
  const where = { userId, clientId, confirmation };
  await tx.oauthAccessToken.deleteMany({ where });
  await tx.oauthRefreshToken.deleteMany({ where });
}

// Finds a rotated refresh token that came back after the provider's reuse interval. The
// caller verifies a DPoP proof for its device key before ending that device's grants.
// `storedToken` is the token as the provider stores it.
export async function findReplayedNativeGrant(storedToken: string) {
  const db = await getDb();
  const token = await db.oauthRefreshToken.findUnique({ where: { token: storedToken } });
  if (!token?.revoked || !isNativeClientId(token.clientId) || !token.confirmation) return null;
  // The provider's own test for a rotated token it still answers with the saved response.
  if (
    token.rotatedAt &&
    token.rotationReplayExpiresAt &&
    token.rotationReplayExpiresAt >= new Date()
  )
    return null;
  return {
    userId: token.userId,
    clientId: token.clientId,
    confirmation: token.confirmation,
  };
}

// Ends the grants of the device whose rotated refresh token came back after the reuse
// interval, and of no other device. The caller must first verify the proof's key thumbprint.
export async function endReplayedNativeGrant(storedToken: string, verifiedJkt: string) {
  const grant = await findReplayedNativeGrant(storedToken);
  if (!grant || nativeOAuthConfirmationJkt(grant.confirmation) !== verifiedJkt) return null;
  const { userId, clientId, confirmation } = grant;
  await startRetryableTransaction((tx) => deleteNativeGrants(tx, userId, clientId, confirmation));
  return userId;
}

// Includes provider-owned DPoP reservations and expired authorization codes.
export async function cleanupExpiredAuthVerifications(now: Date) {
  const db = await getDb();
  const expired = await db.verification.findMany({
    where: { expiresAt: { lt: now } },
    orderBy: { expiresAt: "asc" },
    take: 10_000,
    select: { id: true },
  });
  if (!expired.length) return { count: 0 };
  return db.verification.deleteMany({
    where: { id: { in: expired.map((row) => row.id) }, expiresAt: { lt: now } },
  });
}
