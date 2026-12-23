import { getTranslation } from "@beutl/i18n";
import { requireAdmin } from "@/lib/auth-guard";
import { Pagination } from "@/components/admin/pagination";
import { fetchPaginated, parsePageParam } from "@/lib/pagination";
import { listPackagePaymentRefundInterventions } from "@beutl/db";
import { PackagePaymentRefundInterventions } from "./package-payment-refund-interventions";
import { HelpPopover } from "@/components/admin/help-popover";

const PAGE_SIZE = 25;

export const dynamic = "force-dynamic";

export default async function Page(props: PageProps<"/[lang]/admin/payments">) {
  await requireAdmin();
  const { lang } = await props.params;
  const { page } = await props.searchParams;
  const { t } = await getTranslation(lang);
  const packagePaymentRefundPage = await fetchPaginated(
    (pageNumber) =>
      listPackagePaymentRefundInterventions({ page: pageNumber, pageSize: PAGE_SIZE }),
    parsePageParam(page),
    PAGE_SIZE,
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">{t("admin:payments.title")}</h1>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <div className="flex items-center gap-1">
          <h2 className="text-lg font-semibold">{t("admin:interventions.packagePayment.title")}</h2>
          <HelpPopover lang={lang} title={t("admin:interventions.packagePayment.title")}>
            {t("admin:interventions.packagePayment.description")}
          </HelpPopover>
        </div>
        <PackagePaymentRefundInterventions
          lang={lang}
          rows={packagePaymentRefundPage.result.items}
        />
        <Pagination
          basePath={`/${lang}/admin/payments`}
          currentPage={packagePaymentRefundPage.currentPage}
          totalPages={packagePaymentRefundPage.totalPages}
          previousLabel={t("admin:common.previousPage")}
          nextLabel={t("admin:common.nextPage")}
        />
      </section>
    </div>
  );
}
