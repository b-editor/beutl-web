import { getTranslation } from "@beutl/i18n";
import { auth } from "@/lib/better-auth";
import { headers } from "next/headers";
import { FeedbackForm } from "./components";
import { firstSearchParam } from "@/lib/search-params";

export default async function Page(props: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ traceId?: string }>;
}) {
  const { lang } = await props.params;
  const traceId = firstSearchParam((await props.searchParams).traceId);
  const { t } = await getTranslation(lang);

  const session = await auth.api.getSession({ headers: await headers() });
  const defaultName = session?.user?.name || "";
  const defaultEmail = session?.user?.email || "";

  return (
    <div className="container mx-auto px-6 py-12 md:px-12 max-w-2xl">
      <h2 className="font-bold text-2xl">{t("feedback:title")}</h2>
      <p className="text-muted-foreground mt-2">{t("feedback:description")}</p>
      <FeedbackForm
        lang={lang}
        defaultName={defaultName}
        defaultEmail={defaultEmail}
        traceId={traceId}
        className="mt-6"
      />
    </div>
  );
}
