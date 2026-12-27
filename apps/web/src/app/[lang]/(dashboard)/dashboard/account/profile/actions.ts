"use server";

import { getTranslation, Zod } from "@beutl/i18n";
import { authenticated } from "@/lib/auth-guard";
import {
  deleteSocialProfiles,
  getSocialProviders,
  getProfileByUserId,
  ProfileUserNameTakenError,
  startRetryableTransaction,
  upsertProfile,
  upsertSocialProfile,
} from "@beutl/db";
import { getLanguage } from "@beutl/next/language";
import { revalidatePath } from "next/cache";

const emptyStringToUndefined = (z: Zod) => z.literal("").transform(() => undefined);
const profileSchema = (z: Zod) =>
  z.object({
    displayName: z.string().max(50),
    userName: z.string().min(1).max(64),
    bio: z.string().max(150).optional().or(z.literal("")),
    x: z.string().max(64).startsWith("@").optional().or(emptyStringToUndefined(z)),
    github: z.string().max(64).optional().or(emptyStringToUndefined(z)),
    youtube: z.string().max(64).startsWith("@").optional().or(emptyStringToUndefined(z)),
    custom: z
      .url({ protocol: /^https?$/ })
      .max(255)
      .optional()
      .or(emptyStringToUndefined(z)),
  });

export type State = {
  errors?: {
    displayName?: string[];
    userName?: string[];
    bio?: string[];
    x?: string[];
    github?: string[];
    youtube?: string[];
    custom?: string[];
  };
  success?: boolean;
  message?: string | null;
};

export async function updateProfile(state: State, formData: FormData): Promise<State> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t, z, zodError } = await getTranslation(lang);
    const validated = profileSchema(z).safeParse(Object.fromEntries(formData.entries()), {
      error: zodError,
    });
    if (!validated.success) {
      return {
        errors: z.flattenError(validated.error).fieldErrors,
        message: t("invalidRequest"),
        success: false,
      };
    }

    const { displayName, userName, bio, x, github, youtube, custom } = validated.data;

    try {
      const validationError = await startRetryableTransaction(async (prisma) => {
        // Signups have historically used the email local part verbatim. Compare
        // with the stored identity inside this transaction, not a client claim.
        const current = await getProfileByUserId(session.user.id, prisma);
        if (userName !== current?.userName) {
          const name = z
            .string()
            .regex(/^[a-zA-Z0-9_-]+$/)
            .safeParse(userName, { error: zodError });
          if (!name.success) {
            return {
              success: false,
              message: t("invalidRequest"),
              errors: { userName: name.error.issues.map((issue) => issue.message) },
            };
          }
        }
        // A rejected name must not partially change the social links either.
        await upsertProfile({ userId: session.user.id, displayName, userName, bio, prisma });
        const values: Record<string, string | undefined> = { x, github, youtube, custom };
        const providers = await getSocialProviders(Object.keys(values), prisma);
        await Promise.all(
          providers.map((provider) => {
            const value = values[provider.provider];
            return value
              ? upsertSocialProfile({
                  userId: session.user.id,
                  providerId: provider.id,
                  value,
                  prisma,
                })
              : deleteSocialProfiles({ userId: session.user.id, providerId: provider.id, prisma });
          }),
        );
        return null;
      });
      if (validationError) return validationError;
    } catch (error) {
      if (!(error instanceof ProfileUserNameTakenError)) throw error;
      const message = t("account:profile.userNameTaken");
      return { success: false, message, errors: { userName: [message] } };
    }
    // The saved identity is also rendered by the shared dashboard layout and
    // other pages. Refresh them without waiting for the auth cookie to expire.
    revalidatePath("/", "layout");
    return {
      success: true,
      message: t("account:profile.profileUpdated"),
    };
  });
}
