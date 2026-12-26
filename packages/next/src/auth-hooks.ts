import "server-only";
import type { ValidateUserInfoResult, ValidateUserInfoSource } from "better-auth";
import { APIError, getOAuthState } from "better-auth/api";
import {
  getDb,
  isUniqueConstraintViolation,
  profileUserNameFilter,
  wasSignInMethodRemoved,
} from "@beutl/db";
import { addAuditLog, auditLogActions } from "./audit-log";

// アカウントの変更は、監査ログや最後の認証手段の検査を持つ Server Action だけに任せ、
// どのクライアントも呼ばない better-auth 自身のエンドポイントは閉じておく。
export const UNUSED_ACCOUNT_ENDPOINTS = [
  "/update-user",
  "/unlink-account",
  "/passkey/delete-passkey",
  "/passkey/update-passkey",
];

const PROVIDER_NAMES: Record<string, string> = { github: "GitHub", google: "Google" };

export function validateOAuthUserInfo({
  user,
  source,
}: {
  user: { emailVerified?: boolean };
  source: ValidateUserInfoSource;
}): ValidateUserInfoResult | undefined {
  const providerId = source.oauth?.providerId;
  if (source.method !== "oauth" || !providerId) return;
  // Returning sign-ins already resolve by providerId + accountId. A changed
  // provider email must not invalidate that binding or revoke existing sessions.
  if (source.action === "sign-in" || user.emailVerified === true) return;

  return {
    error: `${providerId}EmailNotVerified`,
    errorDescription: `A verified ${PROVIDER_NAMES[providerId] ?? providerId} email is required to create or link an account. Check your ${PROVIDER_NAMES[providerId] ?? providerId} email settings and try again.`,
  };
}

// 利用者が外した連携は、同じ外部アカウントでサインインしただけでは戻さない。侵害された
// 外部アカウントを切り離しても、メールアドレスの一致で連携が復活するのを防ぐ。
// サインイン済みの利用者が設定画面から加え直す連携は通す。
export async function refuseRemovedSignInMethod(
  account: { userId: string; providerId: string; accountId: string },
  ctx?: { path?: string } | null,
): Promise<void> {
  if (ctx?.path === "/link-social" || (await getOAuthState())?.link) return;
  if (!(await wasSignInMethodRemoved(account))) return;
  throw new APIError("FORBIDDEN", {
    code: "signInMethodRemoved",
    message:
      "This sign-in method was removed from the account. Sign in another way, then add it again in the security settings.",
  });
}

// better-auth の user.create.after は、どの Worker がユーザーを作ったかに関わらず
// 走る必要がある。Profile はアプリ全体が存在を前提にしており (公開プロフィール、
// パッケージの発行者表示など)、片方の Worker にだけフックがあると
// Profile を持たないユーザーが生まれる。
//
// 管理 Worker はサインアップ導線を塞いでいるが、better-auth には
// requestSignUp / idToken など設定だけでは塞ぎ切れない経路があるため、
// フック自体を両アプリで共有して取りこぼしを無くす。
export async function onUserCreated(user: {
  id: string;
  email?: string | null;
  name?: string | null;
}): Promise<void> {
  const db = await getDb();
  let userName = user.email?.split("@")[0];
  if (!userName) return;

  const original = userName;
  for (let i = 0; ; i++) {
    userName = i === 0 ? original : `${original}${i}`;
    const exists = await db.profile.findFirst({
      where: { userName: profileUserNameFilter(userName) },
    });
    if (exists) continue;
    try {
      await db.profile.create({
        data: {
          userId: user.id,
          displayName: user.name || userName,
          userName,
        },
      });
      break;
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      // A duplicate hook invocation must not loop forever on the userId key.
      if (await db.profile.findUnique({ where: { userId: user.id } })) return;
      // A concurrent signup claimed this name. Try the next suffix.
    }
  }

  await addAuditLog({
    userId: user.id,
    action: auditLogActions.authjs.createUser,
    details: `userName: ${userName}, email: ${user.email}`,
  });
}
