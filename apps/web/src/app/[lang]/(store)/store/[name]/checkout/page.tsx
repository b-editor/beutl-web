import type { Metadata } from "next";
import { authOrSignIn } from "@/lib/auth-guard";
import { consumePackageCheckoutLimit } from "@/lib/package-checkout-rate-limit";
import { getTranslation } from "@beutl/i18n";
import { buttonVariants } from "@beutl/ui/ui/button";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Route } from "next";
import { unlocalizedRoute } from "@/lib/unlocalized-route";
import { guessCurrency } from "@/lib/currency";
import { selectPricing } from "@beutl/core";
import { packageOwned, retrievePackage, retrievePrices } from "@/lib/store-utils";
import { createOrResumePackageCheckout } from "@/lib/stripe/package-checkout";

// 決済フローは公開コンテンツではない。
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function Page(props: PageProps<"/[lang]/store/[name]/checkout">) {
  const { name, lang } = await props.params;

  const session = await authOrSignIn();
  const pkg = await retrievePackage(name, lang);
  if (!pkg) {
    notFound();
  }
  if (await packageOwned(pkg.id, session.user.id)) {
    redirect(unlocalizedRoute(`/store/${name}`));
  }
  const admission = await consumePackageCheckoutLimit(session.user.id, await headers());
  if (!admission.allowed) {
    const { t } = await getTranslation(lang);
    return (
      <div className="mx-auto my-10 max-w-lg space-y-6 rounded-lg border bg-card p-6 text-card-foreground">
        <p role="alert">{t("store:checkoutRateLimited", { seconds: admission.retryAfter })}</p>
        <Link
          href={`/${lang}/store/${encodeURIComponent(name)}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("store:returnToProductPage")}
        </Link>
      </div>
    );
  }
  const [currency, prices] = await Promise.all([guessCurrency(), retrievePrices(pkg.id)]);
  const price = selectPricing(prices, currency);
  if (!price) {
    throw new Error("No price found");
  }

  const destination = await createOrResumePackageCheckout({
    userId: session.user.id,
    userEmail: session.user.email as string,
    lang,
    name,
    pkg,
    price,
  });
  if (destination.kind === "store") {
    redirect(unlocalizedRoute(`/store/${name}`));
  }
  redirect(destination.url as Route);
}
