import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { clientResources } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";
import { PreviewViewer } from "@/features/preview/viewer";

export const metadata: Metadata = {
  title: "Preview · Beutl",
  robots: { index: false, follow: false },
};

export default async function PreviewPage({
  params,
}: PageProps<"/[lang]/preview/[room]/[session]">) {
  const { lang, room, session } = await params;
  if (!/^[a-f0-9]{64}$/u.test(room) || !/^[a-f0-9-]{36}$/u.test(session)) notFound();
  // Signaling and the HttpOnly cookie keep the same unlocalized room path.
  return (
    <I18nResources resources={clientResources(lang, ["preview"])}>
      <PreviewViewer lang={lang} basePath={`/preview/${room}/${session}/`} />
    </I18nResources>
  );
}
