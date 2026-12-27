import { getDb } from "./provider";
import type { PrismaTransaction } from "./transaction";

// 1 ユーザーが同時に持つセッションは通常数件。異常に多い場合でも画面を壊さない上限。
export const USER_SECURITY_RELATION_LIMIT = 50;

// 管理画面のユーザー詳細に出すサインイン手段とセッション。トークンやパスワード
// ハッシュ、公開鍵などの秘密に近い値は選ばない。
export async function getUserSecurityOverview({
  userId,
  now = new Date(),
  prisma,
}: {
  userId: string;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  const [
    accounts,
    passkeys,
    sessions,
    refreshTokenFamilies,
    nativeDevices,
    nugetTokenCount,
    nugetTrustedPublisherCount,
    gitAccessTokenCount,
  ] = await Promise.all([
    db.account.findMany({
      where: { userId },
      select: { id: true, providerId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    db.passkey.findMany({
      where: { userId },
      select: {
        id: true,
        name: true,
        aaguid: true,
        deviceType: true,
        backedUp: true,
        createdAt: true,
        usedAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: USER_SECURITY_RELATION_LIMIT + 1,
    }),
    db.session.findMany({
      where: { userId, expiresAt: { gt: now } },
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        expiresAt: true,
        ipAddress: true,
        userAgent: true,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: USER_SECURITY_RELATION_LIMIT + 1,
    }),
    db.refreshTokenFamily.findMany({
      where: { userId, expiresAt: { gt: now } },
      select: { id: true, createdAt: true, expiresAt: true, revokedAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: USER_SECURITY_RELATION_LIMIT + 1,
    }),
    // OAuth でサインインした端末。付与はセッションとは別に残るので、別に示す。
    db.nativeDevice.findMany({
      where: { userId },
      select: { id: true, name: true, clientId: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: USER_SECURITY_RELATION_LIMIT + 1,
    }),
    db.nugetToken.count({ where: { userId, revokedAt: null, expiresAt: { gt: now } } }),
    db.nugetTrustedPublisher.count({ where: { userId } }),
    db.gitAccessToken.count({
      where: { ownerId: userId, revokedAt: null, repository: { deletedAt: null } },
    }),
  ]);
  return {
    accounts,
    passkeys,
    sessions,
    refreshTokenFamilies,
    nativeDevices,
    nugetTokenCount,
    nugetTrustedPublisherCount,
    gitAccessTokenCount,
  };
}

// 乗っ取りの疑いがある利用者として操作できる資格情報を、すべて失効させる。
// - Web のセッションを削除する。交換前の OAuth の認可コードも、セッションが無ければ使えない。
// - 旧方式のリフレッシュトークン系列を失効させる。失効済みの系列は
//   rotateNativeRefreshTokenByToken が、その系列で発行済みのアクセストークン (JWT) は
//   verifyBearer が拒否する。同意済みで交換前の認可コードは、交換すると新しい系列になるので消す。
// - メールで送った確認リンク (アカウントの削除など) は、サインインせずに使えるので消す。
// - OAuth の付与は、セッションを削除しても残って更新を続けられるので、端末の登録とともに消す。
// - NuGet と Git のトークンは、サインインとは別に使い続けられるので失効させる。
// - NuGet の Trusted Publishing の登録は、GitHub Actions から新しいトークンを取り続けられるので消す。
// Web の cookie キャッシュは、有効期限までは残る。
export async function revokeAllUserSessions({
  userId,
  now = new Date(),
  prisma,
}: {
  userId: string;
  now?: Date;
  prisma?: PrismaTransaction;
}) {
  const db = prisma ?? (await getDb());
  // 同じトランザクションに載るので順に発行する。
  const sessions = await db.session.deleteMany({ where: { userId } });
  const refreshTokenFamilies = await db.refreshTokenFamily.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  await db.nativeAppAuth.deleteMany({ where: { userId } });
  await db.confirmationToken.deleteMany({ where: { userId } });
  await db.oauthAccessToken.deleteMany({ where: { userId } });
  await db.oauthRefreshToken.deleteMany({ where: { userId } });
  const nativeDevices = await db.nativeDevice.deleteMany({ where: { userId } });
  const nugetTokens = await db.nugetToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  const nugetTrustedPublishers = await db.nugetTrustedPublisher.deleteMany({ where: { userId } });
  const gitAccessTokens = await db.gitAccessToken.updateMany({
    where: { ownerId: userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return {
    sessions: sessions.count,
    refreshTokenFamilies: refreshTokenFamilies.count,
    nativeDevices: nativeDevices.count,
    nugetTokens: nugetTokens.count,
    nugetTrustedPublishers: nugetTrustedPublishers.count,
    gitAccessTokens: gitAccessTokens.count,
  };
}
