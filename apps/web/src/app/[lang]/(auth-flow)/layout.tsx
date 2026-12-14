import type { Metadata } from "next";

// サインイン/サインアップ等の認証フローは公開コンテンツではないため、
// 配下の全ページを検索エンジンに載せない。
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function Layout(props: LayoutProps<"/[lang]">) {
  const { children } = props;
  return children;
}
