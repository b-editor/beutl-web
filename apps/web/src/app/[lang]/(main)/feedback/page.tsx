import { getTranslation } from "@beutl/i18n";
import type { Metadata } from "next";
import { auth } from "@/lib/better-auth";
import { headers } from "next/headers";
import { FeedbackForm } from "./components";
import { firstSearchParam } from "@/lib/search-params";

export async function generateMetadata(props: PageProps<"/[lang]/feedback">): Promise<Metadata> {
  const { lang } = await props.params;
  const { t } = await getTranslation(lang);
  const title = `${t("feedback:title")} | Beutl`;
  const description = t("feedback:description");
  return {
    title,
    description,
    openGraph: { title, description, images: defaultOgImages(lang) },
  };
}

// 子の openGraph は親を置き換えるため、画像もここで解決する。
function defaultOgImages(lang: string) {
  return [
    {
      url: `/img/ogp-${lang === "ja" ? "ja" : "en"}.png`,
      width: 2400,
      height: 1260,
      alt: "Beutl",
    },
  ];
}

export default async function Page(props: PageProps<"/[lang]/feedback">) {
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
