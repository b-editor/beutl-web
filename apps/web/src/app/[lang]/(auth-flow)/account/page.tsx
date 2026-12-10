import { auth } from "@/lib/better-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export default async function Page(props: PageProps<"/[lang]/account">) {
  const params = await props.params;

  const { lang } = params;

  const headersList = await headers();
  const session = await auth.api.getSession({ headers: headersList });
  const dashboardUrl = `/${lang}/dashboard` as const;
  if (!session?.user) {
    redirect(`/${lang}/account/sign-in?returnUrl=${encodeURIComponent(dashboardUrl)}`);
  }

  redirect(dashboardUrl);
}
