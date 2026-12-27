"use server";

import { getTranslation, type Zod } from "@beutl/i18n";
import { getLanguage } from "@beutl/next/language";
import { createFeedback } from "@beutl/db";
import { sendEmail } from "@beutl/email";
import { auth } from "@/lib/better-auth";
import { headers } from "next/headers";
import { isAuthEmailRateLimitError, limitFeedbackSend } from "@beutl/next/auth-email-rate-limit";

const feedbackSchema = (z: Zod) =>
  z.object({
    name: z.string().min(1).max(100),
    email: z.email(),
    category: z.enum(["BUG_REPORT", "FEATURE_REQUEST", "QUESTION", "OTHER"]),
    message: z.string().min(1).max(2000),
  });

export type State = {
  errors?: {
    name?: string[];
    email?: string[];
    category?: string[];
    message?: string[];
  };
  success?: boolean;
  message?: string | null;
};

export async function submitFeedback(state: State, formData: FormData): Promise<State> {
  const lang = await getLanguage();
  const { t, z, zodError } = await getTranslation(lang);

  const validated = feedbackSchema(z).safeParse(Object.fromEntries(formData.entries()), {
    error: zodError,
  });
  if (!validated.success) {
    return {
      errors: z.flattenError(validated.error).fieldErrors,
      message: t("invalidRequest"),
      success: false,
    };
  }

  const { name, email, category, message } = validated.data;

  try {
    const requestHeaders = await headers();
    await limitFeedbackSend(requestHeaders);
    // Only a missing session is anonymous; a failed lookup aborts submission.
    const session = await auth.api.getSession({ headers: requestHeaders });
    const userId = session?.user?.id ?? null;
    const categoryLabels: Record<string, string> = {
      BUG_REPORT: t("feedback:categories.BUG_REPORT"),
      FEATURE_REQUEST: t("feedback:categories.FEATURE_REQUEST"),
      QUESTION: t("feedback:categories.QUESTION"),
      OTHER: t("feedback:categories.OTHER"),
    };

    const dbSave = createFeedback({
      name,
      email,
      category,
      message,
      userId,
    });

    const emailNotification = sendEmail({
      to: "contact@beditor.net",
      subject: `[Feedback] ${categoryLabels[category]}: from ${name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")}`,
      body: `
        <h2>New Feedback Received</h2>
        <p><strong>Name:</strong> ${escapeHtml(name)}</p>
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Category:</strong> ${categoryLabels[category]}</p>
        <p><strong>Message:</strong></p>
        <p>${escapeHtml(message).replace(/\n/g, "<br/>")}</p>
      `,
      lang,
    });

    await Promise.all([dbSave, emailNotification]);

    return {
      success: true,
      message: t("feedback:successMessage"),
    };
  } catch (error) {
    if (isAuthEmailRateLimitError(error)) {
      return { success: false, message: t("feedback:rateLimited") };
    }
    console.error("Failed to submit feedback:", error);
    return {
      success: false,
      message: t("feedback:errorMessage"),
    };
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
