import { PageShell } from "@/components/page-shell";
import { clientResources } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";

const STORE_CLIENT_NAMESPACES = ["developer", "store"];

export default async function Layout(props: LayoutProps<"/[lang]">) {
  const { lang } = await props.params;
  const { children } = props;
  return (
    <I18nResources resources={clientResources(lang, STORE_CLIENT_NAMESPACES)}>
      <PageShell lang={lang} footer>
        {children}
      </PageShell>
    </I18nResources>
  );
}
