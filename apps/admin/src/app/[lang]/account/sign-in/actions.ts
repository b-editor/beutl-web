"use server";

import { getAuth } from "@/lib/better-auth";
import { redirect } from "next/navigation";
import { getTranslation, type Zod } from "@beutl/i18n";
import { getLanguage } from "@beutl/next/language";
import { headers } from "next/headers";
import { resolveSafeReturnUrl } from "@beutl/next/local-redirect";
import { isAuthEmailRateLimitError } from "@beutl/next/auth-email-rate-limit";

const emailSchema = (z: Zod) =>
  z.object({
    email: z.email(),
    returnUrl: z.string().optional(),
  });

type State = {
  errors?: {
    email?: string[];
  };
  message?: string;
};

export async function signInWithEmailAction(state: State, formData: FormData): Promise<State> {
  const lang = await getLanguage();
  const { z, t, zodError } = await getTranslation(lang);
  const validationResult = emailSchema(z).safeParse(Object.fromEntries(formData.entries()), {
    error: zodError,
  });
  if (!validationResult.success) {
    return { errors: z.flattenError(validationResult.error).fieldErrors };
  }
  const { email, returnUrl } = validationResult.data;
  // hidden input はクライアントが差し替えられるため、ページ側で正規化済みでも
  // ここで検証し直す。外部オリジンを callbackURL に渡すと better-auth の
  // originCheck に弾かれ、サインイン自体が失敗する。
  const safeReturnUrl = await resolveSafeReturnUrl(returnUrl);

  // 登録の有無を応答から読み取れないよう、どのアドレスも同じ流れにする。
  // 未登録のアドレスはリンクを開いてもサインインできない (disableSignUp)。
  const auth = await getAuth();
  try {
    const response = await auth.api.signInMagicLink({
      body: {
        email: email,
        callbackURL: safeReturnUrl || `/${lang}/admin`,
        errorCallbackURL: `/${lang}/account/sign-in`,
      },
      headers: await headers(),
    });
    if (!response.status) return { message: t("auth:errors.magicLink") };
  } catch (error) {
    if (isAuthEmailRateLimitError(error)) return { message: t("auth:errors.emailRateLimited") };
    throw error;
  }

  redirect(`/${lang}/account/verify-request`);
}
