"use server";

import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import { authenticated } from "@/lib/auth-guard";
import { createDevPackage, existsPackageName } from "@beutl/db";
import {
  PACKAGE_NAME_MAX_LENGTH,
  PACKAGE_NAME_MIN_LENGTH,
  PACKAGE_NAME_PATTERN,
} from "@beutl/core";
import { getLanguage } from "@beutl/next/language";
import { getTranslation, type Translator } from "@beutl/i18n";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

export type State = {
  errors?: {
    packageId?: string[];
  };
  success?: boolean;
  message?: string | null;
};

const formSchema = (t: Translator) =>
  z.object({
    audience: z.enum(["USER", "DEVELOPMENT"]).default("USER"),
    packageId: z
      .string()
      .regex(PACKAGE_NAME_PATTERN, t("developer:validation.packageIdCharacters"))
      .and(z.string().max(PACKAGE_NAME_MAX_LENGTH, t("developer:validation.packageIdMax")))
      .and(z.string().min(PACKAGE_NAME_MIN_LENGTH, t("developer:validation.packageIdMin"))),
  });

export async function createNewProject(state: State, formData: FormData): Promise<State> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    const validated = formSchema(t).safeParse(Object.fromEntries(formData.entries()));
    if (!validated.success) {
      return {
        errors: z.flattenError(validated.error).fieldErrors,
        message: t("developer:errors.invalidInput"),
        success: false,
      };
    }

    const { packageId, audience } = validated.data;
    if (await existsPackageName({ name: packageId })) {
      return {
        errors: {
          packageId: [t("developer:validation.packageIdTaken")],
        },
        message: t("developer:errors.invalidInput"),
        success: false,
      };
    }
    const { id } = await createDevPackage({
      name: packageId,
      audience,
      userId: session.user.id,
    });
    await addAuditLog({
      userId: session.user.id,
      action: auditLogActions.developer.createPackage,
      details: `packageId: ${id}, name: ${packageId}`,
    });
    revalidatePath(`/${lang}/dashboard/developer`);
    redirect(`/${lang}/dashboard/developer/projects/${packageId}`);
  });
}
