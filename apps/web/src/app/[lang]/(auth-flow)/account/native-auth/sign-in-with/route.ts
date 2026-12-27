import { type NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/better-auth";
import { getLanguage } from "@beutl/next/language";
import { headers } from "next/headers";

const ALLOWED_PROVIDERS = new Set(["google", "github"]);

export async function GET(request: NextRequest) {
  const auth = await getAuth();
  const searchParams = request.nextUrl.searchParams;
  const returnUrl = searchParams.get("returnUrl") || "";
  const provider = (searchParams.get("provider") || "").toLowerCase();
  const lang = await getLanguage();

  const session = await auth.api.getSession({ headers: await headers() });
  const continueUrl = new URL(`/${lang}/account/native-auth/continue`, request.nextUrl.origin);
  continueUrl.searchParams.set("returnUrl", returnUrl);

  if (!session?.user) {
    const signInUrl = new URL(`/${lang}/account/sign-in`, request.nextUrl.origin);
    signInUrl.searchParams.set("returnUrl", continueUrl.toString());
    if (!ALLOWED_PROVIDERS.has(provider)) {
      return NextResponse.redirect(signInUrl);
    }
    try {
      const response = await auth.api.signInSocial({
        body: {
          provider,
          callbackURL: continueUrl.toString(),
        },
      });
      if (response.url) {
        return NextResponse.redirect(response.url);
      }
    } catch {
      // Fall back to the sign-in page if provider initialization fails.
    }
    return NextResponse.redirect(signInUrl);
  } else {
    // アカウントが存在する
    return NextResponse.redirect(continueUrl.toString());
  }
}
