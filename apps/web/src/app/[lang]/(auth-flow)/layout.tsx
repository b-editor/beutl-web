import type { Metadata } from "next";
import { clientResources } from "@beutl/i18n";
import { I18nResources } from "@beutl/ui/i18n-client";

const AUTH_FLOW_CLIENT_NAMESPACES = ["account"];

// サインイン/サインアップ等の認証フローは公開コンテンツではないため、
// 配下の全ページを検索エンジンに載せない。
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function Layout(props: LayoutProps<"/[lang]">) {
  const { lang } = await props.params;
  const { children } = props;
  return (
    <I18nResources resources={clientResources(lang, AUTH_FLOW_CLIENT_NAMESPACES)}>
      {children}
    </I18nResources>
  );
}
