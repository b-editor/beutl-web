import { availableLanguages, getTranslation } from "@beutl/i18n";
import { auth } from "@/lib/better-auth";
import { Avatar, AvatarFallback, AvatarImage } from "@beutl/ui/ui/avatar";
import { Button } from "@beutl/ui/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@beutl/ui/ui/card";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Route } from "next";
import { headers } from "next/headers";
import { resolveNativeAuthReturnUrl } from "@beutl/next/local-redirect";
import { AuthLegalLinks } from "@/components/auth/legal-links";

export default async function Page(props: PageProps<"/[lang]/account/native-auth/continue">) {
  const params = await props.params;

  const { lang } = params;

  const searchParams = await props.searchParams;

  // A same-origin path or an allowed desktop callback URL, checked at runtime.
  const returnUrl = ((await resolveNativeAuthReturnUrl(searchParams.returnUrl)) ??
    `/${lang}`) as Route;

  // The handler obtains consent immediately before issuing a code. Keep this
  // confirmation page for legacy callbacks, but avoid a second consent there.
  const pathname = returnUrl.split(/[?#]/, 1)[0];
  if (
    pathname === "/api/auth/oauth2/authorize" ||
    ["", ...availableLanguages].some(
      (language) => pathname === `${language ? `/${language}` : ""}/account/native-auth/handler`,
    )
  ) {
    redirect(returnUrl);
  }

  // 遷移先の検証はこのページが一手に引き受けるため、サインイン/サインアップへは
  // 遷移先そのものではなくこのページの URL を渡す (handler ページと同じ形)。
  const continueUrl = `/${lang}/account/native-auth/continue?returnUrl=${encodeURIComponent(returnUrl)}`;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    redirect(`/${lang}/account/sign-in?returnUrl=${encodeURIComponent(continueUrl)}`);
  }
  const user = session.user;
  const { t } = await getTranslation(lang);

  return (
    <div className="h-screen flex items-center justify-center">
      <div className="w-[350px] flex flex-col gap-4 relative">
        <div className="flex gap-2 absolute bottom-full left-1/2 -translate-x-1/2 -translate-y-4">
          <Image
            width={40}
            height={40}
            className="w-10 h-10 align-bottom"
            unoptimized
            src="/img/logo_mark.png"
            alt="Logo"
          />
          <h1 className="font-semibold text-3xl mt-1">Beutl</h1>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{t("auth:confirmation")}</CardTitle>
            <CardDescription>{t("auth:doYouWantToContinue")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="w-full flex gap-4">
              <Avatar className="w-12 h-12">
                <AvatarFallback>{user.email?.charAt(0)?.toUpperCase()}</AvatarFallback>
                {user.image && <AvatarImage src={user.image} alt="Profile image" />}
              </Avatar>
              <div className="flex flex-col">
                <p className="font-bold">{user.name}</p>
                <p className="text-muted-foreground">{user.email}</p>
              </div>
            </div>
          </CardContent>
          <CardFooter className="block">
            <Button className="w-full" render={<Link href={returnUrl} />}>
              {t("continue")}
            </Button>
            <form
              method="post"
              action={`/${lang}/account/native-auth/sign-up?returnUrl=${encodeURIComponent(continueUrl)}`}
            >
              <button
                type="submit"
                className="text-sm font-medium inline-block mt-6 cursor-pointer"
              >
                {t("auth:useAnotherAccount")}
              </button>
            </form>
          </CardFooter>
        </Card>
        <AuthLegalLinks lang={lang} className="absolute top-full right-0 translate-y-4" />
      </div>
    </div>
  );
}
