import { clientResources, getTranslation } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
import type { Metadata } from "next";
import { auth } from "@/lib/better-auth";
import { headers } from "next/headers";
import { FeedbackForm } from "./components";
import { firstSearchParam } from "@/lib/search-params";
import { publicPageMetadata } from "@/lib/seo";

export async function generateMetadata(props: PageProps<"/[lang]/feedback">): Promise<Metadata> {
  const { lang } = await props.params;
  const { t } = await getTranslation(lang);
  return publicPageMetadata({
    lang,
    path: "/feedback",
    title: `${t("feedback:title")} | Beutl`,
    description: t("feedback:description"),
  });
}

export default async function Page(props: PageProps<"/[lang]/feedback">) {
  const { lang } = await props.params;
  const traceId = firstSearchParam((await props.searchParams).traceId);
  const { t } = await getTranslation(lang);

  const session = await auth.api.getSession({ headers: await headers() });
  const defaultName = session?.user?.name || "";
  const defaultEmail = session?.user?.email || "";

  return (
    <I18nResources resources={clientResources(lang, ["feedback"])}>
      <div className="container mx-auto px-6 py-12 md:px-12 max-w-2xl">
        <h1 className="font-bold text-2xl">{t("feedback:title")}</h1>
        <p className="text-muted-foreground mt-2">{t("feedback:description")}</p>
        <FeedbackForm
          lang={lang}
          defaultName={defaultName}
          defaultEmail={defaultEmail}
          traceId={traceId}
          className="mt-6"
        />
      </div>
    </I18nResources>
  );
}
