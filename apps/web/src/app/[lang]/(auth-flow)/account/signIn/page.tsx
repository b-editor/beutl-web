// @deprecated camelCase /account/signIn, kept only for old desktop builds. The
// live route is /account/native-auth/sign-in (this page just redirects there).
// Remove once client telemetry confirms no shipped client requests this URL.
// デスクトップアプリからのログインページ（互換用に残しているが、今後は使わない）

import { redirect } from "next/navigation";
import { firstSearchParam } from "@/lib/search-params";

export default async function Page(props: {
  searchParams: Promise<{ returnUrl: string }>;
  params: Promise<{ lang: string }>;
}) {
  const params = await props.params;

  const { lang } = params;

  const searchParams = await props.searchParams;

  const returnUrl = firstSearchParam(searchParams.returnUrl) ?? "";

  redirect(`/${lang}/account/native-auth/sign-in?returnUrl=${encodeURIComponent(returnUrl)}`);
}
