"use server";

import { deleteUser } from "@/lib/account-deletion";
import { getAuth } from "@/lib/better-auth";
import { getLanguage } from "@beutl/next/language";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export async function confirmAccountDeletion(formData: FormData): Promise<void> {
  const lang = await getLanguage();
  const requestHeaders = await headers();
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });

  // 途中で止まった削除は、同じリンクからもう一度実行すると続きから再開する。
  await deleteUser(String(formData.get("token")), String(formData.get("identifier")));

  if (session?.user) {
    await auth.api.signOut({ headers: requestHeaders });
  }
  redirect(`/${lang}`);
}
