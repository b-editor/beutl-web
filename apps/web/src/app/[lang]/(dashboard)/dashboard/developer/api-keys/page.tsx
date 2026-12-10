import { redirect } from "next/navigation";

export default async function Page({ params }: PageProps<"/[lang]/dashboard/developer/api-keys">) {
  const { lang } = await params;
  redirect(`/${lang}/dashboard/account/security#api-keys`);
}
