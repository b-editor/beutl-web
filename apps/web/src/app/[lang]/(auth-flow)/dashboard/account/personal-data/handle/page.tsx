import { AuthLogo } from "@/components/auth/auth-logo";
import { getTranslation } from "@beutl/i18n";
import SubmitButton from "@beutl/ui/submit-button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@beutl/ui/ui/card";
import { redirect } from "next/navigation";
import { confirmAccountDeletion } from "./actions";

// 確認メールのリンク先。メールの自動検査もリンクを開くので、開いただけでは何も消さず、
// ボタンが押されてから削除する。リンクはサインインしていない端末でも使えるため、
// 認証必須の (dashboard) ではなくこのグループに置く。
export default async function Page(
  props: PageProps<"/[lang]/dashboard/account/personal-data/handle">,
) {
  const { lang } = await props.params;
  const { token, identifier } = await props.searchParams;
  if (typeof token !== "string" || typeof identifier !== "string") redirect(`/${lang}`);
  const { t } = await getTranslation(lang);

  return (
    <div className="h-screen flex items-center justify-center">
      <div className="w-[350px] flex flex-col gap-4 relative">
        <AuthLogo />
        <Card>
          <CardHeader>
            <CardTitle>{t("account:data.confirmationAccountDeletion.title")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <p className="font-semibold break-all">{identifier}</p>
            <p>{t("account:data.confirmationAccountDeletion.body")}</p>
          </CardContent>
          <CardFooter className="block">
            <form action={confirmAccountDeletion}>
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="identifier" value={identifier} />
              <SubmitButton variant="destructive" className="w-full">
                {t("account:data.deleteAccount")}
              </SubmitButton>
            </form>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
