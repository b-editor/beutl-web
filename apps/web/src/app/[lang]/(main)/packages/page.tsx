import { redirect } from "next/navigation";
import { firstSearchParam } from "@/lib/search-params";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { lang } = await params;
  const search = await searchParams;
  const q = firstSearchParam(search.q);
  const page = firstSearchParam(search.page);
  const query = new URLSearchParams({ type: "development" });
  if (q) query.set("query", q);
  if (page) query.set("page", page);
  redirect(`/${lang}/store?${query}`);
}
