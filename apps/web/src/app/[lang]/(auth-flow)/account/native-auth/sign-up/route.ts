import { getAuth } from "@/lib/better-auth";
import { unauthorizedResponse } from "@/lib/internal-request";
import { getLanguage } from "@beutl/next/language";
import { type NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";

function isSameOriginFormPost(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;

  const expectedOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === expectedOrigin;
    } catch {
      // An Origin header that is not a valid URL is not this origin.
      return false;
    }
  }
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      // A Referer header that is not a valid URL is not this origin.
      return false;
    }
  }
  return fetchSite === "same-origin";
}

export async function POST(request: NextRequest) {
  if (!isSameOriginFormPost(request)) return unauthorizedResponse();

  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  const returnUrl = request.nextUrl.searchParams.get("returnUrl") || "";
  const lang = await getLanguage();

  const continueUrl = new URL(`/${lang}/account/sign-in`, request.nextUrl.origin);
  continueUrl.searchParams.set("returnUrl", returnUrl);

  if (session?.user) {
    await auth.api.signOut({
      headers: await headers(),
    });
  }

  return NextResponse.redirect(continueUrl.toString(), 303);
}
