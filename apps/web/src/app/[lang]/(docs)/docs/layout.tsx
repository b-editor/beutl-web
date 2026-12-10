import { PageShell } from "@/components/page-shell";

export default async function Layout(props: LayoutProps<"/[lang]/docs">) {
  const { lang } = await props.params;
  const { children } = props;
  return (
    <PageShell lang={lang} footer>
      {children}
    </PageShell>
  );
}
