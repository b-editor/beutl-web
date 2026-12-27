import { getAuth } from "@/lib/better-auth";
import { fromThisSite, unauthorizedResponse } from "@/lib/internal-request";
import { getLanguage } from "@beutl/next/language";
import { type NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";

export async function POST(request: NextRequest) {
  if (!fromThisSite(request)) return unauthorizedResponse();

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
