import { redirect } from "next/navigation";

export default async function Page(props: PageProps<"/[lang]/about/privacy">) {
  const params = await props.params;

  const { lang } = params;

  redirect(`/${lang}/docs/privacy`);
}
