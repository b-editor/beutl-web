"use server";

import { revalidatePath } from "next/cache";
import { updateProfileDisplayName } from "@beutl/db";
import { getTranslation } from "@beutl/i18n";
import { getLanguage } from "@beutl/next/language";
import { authenticated } from "@/lib/auth-guard";

type State = {
  message?: string;
  success?: boolean;
};

export async function updateDisplayName(_state: State, formData: FormData): Promise<State> {
  return await authenticated(async (session) => {
    const { t, z, zodError } = await getTranslation(await getLanguage());
    const validated = z
      .string()
      .max(50)
      .safeParse(formData.get("displayName"), { error: zodError });
    if (!validated.success) {
      return {
        message: validated.error.issues[0]?.message ?? t("invalidRequest"),
        success: false,
      };
    }
    const updated = await updateProfileDisplayName({
      userId: session.user.id,
      displayName: validated.data,
    });
    if (!updated) return { message: t("somethingWentWrongDescription"), success: false };
    // The saved name is also rendered by the shared dashboard layout and other
    // pages. Refresh them without waiting for the auth cookie to expire.
    revalidatePath("/", "layout");
    return { message: t("account:profile.displayNameUpdated"), success: true };
  });
}
