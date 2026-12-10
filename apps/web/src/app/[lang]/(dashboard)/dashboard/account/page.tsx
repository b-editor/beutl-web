import { redirect } from "next/navigation";

export default async function Page(props: PageProps<"/[lang]/dashboard/account">) {
  const params = await props.params;

  const { lang } = params;

  redirect(`/${lang}/dashboard/account/profile`);
}
