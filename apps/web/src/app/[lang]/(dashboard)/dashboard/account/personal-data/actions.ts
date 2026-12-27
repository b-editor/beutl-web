"use server";

import { authenticated } from "@/lib/auth-guard";
import { z } from "zod";
import { emailButton, sendEmail as sendEmailUsingResend } from "@beutl/email";
import { ConfirmationTokenPurpose } from "@prisma/client";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getTranslation, type AvailableLanguage } from "@beutl/i18n";
import { getLanguage } from "@beutl/next/language";
import { findEmailByUserId } from "@beutl/db";
import { deleteManyConfirmationTokens } from "@beutl/db";
import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import { isAuthEmailRateLimitError, limitAuthEmailSend } from "@beutl/next/auth-email-rate-limit";
import { issueConfirmationToken } from "@/lib/confirmation-token-flow";

type State = {
  message?: string;
  success?: boolean;
};

const emptyStringToUndefined = z.literal("").transform(() => undefined);
const emailSchema = z.object({
  cancel: z.literal("true").optional().or(emptyStringToUndefined),
});

async function sendEmail(email: string, token: string, lang: AvailableLanguage) {
  const { t } = await getTranslation(lang);
  const url = new URL(
    "/dashboard/account/personal-data/handle",
    process.env.BETTER_AUTH_URL || "http://localhost:3000",
  );
  url.searchParams.set("token", token);
  url.searchParams.set("identifier", email);
  await sendEmailUsingResend({
    to: email,
    subject: t("account:data.confirmationAccountDeletion.title"),
    body: `
      <p>${t("account:data.confirmationAccountDeletion.body")}</p>
      ${emailButton(url.toString(), t("account:data.deleteAccount"))}
    `,
    lang,
  });
}

export async function submit(state: State, formData: FormData): Promise<State> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    const validated = emailSchema.safeParse(Object.fromEntries(formData.entries()));
    if (!validated.success) {
      console.error(validated.error);
      return {
        message: validated.error.issues[0]?.message ?? t("invalidRequest"),
        success: false,
      };
    }

    if (validated.data.cancel) {
      await deleteManyConfirmationTokens({
        userId: session.user.id,
        purpose: ConfirmationTokenPurpose.ACCOUNT_DELETE,
      });
      revalidatePath(`/${lang}/dashboard/account/personal-data`);
      return {
        message: t("account:data.canceledAccountDeletion"),
        success: true,
      };
    }

    const user = await findEmailByUserId({ userId: session.user.id });
    if (!user) {
      return {
        message: t("userNotFound"),
        success: false,
      };
    }
    try {
      await limitAuthEmailSend(user.email, await headers());
    } catch (error) {
      if (isAuthEmailRateLimitError(error)) {
        return { success: false, message: t("auth:errors.emailRateLimited") };
      }
      throw error;
    }
    const token = await issueConfirmationToken({
      identifier: user.email,
      userId: session.user.id,
      purpose: ConfirmationTokenPurpose.ACCOUNT_DELETE,
    });
    const sendRequest = sendEmail(user.email, token, lang);

    await Promise.all([sendRequest]);
    await addAuditLog({
      userId: session.user.id,
      action: auditLogActions.account.sentDeleteAccountConfirmation,
      details: "",
    });
    revalidatePath(`/${lang}/dashboard/account/personal-data`);
    return {
      message: t("account:data.sentEmail"),
      success: true,
    };
  }, true);
}
