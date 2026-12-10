import Form from "./form";

export default async function Page(props: PageProps<"/[lang]/account/sign-out">) {
  const params = await props.params;

  const { lang } = params;

  return <Form lang={lang} />;
}
