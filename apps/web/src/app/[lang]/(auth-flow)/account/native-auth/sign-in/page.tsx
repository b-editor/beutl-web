import { auth } from "@/lib/better-auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { firstSearchParam } from "@/lib/search-params";

export default async function Page(props: PageProps<"/[lang]/account/native-auth/sign-in">) {
  const params = await props.params;

  const { lang } = params;

  const searchParams = await props.searchParams;

  const returnUrl = firstSearchParam(searchParams.returnUrl) ?? "";

  const session = await auth.api.getSession({ headers: await headers() });
  const continueUrl =
    `/${lang}/account/native-auth/continue?returnUrl=${encodeURIComponent(returnUrl)}` as const;

  if (!session?.user) {
    redirect(`/${lang}/account/sign-in?returnUrl=${encodeURIComponent(continueUrl)}`);
  } else {
    // アカウントが存在する
    redirect(continueUrl);
  }
}
