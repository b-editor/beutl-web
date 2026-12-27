"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authenticated, throwIfUnauth } from "@/lib/auth-guard";
import type { ActionResult } from "@beutl/core";
import { getLanguage } from "@beutl/next/language";
import { getTranslation } from "@beutl/i18n";
import { getEmailVerifiedByUserId } from "@beutl/db";
import {
  deleteAccount,
  deleteOtherSessions,
  isRecentSignIn,
  removedSignInMethodDetails,
  retrieveAccounts,
  startRetryableTransaction,
} from "@beutl/db";
import {
  deletePasskey as deleteDbPasskey,
  getPasskeysByUserId,
  updatePasskeyName,
} from "@beutl/db";
import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";

export type State = {
  success?: boolean;
  message?: string | null;
};

export async function removeAccount(state: State, formData: FormData): Promise<State> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    const accountId = formData.get("accountId") as string | null;
    const providerId = formData.get("providerId") as string | null;

    if (!accountId || !providerId) {
      return { success: false, message: t("invalidRequest") };
    }

    const result = await startRetryableTransaction<State>(async (tx) => {
      const accounts = await retrieveAccounts({ userId: session.user.id, prisma: tx });
      if (!accounts.length) {
        return { success: false, message: "Account not found" };
      }

      const remain = accounts.filter(
        (account) => !(account.accountId === accountId && account.providerId === providerId),
      );
      if (remain.length === accounts.length) {
        return { success: false, message: "Account not found" };
      }

      if (remain.length === 0) {
        const passkeys = await getPasskeysByUserId({ userId: session.user.id, prisma: tx });
        if (
          passkeys.length === 0 &&
          !(await getEmailVerifiedByUserId({ userId: session.user.id, prisma: tx }))
        ) {
          return {
            success: false,
            message: t("account:security.cannotRemoveAccount"),
          };
        }
      }

      const deleted = await deleteAccount({
        userId: session.user.id,
        accountId,
        providerId,
        prisma: tx,
      });
      if (!deleted) {
        return { success: false, message: "Account not found" };
      }
      // A session does not say which method created it, so end every other one.
      await deleteOtherSessions({
        userId: session.user.id,
        keepSessionId: session.session.id,
        prisma: tx,
      });
      // wasSignInMethodRemoved reads this entry, so it commits together with the removal.
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.account.signInMethodDeleted,
        details: removedSignInMethodDetails({ providerId, accountId }),
        prisma: tx,
      });
      return { success: true };
    });
    if (!result.success) return result;
    revalidatePath(`/${lang}/dashboard/account/security`);
    return { success: true };
  }, true);
}

export async function renamePasskey({ id, name }: { id: string; name: string }): Promise<void> {
  const session = await throwIfUnauth(true);
  const lang = await getLanguage();
  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > 512 ||
    trimmedName.length === 0 ||
    trimmedName.length > 100
  ) {
    redirect(`/${lang}/dashboard/account/security`);
  }
  await updatePasskeyName({
    credentialID: id,
    userId: session.user.id,
    name: trimmedName,
  });
  revalidatePath(`/${lang}/dashboard/account/security`);
  redirect(`/${lang}/dashboard/account/security`);
}

export async function deletePasskey({ id }: { id: string }): Promise<ActionResult> {
  const session = await throwIfUnauth(true);
  const lang = await getLanguage();
  const { t } = await getTranslation(lang);
  if (typeof id !== "string" || id.length === 0 || id.length > 512) {
    return { success: false, message: t("invalidRequest") };
  }

  // Without its passkeys, an account is no longer asked to confirm with one. A user who lost
  // the passkey can still sign in another way and remove it.
  if (!(await isRecentSignIn({ userId: session.user.id, sessionId: session.session.id }))) {
    return { success: false, message: t("account:security.signInAgain") };
  }

  const outcome = await startRetryableTransaction<ActionResult>(async (tx) => {
    const passkeys = await getPasskeysByUserId({ userId: session.user.id, prisma: tx });
    const accounts = await retrieveAccounts({ userId: session.user.id, prisma: tx });

    const passkeyToDelete = passkeys.find((p) => p.credentialID === id);
    if (!passkeyToDelete) {
      return { success: false, message: "Passkey not found" };
    }

    const totalAuthMethods = accounts.length + passkeys.length;
    if (totalAuthMethods <= 1) {
      if (!(await getEmailVerifiedByUserId({ userId: session.user.id, prisma: tx }))) {
        return { success: false, message: t("account:security.cannotRemoveAccount") };
      }
    }

    await deleteDbPasskey({
      userId: session.user.id,
      credentialID: id,
      prisma: tx,
    });
    await deleteOtherSessions({
      userId: session.user.id,
      keepSessionId: session.session.id,
      prisma: tx,
    });
    await addAuditLog({
      userId: session.user.id,
      action: auditLogActions.account.signInMethodDeleted,
      details: `provider: passkey, credentialID: ${id}`,
      prisma: tx,
    });
    return { success: true };
  });
  if (!outcome.success) return outcome;
  revalidatePath(`/${lang}/dashboard/account/security`);
  redirect(`/${lang}/dashboard/account/security`);
}
